// ADR 0004, krok 2: magazyn z zaszyfrowaną treścią. Każdy test na osobnej, tymczasowej bazie.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import {
  openStore, deleteDatabase, inspectDatabase, DB_VERSION, LockedError, EncryptionChangedError,
  EncryptionCorruptError, PlainExportBlockedError, readCurrentData,
} from '../app/src/store.js';
import { EditConflictError, createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';
import { WrongSecretError } from '../app/src/crypto.js';

const FAST = { iterations: 100000 };
const PW = 'hasło testowe 123';
const SECRET = 'Tajna sprawa Żółw';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

/** Surowa zawartość bazy z dysku (z pominięciem magazynu), jak zobaczyłby ją ktoś z kopią plików. */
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

/** Bezpośredni zapis do magazynu z pominięciem aplikacji (symulacja uszkodzenia). */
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

/** Włączenie w dwóch krokach, jak w interfejsie: kod odzyskiwania, potem zatwierdzenie. */
async function enable(store, password, { iterations, ...rest } = {}) {
  const { recoveryCode } = await store.prepareEncryption(password, iterations ? { iterations } : {});
  await store.confirmEncryption(rest);
  return { recoveryCode };
}

const encRowOf = (dump) => dump.meta.find((m) => m.key === 'encryption') ?? null;
const sortById = (x) => [...x].sort((p, q) => (p.id < q.id ? -1 : 1));

function assertNoPlaintext(dump, words) {
  const text = JSON.stringify(dump);
  for (const w of words) assert(!text.includes(w), `na dysku jest jawny tekst: ${w}`);
}

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

test('baza v3: aktualizacja z v2 bez ekranu potwierdzenia (nie zmienia danych)', () => withTempDb(async (name) => {
  const v2 = await openStore({ name, version: 2 });
  const r = await v2.addReminder({ title: 'Z wersji 2' });
  v2.close();
  const store = await openStore({ name });
  assertEqual(DB_VERSION, 3);
  assertEqual(await inspectDatabase(name), { exists: true, version: 3 });
  assertEqual((await store.getReminder(r.id)).title, 'Z wersji 2');
  store.close();
}));

test('szyfrowanie: włączenie szyfruje całą treść na dysku, aplikacja widzi ją jak dawniej', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const a = await store.addReminder({ title: SECRET, notes: 'Opis pod kluczem' });
  const b = await store.addReminder({ title: 'Druga sprawa' });
  await store.completeReminder(b.id);
  const before = await store.listReminders({ includeDeleted: true });
  const revision = await store.getRevision();

  const { recoveryCode } = await store.prepareEncryption(PW, FAST);
  assert(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/.test(recoveryCode), recoveryCode);
  assertEqual(encRowOf(await rawDump(name)), null, 'przed potwierdzeniem kodu baza bez zmian');
  await store.confirmEncryption({ batchSize: 1 });

  const dump = await rawDump(name);
  assertNoPlaintext(dump, [SECRET, 'Opis pod kluczem', 'Druga sprawa', PW, recoveryCode]);
  assert(dump.reminders.every((r) => r.enc && r.title === null && r.notes === null), 'wszystkie rekordy zaszyfrowane');
  assertEqual(dump.meta.find((m) => m.key === 'encryption').state, 'on');
  // Treść i daty bez zmian (szyfrowanie to nie zmiana treści — updatedAt zostaje).
  assertEqual(sortById(await store.listReminders({ includeDeleted: true })), sortById(before));
  assert(await store.getRevision() > revision, 'licznik zmian rośnie (podgląd importu się unieważnia)');
  assertEqual((await store.getReminder(a.id)).notes, 'Opis pod kluczem');
  const { keyId, ...info } = await store.getEncryption();
  assertEqual(info, { enabled: true, state: 'on', locked: false, changed: false, corrupt: false, screenLocked: false });
  assert(/^[0-9a-f-]{36}$/.test(keyId), `identyfikator klucza: ${keyId}`);
  store.close();
}));

