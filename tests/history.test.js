// 1B.4: Historia — lista wykonanych, wyszukiwanie, przywracanie z „Cofnij”.
// Każdy test bazodanowy na osobnej, tymczasowej bazie.
import { test, assert, assertEqual } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import {
  createReminder, applyComplete, historyList, matchesQuery, normalizeForSearch, applyRecomplete,
  activeReminders, focusList,
} from '../app/src/model.js';
import { buildBackup, serializeBackup, parseBackup } from '../app/src/backup.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const at = (iso) => ({ now: new Date(iso) });

// --- czyste funkcje ---------------------------------------------------------

test('historia: tylko wykonane i nieusunięte, od ostatnio ukończonych', () => {
  const a = applyComplete(createReminder({ title: 'A' }), at('2026-11-18T10:00:00.000Z'));
  const b = applyComplete(createReminder({ title: 'B' }), at('2026-11-20T09:00:00.000Z'));
  const c = applyComplete(createReminder({ title: 'C' }), at('2026-11-19T12:00:00.000Z'));
  const open = createReminder({ title: 'otwarte' });
  const deleted = { ...applyComplete(createReminder({ title: 'usunięte' })), deletedAt: '2026-11-20T11:00:00.000Z' };
  assertEqual(historyList([a, b, c, open, deleted]).map((r) => r.title), ['B', 'C', 'A']);
});

test('wyszukiwanie: tytuł i opis, bez wielkości liter i polskich znaków, wszystkie słowa', () => {
  assertEqual(normalizeForSearch('  Żółw   ŁÓDŹ  '), 'zolw lodz');
  const r = createReminder({ title: 'Zadzwonić do przychodni', notes: 'Zapytać o wyniki badań' });
  for (const q of ['przychodni', 'PRZYCHODNI', 'zadzwonic', 'wyniki badan', 'badań zapytać', '', '   ']) {
    assert(matchesQuery(r, q), `powinno pasować: „${q}”`);
  }
  for (const q of ['dentysta', 'wyniki dentysta']) assert(!matchesQuery(r, q), `nie powinno pasować: „${q}”`);
  const done = applyComplete(r);
  assertEqual(historyList([done], 'Łódź').length, 0);
  assertEqual(historyList([done], 'wyniki').length, 1);
});

test('cofnięcie przywrócenia: wraca oryginalna data wykonania, tylko gdy nic się nie zmieniło', () => {
  const restored = { ...createReminder({ title: 'x' }), updatedAt: '2026-11-20T12:00:00.000Z' };
  const back = applyRecomplete(restored, '2026-11-18T10:00:00.000Z', '2026-11-20T12:00:00.000Z');
  assertEqual([back.status, back.doneAt, back.focusRank], ['done', '2026-11-18T10:00:00.000Z', null]);
  assert(applyRecomplete({ ...restored, updatedAt: '2026-11-20T12:05:00.000Z' }, 'x', '2026-11-20T12:00:00.000Z')
    .status === 'open', 'zmiana po przywróceniu → bez cofania');
});

// --- baza -------------------------------------------------------------------

test('historia: przywrócenie wraca do aktywnych, NIE do „Na teraz”; trwałe', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const x = await store.addReminder({ title: 'X', notes: 'opis', due: '2026-11-25' });
  await store.pinReminder(x.id);
  await store.completeReminder(x.id, at('2026-11-20T10:00:00.000Z'));
  const done = await store.getReminder(x.id);
  const res = await store.restoreFromHistory(x.id, done.doneAt);
  assert(res.changed);
  store.close();
  store = await openStore({ name });
  const all = await store.listReminders();
  assertEqual(activeReminders(all).map((r) => r.title), ['X']);
  assertEqual(focusList(all).length, 0, 'nie wraca do „Na teraz”:');
  assertEqual(historyList(all).length, 0);
  const r = await store.getReminder(x.id);
  assertEqual([r.status, r.doneAt, r.notes, r.due.date], ['open', null, 'opis', '2026-11-25']);
  store.close();
}));

