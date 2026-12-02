// 1B.3: oznaczanie jako wykonane z „Cofnij”. Każdy test na osobnej, tymczasowej bazie.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import {
  createReminder, applyComplete, applyReopen, activeReminders, focusList, ranksAreHealthy, RESCHEDULE,
} from '../app/src/model.js';
import { buildBackup, serializeBackup, parseBackup } from '../app/src/backup.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const focusTitles = async (store) => focusList(await store.listReminders()).map((r) => r.title);
const activeTitles = async (store) => activeReminders(await store.listReminders()).map((r) => r.title).sort();

// --- czyste funkcje ---------------------------------------------------------

test('wykonane: status, chwila ukończenia, zdjęcie z „Na teraz”; reszta bez zmian', () => {
  const r = { ...createReminder({ title: 'x', notes: 'opis', due: { date: '2026-11-21', time: '09:00' } }), focusRank: 'V' };
  const d = applyComplete(r, { now: new Date('2026-11-20T14:32:05.120Z') });
  assertEqual([d.status, d.doneAt, d.focusRank], ['done', '2026-11-20T14:32:05.120Z', null]);
  for (const k of ['id', 'title', 'notes', 'due', 'createdAt', 'updatedAt', 'deletedAt', 'categoryId']) assertEqual(d[k], r[k], `${k}:`);
  assert(applyComplete(d) === d, 'ponowne wykonanie nic nie zmienia');
});

test('wykonane: cofnięcie tylko tego samego wykonania', () => {
  const r = createReminder({ title: 'x' });
  const d = applyComplete(r, { now: new Date('2026-11-20T10:00:00.000Z') });
  const back = applyReopen(d, d.doneAt, 'V');
  assertEqual([back.status, back.doneAt, back.focusRank], ['open', null, 'V']);
  assert(applyReopen(d, '2026-11-20T11:00:00.000Z') === d, 'inne wykonanie → bez zmian');
  assert(applyReopen(r, d.doneAt) === r, 'niewykonane → bez zmian');
});

test('aktywne: bez wykonanych i bez usuniętych', () => {
  const a = createReminder({ title: 'aktywne' });
  const b = applyComplete(createReminder({ title: 'wykonane' }));
  const c = { ...createReminder({ title: 'usunięte' }), deletedAt: '2026-11-20T10:00:00.000Z' };
  assertEqual(activeReminders([a, b, c]).map((r) => r.title), ['aktywne']);
});

// --- baza ---------------------------------------------------------------------

test('wykonane: znika z aktywnych i z „Na teraz”, zostaje w bazie po ponownym otwarciu', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const a = await store.addReminder({ title: 'A', notes: 'opis A', due: '2026-11-25' });
  const b = await store.addReminder({ title: 'B' });
  await store.pinReminder(a.id); await store.pinReminder(b.id);
  const res = await store.completeReminder(a.id, { now: new Date('2026-11-20T14:00:00.000Z') });
  assert(res.changed);
  assertEqual(res.previousRank !== null, true, 'zwraca poprzednią pozycję:');
  store.close();
  store = await openStore({ name });
  assertEqual(await activeTitles(store), ['B']);
  assertEqual(await focusTitles(store), ['B']);
  const saved = await store.getReminder(a.id);
  assertEqual([saved.status, saved.doneAt, saved.title, saved.notes, saved.due.date],
    ['done', '2026-11-20T14:00:00.000Z', 'A', 'opis A', '2026-11-25'], 'rekord kompletny w bazie:');
  assertEqual((await store.listReminders()).length, 2, 'nadal dwa rekordy:');
  store.close();
}));

test('wykonane: Cofnij przywraca status i to samo miejsce w „Na teraz”', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const ids = {};
  for (const t of ['A', 'B', 'C']) { ids[t] = (await store.addReminder({ title: t })).id; await store.pinReminder(ids[t]); }
  const res = await store.completeReminder(ids.B);
  assertEqual(await focusTitles(store), ['A', 'C']);
  const back = await store.reopenReminder(ids.B, res.reminder.doneAt, res.previousRank);
  assert(back.changed);
  assertEqual(back.position, 2);
  assertEqual(await focusTitles(store), ['A', 'B', 'C']);
  const r = await store.getReminder(ids.B);
  assertEqual([r.status, r.doneAt], ['open', null]);
  store.close();
}));

