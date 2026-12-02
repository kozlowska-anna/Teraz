// Adresy widoków (część „#…” adresu). Dzięki nim działa przycisk „Wstecz”
// przeglądarki i gest wstecz na telefonie.
//   ""            → lista
//   "#/p/<uuid>"  → szczegóły przypomnienia
//   "#/ustawienia" → ustawienia (sekcja J)
// Każdy inny adres traktujemy jak listę.

import { UUID_RE } from './ids.js';

export const SETTINGS_HASH = '#/ustawienia';

export function parseRoute(hash) {
  if (hash === SETTINGS_HASH) return { view: 'settings' };
  const m = /^#\/p\/([^/]+)$/.exec(typeof hash === 'string' ? hash : '');
  return m && UUID_RE.test(m[1]) ? { view: 'detail', id: m[1] } : { view: 'list' };
}

export function detailHash(id) {
  return `#/p/${id}`;
}
