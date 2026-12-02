// 1B.2: opis przy tworzeniu, edycja (z wykrywaniem niezapisanych zmian i konfliktów),
// miękkie usuwanie z cofaniem. Każdy test na osobnej, tymczasowej bazie.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import {
  createReminder, normalizeNotes, applyEdit, applyDelete, applyRestore, hasUnsavedChanges,
  EditConflictError, NOTES_MAX, RESCHEDULE,
} from '../app/src/model.js';
import { clipboardText } from '../app/src/clipboard.js';
import { buildBackup, serializeBackup, parseBackup } from '../app/src/backup.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const LONG = Array.from({ length: 40 }, (_, i) => `Akapit ${i + 1}: ${'treść '.repeat(20).trim()}.`).join('\n\n');

// --- opis przy tworzeniu ---------------------------------------------------

test('opis: normalizacja zachowuje akapity, usuwa puste brzegi, pusty → null', () => {
  assertEqual(normalizeNotes('  \n Pierwszy akapit.\n\nDrugi akapit.\n  \n'), 'Pierwszy akapit.\n\nDrugi akapit.');
  assertEqual(normalizeNotes('Linia 1\r\nLinia 2\rLinia 3'), 'Linia 1\nLinia 2\nLinia 3', 'końce linii Windows/Mac:');
  for (const empty of ['', '   ', '\n\n', null, undefined, 42]) assertEqual(normalizeNotes(empty), null);
});

test('opis: tworzenie z krótkim, długim i pustym opisem; limit długości', () => {
  assertEqual(createReminder({ title: 'a', notes: 'Krótki.' }).notes, 'Krótki.');
  assertEqual(createReminder({ title: 'a', notes: LONG }).notes, LONG);
  assertEqual(createReminder({ title: 'a', notes: '  \n ' }).notes, null);
  let msg = '';
  try { createReminder({ title: 'a', notes: 'x'.repeat(NOTES_MAX + 1) }); } catch (e) { msg = e.message; }
  assert(/Opis może mieć najwyżej/.test(msg), msg);
  assertEqual(createReminder({ title: 'a', notes: 'x'.repeat(NOTES_MAX) }).notes.length, NOTES_MAX);
});

test('opis: krótki i długi opis przetrwają ponowne otwarcie bazy', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const a = await store.addReminder({ title: 'Krótki', notes: 'Jedna linia.' });
  const b = await store.addReminder({ title: 'Długi', notes: LONG, due: '2026-12-01' });
  store.close();
  store = await openStore({ name });
  assertEqual((await store.getReminder(a.id)).notes, 'Jedna linia.');
  assertEqual((await store.getReminder(b.id)).notes, LONG);
  store.close();
}));

// --- edycja (czyste funkcje) -----------------------------------------------

test('edycja: zmienia tylko tytuł i opis; reszta pól bez zmian', () => {
  const r = { ...createReminder({ title: 'Stary', notes: 'Stary opis', due: { date: '2026-11-20', time: '09:30' } }),
    focusRank: 'a0' };
  const e = applyEdit(r, { title: '  Nowy  ', notes: 'Nowy\n\nopis' });
  assertEqual(e.title, 'Nowy');
  assertEqual(e.notes, 'Nowy\n\nopis');
  for (const k of ['id', 'due', 'status', 'doneAt', 'focusRank', 'createdAt', 'updatedAt', 'deletedAt', 'categoryId']) {
    assertEqual(e[k], r[k], `${k}:`);
  }
  assertEqual(applyEdit(r, { title: 'Stary', notes: '' }).notes, null, 'wyczyszczenie opisu:');
});

test('edycja: brak zmian (także same spacje na końcu) → ten sam obiekt', () => {
  const r = createReminder({ title: 'Tytuł', notes: 'Opis' });
  assert(applyEdit(r, { title: 'Tytuł ', notes: 'Opis\n' }) === r);
});

test('edycja: niezapisane zmiany wykrywane po normalizacji', () => {
  const base = { title: 'Tytuł', notes: null };
  assert(!hasUnsavedChanges(base, { title: 'Tytuł', notes: '' }));
  assert(!hasUnsavedChanges(base, { title: ' Tytuł ', notes: '  \n' }));
  assert(hasUnsavedChanges(base, { title: 'Tytuł!', notes: '' }));
  assert(hasUnsavedChanges(base, { title: 'Tytuł', notes: 'nowy opis' }));
  assert(hasUnsavedChanges({ title: 'T', notes: 'Opis' }, { title: 'T', notes: '' }), 'usunięcie opisu to zmiana');
});