test('szyfrowanie: po ponownym otwarciu baza jest zablokowana do podania hasła', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const a = await store.addReminder({ title: SECRET });
  await enable(store, PW, FAST);
  store.close();

  store = await openStore({ name });
  assertEqual((await store.getEncryption()).locked, true);
  await rejectsWith(() => store.listReminders(), LockedError, 'lista');
  await rejectsWith(() => store.addReminder({ title: 'x' }), LockedError, 'dodawanie');
  await rejectsWith(() => store.exportAll(), LockedError, 'eksport');
  await rejectsWith(() => store.prepareEncryption('inne hasło 12345', FAST), LockedError, 'ponowne włączenie');
  await rejectsWith(() => store.unlock('złe hasło 1234'), WrongSecretError, 'złe hasło');
  await store.unlock(PW);
  assertEqual((await store.getReminder(a.id)).title, SECRET);

  store.lock();
  await rejectsWith(() => store.getReminder(a.id), LockedError, 'po zablokowaniu');
  store.close();
}));

test('szyfrowanie: dodawanie, edycja, seria i „Cofnij” działają, a na dysku nie ma jawnej treści', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await enable(store, PW, FAST);
  const r = await store.addReminder({ title: 'Rachunek Zielony', due: { date: '2026-11-23', time: null } });
  const edited = await store.editReminder(r.id, { title: 'Rachunek Niebieski', notes: 'Nr konta w szufladzie' }, { base: r });
  assertEqual(edited.changed, true);
  assertEqual(edited.reminder.title, 'Rachunek Niebieski');
  assertEqual((await store.editReminder(r.id, { title: 'Rachunek Niebieski', notes: 'Nr konta w szufladzie' })).changed, false);

  await store.makeRecurring(r.id, { mode: 'fixed', unit: 'month', interval: 1 }, { now: new Date('2026-11-22T10:00:00Z') });
  const done = await store.completeOccurrence(r.id, { now: new Date('2026-11-22T11:00:00Z') });
  assertEqual(done.changed, true);
  assertEqual(done.successor.title, 'Rachunek Niebieski');
  assertEqual(done.successor.notes, 'Nr konta w szufladzie');
  assertEqual(done.reminder.title, 'Rachunek Niebieski');

  const dump = await rawDump(name);
  assertNoPlaintext(dump, ['Zielony', 'Niebieski', 'szufladzie']);
  const succDisk = dump.reminders.find((x) => x.id === done.successor.id);
  const predDisk = dump.reminders.find((x) => x.id === r.id);
  assertEqual(succDisk.enc, predDisk.enc, 'następca kopiuje zaszyfrowaną treść bez zmian');

  const undo = await store.undoCompleteOccurrence(done.undo, { now: new Date('2026-11-22T11:01:00Z') });
  assertEqual(undo.changed, true);
  assertEqual(undo.reminder.title, 'Rachunek Niebieski');
  store.close();
}));

test('szyfrowanie: edycja wykrywa zmianę w międzyczasie także przy zaszyfrowanej treści', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await enable(store, PW, FAST);
  const r = await store.addReminder({ title: 'Wersja 1' });
  const other = await openStore({ name });
  await other.unlock(PW);
  await other.editReminder(r.id, { title: 'Wersja z drugiej karty', notes: null }, { base: r });
  await assertRejects(() => store.editReminder(r.id, { title: 'Wersja z tej karty', notes: null }, { base: r }));
  try {
    await store.editReminder(r.id, { title: 'Wersja z tej karty', notes: null }, { base: r });
  } catch (err) { assert(err instanceof EditConflictError, err?.name); }
  assertEqual((await store.getReminder(r.id)).title, 'Wersja z drugiej karty');
  other.close();
  store.close();
}));

