// Kalendarz: arytmetyka dat (czyste funkcje) i zachowanie komponentu w DOM.
import { test, assert, assertEqual } from './harness.js';
import {
  addMonths, addYears, daysInMonth, weekdayIndex, monthMatrix, keyTarget, clampDate, dayLabel, monthTitle,
  createCalendar, MIN_DATE, MAX_DATE,
} from '../app/src/calendar.js';

// --- arytmetyka ------------------------------------------------------------

test('kalendarz: długości miesięcy i lata przestępne', () => {
  assertEqual(daysInMonth(2026, 11), 30);
  assertEqual(daysInMonth(2026, 12), 31);
  assertEqual(daysInMonth(2028, 2), 29);
  assertEqual(daysInMonth(2027, 2), 28);
  assertEqual(daysInMonth(2100, 2), 28, '2100 nie jest przestępny:');
  assertEqual(daysInMonth(2000, 2), 29, '2000 jest przestępny:');
});

test('kalendarz: przesuwanie o miesiąc i rok przycina dzień do długości miesiąca', () => {
  assertEqual(addMonths('2026-11-17', 1), '2026-12-17');
  assertEqual(addMonths('2026-12-17', 1), '2027-01-17', 'grudzień → styczeń:');
  assertEqual(addMonths('2027-01-17', -1), '2026-12-17', 'styczeń → grudzień:');
  assertEqual(addMonths('2026-01-31', 1), '2026-02-28');
  assertEqual(addMonths('2028-01-31', 1), '2028-02-29');
  assertEqual(addMonths('2026-03-31', -1), '2026-02-28');
  assertEqual(addMonths('2026-05-31', 1), '2026-06-30');
  assertEqual(addYears('2028-02-29', 1), '2029-02-28');
  assertEqual(addYears('2026-11-17', -1), '2025-11-17');
});

test('kalendarz: tydzień zaczyna się w poniedziałek; układ listopada 2026', () => {
  assertEqual(weekdayIndex('2026-11-16'), 0, 'poniedziałek:');
  assertEqual(weekdayIndex('2026-11-22'), 6, 'niedziela:');
  const weeks = monthMatrix(2026, 11); // 1 listopada 2026 to niedziela
  assertEqual(weeks[0], [null, null, null, null, null, null, '2026-11-01']);
  assertEqual(weeks[weeks.length - 1], ['2026-11-30', null, null, null, null, null, null]);
  assertEqual(weeks.flat().filter(Boolean).length, 30);
  assert(weeks.every((w) => w.length === 7));
});

test('kalendarz: klawisze nawigacji (dni, tygodnie, miesiące, lata)', () => {
  assertEqual(keyTarget('2026-11-30', 'ArrowRight'), '2026-12-01');
  assertEqual(keyTarget('2027-01-01', 'ArrowLeft'), '2026-12-31');
  assertEqual(keyTarget('2026-12-29', 'ArrowDown'), '2027-01-05');
  assertEqual(keyTarget('2026-11-03', 'ArrowUp'), '2026-10-27');
  assertEqual(keyTarget('2026-11-19', 'Home'), '2026-11-16', 'do poniedziałku:');
  assertEqual(keyTarget('2026-11-19', 'End'), '2026-11-22', 'do niedzieli:');
  assertEqual(keyTarget('2026-01-31', 'PageDown'), '2026-02-28');
  assertEqual(keyTarget('2026-11-17', 'PageUp', true), '2025-11-17', 'Shift+PageUp = rok wstecz:');
  assertEqual(keyTarget('2026-11-17', 'Enter'), null);
});

test('kalendarz: zakres 2000–2100 i polskie etykiety', () => {
  assertEqual(clampDate('1999-12-31'), MIN_DATE);
  assertEqual(clampDate('2101-01-01'), MAX_DATE);
  assertEqual(clampDate('2026-11-17'), '2026-11-17');
  assert(/wtorek, 17 listopada 2026/.test(dayLabel('2026-11-17')), dayLabel('2026-11-17'));
  assert(/listopad/i.test(monthTitle('2026-11-17')) && /2026/.test(monthTitle('2026-11-17')));
});

// --- komponent w DOM -------------------------------------------------------

function mount(options) {
  const host = document.createElement('div');
  document.body.append(host);
  const events = { selected: [], cancelled: 0 };
  const cal = createCalendar({
    today: '2026-11-17',
    onSelect: (d) => events.selected.push(d),
    onCancel: () => { events.cancelled++; },
    ...options,
  });
  host.append(cal);
  return { cal, events, cleanup: () => host.remove() };
}

