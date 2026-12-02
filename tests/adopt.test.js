// Dołączanie urządzenia do klucza innego urządzenia (etap 6B.1, docs/projekt-synchronizacja.md, D1).
// „Urządzenia” to osobne tymczasowe bazy. Mniej iteracji PBKDF2, żeby testy trwały krótko.
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, EncryptionChangedError, ConcurrentChangeError,
} from '../app/src/store.js';
import { WrongSecretError, unlockWithPassword, decryptField } from '../app/src/crypto.js';
import { parseBackup } from '../app/src/backup.js';

const FAST = { iterations: 100000 };
const PW_A = 'hasło komputera 2026';
const PW_B = 'hasło telefonu 2026';

async function withDbs(fn) {
  const names = [];
  const make = () => { const n = `teraz-test-${crypto.randomUUID()}`; names.push(n); return n; };
  try { await fn(make); } finally { for (const n of names) await deleteDatabase(n); }
}

function rawDump(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['reminders', 'categories', 'series', 'meta'], 'readonly');
      const out = {};
      for (const s of ['reminders', 'categories', 'series', 'meta']) {
        const q = tx.objectStore(s).getAll();
        q.onsuccess = () => { out[s] = q.result; };
      }
      tx.oncomplete = () => { db.close(); resolve(out); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

const encRowOf = (dump) => dump.meta.find((m) => m.key === 'encryption') ?? null;
const lockRowOf = (dump) => dump.meta.find((m) => m.key === 'lock') ?? null;
const sortById = (x) => [...x].sort((p, q) => (p.id < q.id ? -1 : 1));
const withoutRevision = (dump) => ({ ...dump, meta: dump.meta.filter((m) => m.key !== 'revision') });

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

/** Urządzenie A (komputer): zaszyfrowane, z kilkoma sprawami i serią; zwraca kopertę jego zaszyfrowanej kopii. */
async function deviceA(name) {
  const store = await openStore({ name });
  await store.addReminder({ title: 'Z komputera: lekarz', notes: 'tajny opis' });
  const r = await store.addReminder({ title: 'Z komputera: ćwiczenia', due: '2026-12-01' });
  await store.makeRecurring(r.id, { mode: 'fixed', unit: 'week', interval: 1 });
  const { recoveryCode } = await store.prepareEncryption(PW_A, FAST);
  await store.confirmEncryption();
  const all = sortById(await store.listReminders({ includeDeleted: true }));
  const series = await store.listSeries();
  const backup = await store.exportEncryptedBackup();
  const envelope = parseBackup(backup.text).envelope;
  return { store, recoveryCode, all, series, envelope };
}

test('dołączanie: urządzenie bez szyfrowania przejmuje klucz, hasło i kod z kopii; dostaje dane z kopii', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const nameB = db();
  const B = await openStore({ name: nameB });
  await B.addReminder({ title: 'Stara sprawa telefonu' });
  const result = await B.adoptBackup(A.envelope, { password: PW_A }, { pin: '2468', pinIterations: 10000 });
  assertEqual(result.reminders, A.all.length);
  assertEqual(sortById(await B.listReminders({ includeDeleted: true })), A.all, 'dane z kopii');
  assertEqual((await B.listSeries()).length, A.series.length, 'serie z kopii');
  const dump = await rawDump(nameB);
  assertEqual(encRowOf(dump).keyId, A.envelope.keyId, 'ten sam keyId co komputer');
  assertEqual(encRowOf(dump).state, 'on');
  assert(!JSON.stringify(dump.reminders).includes('Z komputera'), 'na dysku zaszyfrowane');
  assertEqual((await B.getLockSettings()).pinSet, true, 'PIN ustawiony');
  await B.lockScreen();
  assertEqual((await B.unlockScreen('2468')).ok, true);
  B.close();

  const B2 = await openStore({ name: nameB });
  await B2.unlock(PW_A); // hasło komputera otwiera telefon
  B2.lock();
  await B2.recoverWithCode(A.recoveryCode, 'po odzyskaniu 2026', FAST); // kod komputera działa na telefonie
  B2.close();
  A.store.close();
}));

test('dołączanie: zapisy na dysku dołączonego urządzenia otwiera klucz komputera (warunek synchronizacji)', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const nameB = db();
  const B = await openStore({ name: nameB });
  await B.adoptBackup(A.envelope, { password: PW_A });
  await B.addReminder({ title: 'Dodane na telefonie po dołączeniu' });
  const keyA = await unlockWithPassword(A.envelope.keyring, PW_A);
  const titles = await Promise.all((await rawDump(nameB)).reminders.map((r) => decryptField(keyA, 'title', r.enc.title)));
  assert(titles.includes('Dodane na telefonie po dołączeniu'), 'nowa sprawa z telefonu czytelna kluczem komputera');
  B.close();
  A.store.close();
}));

