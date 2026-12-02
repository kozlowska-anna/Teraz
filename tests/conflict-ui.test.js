// Porównanie wersji w konflikcie (etap 6B.4b): wyróżnione różnice, „teraz widoczna”, wersja uszkodzona i usunięta,
// wybór jednej wersji.
import { test, assert, assertEqual } from './harness.js';
import { renderCompare, compareFields, conflictLabel, resolveErrorText } from '../app/src/conflict-ui.js';

const base = {
  id: 'r1', title: 'Lekarz', notes: 'wyniki', due: { date: '2026-12-01' }, status: 'open', doneAt: null,
  deletedAt: null, categoryId: null, focusRank: null, updatedAt: '2026-11-28T10:00:00.000Z',
};

test('porównanie wersji: różniące się pola wyróżnione, wspólne ukryte (poza tytułem), „teraz widoczna”', async () => {
  const chosen = [];
  const a = { ...base, title: 'Lekarz — komputer' };
  const b = { ...base, title: 'Lekarz — telefon', updatedAt: '2026-11-28T11:00:00.000Z' };
  const node = renderCompare({
    type: 'reminder', versions: [{ rev: '2-a', record: a }, { rev: '2-b', record: b }], shown: b,
    onChoose: async (rev) => { chosen.push(rev); },
  });
  const cards = node.querySelectorAll('.conflict-version');
  assertEqual(cards.length, 2);
  assert(cards[1].textContent.includes('teraz widoczna') && !cards[0].textContent.includes('teraz widoczna'));
  const diffs = [...node.querySelectorAll('dd.is-diff')].map((d) => d.firstChild.textContent); // bez dopisku dla czytnika
  assertEqual(diffs, ['Lekarz — komputer', 'Lekarz — telefon'], 'tylko tytuł się różni');
  assert(!node.textContent.includes('wyniki'), 'wspólny opis nie jest powtarzany');
  cards[0].querySelector('button').click();
  await Promise.resolve();
  assertEqual(chosen, ['2-a']);
});

test('porównanie wersji: uszkodzona bez przycisku wyboru, usunięta całkiem opisana', () => {
  const node = renderCompare({
    type: 'reminder', onChoose: async () => {},
    versions: [{ rev: '2-a', record: base }, { rev: '1-x', record: null, damaged: true }, { rev: '2-c', record: null }],
  });
  const cards = node.querySelectorAll('.conflict-version');
  assertEqual(cards[1].querySelectorAll('button').length, 0, 'uszkodzonej nie da się wybrać');
  assert(cards[1].textContent.includes('Uszkodzona wersja'));
  assert(cards[2].textContent.includes('usunięty całkiem') && cards[2].querySelector('button'));
});

test('porównanie wersji: różnica tylko techniczna — wyjaśnienie; etykiety i komunikaty błędów', () => {
  const node = renderCompare({
    type: 'reminder', onChoose: async () => {},
    versions: [{ rev: '2-a', record: { ...base } }, { rev: '2-b', record: { ...base, updatedAt: '2026-11-28T12:00:00.000Z' } }],
  });
  assert(node.textContent.includes('tylko czasem zapisu'));
  assertEqual(compareFields('category').map(([l]) => l), ['Nazwa', 'Kolor', 'Usunięta', 'Utworzona', 'Wersja danych']);
  assertEqual(conflictLabel('reminder', base), 'Lekarz');
  assert(resolveErrorText({ name: 'ConflictChangedError' }).includes('odświeżone'));
  assert(resolveErrorText({ name: 'SyncDataError', problems: ['Dwa otwarte wystąpienia.'] }).includes('Dwa otwarte'));
});

// --- Przegląd Codex adf8022..3490bc0 (uwagi 2, 4) ---------------------------------------------------------------

const series = {
  id: 's1', schemaVersion: 2, time: '09:00', status: 'active', deletedAt: null,
  rule: { mode: 'fixed', unit: 'day', interval: 1, anchorDate: '2026-12-01', weekdays: null },
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z',
};
const diffLabels = (node) => [...node.querySelectorAll('dd.is-diff')].map((dd) => dd.previousElementSibling.textContent);
const compareOf = (type, a, b) => renderCompare({ type, onChoose: async () => {}, versions: [{ rev: '2-a', record: a }, { rev: '2-b', record: b }] });