const key = (target, k, shiftKey = false) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

test('kalendarz DOM: dotknięcie/kliknięcie dnia wybiera datę', () => {
  const { cal, events, cleanup } = mount({ value: null });
  try {
    assert(/listopad/i.test(cal.querySelector('.cal-title').textContent));
    cal.querySelector('[data-date="2026-11-24"]').click();
    assertEqual(events.selected, ['2026-11-24']);
  } finally { cleanup(); }
});

test('kalendarz DOM: dziś i wybrany dzień są oznaczone; jeden dzień w kolejności Tab', () => {
  const { cal, cleanup } = mount({ value: '2026-11-20' });
  try {
    const today = cal.querySelector('[data-date="2026-11-17"]');
    assertEqual(today.getAttribute('aria-current'), 'date');
    const sel = cal.querySelector('[data-date="2026-11-20"]');
    assert(sel.classList.contains('is-selected'));
    assertEqual(sel.parentElement.getAttribute('aria-selected'), 'true');
    const tabbable = [...cal.querySelectorAll('.cal-day')].filter((b) => b.tabIndex === 0);
    assertEqual(tabbable.map((b) => b.dataset.date), ['2026-11-20'], 'fokus na wybranym dniu:');
    assert(/piątek, 20 listopada 2026/.test(sel.getAttribute('aria-label')));
  } finally { cleanup(); }
});

test('kalendarz DOM: klawiatura przenosi fokus przez granicę miesiąca i roku, Enter wybiera', () => {
  const { cal, events, cleanup } = mount({ value: '2026-12-31' });
  try {
    cal.focusGrid();
    assertEqual(document.activeElement.dataset.date, '2026-12-31');
    key(document.activeElement, 'ArrowRight');
    assertEqual(document.activeElement.dataset.date, '2027-01-01', 'przejście na nowy rok:');
    assert(/stycze/i.test(cal.querySelector('.cal-title').textContent) && /2027/.test(cal.querySelector('.cal-title').textContent));
    key(document.activeElement, 'PageDown');
    assertEqual(document.activeElement.dataset.date, '2027-02-01');
    key(document.activeElement, 'PageUp', true);
    assertEqual(document.activeElement.dataset.date, '2026-02-01');
    document.activeElement.click(); // Enter/Spacja na przycisku = kliknięcie
    assertEqual(events.selected, ['2026-02-01']);
  } finally { cleanup(); }
});

test('kalendarz DOM: przyciski miesiąc/rok zmieniają widok, Escape i „Anuluj” anulują', () => {
  const { cal, events, cleanup } = mount({ value: '2026-11-17' });
  try {
    const [prevYear, prevMonth, nextMonth, nextYear] = cal.querySelectorAll('.cal-nav');
    nextMonth.click();
    assert(/grudzień/i.test(cal.querySelector('.cal-title').textContent), cal.querySelector('.cal-title').textContent);
    nextMonth.click();
    assert(/stycze/i.test(cal.querySelector('.cal-title').textContent) && /2027/.test(cal.querySelector('.cal-title').textContent));
    prevMonth.click(); prevMonth.click();
    nextYear.click();
    assert(/2027/.test(cal.querySelector('.cal-title').textContent));
    prevYear.click();
    assert(cal.querySelector('[data-date="2026-11-01"]'), 'z powrotem w listopadzie 2026');
    key(cal.querySelector('.cal-day'), 'Escape');
    assertEqual(events.cancelled, 1);
    cal.querySelector('.cal-cancel').click();
    assertEqual(events.cancelled, 2);
    assertEqual(events.selected, [], 'nic nie wybrano:');
  } finally { cleanup(); }
});

test('kalendarz DOM: na granicach zakresu nawigacja jest zablokowana', () => {
  const { cal, cleanup } = mount({ value: '2100-12-15' });
  try {
    const [, , nextMonth, nextYear] = cal.querySelectorAll('.cal-nav');
    assert(nextMonth.disabled && nextYear.disabled);
  } finally { cleanup(); }
  const low = mount({ value: '2000-01-10' });
  try {
    const [prevYear, prevMonth] = low.cal.querySelectorAll('.cal-nav');
    assert(prevMonth.disabled && prevYear.disabled);
  } finally { low.cleanup(); }
});
