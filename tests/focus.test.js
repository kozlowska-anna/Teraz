// 1B.5: lista „Na teraz” — klucze pozycji, przynależność, kolejność, trwałość.
// Każdy test bazodanowy na osobnej, tymczasowej bazie.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import {
  createReminder, rankBetween, rebalanceRanks, isValidRank, focusList, ranksAreHealthy, RankError, RESCHEDULE,
} from '../app/src/model.js';
import { buildBackup, serializeBackup, parseBackup } from '../app/src/backup.js';

async function withTempDb(fn) {
  const name = `teraz-test-${crypto.randomUUID()}`;
  try { await fn(name); } finally { await deleteDatabase(name); }
}

const titles = async (store) => focusList(await store.listReminders()).map((r) => r.title);

// --- klucze pozycji (czyste funkcje) --------------------------------------

test('pozycje: klucz między sąsiadami, na początku i na końcu', () => {
  const first = rankBetween(null, null);
  const later = rankBetween(first, null);
  const earlier = rankBetween(null, first);
  const mid = rankBetween(first, later);
  assert(earlier < first && first < mid && mid < later, `${earlier} < ${first} < ${mid} < ${later}`);
  for (const k of [first, later, earlier, mid]) assert(isValidRank(k), `poprawny klucz ${k}`);
});

test('pozycje: 200 wstawień w to samo miejsce i na początek — zawsze ściśle rosnąco', () => {
  let a = rankBetween(null, null);
  const b = rankBetween(a, null);
  let lo = a;
  for (let i = 0; i < 200; i++) {
    const m = rankBetween(lo, b);
    assert(lo < m && m < b, `iteracja ${i}: ${lo} < ${m} < ${b}`);
    lo = m;
  }
  for (let i = 0; i < 200; i++) {
    const m = rankBetween(null, a);
    assert(m < a && isValidRank(m), `początek ${i}: ${m} < ${a}`);
    a = m;
  }
});

test('pozycje: nieobsługiwane lub odwrócone klucze → RankError (do przenumerowania)', () => {
  for (const [x, y] of [['a0', null], [null, 'a0'], ['x', 'b'], ['b', 'b'], ['a-b', null], ['', null]]) {
    let err;
    try { rankBetween(x, y); } catch (e) { err = e; }
    assert(err instanceof RankError, `oczekiwano RankError dla ${x}, ${y}`);
  }
});

test('pozycje: przenumerowanie daje n poprawnych, rosnących kluczy (małe i duże n)', () => {
  for (const n of [0, 1, 2, 5, 60, 61, 150]) {
    const keys = rebalanceRanks(n);
    assertEqual(keys.length, n);
    keys.forEach((k, i) => {
      assert(isValidRank(k), `n=${n}: ${k}`);
      if (i) assert(keys[i - 1] < k, `n=${n}: ${keys[i - 1]} < ${k}`);
    });
  }
});

// --- przynależność ----------------------------------------------------------

test('„Na teraz”: tylko wybrane, aktywne; termin ani zaległość nie mają wpływu', () => {
  const mk = (title, extra) => ({ ...createReminder({ title, due: extra.due ?? null }), ...extra });
  const list = focusList([
    mk('zaległe, niewybrane', { due: '2026-01-01' }),
    mk('wybrane B', { focusRank: 'V' }),
    mk('wybrane A, bez terminu', { focusRank: 'C' }),
    mk('wybrane, usunięte', { focusRank: 'D', deletedAt: '2026-11-17T10:00:00.000Z' }),
    mk('wybrane, wykonane', { focusRank: 'E', status: 'done', doneAt: '2026-11-17T10:00:00.000Z' }),
    mk('wybrane C, termin dziś', { focusRank: 'k', due: '2026-11-18' }),
  ]);
  assertEqual(list.map((r) => r.title), ['wybrane A, bez terminu', 'wybrane B', 'wybrane C, termin dziś']);
  assert(ranksAreHealthy(list));
});

// --- baza: dodawanie, zdejmowanie, kolejność ---------------------------------

