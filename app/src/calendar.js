// Lekki, dostępny kalendarz do wybierania dnia — bez zależności.
//
// Wzorzec: WAI-ARIA APG „Date Picker” (siatka dni, jeden element w kolejności
// Tab, strzałki przesuwają fokus). Wybór dotykiem/kliknięciem; klawiatura:
//   ← → ↑ ↓      dzień / tydzień
//   Home / End   początek / koniec tygodnia (pn–nd)
//   PageUp/Down  poprzedni / następny miesiąc; z Shift — rok
//   Enter/Spacja wybór;  Escape — anuluj
// Daty to napisy RRRR-MM-DD liczone kalendarzowo (bez stref czasowych).

import { addDays, isSupportedDate, todayLocal, MIN_YEAR, MAX_YEAR } from './model.js';

export const MIN_DATE = `${MIN_YEAR}-01-01`;
export const MAX_DATE = `${MAX_YEAR}-12-31`;

const MONTH_TITLE = new Intl.DateTimeFormat('pl-PL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY_LABEL = new Intl.DateTimeFormat('pl-PL', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const WEEKDAYS = [
  ['pn', 'poniedziałek'], ['wt', 'wtorek'], ['śr', 'środa'], ['cz', 'czwartek'],
  ['pt', 'piątek'], ['so', 'sobota'], ['nd', 'niedziela'],
];

// ---------------------------------------------------------------------------
// Czysta arytmetyka kalendarzowa (testowana w tests/calendar.test.js)
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
export const toDate = (y, m, d) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
export const dateParts = (date) => date.split('-').map(Number);
const utc = (date) => { const [y, m, d] = dateParts(date); return new Date(Date.UTC(y, m - 1, d)); };

