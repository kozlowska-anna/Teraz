import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import { RESCHEDULE } from '../app/src/model.js';

// Każdy test na osobnej, tymczasowej bazie — nigdy na prawdziwej bazie "teraz".
const tempName = () => `teraz-test-${crypto.randomUUID()}`;

async function withTempDb(fn) {
  const name = tempName();
  try { await fn(name); } finally { await deleteDatabase(name); }
}

test('store: zapis i odczyt przypomnienia', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const saved = await store.addReminder({ title: 'Kupić bilety', due: '2026-11-20' });
  assertEqual(await store.getReminder(saved.id), saved);
  assertEqual((await store.listReminders()).length, 1);
  store.close();
}));

test('store: TRWAŁOŚĆ — dane przetrwają zamknięcie i ponowne otwarcie bazy', () => withTempDb(async (name) => {
  const first = await openStore({ name });
  const a = await first.addReminder({ title: 'Pierwsze' });
  const b = await first.addReminder({ title: 'Drugie', due: { date: '2026-12-01', time: '18:00' } });
  first.close();

  const second = await openStore({ name });
  const ids = (await second.listReminders()).map((r) => r.id).sort();
  assertEqual(ids, [a.id, b.id].sort());
  assertEqual(await second.getReminder(b.id), b, 'pełna zgodność rekordu po ponownym otwarciu:');
  second.close();
}));

test('store: niepoprawne dane nie trafiają do bazy', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await assertRejects(() => store.addReminder({ title: '' }), /Tytuł/);
  assertEqual(await store.listReminders(), []);
  store.close();
}));

test('store: putReminder aktualizuje updatedAt, zachowuje createdAt', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x' }, { now: new Date('2026-11-16T08:00:00Z') });
  const next = await store.putReminder({ ...r, due: { date: '2026-11-17', time: null } },
    { now: new Date('2026-11-16T09:00:00Z') });
  assertEqual(next.createdAt, '2026-11-16T08:00:00.000Z');
  assertEqual(next.updatedAt, '2026-11-16T09:00:00.000Z');
  assertEqual((await store.getReminder(r.id)).due.date, '2026-11-17');
  store.close();
}));

test('store: usunięte (deletedAt) ukryte, ale zachowane do przywrócenia', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'do kosza' });
  await store.putReminder({ ...r, deletedAt: new Date().toISOString() });
  assertEqual(await store.listReminders(), []);
  const all = await store.listReminders({ includeDeleted: true });
  assertEqual(all.length, 1);
  assert(all[0].deletedAt !== null);
  store.close();
}));

// --- Przekładanie terminów (Etap 1A) -------------------------------------

test('przekładanie: każda operacja przetrwa zamknięcie i ponowne otwarcie bazy', () => withTempDb(async (name) => {
  const today = '2026-12-31';
  let store = await openStore({ name });
  const a = await store.addReminder({ title: 'na jutro', due: '2026-12-20' });
  const b = await store.addReminder({ title: 'o tydzień', due: { date: '2026-12-28', time: '07:15' } });
  const c = await store.addReminder({ title: 'inna data' });
  const e = await store.addReminder({ title: 'bez terminu', due: '2027-01-10' });

  await store.rescheduleReminder(a.id, RESCHEDULE.TOMORROW, { today });
  await store.rescheduleReminder(b.id, RESCHEDULE.PLUS_7, { today });
  await store.rescheduleReminder(c.id, RESCHEDULE.DATE, { date: '2028-02-29' });
  await store.rescheduleReminder(e.id, RESCHEDULE.CLEAR);
  store.close();

  store = await openStore({ name });
  assertEqual((await store.getReminder(a.id)).due, { date: '2027-01-01', time: null }, 'jutro przez nowy rok:');
  assertEqual((await store.getReminder(b.id)).due, { date: '2027-01-04', time: '07:15' }, '+7 przez nowy rok, z godziną:');
  assertEqual((await store.getReminder(c.id)).due, { date: '2028-02-29', time: null }, 'dowolna data:');
  const cleared = await store.getReminder(e.id);
  assertEqual(cleared.due, null, 'termin usunięty:');
  assertEqual(cleared.title, 'bez terminu', 'przypomnienie zostało:');
  assertEqual((await store.listReminders()).length, 4, 'nic nie zniknęło z listy:');
  store.close();
}));

test('przekładanie: aktualizuje updatedAt, zachowuje id i createdAt', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x' }, { now: new Date('2026-11-16T08:00:00Z') });
  const { reminder, changed } = await store.rescheduleReminder(r.id, RESCHEDULE.TOMORROW,
    { today: '2026-11-16', now: new Date('2026-11-16T09:30:00Z') });
  assert(changed);
  assertEqual(reminder.id, r.id);
  assertEqual(reminder.createdAt, '2026-11-16T08:00:00.000Z');
  assertEqual(reminder.updatedAt, '2026-11-16T09:30:00.000Z');
  store.close();
}));

test('przekładanie: brak zmiany nie zapisuje niczego (updatedAt bez zmian)', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-17' }, { now: new Date('2026-11-16T08:00:00Z') });
  const res = await store.rescheduleReminder(r.id, RESCHEDULE.TOMORROW,
    { today: '2026-11-16', now: new Date('2026-11-16T10:00:00Z') });
  assertEqual(res.changed, false);
  assertEqual((await store.getReminder(r.id)).updatedAt, '2026-11-16T08:00:00.000Z');
  store.close();
}));

