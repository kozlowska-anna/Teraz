// Pierwsza migracja bazy: v1 → v2 (magazyn serii, pola seriesId i occurrence).
// Baza v1 jest tworzona DOKŁADNIE jak przez poprzednią wersję aplikacji, z typowymi rekordami.
// Wszystko na tymczasowych bazach teraz-test-<uuid>.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import {
  openStore, deleteDatabase, inspectDatabase, readCurrentData, UpgradeNotConfirmedError, ConcurrentChangeError, DB_VERSION,
} from '../app/src/store.js';
import { buildBackup, serializeBackup, parseBackup, buildVerifiedBackup } from '../app/src/backup.js';
import { createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const T1 = '2026-11-01T08:00:00.000Z';
const T2 = '2026-11-20T17:45:12.345Z';

/** Rekordy w modelu 1, pokrywające wszystkie warianty pól. */
function v1Records() {
  const base = (title, extra = {}) => ({
    id: uuidv7(), schemaVersion: 1, title, notes: null, due: null, categoryId: null, status: 'open',
    doneAt: null, focusRank: null, createdAt: T1, updatedAt: T1, deletedAt: null, ...extra,
  });
  const category = { id: uuidv7(), name: 'Dom', color: 'sage', createdAt: T1, updatedAt: T1, deletedAt: null };
  const reminders = [
    base('Z opisem i godziną', { notes: 'Linia 1\nLinia 2 „cudzysłów” 😊', due: { date: '2026-11-25', time: '09:30' }, updatedAt: T2 }),
    base('Na teraz', { focusRank: 'a0', categoryId: category.id }),
    base('Wykonane', { status: 'done', doneAt: T2, updatedAt: T2, due: { date: '2026-11-05', time: null } }),
    base('Usunięte', { deletedAt: T2, updatedAt: T2 }),
    base('Bez niczego'),
  ];
  return { reminders, categories: [category] };
}

/** Tworzy bazę w wersji 1 tak, jak robiła to poprzednia wersja aplikacji. */
function createV1Db(name, { reminders, categories }) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const rs = db.createObjectStore('reminders', { keyPath: 'id' });
      rs.createIndex('byUpdatedAt', 'updatedAt');
      db.createObjectStore('categories', { keyPath: 'id' });
      const meta = db.createObjectStore('meta', { keyPath: 'key' });
      for (const r of reminders) rs.add(r);
      for (const c of categories) req.transaction.objectStore('categories').add(c);
      meta.add({ key: 'probe', value: 'zostaje' });
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  });
}

const byId = (a, b) => (a.id < b.id ? -1 : 1);

test('migracja v1 → v2: każde przypomnienie zachowuje wszystkie pola, dostaje tylko seriesId i occurrence = null', () => withTempDb(async (name) => {
  const v1 = v1Records();
  await createV1Db(name, v1);
  assertEqual(await inspectDatabase(name), { exists: true, version: 1 });

  const store = await openStore({ name, allowUpgradeFrom: 1 });
  const after = await store.exportAll();
  store.close();

  assertEqual(await inspectDatabase(name), { exists: true, version: DB_VERSION });
  const expected = v1.reminders.map((r) => ({ ...r, schemaVersion: 2, seriesId: null, occurrence: null })).sort(byId);
  assertEqual(after.reminders.sort(byId), expected, 'przypomnienia:');
  assertEqual(after.categories, v1.categories, 'kategorie bez zmian:');
  assertEqual(after.series, [], 'pusty magazyn serii:');
}));

test('migracja v1 → v2: widoki działają po migracji (lista, Na teraz, Historia, usunięte ukryte)', () => withTempDb(async (name) => {
  await createV1Db(name, v1Records());
  const store = await openStore({ name, allowUpgradeFrom: 1 });
  const list = await store.listReminders();
  assertEqual(list.length, 4, 'usunięte ukryte:');
  const added = await store.addReminder({ title: 'Po migracji' });
  assertEqual([added.schemaVersion, added.seriesId, added.occurrence], [2, null, null]);
  store.close();
}));

