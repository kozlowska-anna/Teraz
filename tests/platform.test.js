// Różnice platform (app/src/platform.js, etap 6A.2–6A.3): przeglądarka vs powłoka Capacitor.
// Prawdziwego Androida tu nie ma — test podstawia udawany `globalThis.Capacitor` z wtyczkami Filesystem i App.
import { test, assert, assertEqual } from './harness.js';
import { isNativeApp, saveTextFile, numberedName, onBackButton, minimizeApp, ANDROID_BACKUP_DIR } from '../app/src/platform.js';

/** Udawany Capacitor: pliki w Map, zdarzenia „wstecz” i minimalizacja liczone. */
function fakeCapacitor({ native = true, existing = [] } = {}) {
  const files = new Map(existing.map((p) => [p, 'stary']));
  const calls = { minimize: 0, listeners: [] };
  globalThis.Capacitor = {
    isNativePlatform: () => native,
    Plugins: {
      Filesystem: {
        stat: async ({ path, directory }) => {
          assertEqual(directory, 'DOCUMENTS');
          if (!files.has(path)) throw new Error('File does not exist');
          return { type: 'file' };
        },
        writeFile: async ({ path, data, directory, encoding, recursive }) => {
          assertEqual([directory, encoding, recursive], ['DOCUMENTS', 'utf8', true]);
          files.set(path, data);
          return { uri: `file:///storage/emulated/0/Documents/${path}` };
        },
      },
      TerazMediaScan: {
        scan: async ({ path }) => { calls.scanned = [...(calls.scanned ?? []), path]; },
      },
      App: {
        addListener: (name, fn) => { calls.listeners.push([name, fn]); return { remove() {} }; },
        minimizeApp: () => { calls.minimize++; },
      },
    },
  };
  return { files, calls };
}

async function withCapacitor(opts, fn) {
  const before = globalThis.Capacitor;
  try {
    await fn(fakeCapacitor(opts));
  } finally {
    if (before === undefined) delete globalThis.Capacitor; else globalThis.Capacitor = before;
  }
}

test('platforma: w przeglądarce Teraz nie jest aplikacją natywną', () => {
  assertEqual(globalThis.Capacitor, undefined, 'strona testów nie ma Capacitora');
  assertEqual(isNativeApp(), false);
});

test('platforma: numerowanie nazwy pliku przy powtórzeniu', () => {
  assertEqual(numberedName('teraz-backup-2026-11-25.json', 2), 'teraz-backup-2026-11-25 (2).json');
  assertEqual(numberedName('teraz-backup-2026-11-25-zaszyfrowana.json', 3), 'teraz-backup-2026-11-25-zaszyfrowana (3).json');
  assertEqual(numberedName('bez-kropki', 2), 'bez-kropki (2)');
});

test('platforma (Android): kopia trafia do Dokumenty/Teraz, z pełną treścią', () => withCapacitor({}, async ({ files }) => {
  assertEqual(isNativeApp(), true);
  const saved = await saveTextFile('teraz-backup-2026-11-25.json', '{"a":1}\n');
  assertEqual(saved, { name: 'teraz-backup-2026-11-25.json', where: `Dokumenty/${ANDROID_BACKUP_DIR}` });
  assertEqual(files.get('Teraz/teraz-backup-2026-11-25.json'), '{"a":1}\n');
}));

test('platforma (Android): po zapisie plik jest zgłaszany do katalogu plików (widoczny w menedżerze i przez USB)', () => withCapacitor({}, async ({ calls }) => {
  await saveTextFile('k.json', 'x');
  assertEqual(calls.scanned, ['file:///storage/emulated/0/Documents/Teraz/k.json']);
}));

test('platforma (Android): błąd skanowania nie psuje zapisu', () => withCapacitor({}, async ({ files }) => {
  globalThis.Capacitor.Plugins.TerazMediaScan.scan = async () => { throw new Error('skan (test)'); };
  const saved = await saveTextFile('k.json', 'x');
  assertEqual(saved.name, 'k.json');
  assertEqual(files.get('Teraz/k.json'), 'x');
}));

test('platforma (Android): istniejąca kopia z tego samego dnia NIE jest nadpisywana', () => withCapacitor({
  existing: ['Teraz/k.json', 'Teraz/k (2).json'],
}, async ({ files }) => {
  const saved = await saveTextFile('k.json', 'nowa');
  assertEqual(saved.name, 'k (3).json');
  assertEqual(files.get('Teraz/k.json'), 'stary', 'pierwsza kopia nietknięta');
  assertEqual(files.get('Teraz/k (2).json'), 'stary', 'druga kopia nietknięta');
  assertEqual(files.get('Teraz/k (3).json'), 'nowa');
}));

test('platforma (Android): błąd zapisu wtyczki dochodzi do wywołującego (komunikat zamiast „zapisano”)', () => withCapacitor({}, async () => {
  globalThis.Capacitor.Plugins.Filesystem.writeFile = async () => { throw new Error('Brak miejsca (test)'); };
  let err = null;
  try { await saveTextFile('k.json', 'x'); } catch (e) { err = e; }
  assert(err && /Brak miejsca/.test(err.message), 'błąd przekazany dalej');
}));

test('platforma (Android): przycisk „wstecz” rejestruje obsługę, minimalizacja woła wtyczkę', () => withCapacitor({}, async ({ calls }) => {
  let pressed = 0;
  onBackButton(() => { pressed++; });
  assertEqual(calls.listeners.length, 1);
  assertEqual(calls.listeners[0][0], 'backButton');
  calls.listeners[0][1]({ canGoBack: false });
  assertEqual(pressed, 1);
  minimizeApp();
  assertEqual(calls.minimize, 1);
}));

test('platforma: poza aplikacją natywną „wstecz” niczego nie rejestruje', () => withCapacitor({ native: false }, async ({ calls }) => {
  onBackButton(() => {});
  assertEqual(calls.listeners.length, 0);
}));
