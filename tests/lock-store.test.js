// ADR 0004, krok 3a: PIN i blokada ekranu w magazynie. Każdy test na osobnej, tymczasowej bazie.
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, LockedError, ScreenLockedError, EncryptionChangedError,
  PIN_ATTEMPTS, PASSWORD_AFTER_MS, AUTO_LOCK_DEFAULT,
} from '../app/src/store.js';
import { WrongSecretError } from '../app/src/crypto.js';

const FAST = { iterations: 100000 };
const PW = 'hasło testowe 123';
const PIN = '482915';
const SECRET = 'Tajna sprawa Żółw';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

function rawMeta(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const q = db.transaction(['meta'], 'readonly').objectStore('meta').getAll();
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => reject(q.error);
    };
  });
}

function rawPutMeta(name, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['meta'], 'readwrite');
      tx.objectStore('meta').put(value);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  });
}

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

/** Magazyn z włączonym szyfrowaniem i PIN-em (albo bez, gdy pin === null). */
async function encrypted(name, { pin = PIN } = {}) {
  const store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await store.prepareEncryption(PW, { ...FAST, ...(pin === null ? {} : { pin }) });
  await store.confirmEncryption();
  return store;
}

test('blokada: PIN zapisany razem z kluczem, na dysku tylko skrót; ustawienia domyślne', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  const lock = (await rawMeta(name)).find((m) => m.key === 'lock');
  assert(lock && lock.pin && lock.pin.hash, 'skrót PIN-u w bazie');
  assert(!JSON.stringify(lock).includes(PIN), 'PIN nie leży jawnie');
  assertEqual(await store.getLockSettings(), { pinSet: true, autoLockMinutes: AUTO_LOCK_DEFAULT, lockOnHide: false });
  store.close();
}));

test('blokada: zły PIN w przygotowaniu jest odrzucany przed utworzeniem klucza', async () => {
  await withTempDb(async (name) => {
    const store = await openStore({ name });
    for (const pin of ['123', '123456789', 'abcd', '12 34']) {
      let failed = false;
      try { await store.prepareEncryption(PW, { ...FAST, pin }); } catch (err) { failed = err instanceof TypeError; }
      assert(failed, `PIN „${pin}” odrzucony`);
    }
    assertEqual((await rawMeta(name)).filter((m) => m.key !== 'revision'), [], 'baza bez zmian');
    store.close();
  });
});

test('blokada: zablokowany ekran nie pokazuje ani nie zapisuje treści; PIN odblokowuje', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.lockScreen();
  assertEqual((await store.getEncryption()).screenLocked, true);
  await rejectsWith(() => store.listReminders(), ScreenLockedError, 'lista');
  await rejectsWith(() => store.addReminder({ title: 'x' }), ScreenLockedError, 'dodawanie');
  await rejectsWith(() => store.setLockSettings({ autoLockMinutes: 1 }), ScreenLockedError, 'ustawienia');
  assertEqual(await store.unlockScreen('000000'), { ok: false, left: PIN_ATTEMPTS - 1 });
  assertEqual(await store.unlockScreen(PIN), { ok: true });
  assertEqual((await store.listReminders())[0].title, SECRET);
  // Licznik błędów zeruje się po udanym odblokowaniu.
  await store.lockScreen();
  assertEqual(await store.unlockScreen('000000'), { ok: false, left: PIN_ATTEMPTS - 1 });
  store.close();
}));

test('blokada: 5 błędnych PIN-ów usuwa klucz z pamięci — potrzebne hasło', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.lockScreen();
  for (let i = 1; i < PIN_ATTEMPTS; i++) assertEqual((await store.unlockScreen('111111')).left, PIN_ATTEMPTS - i);
  assertEqual(await store.unlockScreen('111111'), { ok: false, needPassword: true, reason: 'attempts' });
  assertEqual(await store.unlockScreen(PIN), { ok: false, needPassword: true, reason: 'key' }, 'dobry PIN już nie wystarcza');
  await rejectsWith(() => store.listReminders(), LockedError, 'po 5 błędach');
  await store.unlock(PW);
  assertEqual((await store.getEncryption()).screenLocked, false);
  assertEqual((await store.listReminders())[0].title, SECRET);
  store.close();
}));