test('wykonane: Cofnij sprawy spoza „Na teraz” nie dodaje jej tam', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  const res = await store.completeReminder(x.id);
  const back = await store.reopenReminder(x.id, res.reminder.doneAt, res.previousRank);
  assertEqual([back.changed, back.position], [true, null]);
  assertEqual(await focusTitles(store), []);
  assertEqual(await activeTitles(store), ['X']);
  store.close();
}));

test('wykonane: Cofnij, gdy dawne miejsce zajęła inna sprawa — tuż za nią, bez wspólnej pozycji', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const ids = {};
  for (const t of ['A', 'B', 'C']) { ids[t] = (await store.addReminder({ title: t })).id; await store.pinReminder(ids[t]); }
  const res = await store.completeReminder(ids.B);
  // Symulacja: inna sprawa dostała dokładnie ten sam klucz (np. z innej karty / importu).
  const d = await store.addReminder({ title: 'D' });
  await store.updateFocus(() => ({ changes: new Map([[d.id, res.previousRank]]), result: {} }));
  await store.reopenReminder(ids.B, res.reminder.doneAt, res.previousRank);
  const list = focusList(await store.listReminders());
  assertEqual(list.map((r) => r.title), ['A', 'D', 'B', 'C']);
  assert(ranksAreHealthy(list), 'klucze unikalne i rosnące');
  store.close();
}));

test('wykonane: Cofnij nie nadpisuje późniejszych zmian', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  const first = await store.completeReminder(x.id, { now: new Date('2026-11-20T10:00:00.000Z') });
  // ktoś cofnął i wykonał ponownie (np. w innej karcie) — stare „Cofnij” nie może działać
  await store.reopenReminder(x.id, first.reminder.doneAt, null);
  await store.completeReminder(x.id, { now: new Date('2026-11-20T11:00:00.000Z') });
  const stale = await store.reopenReminder(x.id, first.reminder.doneAt, null);
  assertEqual(stale.changed, false);
  assertEqual((await store.getReminder(x.id)).doneAt, '2026-11-20T11:00:00.000Z', 'ponowne wykonanie nadpisuje datę (zasada planu):');
  store.close();
}));

test('wykonane: ponowne oznaczenie nic nie zmienia; usuniętego nie da się wykonać', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X' });
  await store.completeReminder(x.id);
  const before = await store.getReminder(x.id);
  const again = await store.completeReminder(x.id);
  assertEqual(again.changed, false);
  assertEqual(await store.getReminder(x.id), before);
  const y = await store.addReminder({ title: 'Y' });
  await store.deleteReminder(y.id);
  await assertRejects(() => store.completeReminder(y.id), /Nie znaleziono/);
  store.close();
}));

test('wykonane: przekładanie i edycja po Cofnij działają normalnie', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const x = await store.addReminder({ title: 'X', due: '2026-11-05' });
  const res = await store.completeReminder(x.id);
  await store.reopenReminder(x.id, res.reminder.doneAt, null);
  const moved = await store.rescheduleReminder(x.id, RESCHEDULE.IN_WEEK, { today: '2026-11-20' });
  assertEqual(moved.reminder.due.date, '2026-11-27');
  await store.editReminder(x.id, { title: 'X2', notes: '' }, { base: { title: 'X', notes: null } });
  assertEqual((await store.getReminder(x.id)).title, 'X2');
  store.close();
}));

test('wykonane: przechodzą przez eksport → import (z datą ukończenia)', () => withTempDb(async (a) => withTempDb(async (b) => {
  const src = await openStore({ name: a });
  const x = await src.addReminder({ title: 'X' });
  await src.addReminder({ title: 'Y' });
  await src.completeReminder(x.id, { now: new Date('2026-11-20T14:32:05.120Z') });
  const data = await src.exportAll();
  src.close();
  const parsed = parseBackup(serializeBackup(buildBackup(data)));
  assert(parsed.ok, parsed.errors?.join(' | '));
  assertEqual(parsed.backup.summary.done, 1);
  const dst = await openStore({ name: b });
  await dst.replaceAll(parsed.backup);
  assertEqual(await activeTitles(dst), ['Y']);
  assertEqual((await dst.getReminder(x.id)).doneAt, '2026-11-20T14:32:05.120Z');
  dst.close();
})));