test('edycja: zmiana w międzyczasie → konflikt zamiast cichego nadpisania', () => {
  const r = createReminder({ title: 'Wersja z innej karty', notes: null });
  let err;
  try { applyEdit(r, { title: 'Moja wersja', notes: '' }, { title: 'Wersja pierwotna', notes: null }); } catch (e) { err = e; }
  assert(err instanceof EditConflictError, 'oczekiwano EditConflictError');
  assert(/w międzyczasie/.test(err.message) && /został w formularzu/.test(err.message));
});

// --- edycja (baza) ---------------------------------------------------------

test('edycja: zapis, ponowne otwarcie bazy; termin i id nietknięte, updatedAt nowy', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const r = await store.addReminder({ title: 'Przed', notes: 'Stary', due: { date: '2026-12-24', time: '18:00' } },
    { now: new Date('2026-11-17T08:00:00.000Z') });
  const base = { title: r.title, notes: r.notes };
  const { changed } = await store.editReminder(r.id, { title: 'Po', notes: LONG },
    { base, now: new Date('2026-11-17T09:00:00.000Z') });
  assert(changed);
  store.close();
  store = await openStore({ name });
  const after = await store.getReminder(r.id);
  assertEqual(after.title, 'Po');
  assertEqual(after.notes, LONG);
  assertEqual(after.due, { date: '2026-12-24', time: '18:00' });
  assertEqual(after.createdAt, '2026-11-17T08:00:00.000Z');
  assertEqual(after.updatedAt, '2026-11-17T09:00:00.000Z');
  store.close();
}));

test('edycja: anulowanie (brak zapisu) i zapis bez zmian nie zmieniają danych', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'Bez zmian', notes: 'Opis' });
  // Anulowanie w interfejsie po prostu nie wywołuje zapisu — rekord w bazie musi być identyczny.
  assertEqual(await store.getReminder(r.id), r);
  const res = await store.editReminder(r.id, { title: 'Bez zmian', notes: 'Opis' }, { base: { title: r.title, notes: r.notes } });
  assertEqual(res.changed, false);
  assertEqual(await store.getReminder(r.id), r, 'updatedAt też bez zmian:');
  store.close();
}));

test('edycja: pusty tytuł i konflikt są odrzucane, rekord nietknięty', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'Oryginał', notes: 'Opis' });
  const base = { title: r.title, notes: r.notes };
  await assertRejects(() => store.editReminder(r.id, { title: '   ', notes: 'x' }, { base }), /Tytuł/);
  await store.editReminder(r.id, { title: 'Zmiana z innej karty', notes: 'Opis' }, { base });
  await assertRejects(() => store.editReminder(r.id, { title: 'Moja zmiana', notes: 'Opis' }, { base }), /w międzyczasie/);
  assertEqual((await store.getReminder(r.id)).title, 'Zmiana z innej karty');
  store.close();
}));

test('edycja: przekładanie i cofanie terminu działają po edycji i nie gubią treści', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'A', notes: 'Opis A', due: '2026-11-05' });
  await store.editReminder(r.id, { title: 'A po edycji', notes: 'Nowy opis' }, { base: { title: 'A', notes: 'Opis A' } });
  const moved = await store.rescheduleReminder(r.id, RESCHEDULE.IN_WEEK, { today: '2026-11-17' });
  assertEqual(moved.reminder.due.date, '2026-11-24');
  assertEqual(moved.reminder.notes, 'Nowy opis');
  await store.undoReschedule(r.id, moved.reminder.due, { date: '2026-11-05', time: null });
  const after = await store.getReminder(r.id);
  assertEqual([after.title, after.notes, after.due.date], ['A po edycji', 'Nowy opis', '2026-11-05']);
  store.close();
}));

test('kopiowanie: po edycji kopiowana jest aktualna treść', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'Stary tytuł', notes: 'Stary opis' });
  const { reminder } = await store.editReminder(r.id, { title: 'Nowy tytuł', notes: 'Linia 1\n\nLinia 3' },
    { base: { title: r.title, notes: r.notes } });
  assertEqual(clipboardText(reminder), 'Nowy tytuł\nLinia 1\n\nLinia 3');
  assertEqual(clipboardText(await store.getReminder(r.id)), 'Nowy tytuł\nLinia 1\n\nLinia 3');
  store.close();
}));

// --- usuwanie i cofanie ------------------------------------------------------

