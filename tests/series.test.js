// Zadania cykliczne w bazie: seria, wykonanie wystąpienia z następcą, „Cofnij”, pominięcie, zakończenie.
// docs/projekt-zadania-cykliczne.md, sekcja 2. Wszystko na tymczasowych bazach teraz-test-<uuid>.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import { successorId, UUID_RE } from '../app/src/ids.js';
import { focusList } from '../app/src/model.js';
import { buildBackup, serializeBackup, parseBackup } from '../app/src/backup.js';

async function withStore(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  const store = await openStore({ name });
  try { await fn(store, name); } finally { store.close(); await deleteDatabase(name); }
}

/** Chwila lokalna (data wykonania liczona jest w czasie lokalnym). */
const at = (date, hour = 12) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, hour, 0, 0);
};
const monthly15 = { mode: 'fixed', unit: 'month', interval: 1 };

async function recurring(store, { title = 'Rachunek', due = '2026-03-15', repeat = monthly15, notes = 'konto 123', now = at('2026-03-01') } = {}) {
  const r = await store.addReminder({ title, notes, due }, { now });
  return store.makeRecurring(r.id, repeat, { now });
}

test('seria: identyfikator następcy jest stały, poprawny (UUID v8) i inny dla każdego poprzednika i każdej serii', async () => {
  const a = '01a1e9fc-3862-783e-88b8-3bcc12294b01';
  const b = '01a1e9fc-3862-783e-88b8-3bcc12294b02';
  const s1 = '01a1e9fc-3862-783e-88b8-3bcc12294c01';
  const s2 = '01a1e9fc-3862-783e-88b8-3bcc12294c02';
  const sa = await successorId(s1, a);
  assertEqual(await successorId(s1, a), sa, 'ta sama seria i poprzednik → ten sam następca:');
  assert(UUID_RE.test(sa) && sa[14] === '8', sa);
  assert(sa !== (await successorId(s1, b)), 'inny poprzednik → inny następca');
  assert(sa !== (await successorId(s2, a)), 'ten sam rekord w innej serii → inny następca');
  await assertRejects(() => successorId(s1, 'abc'));
  await assertRejects(() => successorId('abc', a));
});

test('seria: „Powtarzaj” — przypomnienie staje się wystąpieniem nr 0, kotwica i godzina z terminu', () => withStore(async (store) => {
  const r = await store.addReminder({ title: 'Ćwiczenia', due: { date: '2026-11-23', time: '07:30' } });
  const { reminder, series } = await store.makeRecurring(r.id, { mode: 'fixed', unit: 'week', interval: 1, weekdays: [1, 3, 5] });
  assertEqual([reminder.seriesId, reminder.occurrence], [series.id, 0]);
  assertEqual(series.rule, { mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-11-23', weekdays: [1, 3, 5] });
  assertEqual([series.time, series.status, series.schemaVersion], ['07:30', 'active', 1]);
  assertEqual((await store.listSeries()).length, 1);
  await assertRejects(() => store.makeRecurring(r.id, monthly15), /już się powtarza/);
}));

test('seria: stały termin wymaga terminu; „od wykonania” bez terminu liczy od dziś; zła reguła odrzucona', () => withStore(async (store) => {
  const plain = await store.addReminder({ title: 'Bez terminu' });
  await assertRejects(() => store.makeRecurring(plain.id, monthly15), /wymaga terminu/);
  const { series } = await store.makeRecurring(plain.id, { mode: 'afterDone', unit: 'day', interval: 10 }, { now: at('2026-11-22') });
  assertEqual(series.rule.anchorDate, '2026-11-22');
  const other = await store.addReminder({ title: 'X', due: '2026-11-22' });
  await assertRejects(() => store.makeRecurring(other.id, { mode: 'fixed', unit: 'month', interval: 0 }), /Odstęp/);
  await assertRejects(() => store.makeRecurring(other.id, { mode: 'afterDone', unit: 'week', interval: 1, weekdays: [1] }), /Dni tygodnia/);
}));

test('seria: wykonanie — poprzednik w Historii, następca z tytułem, opisem i stałym dniem (15 mar wykonane 2 maja → 15 maja)', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  await store.pinReminder(reminder.id);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-05-02') });
  assert(res.changed);
  assertEqual([res.reminder.status, res.reminder.focusRank], ['done', null]);
  const s = res.successor;
  assertEqual(s.id, await successorId(reminder.seriesId, reminder.id), 'identyfikator wyprowadzony z serii i poprzednika:');
  assertEqual([s.title, s.notes, s.due, s.occurrence, s.status, s.focusRank],
    ['Rachunek', 'konto 123', { date: '2026-05-15', time: null }, 1, 'open', null]);
  const all = await store.listReminders();
  assertEqual(all.filter((r) => r.status === 'open').map((r) => r.id), [s.id], 'jedno otwarte wystąpienie:');
  assertEqual(focusList(all).length, 0, 'następca nie trafia sam do „Na teraz”:');
}));