test('szyfrowanie: karta otwarta przed włączeniem nie zapisze jawnej treści', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'Wspólna' });
  const oldTab = await openStore({ name });
  await enable(store, PW, FAST);
  await rejectsWith(() => oldTab.addReminder({ title: 'Jawna z dawnej karty' }), EncryptionChangedError, 'dodanie');
  await rejectsWith(() => oldTab.rescheduleReminder(r.id, 'tomorrow'), EncryptionChangedError, 'termin');
  await rejectsWith(() => oldTab.listReminders(), EncryptionChangedError, 'odczyt');
  assertNoPlaintext(await rawDump(name), ['Jawna z dawnej karty', 'Wspólna']);
  oldTab.close();
  store.close();
}));

test('szyfrowanie: przerwane włączanie dokańcza się przy odblokowaniu, nic nie ginie', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const titles = ['Pierwsza A', 'Druga B', 'Trzecia C', 'Czwarta D'];
  for (const title of titles) await store.addReminder({ title });
  await assertRejects(() => enable(store, PW, { ...FAST, batchSize: 1, failAfterBatches: 2 }), /Przerwanie/);
  store.close();

  let dump = await rawDump(name);
  assertEqual(dump.reminders.filter((r) => r.enc).length, 2, 'połowa zaszyfrowana');
  assertEqual(dump.meta.find((m) => m.key === 'encryption').state, 'migrating');

  store = await openStore({ name });
  assertEqual((await store.getEncryption()).locked, true);
  assertEqual((await store.unlock(PW)).state, 'on');
  dump = await rawDump(name);
  assertNoPlaintext(dump, titles);
  assertEqual((await store.listReminders()).map((r) => r.title).sort(), [...titles].sort());
  store.close();
}));

test('szyfrowanie: wyłączenie przywraca jawną treść i bazę bez blokady', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const r = await store.addReminder({ title: SECRET, notes: 'opis' });
  await enable(store, PW, FAST);
  await rejectsWith(() => store.disableEncryption('złe hasło 1234'), WrongSecretError, 'złe hasło');
  await store.disableEncryption(PW, { batchSize: 1 });
  const dump = await rawDump(name);
  assert(dump.reminders.every((x) => x.enc === undefined), 'brak zaszyfrowanych rekordów');
  assert(!dump.meta.some((m) => m.key === 'encryption'), 'brak klucza w bazie');
  assertEqual(await store.getEncryption(), { enabled: false, state: 'off', locked: false, changed: false, corrupt: false, screenLocked: false, keyId: null });
  await store.addReminder({ title: 'Po wyłączeniu' });
  store.close();

  store = await openStore({ name });
  assertEqual((await store.getReminder(r.id)).title, SECRET);
  assertEqual((await store.listReminders()).length, 2);
  store.close();
}));

test('szyfrowanie: odzyskanie kodem bez przeszyfrowywania treści; zmiana hasła i nowy kod — wymianą klucza', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const r = await store.addReminder({ title: SECRET });
  const { recoveryCode } = await enable(store, PW, FAST);
  const diskBefore = (await rawDump(name)).reminders;
  store.close();

  store = await openStore({ name });
  await rejectsWith(() => store.recoverWithCode('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ', 'hasło po odzyskaniu'), WrongSecretError, 'zły kod');
  await store.recoverWithCode(recoveryCode.toLowerCase(), 'hasło po odzyskaniu', FAST);
  assertEqual((await store.getReminder(r.id)).title, SECRET);
  assertEqual((await rawDump(name)).reminders, diskBefore, 'odzyskanie: treść na dysku bez zmian');
  store.close();

  store = await openStore({ name });
  await rejectsWith(() => store.unlock(PW), WrongSecretError, 'hasło sprzed odzyskania');
  await store.unlock('hasło po odzyskaniu');
  await store.prepareRekey('hasło po odzyskaniu', 'nowe hasło 4567', FAST);
  await store.confirmRekey();
  assert(JSON.stringify((await rawDump(name)).reminders) !== JSON.stringify(diskBefore), 'wymiana: treść zaszyfrowana na nowo');
  const { recoveryCode: code2 } = await store.prepareRekey('nowe hasło 4567', undefined, FAST);
  await store.confirmRekey();
  for (const gone of ['changePassword', 'prepareRecoveryCode', 'confirmRecoveryCode', 'renewRecoveryCode']) {
    assertEqual(typeof store[gone], 'undefined', `bez obejścia wymiany klucza: ${gone}`);
  }
  store.close();

  store = await openStore({ name });
  await rejectsWith(() => store.recoverWithCode(recoveryCode, 'kolejne hasło 999'), WrongSecretError, 'stary kod');
  await store.recoverWithCode(code2, 'kolejne hasło 999', FAST);
  store.close();
}));