test('„Na teraz”: dodawanie na koniec, kolejność trwała po ponownym otwarciu bazy', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const a = await store.addReminder({ title: 'A', due: '2026-12-31' });
  const b = await store.addReminder({ title: 'B bez terminu' });
  const c = await store.addReminder({ title: 'C', due: '2026-11-01' });
  await store.addReminder({ title: 'D zaległe, nie wybrane', due: '2026-10-01' });
  const r1 = await store.pinReminder(a.id);
  assertEqual([r1.position, r1.count], [1, 1]);
  await store.pinReminder(c.id);
  const r3 = await store.pinReminder(b.id);
  assertEqual([r3.position, r3.count], [3, 3]);
  store.close();
  store = await openStore({ name });
  assertEqual(await titles(store), ['A', 'C', 'B bez terminu'], 'kolejność ręczna, nie według terminów:');
  store.close();
}));

test('„Na teraz”: ponowne dodanie tego samego nie tworzy duplikatu ani zmiany', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const a = await store.addReminder({ title: 'A' });
  await store.pinReminder(a.id);
  const before = await store.getReminder(a.id);
  const again = await store.pinReminder(a.id);
  assertEqual(again.changed, false);
  assertEqual(await store.getReminder(a.id), before, 'updatedAt bez zmian:');
  // Równoległe kliknięcia (np. podwójne) — każde dodanie dostaje własną, różną pozycję.
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await store.addReminder({ title: `R${i}` })).id);
  await Promise.all([...ids, ...ids].map((id) => store.pinReminder(id)));
  const list = focusList(await store.listReminders());
  assertEqual(list.length, 6, 'jedna pozycja na przypomnienie:');
  assertEqual(new Set(list.map((r) => r.focusRank)).size, 6, 'bez powtórzonych kluczy:');
  assertEqual((await store.listReminders()).length, 6, 'jeden rekord na przypomnienie:');
  store.close();
}));

test('„Na teraz”: zdjęcie nie usuwa przypomnienia; Cofnij wraca na to samo miejsce', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const [a, b, c] = [await store.addReminder({ title: 'A' }), await store.addReminder({ title: 'B' }), await store.addReminder({ title: 'C' })];
  for (const r of [a, b, c]) await store.pinReminder(r.id);
  const res = await store.unpinReminder(b.id);
  assert(res.changed);
  assertEqual(await titles(store), ['A', 'C']);
  assertEqual((await store.getReminder(b.id)).title, 'B', 'rekord istnieje:');
  assertEqual((await store.listReminders()).length, 3);
  await store.restoreFocusRank(b.id, res.previousRank);
  assertEqual(await titles(store), ['A', 'B', 'C'], 'Cofnij — poprzednie miejsce:');
  // Cofnij nie nadpisuje ponownego, późniejszego przypięcia
  const res2 = await store.unpinReminder(b.id);
  await store.pinReminder(b.id); // trafia na koniec
  const stale = await store.restoreFocusRank(b.id, res2.previousRank);
  assertEqual(stale.changed, false);
  assertEqual(await titles(store), ['A', 'C', 'B']);
  store.close();
}));

test('„Na teraz”: przesuwanie w górę i w dół, krańce bez zmian, trwałość', () => withTempDb(async (name) => {
  let store = await openStore({ name });
  const ids = {};
  for (const t of ['A', 'B', 'C', 'D']) { ids[t] = (await store.addReminder({ title: t })).id; await store.pinReminder(ids[t]); }
  let res = await store.moveInFocus(ids.D, -1);
  assertEqual([res.position, res.count, res.updated.length], [3, 4, 1], 'zmienia JEDEN rekord:');
  await store.moveInFocus(ids.D, -1);
  await store.moveInFocus(ids.D, -1);
  assertEqual(await titles(store), ['D', 'A', 'B', 'C']);
  res = await store.moveInFocus(ids.D, -1);
  assertEqual(res.changed, false, 'już pierwszy:');
  await store.moveInFocus(ids.A, 1);
  await store.moveInFocus(ids.A, 1);
  res = await store.moveInFocus(ids.A, 1);
  assertEqual(res.changed, false, 'już ostatni:');
  store.close();
  store = await openStore({ name });
  assertEqual(await titles(store), ['D', 'B', 'C', 'A']);
  const outside = await store.addReminder({ title: 'poza' });
  await assertRejects(() => store.moveInFocus(outside.id, 1), /nie ma na liście/);
  store.close();
}));

