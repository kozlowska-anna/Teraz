// Sekcja K: pisanie treści zamiast nadawania tytułu (decyzje z 20.11.2026).
import { test, assert, assertEqual } from './harness.js';
import { titleFromLine, splitEntry, isTitleTruncated, createReminder, TITLE_SOFT_MAX, ELLIPSIS } from '../app/src/model.js';
import { clipboardText } from '../app/src/clipboard.js';

const long = 'Zadzwonić do przychodni w sprawie wyników badań krwi i umówić wizytę kontrolną u lekarza rodzinnego w przyszłym tygodniu';

test('treść: krótka pierwsza linia staje się tytułem bez zmian, reszta opisem', () => {
  assertEqual(splitEntry('Kupić mleko'), { title: 'Kupić mleko', notes: null, truncated: false });
  assertEqual(splitEntry('Zakupy\nmleko\nchleb'), { title: 'Zakupy', notes: 'mleko\nchleb', truncated: false });
  assertEqual(splitEntry('  Zakupy  \r\n\r\nmleko\r\n'), { title: 'Zakupy', notes: 'mleko', truncated: false }, 'Windows i puste linie:');
  assertEqual(splitEntry('   \n  '), { title: '', notes: null, truncated: false }, 'pusta treść:');
});

test('treść: długa pierwsza linia — tytuł ucięty na granicy słowa z „…”, CAŁY tekst w opisie', () => {
  const entry = splitEntry(`${long}\nDruga linia`);
  assert(entry.truncated);
  assert(entry.title.endsWith(ELLIPSIS), entry.title);
  assert(Array.from(entry.title).length <= TITLE_SOFT_MAX + 1, `długość ${entry.title.length}`);
  const head = entry.title.slice(0, -1);
  assert(long.startsWith(head), 'tytuł to początek pierwszej linii');
  assert(long[head.length] === ' ', `cięcie na granicy słowa: „${head}”`);
  assertEqual(entry.notes, `${long}\nDruga linia`, 'opis zawiera całość, łącznie z pełną pierwszą linią:');
});

test('treść: nic nie ginie — opis zawsze odtwarza cały wpisany tekst', () => {
  const samples = ['a', 'Tytuł\nopis', long, `${long}\n\nakapit 2\nlinia 3`, 'x'.repeat(300), `${'słowo '.repeat(40)}\nkoniec`];
  for (const text of samples) {
    const { title, notes, truncated } = splitEntry(text);
    const restored = truncated ? notes : [title, notes].filter(Boolean).join('\n');
    assertEqual(restored, text.trim(), `${text.slice(0, 20)}…:`);
  }
});

test('treść: bardzo długi wyraz (np. adres) jest cięty twardo, emoji i polskie znaki nie są rozcinane', () => {
  const url = `https://example.org/${'a'.repeat(150)}`;
  const { title, truncated } = titleFromLine(url);
  assert(truncated);
  assertEqual(Array.from(title).length, TITLE_SOFT_MAX + 1);
  const emoji = `${'😊'.repeat(79)}ąę`;
  const t = titleFromLine(emoji).title;
  assert(!/[\uD800-\uDBFF]$/.test(t.slice(0, -1)), 'brak połówki emoji');
  assertEqual(titleFromLine('x'.repeat(TITLE_SOFT_MAX)).truncated, false, 'dokładnie 80 znaków bez cięcia:');
});

test('treść: cięcie dokładnie na spacji zostawia cały ostatni wyraz; bez przecinka i spacji przed „…”', () => {
  const words = `${'abcd '.repeat(16).trim()} dalszy ciąg`; // znak nr 80 to spacja
  assertEqual(titleFromLine(words).title, `${'abcd '.repeat(16).trim()}${ELLIPSIS}`);
  const comma = `${'abcde '.repeat(13)}abc, def ghi jkl mno`;
  assert(!/[,\s]…$/.test(titleFromLine(comma).title), titleFromLine(comma).title);
});

test('treść: tekst z pola „+ opis” jest dopisywany na końcu opisu', () => {
  assertEqual(splitEntry('Zakupy\nmleko', 'pamiętać o paragonie').notes, 'mleko\n\npamiętać o paragonie');
  assertEqual(splitEntry('Zakupy', 'tylko opis').notes, 'tylko opis');
  assertEqual(splitEntry(long, 'dopisek').notes, `${long}\n\ndopisek`);
});

test('kopiowanie: przy uciętym tytule tylko opis (bez powtórzenia początku), przy zwykłym tytule bez zmian', () => {
  const cut = createReminder(splitEntry(`${long}\nDruga linia`));
  assert(isTitleTruncated(cut));
  assertEqual(clipboardText(cut), `${long}\nDruga linia`);

  const normal = createReminder(splitEntry('Zakupy\nmleko'));
  assert(!isTitleTruncated(normal));
  assertEqual(clipboardText(normal), 'Zakupy\nmleko');

  // Po ręcznej zmianie tytułu w edycji wraca zwykła zasada.
  const edited = { ...cut, title: 'Przychodnia' };
  assert(!isTitleTruncated(edited));
  assertEqual(clipboardText(edited), `Przychodnia\n${long}\nDruga linia`);
  // Tytuł z „…” wpisany ręcznie, niezwiązany z opisem — zwykła zasada.
  assertEqual(clipboardText({ title: 'Może…', notes: 'coś innego' }), 'Może…\ncoś innego');
});
