// 1B.1: kopiowanie treści, adresy widoków, przykładowy plik karteczek.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import { clipboardText, copyToClipboard, CopyError } from '../app/src/clipboard.js';
import { parseRoute, detailHash } from '../app/src/route.js';
import { createReminder } from '../app/src/model.js';
import { parseBackup } from '../app/src/backup.js';

// --- treść do schowka ------------------------------------------------------

test('kopiowanie: tytuł i opis oddzielone nową linią, bez metadanych', () => {
  const r = {
    ...createReminder({ title: 'Odebrać paczkę', notes: 'Kod: 1234\nPaczkomat przy sklepie',
      due: { date: '2026-11-20', time: '09:30' } }),
    status: 'done', doneAt: '2026-11-17T10:00:00.000Z', focusRank: 'a0',
  };
  const text = clipboardText(r);
  assertEqual(text, 'Odebrać paczkę\nKod: 1234\nPaczkomat przy sklepie');
  for (const meta of [r.id, '2026', '09:30', 'done', 'a0', 'open']) {
    assert(!text.includes(meta), `bez metadanych: ${meta}`);
  }
});

test('kopiowanie: bez opisu — sam tytuł, bez dodatkowej nowej linii', () => {
  assertEqual(clipboardText(createReminder({ title: 'Sam tytuł' })), 'Sam tytuł');
  assertEqual(clipboardText({ title: 'x', notes: '' }), 'x');
});

test('kopiowanie: bardzo długi opis kopiowany w całości', () => {
  const notes = 'Akapit. '.repeat(2000).trim();
  const text = clipboardText(createReminder({ title: 'Długie', notes }));
  assertEqual(text.length, 'Długie\n'.length + notes.length);
  assert(text.endsWith('Akapit.'));
});

test('kopiowanie: zapis do schowka (zastępczy schowek)', async () => {
  const written = [];
  await copyToClipboard('treść', { writeText: async (t) => { written.push(t); } });
  assertEqual(written, ['treść']);
});

test('kopiowanie: brak Clipboard API → czytelny błąd', async () => {
  // (undefined oznaczałoby domyślny navigator.clipboard — dlatego null i {})
  for (const cb of [null, {}, { writeText: 'nie-funkcja' }]) {
    await assertRejects(() => copyToClipboard('x', cb), /niedostępny.*localhost albo HTTPS/);
  }
});

test('kopiowanie: odmowa przeglądarki → czytelny błąd (CopyError)', async () => {
  const denied = { writeText: async () => { throw new DOMException('Document is not focused.', 'NotAllowedError'); } };
  let err;
  try { await copyToClipboard('x', denied); } catch (e) { err = e; }
  assert(err instanceof CopyError);
  assert(/nie zezwoliła/.test(err.message) && /Ctrl\+C/.test(err.message));
});

test('kopiowanie: moduł nigdy nie czyta schowka', async () => {
  let reads = 0;
  const spy = {
    writeText: async () => {},
    readText: async () => { reads++; return ''; },
    read: async () => { reads++; return []; },
  };
  await copyToClipboard('x', spy);
  assertEqual(reads, 0);
});

// --- adresy widoków --------------------------------------------------------

test('adresy: szczegóły tylko dla poprawnego identyfikatora, inaczej lista', () => {
  const id = createReminder({ title: 'x' }).id;
  assertEqual(parseRoute(detailHash(id)), { view: 'detail', id });
  for (const h of ['', '#', '#/', '#/p/', '#/p/abc', `#/p/${id}/x`, `#/q/${id}`, '#/p/<script>', null, undefined]) {
    assertEqual(parseRoute(h), { view: 'list' }, `adres ${String(h)}:`);
  }
});

// --- przykładowy plik do testu ręcznego -----------------------------------

test('przykładowy plik karteczek przechodzi walidację importu', async () => {
  const res = await fetch('fixtures/karteczki-przyklad.json');
  const parsed = parseBackup(await res.text());
  assert(parsed.ok, parsed.errors?.join(' | '));
  const notes = parsed.backup.reminders.map((r) => r.notes);
  assert(notes.includes(null), 'jest przypomnienie bez opisu');
  assert(notes.some((n) => n && n.length > 1500), 'jest bardzo długi opis (kilkadziesiąt linii)');
  assert(notes.some((n) => n && n.includes('\n')), 'jest opis wielowierszowy');
  assert(parsed.backup.reminders.some((r) => r.title.length > 150), 'jest bardzo długi tytuł');
});