test('porównanie wersji: serie różniące się tylko trybem, datą początkową albo godziną — różnica pokazana', () => {
  const byMode = compareOf('series', series, { ...series, rule: { ...series.rule, mode: 'afterDone' } });
  assert(diffLabels(byMode).includes('Tryb'), `tryb: ${diffLabels(byMode)}`);
  assert(!byMode.textContent.includes('niczego nie zmieni'), 'to nie jest różnica techniczna');
  const byAnchor = compareOf('series', series, { ...series, rule: { ...series.rule, anchorDate: '2026-12-05' } });
  assert(diffLabels(byAnchor).includes('Data początkowa'));
  const byTime = compareOf('series', series, { ...series, time: '17:00' });
  assertEqual(diffLabels(byTime).filter((l) => l === 'Godzina').length, 2);
});

test('porównanie wersji: kolor kategorii, dokładna pozycja „Na teraz” i pole spoza listy — różnica pokazana', () => {
  const cat = { id: 'c1', name: 'Dom', color: '#aa0000', deletedAt: null, updatedAt: '2026-11-28T10:00:00.000Z' };
  assert(diffLabels(compareOf('category', cat, { ...cat, color: '#00aa00' })).includes('Kolor'));
  const focus = compareOf('reminder', { ...base, focusRank: 'a0' }, { ...base, focusRank: 'b0' });
  assert(diffLabels(focus).includes('Na teraz'), 'inna pozycja na liście Na teraz');
  assert(!focus.textContent.includes('niczego nie zmieni'));
  const extra = compareOf('reminder', { ...base, przyszlePole: 1 }, { ...base, przyszlePole: 2 });
  assert(diffLabels(extra).includes('Inne pole: przyszlePole'), 'pole spoza listy nie umyka');
});

test('porównanie wersji: treść z serwera nie staje się HTML; bardzo długi opis bez nowych elementów', () => {
  const evil = '<img src=x onerror="window.__xssConflict=1"><b>pogrubione</b>';
  const node = compareOf('reminder', { ...base, title: evil, notes: 'x'.repeat(20000) }, { ...base, title: 'Zwykły' });
  document.body.append(node);
  try {
    assertEqual(node.querySelectorAll('img, b, script').length, 0, 'brak elementów z treści');
    assert(node.textContent.includes('<img src=x'), 'treść jako zwykły tekst');
    assertEqual(window.__xssConflict, undefined);
  } finally {
    node.remove();
  }
});

