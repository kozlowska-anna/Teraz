// Wymiana klucza danych przy zmianie hasła i nowym kodzie (docs/projekt-zaszyfrowane-kopie.md, D3, krok 4e).
// Każdy test na osobnej, tymczasowej bazie; mniej iteracji PBKDF2, żeby testy trwały krótko.
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, EncryptionChangedError, EncryptionCorruptError, RekeyPendingError,
} from '../app/src/store.js';
import {
  WrongSecretError, DecryptError, unlockWithPassword, decryptBlob, rotateKeyring, createKeyring, unlockRotating,
  validatePrevious,
} from '../app/src/crypto.js';
import { parseBackup, openEncryptedBackup } from '../app/src/backup.js';

const FAST = { iterations: 100000 };
const PW = 'hasło testowe 123';
const PW2 = 'nowe hasło 2026';
const SECRET = 'Tajna sprawa Żółw';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

function rawDump(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['reminders', 'categories', 'meta'], 'readonly');
      const out = {};
      for (const s of ['reminders', 'categories', 'meta']) {
        const q = tx.objectStore(s).getAll();
        q.onsuccess = () => { out[s] = q.result; };
      }
      tx.oncomplete = () => { db.close(); resolve(out); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

function rawPut(name, store, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction([store], 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

const encRowOf = (dump) => dump.meta.find((m) => m.key === 'encryption') ?? null;
const lockRowOf = (dump) => dump.meta.find((m) => m.key === 'lock') ?? null;
const sortById = (x) => [...x].sort((p, q) => (p.id < q.id ? -1 : 1));

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

/** Zaszyfrowana baza z kilkoma sprawami, kategorią i PIN-em. */
async function encrypted(name) {
  const store = await openStore({ name });
  await store.addReminder({ title: SECRET, notes: 'Opis pod kluczem' });
  for (let i = 0; i < 4; i++) await store.addReminder({ title: `Sprawa ${i}` });
  const { recoveryCode } = await store.prepareEncryption(PW, { ...FAST, pin: '2468', pinIterations: 10000 });
  await store.confirmEncryption();
  await store.setLockSettings({ autoLockMinutes: 15, lockOnHide: true });
  return { store, recoveryCode };
}

async function rekey(store, password = PW, newPassword = PW2, opts = {}) {
  const { recoveryCode } = await store.prepareRekey(password, newPassword, FAST);
  await store.confirmRekey(opts);
  return { recoveryCode };
}

// --- moduł szyfrowania ------------------------------------------------------------

test('wymiana klucza (crypto): nowy klucz, nowe hasło i kod; stary klucz tylko pod nowymi', async () => {
  const { keyring } = await createKeyring(PW, FAST);
  const r = await rotateKeyring(keyring, { password: PW }, PW2, FAST);
  assert(validatePrevious(r.previous), 'poprzedni klucz poprawny');
  assert(r.recoveryCode && r.keyring.password.salt !== keyring.password.salt, 'nowe sole');
  await rejectsWith(() => unlockWithPassword(r.keyring, PW), WrongSecretError, 'stare hasło nie otwiera nowego pęku');
  const both = await unlockRotating(r.keyring, r.previous, { password: PW2 });
  const both2 = await unlockRotating(r.keyring, r.previous, { recoveryCode: r.recoveryCode });
  // Klucze nie są do wyciągnięcia, więc porównujemy działaniem: szyfrogram jednego otwiera drugi.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, both.oldDek, new TextEncoder().encode('x'));
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, both2.oldDek, ct);
  const old = await unlockWithPassword(keyring, PW);
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, old, ct); // stary klucz to naprawdę stary klucz
  await rejectsWith(() => crypto.subtle.decrypt({ name: 'AES-GCM', iv }, both.dek, ct).catch(() => { throw new DecryptError(); }),
    DecryptError, 'nowy klucz jest inny');
  await rejectsWith(() => unlockRotating(r.keyring, r.previous, { password: PW }), WrongSecretError, 'stare hasło');
  await rejectsWith(() => rotateKeyring(keyring, { password: 'złe hasło 12345' }, PW2, FAST), WrongSecretError, 'zły dowód');
});

// --- magazyn ------------------------------------------------------------------------

test('wymiana klucza: po zmianie hasła działa tylko nowe hasło i nowy kod; treść, PIN i ustawienia bez zmian', () => withTempDb(async (name) => {
  const { store, recoveryCode: oldCode } = await encrypted(name);
  const before = sortById(await store.listReminders({ includeDeleted: true }));
  const oldRow = encRowOf(await rawDump(name));
  const { recoveryCode } = await rekey(store);

  const dump = await rawDump(name);
  const row = encRowOf(dump);
  assertEqual(row.state, 'on');
  assert(row.keyId !== oldRow.keyId, 'nowy identyfikator klucza');
  assertEqual(row.previous, undefined, 'po zakończeniu bez starego klucza');
  assertEqual(lockRowOf(dump).keyId, row.keyId, 'blokada przeniesiona na nowy klucz');
  assert(!JSON.stringify(dump).includes(SECRET), 'na dysku bez treści');
  assertEqual(sortById(await store.listReminders({ includeDeleted: true })), before, 'treść i daty bez zmian');
  assertEqual(await store.getLockSettings(), { pinSet: true, autoLockMinutes: 15, lockOnHide: true });
  await store.lockScreen();
  assertEqual((await store.unlockScreen('2468')).ok, true, 'PIN działa dalej');
  store.close();

  const tab = await openStore({ name });
  await rejectsWith(() => tab.unlock(PW), WrongSecretError, 'stare hasło');
  await rejectsWith(() => tab.recoverWithCode(oldCode, 'jeszcze inne hasło 1', FAST), WrongSecretError, 'stary kod');
  await tab.unlock(PW2);
  assertEqual(sortById(await tab.listReminders({ includeDeleted: true })), before);
  tab.lock();
  await tab.recoverWithCode(recoveryCode, 'po odzyskaniu 2026', FAST);
  assertEqual((await tab.getReminder(before[0].id)).title, before[0].title, 'nowy kod działa');
  tab.close();
}));

test('wymiana klucza: stara kopia + stare hasło nie otwierają nowszej kopii (luka D3 zamknięta)', () => withTempDb(async (name) => {
  const { store } = await encrypted(name);
  const oldBackup = await store.exportEncryptedBackup();
  await rekey(store);
  const newBackup = await store.exportEncryptedBackup();
  const oldEnv = parseBackup(oldBackup.text).envelope;
  const newEnv = parseBackup(newBackup.text).envelope;
  const oldKey = await unlockWithPassword(oldEnv.keyring, PW); // to, co zdobyłby ktoś ze starą kopią i starym hasłem
  await rejectsWith(() => decryptBlob(oldKey, newEnv.context, newEnv.payload), DecryptError, 'nowa kopia starym kluczem');
  assert((await openEncryptedBackup(oldEnv, { password: PW })).ok, 'stara kopia: stare hasło nadal działa');
  assert((await openEncryptedBackup(newEnv, { password: PW2 })).ok, 'nowa kopia: nowe hasło');
  // Treść na dysku też nie otwiera się starym kluczem.
  const raw = (await rawDump(name)).reminders[0];
  const { decryptField } = await import('../app/src/crypto.js');
  await rejectsWith(() => decryptField(oldKey, 'title', raw.enc.title), DecryptError, 'baza starym kluczem');
  store.close();
}));

test('wymiana klucza: anulowanie przed potwierdzeniem niczego nie zmienia', () => withTempDb(async (name) => {
  const { store } = await encrypted(name);
  const before = await rawDump(name);
  await store.prepareRekey(PW, PW2, FAST);
  store.cancelRekey();
  assertEqual(await rawDump(name), before, 'baza bez zmian');
  let threw = false;
  try { await store.confirmRekey(); } catch (err) { threw = /przygotuj/.test(err.message); }
  assert(threw, 'po anulowaniu nie ma czego potwierdzić');
  await rejectsWith(() => store.prepareRekey('złe hasło 12345', PW2, FAST), WrongSecretError, 'złe hasło');
  store.close();
  const tab = await openStore({ name });
  await tab.unlock(PW);
  tab.close();
}));

test('wymiana klucza: przerwana w połowie — treść czytelna, dokończenie po odblokowaniu NOWYM hasłem', () => withTempDb(async (name) => {
  const { store } = await encrypted(name);
  const before = sortById(await store.listReminders({ includeDeleted: true }));
  let threw = false;
  try { await rekey(store, PW, PW2, { batchSize: 2, failAfterBatches: 1 }); } catch (err) { threw = /Przerwanie/.test(err.message); }
  assert(threw, 'przerwanie testowe');
  const mid = encRowOf(await rawDump(name));
  assertEqual(mid.state, 'rekeying');
  assert(validatePrevious(mid.previous), 'stary klucz zapisany pod nowymi');
  assertEqual(sortById(await store.listReminders({ includeDeleted: true })), before, 'mieszane klucze — treść czytelna');
  // W trakcie: zmiany zapisują się nowym kluczem; stare ścieżki zmiany hasła i kodu są zablokowane.
  const added = await store.addReminder({ title: 'Dodane w trakcie' });
  await rejectsWith(() => store.disableEncryption(PW2), RekeyPendingError, 'wyłączenie');
  await rejectsWith(() => store.prepareRekey(PW2, 'inne hasło 12345', FAST), RekeyPendingError, 'druga wymiana');
  store.close();

  const tab = await openStore({ name });
  await rejectsWith(() => tab.unlock(PW), WrongSecretError, 'stare hasło już nie działa');
  const { state } = await tab.unlock(PW2, { batchSize: 1 });
  assertEqual(state, 'on');
  const row = encRowOf(await rawDump(name));
  assertEqual(row.previous, undefined);
  const after = await tab.listReminders({ includeDeleted: true });
  assertEqual(sortById(after.filter((r) => r.id !== added.id)), before);
  assert(after.some((r) => r.title === 'Dodane w trakcie'), 'zmiana z czasu wymiany zachowana');
  tab.close();
}));

test('wymiana klucza: przerwana, dokończona kodem odzyskiwania („Nie pamiętam hasła”)', () => withTempDb(async (name) => {
  const { store } = await encrypted(name);
  const before = sortById(await store.listReminders({ includeDeleted: true }));
  let recoveryCode;
  try {
    ({ recoveryCode } = await store.prepareRekey(PW, PW2, FAST));
    await store.confirmRekey({ batchSize: 1, failAfterBatches: 2 });
  } catch { /* przerwanie testowe */ }
  store.close();
  const tab = await openStore({ name });
  await tab.recoverWithCode(recoveryCode, 'odzyskane hasło 1', FAST);
  assertEqual(encRowOf(await rawDump(name)).state, 'on');
  assertEqual(sortById(await tab.listReminders({ includeDeleted: true })), before);
  tab.lock();
  await tab.unlock('odzyskane hasło 1');
  tab.close();
}));

test('wymiana klucza: sam nowy kod (hasło bez zmian) też wymienia klucz', () => withTempDb(async (name) => {
  const { store, recoveryCode: oldCode } = await encrypted(name);
  const oldKeyId = encRowOf(await rawDump(name)).keyId;
  const { recoveryCode } = await rekey(store, PW, null); // hasło bez zmian
  assert(encRowOf(await rawDump(name)).keyId !== oldKeyId, 'nowy klucz');
  store.close();
  const tab = await openStore({ name });
  await rejectsWith(() => tab.recoverWithCode(oldCode, 'x hasło 123456', FAST), WrongSecretError, 'stary kod');
  await tab.unlock(PW);
  tab.lock();
  await tab.recoverWithCode(recoveryCode, PW2, FAST);
  tab.close();
}));

test('wymiana klucza: inna karta ze starym kluczem nie zapisze niczego i nie dokończy cudzej wymiany źle', () => withTempDb(async (name) => {
  const { store: tabA } = await encrypted(name);
  const tabB = await openStore({ name });
  await tabB.unlock(PW);
  await rekey(tabA);
  await rejectsWith(() => tabB.addReminder({ title: 'Ze starej karty' }), EncryptionChangedError, 'zapis ze starej karty');
  await rejectsWith(() => tabB.prepareRekey(PW, 'inne hasło 12345', FAST), EncryptionChangedError, 'wymiana ze starej karty');
  // Przygotowane w B przed wymianą w A: potwierdzenie odrzucone, nic nie nadpisane.
  const tabC = await openStore({ name });
  await tabC.unlock(PW2);
  await tabC.prepareRekey(PW2, 'trzecie hasło 99', FAST);
  await rekey(tabA, PW2, 'czwarte hasło 77');
  await rejectsWith(() => tabC.confirmRekey(), EncryptionChangedError, 'potwierdzenie po cudzej zmianie');
  tabA.close(); tabB.close(); tabC.close();
  const check = await openStore({ name });
  await check.unlock('czwarte hasło 77');
  check.close();
}));

test('wymiana klucza: stary klucz w wierszu poza wymianą albo brak go w trakcie = dane uszkodzone', () => withTempDb(async (name) => {
  const { store } = await encrypted(name);
  store.close();
  const row = encRowOf(await rawDump(name));
  await rawPut(name, 'meta', { ...row, previous: { keyId: 'x', password: row.keyring.password.wrapped, recovery: row.keyring.recovery.wrapped } });
  let tab = await openStore({ name });
  await rejectsWith(() => tab.unlock(PW), EncryptionCorruptError, 'previous przy stanie on');
  tab.close();
  await rawPut(name, 'meta', { ...row, state: 'rekeying' });
  tab = await openStore({ name });
  await rejectsWith(() => tab.unlock(PW), EncryptionCorruptError, 'rekeying bez previous');
  tab.close();
}));

// --- Przeploty w JEDNEJ karcie (Codex, przegląd 3a–4e: uwagi 1, 2, 5 i brakujące testy 1–3, 5, 8) ----------

/** Magazyn z punktem zatrzymania: `onPause(point)` wywoływane raz, gdy `armed === point`. */
async function pausable(name) {
  const ctl = { armed: null, store: null, onPause: null };
  ctl.store = await openStore({
    name,
    testHooks: {
      pause: async (point) => {
        if (ctl.armed !== point) return;
        ctl.armed = null;
        await ctl.onPause(point);
      },
    },
  });
  return ctl;
}

async function enableOn(store, password = PW) {
  for (let i = 0; i < 3; i++) await store.addReminder({ title: `${SECRET} ${i}`, notes: `opis ${i}` });
  await store.prepareEncryption(password, FAST);
  await store.confirmEncryption();
}

test('przeplot: zapis zaszyfrowany przed wymianą klucza w tej karcie jest odrzucany — nigdy rekord starym ani mieszanym kluczem', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  const [first] = await store.listReminders();
  let pw = PW;
  const rekeyNow = async () => {
    const next = `${pw} x`;
    await store.prepareRekey(pw, next, FAST);
    await store.confirmRekey();
    pw = next;
  };
  const ops = {
    addReminder: () => store.addReminder({ title: 'Dodane w przeplocie' }),
    editReminder: () => store.editReminder(first.id, { title: 'Zmienione w przeplocie', notes: null }),
    putReminder: async () => store.putReminder({ ...(await store.getReminder(first.id)), title: 'Put w przeplocie' }),
    replaceAll: async () => store.replaceAll(await store.exportAll({ password: pw })),
  };
  for (const [op, run] of Object.entries(ops)) {
    const before = sortById(await store.listReminders({ includeDeleted: true }));
    ctl.armed = 'sealed';
    ctl.onPause = rekeyNow;
    await rejectsWith(run, EncryptionChangedError, op);
    assertEqual(sortById(await store.listReminders({ includeDeleted: true })), before, `${op}: dane bez zmian, wszystko czytelne`);
  }
  store.close();
  const check = await openStore({ name });
  await check.unlock(pw);
  const all = await check.listReminders({ includeDeleted: true });
  assertEqual(all.length, 3);
  assert(all.every((r) => r.title.startsWith(SECRET)), 'każdy rekord otwiera się bieżącym kluczem');
  check.close();
}));