test('migracja v1 → v2: przerwanie w połowie — wszystko cofnięte, baza dalej w wersji 1 z nietkniętymi danymi', () => withTempDb(async (name) => {
  const v1 = v1Records();
  await createV1Db(name, v1);
  await assertRejects(() => openStore({ name, allowUpgradeFrom: 1, failMigrationAfter: 2 }), /cofnięta/);

  assertEqual(await inspectDatabase(name), { exists: true, version: 1 }, 'wersja bez zmian:');
  const data = await readCurrentData(name);
  assertEqual(data.reminders.sort(byId), [...v1.reminders].sort(byId), 'przypomnienia jak przed próbą:');
  assertEqual(data.series, [], 'brak magazynu serii:');

  // Kolejna, zwykła próba się udaje.
  const store = await openStore({ name, allowUpgradeFrom: 1 });
  assertEqual((await store.exportAll()).reminders.length, v1.reminders.length);
  store.close();
}));

test('migracja v1 → v2: nieoczekiwany rekord przerywa migrację zamiast go zgadywać', () => withTempDb(async (name) => {
  const v1 = v1Records();
  v1.reminders[2] = { ...v1.reminders[2], schemaVersion: 7 };
  await createV1Db(name, v1);
  await assertRejects(() => openStore({ name, allowUpgradeFrom: 1 }), /Nieoczekiwany rekord/);
  assertEqual(await inspectDatabase(name), { exists: true, version: 1 });
}));

test('migracja v1 → v2: kopia sprzed migracji (format 1) wczytuje się po migracji bez strat', () => withTempDb(async (name) => {
  const v1 = v1Records();
  await createV1Db(name, v1);
  // Krok „kopia przed migracją”: odczyt bazy v1 bez jej zmiany i zapis w formacie 1.
  const before = await readCurrentData(name);
  const text = serializeBackup(buildBackup(before, { formatVersion: before.version, schemaVersion: before.version }));
  assertEqual(JSON.parse(text).formatVersion, 1);

  const store = await openStore({ name, allowUpgradeFrom: 1 }); // migracja
  const migrated = await store.exportAll();
  await store.addReminder({ title: 'zniknie — import zastępuje dane' });
  const parsed = parseBackup(text);
  assert(parsed.ok, parsed.errors?.join(' | '));
  await store.replaceAll(parsed.backup);
  const restored = await store.exportAll();
  store.close();
  assertEqual(restored.reminders.sort(byId), migrated.reminders.sort(byId), 'jak po migracji:');
  assertEqual(restored.categories, migrated.categories);
}));

test('migracja v1 → v2: para [seria, numer wystąpienia] jest unikalna w bazie (druga linia obrony)', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'zostaje' });
  const seriesId = uuidv7();
  const series = [{
    id: seriesId, schemaVersion: 1, rule: { mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-11-23', weekdays: null },
    time: null, status: 'active', createdAt: T1, updatedAt: T1, deletedAt: null,
  }];
  const occ = (title, occurrence) => ({
    id: uuidv7(), schemaVersion: 2, title, notes: null, due: null, categoryId: null, status: 'done', doneAt: T2,
    focusRank: null, createdAt: T1, updatedAt: T2, deletedAt: null, seriesId, occurrence,
  });
  await assertRejects(() => store.replaceAll({ reminders: [occ('A', 0), occ('B', 0)], series }));
  assertEqual((await store.exportAll()).reminders.map((r) => r.title), ['zostaje'], 'baza bez zmian:');
  await store.replaceAll({ reminders: [occ('A', 0), occ('B', 1)], series });
  assertEqual((await store.exportAll()).series.length, 1);
  store.close();
}));

// --- drugi przegląd Codex (22.11.2026) -------------------------------------------

