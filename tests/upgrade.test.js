// Przygotowanie do pierwszej migracji (przegląd Codex, uwagi 4 i 8):
// sprawdzenie bazy bez jej zmiany, odczyt danych do kopii przed migracją,
// stara karta po aktualizacji w innej karcie i aktualizacja blokowana przez inną kartę.
// Wszystko na tymczasowych bazach teraz-test-<uuid>.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import {
  openStore, deleteDatabase, inspectDatabase, readCurrentData, DB_VERSION, StaleDatabaseError,
} from '../app/src/store.js';
import { buildBackup, serializeBackup, parseBackup, backupFormatForDb } from '../app/src/backup.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

/** Surowe połączenie (jak inna karta), bez obsługi versionchange — nie zamyka się samo. */
function rawOpen(name, version) {
  return new Promise((resolve, reject) => {
    const req = version === undefined ? indexedDB.open(name) : indexedDB.open(name, version);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const waitFor = async (cond, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 10));
  }
  return true;
};

test('aktualizacja: sprawdzenie nieistniejącej bazy niczego nie tworzy', () => withTempDb(async (name) => {
  assertEqual(await inspectDatabase(name), { exists: false, version: 0 });
  assertEqual(await inspectDatabase(name), { exists: false, version: 0 }, 'drugi raz też nie istnieje:');
  // Po sprawdzeniu zwykłe otwarcie tworzy pełną bazę ze wszystkimi magazynami.
  const store = await openStore({ name });
  await store.addReminder({ title: 'Pierwsze' });
  store.close();
  assertEqual(await inspectDatabase(name), { exists: true, version: DB_VERSION });
}));

test('aktualizacja: odczyt do kopii przed migracją — wszystkie rekordy, bez zmiany wersji bazy', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const a = await store.addReminder({ title: 'Aktywne' });
  const b = await store.addReminder({ title: 'Usunięte' });
  await store.deleteReminder(b.id);
  const expected = await store.exportAll();
  store.close();

  const data = await readCurrentData(name);
  assertEqual(data.version, DB_VERSION);
  assertEqual(data.reminders.map((r) => r.id).sort(), [a.id, b.id].sort());
  assertEqual(data.reminders, expected.reminders);
  assertEqual(await inspectDatabase(name), { exists: true, version: DB_VERSION }, 'wersja bez zmian:');

  // Kopia z tych danych w formacie bazy (v1 = format 1) wczytuje się z powrotem.
  const format = backupFormatForDb(data.version);
  const text = serializeBackup(buildBackup(data, { formatVersion: format, schemaVersion: format }));
  const parsed = parseBackup(text);
  assert(parsed.ok, parsed.errors?.join(' | '));
  assertEqual(parsed.backup.summary.total, 2);
}));

test('aktualizacja: odczyt nieistniejącej bazy kończy się błędem i jej nie tworzy', () => withTempDb(async (name) => {
  await assertRejects(() => readCurrentData(name));
  assertEqual(await inspectDatabase(name), { exists: false, version: 0 });
}));

test('aktualizacja: stara karta po aktualizacji w innej karcie — jawny błąd zamiast cichego zapisu', () => withTempDb(async (name) => {
  let staleCalls = 0;
  const store = await openStore({ name, onStale: () => { staleCalls++; } });
  await store.addReminder({ title: 'Przed aktualizacją' });

  // „Inna karta” otwiera bazę w wyższej wersji. Stara karta zwalnia połączenie, więc to się udaje.
  const other = await rawOpen(name, DB_VERSION + 1);
  assertEqual(staleCalls, 1, 'stara karta dostała powiadomienie:');

  await assertRejects(() => store.addReminder({ title: 'Po aktualizacji' }), /innej karcie/);
  await assertRejects(() => store.listReminders(), /innej karcie/);
  try { await store.exportAll(); assert(false, 'oczekiwano błędu'); } catch (err) {
    assert(err instanceof StaleDatabaseError, `zły typ błędu: ${err?.name}`);
  }
  other.close();
}));

test('aktualizacja: inna karta blokuje — otwarcie czeka i kończy się, gdy tamta karta zamknie bazę', () => withTempDb(async (name) => {
  (await openStore({ name })).close();
  const other = await rawOpen(name); // nie reaguje na versionchange, jak karta bez nowego kodu
  let blocked = false;
  let opened = false;
  const pending = openStore({ name, version: DB_VERSION + 1, allowUpgradeFrom: DB_VERSION, onBlocked: () => { blocked = true; } })
    .then((s) => { opened = true; return s; });

  assert(await waitFor(() => blocked), 'powiadomienie o blokadzie');
  await new Promise((r) => setTimeout(r, 50));
  assert(!opened, 'otwarcie nie może się zakończyć, dopóki inna karta trzyma bazę');

  other.close();
  const store = await pending;
  await store.addReminder({ title: 'Po odblokowaniu' });
  assertEqual((await store.listReminders()).length, 1);
  store.close();
}));

test('aktualizacja: baza z nowszej wersji aplikacji — czytelny błąd, dane nietknięte', () => withTempDb(async (name) => {
  const newer = await rawOpen(name, DB_VERSION + 4);
  newer.close();
  await assertRejects(() => openStore({ name }), /nowszej wersji Teraz/);
  assertEqual(await inspectDatabase(name), { exists: true, version: DB_VERSION + 4 });
}));