test('przeplot: eksport zaszyfrowany, w trakcie wymiana klucza w tej karcie — plik zawsze otwiera pęk z jego koperty', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  ctl.armed = 'exportRead';
  ctl.onPause = async () => { await store.prepareRekey(PW, PW2, FAST); await store.confirmRekey(); };
  const res = await store.exportEncryptedBackup();
  assert(res.ok, res.error);
  const env = parseBackup(res.text).envelope;
  const opened = await openEncryptedBackup(env, { password: PW }); // pęk z chwili odczytu = stare hasło
  assert(opened.ok, opened.errors?.join(' '));
  assertEqual(opened.backup.summary.total, 3);
  const fresh = await store.exportEncryptedBackup();
  assert((await openEncryptedBackup(parseBackup(fresh.text).envelope, { password: PW2 })).ok, 'kolejny eksport: nowe hasło');
  store.close();
}));

test('przeplot: jawny eksport — hasło sprawdzone, potem wymiana klucza — eksport odrzucony', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  ctl.armed = 'exportAuth';
  ctl.onPause = async () => { await store.prepareRekey(PW, PW2, FAST); await store.confirmRekey(); };
  await rejectsWith(() => store.exportAll({ password: PW }), EncryptionChangedError, 'stare hasło nie autoryzuje odczytu po wymianie');
  await rejectsWith(() => store.exportAll({ password: PW }), WrongSecretError, 'po wymianie stare hasło jest złe');
  assertEqual((await store.exportAll({ password: PW2 })).reminders.length, 3);
  store.close();
}));