test('dołączanie: urządzenie z własnym szyfrowaniem — wymaga swojego hasła; potem jego hasło i kod przestają działać, PIN zostaje', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const nameB = db();
  const B = await openStore({ name: nameB });
  await B.addReminder({ title: 'Sprawa telefonu' });
  const { recoveryCode: codeB } = await B.prepareEncryption(PW_B, { ...FAST, pin: '1357', pinIterations: 10000 });
  await B.confirmEncryption();
  await B.setLockSettings({ autoLockMinutes: 15, lockOnHide: true });
  const before = withoutRevision(await rawDump(nameB));

  await rejectsWith(() => B.adoptBackup(A.envelope, { password: PW_A }), WrongSecretError, 'bez hasła urządzenia');
  await rejectsWith(() => B.adoptBackup(A.envelope, { password: PW_A }, { currentPassword: 'złe hasło 12345' }), WrongSecretError, 'złe hasło urządzenia');
  await rejectsWith(() => B.adoptBackup(A.envelope, { password: 'złe hasło kopii 1' }, { currentPassword: PW_B }), WrongSecretError, 'złe hasło kopii');
  assertEqual(withoutRevision(await rawDump(nameB)), before, 'po odmowach baza bez zmian');

  await B.adoptBackup(A.envelope, { password: PW_A }, { currentPassword: PW_B });
  assertEqual(sortById(await B.listReminders({ includeDeleted: true })), A.all);
  assertEqual(await B.getLockSettings(), { pinSet: true, autoLockMinutes: 15, lockOnHide: true }, 'blokada urządzenia zostaje');
  assertEqual(lockRowOf(await rawDump(nameB)).keyId, A.envelope.keyId, 'blokada przeniesiona na nowy klucz');
  await B.lockScreen();
  assertEqual((await B.unlockScreen('1357')).ok, true, 'dotychczasowy PIN działa');
  B.close();

  const B2 = await openStore({ name: nameB });
  await rejectsWith(() => B2.unlock(PW_B), WrongSecretError, 'stare hasło telefonu');
  await rejectsWith(() => B2.recoverWithCode(codeB, 'x hasło 123456', FAST), WrongSecretError, 'stary kod telefonu');
  await B2.unlock(PW_A);
  B2.close();
  A.store.close();
}));

test('dołączanie: kod odzyskiwania z kopii też wystarcza', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const B = await openStore({ name: db() });
  await B.adoptBackup(A.envelope, { recoveryCode: A.recoveryCode.toLowerCase() });
  assertEqual((await B.listReminders({ includeDeleted: true })).length, A.all.length);
  B.close();
  A.store.close();
}));

test('dołączanie: zmiana szyfrowania w innej karcie w trakcie — odrzucone, nic nie zapisane', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const nameB = db();
  let other = null;
  const B = await openStore({
    name: nameB,
    testHooks: {
      pause: async (point) => {
        if (point !== 'adoptBeforeCommit' || !other) return;
        await other.prepareEncryption(PW_B, FAST);
        await other.confirmEncryption();
        other.close();
        other = null;
      },
    },
  });
  await B.addReminder({ title: 'Sprawa telefonu' });
  other = await openStore({ name: nameB });
  await rejectsWith(() => B.adoptBackup(A.envelope, { password: PW_A }), EncryptionChangedError, 'druga karta włączyła szyfrowanie');
  const dump = await rawDump(nameB);
  assert(encRowOf(dump).keyId !== A.envelope.keyId, 'klucz z kopii nie zapisany');
  B.close();
  const check = await openStore({ name: nameB });
  await check.unlock(PW_B);
  assertEqual((await check.listReminders()).map((r) => r.title), ['Sprawa telefonu'], 'dane telefonu nietknięte');
  check.close();
  A.store.close();
}));

test('dołączanie: zapis po podglądzie (expectedRevision) — odrzucone', () => withDbs(async (db) => {
  const A = await deviceA(db());
  const B = await openStore({ name: db() });
  const revision = await B.getRevision();
  await B.addReminder({ title: 'Dodane po podglądzie' });
  await rejectsWith(() => B.adoptBackup(A.envelope, { password: PW_A }, { expectedRevision: revision }), ConcurrentChangeError, 'zmiana po podglądzie');
  assertEqual((await B.listReminders()).map((r) => r.title), ['Dodane po podglądzie']);
  B.close();
  A.store.close();
}));