/** Liczba dni w miesiącu (m: 1–12). */
export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Przesuwa o n miesięcy; dzień przycinany do długości miesiąca (31 sty + 1 → 28/29 lut). */
export function addMonths(date, n) {
  const [y, m, d] = dateParts(date);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  return toDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export const addYears = (date, n) => addMonths(date, 12 * n);

/** Dzień tygodnia z poniedziałkiem = 0 … niedzielą = 6. */
export function weekdayIndex(date) {
  return (utc(date).getUTCDay() + 6) % 7;
}

/** Tygodnie miesiąca (pn–nd); puste komórki to null. */
export function monthMatrix(y, m) {
  const cells = Array(weekdayIndex(toDate(y, m, 1))).fill(null);
  for (let d = 1; d <= daysInMonth(y, m); d++) cells.push(toDate(y, m, d));
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function clampDate(date, min = MIN_DATE, max = MAX_DATE) {
  return date < min ? min : date > max ? max : date;
}

/** Nowa data fokusu po naciśnięciu klawisza; null = klawisz nie dotyczy kalendarza. */
export function keyTarget(date, key, shiftKey = false) {
  switch (key) {
    case 'ArrowLeft': return addDays(date, -1);
    case 'ArrowRight': return addDays(date, 1);
    case 'ArrowUp': return addDays(date, -7);
    case 'ArrowDown': return addDays(date, 7);
    case 'Home': return addDays(date, -weekdayIndex(date));
    case 'End': return addDays(date, 6 - weekdayIndex(date));
    case 'PageUp': return shiftKey ? addYears(date, -1) : addMonths(date, -1);
    case 'PageDown': return shiftKey ? addYears(date, 1) : addMonths(date, 1);
    default: return null;
  }
}

export function dayLabel(date) {
  return DAY_LABEL.format(utc(date));
}

export function monthTitle(date) {
  return MONTH_TITLE.format(utc(date));
}

// ---------------------------------------------------------------------------
// Komponent
// ---------------------------------------------------------------------------

let uid = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function navButton(text, label, onClick) {
  const b = el('button', 'cal-nav', text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.addEventListener('click', onClick);
  return b;
}

/**
 * Tworzy kalendarz. Zwraca element; element.focusGrid() ustawia fokus na dniu.
 * @param {{value?: string|null, today?: string, label?: string,
 *          onSelect: (date: string) => void, onCancel?: () => void}} options
 */
export function createCalendar({ value = null, today = todayLocal(), label = 'Wybierz dzień', onSelect, onCancel }) {
  const id = `cal-${++uid}`;
  const selected = value && isSupportedDate(value) ? value : null;
  let focusDate = clampDate(selected ?? today);

  const root = el('div', 'cal');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);

  const title = el('div', 'cal-title');
  title.id = `${id}-title`;
  title.setAttribute('aria-live', 'polite');

  const moveView = (fn) => () => { focusDate = clampDate(fn(focusDate)); render(false); };
  const prevYear = navButton('«', 'Poprzedni rok', moveView((d) => addYears(d, -1)));
  const prevMonth = navButton('‹', 'Poprzedni miesiąc', moveView((d) => addMonths(d, -1)));
  const nextMonth = navButton('›', 'Następny miesiąc', moveView((d) => addMonths(d, 1)));
  const nextYear = navButton('»', 'Następny rok', moveView((d) => addYears(d, 1)));

  const header = el('div', 'cal-header');
  header.append(prevYear, prevMonth, title, nextMonth, nextYear);

  const grid = el('table', 'cal-grid');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-labelledby', title.id);
  const thead = el('thead');
  const headRow = el('tr');
  for (const [short, long] of WEEKDAYS) {
    const th = el('th', null, short);
    th.scope = 'col';
    th.abbr = long;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = el('tbody');
  grid.append(thead, tbody);

  const footer = el('div', 'cal-footer');
  const cancel = el('button', 'cal-cancel', 'Anuluj');
  cancel.type = 'button';
  cancel.addEventListener('click', () => onCancel?.());
  footer.append(cancel);

  root.append(header, grid, footer);

  function render(moveFocus) {
    const [y, m] = dateParts(focusDate);
    title.textContent = monthTitle(focusDate);
    prevMonth.disabled = toDate(y, m, 1) <= MIN_DATE;
    prevYear.disabled = prevMonth.disabled;
    nextMonth.disabled = toDate(y, m, daysInMonth(y, m)) >= MAX_DATE;
    nextYear.disabled = nextMonth.disabled;

    const rows = monthMatrix(y, m).map((week) => {
      const tr = el('tr');
      for (const date of week) {
        const td = el('td');
        if (!date) {
          td.setAttribute('role', 'presentation');
        } else {
          td.setAttribute('role', 'gridcell');
          const b = el('button', 'cal-day', String(dateParts(date)[2]));
          b.type = 'button';
          b.dataset.date = date;
          b.tabIndex = date === focusDate ? 0 : -1;
          b.setAttribute('aria-label', dayLabel(date));
          if (date === today) { b.classList.add('is-today'); b.setAttribute('aria-current', 'date'); }
          if (date === selected) { b.classList.add('is-selected'); td.setAttribute('aria-selected', 'true'); }
          if (!isSupportedDate(date)) b.disabled = true;
          td.append(b);
        }
        tr.append(td);
      }
      return tr;
    });
    tbody.replaceChildren(...rows);
    if (moveFocus) root.focusGrid();
  }

  root.focusGrid = () => {
    tbody.querySelector(`[data-date="${focusDate}"]`)?.focus({ preventScroll: false });
  };

  tbody.addEventListener('click', (event) => {
    const b = event.target.closest('.cal-day');
    if (b && !b.disabled) onSelect(b.dataset.date);
  });

  tbody.addEventListener('keydown', (event) => {
    const b = event.target.closest('.cal-day');
    if (!b) return;
    const next = keyTarget(b.dataset.date, event.key, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    focusDate = clampDate(next);
    render(true);
  });

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel?.();
    }
  });

  render(false);
  return root;
}