test('seria: „od wykonania” — trzy wykonania po kolei, rosnące numery, kotwica przesuwa się na datę wykonania', () => withStore(async (store) => {
  let { reminder: current } = await recurring(store, { repeat: { mode: 'afterDone', unit: 'month', interval: 1 } });
  const seen = [];
  for (const day of ['2026-03-20', '2026-05-01', '2026-05-03']) {
    const res = await store.completeOccurrence(current.id, { now: at(day) });
    seen.push([res.successor.occurrence, res.successor.due.date, res.series.rule.anchorDate]);
    current = res.successor;
  }
  assertEqual(seen, [[1, '2026-04-20', '2026-03-20'], [2, '2026-06-01', '2026-05-01'], [3, '2026-06-03', '2026-05-03']]);
}));

test('seria: wybrane dni tygodnia — poniedziałek wykonany w czwartek → następny w piątek', () => withStore(async (store) => {
  const { reminder } = await recurring(store, { due: '2026-11-23', repeat: { mode: 'fixed', unit: 'week', interval: 1, weekdays: [1, 3, 5] } });
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-11-26') });
  assertEqual(res.successor.due.date, '2026-11-27');
}));

test('seria: podwójne kliknięcie i dwie karty naraz — dokładnie jedno wykonanie i jeden następca', () => withStore(async (store, name) => {
  const { reminder } = await recurring(store);
  const second = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  const again = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  assert(second.changed && !again.changed, 'drugie kliknięcie bez zmian');

  const other = await openStore({ name }); // druga karta
  const results = await Promise.allSettled([
    store.completeOccurrence(second.successor.id, { now: at('2026-04-15') }),
    other.completeOccurrence(second.successor.id, { now: at('2026-04-16') }),
  ]);
  other.close();
  const changed = results.filter((r) => r.status === 'fulfilled' && r.value.changed);
  assertEqual(changed.length, 1, `wyniki: ${JSON.stringify(results.map((r) => r.status === 'fulfilled' ? r.value.changed : r.reason?.message))}`);
  const all = await store.listReminders();
  assertEqual(all.filter((r) => r.status === 'open').length, 1, 'jedno otwarte wystąpienie:');
  assertEqual(all.filter((r) => r.seriesId === reminder.seriesId).length, 3, 'wystąpienia 0, 1, 2:');
}));

