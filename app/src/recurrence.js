// Zadania cykliczne (etap 4) — arytmetyka terminów serii. Czyste funkcje,
// bez bazy i bez interfejsu. Projekt: docs/projekt-zadania-cykliczne.md.
//
// Zasady (docs/pomysly-na-pozniej.md, sekcja H):
// - powtarzanie według KALENDARZA: tygodnie albo miesiące kalendarzowe
//   („co 3 miesiące” ≠ „co 90 dni”);
// - N-ty termin liczony od DATY POCZĄTKOWEJ (kotwicy), nigdy łańcuchowo od
//   poprzedniego terminu — dzięki temu po krótkim miesiącu wracamy do dnia
//   harmonogramu (31 sty → 28 lut → 31 mar, a nie 28 mar);
// - brak dnia w miesiącu → ostatni dzień tego miesiąca (29 lut → 28 lut).
// Daty to napisy RRRR-MM-DD liczone kalendarzowo, bez stref czasowych (DST nie ma wpływu).
//
// Dwa tryby serii (decyzja 20.11.2026):
// - 'fixed'     stały termin w kalendarzu, np. 15. każdego miesiąca; po wykonaniu
//               następny to najbliższy termin harmonogramu po terminie lub wykonaniu;
// - 'afterDone' co X dni/tygodni/miesięcy/lat OD WYKONANIA; po wykonaniu harmonogram
//               zaczyna się od nowa od daty wykonania.

import { addDays, isSupportedDate, MAX_YEAR, MAX_OCCURRENCE } from './model.js';
import { plural } from './format.js';

export const REPEAT_UNITS = Object.freeze(['day', 'week', 'month']);
export const REPEAT_MODES = Object.freeze(['fixed', 'afterDone']);

/** Zatwierdzone gotowe cykle (sekcja H, zasada 1). */
export const REPEAT_PRESETS = Object.freeze({
  weekly: Object.freeze({ unit: 'week', interval: 1 }),
  monthly: Object.freeze({ unit: 'month', interval: 1 }),
  quarterly: Object.freeze({ unit: 'month', interval: 3 }),
  sixMonths: Object.freeze({ unit: 'month', interval: 6 }),
  yearly: Object.freeze({ unit: 'month', interval: 12 }),
});

/** Rozsądne górne granice odstępu (2 lata dla dni i tygodni, 10 lat dla miesięcy). */
export const MAX_INTERVAL = Object.freeze({ day: 730, week: 104, month: 120 });

const pad = (n) => String(n).padStart(2, '0');
const parts = (date) => date.split('-').map(Number);
const stepDays = (rule) => (rule.unit === 'week' ? 7 : 1) * rule.interval;
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
/** Dzień tygodnia ISO: 1 = poniedziałek … 7 = niedziela. */
export const isoWeekday = (date) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const hasWeekdays = (rule) => rule.unit === 'week' && Array.isArray(rule.weekdays);

/** Liczba dni w miesiącu (m: 1–12). */
export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Sprawdza regułę serii. Zwraca listę błędów (pusta = poprawna).
 * `weekdays` (opcjonalne, tylko tydzień i tryb stały): wybrane dni tygodnia ISO,
 * rosnąco, bez powtórzeń, np. [1, 3, 5] = pon., śr., pt.
 * @param {{mode?: string, unit: string, interval: number, anchorDate: string, weekdays?: number[]}} rule
 */
export function validateRule(rule) {
  const e = [];
  if (!rule || typeof rule !== 'object') return ['Brak reguły powtarzania.'];
  if (rule.mode !== undefined && !REPEAT_MODES.includes(rule.mode)) e.push('Nieznany tryb powtarzania.');
  if (!REPEAT_UNITS.includes(rule.unit)) e.push('Nieznana jednostka powtarzania.');
  else if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > MAX_INTERVAL[rule.unit]) {
    e.push(`Odstęp musi być liczbą całkowitą od 1 do ${MAX_INTERVAL[rule.unit]}.`);
  }
  if (!isSupportedDate(rule.anchorDate)) e.push('Niepoprawna data początkowa serii.');
  if (rule.weekdays != null) { // null albo brak = bez wybranych dni
    const w = rule.weekdays;
    const ok = Array.isArray(w) && w.length >= 1 && w.length <= 7
      && w.every((d, i) => Number.isInteger(d) && d >= 1 && d <= 7 && (i === 0 || d > w[i - 1]));
    if (!ok) e.push('Dni tygodnia: od 1 do 7 wybranych dni, rosnąco, bez powtórzeń.');
    if (rule.unit !== 'week') e.push('Dni tygodnia można wybrać tylko przy powtarzaniu co tydzień.');
    if (rule.mode === 'afterDone') e.push('Dni tygodnia wymagają stałego terminu, nie „od wykonania”.');
  }
  return e;
}