test('„Na teraz”: wielokrotne przesuwanie tam i z powrotem (100×) nie psuje kolejności', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const ids = [];
  for (const t of ['A', 'B', 'C']) { const r = await store.addReminder({ title: t }); ids.push(r.id); await store.pinReminder(r.id); }
  for (let i = 0; i < 50; i++) { await store.moveInFocus(ids[2], -1); await store.moveInFocus(ids[2], 1); }
  assertEqual(await titles(store), ['A', 'B', 'C']);
  assert(ranksAreHealthy(focusList(await store.listReminders())));
  store.close();
}));

test('„Na teraz”: nietypowe klucze (np. z importu) — porządkowanie bez zmiany kolejności', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const now = new Date();
  const legacy = [
    { ...createReminder({ title: 'pierwszy' }, { now }), focusRank: 'a0' },
    { ...createReminder({ title: 'drugi' }, { now }), focusRank: 'a0' },   // ten sam klucz
    { ...createReminder({ title: 'trzeci' }, { now }), focusRank: 'b-1' },  // znak spoza alfabetu
  ];
  await store.replaceAll({ reminders: legacy });
  const before = await titles(store);
  const newcomer = await store.addReminder({ title: 'nowy' });
  await store.pinReminder(newcomer.id);
  assertEqual(await titles(store), [...before, 'nowy'], 'dotychczasowa kolejność zachowana, nowy na końcu:');
  assert(ranksAreHealthy(focusList(await store.listReminders())), 'klucze uporządkowane:');
  await store.moveInFocus(newcomer.id, -1);
  assertEqual((await titles(store)).at(-2), 'nowy');
  store.close();
}));

test('„Na teraz”: edycja, przekładanie, usuwanie i przywracanie zachowują miejsce na liście', () => withTempDb(async (name) => {
  const store = await openStore({ name });
  const a = await store.addReminder({ title: 'A', due: '2026-11-05' });
  const b = await store.addReminder({ title: 'B' });
  await store.pinReminder(a.id); await store.pinReminder(b.id);
  await store.editReminder(a.id, { title: 'A po edycji', notes: 'opis' }, { base: { title: 'A', notes: null } });
  await store.rescheduleReminder(a.id, RESCHEDULE.IN_WEEK, { today: '2026-11-18' });
  assertEqual(await titles(store), ['A po edycji', 'B'], 'zmiana treści i terminu nie zmienia kolejności:');
  const del = await store.deleteReminder(a.id);
  assertEqual(await titles(store), ['B'], 'usunięte znika z „Na teraz”:');
  await store.restoreReminder(a.id, del.reminder.deletedAt);
  assertEqual(await titles(store), ['A po edycji', 'B'], 'Cofnij usunięcia — wraca na swoje miejsce:');
  store.close();
}));

test('„Na teraz”: wybór i kolejność przechodzą przez eksport → import', () => withTempDb(async (a) => withTempDb(async (b) => {
  const src = await openStore({ name: a });
  for (const t of ['X', 'Y', 'Z']) { const r = await src.addReminder({ title: t }); await src.pinReminder(r.id); }
  const z = (await src.listReminders()).find((r) => r.title === 'Z');
  await src.moveInFocus(z.id, -2 + 1); // Z o jedno wyżej
  await src.addReminder({ title: 'poza listą' });
  const data = await src.exportAll();
  const order = await titles(src);
  src.close();
  const parsed = parseBackup(serializeBackup(buildBackup(data)));
  assert(parsed.ok, parsed.errors?.join(' | '));
  const dst = await openStore({ name: b });
  await dst.replaceAll(parsed.backup);
  assertEqual(await titles(dst), order);
  assertEqual(order, ['X', 'Z', 'Y']);
  dst.close();
})));