test('seria: „Cofnij” wykonania — poprzednik wraca na miejsce w „Na teraz”, następca usunięty miękko, kotwica przywrócona', () => withStore(async (store) => {
  const { reminder, series } = await recurring(store, { repeat: { mode: 'afterDone', unit: 'week', interval: 2 } });
  await store.pinReminder(reminder.id);
  const rank = (await store.getReminder(reminder.id)).focusRank;
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-20') });
  const undone = await store.undoCompleteOccurrence(res.undo, { now: at('2026-03-20', 13) });
  assert(undone.changed);
  const back = await store.getReminder(reminder.id);
  assertEqual([back.status, back.doneAt, back.focusRank], ['open', null, rank]);
  const succ = (await store.listReminders({ includeDeleted: true })).find((r) => r.id === res.successor.id);
  assert(succ.deletedAt !== null, 'następca usunięty miękko, nie skasowany');
  assertEqual((await store.getSeries(series.id)).rule, series.rule, 'kotwica sprzed wykonania:');

  // Ponowne wykonanie po „Cofnij” przywraca tego samego następcę (ten sam identyfikator), z nowym terminem.
  const again = await store.completeOccurrence(reminder.id, { now: at('2026-03-27') });
  assertEqual(again.successor.id, res.successor.id);
  assertEqual([again.successor.deletedAt, again.successor.due.date], [null, '2026-04-10']);
}));

test('seria: „Cofnij” nie działa, gdy następca został już zmieniony — nic się nie zmienia', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  await store.editReminder(res.successor.id, { title: 'Rachunek (zmieniony)', notes: 'konto 123' });
  const undone = await store.undoCompleteOccurrence(res.undo);
  assertEqual([undone.changed, undone.reason], [false, 'successor-changed']);
  assertEqual((await store.getReminder(reminder.id)).status, 'done');
  assertEqual((await store.getReminder(res.successor.id)).deletedAt, null);
}));

test('seria: „Usuń to wystąpienie” — bieżące usunięte (bez wpisu w Historii), następne utworzone; „Cofnij” przywraca', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-10'), skip: true });
  assert(res.reminder.deletedAt !== null && res.reminder.status === 'open', 'usunięte, nie wykonane');
  assertEqual(res.successor.due.date, '2026-04-15');
  const active = await store.listReminders();
  assertEqual(active.map((r) => r.id), [res.successor.id]);
  const undone = await store.undoCompleteOccurrence(res.undo);
  assert(undone.changed);
  assertEqual((await store.getReminder(reminder.id)).deletedAt, null);
  assertEqual((await store.listReminders()).map((r) => r.id), [reminder.id]);
}));

test('seria „od wykonania”: „Usuń to wystąpienie” liczy od późniejszej z dat (termin albo dziś); wykonanie — od dziś', () => withStore(async (store) => {
  const monthlyAfterDone = { mode: 'afterDone', unit: 'month', interval: 1 };
  // Usunięte przed terminem (15.03, dziś 10.03): następne miesiąc po terminie, nie 10.04 (wcześniej niż usunięte).
  const early = await recurring(store, { title: 'A', repeat: monthlyAfterDone });
  const skipEarly = await store.completeOccurrence(early.reminder.id, { now: at('2026-03-10'), skip: true });
  assertEqual(skipEarly.successor.due.date, '2026-04-15');
  // Usunięte po terminie (dziś 20.03): od dziś.
  const late = await recurring(store, { title: 'B', repeat: monthlyAfterDone });
  const skipLate = await store.completeOccurrence(late.reminder.id, { now: at('2026-03-20'), skip: true });
  assertEqual(skipLate.successor.due.date, '2026-04-20');
  // Wykonane przed terminem: od dnia wykonania (bez zmian).
  const done = await recurring(store, { title: 'C', repeat: monthlyAfterDone });
  const doneEarly = await store.completeOccurrence(done.reminder.id, { now: at('2026-03-10') });
  assertEqual(doneEarly.successor.due.date, '2026-04-10');
  // „Cofnij” usunięcia przywraca kotwicę sprzed usunięcia.
  const undone = await store.undoCompleteOccurrence(skipEarly.undo);
  assert(undone.changed);
  assertEqual((await store.getSeries(early.series.id)).rule, early.series.rule, 'kotwica sprzed usunięcia:');
}));