test('wymiana klucza: błąd zaraz po zapisie nowego pęku — onCommitted i err.committed mówią, że działa już NOWE hasło', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  ctl.armed = 'rekeyCommitted';
  ctl.onPause = async () => { throw new Error('Błąd przed pierwszym postępem (test).'); };
  let committed = false;
  let progress = 0;
  await store.prepareRekey(PW, PW2, FAST);
  let err = null;
  try { await store.confirmRekey({ onCommitted: () => { committed = true; }, onProgress: () => { progress++; } }); } catch (e) { err = e; }
  assert(err && err.committed === true, `błąd z committed: ${err?.message}`);
  assert(committed, 'onCommitted wywołane');
  assertEqual(progress, 0, 'pasek postępu jeszcze się nie ruszył');
  assertEqual(encRowOf(await rawDump(name)).state, 'rekeying');
  store.close();
  const tab = await openStore({ name });
  await rejectsWith(() => tab.unlock(PW), WrongSecretError, 'stare hasło');
  assertEqual((await tab.unlock(PW2)).state, 'on');
  assertEqual((await tab.listReminders()).length, 3);
  tab.close();
}));

test('wymiana klucza: błąd PRZED zapisem — bez committed, stare hasło działa', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  ctl.armed = 'rekeyBeforeCommit';
  ctl.onPause = async () => { throw new Error('Błąd przed zapisem (test).'); };
  await store.prepareRekey(PW, PW2, FAST);
  let committed = false;
  let err = null;
  try { await store.confirmRekey({ onCommitted: () => { committed = true; } }); } catch (e) { err = e; }
  assert(err && !err.committed && !committed, 'bez zapisu');
  assertEqual(encRowOf(await rawDump(name)).state, 'on');
  store.close();
  const tab = await openStore({ name });
  await tab.unlock(PW);
  tab.close();
}));