test('szyfrowanie: import (zastąpienie) przy włączonym szyfrowaniu zapisuje treść zaszyfrowaną', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const plain = await store.addReminder({ title: 'Z kopii Tajne' });
  const data = await store.exportAll();
  await enable(store, PW, FAST);
  await store.replaceAll(data);
  assertNoPlaintext(await rawDump(name), ['Z kopii Tajne']);
  assertEqual((await store.getReminder(plain.id)).title, 'Z kopii Tajne');
  store.close();
}));

test('szyfrowanie: drugi raz włączyć się nie da; zmiana w innej karcie jest wykrywana', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await enable(store, PW, FAST);
  await assertRejects(() => store.prepareEncryption('inne hasło 12345', FAST), /już włączone/);
  const other = await openStore({ name });
  await other.unlock(PW);
  await other.disableEncryption(PW);
  await rejectsWith(() => store.addReminder({ title: 'Po wyłączeniu w innej karcie' }), EncryptionChangedError, 'zapis');
  assertEqual((await store.getEncryption()).changed, true);
  other.close();
  store.close();
}));

test('szyfrowanie: bez potwierdzenia kodu nic się nie zapisuje; potwierdzenie bez przygotowania nie działa', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await assertRejects(() => store.confirmEncryption(), /Najpierw przygotuj/);
  await store.prepareEncryption(PW, FAST);
  store.cancelEncryption();
  await assertRejects(() => store.confirmEncryption(), /Najpierw przygotuj/);
  const dump = await rawDump(name);
  assertEqual(encRowOf(dump), null);
  assertEqual(dump.reminders[0].title, SECRET);
  // Inna karta włączyła w międzyczasie: zatwierdzenie przygotowanego klucza tutaj nie nadpisze jej klucza.
  await store.prepareEncryption(PW, FAST);
  const other = await openStore({ name });
  await enable(other, 'hasło drugiej karty', FAST);
  await rejectsWith(() => store.confirmEncryption(), EncryptionChangedError, 'zatwierdzenie po zmianie w innej karcie');
  store.close();
  const check = await openStore({ name });
  await check.unlock('hasło drugiej karty');
  assertEqual((await check.listReminders())[0].title, SECRET);
  other.close();
  check.close();
}));

test('szyfrowanie: eksport jawnego pliku jest zablokowany, gdy szyfrowanie jest włączone', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await enable(store, PW, FAST);
  await rejectsWith(() => store.exportAll(), PlainExportBlockedError, 'eksport');
  await store.disableEncryption(PW);
  assertEqual((await store.exportAll()).reminders[0].title, SECRET, 'po wyłączeniu eksport działa');
  store.close();
}));

test('szyfrowanie: przerwane wyłączanie dokańcza się przy odblokowaniu', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const titles = ['Raz A', 'Dwa B', 'Trzy C', 'Cztery D'];
  for (const title of titles) await store.addReminder({ title });
  await enable(store, PW, FAST);
  await assertRejects(() => store.disableEncryption(PW, { batchSize: 1, failAfterBatches: 2 }), /Przerwanie/);
  store.close();

  let dump = await rawDump(name);
  assertEqual(encRowOf(dump).state, 'disabling');
  assertEqual(dump.reminders.filter((r) => r.enc).length, 2, 'połowa nadal zaszyfrowana');
  store = await openStore({ name });
  assertEqual((await store.getEncryption()).locked, true);
  assertEqual((await store.unlock(PW)).state, 'off');
  dump = await rawDump(name);
  assertEqual(encRowOf(dump), null);
  assert(dump.reminders.every((r) => r.enc === undefined), 'wszystko jawne');
  assertEqual((await store.listReminders()).map((r) => r.title).sort(), [...titles].sort());
  store.close();
}));