test('przekładanie: błędna data jest odrzucana, a zapis pozostaje nietknięty', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-20' });
  await assertRejects(() => store.rescheduleReminder(r.id, RESCHEDULE.DATE, { date: '2026-02-30' }), /data/);
  await assertRejects(() => store.rescheduleReminder(r.id, RESCHEDULE.DATE, { date: '0002-11-20' }), /data/);
  assertEqual(await store.getReminder(r.id), r, 'rekord bez zmian:');
  store.close();
}));

test('przekładanie: nieistniejące lub usunięte przypomnienie → czytelny błąd', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  await assertRejects(() => store.rescheduleReminder('01900000-0000-7000-8000-000000000000', RESCHEDULE.CLEAR),
    /Nie znaleziono/);
  const r = await store.addReminder({ title: 'usunięte', due: '2026-11-20' });
  await store.putReminder({ ...r, deletedAt: new Date().toISOString() });
  await assertRejects(() => store.rescheduleReminder(r.id, RESCHEDULE.TOMORROW), /Nie znaleziono/);
  assertEqual((await store.listReminders({ includeDeleted: true }))[0].due, r.due, 'usunięte nietknięte:');
  store.close();
}));

test('przekładanie: kilka szybkich zmian po kolei — żadna nie ginie', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-16' });
  await Promise.all([
    store.rescheduleReminder(r.id, RESCHEDULE.PLUS_7),
    store.rescheduleReminder(r.id, RESCHEDULE.PLUS_7),
    store.rescheduleReminder(r.id, RESCHEDULE.PLUS_7),
  ]);
  store.close();
  const reopened = await openStore({ name });
  assertEqual((await reopened.getReminder(r.id)).due.date, '2026-12-07', '3 × 7 dni od 16 lis:');
  reopened.close();
}));

// --- Poprawki po teście ręcznym 1A ---------------------------------------

test('dziś / za tydzień / +7 dni: zapis przetrwa ponowne otwarcie bazy', () => withTempDb(async (name) => {
  const today = '2026-11-17';
  let store = await openStore({ name });
  const a = await store.addReminder({ title: 'dziś', due: '2026-11-05' });
  const b = await store.addReminder({ title: 'za tydzień', due: '2026-11-05' });
  const c = await store.addReminder({ title: '+7 dni', due: '2026-11-05' });
  await store.rescheduleReminder(a.id, RESCHEDULE.TODAY, { today });
  await store.rescheduleReminder(b.id, RESCHEDULE.IN_WEEK, { today });
  await store.rescheduleReminder(c.id, RESCHEDULE.PLUS_7, { today });
  store.close();

  store = await openStore({ name });
  assertEqual((await store.getReminder(a.id)).due.date, '2026-11-17');
  assertEqual((await store.getReminder(b.id)).due.date, '2026-11-24', 'za tydzień od dziś:');
  assertEqual((await store.getReminder(c.id)).due.date, '2026-11-12', '+7 od starego terminu:');
  store.close();
}));

test('dziś: gdy termin już jest dziś — brak zapisu (updatedAt bez zmian)', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-17' }, { now: new Date('2026-11-17T08:00:00Z') });
  const res = await store.rescheduleReminder(r.id, RESCHEDULE.TODAY,
    { today: '2026-11-17', now: new Date('2026-11-17T09:00:00Z') });
  assertEqual(res.changed, false);
  assertEqual((await store.getReminder(r.id)).updatedAt, '2026-11-17T08:00:00.000Z');
  store.close();
}));

test('cofnij: przywrócony termin przetrwa ponowne otwarcie bazy (każda akcja)', () => withTempDb(async (name) => {
  const today = '2026-11-17';
  let store = await openStore({ name });
  const cases = [
    [RESCHEDULE.TODAY, {}], [RESCHEDULE.TOMORROW, {}], [RESCHEDULE.IN_WEEK, {}],
    [RESCHEDULE.PLUS_7, {}], [RESCHEDULE.DATE, { date: '2027-02-14' }], [RESCHEDULE.CLEAR, {}],
  ];
  const ids = [];
  for (const [action, extra] of cases) {
    const r = await store.addReminder({ title: action, due: { date: '2026-11-05', time: '10:00' } });
    const { reminder } = await store.rescheduleReminder(r.id, action, { today, ...extra });
    const undo = await store.undoReschedule(r.id, reminder.due, r.due);
    assert(undo.changed, `cofnięcie ${action} powinno coś zmienić`);
    ids.push([action, r.id]);
  }
  store.close();

  store = await openStore({ name });
  for (const [action, id] of ids) {
    assertEqual((await store.getReminder(id)).due, { date: '2026-11-05', time: '10:00' }, `po cofnięciu ${action}:`);
  }
  store.close();
}));

test('cofnij: nie nadpisuje zmiany wykonanej w międzyczasie', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const r = await store.addReminder({ title: 'x', due: '2026-11-05' });
  const first = await store.rescheduleReminder(r.id, RESCHEDULE.IN_WEEK, { today: '2026-11-17' });
  await store.rescheduleReminder(r.id, RESCHEDULE.TOMORROW, { today: '2026-11-17' }); // np. w innej karcie
  const undo = await store.undoReschedule(r.id, first.reminder.due, r.due);
  assertEqual(undo.changed, false);
  assertEqual((await store.getReminder(r.id)).due.date, '2026-11-18', 'nowsza zmiana zachowana:');
  store.close();
}));