test('wymiana klucza: rekord zmieniony między ostatnim skanem a końcem — kolejne przejście, stary klucz nie znika za wcześnie', () => withTempDb(async (name) => {
  const ctl = await pausable(name);
  const { store } = ctl;
  await enableOn(store);
  const oldDisk = (await rawDump(name)).reminders[0]; // rekord zaszyfrowany STARYM kluczem
  const plainBefore = await store.getReminder(oldDisk.id);
  ctl.armed = 'rekeyBeforeFinish';
  // „Inna karta” zapisuje rekord starym kluczem tuż przed końcową transakcją.
  ctl.onPause = async () => { await rawPut(name, 'reminders', oldDisk); };
  await store.prepareRekey(PW, PW2, FAST);
  assertEqual((await store.confirmRekey()).state, 'on');
  assertEqual(encRowOf(await rawDump(name)).previous, undefined);
  const now = (await rawDump(name)).reminders.find((r) => r.id === oldDisk.id);
  assert(JSON.stringify(now.enc) !== JSON.stringify(oldDisk.enc), 'rekord przeszyfrowany ponownie');
  store.close();
  const tab = await openStore({ name });
  await tab.unlock(PW2);
  assertEqual(await tab.getReminder(oldDisk.id), plainBefore, 'czytelny nowym kluczem');
  tab.close();
}));