test('seria: „Zakończ powtarzanie” — wykonanie bez następcy; „Cofnij” zakończenia przywraca serię', () => withStore(async (store) => {
  const { reminder, series } = await recurring(store);
  const ended = await store.endSeries(series.id);
  assert(ended.changed);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  assertEqual(res.successor, null);
  assertEqual((await store.listReminders()).filter((r) => r.status === 'open').length, 0);

  const { reminder: r2, series: s2 } = await recurring(store, { title: 'Druga' });
  const e2 = await store.endSeries(s2.id);
  const back = await store.undoEndSeries(s2.id, e2.series.updatedAt);
  assert(back.changed);
  assertEqual((await store.completeOccurrence(r2.id, { now: at('2026-03-15') })).successor.occurrence, 1);
}));

test('seria: koniec zakresu lat — wykonanie bez następcy, seria zakończona; „Cofnij” przywraca stan', () => withStore(async (store) => {
  const { reminder, series } = await recurring(store, { due: '2100-06-15', repeat: { mode: 'fixed', unit: 'month', interval: 12 }, now: at('2100-01-01') });
  const res = await store.completeOccurrence(reminder.id, { now: at('2100-06-15') });
  assertEqual([res.successor, res.series.status], [null, 'ended']);
  const undone = await store.undoCompleteOccurrence(res.undo);
  assert(undone.changed);
  assertEqual((await store.getSeries(series.id)).status, 'active');
}));

test('seria: zwykłe wykonanie wystąpienia jest zablokowane; przywrócenie z Historii nie tworzy drugiego otwartego', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  await assertRejects(() => store.completeReminder(reminder.id), /wystąpienie zadania cyklicznego/);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  // Następca zmieniony po wykonaniu → przywrócenie odmawia (nie powstaje drugie otwarte wystąpienie).
  await store.editReminder(res.successor.id, { title: 'Rachunek (zmieniony)', notes: 'konto 123' });
  const refused = await store.restoreFromHistory(reminder.id, res.reminder.doneAt);
  assertEqual([refused.changed, refused.reason], [false, 'successor-changed']);
  assertEqual((await store.listReminders()).filter((r) => r.status === 'open').length, 1);
  // Następca znika jako wystąpienie (zakończona seria → bez kolejnego), nie zwykłym usunięciem.
  await store.endSeries(reminder.seriesId);
  await store.completeOccurrence(res.successor.id, { skip: true });
  const restored = await store.restoreFromHistory(reminder.id, res.reminder.doneAt);
  assert(restored.changed, 'po usunięciu następcy przywrócenie jest możliwe');
}));

test('seria: „Cofnij” ustawienia powtarzania przywraca zwykłe przypomnienie', () => withStore(async (store) => {
  const r = await store.addReminder({ title: 'A', due: '2026-12-01' });
  const { reminder, series } = await store.makeRecurring(r.id, monthly15);
  const undone = await store.undoMakeRecurring(r.id, series.id, reminder.updatedAt);
  assert(undone.changed);
  const back = await store.getReminder(r.id);
  assertEqual([back.seriesId, back.occurrence], [null, null]);
  assert((await store.getSeries(series.id)).deletedAt !== null, 'seria usunięta miękko');
}));

test('seria: kopia zapasowa z seriami i historią wystąpień przechodzi walidację i odtwarza się 1:1', () => withStore(async (store, name) => {
  let { reminder: current } = await recurring(store);
  for (const day of ['2026-03-15', '2026-04-15', '2026-05-20']) {
    current = (await store.completeOccurrence(current.id, { now: at(day) })).successor;
  }
  const exported = await store.exportAll();
  const parsed = parseBackup(serializeBackup(buildBackup(exported)));
  assert(parsed.ok, parsed.errors?.join(' | '));
  assertEqual(parsed.backup.summary.series, 1);
  const copy = await openStore({ name: `${name}-kopia` });
  try {
    await copy.replaceAll(parsed.backup);
    const restored = await copy.exportAll();
    const byId = (a, b) => (a.id < b.id ? -1 : 1);
    assertEqual(restored.reminders.sort(byId), exported.reminders.sort(byId));
    assertEqual(restored.series, exported.series);
  } finally {
    copy.close();
    await deleteDatabase(`${name}-kopia`);
  }
}));

