// Kopie zaszyfrowane w magazynie (docs/projekt-zaszyfrowane-kopie.md, krok 4b): eksport formatu 3, import do bazy
// zaszyfrowanej i jawnej, jawny eksport z hasłem. Każdy test na osobnej, tymczasowej bazie.
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, LockedError, EncryptionChangedError, PlainExportBlockedError, ScreenLockedError,
} from '../app/src/store.js';
import { WrongSecretError } from '../app/src/crypto.js';
import { parseBackup, openEncryptedBackup } from '../app/src/backup.js';

const FAST = { iterations: 100000 };
const PW = 'hasło testowe 123';
const SECRET = 'Tajna sprawa Żółw';

async function withTempDb(fn) {
  const names = [];
  const make = () => { const n = `teraz-test-${crypto.randomUUID()}`; names.push(n); return n; };
  try { await fn(make); } finally { for (const n of names) await deleteDatabase(n); }
}

/** Surowa zawartość przypomnień z dysku, jak zobaczyłby ją ktoś z kopią plików. */
function rawReminders(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const q = db.transaction(['reminders'], 'readonly').objectStore('reminders').getAll();
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => reject(q.error);
    };
  });
}

async function enable(store, password = PW) {
  const { recoveryCode } = await store.prepareEncryption(password, FAST);
  await store.confirmEncryption();
  return { recoveryCode };
}

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

/** Zaszyfrowana baza z kilkoma sprawami (także wykonaną i z serią). */
async function encryptedStore(name) {
  const store = await openStore({ name });
  const a = await store.addReminder({ title: SECRET, notes: 'Opis pod kluczem', due: '2026-11-27' });
  const b = await store.addReminder({ title: 'Ćwiczenia', due: '2026-11-25' });
  await store.makeRecurring(b.id, { mode: 'fixed', unit: 'week', interval: 1 });
  const c = await store.addReminder({ title: 'Wykonana sprawa' });
  await store.completeReminder(c.id);
  const { recoveryCode } = await enable(store);
  return { store, recoveryCode, ids: { a: a.id, b: b.id, c: c.id } };
}

const sortById = (x) => [...x].sort((p, q) => (p.id < q.id ? -1 : 1));
async function open(text, secret = { password: PW }) {
  const outer = parseBackup(text);
  assert(outer.encrypted, `koperta: ${outer.errors?.join(' ')}`);
  return openEncryptedBackup(outer.envelope, secret);
}

test('kopia zaszyfrowana (magazyn): eksport bez hasła daje plik bez treści, który otwiera hasło i kod', () => withTempDb(async (db) => {
  const { store, recoveryCode } = await encryptedStore(db());
  const before = await store.exportAll({ password: PW });
  const res = await store.exportEncryptedBackup();
  assert(res.ok, res.error);
  assertEqual(res.count, before.reminders.length);
  // exportedAt i keyring.createdAt są jawne z założenia — pomijamy je, bo w dniu równym terminowi z danych testowych dawało fałszywy alarm.
  const parsed = JSON.parse(res.text);
  const scanned = JSON.stringify({ ...parsed, exportedAt: null, keyring: { ...parsed.keyring, createdAt: null } });
  for (const s of [SECRET, 'Opis pod kluczem', 'Ćwiczenia', 'Wykonana', '2026-11-27', PW, recoveryCode]) {
    assert(!scanned.includes(s), `plik zdradza: ${s}`);
  }
  const byPw = await open(res.text);
  assert(byPw.ok, byPw.errors?.join(' '));
  assertEqual(sortById(byPw.backup.reminders), sortById(before.reminders));
  assertEqual(sortById(byPw.backup.series), sortById(before.series));
  assertEqual(byPw.backup.summary.series, 1);
  assert((await open(res.text, { recoveryCode })).ok, 'kod odzyskiwania');
  store.close();
}));

test('kopia zaszyfrowana (magazyn): import do tej samej bazy przywraca dane, na dysku nadal bez treści', () => withTempDb(async (db) => {
  const name = db();
  const { store, ids } = await encryptedStore(name);
  const saved = await store.exportEncryptedBackup();
  const snapshot = sortById(await store.listReminders({ includeDeleted: true }));
  await store.editReminder(ids.a, { title: 'Zmieniony po kopii', notes: null });
  await store.addReminder({ title: 'Nowa po kopii' });

  const opened = await open(saved.text);
  await store.replaceAll(opened.backup);
  assertEqual(sortById(await store.listReminders({ includeDeleted: true })), snapshot);
  const raw = JSON.stringify(await rawReminders(name));
  for (const s of [SECRET, 'Ćwiczenia', 'Zmieniony', 'Nowa po kopii']) assert(!raw.includes(s), `na dysku: ${s}`);
  store.close();
}));

