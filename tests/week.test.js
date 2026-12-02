// Widok „7 dni” (decyzje z 22.11.2026): zaległe → najbliższe 7 dni → bez terminu.
import { test, assertEqual } from './harness.js';
import { createReminder, weekView, WEEK_DAYS } from '../app/src/model.js';

const now = new Date('2026-11-01T10:00:00.000Z');
const r = (title, due, extra = {}) => ({ ...createReminder({ title, due }, { now }), ...extra });
const titles = (list) => list.map((x) => x.title);

test('7 dni: trzy części w ustalonej kolejności, zakres dziś + 6 dni', () => {
  const today = '2026-11-23';
  const items = [
    r('za tydzień i dzień', '2026-11-30'),
    r('ostatni dzień zakresu', '2026-11-29'),
    r('dziś wieczorem', { date: '2026-11-23', time: '20:00' }),
    r('dziś rano', { date: '2026-11-23', time: '08:00' }),
    r('jutro', '2026-11-24'),
    r('wczoraj', '2026-11-22'),
    r('dawno', '2026-10-01'),
    r('bez terminu'),
    r('za rok', '2027-11-23'),
  ];
  const week = weekView(items, today);
  assertEqual(WEEK_DAYS, 7);
  assertEqual(week.last, '2026-11-29');
  assertEqual(titles(week.overdue), ['dawno', 'wczoraj'], 'zaległe od najstarszych:');
  assertEqual(titles(week.upcoming), ['dziś rano', 'dziś wieczorem', 'jutro', 'ostatni dzień zakresu'], 'najbliższe po dniu i godzinie:');
  assertEqual(titles(week.undated), ['bez terminu']);
});

test('7 dni: tylko otwarte, nieusunięte sprawy', () => {
  const today = '2026-11-23';
  const items = [
    r('wykonana', '2026-11-23', { status: 'done', doneAt: '2026-11-23T09:00:00.000Z' }),
    r('usunięta', '2026-11-24', { deletedAt: '2026-11-23T09:00:00.000Z' }),
    r('usunięta bez terminu', null, { deletedAt: '2026-11-23T09:00:00.000Z' }),
    r('otwarta', '2026-11-25'),
  ];
  const week = weekView(items, today);
  assertEqual([titles(week.overdue), titles(week.upcoming), titles(week.undated)], [[], ['otwarta'], []]);
});

test('7 dni: zakres przechodzi przez koniec miesiąca i roku', () => {
  const week = weekView([r('sylwester', '2026-12-31'), r('nowy rok', '2027-01-01'), r('poza', '2027-01-03')], '2026-12-27');
  assertEqual(week.last, '2027-01-02');
  assertEqual(titles(week.upcoming), ['sylwester', 'nowy rok']);
});