test('seria: po „Zakończ powtarzanie” można ustawić powtarzanie od nowa; „Cofnij” wraca do zakończonej serii', () => withStore(async (store) => {
  const { reminder, series } = await recurring(store);
  await assertRejects(() => store.makeRecurring(reminder.id, { mode: 'afterDone', unit: 'week', interval: 1 }), /już się powtarza/);
  await store.endSeries(series.id);
  const made = await store.makeRecurring(reminder.id, { mode: 'afterDone', unit: 'week', interval: 2 });
  assert(made.series.id !== series.id);
  assertEqual([made.reminder.seriesId, made.reminder.occurrence], [made.series.id, 0]);
  assertEqual(made.previous, { seriesId: series.id, occurrence: 0 });
  const undone = await store.undoMakeRecurring(reminder.id, made.series.id, made.reminder.updatedAt, { previous: made.previous });
  assert(undone.changed);
  const back = await store.getReminder(reminder.id);
  assertEqual([back.seriesId, back.occurrence], [series.id, 0], 'wraca do zakończonej serii:');
}));

// --- Regresje z 4. przeglądu Codexa (22.11.2026) ------------------------------------------------

test('seria (Codex 4/1): nowa seria na tym samym rekordzie nie przejmuje usuniętego następcy starej serii', () => withStore(async (store) => {
  const { reminder, series: s1 } = await recurring(store);
  const first = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  await store.undoCompleteOccurrence(first.undo);
  const tombBefore = (await store.listReminders({ includeDeleted: true })).find((r) => r.id === first.successor.id);
  await store.endSeries(s1.id);
  const made = await store.makeRecurring(reminder.id, { mode: 'afterDone', unit: 'week', interval: 1 });
  const second = await store.completeOccurrence(reminder.id, { now: at('2026-03-16') });
  assert(second.successor.id !== first.successor.id, 'inny identyfikator następcy w nowej serii');
  assertEqual(second.successor.seriesId, made.series.id);
  const tombAfter = (await store.listReminders({ includeDeleted: true })).find((r) => r.id === first.successor.id);
  assertEqual(tombAfter, tombBefore, 'rekord starej serii nietknięty:');
}));

test('seria (Codex 4/1): zajęty identyfikator następcy z inną serią lub numerem nigdy nie jest nadpisywany', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  const id = await successorId(reminder.seriesId, reminder.id);
  const foreign = { ...(await store.addReminder({ title: 'Obcy' })), id };
  await store.putReminder({ ...foreign, deletedAt: new Date().toISOString() });
  await assertRejects(() => store.completeOccurrence(reminder.id, { now: at('2026-03-15') }), /zajęty/);
  assertEqual((await store.getReminder(reminder.id)).status, 'open', 'bez zmian:');
  assertEqual((await store.getReminder(id)).title, 'Obcy');
}));

test('seria (Codex 4/2): zwykłe usunięcie i przywrócenie otwartego wystąpienia są zablokowane; wykonane — bez zmian', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  await assertRejects(() => store.deleteReminder(reminder.id), /wystąpienie zadania cyklicznego/);
  assertEqual((await store.getReminder(reminder.id)).deletedAt, null);
  const skipped = await store.completeOccurrence(reminder.id, { now: at('2026-03-10'), skip: true });
  await assertRejects(() => store.restoreReminder(reminder.id, skipped.reminder.deletedAt), /wystąpienie zadania cyklicznego/);
  // Wykonane wystąpienie (Historia) usuwa się i przywraca normalnie.
  const done = await store.completeOccurrence(skipped.successor.id, { now: at('2026-04-15') });
  const del = await store.deleteReminder(done.reminder.id);
  assert((await store.restoreReminder(done.reminder.id, del.reminder.deletedAt)).changed);
}));