test('historia: Cofnij przywrócenia — z powrotem w Historii z pierwotną datą', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id, at('2026-11-18T10:00:00.000Z'));
  const res = await store.restoreFromHistory(x.id, '2026-11-18T10:00:00.000Z', at('2026-11-20T12:00:00.000Z'));
  const back = await store.undoRestoreFromHistory(x.id, '2026-11-18T10:00:00.000Z', res.reminder.updatedAt);
  assert(back.changed);
  const h = historyList(await store.listReminders());
  assertEqual(h.map((r) => [r.title, r.doneAt]), [['X', '2026-11-18T10:00:00.000Z']]);
  store.close();
}));

test('historia: Cofnij przywrócenia nie nadpisuje zmian wykonanych po przywróceniu', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id, at('2026-11-18T10:00:00.000Z'));
  const res = await store.restoreFromHistory(x.id, '2026-11-18T10:00:00.000Z', at('2026-11-20T12:00:00.000Z'));
  await store.pinReminder(x.id, at('2026-11-20T12:01:00.000Z')); // np. przypięta zaraz po przywróceniu
  const back = await store.undoRestoreFromHistory(x.id, '2026-11-18T10:00:00.000Z', res.reminder.updatedAt);
  assertEqual(back.changed, false);
  const r = await store.getReminder(x.id);
  assertEqual([r.status, r.focusRank !== null], ['open', true]);
  store.close();
}));

test('historia: przywrócenie nieaktualne (inne wykonanie) nic nie zmienia', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id, at('2026-11-18T10:00:00.000Z'));
  const res = await store.restoreFromHistory(x.id, '2026-11-17T10:00:00.000Z');
  assertEqual(res.changed, false);
  assertEqual((await store.getReminder(x.id)).status, 'done');
  store.close();
}));

test('historia: usunięcie wykonanej sprawy zabiera ją z Historii; Cofnij usunięcia ją przywraca', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id, at('2026-11-18T10:00:00.000Z'));
  const del = await store.deleteReminder(x.id);
  assertEqual(historyList(await store.listReminders({ includeDeleted: true })).length, 0, 'historia to nie kosz:');
  await store.restoreReminder(x.id, del.reminder.deletedAt);
  assertEqual(historyList(await store.listReminders()).map((r) => r.doneAt), ['2026-11-18T10:00:00.000Z']);
  store.close();
}));

test('historia: edycja wykonanej sprawy zachowuje status i datę wykonania', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id, at('2026-11-18T10:00:00.000Z'));
  await store.editReminder(x.id, { title: 'X (poprawione)', notes: 'notatka po fakcie' }, { base: { title: 'X', notes: null } });
  const r = await store.getReminder(x.id);
  assertEqual([r.title, r.status, r.doneAt], ['X (poprawione)', 'done', '2026-11-18T10:00:00.000Z']);
  store.close();
}));

test('historia: przechodzi przez eksport → import (kolejność i daty)', () => withTempDb(async (a) => withTempDb(async (b) => {
  const src = await openStore({ name: a });
  for (const [t, iso] of [['A', '2026-11-18T10:00:00.000Z'], ['B', '2026-11-20T09:00:00.000Z']]) {
    const r = await src.addReminder({ title: t });
    await src.completeReminder(r.id, at(iso));
  }
  const data = await src.exportAll();
  src.close();
  const parsed = parseBackup(serializeBackup(buildBackup(data)));
  assert(parsed.ok);
  const dst = await openStore({ name: b });
  await dst.replaceAll(parsed.backup);
  assertEqual(historyList(await dst.listReminders()).map((r) => [r.title, r.doneAt]),
    [['B', '2026-11-20T09:00:00.000Z'], ['A', '2026-11-18T10:00:00.000Z']]);
  dst.close();
})));
