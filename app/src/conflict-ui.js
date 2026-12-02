// Porównanie wersji rekordu w konflikcie i wybór jednej (etap 6B.4b, docs/projekt-synchronizacja.md, D2:
// „nadrzędność decyzji człowieka”). Używane w szczegółach sprawy i w panelu „Synchronizacja” (kategorie, serie).
// Bez sieci: wersje pochodzą z lokalnej bazy kopert przez sterownik synchronizacji.
//
// Przegląd Codex adf8022..3490bc0: porównanie obejmuje WSZYSTKIE pola znaczeniowe (także te, które zmieniają
// przyszłe terminy serii, kolor kategorii i dokładną pozycję „Na teraz”); pole spoza listy, które się różni, też jest
// pokazane. Za „techniczne” uchodzą tylko znaczniki czasu, wersja schematu i kolejność na liście „Wszystkie”.
// Treść jest wstawiana wyłącznie przez textContent (bez HTML).

import { describeDue } from './format.js';
import { describeRule } from './recurrence.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const when = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
};
const short = (text, max = 50) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));
const WEEKDAYS = ['pn', 'wt', 'śr', 'cz', 'pt', 'sb', 'nd'];

/**
 * Surowa wartość pola do porównań: BRAK pola to co innego niż pole z wartością `null` (Codex, przegląd
 * dacf103..9d9a03d). Ta sama reprezentacja w wykrywaniu różnic, sprawdzaniu widoczności i wyświetlaniu.
 */
const has = (r, k) => r !== null && typeof r === 'object' && Object.hasOwn(r, k);
/**
 * Kanoniczny JSON: klucze obiektów (także zagnieżdżonych) posortowane, kolejność tablic zachowana — ta sama treść
 * w innej kolejności kluczy nie jest różnicą (pełny przegląd Codex 9d9a03d..fa42162, uwaga 4).
 */
