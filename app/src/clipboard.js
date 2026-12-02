// Kopiowanie treści przypomnienia do schowka.
//
// Zasady (docs/plan.md, 4.3):
// - tylko ZAPIS do schowka i tylko po świadomym kliknięciu — aplikacja nigdy
//   nie czyta schowka, nie obserwuje go i nie prosi o uprawnienie do odczytu;
// - kopiujemy wyłącznie tytuł i opis, bez dat, identyfikatorów i metadanych.
//
// Ograniczenia przeglądarek: navigator.clipboard istnieje tylko w bezpiecznym
// kontekście (localhost albo HTTPS), a writeText wymaga gestu użytkownika
// i aktywnej (skupionej) karty. W przeciwnym razie zgłaszamy czytelny błąd.

import { isTitleTruncated } from './model.js';

export class CopyError extends Error {}

/**
 * Tekst do schowka: tytuł, a jeśli jest opis — nowa linia i opis.
 * Wyjątek (sekcja K): gdy tytuł jest uciętym początkiem opisu, kopiujemy sam opis,
 * bo zawiera cały tekst — początek się nie powtórzy.
 */
export function clipboardText(reminder) {
  if (isTitleTruncated(reminder)) return reminder.notes;
  const title = reminder?.title ?? '';
  return reminder?.notes ? `${title}\n${reminder.notes}` : title;
}

/**
 * Zapisuje tekst do schowka.
 * @param {string} text
 * @param {{writeText?: (t: string) => Promise<void>}} [clipboard] do testów; domyślnie navigator.clipboard
 * @throws {CopyError} z komunikatem dla użytkowniczki
 */
export async function copyToClipboard(text, clipboard = globalThis.navigator?.clipboard) {
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    throw new CopyError('Schowek jest niedostępny w tej przeglądarce lub pod tym adresem '
      + '(potrzebny jest localhost albo HTTPS). Otwórz szczegóły, zaznacz tekst i skopiuj ręcznie (Ctrl+C).');
  }
  try {
    await clipboard.writeText(text);
  } catch {
    throw new CopyError('Przeglądarka nie zezwoliła na zapis do schowka. Spróbuj ponownie '
      + 'albo otwórz szczegóły, zaznacz tekst i skopiuj ręcznie (Ctrl+C).');
  }
}
