// Model przypomnienia — czyste funkcje, bez DOM i bez bazy danych.
// Opis pól i uzasadnienie: docs/adr/0002-model-danych.md

import { uuidv7, UUID_RE } from './ids.js';

/** Wersja modelu danych. 2: przypomnienie może być wystąpieniem serii (seriesId, occurrence). */
export const SCHEMA_VERSION = 2;
/** Najwyższy numer wystąpienia serii — jedna granica dla modelu, arytmetyki serii i kopii (Codex, 2. przegląd, uwaga 5). */
export const MAX_OCCURRENCE = 1_000_000;
export const TITLE_MAX = 500;
/** Ok. 10 stron tekstu — chroni interfejs i kopie przed przypadkowo wklejonym ogromnym tekstem. */
export const NOTES_MAX = 20_000;

/**
 * Normalizuje opis: jednolite końce linii (\n), bez pustych linii i spacji
 * na początku i końcu; WEWNĘTRZNE akapity i podziały linii zostają.
 * Pusty opis → null.
 */
export function normalizeNotes(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').trim();
  return text === '' ? null : text;
}

/** Paleta kategorii: zapisujemy nazwę koloru, nie wartość hex,
 *  żeby wygląd mógł się dopasować do jasnego i ciemnego motywu. */
export const CATEGORY_COLORS = ['sage', 'sky', 'sand', 'rose', 'lilac', 'slate'];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Czy napis jest prawdziwą datą kalendarzową RRRR-MM-DD. */
export function isValidDate(s) {
  const m = typeof s === 'string' && DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Obsługiwany zakres lat terminów. Chroni przed datami typu "0002-11-20",
 *  które pole daty w przeglądarce potrafi zgłosić w trakcie wpisywania roku. */
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;

/** Poprawna data kalendarzowa w obsługiwanym zakresie lat. */
export function isSupportedDate(s) {
  if (!isValidDate(s)) return false;
  const y = Number(s.slice(0, 4));
  return y >= MIN_YEAR && y <= MAX_YEAR;
}

/** Dzisiejsza data lokalna jako RRRR-MM-DD. */
export function todayLocal(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Przesuwa datę RRRR-MM-DD o podaną liczbę dni (kalendarzowo, bez stref czasowych). */
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Normalizuje termin. Termin jest "pływający": dzień (i opcjonalnie godzina)
 * w czasie lokalnym użytkowniczki, bez strefy czasowej — "w czwartek" znaczy
 * czwartek także po zmianie czasu czy w podróży.
 * @param {null|string|{date:string,time?:string|null}} due
 * @returns {null|{date:string,time:string|null}}
 */
export function normalizeDue(due) {
  if (due == null || due === '') return null;
  if (typeof due === 'string') due = { date: due, time: null };
  const time = due.time == null || due.time === '' ? null : due.time;
  return { date: due.date, time };
}

/**
 * Tworzy nowe przypomnienie z danych od użytkowniczki.
 * Rzuca TypeError przy niepoprawnych danych (komunikat po polsku).
 */
export function createReminder(input, { now = new Date(), id } = {}) {
  const iso = now.toISOString();
  const reminder = {
    id: id ?? uuidv7(now.getTime()),
    schemaVersion: SCHEMA_VERSION,
    title: typeof input?.title === 'string' ? input.title.trim() : '',
    notes: normalizeNotes(input?.notes),
    due: normalizeDue(input?.due),
    categoryId: input?.categoryId ?? null,
    status: 'open',
    doneAt: null,
    focusRank: null,
    createdAt: iso,
    updatedAt: iso,
    deletedAt: null,
    seriesId: null,   // zwykłe przypomnienie; wystąpienia serii tworzy etap zadań cyklicznych
    occurrence: null,
  };
  const errors = validateReminder(reminder);
  if (errors.length) throw new TypeError(errors.join(' '));
  return reminder;
}

// ---------------------------------------------------------------------------
// Pisanie treści zamiast nadawania tytułu (pomysly-na-pozniej.md, sekcja K)
// ---------------------------------------------------------------------------

/** Około tylu znaków ma najwyżej tytuł utworzony z pierwszej linii (decyzja z 20.11.2026). */
export const TITLE_SOFT_MAX = 80;
export const ELLIPSIS = '…';

/**
 * Tytuł z pierwszej linii: do ok. 80 znaków, ucięty na granicy słowa, z „…”.
 * Liczy znaki jako punkty kodowe, więc nie przecina emoji ani polskich znaków złożonych z dwóch jednostek.
 * @returns {{title: string, truncated: boolean}}
 */
export function titleFromLine(line, max = TITLE_SOFT_MAX) {
  const text = String(line ?? '').trim();
  const chars = Array.from(text);
  if (chars.length <= max) return { title: text, truncated: false };
  let cut = chars.slice(0, max).join('');
  if (!/\s/u.test(chars[max])) {
    // Cięcie wypadło w środku wyrazu: cofamy się do jego początku, chyba że wyraz jest bardzo długi (np. adres).
    const lastSpace = cut.search(/\s\S*$/u);
    if (lastSpace >= max / 2) cut = cut.slice(0, lastSpace);
  }
  cut = cut.replace(/[\s,;:.\-–—]+$/u, '');
  return { title: `${cut}${ELLIPSIS}`, truncated: true };
}

/**
 * Tekst wpisany w pole dodawania → tytuł i opis.
 * - pierwsza linia to tytuł, kolejne linie to opis;
 * - gdy pierwsza linia jest za długa, tytuł jest ucięty, a do opisu trafia CAŁY tekst
 *   (łącznie z pełną pierwszą linią) — nic nie ginie, zdanie się nie rozdziela;
 * - tekst z osobnego pola „+ opis” jest dopisywany na końcu opisu.
 * @returns {{title: string, notes: string|null, truncated: boolean}}
 */
export function splitEntry(text, extraNotes = null) {
  const normalized = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim() : '';
  const extra = normalizeNotes(extraNotes);
  if (!normalized) return { title: '', notes: extra, truncated: false };
  const [first, ...rest] = normalized.split('\n');
  const { title, truncated } = titleFromLine(first);
  let body = (truncated ? normalized : rest.join('\n')).trim();
  if (extra) body = body ? `${body}\n\n${extra}` : extra;
  return { title, notes: normalizeNotes(body), truncated };
}

/**
 * Czy tytuł powstał przez ucięcie początku opisu (wtedy opis zawiera cały tekst).
 * Rozpoznawane po treści, bez nowego pola w modelu: tytuł kończy się „…”, a opis zaczyna od tytułu bez „…”.
 * Po ręcznej zmianie tytułu w edycji warunek przestaje być spełniony.
 */
export function isTitleTruncated(r) {
  if (typeof r?.title !== 'string' || typeof r?.notes !== 'string' || !r.title.endsWith(ELLIPSIS)) return false;
  const head = r.title.slice(0, -ELLIPSIS.length);
  return head.length > 0 && r.notes.startsWith(head);
}

/**
 * Przypomnienie z modelu 1 → model 2: dopisuje `seriesId: null` i `occurrence: null`.
 * Nic innego się nie zmienia (także `updatedAt` — to zmiana formatu, nie edycja).
 * Tej samej funkcji używa migracja bazy i podnoszenie starej kopii zapasowej.
 */
export function upgradeReminderV1ToV2(r) {
  if (r?.schemaVersion !== 1) throw new TypeError(`Oczekiwano przypomnienia w wersji 1, otrzymano ${JSON.stringify(r?.schemaVersion)}.`);
  return { ...r, schemaVersion: 2, seriesId: null, occurrence: null };
}

/** Zwraca listę błędów (pusta = poprawne). */
export function validateReminder(r) {
  const e = [];
  if (!r || typeof r !== 'object') return ['Brak danych przypomnienia.'];
  if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) e.push('Niepoprawny identyfikator.');
  if (r.enc !== undefined) {
    // Rekord zaszyfrowany (ADR 0004): treść tylko w `enc`, jawne pola treści puste. Długości sprawdza się
    // na jawnej wersji, zanim zostanie zaszyfrowana (store.js).
    if (r.title !== null || r.notes !== null) e.push('Zaszyfrowane przypomnienie nie może mieć jawnej treści.');
    if (!isSealedContent(r.enc, ['title', 'notes'])) e.push('Uszkodzona zaszyfrowana treść.');
    return e.concat(validateStructure(r));
  }
  if (typeof r.title !== 'string' || r.title.length === 0) e.push('Tytuł nie może być pusty.');
  else if (r.title.length > TITLE_MAX) e.push(`Tytuł może mieć najwyżej ${TITLE_MAX} znaków.`);
  if (r.notes !== null && typeof r.notes !== 'string') e.push('Opis musi być tekstem.');
  else if (typeof r.notes === 'string' && r.notes.length > NOTES_MAX) e.push(`Opis może mieć najwyżej ${NOTES_MAX} znaków.`);
  return e.concat(validateStructure(r));
}

/** Czy `enc` ma dokładnie podane pola i każde ma kształt zaszyfrowanego pola {v: 1, iv, ct} (crypto.js). */
export function isSealedContent(enc, fields) {
  if (!enc || typeof enc !== 'object' || Array.isArray(enc)) return false;
  const keys = Object.keys(enc);
  if (keys.length !== fields.length || !fields.every((f) => keys.includes(f))) return false;
  return fields.every((f) => {
    const b = enc[f];
    return b && typeof b === 'object' && b.v === 1 && Object.keys(b).length === 3
      && typeof b.iv === 'string' && typeof b.ct === 'string' && b.iv.length > 0 && b.ct.length > 0;
  });
}

/** Pola poza treścią — wspólne dla rekordu jawnego i zaszyfrowanego. */
function validateStructure(r) {
  const e = [];
  if (r.due !== null) {
    if (!isValidDate(r.due?.date)) e.push('Niepoprawna data terminu.');
    else if (!isSupportedDate(r.due.date)) e.push(`Rok terminu musi mieścić się w zakresie ${MIN_YEAR}–${MAX_YEAR}.`);
    if (r.due?.time !== null && !TIME_RE.test(r.due?.time ?? '')) e.push('Niepoprawna godzina terminu.');
  }
  if (r.categoryId !== null && typeof r.categoryId !== 'string') e.push('Niepoprawna kategoria.');
  if (r.status !== 'open' && r.status !== 'done') e.push('Niepoprawny status.');
  if (r.focusRank !== null && typeof r.focusRank !== 'string') e.push('Niepoprawna pozycja na liście „Na teraz”.');
  if (r.schemaVersion >= 2) {
    // Pola serii występują razem: oba null (zwykłe przypomnienie) albo oba ustawione (wystąpienie).
    if (r.seriesId === null) {
      if (r.occurrence !== null) e.push('Numer wystąpienia bez serii.');
    } else {
      if (typeof r.seriesId !== 'string' || !UUID_RE.test(r.seriesId)) e.push('Niepoprawny identyfikator serii.');
      if (!Number.isSafeInteger(r.occurrence) || r.occurrence < 0 || r.occurrence > MAX_OCCURRENCE) {
        e.push('Niepoprawny numer wystąpienia.');
      }
    }
  }
  return e;
}

// ---------------------------------------------------------------------------
// Przekładanie terminów (Etap 1A)
// ---------------------------------------------------------------------------

/** Sposoby przełożenia terminu. */
export const RESCHEDULE = Object.freeze({
  TODAY: 'today',       // na dziś — zawsze bieżąca data lokalna
  TOMORROW: 'tomorrow', // na jutro — zawsze względem DZISIAJ
  IN_WEEK: 'inWeek',    // „Za tydzień” — dziś + 7 dni, niezależnie od starego terminu
  PLUS_7: 'plus7',      // „+7 dni” — AKTUALNY termin + 7 dni (bez terminu: dziś + 7, jak „Za tydzień”)
  DATE: 'date',         // na wybraną datę
  CLEAR: 'clear',       // usuń termin, przypomnienie zostaje
});

/** Czy dwa terminy są takie same (null == brak terminu). */
export function sameDue(a, b) {
  return (a?.date ?? null) === (b?.date ?? null) && (a?.time ?? null) === (b?.time ?? null);
}

/**
 * Wylicza nowy termin. Czysta funkcja: nie zmienia argumentów.
 * Godzina (jeśli była) zostaje zachowana — przełożenie zmienia dzień, nie porę.
 * @param {null|{date:string,time:string|null}} due aktualny termin
 * @param {string} action jedna z wartości RESCHEDULE
 * @param {{today?: string, date?: string}} [opts] today: dzisiejsza data lokalna; date: dla RESCHEDULE.DATE
 * @returns {null|{date:string,time:string|null}}
 */
export function nextDue(due, action, { today = todayLocal(), date } = {}) {
  const time = due?.time ?? null;
  switch (action) {
    case RESCHEDULE.TODAY:
      return { date: today, time };
    case RESCHEDULE.TOMORROW:
      return { date: addDays(today, 1), time };
    case RESCHEDULE.IN_WEEK:
      return { date: addDays(today, 7), time };
    case RESCHEDULE.PLUS_7:
      return { date: addDays(due?.date ?? today, 7), time };
    case RESCHEDULE.DATE:
      if (!isSupportedDate(date)) {
        throw new TypeError(`Niepoprawna data terminu. Wybierz dzień z lat ${MIN_YEAR}–${MAX_YEAR}.`);
      }
      return { date, time };
    case RESCHEDULE.CLEAR:
      return null;
    default:
      throw new TypeError(`Nieznany sposób przełożenia: ${action}`);
  }
}

/**
 * Zwraca przypomnienie z nowym terminem. Jeśli termin się nie zmienia,
 * zwraca TEN SAM obiekt — magazyn nie zapisze wtedy niczego.
 * Nie dotyka updatedAt (ustawia go magazyn przy zapisie).
 */
export function applyReschedule(reminder, action, opts) {
  const due = nextDue(reminder.due, action, opts);
  return sameDue(due, reminder.due) ? reminder : { ...reminder, due };
}

/**
 * „Cofnij”: przywraca poprzedni termin, ale TYLKO jeśli obecny termin to wciąż
 * ten ustawiony przez cofaną operację. Jeśli w międzyczasie ktoś go zmienił
 * (np. w innej karcie), zwraca ten sam obiekt — nic nie nadpisujemy.
 */
export function applyUndo(reminder, appliedDue, previousDue) {
  if (!sameDue(reminder.due, appliedDue) || sameDue(reminder.due, previousDue)) return reminder;
  return { ...reminder, due: previousDue ?? null };
}

// ---------------------------------------------------------------------------
// Edycja i usuwanie (Etap 1B.2)
// ---------------------------------------------------------------------------

export class EditConflictError extends Error {}

export const EDIT_CONFLICT_MESSAGE = 'Przypomnienie zmieniło się w międzyczasie (np. w innej karcie). '
  + 'Twój tekst został w formularzu — skopiuj go, wróć i otwórz przypomnienie ponownie.';

/**
 * Edycja tytułu i opisu. Zmienia WYŁĄCZNIE te dwa pola; termin, status,
 * identyfikator i daty zostają. Zwraca ten sam obiekt, gdy nic się nie zmienia.
 * @param {object} reminder obecny rekord (z bazy)
 * @param {{title: string, notes: string|null}} changes wartości z formularza
 * @param {{title: string, notes: string|null}} [base] stan, od którego zaczęto edycję;
 *        jeśli rekord zmienił się w międzyczasie (np. w innej karcie) — EditConflictError,
 *        zamiast po cichu nadpisać cudzą zmianę.
 */
export function applyEdit(reminder, changes, base) {
  if (base && (reminder.title !== base.title || reminder.notes !== (base.notes ?? null))) {
    throw new EditConflictError(EDIT_CONFLICT_MESSAGE);
  }
  const title = typeof changes?.title === 'string' ? changes.title.trim() : '';
  const notes = normalizeNotes(changes?.notes);
  if (title === reminder.title && notes === reminder.notes) return reminder;
  return { ...reminder, title, notes };
}

/** Miękkie usunięcie: ustawia tylko deletedAt; wszystkie inne pola zostają (do „Cofnij”). */
export function applyDelete(reminder, { now = new Date() } = {}) {
  if (reminder.deletedAt !== null) return reminder;
  return { ...reminder, deletedAt: now.toISOString() };
}

/**
 * „Cofnij” usunięcia: przywraca TYLKO, jeśli rekord jest nadal usunięty
 * tym samym usunięciem (ta sama chwila deletedAt). W przeciwnym razie zwraca
 * ten sam obiekt — niczego nie nadpisujemy.
 */
export function applyRestore(reminder, deletedAt) {
  if (reminder.deletedAt === null || reminder.deletedAt !== deletedAt) return reminder;
  return { ...reminder, deletedAt: null };
}

/**
 * Czy formularz edycji ma niezapisane zmiany względem stanu początkowego.
 * Porównujemy wartości po normalizacji — samo dopisanie spacji na końcu nie jest zmianą.
 */
export function hasUnsavedChanges(base, draft) {
  const title = typeof draft?.title === 'string' ? draft.title.trim() : '';
  return title !== base.title || normalizeNotes(draft?.notes) !== (base.notes ?? null);
}

// ---------------------------------------------------------------------------
// „Na teraz” (Etap 1B.5): ręcznie wybrana i ręcznie uporządkowana lista
// ---------------------------------------------------------------------------
//
// Przynależność i kolejność trzyma istniejące pole `focusRank` (od Etapu 0):
// null = poza listą; tekst = pozycja. Klucze porównujemy zwykłym `<` (kolejność
// znaków), a nowy klucz leży MIĘDZY sąsiadami („fractional indexing”), więc
// przesunięcie zmienia tylko jeden rekord. Bez migracji bazy i bez zależności.

/** Sugerowana (nie wymuszana) liczba pozycji na liście „Na teraz”. */
export const FOCUS_SUGGESTED_MAX = 5;

const RANK_DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'; // rosnąco wg kodów znaków
const RANK_RE = /^[0-9A-Za-z]*[1-9A-Za-z]$/; // nie kończy się na „0” — warunek istnienia klucza „pomiędzy”

export class RankError extends Error {}

/** Czy klucz pozycji ma postać, dla której umiemy wyznaczać klucze „pomiędzy”. */
export function isValidRank(rank) {
  return typeof rank === 'string' && RANK_RE.test(rank);
}

// Klucz ściśle między a i b (a może być '', b może być null = „nieskończoność”).
function midpoint(a, b) {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? '0') === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = a ? RANK_DIGITS.indexOf(a[0]) : 0;
  const db = b !== null ? RANK_DIGITS.indexOf(b[0]) : RANK_DIGITS.length;
  if (db - da > 1) return RANK_DIGITS[Math.round((da + db) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return RANK_DIGITS[da] + midpoint(a.slice(1), null);
}

/**
 * Klucz pozycji między `before` a `after` (null = początek / koniec listy).
 * Rzuca RankError, gdy klucze sąsiadów mają nieobsługiwaną postać albo
 * złą kolejność — wtedy listę trzeba ponumerować od nowa (rebalanceRanks).
 */
export function rankBetween(before, after) {
  if ((before !== null && !isValidRank(before)) || (after !== null && !isValidRank(after))) {
    throw new RankError('Nieobsługiwany klucz pozycji.');
  }
  if (before !== null && after !== null && before >= after) throw new RankError('Zła kolejność kluczy.');
  return midpoint(before ?? '', after);
}

/** Nowe, równo rozłożone klucze dla n pozycji (porządkowanie całej listy). */
export function rebalanceRanks(n) {
  if (n <= RANK_DIGITS.length - 2) {
    // Jednoznakowe klucze rozłożone równo po alfabecie (bez „0” na końcu).
    return Array.from({ length: n }, (_, i) => RANK_DIGITS[Math.round(((i + 1) * (RANK_DIGITS.length - 1)) / (n + 1))]);
  }
  const keys = [];
  let prev = null;
  for (let i = 0; i < n; i++) { prev = rankBetween(prev, null); keys.push(prev); }
  return keys;
}

const byRank = (a, b) => (a.focusRank < b.focusRank ? -1 : a.focusRank > b.focusRank ? 1
  : a.id < b.id ? -1 : a.id > b.id ? 1 : 0); // remis (np. po imporcie) rozstrzyga id — zawsze ta sama kolejność

/**
 * Lista „Na teraz”: aktywne (nieusunięte, niewykonane) przypomnienia z pozycją,
 * w kolejności ustalonej ręcznie. Termin NIE wpływa na kolejność ani przynależność.
 */
export function focusList(reminders) {
  return reminders
    .filter((r) => r.focusRank !== null && r.deletedAt === null && r.status === 'open')
    .sort(byRank);
}

/** Czy porządek listy da się kontynuować bez przenumerowania (poprawne i ściśle rosnące klucze). */
export function ranksAreHealthy(list) {
  return list.every((r, i) => isValidRank(r.focusRank) && (i === 0 || list[i - 1].focusRank < r.focusRank));
}

// ---------------------------------------------------------------------------
// Wykonane (Etap 1B.3)
// ---------------------------------------------------------------------------
//
// Wykonanie NIE usuwa przypomnienia: zmienia status na „done”, zapisuje chwilę
// ukończenia i zdejmuje z „Na teraz”. Rekord zostaje w bazie (Historia: 1B.4).

/** Aktywne przypomnienia: nieusunięte i niewykonane (lista „Wszystkie”). */
export function activeReminders(reminders) {
  return reminders.filter((r) => r.deletedAt === null && r.status === 'open');
}

/** Ile dni obejmuje widok „7 dni” (dziś i 6 kolejnych — decyzja z 22.11.2026). */
export const WEEK_DAYS = 7;

/**
 * Widok „7 dni”: otwarte sprawy w trzech częściach, w tej kolejności:
 * zaległe (termin przed dziś), najbliższe 7 dni (od dziś do dziś + 6) i bez terminu.
 * Sprawy z terminem dalej niż 7 dni są tylko w „Wszystkie”.
 * @returns {{overdue: object[], upcoming: object[], undated: object[], last: string}} `last` — ostatni dzień zakresu
 */
export function weekView(reminders, today) {
  const active = activeReminders(reminders);
  const last = addDays(today, WEEK_DAYS - 1);
  return {
    overdue: active.filter((r) => r.due && r.due.date < today).sort(compareForList),
    upcoming: active.filter((r) => r.due && r.due.date >= today && r.due.date <= last).sort(compareForList),
    undated: active.filter((r) => !r.due).sort(compareForList),
    last,
  };
}

/** Oznacza jako wykonane. Już wykonane → ten sam obiekt (bez zmian). */
export function applyComplete(reminder, { now = new Date() } = {}) {
  if (reminder.status === 'done') return reminder;
  return { ...reminder, status: 'done', doneAt: now.toISOString(), focusRank: null };
}

/**
 * „Cofnij” wykonania: tylko jeśli przypomnienie jest nadal wykonane TYM SAMYM
 * wykonaniem (ta sama chwila doneAt). `focusRank` ustala magazyn (może być
 * potrzebne przesunięcie przy kolizji pozycji). Inaczej — ten sam obiekt.
 */
export function applyReopen(reminder, doneAt, focusRank = null) {
  if (reminder.status !== 'done' || reminder.doneAt !== doneAt) return reminder;
  return { ...reminder, status: 'open', doneAt: null, focusRank };
}

// ---------------------------------------------------------------------------
// Historia (Etap 1B.4)
// ---------------------------------------------------------------------------

/**
 * Tekst do wyszukiwania: małe litery, bez polskich znaków i akcentów
 * („Żółw” → „zolw”), zbite odstępy. Pozwala szukać szybko na telefonie.
 */
export function normalizeForSearch(text) {
  return String(text ?? '')
    .toLocaleLowerCase('pl')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l') // „ł” nie rozkłada się w NFD
    .replace(/\s+/g, ' ')
    .trim();
}

/** Czy przypomnienie pasuje do zapytania (tytuł lub opis; wszystkie słowa muszą wystąpić). */
export function matchesQuery(reminder, query) {
  const words = normalizeForSearch(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizeForSearch(`${reminder.title}\n${reminder.notes ?? ''}`);
  return words.every((w) => haystack.includes(w));
}

/** Historia: wykonane (nieusunięte) przypomnienia, od ostatnio ukończonych; opcjonalnie przefiltrowane. */
export function historyList(reminders, query = '') {
  return reminders
    .filter((r) => r.deletedAt === null && r.status === 'done' && matchesQuery(r, query))
    .sort((a, b) => (a.doneAt < b.doneAt ? 1 : a.doneAt > b.doneAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * „Cofnij” przywrócenia z Historii: z powrotem „wykonane” z ORYGINALNĄ chwilą
 * ukończenia — ale tylko jeśli od przywrócenia nic się nie zmieniło
 * (to samo updatedAt). Inaczej ten sam obiekt.
 */
export function applyRecomplete(reminder, doneAt, expectedUpdatedAt) {
  if (reminder.status !== 'open' || reminder.updatedAt !== expectedUpdatedAt) return reminder;
  return { ...reminder, status: 'done', doneAt, focusRank: null };
}

/**
 * Domyślna kolejność listy: otwarte przed wykonanymi; z terminem przed
 * bezterminowymi (po dacie, potem godzinie); bezterminowe od najnowszych.
 */
export function compareForList(a, b) {
  if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
  if (a.due && b.due) {
    if (a.due.date !== b.due.date) return a.due.date < b.due.date ? -1 : 1;
    const at = a.due.time ?? '99:99';
    const bt = b.due.time ?? '99:99';
    if (at !== bt) return at < bt ? -1 : 1;
  } else if (a.due || b.due) {
    return a.due ? -1 : 1;
  }
  return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
}