test('szyfrowanie: karta kończąca włączanie nie działa według starego stanu, gdy inna już wyłącza (Codex, uwaga 1)', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const titles = ['Alfa tajne', 'Beta tajne', 'Gamma tajne'];
  for (const title of titles) await store.addReminder({ title });
  await assertRejects(() => enable(store, PW, { ...FAST, batchSize: 1, failAfterBatches: 1 }), /Przerwanie/);
  store.close();

  const tabA = await openStore({ name });
  const tabB = await openStore({ name });
  // B ma klucz i zna stan „migrating”, ale nie skończyła (przerwanie przed pierwszą paczką).
  await assertRejects(() => tabB.unlock(PW, { failAfterBatches: 0 }), /Przerwanie/);
  assertEqual((await tabA.unlock(PW)).state, 'on');
  await assertRejects(() => tabA.disableEncryption(PW, { batchSize: 1, failAfterBatches: 1 }), /Przerwanie/);
  const during = await rawDump(name);
  assertEqual(encRowOf(during).state, 'disabling');

  await rejectsWith(() => tabB.unlock(PW), EncryptionChangedError, 'dokończenie włączania w B');
  await rejectsWith(() => tabB.addReminder({ title: 'Z karty B' }), EncryptionChangedError, 'zapis w B');
  const after = await rawDump(name);
  assertEqual(encRowOf(after), encRowOf(during), 'B nie zmieniła stanu szyfrowania');
  assertEqual(after.reminders, during.reminders, 'B nic nie zapisała');

  // Wznowienie wyłączania w nowej karcie kończy pracę bez strat.
  const tabC = await openStore({ name });
  assertEqual((await tabC.unlock(PW)).state, 'off');
  assertEqual((await tabC.listReminders()).map((r) => r.title).sort(), [...titles].sort());
  tabA.close(); tabB.close(); tabC.close();
}));

test('szyfrowanie: dwie karty kończą to samo włączanie jednocześnie', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const titles = ['Jeden x', 'Dwa x', 'Trzy x', 'Cztery x', 'Pięć x'];
  for (const title of titles) await store.addReminder({ title });
  await assertRejects(() => enable(store, PW, { ...FAST, batchSize: 1, failAfterBatches: 1 }), /Przerwanie/);
  store.close();

  const tabA = await openStore({ name });
  const tabB = await openStore({ name });
  const results = await Promise.allSettled([tabA.unlock(PW, { batchSize: 1 }), tabB.unlock(PW, { batchSize: 1 })]);
  // Wygrać może każda karta; druga albo przejmuje stan „on”, albo dostaje „przeładuj” — nigdy nic nie psuje.
  for (const [i, r] of results.entries()) {
    assert(r.status === 'fulfilled' || r.reason instanceof EncryptionChangedError, `karta ${i}: ${r.reason?.message}`);
  }
  const winner = results[0].status === 'fulfilled' ? tabA : tabB;
  assert(results.some((r) => r.status === 'fulfilled'), 'co najmniej jedna karta kończy');
  const dump = await rawDump(name);
  assertEqual(encRowOf(dump).state, 'on');
  assertNoPlaintext(dump, titles);
  assertEqual((await winner.listReminders()).map((r) => r.title).sort(), [...titles].sort());
  tabA.close(); tabB.close();
}));