/** Surowe połączenie z bazą (jak inna karta albo narzędzie przeglądarki). */
function rawOpen(name, version) {
  return new Promise((resolve, reject) => {
    const req = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

test('migracja bez potwierdzenia jest przerywana — baza v1 i dane nietknięte (uwaga 1)', () => withTempDb(async (name) => {
  const v1 = v1Records();
  await createV1Db(name, v1);
  try {
    await openStore({ name }); // bez allowUpgradeFrom
    assert(false, 'oczekiwano błędu');
  } catch (err) {
    assert(err instanceof UpgradeNotConfirmedError, `zły błąd: ${err?.name} ${err?.message}`);
    assertEqual(err.fromVersion, 1);
  }
  await assertRejects(() => openStore({ name, allowUpgradeFrom: 3 }), /nie potwierdzono/, 'potwierdzenie innej wersji:');
  assertEqual(await inspectDatabase(name), { exists: true, version: 1 });
  assertEqual((await readCurrentData(name)).reminders.sort(byId), [...v1.reminders].sort(byId));
}));

test('wyścig: baza v1 powstaje między sprawdzeniem a otwarciem — migracja nie rusza bez zgody (uwaga 1)', () => withTempDb(async (name) => {
  const info = await inspectDatabase(name);
  assertEqual(info.exists, false);
  await createV1Db(name, v1Records()); // „inna karta” w starszej wersji tworzy bazę z danymi
  await assertRejects(() => openStore({ name, allowUpgradeFrom: info.exists ? info.version : null }), /nie potwierdzono/);
  assertEqual(await inspectDatabase(name), { exists: true, version: 1 }, 'ponowne sprawdzenie widzi v1 → ekran aktualizacji:');
}));

test('świeża instalacja (brak bazy) nie wymaga potwierdzenia', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'Pierwsze' });
  store.close();
  assertEqual(await inspectDatabase(name), { exists: true, version: DB_VERSION });
}));

test('wyścig: inna karta migruje bazę między ekranem a kopią — kopia odrzucona, a nie „zapisana” (uwaga 2)', () => withTempDb(async (name) => {
  await createV1Db(name, v1Records());
  const shown = await inspectDatabase(name); // ekran aktualizacji pokazał wersję 1
  (await openStore({ name, allowUpgradeFrom: 1 })).close(); // druga karta potwierdziła i zmigrowała
  const data = await readCurrentData(name);
  assertEqual(data.version, DB_VERSION);
  const res = buildVerifiedBackup(data, shown.version);
  assert(!res.ok && res.changed, 'kopia powinna zostać odrzucona jako nieaktualna');
  assert(/innej karcie/.test(res.error), res.error);
}));

test('kopia przed migracją: zgodna wersja → poprawny plik formatu 1 z wszystkimi rekordami (uwaga 2)', () => withTempDb(async (name) => {
  const v1 = v1Records();
  await createV1Db(name, v1);
  const res = buildVerifiedBackup(await readCurrentData(name), 1);
  assert(res.ok, res.error);
  assertEqual(res.count, v1.reminders.length);
  const json = JSON.parse(res.text);
  assertEqual([json.formatVersion, json.schemaVersion, 'series' in json], [1, 1, false]);
  // Plik niezgodny z deklarowaną wersją nie przejdzie sprawdzenia.
  const wrong = { ...v1.reminders[0], schemaVersion: 2, seriesId: null, occurrence: null };
  const broken = { version: 1, reminders: [wrong], categories: [], series: [] };
  assert(!buildVerifiedBackup(broken, 1).ok, 'rekordy w złej wersji');
}));

test('licznik zmian: każdy zapis go podnosi (uwaga 3)', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r0 = await store.getRevision();
  const r = await store.addReminder({ title: 'A' });
  const r1 = await store.getRevision();
  await store.pinReminder(r.id);
  const r2 = await store.getRevision();
  await store.exportAll();
  const r3 = await store.getRevision();
  assert(r1 > r0 && r2 > r1, `licznik rośnie: ${r0} ${r1} ${r2}`);
  assertEqual(r3, r2, 'odczyt nie zmienia licznika:');
  store.close();
}));

test('wyścig: druga karta zapisuje między podglądem a potwierdzeniem importu — import przerwany, jej zmiana zostaje (uwaga 3)', () => withTempDb(async (name) => {
  const tabA = await openStore({ name });
  const tabB = await openStore({ name });
  await tabA.addReminder({ title: 'Przed importem' });
  const file = { reminders: [createReminder({ title: 'Z pliku' })], categories: [], series: [] };

  const revision = await tabA.getRevision(); // podgląd w karcie A
  const fresh = await tabB.addReminder({ title: 'Nowe z karty B' }); // zapis w karcie B
  try {
    await tabA.replaceAll(file, { expectedRevision: revision });
    assert(false, 'oczekiwano błędu');
  } catch (err) {
    assert(err instanceof ConcurrentChangeError, `zły błąd: ${err?.name} ${err?.message}`);
  }
  const titles = (await tabA.exportAll()).reminders.map((r) => r.title).sort();
  assertEqual(titles, ['Nowe z karty B', 'Przed importem'], 'nic nie skasowano:');
  assert(await tabB.getReminder(fresh.id));

  // Nowy podgląd → import się udaje.
  await tabA.replaceAll(file, { expectedRevision: await tabA.getRevision() });
  assertEqual((await tabB.exportAll()).reminders.map((r) => r.title), ['Z pliku']);
  tabA.close();
  tabB.close();
}));