test('seria (Codex 4/2): cofnięcie „Usuń to wystąpienie” nie tworzy drugiego otwartego wystąpienia', () => withStore(async (store, name) => {
  const { reminder, series } = await recurring(store);
  const done = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  await store.endSeries(series.id);
  const skipped = await store.completeOccurrence(done.successor.id, { skip: true });
  const other = await openStore({ name });
  await other.restoreFromHistory(reminder.id, done.reminder.doneAt); // druga karta: seria nie ma otwartego
  other.close();
  const undone = await store.undoCompleteOccurrence(skipped.undo);
  assertEqual([undone.changed, undone.reason], [false, 'series-has-open']);
  assertEqual((await store.listReminders()).filter((r) => r.status === 'open').map((r) => r.id), [reminder.id]);
}));

test('seria (Codex 4/3): „Cofnij” nowej serii nie wraca do starej, która ma już inne otwarte wystąpienie', () => withStore(async (store, name) => {
  const { reminder: a0, series: s1 } = await recurring(store);
  const done = await store.completeOccurrence(a0.id, { now: at('2026-03-15') });
  const a1 = done.successor;
  await store.endSeries(s1.id);
  const made = await store.makeRecurring(a1.id, { mode: 'afterDone', unit: 'week', interval: 1 });
  const other = await openStore({ name });
  await other.restoreFromHistory(a0.id, done.reminder.doneAt); // S1 chwilowo bez otwartego — dozwolone
  other.close();
  const undone = await store.undoMakeRecurring(a1.id, made.series.id, made.reminder.updatedAt, { previous: made.previous });
  assertEqual([undone.changed, undone.reason], [false, 'previous-series-changed']);
  const open = (await store.listReminders()).filter((r) => r.seriesId === s1.id && r.status === 'open');
  assertEqual(open.map((r) => r.id), [a0.id], 'S1 ma jedno otwarte:');
  // `previous` wskazujący nieistniejącą serię też jest odrzucany.
  const fake = await store.undoMakeRecurring(a1.id, made.series.id, made.reminder.updatedAt,
    { previous: { seriesId: crypto.randomUUID(), occurrence: 5 } });
  assertEqual(fake.changed, false);
}));

test('seria (Codex 4/4): „Cofnij zakończenie” nie reaktywuje serii, której ostatnie wystąpienie wykonano w innej karcie', () => withStore(async (store, name) => {
  const { reminder, series } = await recurring(store);
  const ended = await store.endSeries(series.id);
  const other = await openStore({ name });
  const res = await other.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  other.close();
  assertEqual(res.successor, null);
  assert(res.series.updatedAt !== ended.series.updatedAt, 'wykonanie zmienia znacznik zakończonej serii');
  const back = await store.undoEndSeries(series.id, ended.series.updatedAt);
  assertEqual(back.changed, false);
  assertEqual((await store.getSeries(series.id)).status, 'ended');
  // „Cofnij” tamtego wykonania przywraca serię do stanu zakończonego (nie aktywnego).
  const undone = await store.undoCompleteOccurrence(res.undo);
  assert(undone.changed);
  assertEqual((await store.getSeries(series.id)).status, 'ended');
}));

