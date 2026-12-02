// Formatowanie dla interfejsu (bez DOM) — łatwe do testowania.

import { todayLocal, addDays } from './model.js';

const fmtDay = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtDayYear = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Data bez określeń względnych: "wt, 17 lis"; w innym roku "5 sty 2027". */
export function formatDate(date, today = todayLocal()) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y === Number(today.slice(0, 4)) ? fmtDay.format(dt) : fmtDayYear.format(dt);
}

/** Polska odmiana po liczebniku: plural(5, 'przypomnienie', 'przypomnienia', 'przypomnień'). */
export function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10;
  const dd = n % 100;
  return d >= 2 && d <= 4 && !(dd >= 12 && dd <= 14) ? few : many;
}

/** Liczba z odmienionym słowem „przypomnienie”. */
export function countReminders(n) {
  return `${n} ${plural(n, 'przypomnienie', 'przypomnienia', 'przypomnień')}`;
}

const fmtMoment = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });

/** Chwila (ISO-8601 UTC) w czasie lokalnym, np. "17 lis 2026, 15:32". */
export function formatMoment(iso) {
  return fmtMoment.format(new Date(iso));
}

/** Czytelny opis terminu: "dziś", "jutro", "pt, 20 lis"… */
export function describeDue(due, today = todayLocal()) {
  if (!due) return null;
  let label;
  if (due.date === today) label = 'dziś';
  else if (due.date === addDays(today, 1)) label = 'jutro';
  else if (due.date === addDays(today, -1)) label = 'wczoraj';
  else label = formatDate(due.date, today);
  return due.time ? `${label}, ${due.time}` : label;
}
