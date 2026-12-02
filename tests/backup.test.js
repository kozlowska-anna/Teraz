// Kopie zapasowe: format, walidacja importu i atomowa podmiana danych.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import { createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';
import {
  buildBackup, serializeBackup, parseBackup, backupFileName, REMINDER_KEYS_V2,
  BACKUP_FORMAT, BACKUP_FORMAT_VERSION, MAX_FORMAT_VERSION, LIMITS,
} from '../app/src/backup.js';
import { plural, countReminders } from '../app/src/format.js';

// --- pomocnicze ------------------------------------------------------------

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const byId = (a, b) => (a.id < b.id ? -1 : 1);
const now = new Date('2026-11-17T10:00:00.000Z');

/** Zestaw rekordów pokrywający wszystkie warianty pól. */
function fixtures() {
  const category = {
    id: uuidv7(), name: 'Dom', color: 'sage',
    createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-02T08:00:00.000Z', deletedAt: null,
  };
  const reminders = [
    createReminder({ title: 'Aktywne z godziną', notes: 'Opis\nw dwóch liniach „cudzysłów” 😊',
      due: { date: '2026-11-20', time: '09:30' } }, { now }),
    { ...createReminder({ title: 'Wykonane', due: '2026-11-05' }, { now }),
      status: 'done', doneAt: '2026-11-17T14:32:05.120Z', updatedAt: '2026-11-17T14:32:05.120Z' },
    { ...createReminder({ title: 'Usunięte' }, { now }), deletedAt: '2026-11-16T07:00:00.000Z' },
    { ...createReminder({ title: 'Na teraz, z kategorią' }, { now }), focusRank: 'a0', categoryId: category.id },
    createReminder({ title: 'Bez terminu' }, { now }),
  ];
  return { reminders, categories: [category] };
}

function backupText(data, mutate) {
  // Głęboka kopia: buildBackup kopiuje listy, ale nie rekordy — modyfikacje
  // w jednym przypadku testowym nie mogą przeciekać do następnych.
  const b = buildBackup(structuredClone(data), { now });
  if (mutate) mutate(b);
  return serializeBackup(b);
}

function errorsOf(text, opts) {
  const res = parseBackup(text, opts);
  assert(!res.ok, 'plik powinien zostać odrzucony');
  return res.errors.join(' | ');
}

// --- eksport ---------------------------------------------------------------

test('kopia: eksport pustej bazy daje poprawny, wersjonowany plik', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const text = serializeBackup(buildBackup(await store.exportAll(), { now }));
  store.close();
  const json = JSON.parse(text);
  assertEqual(json.format, BACKUP_FORMAT);
  assertEqual(json.formatVersion, BACKUP_FORMAT_VERSION);
  assertEqual(json.exportedAt, now.toISOString());
  assertEqual(json.reminders, []);
  assertEqual(json.categories, []);
  assert(/nieszyfrowana/i.test(json.note), 'plik zawiera ostrzeżenie');
  assert(text.endsWith('\n'));
  const parsed = parseBackup(text);
  assert(parsed.ok);
  assertEqual(parsed.backup.summary, { total: 0, open: 0, done: 0, deleted: 0, categories: 0 });
}));

test('kopia: eksport niepustej bazy zawiera wszystkie rekordy, także wykonane i usunięte', () => withTempDb(async (name) => {
  const data = fixtures();
  const store = await openStore({ name });
  await store.replaceAll(data);
  const exported = await store.exportAll();
  store.close();
  assertEqual(exported.reminders.length, 5);
  assertEqual(exported.categories.length, 1);
  const summary = parseBackup(serializeBackup(buildBackup(exported, { now }))).backup.summary;
  assertEqual(summary, { total: 5, open: 3, done: 1, deleted: 1, categories: 1 });
}));

test('kopia: nazwa pliku z lokalną datą', () => {
  assertEqual(backupFileName(new Date(2026, 10, 17, 23, 59)), 'teraz-backup-2026-11-17.json');
  assertEqual(backupFileName(new Date(2027, 0, 1, 0, 1)), 'teraz-backup-2027-01-01.json');
});

// --- odtworzenie -----------------------------------------------------------

test('kopia: eksport → import do innej bazy → dane identyczne co do pola', () => withTempDb(async (a) => withTempDb(async (b) => {
  const data = fixtures();
  const source = await openStore({ name: a });
  await source.replaceAll(data);
  const text = serializeBackup(buildBackup(await source.exportAll(), { now }));
  const original = await source.exportAll();
  source.close();

  const parsed = parseBackup(text);
  assert(parsed.ok, parsed.errors?.join(' | '));
  const target = await openStore({ name: b });
  await target.addReminder({ title: 'to zniknie — import zastępuje dane' });
  await target.replaceAll(parsed.backup);
  const restored = await target.exportAll();
  target.close();

  assertEqual(restored.reminders.sort(byId), original.reminders.sort(byId));
  assertEqual(restored.categories, original.categories);
})));

