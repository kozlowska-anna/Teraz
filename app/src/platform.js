// Różnice platform w jednym miejscu (docs/projekt-android.md, 6A.2–6A.3): przeglądarka na komputerze
// i powłoka Capacitor na Androidzie. Wtyczki natywne są dostępne przez globalny `window.Capacitor`
// (bez importów i bez kroku budowania). W przeglądarce tego obiektu nie ma — wszystko działa jak dotąd.

const cap = () => globalThis.Capacitor;
const plugin = (name) => cap()?.Plugins?.[name];

/** Czy Teraz działa jako aplikacja na telefonie (powłoka Capacitor), a nie w przeglądarce. */
export function isNativeApp() {
  return cap()?.isNativePlatform?.() === true;
}

/** Folder kopii na telefonie: Dokumenty/Teraz (widoczny w menedżerze plików, poza danymi aplikacji). */
export const ANDROID_BACKUP_DIR = 'Teraz';

function browserDownload(name, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** „teraz-backup-2026-11-25.json” → „teraz-backup-2026-11-25 (2).json”. */
export function numberedName(name, n) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/**
 * Zapis tekstu do pliku.
 * - Przeglądarka: zwykłe pobieranie (miejsce wybiera przeglądarka) → {name, where: null}.
 * - Android: link pobierania w WebView nic nie robi (próba, krok 0.4), więc zapis wtyczką do Dokumenty/Teraz.
 *   Istniejącego pliku nie nadpisujemy (np. dwie kopie tego samego dnia — przed i po zmianie hasła):
 *   dostaje numer „(2)”, „(3)”… → {name: faktyczna nazwa, where: 'Dokumenty/Teraz'}.
 * @returns {Promise<{name: string, where: string|null}>}
 */
export async function saveTextFile(name, text) {
  if (!isNativeApp()) {
    browserDownload(name, text);
    return { name, where: null };
  }
  const fs = plugin('Filesystem');
  if (!fs) throw new Error('Brak wtyczki zapisu plików w aplikacji.');
  let finalName = name;
  for (let n = 2; n < 1000; n++) {
    try {
      await fs.stat({ path: `${ANDROID_BACKUP_DIR}/${finalName}`, directory: 'DOCUMENTS' });
      finalName = numberedName(name, n); // istnieje — następny numer
    } catch {
      break; // nie istnieje — można zapisać
    }
  }
  const written = await fs.writeFile({
    path: `${ANDROID_BACKUP_DIR}/${finalName}`, data: text, directory: 'DOCUMENTS', encoding: 'utf8', recursive: true,
  });
  // Bez tego plik istnieje, ale menedżer plików i komputer przez USB go nie widzą, dopóki system sam nie
  // przeskanuje pamięci (odbiór 0.1.0). Błąd skanowania nie unieważnia zapisu — plik jest, najwyżej pokaże się później.
  try {
    await plugin('TerazMediaScan')?.scan?.({ path: written?.uri });
  } catch { /* zapis się udał; skanowanie to tylko widoczność */ }
  return { name: finalName, where: `Dokumenty/${ANDROID_BACKUP_DIR}` };
}

/** Przycisk/gest „wstecz” Androida (6A.3). W przeglądarce nic — tam działa historia przeglądarki. */
export function onBackButton(handler) {
  const app = plugin('App');
  if (!isNativeApp() || !app) return;
  app.addListener('backButton', handler);
}

/** Schowanie aplikacji (jak „wstecz” na ekranie głównym innych aplikacji) — stan zostaje. */
export function minimizeApp() {
  plugin('App')?.minimizeApp?.();
}
