import { test, assert, assertEqual } from './harness.js';
import { uuidv7, UUID_RE } from '../app/src/ids.js';
import {
  createReminder, validateReminder, compareForList, isValidDate, addDays, todayLocal, SCHEMA_VERSION,
} from '../app/src/model.js';
import { describeDue } from '../app/src/format.js';

test('uuidv7: poprawny format, wersja 7, unikalność', () => {
  const ids = new Set(Array.from({ length: 2000 }, () => uuidv7()));
  assertEqual(ids.size, 2000, 'duplikaty:');
  for (const id of ids) {
    assert(UUID_RE.test(id), `zły format ${id}`);
    assertEqual(id[14], '7', 'wersja:');
    assert('89ab'.includes(id[19]), `wariant ${id}`);
  }
});

test('uuidv7: sortuje się wg czasu utworzenia', () => {
  const a = uuidv7(1_700_000_000_000);
  const b = uuidv7(1_700_000_000_001);
  assert(a < b, `${a} < ${b}`);
});

test('createReminder: pola domyślne i rozdzielone pojęcia', () => {
  const now = new Date('2026-11-16T10:00:00Z');
  const r = createReminder({ title: '  Zadzwonić do przychodni  ' }, { now });
  assertEqual(r.title, 'Zadzwonić do przychodni');
  assertEqual(r.schemaVersion, SCHEMA_VERSION);
  assertEqual(r.notes, null);
  assertEqual(r.due, null, 'termin jest opcjonalny:');
  assertEqual(r.focusRank, null, 'priorytet niezależny od terminu:');
  assertEqual(r.status, 'open');
  assertEqual(r.createdAt, now.toISOString());
  assertEqual(r.updatedAt, now.toISOString());
  assertEqual(r.deletedAt, null);
  assert(!('remindAt' in r), 'czas powiadomienia nie jest częścią przypomnienia');
});

test('createReminder: termin jako data lub data z godziną', () => {
  assertEqual(createReminder({ title: 'a', due: '2026-11-20' }).due, { date: '2026-11-20', time: null });
  assertEqual(createReminder({ title: 'a', due: { date: '2026-11-20', time: '09:30' } }).due,
    { date: '2026-11-20', time: '09:30' });
});

test('createReminder: odrzuca pusty tytuł i złą datę', () => {
  let msg = '';
  try { createReminder({ title: '   ' }); } catch (e) { msg = e.message; }
  assert(/Tytuł/.test(msg), 'pusty tytuł');
  msg = '';
  try { createReminder({ title: 'x', due: '2026-02-30' }); } catch (e) { msg = e.message; }
  assert(/data/.test(msg), 'nieistniejąca data');
});

test('validateReminder: wykrywa złą godzinę i status', () => {
  const r = createReminder({ title: 'x' });
  assert(validateReminder({ ...r, due: { date: '2026-01-01', time: '25:00' } }).length > 0);
  assert(validateReminder({ ...r, status: 'overdue' }).length > 0);
  assertEqual(validateReminder(r), []);
});

test('daty: isValidDate i addDays przez granice miesięcy/lat', () => {
  assert(isValidDate('2028-02-29'));
  assert(!isValidDate('2027-02-29'));
  assertEqual(addDays('2026-12-31', 1), '2027-01-01');
  assertEqual(addDays('2026-11-16', 7), '2026-11-23');
  assertEqual(addDays('2026-03-01', -1), '2026-02-28');
  assertEqual(todayLocal(new Date(2026, 10, 16, 23, 59)), '2026-11-16');
});

test('compareForList: otwarte, potem terminy rosnąco, bezterminowe na końcu', () => {
  const mk = (title, due, createdAt, status = 'open') => ({ title, due, createdAt, status });
  const items = [
    mk('bez terminu stary', null, '2026-01-01'),
    mk('za tydzień', { date: '2026-11-23', time: null }, '2026-01-02'),
    mk('wykonane', { date: '2026-11-01', time: null }, '2026-01-03', 'done'),
    mk('jutro 8:00', { date: '2026-11-17', time: '08:00' }, '2026-01-04'),
    mk('jutro', { date: '2026-11-17', time: null }, '2026-01-05'),
    mk('bez terminu nowy', null, '2026-02-01'),
  ];
  assertEqual(items.sort(compareForList).map((i) => i.title),
    ['jutro 8:00', 'jutro', 'za tydzień', 'bez terminu nowy', 'bez terminu stary', 'wykonane']);
});

test('describeDue: dziś / jutro / wczoraj / data', () => {
  const today = '2026-11-16';
  assertEqual(describeDue(null, today), null);
  assertEqual(describeDue({ date: today, time: null }, today), 'dziś');
  assertEqual(describeDue({ date: '2026-11-17', time: '09:00' }, today), 'jutro, 09:00');
  assertEqual(describeDue({ date: '2026-11-15', time: null }, today), 'wczoraj');
  assert(/20/.test(describeDue({ date: '2026-11-20', time: null }, today)));
  assert(/2027/.test(describeDue({ date: '2027-01-05', time: null }, today)), 'inny rok pokazuje rok');
});