test('blokada: równoległe próby PIN-u nie omijają limitu', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.lockScreen();
  const results = await Promise.all(Array.from({ length: 8 }, () => store.unlockScreen('222222')));
  assertEqual(results.filter((r) => r.left !== undefined).length, PIN_ATTEMPTS - 1);
  assertEqual(results[PIN_ATTEMPTS - 1].reason, 'attempts');
  assert(results.slice(PIN_ATTEMPTS).every((r) => r.reason === 'key'), 'kolejne bez klucza');
  await rejectsWith(() => store.listReminders(), LockedError, 'po limicie');
  store.close();
}));

test('blokada: po ponad 8 godzinach blokady potrzebne hasło', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  const t = Date.parse('2026-11-23T08:00:00Z');
  await store.lockScreen({ now: t });
  assertEqual(await store.unlockScreen(PIN, { now: t + PASSWORD_AFTER_MS }), { ok: true }, 'równo 8 h — jeszcze PIN');
  await store.lockScreen({ now: t });
  assertEqual(await store.unlockScreen(PIN, { now: t + PASSWORD_AFTER_MS + 1 }), { ok: false, needPassword: true, reason: 'time' });
  await rejectsWith(() => store.listReminders(), LockedError, 'po 8 h');
  store.close();
}));

test('blokada: bez PIN-u (albo z uszkodzonym) ekran odblokowuje tylko hasło', () => withTempDb(async (name) => {
  let store = await encrypted(name, { pin: null });
  assertEqual((await store.getLockSettings()).pinSet, false);
  await store.lockScreen();
  assertEqual(await store.unlockScreen('1234'), { ok: false, needPassword: true, reason: 'nopin' });
  await store.unlock(PW);
  store.close();

  await deleteDatabase(name);
  store = await encrypted(name);
  const lock = (await rawMeta(name)).find((m) => m.key === 'lock');
  await rawPutMeta(name, { ...lock, pin: { salt: 'x' } });
  assertEqual((await store.getLockSettings()).pinSet, false, 'uszkodzony wiersz = brak PIN-u');
  await store.lockScreen();
  assertEqual((await store.unlockScreen(PIN)).reason, 'nopin', 'nigdy słabiej niż hasło');
  store.close();
}));

test('blokada: hasło odblokowuje także zablokowany ekran', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.lockScreen();
  await store.unlockScreen('000000');
  await store.unlock(PW);
  assertEqual((await store.listReminders())[0].title, SECRET);
  await store.lockScreen();
  assertEqual(await store.unlockScreen('000000'), { ok: false, left: PIN_ATTEMPTS - 1 }, 'licznik od nowa');
  store.close();
}));

test('blokada: zmiana PIN-u wymaga hasła; ustawienia zapisują się i nie unieważniają innych kart', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  const other = await openStore({ name });
  await other.unlock(PW);

  await rejectsWith(() => store.setPin('złe hasło 1234', '7777'), WrongSecretError, 'złe hasło');
  await rejectsWith(() => store.setPin(PW, '12'), TypeError, 'za krótki PIN');
  await store.setPin(PW, '7777');
  await store.setLockSettings({ autoLockMinutes: 15, lockOnHide: true });
  for (const bad of [{ autoLockMinutes: 0 }, { autoLockMinutes: 10 }, { autoLockMinutes: '5' }, { lockOnHide: 'tak' }]) {
    await rejectsWith(() => store.setLockSettings(bad), TypeError, `ustawienie ${JSON.stringify(bad)}`);
  }
  assertEqual(await store.getLockSettings(), { pinSet: true, autoLockMinutes: 15, lockOnHide: true });

  // Druga karta: widzi nowe ustawienia i PIN, nadal może zapisywać (szyfrowanie się nie zmieniło).
  assertEqual(await other.getLockSettings(), { pinSet: true, autoLockMinutes: 15, lockOnHide: true });
  await other.addReminder({ title: 'Z drugiej karty' });
  await other.lockScreen();
  assertEqual((await other.unlockScreen(PIN)).left, PIN_ATTEMPTS - 1, 'stary PIN nie działa');
  assertEqual(await other.unlockScreen('7777'), { ok: true });
  other.close();
  store.close();

  const reopened = await openStore({ name });
  await reopened.unlock(PW);
  assertEqual((await reopened.getLockSettings()).autoLockMinutes, 15, 'po ponownym otwarciu');
  reopened.close();
}));