/**
 * Termin n-tego wystąpienia (n = 0 to data początkowa). Liczony od kotwicy.
 * Zwraca null, gdy termin wychodzi poza obsługiwany zakres lat (seria się „kończy”).
 */
export function occurrenceDate(rule, n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('Numer wystąpienia musi być liczbą całkowitą ≥ 0.');
  let date;
  if (hasWeekdays(rule)) {
    // Tygodnie liczone od poniedziałku tygodnia kotwicy; aktywny co `interval`-ty tydzień.
    // Wystąpienie 0 = pierwszy wybrany dzień w dniu kotwicy lub później.
    const k = rule.weekdays.length;
    const wd = isoWeekday(rule.anchorDate);
    const skipped = rule.weekdays.filter((d) => d < wd).length;
    const g = n + skipped;
    const monday = addDays(rule.anchorDate, 1 - wd);
    date = addDays(monday, 7 * rule.interval * Math.floor(g / k) + rule.weekdays[g % k] - 1);
  } else if (rule.unit === 'day' || rule.unit === 'week') {
    date = addDays(rule.anchorDate, stepDays(rule) * n);
  } else {
    const [y, m, d] = parts(rule.anchorDate);
    const total = (m - 1) + rule.interval * n; // liczba miesięcy od stycznia roku kotwicy
    const year = y + Math.floor(total / 12);
    const month = (total % 12) + 1;
    if (year > MAX_YEAR) return null;
    date = `${year}-${pad(month)}-${pad(Math.min(d, daysInMonth(year, month)))}`;
  }
  return isSupportedDate(date) ? date : null;
}

/**
 * Pierwsze wystąpienie z terminem ŚCIŚLE późniejszym niż `afterDate`.
 * Przydatne dla zasady „bez mnożenia zaległości”: po spóźnionym wykonaniu
 * następny termin to najbliższy termin harmonogramu po dacie wykonania.
 * @returns {{n: number, date: string} | null} null, gdy poza zakresem lat
 */
export function firstOccurrenceAfter(rule, afterDate) {
  if (afterDate < rule.anchorDate) {
    const date = occurrenceDate(rule, 0);
    return date === null ? null : { n: 0, date };
  }
  // Szacunek od dołu, potem krok do przodu (najwyżej kilka kroków).
  let n;
  if (hasWeekdays(rule)) {
    const weeks = Math.floor(daysBetween(rule.anchorDate, afterDate) / (7 * rule.interval));
    n = Math.max(0, (weeks - 1) * rule.weekdays.length);
  } else if (rule.unit === 'day' || rule.unit === 'week') {
    n = Math.max(0, Math.floor(daysBetween(rule.anchorDate, afterDate) / stepDays(rule)) - 1);
  } else {
    const [ay, am] = parts(rule.anchorDate);
    const [y, m] = parts(afterDate);
    const months = (y - ay) * 12 + (m - am);
    n = Math.max(0, Math.floor(months / rule.interval) - 1);
  }
  for (;;) {
    const date = occurrenceDate(rule, n);
    if (date === null) return null;
    if (date > afterDate) return { n, date };
    n++;
  }
}

/**
 * Następne wystąpienie po wykonaniu bieżącego.
 *
 * Dwie różne liczby (przegląd Codex, 22.11.2026):
 * - `occurrence` — TOŻSAMOŚĆ wystąpienia w serii: zawsze bieżące + 1 (0, 1, 2…),
 *   niezależnie od trybu i od pominiętych terminów. Z niej powstaje identyfikator rekordu.
 * - numer terminu w harmonogramie — szczegół obliczeń, nie jest zwracany ani zapisywany
 *   (w trybie 'afterDone' liczy się od nowej kotwicy, więc nie nadaje się na tożsamość).
 *
 * Tryby (pole `mode` jest OBOWIĄZKOWE — bez cichej wartości domyślnej):
 * - 'fixed': najbliższy termin harmonogramu ściśle po późniejszej z dat (termin, wykonanie);
 *   seria trzyma stały dzień, zaległości się nie mnożą (15 mar wykonane 2 maja → 15 maja);
 * - 'afterDone': jeden odstęp od daty wykonania (co miesiąc, wykonane 2 maja → 2 czerwca);
 *   zwracana reguła ma nową datę początkową = data wykonania.
 *
 * Nieprawidłowe dane (reguła, daty, numer) dają błąd — nigdy „naprawiony” termin.
 * @param {object} rule reguła serii (z polem mode)
 * @param {{due: string|null, doneDate: string, current: number}} at termin bieżącego
 *   wystąpienia albo null, data wykonania (RRRR-MM-DD, czas lokalny), numer bieżącego wystąpienia
 * @returns {{rule: object, occurrence: number, date: string} | null} null, gdy poza zakresem lat
 */