test('usuwanie: czyste funkcje — usuwa tylko deletedAt, przywraca tylko to samo usunięcie', () => {
  const r = { ...createReminder({ title: 'x', notes: 'y', due: '2026-11-20' }), focusRank: 'a0' };
  const d = applyDelete(r, { now: new Date('2026-11-17T10:00:00.000Z') });
  assertEqual(d.deletedAt, '2026-11-17T10:00:00.000Z');
  assertEqual({ ...d, deletedAt: null }, r, 'pozostałe pola bez zmian:');
  assert(applyDelete(d) === d, 'ponowne usunięcie nic nie zmienia');
  assertEqual(applyRestore(d, d.deletedAt), r);
  assert(applyRestore(d, '2026-11-17T11:00:00.000Z') === d, 'inne usunięcie → bez zmian');
  assert(applyRestore(r, d.deletedAt) === r, 'nieusunięte → bez zmian');
});

test('usuwanie: znika z listy, zostaje w bazie; Cofnij przywraca wszystkie pola', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const r = await store.addReminder({ title: 'Do usunięcia', notes: LONG, due: { date: '2026-11-30', time: '07:00' } });
  const keep = await store.addReminder({ title: 'Zostaje' });
  const { reminder: deleted } = await store.deleteReminder(r.id, { now: new Date('2026-11-17T12:00:00.000Z') });
  assertEqual(deleted.deletedAt, '2026-11-17T12:00:00.000Z');
  assertEqual(deleted.updatedAt, '2026-11-17T12:00:00.000Z', 'ta sama chwila:');
  assertEqual((await store.listReminders()).map((x) => x.id), [keep.id]);
  store.close();

  store = await openStore({ name });
  assertEqual((await store.listReminders({ includeDeleted: true })).length, 2, 'rekord nadal w bazie:');
  const { changed, reminder: restored } = await store.restoreReminder(r.id, deleted.deletedAt);
  assert(changed);
  for (const k of ['id', 'title', 'notes', 'due', 'status', 'createdAt', 'focusRank', 'categoryId']) {
    assertEqual(restored[k], r[k], `${k}:`);
  }
  assertEqual(restored.deletedAt, null);
  store.close();

  store = await openStore({ name });
  assertEqual((await store.listReminders()).length, 2, 'po przywróceniu i ponownym otwarciu:');
  store.close();
}));

test('usuwanie: Cofnij nie nadpisuje późniejszych zmian; usunięte nie da się edytować ani przełożyć', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-20' });
  const first = await store.deleteReminder(r.id, { now: new Date('2026-11-17T12:00:00.000Z') });
  await assertRejects(() => store.rescheduleReminder(r.id, RESCHEDULE.TOMORROW), /Nie znaleziono/);
  await assertRejects(() => store.editReminder(r.id, { title: 'y', notes: '' }), /Nie znaleziono/);
  // Przywrócone i usunięte ponownie (np. w innej karcie) — stare „Cofnij” nie może już działać.
  await store.restoreReminder(r.id, first.reminder.deletedAt);
  await store.deleteReminder(r.id, { now: new Date('2026-11-17T13:00:00.000Z') });
  const stale = await store.restoreReminder(r.id, first.reminder.deletedAt);
  assertEqual(stale.changed, false);
  assertEqual((await store.getReminder(r.id)).deletedAt, '2026-11-17T13:00:00.000Z');
  // Podwójne Cofnij tego samego usunięcia: drugie nic nie robi.
  const again = await store.restoreReminder(r.id, '2026-11-17T13:00:00.000Z');
  assert(again.changed);
  assertEqual((await store.restoreReminder(r.id, '2026-11-17T13:00:00.000Z')).changed, false);
  store.close();
}));

// --- zgodność z kopiami zapasowymi ----------------------------------------

test('kopie: edytowane, wielowierszowe i usunięte przypomnienia przechodzą eksport → import', () => withTempDb(async (a) => withTempDb(async (b) => {
  const src = await openStore({ name: a });
  const x = await src.addReminder({ title: 'Edytowane', notes: 'Stary' });
  await src.editReminder(x.id, { title: 'Edytowane ✔', notes: LONG }, { base: { title: 'Edytowane', notes: 'Stary' } });
  const y = await src.addReminder({ title: 'Usunięte', notes: 'Wiersz 1\nWiersz 2' });
  await src.deleteReminder(y.id);
  const data = await src.exportAll();
  src.close();

  const parsed = parseBackup(serializeBackup(buildBackup(data)));
  assert(parsed.ok, parsed.errors?.join(' | '));
  assertEqual(parsed.backup.summary.deleted, 1);
  const dst = await openStore({ name: b });
  await dst.replaceAll(parsed.backup);
  assertEqual(await dst.exportAll(), data);
  assertEqual((await dst.listReminders()).map((r) => r.title), ['Edytowane ✔']);
  const restored = await dst.getReminder(y.id);
  assertEqual((await dst.restoreReminder(y.id, restored.deletedAt)).reminder.notes, 'Wiersz 1\nWiersz 2',
    'usunięte z kopii da się przywrócić:');
  dst.close();
})));