test('porównanie wersji: nazwy przycisków z numerem i treścią; różnica opisana dla czytnika; nagłówek do fokusu', () => {
  const node = compareOf('reminder', { ...base, title: 'Lekarz — komputer' }, { ...base, title: 'Lekarz — telefon' });
  const labels = [...node.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
  assertEqual(labels, ['Zostaw wersję 1: Lekarz — komputer', 'Zostaw wersję 2: Lekarz — telefon']);
  assert(node.querySelector('dd.is-diff .sr-only')?.textContent.includes('się różni'));
  const h = node.querySelector('.conflict-heading');
  assertEqual([h?.tagName, h?.tabIndex], ['H3', -1]);
});

test('porównanie wersji: różne wartości o takim samym opisie (seria, kategoria, czas w tej samej minucie) — dokładna wartość pokazana', () => {
  const bySeries = compareOf('reminder', { ...base, seriesId: 's-1', occurrence: 3 }, { ...base, seriesId: 's-2', occurrence: 3 });
  assert(diffLabels(bySeries).includes('Dokładnie: seriesId'), `seria: ${diffLabels(bySeries)}`);
  const sameName = () => 'Dom';
  const byCat = renderCompare({ type: 'reminder', categoryName: sameName, onChoose: async () => {},
    versions: [{ rev: '2-a', record: { ...base, categoryId: 'c-1' } }, { rev: '2-b', record: { ...base, categoryId: 'c-2' } }] });
  assert(diffLabels(byCat).includes('Dokładnie: categoryId'), `kategoria: ${diffLabels(byCat)}`);
  const done = { ...base, status: 'done' };
  const byTime = compareOf('reminder', { ...done, doneAt: '2026-11-28T10:00:05.000Z' }, { ...done, doneAt: '2026-11-28T10:00:40.000Z' });
  assert(diffLabels(byTime).includes('Dokładnie: doneAt'), `czas: ${diffLabels(byTime)}`);
  // Dwa klucze jednego pola różnią się naraz (inna seria I inny numer wystąpienia) — seria nadal pokazana dokładnie.
  const both = compareOf('reminder', { ...base, seriesId: 's-1', occurrence: 3 }, { ...base, seriesId: 's-2', occurrence: 4 });
  assert(diffLabels(both).includes('Dokładnie: seriesId'), `seria + wystąpienie: ${diffLabels(both)}`);
  assert(!diffLabels(both).includes('Dokładnie: occurrence'), 'numer wystąpienia widać w opisie');
  // Stan i czas wykonania naraz: obie wersje wykonane, różne minuty — czas widoczny w opisie, bez dodatkowego wiersza.
  const doneBoth = compareOf('reminder', { ...done, doneAt: '2026-11-28T10:00:00.000Z' }, { ...done, doneAt: '2026-11-28T11:00:00.000Z' });
  assert(!diffLabels(doneBoth).includes('Dokładnie: doneAt'));
  // Różnica widoczna już w opisie — bez dodatkowego wiersza.
  const visible = compareOf('reminder', { ...base, title: 'A' }, { ...base, title: 'B' });
  assert(!diffLabels(visible).some((l) => l.startsWith('Dokładnie')));
});

test('porównanie wersji: trzy wersje — jedna widoczna para nie zasłania drugiej (kategorie Dom/C1, Dom/C2, Praca/C3)', () => {
  const names = { 'c-1': 'Dom', 'c-2': 'Dom', 'c-3': 'Praca' };
  const node = renderCompare({ type: 'reminder', categoryName: (id) => names[id], onChoose: async () => {},
    versions: ['c-1', 'c-2', 'c-3'].map((c, i) => ({ rev: `2-${i}`, record: { ...base, categoryId: c } })) });
  assert(diffLabels(node).includes('Dokładnie: categoryId'), `trzy wersje: ${diffLabels(node)}`);
  // Trzy wersje o różnych, rozróżnialnych nazwach — bez dodatkowego wiersza.
  const distinct = renderCompare({ type: 'reminder', categoryName: (id) => ({ 'c-1': 'Dom', 'c-2': 'Ogród', 'c-3': 'Praca' })[id],
    onChoose: async () => {}, versions: ['c-1', 'c-2', 'c-3'].map((c, i) => ({ rev: `2-${i}`, record: { ...base, categoryId: c } })) });
  assert(!diffLabels(distinct).includes('Dokładnie: categoryId'));
});

test('porównanie wersji: termin różniący się czymś niewidocznym w opisie — dokładna wartość pokazana', () => {
  const node = compareOf('reminder', { ...base, due: { date: '2026-12-01' } }, { ...base, due: { date: '2026-12-01', time: null } });
  assert(diffLabels(node).includes('Dokładnie: due'), `termin: ${diffLabels(node)}`);
  const visible = compareOf('reminder', { ...base, due: { date: '2026-12-01' } }, { ...base, due: { date: '2026-12-02' } });
  assert(!diffLabels(visible).includes('Dokładnie: due'), 'inna data widoczna w opisie');
});

test('porównanie wersji: brak pola to co innego niż pole z wartością null (pole nieznane i znane)', () => {
  const { snoozedUntil: _s, ...withoutField } = { ...base, snoozedUntil: null };
  const unknown = compareOf('reminder', withoutField, { ...base, snoozedUntil: null });
  assert(diffLabels(unknown).includes('Inne pole: snoozedUntil'), `nieznane pole: ${diffLabels(unknown)}`);
  assert(unknown.textContent.includes('brak pola') && unknown.textContent.includes('null'), 'obie postacie pokazane');
  const { notes: _n, ...noNotes } = base;
  const known = compareOf('reminder', noNotes, { ...base, notes: null });
  assert(diffLabels(known).includes('Dokładnie: notes'), `znane pole: ${diffLabels(known)}`);
  assert(!known.textContent.includes('niczego nie zmieni'));
});

// --- Pełny przegląd Codex 9d9a03d..fa42162 (uwagi 1–5) ----------------------------------------------------------

test('porównanie wersji: tekst „null” w istniejącej wersji kontra wersja usunięta — opis pokazany (uwaga 1)', () => {
  const node = renderCompare({ type: 'reminder', onChoose: async () => {},
    versions: [{ rev: '2-a', record: { ...base, notes: 'null' } }, { rev: '2-b', record: null }] });
  assert(diffLabels(node).includes('Opis'), `opis: ${diffLabels(node)}`);
});

test('porównanie wersji: inna data utworzenia, wersja danych i kolejność na liście — to nie „różnica techniczna” (uwaga 2)', () => {
  const created = compareOf('reminder', base, { ...base, createdAt: '2026-11-01T00:00:00.000Z' });
  assert(diffLabels(created).includes('Utworzona') && !created.textContent.includes('niczego nie zmieni'));
  const schema = compareOf('reminder', { ...base, schemaVersion: 1 }, { ...base, schemaVersion: 2 });
  assert(diffLabels(schema).includes('Wersja danych'));
  const rank = compareOf('reminder', { ...base, rank: 'a' }, { ...base, rank: 'b' });
  assert(diffLabels(rank).includes('Kolejność na liście') && !rank.textContent.includes('niczego nie zmieni'));
});

test('porównanie wersji: wersje różne tylko czasem zapisu + jedna uszkodzona — bez komunikatu „takie same” (uwaga 3)', () => {
  const node = renderCompare({ type: 'reminder', onChoose: async () => {}, versions: [
    { rev: '2-a', record: base }, { rev: '2-b', record: { ...base, updatedAt: '2026-11-28T12:00:00.000Z' } },
    { rev: '1-x', record: null, damaged: true }] });
  assert(!node.textContent.includes('niczego nie zmieni'));
});

test('porównanie wersji: ta sama treść, inna kolejność kluczy w obiekcie — bez fałszywej różnicy (uwaga 4)', () => {
  const a = { ...base, title: 'A', due: { date: '2026-12-01', time: '09:00' } };
  const b = { ...base, title: 'B', due: { time: '09:00', date: '2026-12-01' } };
  const node = renderCompare({ type: 'reminder', onChoose: async () => {}, shown: { ...a, due: { time: '09:00', date: '2026-12-01' } },
    versions: [{ rev: '2-a', record: a }, { rev: '2-b', record: b }] });
  assert(!diffLabels(node).some((l) => l === 'Termin' || l === 'Dokładnie: due'), `termin: ${diffLabels(node)}`);
  assert(node.querySelectorAll('.conflict-version')[0].textContent.includes('teraz widoczna'), 'logicznie ta sama wersja rozpoznana');
});

test('porównanie wersji: teksty wyglądające tak samo (Unicode: é kontra e + znak łączący) — kody znaków pokazane (uwaga 5)', () => {
  const node = compareOf('reminder', { ...base, title: 'Kawiarnia café' }, { ...base, title: 'Kawiarnia café' });
  assert(diffLabels(node).includes('Dokładnie: title'), `tytuł: ${diffLabels(node)}`);
  assert(node.textContent.includes('U+0301') && node.textContent.includes('U+00E9'), 'kody znaków widoczne');
});

test('porównanie wersji: ta sama reguła serii z kluczami w innej kolejności — bez fałszywej różnicy; tablice w kolejności', () => {
  const r1 = { mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-12-01', weekdays: [1, 3] };
  const r2 = { weekdays: [1, 3], anchorDate: '2026-12-01', interval: 1, unit: 'week', mode: 'fixed' };
  const same = compareOf('series', { ...series, rule: r1, time: '09:00' }, { ...series, rule: r2, time: '10:00' });
  assert(!diffLabels(same).includes('Reguła (pełna)'), `reguła: ${diffLabels(same)}`);
  const order = compareOf('series', { ...series, rule: r1 }, { ...series, rule: { ...r1, weekdays: [3, 1] } });
  assert(diffLabels(order).includes('Reguła (pełna)'), 'inna kolejność elementów tablicy to różnica');
});