test('szyfrowanie: zmiana hasła w innej karcie po niedokończonym włączaniu', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const titles = ['Hasło A', 'Hasło B', 'Hasło C'];
  for (const title of titles) await store.addReminder({ title });
  await assertRejects(() => enable(store, PW, { ...FAST, batchSize: 1, failAfterBatches: 1 }), /Przerwanie/);
  store.close();

  const tabA = await openStore({ name });
  const tabB = await openStore({ name });
  await assertRejects(() => tabA.unlock(PW, { failAfterBatches: 0 }), /Przerwanie/);
  await assertRejects(() => tabB.unlock(PW, { failAfterBatches: 0 }), /Przerwanie/);
  // W trakcie włączania wymiany klucza nie ma — najpierw dokończenie.
  await rejectsWith(() => tabA.prepareRekey(PW, 'nowe hasło 4567', FAST), EncryptionChangedError, 'A: wymiana przed dokończeniem');
  assertEqual((await tabA.unlock(PW)).state, 'on');
  await tabA.prepareRekey(PW, 'nowe hasło 4567', FAST);
  await tabA.confirmRekey();
  // B zna starszy pęk kluczy: niczego nie zapisze i nie nadpisze nowego hasła starym.
  await rejectsWith(() => tabB.unlock(PW), EncryptionChangedError, 'B: dokończenie');
  await rejectsWith(() => tabB.prepareRekey(PW, 'hasło karty B 99', FAST), EncryptionChangedError, 'B: hasło');
  assertEqual(encRowOf(await rawDump(name)).state, 'on');

  const tabC = await openStore({ name });
  await rejectsWith(() => tabC.unlock(PW), Error, 'stare hasło');
  assertEqual((await tabC.unlock('nowe hasło 4567')).state, 'on');
  assertNoPlaintext(await rawDump(name), titles);
  assertEqual((await tabC.listReminders()).map((r) => r.title).sort(), [...titles].sort());
  tabA.close(); tabB.close(); tabC.close();
}));

test('szyfrowanie: uszkodzony wiersz szyfrowania blokuje wszystko i niczego nie odszyfrowuje (Codex, uwaga 4)', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await enable(store, PW, FAST);
  store.close();
  const good = encRowOf(await rawDump(name));
  const variants = [
    { ...good, state: 'disable' },
    (() => { const { state, ...rest } = good; return rest; })(),
    (() => { const { keyId, ...rest } = good; return rest; })(),
    (() => { const { token, ...rest } = good; return rest; })(),
    { ...good, keyring: { ...good.keyring, version: 99 } },
  ];
  for (const [i, bad] of variants.entries()) {
    await rawPut(name, 'meta', bad);
    const before = await rawDump(name);
    store = await openStore({ name });
    const info = await store.getEncryption();
    assertEqual([info.corrupt, info.state], [true, 'corrupt'], `wariant ${i}`);
    await rejectsWith(() => store.unlock(PW), EncryptionCorruptError, `wariant ${i}: odblokowanie`);
    await rejectsWith(() => store.listReminders(), EncryptionCorruptError, `wariant ${i}: lista`);
    await rejectsWith(() => store.addReminder({ title: 'jawne' }), EncryptionCorruptError, `wariant ${i}: zapis`);
    await rejectsWith(() => store.prepareEncryption(PW, FAST), EncryptionCorruptError, `wariant ${i}: włączanie`);
    store.close();
    assertEqual(await rawDump(name), before, `wariant ${i}: baza bez zmian`);
    assertNoPlaintext(before, [SECRET]);
  }
  // Uszkodzenie po otwarciu (karta już odblokowana) też zatrzymuje zapis.
  await rawPut(name, 'meta', good);
  store = await openStore({ name });
  await store.unlock(PW);
  await rawPut(name, 'meta', { ...good, state: 'disable' });
  await rejectsWith(() => store.addReminder({ title: 'jawne' }), EncryptionChangedError, 'zapis po uszkodzeniu');
  await rejectsWith(() => store.disableEncryption(PW), EncryptionCorruptError, 'wyłączanie po uszkodzeniu');
  store.close();
}));