test('blokada: wyłączenie szyfrowania usuwa PIN i ustawienia; bez szyfrowania blokady nie ma', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.disableEncryption(PW);
  assert(!(await rawMeta(name)).some((m) => m.key === 'lock'), 'brak wiersza blokady');
  await store.lockScreen();
  assertEqual((await store.getEncryption()).screenLocked, false, 'jawna baza nie blokuje się');
  assertEqual((await store.listReminders())[0].title, SECRET);
  let failed = false;
  try { await store.setLockSettings({ autoLockMinutes: 1 }); } catch { failed = true; }
  assert(failed, 'ustawienia blokady bez szyfrowania odrzucone');
  store.close();
}));

test('blokada: PIN nie działa po zmianie szyfrowania w innej karcie', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  const other = await openStore({ name });
  await other.unlock(PW);
  await other.disableEncryption(PW);
  await rejectsWith(() => store.setLockSettings({ autoLockMinutes: 1 }), EncryptionChangedError, 'ustawienia po zmianie');
  await store.lockScreen();
  assertEqual((await store.unlockScreen(PIN)).reason, 'nopin', 'wiersz blokady innego klucza nie liczy się');
  other.close();
  store.close();
}));

test('ustawienia: nowy kod odzyskiwania zapisuje się dopiero po potwierdzeniu; stary działa do tej chwili', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  const { recoveryCode: oldCode } = await store.prepareEncryption(PW, { ...FAST, pin: PIN });
  await store.confirmEncryption();
  const { recoveryCode: newCode } = await store.prepareRekey(PW, undefined, FAST);
  assert(newCode !== oldCode, 'inny kod');
  store.cancelRekey();
  let failed = false;
  try { await store.confirmRekey(); } catch { failed = true; }
  assert(failed, 'po anulowaniu nie ma czego zapisać');
  store.close();

  store = await openStore({ name });
  await store.recoverWithCode(oldCode, 'hasło po kodzie 1', FAST); // stary kod nadal działa
  const { recoveryCode: code2 } = await store.prepareRekey('hasło po kodzie 1', undefined, FAST);
  await store.confirmRekey();
  store.close();

  store = await openStore({ name });
  await rejectsWith(() => store.recoverWithCode(oldCode, 'hasło po kodzie 2', FAST), WrongSecretError, 'stary kod po zmianie');
  await store.recoverWithCode(code2, 'hasło po kodzie 2', FAST);
  assertEqual((await store.listReminders())[0].title, SECRET);
  store.close();
}));

test('ustawienia: potwierdzenie nowego kodu po zmianie hasła w innej karcie niczego nie nadpisuje', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  await store.prepareRekey(PW, undefined, FAST);
  const other = await openStore({ name });
  await other.unlock(PW);
  await other.prepareRekey(PW, 'inne hasło 98765', FAST);
  await other.confirmRekey();
  await rejectsWith(() => store.confirmRekey(), EncryptionChangedError, 'kod po zmianie hasła');
  store.close(); other.close();
  const check = await openStore({ name });
  await check.unlock('inne hasło 98765'); // zmiana hasła została
  check.close();
}));

test('ustawienia: zmiana hasła na to samo jest odrzucana bez zmian w bazie', () => withTempDb(async (name) => {
  const store = await encrypted(name);
  const before = await rawMeta(name);
  await rejectsWith(() => store.prepareRekey(PW, PW, FAST), TypeError, 'to samo hasło');
  await rejectsWith(() => store.prepareRekey(PW, PW.normalize('NFD'), FAST), TypeError, 'to samo hasło (NFD)');
  assertEqual(await rawMeta(name), before);
  store.close();
}));

test('ustawienia: PIN i blokada zmienione w innej karcie tuż przed zapisem wymiany klucza zostają (Codex, uwaga 4)', () => withTempDb(async (name) => {
  let other = null;
  const hooks = {
    pause: async (point) => {
      if (point !== 'rekeyBeforeCommit' || !other) return;
      await other.setPin(PW, '135790');
      await other.setLockSettings({ autoLockMinutes: 30, lockOnHide: true });
      other = null;
    },
  };
  const store = await openStore({ name, testHooks: hooks });
  await store.addReminder({ title: SECRET });
  await store.prepareEncryption(PW, { ...FAST, pin: PIN });
  await store.confirmEncryption();
  other = await openStore({ name });
  await other.unlock(PW);
  const keep = other;
  await store.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await store.confirmRekey();
  keep.close();
  assertEqual(await store.getLockSettings(), { pinSet: true, autoLockMinutes: 30, lockOnHide: true });
  await store.lockScreen();
  assertEqual((await store.unlockScreen('135790')).ok, true, 'nowy PIN z drugiej karty działa');
  store.close();
}));