test('replaceAll: pełna kontrola przed wyczyszczeniem — osierocone wystąpienie, zła seria, zła kategoria, dwa otwarte (uwaga 4)', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await store.addReminder({ title: 'zostaje' });
  const before = await store.exportAll();
  const seriesId = uuidv7();
  const s = {
    id: seriesId, schemaVersion: 1, rule: { mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-11-23', weekdays: null },
    time: null, status: 'active', createdAt: T1, updatedAt: T1, deletedAt: null,
  };
  const occ = (occurrence, status = 'open') => ({
    ...createReminder({ title: `W${occurrence}` }), seriesId, occurrence, status, doneAt: status === 'done' ? T2 : null,
  });
  const badCategory = { id: uuidv7(), name: '', color: 'sage', createdAt: T1, updatedAt: T1, deletedAt: null };
  const cases = [
    [{ reminders: [occ(0)], series: [] }, /nieistniejącą serię/],
    [{ reminders: [occ(0)], series: [{ ...s, status: 'paused' }] }, /status serii/],
    [{ reminders: [occ(0)], series: [{ ...s, time: '7:00' }] }, /godzina/],
    [{ reminders: [], categories: [badCategory] }, /nazwa/],
    [{ reminders: [occ(0), occ(1)], series: [s] }, /więcej niż jedno otwarte/],
    [{ reminders: [occ(0, 'done'), occ(0)], series: [s] }, /powtórzony numer wystąpienia/],
    [{ reminders: [{ ...occ(0), occurrence: Number.MAX_SAFE_INTEGER + 1 }], series: [s] }, /numer wystąpienia/],
  ];
  for (const [data, pattern] of cases) {
    await assertRejects(() => store.replaceAll(data), pattern, String(pattern));
    assertEqual(await store.exportAll(), before, `${pattern} — baza bez zmian:`);
  }
  store.close();
}));

test('migracja zachowuje zawartość magazynu meta (uwaga 6)', () => withTempDb(async (name) => {
  await createV1Db(name, v1Records());
  (await openStore({ name, allowUpgradeFrom: 1 })).close();
  const db = await rawOpen(name);
  const probe = await new Promise((resolve, reject) => {
    const req = db.transaction('meta').objectStore('meta').get('probe');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  assertEqual(probe, { key: 'probe', value: 'zostaje' });
}));

test('indeks [seria, wystąpienie]: zwykłe przypomnienia (null) go omijają, para wystąpienia jest unikalna (uwaga 6)', () => withTempDb(async (name) => {
  (await openStore({ name })).close();
  const db = await rawOpen(name);
  const store = (mode) => db.transaction('reminders', mode).objectStore('reminders');
  const done = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = (event) => { event.preventDefault(); reject(req.error); };
  });
  const plain = () => createReminder({ title: 'zwykłe' });
  const seriesId = uuidv7();
  await done(store('readwrite').add(plain()));
  await done(store('readwrite').add(plain())); // dwa razy [null, null] — bez konfliktu
  await done(store('readwrite').add({ ...plain(), seriesId, occurrence: 0 }));
  assertEqual(await done(store('readonly').index('bySeriesOccurrence').count()), 1, 'w indeksie tylko wystąpienie:');
  assertEqual(await done(store('readonly').count()), 3);
  let rejected = false;
  try {
    await done(store('readwrite').add({ ...plain(), seriesId, occurrence: 0 }));
  } catch (err) {
    rejected = err?.name === 'ConstraintError';
  }
  assert(rejected, 'powtórzona para odrzucona przez bazę');
  db.close();
}));