test('seria (Codex 4/5): zmiana terminu w innej karcie między krokami zapisu — bez nadpisania i bez innej serii', () => withStore(async (store, name) => {
  const r = await store.addReminder({ title: 'Czynsz', due: '2026-12-10' });
  const other = await openStore({ name });
  await other.rescheduleReminder(r.id, 'date', { date: '2026-12-20' });
  other.close();
  await assertRejects(() => store.rescheduleReminder(r.id, 'date', { date: '2026-12-15', expectedDue: { date: '2026-12-10', time: null } }), /Termin zmienił się/);
  await assertRejects(() => store.makeRecurring(r.id, monthly15, { expectedDue: { date: '2026-12-15', time: null } }), /Termin zmienił się/);
  assertEqual((await store.getReminder(r.id)).due, { date: '2026-12-20', time: null }, 'termin z innej karty zostaje:');
  assertEqual((await store.listSeries()).length, 0, 'seria nie powstała:');
  const ok = await store.makeRecurring(r.id, monthly15, { expectedDue: { date: '2026-12-20', time: null } });
  assertEqual(ok.series.rule.anchorDate, '2026-12-20');
}));

test('seria (Codex 5/7): udany zapis terminu → zmiana terminu w drugiej karcie → makeRecurring odrzuca, seria nie powstaje', () => withStore(async (store, name) => {
  const r = await store.addReminder({ title: 'Czynsz', due: '2026-12-10' });
  const base = { date: '2026-12-10', time: null };
  const mine = { date: '2026-12-15', time: null };
  const step1 = await store.rescheduleReminder(r.id, 'date', { date: mine.date, expectedDue: base });
  assertEqual(step1.reminder.due, mine);
  const other = await openStore({ name });
  await other.rescheduleReminder(r.id, 'date', { date: '2026-12-20' }); // między krokami zapisu
  other.close();
  await assertRejects(() => store.makeRecurring(r.id, monthly15, { expectedDue: mine }), /Termin zmienił się/);
  assertEqual((await store.listSeries()).length, 0, 'seria nie powstała:');
  const now = await store.getReminder(r.id);
  assertEqual([now.due, now.seriesId], [{ date: '2026-12-20', time: null }, null]);
}));

// --- Przywróć w Historii jako spóźnione „Cofnij” (wariant B, 22.11.2026) -----------------------------

test('seria (B): Przywróć w Historii = spóźnione „Cofnij” — sprawa wraca, następca usunięty miękko; „Cofnij” przywrócenia odwraca', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-14') });
  const back = await store.restoreFromHistory(reminder.id, res.reminder.doneAt, { now: at('2026-03-14', 15) });
  assert(back.changed);
  assertEqual(back.removed.id, res.successor.id);
  const open = (await store.listReminders()).filter((r) => r.status === 'open');
  assertEqual(open.map((r) => [r.id, r.due.date]), [[reminder.id, '2026-03-15']], 'wraca z dawnym terminem:');
  assertEqual(open[0].focusRank, null, 'bez powrotu do „Na teraz” (jak zwykłe przywrócenie):');

  const undone = await store.undoRestoreOccurrence(back.undo);
  assert(undone.changed);
  const after = await store.listReminders();
  assertEqual(after.filter((r) => r.status === 'open').map((r) => r.id), [res.successor.id]);
  assertEqual((await store.getReminder(reminder.id)).doneAt, res.reminder.doneAt, 'pierwotna chwila wykonania:');

  // Ponowne przywrócenie po cofnięciu: następca został zmieniony przez „Cofnij” → odmowa, bez drugiego otwartego.
  const again = await store.restoreFromHistory(reminder.id, res.reminder.doneAt);
  assertEqual([again.changed, again.reason], [false, 'successor-changed']);
}));

test('seria (B): starszego wykonania nie da się przywrócić; „Cofnij” przywrócenia odmawia po zmianie', () => withStore(async (store) => {
  const { reminder } = await recurring(store);
  const first = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  const second = await store.completeOccurrence(first.successor.id, { now: at('2026-04-15') });
  const old = await store.restoreFromHistory(reminder.id, first.reminder.doneAt);
  assertEqual([old.changed, old.reason], [false, 'not-latest']);
  const back = await store.restoreFromHistory(first.successor.id, second.reminder.doneAt);
  assert(back.changed);
  await store.editReminder(first.successor.id, { title: 'Rachunek (kwiecień)', notes: 'konto 123' });
  const undone = await store.undoRestoreOccurrence(back.undo);
  assertEqual(undone.changed, false);
  const open = (await store.listReminders()).filter((r) => r.status === 'open');
  assertEqual(open.map((r) => r.id), [first.successor.id], 'jedno otwarte, bez zmian:');
}));