test('szyfrowanie: nazwy kategorii są szyfrowane przy włączaniu, imporcie i odszyfrowane przy wyłączaniu', () => withTempDb(async (name) => {
  const now = new Date('2026-11-23T10:00:00.000Z');
  const iso = now.toISOString();
  const category = { id: uuidv7(now.getTime()), name: 'Kategoria Tajna', color: 'sage', createdAt: iso, updatedAt: iso, deletedAt: null };
  const store = await openStore({ name });
  await store.replaceAll({ reminders: [], categories: [category], series: [] });
  await enable(store, PW, { ...FAST, batchSize: 1 });
  let dump = await rawDump(name);
  assertNoPlaintext(dump, ['Kategoria Tajna']);
  assert(dump.categories[0].name === null && dump.categories[0].enc, 'kategoria zaszyfrowana');

  const imported = { ...category, id: uuidv7(now.getTime() + 1), name: 'Import Ukryty' };
  await store.replaceAll({ reminders: [], categories: [category, imported], series: [] });
  dump = await rawDump(name);
  assertNoPlaintext(dump, ['Kategoria Tajna', 'Import Ukryty']);

  await store.disableEncryption(PW, { batchSize: 1 });
  const out = await store.exportAll();
  assertEqual(sortById(out.categories).map((c) => c.name), sortById([category, imported]).map((c) => c.name));
  assert((await rawDump(name)).categories.every((c) => c.enc === undefined), 'kategorie jawne po wyłączeniu');
  store.close();
}));

test('szyfrowanie: karta otwarta przed włączeniem nie wyeksportuje jawnych danych tuż po rozpoczęciu szyfrowania', () => withTempDb(async (name) => {
  const tabA = await openStore({ name });
  await tabA.addReminder({ title: SECRET });
  const tabB = await openStore({ name }); // zna bazę jawną
  // A zapisuje klucz, ale nie szyfruje jeszcze żadnego rekordu (przerwanie przed pierwszą paczką).
  await assertRejects(() => enable(tabA, PW, { ...FAST, failAfterBatches: 0 }), /Przerwanie/);
  assertEqual((await rawDump(name)).reminders[0].title, SECRET, 'rekord nadal jawny na dysku');
  await rejectsWith(() => tabB.exportAll(), PlainExportBlockedError, 'eksport ze starej karty');
  await rejectsWith(() => readCurrentData(name), PlainExportBlockedError, 'kopia przed migracją');
  tabA.close(); tabB.close();
}));

test('szyfrowanie: równoległe operacje na kluczu w jednej karcie — jedna wygrywa, druga niczego nie nadpisuje', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await enable(store, PW, FAST);
  const NEW = 'nowe hasło 4567';
  // Wyłączanie i wymiana klucza (zmiana hasła) naraz: żadna nie może nadpisać drugiej starym pękiem.
  const { recoveryCode } = await store.prepareRekey(PW, NEW, FAST);
  const [off, change] = await Promise.allSettled([store.disableEncryption(PW), store.confirmRekey()]);
  assertEqual([off, change].filter((r) => r.status === 'fulfilled').length, 1, 'dokładnie jedna wygrywa');
  const loser = off.status === 'rejected' ? off : change;
  assert(loser.reason instanceof EncryptionChangedError, loser.reason?.message);
  store.close();

  const row = encRowOf(await rawDump(name));
  const check = await openStore({ name });
  if (off.status === 'fulfilled') {
    assertEqual(row, null);
  } else {
    assertEqual(row.state, 'on');
    await rejectsWith(() => check.unlock(PW), WrongSecretError, 'stare hasło po zmianie');
    await check.unlock(NEW);
    check.lock();
    await check.recoverWithCode(recoveryCode, 'hasło po odzyskaniu', FAST); // pokazany kod MUSI działać
  }
  assertEqual((await check.listReminders())[0].title, SECRET);
  check.close();
}));