test('kopia zaszyfrowana (magazyn): import do nowej bazy bez szyfrowania (np. nowy komputer) — dane jawne', () => withTempDb(async (db) => {
  const { store } = await encryptedStore(db());
  const saved = await store.exportEncryptedBackup();
  const expected = sortById((await store.exportAll({ password: PW })).reminders);
  store.close();

  const fresh = await openStore({ name: db() });
  const opened = await open(saved.text);
  await fresh.replaceAll(opened.backup);
  assertEqual(sortById(await fresh.listReminders({ includeDeleted: true })), expected);
  assertEqual((await fresh.getEncryption()).enabled, false, 'hasło z pliku nie włącza szyfrowania');
  fresh.close();
}));

test('kopia zaszyfrowana (magazyn): import do bazy z INNYM kluczem szyfruje kluczem tej bazy', () => withTempDb(async (db) => {
  const { store } = await encryptedStore(db());
  const saved = await store.exportEncryptedBackup();
  store.close();

  const otherName = db();
  const other = await openStore({ name: otherName });
  await enable(other, 'zupełnie inne hasło 9');
  const opened = await open(saved.text); // hasło z pliku, nie z tej bazy
  await other.replaceAll(opened.backup);
  assert((await other.listReminders()).some((r) => r.title === SECRET), 'treść widoczna w aplikacji');
  assert(!JSON.stringify(await rawReminders(otherName)).includes(SECRET), 'na dysku zaszyfrowane');
  other.lock();
  await other.unlock('zupełnie inne hasło 9');
  assert((await other.listReminders()).some((r) => r.title === SECRET), 'otwiera hasło tej bazy');
  other.close();
}));

test('kopia zaszyfrowana (magazyn): po zmianie hasła nowa kopia wymaga nowego hasła, stara — starego', () => withTempDb(async (db) => {
  const { store } = await encryptedStore(db());
  const old = await store.exportEncryptedBackup();
  await store.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await store.confirmRekey();
  const fresh = await store.exportEncryptedBackup();
  assert((await open(old.text)).ok, 'stara kopia: stare hasło');
  assert((await open(fresh.text, { password: 'nowe hasło 2026' })).ok, 'nowa kopia: nowe hasło');
  assert((await open(fresh.text)).wrongSecret, 'nowa kopia: stare hasło nie działa');
  store.close();
}));

test('jawny eksport przy szyfrowaniu: tylko z poprawnym hasłem', () => withTempDb(async (db) => {
  const { store } = await encryptedStore(db());
  await rejectsWith(() => store.exportAll(), PlainExportBlockedError, 'bez hasła');
  await rejectsWith(() => store.exportAll({ password: 'złe hasło 12345' }), WrongSecretError, 'złe hasło');
  const out = await store.exportAll({ password: PW });
  assert(out.reminders.some((r) => r.title === SECRET && r.notes === 'Opis pod kluczem'), 'treść odszyfrowana');
  assert(out.reminders.every((r) => r.enc === undefined), 'bez pól enc w jawnej kopii');
  store.close();
}));

test('kopia zaszyfrowana (magazyn): baza jawna, zablokowana albo z zablokowanym ekranem — bez pliku', () => withTempDb(async (db) => {
  const plain = await openStore({ name: db() });
  let threw = false;
  try { await plain.exportEncryptedBackup(); } catch (err) { threw = /wymaga włączonego szyfrowania/.test(err.message); }
  assert(threw, 'baza jawna');
  assert(await plain.exportAll(), 'jawny eksport bazy jawnej bez hasła jak dawniej');
  plain.close();

  const { store } = await encryptedStore(db());
  await store.lockScreen();
  await rejectsWith(() => store.exportEncryptedBackup(), ScreenLockedError, 'ekran zablokowany');
  await rejectsWith(() => store.exportAll({ password: PW }), ScreenLockedError, 'jawny przy zablokowanym ekranie');
  store.lock();
  await rejectsWith(() => store.exportEncryptedBackup(), LockedError, 'klucz usunięty');
  store.close();
}));

test('kopia zaszyfrowana (magazyn): hasło zmienione w innej karcie — stara karta nie zapisze starego pęku', () => withTempDb(async (db) => {
  const name = db();
  const { store: tabA } = await encryptedStore(name);
  const tabB = await openStore({ name });
  await tabB.unlock(PW);
  await tabB.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await tabB.confirmRekey();
  await rejectsWith(() => tabA.exportEncryptedBackup(), EncryptionChangedError, 'eksport ze starej karty');
  await rejectsWith(() => tabA.exportAll({ password: PW }), EncryptionChangedError, 'jawny ze starej karty');
  const fromB = await tabB.exportEncryptedBackup();
  assert((await open(fromB.text, { password: 'nowe hasło 2026' })).ok, 'karta z nowym pękiem');
  tabA.close(); tabB.close();
}));