export function nextAfterCompletion(rule, { due, doneDate, current }) {
  const ruleErrors = validateRule(rule);
  if (ruleErrors.length) throw new TypeError(`Nieprawidłowa reguła powtarzania: ${ruleErrors.join(' ')}`);
  if (!REPEAT_MODES.includes(rule.mode)) throw new TypeError('Reguła powtarzania musi mieć tryb (mode).');
  if (!isSupportedDate(doneDate)) throw new RangeError(`Niepoprawna data wykonania: ${doneDate}`);
  if (due !== null && !isSupportedDate(due)) throw new RangeError(`Niepoprawny termin wystąpienia: ${due}`);
  if (!Number.isSafeInteger(current) || current < 0 || current >= MAX_OCCURRENCE) {
    throw new RangeError(`Niepoprawny numer wystąpienia: ${current} (dozwolone 0–${MAX_OCCURRENCE - 1}).`);
  }

  const occurrence = current + 1;
  if (rule.mode === 'afterDone') {
    const next = { ...rule, anchorDate: doneDate };
    const date = occurrenceDate(next, 1);
    return date === null ? null : { rule: next, occurrence, date };
  }
  const from = due && due > doneDate ? due : doneDate;
  const hit = firstOccurrenceAfter(rule, from);
  return hit === null ? null : { rule, occurrence, date: hit.date };
}

const WEEKDAY_SHORT = ['pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.', 'niedz.'];

/**
 * Opis cyklu po polsku: „codziennie”, „co 10 dni”, „co tydzień”, „w pon., śr., pt.”,
 * „w dni robocze”, „co 2 tygodnie: wt., czw.”, „co 3 miesiące”, „co rok”, „co 2 lata”.
 */
export function describeRule(rule) {
  const base = describeEvery(rule);
  // Stały termin: dopowiadamy, KTÓREGO dnia (prośba użytkowniczki 22.11.2026 — „co miesiąc”, ale którego dnia?).
  // „Od wykonania” — dzień zależy od wykonania, więc bez dopowiedzenia (wywołujący dodaje „od wykonania”).
  const { mode, unit, interval, weekdays, anchorDate } = rule;
  if (mode !== 'fixed' || !isSupportedDate(anchorDate)) return base;
  const [, m, d] = anchorDate.split('-').map(Number);
  if (unit === 'week' && !Array.isArray(weekdays)) return `${base}, w ${WEEKDAY_ACC[isoWeekday(anchorDate) - 1]}`;
  if (unit === 'month' && interval % 12 === 0) return `${base}, ${d} ${MONTH_GEN[m - 1]}${d === 29 && m === 2 ? ' (w zwykłym roku 28 lutego)' : ''}`;
  if (unit === 'month') return `${base}, ${d}. dnia miesiąca${d > 28 ? ' (w krótszych miesiącach — ostatniego)' : ''}`;
  return base;
}

const WEEKDAY_ACC = ['poniedziałek', 'wtorek', 'środę', 'czwartek', 'piątek', 'sobotę', 'niedzielę'];
const MONTH_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września',
  'października', 'listopada', 'grudnia'];

function describeEvery({ unit, interval, weekdays }) {
  if (unit === 'day') {
    return interval === 1 ? 'codziennie' : `co ${interval} dni`;
  }
  if (unit === 'week') {
    const every = interval === 1 ? 'co tydzień' : `co ${interval} ${plural(interval, 'tydzień', 'tygodnie', 'tygodni')}`;
    if (!Array.isArray(weekdays)) return every;
    const key = weekdays.join(',');
    const days = key === '1,2,3,4,5' ? 'dni robocze' : key === '6,7' ? 'weekendy' : weekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(', ');
    if (interval === 1) return weekdays.length === 7 ? 'codziennie' : `w ${days}`;
    return `${every}: ${days}`;
  }
  if (interval === 1) return 'co miesiąc';
  if (interval % 12 === 0) {
    const years = interval / 12;
    return years === 1 ? 'co rok' : `co ${years} ${plural(years, 'rok', 'lata', 'lat')}`;
  }
  return `co ${interval} ${plural(interval, 'miesiąc', 'miesiące', 'miesięcy')}`;
}