test('kopia: zachowane są wszystkie pola przypomnienia (bez dodatkowych)', () => {
  const data = fixtures();
  const parsed = parseBackup(backupText(data));
  assert(parsed.ok);
  for (const r of parsed.backup.reminders) {
    assertEqual(Object.keys(r).sort(), [...REMINDER_KEYS_V2].sort());
    const src = data.reminders.find((x) => x.id === r.id);
    assertEqual(r, src, `rekord ${r.title}:`);
  }
});

test('kopia: dane po imporcie przetrwają ponowne otwarcie bazy', () => withTempDb(async (name) => {
  const data = fixtures();
  let store = await openStore({ name });
  await store.replaceAll(parseBackup(backupText(data)).backup);
  store.close();
  store = await openStore({ name });
  const after = await store.exportAll();
  assertEqual(after.reminders.sort(byId), [...data.reminders].sort(byId));
  assertEqual((await store.listReminders()).length, 4, 'usunięte nadal ukryte na liście:');
  store.close();
}));

// --- walidacja: odrzucanie -------------------------------------------------

test('import: odrzuca uszkodzony lub obcy plik', () => {
  const good = backupText(fixtures());
  assert(/JSON/.test(errorsOf(good.slice(0, good.length / 2))), 'obcięty plik');
  assert(/JSON/.test(errorsOf('')), 'pusty plik');
  for (const t of ['null', '[]', '"tekst"', '42', '{}', '{"format":"inna-aplikacja","formatVersion":1}']) {
    assert(/nie jest plik kopii/i.test(errorsOf(t)), `obcy plik: ${t}`);
  }
});

test('import: odrzuca nieobsługiwaną wersję formatu i danych', () => {
  const data = fixtures();
  assert(/nowszej wersji/.test(errorsOf(backupText(data, (b) => { b.formatVersion = MAX_FORMAT_VERSION + 1; }))));
  for (const v of [0, -1, 1.5, '1', null]) {
    assert(/wersja formatu/i.test(errorsOf(backupText(data, (b) => { b.formatVersion = v; }))), `formatVersion ${v}`);
  }
  assert(/wersja danych/i.test(errorsOf(backupText(data, (b) => { b.schemaVersion = 3; }))));
  assert(/wersja rekordu/i.test(errorsOf(backupText(data, (b) => { b.reminders[0].schemaVersion = 1; }))));
});

test('import: odrzuca niepoprawne i zduplikowane identyfikatory', () => {
  const data = fixtures();
  assert(/identyfikator/i.test(errorsOf(backupText(data, (b) => { b.reminders[1].id = 'abc'; }))));
  assert(/identyfikator/i.test(errorsOf(backupText(data, (b) => { b.reminders[1].id = 42; }))));
  assert(/powtórzony identyfikator/.test(errorsOf(backupText(data, (b) => { b.reminders[2].id = b.reminders[0].id; }))));
  assert(/brakuje pól: id/.test(errorsOf(backupText(data, (b) => { delete b.reminders[0].id; }))));
  assert(/Kategoria.*powtórzony/.test(errorsOf(backupText(data, (b) => { b.categories.push({ ...b.categories[0] }); }))));
});

test('import: odrzuca niepoprawną treść rekordów i wskazuje miejsce błędu', () => {
  const data = fixtures();
  const cases = [
    [(b) => { b.reminders[0].title = ''; }, /Tytuł/],
    [(b) => { b.reminders[0].due = { date: '2026-02-30', time: null }; }, /data terminu/],
    [(b) => { b.reminders[0].due = { date: '2026-11-20' }; }, /termin: brakuje pól: time/],
    [(b) => { b.reminders[0].due = '2026-11-20'; }, /due/],
    [(b) => { b.reminders[0].status = 'overdue'; }, /status/],
    [(b) => { b.reminders[0].createdAt = '17.11.2026'; }, /data utworzenia/],
    [(b) => { b.reminders[0].doneAt = '2026-13-45T10:00:00.000Z'; }, /data wykonania/],
    [(b) => { b.reminders[0].focusRank = 3; }, /Na teraz/],
    [(b) => { b.reminders[0] = 'tekst'; }, /nie jest obiekt/],
    [(b) => { b.categories[0].color = '#ff0000'; }, /kolor/],
  ];
  for (const [mutate, pattern] of cases) {
    const msg = errorsOf(backupText(data, mutate));
    assert(pattern.test(msg), `oczekiwano ${pattern}: ${msg}`);
    assert(/nr \d+/.test(msg), `brak wskazania miejsca: ${msg}`);
  }
});