export function canon(value) {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canon(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const rawOf = (r, k) => (has(r, k) ? canon(['wartość', r[k]]) : '["brak pola"]');
// Na później (Codex, przegląd fa42162..a04f17f, drobna, przyszłościowa): kody znaków są dopisywane tylko, gdy całe pole
// jest napisem. Przy dodaniu pola z tekstem zagnieżdżonym w obiekcie — oznaczać kody rekurencyjnie albo dać mu formatter.
/** Tekst wyglądający tak samo jak inny (np. „é” jednym znakiem kontra „e” + znak łączący) — kody znaków dopisane. */
const codePoints = (t) => [...t].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
const showRaw = (r, k) => {
  if (!has(r, k)) return 'brak pola';
  const v = r[k];
  return typeof v === 'string' && /[^ -~]/.test(v) ? `${JSON.stringify(v)} — znaki: ${codePoints(v)}` : canon(v);
};
/** Kopia rekordu z wartością klucza z innego rekordu — także jej BRAKIEM (klucz usunięty, nie `undefined`). */
function withKeyFrom(a, b, k) {
  const copy = { ...a };
  if (has(b, k)) copy[k] = b[k]; else delete copy[k];
  return copy;
}

/**
 * Pola naprawdę bez znaczenia: identyfikator (ten sam we wszystkich wersjach) i czas zapisu. `createdAt` (kolejność na
 * liście), `schemaVersion` (zgodność danych) i `rank` (kolejność w „Wszystkie”) są pokazywane jak każde inne pole
 * (pełny przegląd Codex, uwaga 2).
 */
export const TECHNICAL_KEYS = new Set(['id', 'updatedAt']);
/** Pola wspólne wszystkim typom — na końcu porównania, gdy się różnią. */
const COMMON_FIELDS = [
  ['Utworzona', (r) => r.createdAt ?? '—', ['createdAt']],
  ['Wersja danych', (r) => String(r.schemaVersion ?? '—'), ['schemaVersion']],
];

/**
 * Pola pokazywane w porównaniu: [etykieta, (rekord) => tekst, klucze rekordu, które pole obejmuje].
 * @param {string} type 'reminder' | 'category' | 'series'
 * @param {{categoryName?: (id: string) => string|null}} ctx
 */
export function compareFields(type, { categoryName = () => null } = {}) {
  if (type === 'reminder') {
    return [
      ['Tytuł', (r) => r.title, ['title']],
      ['Opis', (r) => r.notes || '—', ['notes']],
      ['Termin', (r) => (r.due ? `${describeDue(r.due) || '—'} (${r.due.date}${r.due.time ? ` ${r.due.time}` : ''})` : 'bez terminu'), ['due']],
      ['Stan', (r) => (r.status === 'done' ? `wykonana${r.doneAt ? ` (${when(r.doneAt)})` : ''}` : 'do zrobienia'), ['status', 'doneAt']],
      ['Usunięta', (r) => (r.deletedAt ? `tak (${when(r.deletedAt)})` : 'nie'), ['deletedAt']],
      ['Kategoria', (r) => (r.categoryId ? categoryName(r.categoryId) ?? 'inna kategoria' : '—'), ['categoryId']],
      ['Na teraz', (r) => (r.focusRank ? `tak (miejsce w kolejności: ${r.focusRank})` : 'nie'), ['focusRank']],
      ['Seria', (r) => (r.seriesId ? `wystąpienie ${r.occurrence ?? '?'} serii` : '—'), ['seriesId', 'occurrence']],
      ['Kolejność na liście', (r) => r.rank ?? '—', ['rank']],
      ...COMMON_FIELDS,
    ];
  }
  if (type === 'category') {
    return [
      ['Nazwa', (c) => c.name, ['name']],
      ['Kolor', (c) => c.color ?? '—', ['color']],
      ['Usunięta', (c) => (c.deletedAt ? 'tak' : 'nie'), ['deletedAt']],
      ...COMMON_FIELDS,
    ];
  }
  return [
    ['Powtarzanie', (s) => (s.rule ? describeRule(s.rule) : '—'), []],
    ['Tryb', (s) => (s.rule?.mode === 'afterDone' ? 'od wykonania' : 'stały termin'), []],
    ['Co ile', (s) => (s.rule ? `${s.rule.interval} × ${s.rule.unit}` : '—'), []],
    ['Dni tygodnia', (s) => (Array.isArray(s.rule?.weekdays) ? s.rule.weekdays.map((d) => WEEKDAYS[d - 1]).join(', ') : '—'), []],
    ['Data początkowa', (s) => s.rule?.anchorDate ?? '—', []],
    ['Reguła (pełna)', (s) => canon(s.rule ?? null), ['rule']], // pewność: każda różnica reguły widoczna (kanonicznie)
    ['Godzina', (s) => s.time ?? '—', ['time']],
    ['Stan', (s) => (s.status === 'active' ? 'trwa' : 'zakończone'), ['status']],
    ['Usunięta', (s) => (s.deletedAt ? 'tak' : 'nie'), ['deletedAt']],
    ...COMMON_FIELDS,
  ];
}

/** Krótki opis rekordu do listy konfliktów i nazw przycisków (tytuł sprawy, nazwa kategorii, reguła serii). */
export function conflictLabel(type, record) {
  if (!record) return 'usunięty rekord';
  if (type === 'reminder') return record.title;
  if (type === 'category') return `Kategoria: ${record.name}`;
  return `Powtarzanie: ${record.rule ? describeRule(record.rule) : '—'}`;
}

/** Projekcja znaczeniowa rekordu (bez pól technicznych) — do rozpoznania „różnicy tylko technicznej”. */
function semantic(record) {
  if (record === null) return null;
  return Object.fromEntries(Object.entries(record).filter(([k]) => !TECHNICAL_KEYS.has(k)).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * Karta porównania: wersje obok siebie (na wąskim ekranie jedna pod drugą), różniące się pola wyróżnione
 * (także dla czytnika ekranu). Nagłówek `h3.conflict-heading` (tabindex -1) — tam trafia fokus po otwarciu.
 * @param {{type: string, versions: {rev: string, record: object|null, damaged?: boolean}[], shown?: object|null,
 *   onChoose: (rev: string) => Promise<void>, categoryName?: Function}} opts
 *   shown — wersja pokazywana teraz w aplikacji (do oznaczenia „teraz widoczna”)
 */
export function renderCompare({ type, versions, shown, onChoose, categoryName }) {
  const wrap = el('div', 'conflict-compare');
  const heading = el('h3', 'conflict-heading', `Porównanie wersji (${versions.length})`);
  heading.tabIndex = -1;
  wrap.append(heading);
  const fields = compareFields(type, { categoryName });
  const readable = versions.filter((v) => !v.damaged);
  const value = (v, fn) => (v.record === null ? null : fn(v.record));
  // Wersja usunięta ma osobny znacznik — tekst „null” w istniejącej wersji nie zrówna się z brakiem rekordu (uwaga 1).
  const shownAs = (v, fn) => (v.record === null ? '["usunięty"]' : canon(['wartość', fn(v.record)]));
  const differs = (fn) => new Set(readable.map((v) => shownAs(v, fn))).size > 1;
  // Pola rekordu spoza listy (i nie techniczne), które się różnią — pokazane jako „inne pole”, żeby nic nie umknęło.
  const covered = new Set(fields.flatMap(([, , keys]) => keys));
  const extraKeys = [...new Set(readable.flatMap((v) => Object.keys(v.record ?? {})))]
    .filter((k) => !covered.has(k) && !TECHNICAL_KEYS.has(k))
    .filter((k) => new Set(readable.map((v) => rawOf(v.record, k))).size > 1);
  // Obsłużone pola, których SUROWE wartości się różnią, a czytelny opis wychodzi taki sam (np. dwie serie z tym samym
  // numerem wystąpienia, dwie kategorie o tej samej nazwie, czasy w tej samej minucie) — dokładna wartość osobno,
  // żeby każda prawdziwa różnica była widoczna (Codex, przegląd 3490bc0..0aeabf7).
  // Widoczność sprawdzana dla KAŻDEGO klucza osobno (Codex, przegląd 0aeabf7..e3edaab): w polu złożonym (np. „Seria” =
  // seriesId + occurrence) różnica jednego klucza nie może „zasłonić” drugiego. Klucz jest widoczny, jeśli podstawienie
  // samej jego wartości z innej wersji zmienia opis któregoś pola, które go obejmuje.
  const rawDiffers = (k) => new Set(readable.map((v) => rawOf(v.record, k))).size > 1;
  const records = readable.map((v) => v.record).filter((r) => r !== null);
  // KAŻDA para wersji o różnych wartościach klucza musi dać różny opis w którymś obejmującym go polu (Codex, przegląd
  // e3edaab..dacf103: przy trzech wersjach jedna widoczna para nie może zasłonić drugiej, np. Dom/C1, Dom/C2, Praca/C3).
  const keyVisible = (k) => records.every((a) => records.every((b) => {
    if (rawOf(a, k) === rawOf(b, k)) return true;
    // Różny opis, ale taki sam po normalizacji Unicode (NFC) wygląda identycznie — to nie jest widoczna różnica (uwaga 5).
    return fields.some(([, fn, keys]) => {
      if (!keys.includes(k)) return false;
      const x = String(fn(a));
      const y = String(fn(withKeyFrom(a, b, k)));
      return x !== y && x.normalize('NFC') !== y.normalize('NFC');
    });
  }));
  const hiddenKeys = [...covered].filter((k) => rawDiffers(k) && !keyVisible(k));
  const allFields = [
    ...fields,
    ...hiddenKeys.map((k) => [`Dokładnie: ${k}`, (r) => showRaw(r, k), [k]]),
    ...extraKeys.map((k) => [`Inne pole: ${k}`, (r) => showRaw(r, k), [k]]),
  ];
  const semanticSame = new Set(readable.map((v) => canon(semantic(v.record)))).size === 1;
  // O wersji uszkodzonej nic nie wiadomo — wtedy nie twierdzimy, że wersje są takie same (uwaga 3).
  const damagedAny = versions.some((v) => v.damaged);
  const technical = !damagedAny && readable.length > 1 && semanticSame
    && new Set(readable.map((v) => canon(v.record))).size > 1;
  const shownKey = shown === undefined ? null : canon(shown);

  const list = el('ol', 'conflict-versions');
  versions.forEach((v, i) => {
    const card = el('li', 'conflict-version');
    const head = el('p', 'conflict-version-head', `Wersja ${i + 1}`);
    if (!v.damaged && shownKey !== null && canon(v.record) === shownKey) {
      head.append(' ', el('span', 'conflict-shown', '· teraz widoczna'));
    }
    card.append(head);
    if (v.damaged) {
      card.classList.add('is-damaged');
      card.append(el('p', 'sec-hint', 'Uszkodzona wersja — nie da się jej odczytać (uszkodzona albo podmieniona na '
        + 'serwerze). Zniknie po wybraniu innej wersji.'));
      list.append(card);
      return;
    }
    if (v.record === null) {
      card.append(el('p', null, 'W tej wersji rekord został usunięty całkiem.'));
    } else {
      const changed = when(v.record.updatedAt);
      if (changed) card.append(el('p', 'sec-hint', `Zmieniona: ${changed}`));
      const dl = el('dl', 'conflict-fields');
      for (const [label, fn] of allFields) {
        const isDiff = differs(fn);
        if (!isDiff && label !== fields[0][0]) continue; // bez różnic — tylko pierwsze pole (tytuł/nazwa) dla orientacji
        const dd = el('dd', isDiff ? 'is-diff' : null, value(v, fn) ?? '—');
        if (isDiff) dd.append(el('span', 'sr-only', ' (to pole się różni)'));
        dl.append(el('dt', null, label), dd);
      }
      card.append(dl);
    }
    const choose = el('button', 'btn-secondary', 'Zostaw tę wersję');
    choose.type = 'button';
    choose.setAttribute('aria-label', `Zostaw wersję ${i + 1}: ${short(conflictLabel(type, v.record))}`);
    choose.addEventListener('click', async () => {
      for (const b of wrap.querySelectorAll('button')) b.disabled = true;
      try {
        await onChoose(v.rev);
      } finally {
        for (const b of wrap.querySelectorAll('button')) b.disabled = false;
      }
    });
    card.append(choose);
    list.append(card);
  });
  wrap.append(list);
  if (technical) {
    wrap.append(el('p', 'sec-hint', 'Treść i ustawienia są takie same — wersje różnią się tylko czasem zapisu. '
      + 'Wybór dowolnej niczego nie zmieni.'));
  }
  return wrap;
}

/** Komunikat po nieudanym wyborze wersji. */
export function resolveErrorText(err) {
  if (err?.name === 'ConflictChangedError') return 'Wersje zmieniły się od pokazania porównania (np. sprawa była edytowana). Porównanie jest odświeżone — wybierz jeszcze raz.';
  if (err?.name === 'SyncDataError') return `Tej wersji nie da się zostawić — złamałaby reguły danych: ${err.problems?.join(' ') ?? err.message}`;
  return err?.message ?? String(err);
}
