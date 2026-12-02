// Ustawienia aplikacji (sekcja J, 1.12.2026): włączane funkcje, tylko na tym urządzeniu (meta), bez kopii zapasowej.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import { buildBackup, serializeBackup } from '../app/src/backup.js';

async function withStore(fn) {
  const name = `teraz-test-settings-${crypto.randomUUID().slice(0, 8)}`;
  const store = await openStore({ name });
  try { await fn(store, name); } finally { store.close(); await deleteDatabase(name); }
}

test('ustawienia: domyślnie „Na teraz” włączone; zapis przetrwa ponowne otwarcie bazy', () => withStore(async (store, name) => {
  assertEqual(await store.getAppSettings(), { focus: true });
  assertEqual(await store.setAppSettings({ focus: false }), { focus: false });
  store.close();
  const again = await openStore({ name });
  try { assertEqual(await again.getAppSettings(), { focus: false }); } finally { again.close(); }
}));

test('ustawienia: tylko znane pola i tylko tak/nie', () => withStore(async (store) => {
  await assertRejects(() => store.setAppSettings({ focus: 'nie' }), /tak albo nie/);
  await assertRejects(() => store.setAppSettings({ tablica: true }), /Nieznane ustawienie/);
  assertEqual(await store.getAppSettings(), { focus: true });
}));

test('ustawienia: wyłączenie „Na teraz” nie zmienia wybranych spraw ani kolejności; nie trafia do kopii', () => withStore(async (store) => {
  const a = await store.addReminder({ title: 'A' });
  const b = await store.addReminder({ title: 'B' });
  await store.pinReminder(a.id);
  await store.pinReminder(b.id);
  const ranks = async () => (await store.listReminders()).map((r) => [r.title, r.focusRank]);
  const before = await ranks();
  await store.setAppSettings({ focus: false });
  assertEqual(await ranks(), before);
  const text = serializeBackup(buildBackup(await store.exportAll(), { now: new Date() }));
  assert(!text.includes('app-settings') && !text.includes('"focus"'), 'ustawień nie ma w kopii');
}));