test('import: nieznane pola są odrzucane; plik nie może zmienić prototypów', () => {
  const data = fixtures();
  assert(/nieznane pola: extra/.test(errorsOf(backupText(data, (b) => { b.reminders[0].extra = 1; }))));
  assert(/nieznane pola: script/.test(errorsOf(backupText(data, (b) => { b.script = 'alert(1)'; }))));
  const evil = backupText(data).replace('"format":', '"__proto__": {"polluted": true}, "format":');
  assert(/__proto__/.test(errorsOf(evil)));
  assertEqual({}.polluted, undefined, 'Object.prototype nietknięty:');
});

test('import: limity rozmiaru pliku i liczby rekordów', () => {
  const text = backupText(fixtures());
  assert(/za duży/.test(errorsOf(text, { maxBytes: 100 })));
  assert(text.length < LIMITS.maxFileBytes);
  assert(/Za dużo przypomnień/.test(errorsOf(backupText({ reminders: [] }, (b) => {
    b.reminders = Array(LIMITS.maxReminders + 1).fill(0);
  }))));
});

test('import: liczba błędów w komunikacie jest ograniczona', () => {
  const text = backupText(fixtures(), (b) => {
    b.reminders = Array.from({ length: 40 }, () => ({ ...b.reminders[0], id: uuidv7(), title: '' }));
  });
  const res = parseBackup(text);
  assertEqual(res.errors.length, LIMITS.maxErrorsShown + 1);
  assert(/kolejnych błędów/.test(res.errors.at(-1)));
});

// --- atomowość -------------------------------------------------------------

test('import: walidacja i podgląd (bez potwierdzenia = anulowanie) nie zmieniają bazy', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const mine = await store.addReminder({ title: 'Moje', due: '2026-11-20' });
  const before = await store.exportAll();
  const parsed = parseBackup(backupText(fixtures())); // plik poprawny, ale import nie zostaje potwierdzony
  assert(parsed.ok);
  assertEqual(await store.exportAll(), before);
  assertEqual(await store.getReminder(mine.id), mine);
  store.close();
}));

test('import: błędny rekord → nic nie zostaje zapisane ani usunięte', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'Ważne 1' });
  await store.addReminder({ title: 'Ważne 2', due: '2026-12-24' });
  const before = await store.exportAll();
  const bad = fixtures();
  bad.reminders[3] = { ...bad.reminders[3], status: 'zepsute' };
  await assertRejects(() => store.replaceAll(bad), /status/);
  assertEqual(await store.exportAll(), before);
  store.close();
}));

test('import: błąd w trakcie zapisu (powtórzony klucz po wyczyszczeniu) → pełne wycofanie', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'Ważne 1' });
  await store.addReminder({ title: 'Ważne 2' });
  const before = await store.exportAll();

  // Powtórzone identyfikatory odrzuca już kontrola danych przed transakcją (validateDataset)…
  const dup = fixtures();
  dup.reminders.push({ ...dup.reminders[0] });
  await assertRejects(() => store.replaceAll(dup));
  assertEqual(await store.exportAll(), before, 'przypomnienia i kategorie nietknięte:');

  const dupCat = fixtures();
  dupCat.categories.push({ ...dupCat.categories[0] });
  await assertRejects(() => store.replaceAll(dupCat));
  assertEqual(await store.exportAll(), before, 'błąd w kategoriach wycofuje też przypomnienia:');

  // …a błąd W transakcji — po clear() i zapisie nowych rekordów — wycofuje wszystko.
  await assertRejects(() => store.replaceAll(fixtures(), { failAfterClear: true }), /testu/);
  assertEqual(await store.exportAll(), before, 'błąd po wyczyszczeniu i zapisie wycofuje wszystko:');
  store.close();

  const reopened = await openStore({ name });
  assertEqual(await reopened.exportAll(), before, 'po ponownym otwarciu nadal stare dane:');
  reopened.close();
}));

// --- formatowanie komunikatów ---------------------------------------------

test('odmiana: przypomnienie / przypomnienia / przypomnień', () => {
  assertEqual([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 102, 112].map((n) => countReminders(n)), [
    '0 przypomnień', '1 przypomnienie', '2 przypomnienia', '4 przypomnienia', '5 przypomnień',
    '11 przypomnień', '12 przypomnień', '14 przypomnień', '21 przypomnień', '22 przypomnienia',
    '25 przypomnień', '102 przypomnienia', '112 przypomnień',
  ]);
  assertEqual(plural(3, 'a', 'b', 'c'), 'b');
});