test('seria (B): dwie karty — przywrócenie w jednej, wykonanie następcy w drugiej: dokładnie jedno się udaje', () => withStore(async (store, name) => {
  const { reminder } = await recurring(store);
  const res = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  const other = await openStore({ name });
  const results = await Promise.allSettled([
    store.restoreFromHistory(reminder.id, res.reminder.doneAt),
    other.completeOccurrence(res.successor.id, { now: at('2026-03-16') }),
  ]);
  other.close();
  const ok = results.filter((r) => r.status === 'fulfilled' && r.value.changed).length;
  assertEqual(ok, 1, JSON.stringify(results.map((r) => (r.status === 'fulfilled' ? [r.value.changed, r.value.reason] : r.reason?.message))));
  assertEqual((await store.listReminders()).filter((r) => r.status === 'open').length, 1, 'jedno otwarte wystąpienie:');
}));

// „Wykonane” w edycji (zgłoszenie użytkowniczki 28.11.2026): jedno „Cofnij” cofa wykonanie, potem zmianę powtarzania.
// Wykonanie i jego cofnięcie zapisują serię i sprawę na nowo — drugi krok musi użyć stanu z cofnięcia.

test('edycja: „Zakończ” + „Wykonane” — cofnięcie wykonania, potem zakończenia, wznawia serię', () => withStore(async (store) => {
  const { reminder, series } = await recurring(store);
  const ended = await store.endSeries(series.id);
  const done = await store.completeOccurrence(reminder.id, { now: at('2026-03-15') });
  assertEqual(done.successor, null);
  const back = await store.undoCompleteOccurrence(done.undo, { now: at('2026-03-15', 13) });
  assert(back.changed);
  // Stan sprzed wykonania już nie pasuje (to był błąd przy pierwszej próbie w przeglądarce)…
  assertEqual((await store.undoEndSeries(series.id, ended.series.updatedAt)).changed, false);
  // …stan z cofnięcia — tak.
  assertEqual(back.series.id, series.id);
  const resumed = await store.undoEndSeries(series.id, back.series.updatedAt);
  assert(resumed.changed);
  assertEqual((await store.getSeries(series.id)).status, 'active');
  assertEqual((await store.listReminders()).filter((r) => r.status === 'open').map((r) => r.id), [reminder.id]);
}));

test('edycja: „Dodaj powtarzanie” + „Wykonane” — cofnięcie wykonania zostawia powtarzanie (undoMakeRecurring odmawia)', () => withStore(async (store) => {
  // Interfejs cofa wtedy samo wykonanie i mówi, że powtarzanie zostaje (main.js, saveEdit).
  const r = await store.addReminder({ title: 'Podlać kwiaty', due: '2026-03-15' }, { now: at('2026-03-01') });
  const made = await store.makeRecurring(r.id, monthly15, { now: at('2026-03-01') });
  const done = await store.completeOccurrence(r.id, { now: at('2026-03-15') });
  assert(done.successor, 'działające powtarzanie: następne wystąpienie');
  const back = await store.undoCompleteOccurrence(done.undo, { now: at('2026-03-15', 13) });
  assert(back.changed, 'wykonanie cofnięte');
  assertEqual((await store.undoMakeRecurring(r.id, made.series.id, made.reminder.updatedAt)).changed, false);
  const open = (await store.listReminders()).filter((x) => x.deletedAt === null && x.status === 'open');
  assertEqual(open.map((x) => [x.id, x.seriesId]), [[r.id, made.series.id]]);
}));