test('szyfrowanie: przy ciągłych zmianach włączanie kończy się czytelnym błędem, bez utraty danych', () => withTempDb(async (name) => {
  // Przed każdym zapisem paczki jawne rekordy są zmieniane „z zewnątrz” → brak postępu.
  const touch = async () => {
    for (const r of (await rawDump(name)).reminders) {
      if (r.enc === undefined) await rawPut(name, 'reminders', { ...r, updatedAt: new Date(Date.parse(r.updatedAt) + 1).toISOString() });
    }
  };
  const store = await openStore({ name, testHooks: { beforeWrite: touch } });
  await store.addReminder({ title: 'Stały rekord' });
  await assertRejects(() => enable(store, PW, { ...FAST, batchSize: 1 }), /ciągle się zmieniają/);
  store.close();

  // Stały dopływ nowych jawnych rekordów: każda paczka robi postęp, ale praca nie trwa bez końca.
  const name2 = `${name}-b`;
  try {
    let added = 0;
    const inflow = async () => { added++; await rawPut(name2, 'reminders', createReminder({ title: `Dopływ ${added}` })); };
    const s2 = await openStore({ name: name2, testHooks: { beforeWrite: inflow } });
    await s2.addReminder({ title: 'Początek' });
    await assertRejects(() => enable(s2, PW, { ...FAST, batchSize: 1 }), /ciągle się zmieniają/);
    assert(added < 100, `granica paczek (${added})`);
    s2.close();
    const again = await openStore({ name: name2 });
    assertEqual((await again.unlock(PW)).state, 'on');
    assertEqual((await again.listReminders()).length, added + 1, 'wszystkie rekordy są i dają się odczytać');
    again.close();
  } finally { await deleteDatabase(name2); }

  const again = await openStore({ name });
  assertEqual((await again.unlock(PW)).state, 'on');
  assertEqual((await again.listReminders())[0].title, 'Stały rekord');
  again.close();
}));

test('szyfrowanie: zły rozmiar paczki jest odrzucany, zanim cokolwiek się zmieni', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'x' });
  await store.prepareEncryption(PW, FAST);
  for (const batchSize of [0, -1, 1.5, '2']) {
    await assertRejects(() => store.confirmEncryption({ batchSize }), /Rozmiar paczki/);
    assertEqual(encRowOf(await rawDump(name)), null, `baza bez zmian (${batchSize})`);
  }
  await store.confirmEncryption();
  const before = await rawDump(name);
  for (const batchSize of [0, -1, 1.5, '2']) {
    await assertRejects(() => store.disableEncryption(PW, { batchSize }), /Rozmiar paczki/);
    await assertRejects(() => store.unlock(PW, { batchSize }), /Rozmiar paczki/);
  }
  assertEqual(await rawDump(name), before, 'baza bez zmian po odrzuceniu');
  store.close();
}));

test('szyfrowanie: hak testowy nie jest dostępny przez metody magazynu i nie dostaje rekordów (Codex, 3. potwierdzenie)', () => withTempDb(async (name) => {
  let called = 0;
  const hook = (...args) => { called++; assertEqual(args.length, 0, 'hak bez argumentów'); };
  let store = await openStore({ name });
  await store.addReminder({ title: SECRET });
  await assertRejects(() => enable(store, PW, { ...FAST, failAfterBatches: 0, beforeWrite: hook }), /Przerwanie/);
  await store.unlock(PW, { beforeWrite: hook });
  assertEqual(called, 0, 'opcja beforeWrite w metodach jest pomijana');
  assertEqual((await store.listReminders())[0].title, SECRET);
  await store.disableEncryption(PW);
  store.close();

  store = await openStore({ name, testHooks: { beforeWrite: hook } });
  await enable(store, PW, FAST);
  assert(called > 0, 'hak z openStore działa w testach');
  assertEqual((await store.listReminders())[0].title, SECRET);
  store.close();
}));

test('szyfrowanie: postęp włączania podaje same liczby i kończy się na 100%', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  for (const title of ['P1', 'P2', 'P3']) await store.addReminder({ title });
  const seen = [];
  await store.prepareEncryption(PW, FAST);
  await store.confirmEncryption({ batchSize: 1, onProgress: (p) => { seen.push(p); throw new Error('błąd paska'); } });
  assert(seen.length >= 2, 'kilka wywołań');
  assert(seen.every((p) => Object.keys(p).sort().join() === 'done,total' && p.total === 3), JSON.stringify(seen));
  assertEqual(seen.at(-1), { done: 3, total: 3 });
  assertEqual((await store.getEncryption()).state, 'on', 'błąd w pasku nie przerywa szyfrowania');
  store.close();
}));
