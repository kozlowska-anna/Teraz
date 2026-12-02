// Stabilne identyfikatory przypomnień.
//
// UUIDv7 (RFC 9562): 48 bitów czasu w ms + losowość z crypto.getRandomValues.
// Dlaczego v7, a nie v4: identyfikatory tworzone offline na kilku urządzeniach
// nie kolidują (losowość), a przy tym sortują się wg czasu utworzenia, co
// ułatwia debugowanie i przyrostową synchronizację.

/**
 * @param {number} [nowMs] czas w milisekundach (do testów)
 * @returns {string} UUIDv7 w zapisie kanonicznym, małe litery
 */
export function uuidv7(nowMs = Date.now()) {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);

  let t = Math.floor(nowMs);
  for (let i = 5; i >= 0; i--) {
    b[i] = t % 256;
    t = Math.floor(t / 256);
  }
  b[6] = (b[6] & 0x0f) | 0x70; // wersja 7
  b[8] = (b[8] & 0x3f) | 0x80; // wariant RFC

  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Domena skrótu dla identyfikatora następcy — wersjonowana, żeby zmiana zasady nie dała kolizji.
 * v2 (Codex, 4. przegląd, uwaga 1): skrót obejmuje też serię. W v1 ten sam rekord ustawiony ponownie
 * jako początek NOWEJ serii dawał tego samego następcę co w starej serii — i nadpisywał jej rekord.
 */
export const SUCCESSOR_ID_DOMAIN = 'teraz:occurrence-successor:v2';

/** Bajty UUID w zapisie kanonicznym. */
function uuidBytes(uuid) {
  if (typeof uuid !== 'string' || !UUID_RE.test(uuid)) throw new TypeError(`Niepoprawny identyfikator: ${uuid}`);
  const hex = uuid.replace(/-/g, '');
  return Uint8Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

/**
 * Identyfikator następnego wystąpienia serii, WYPROWADZONY z serii i poprzednika
 * (docs/projekt-zadania-cykliczne.md, sekcja 2): UUID z SHA-256(domena + 16 bajtów UUID serii
 * + 16 bajtów UUID poprzednika), wersja 8 (RFC 9562, „własny”), wariant RFC. To samo wykonanie w tej samej
 * serii zawsze daje tego samego następcę — niezależnie od daty, urządzenia i trybu serii; ten sam rekord
 * w innej serii daje innego. Asynchroniczne (Web Crypto), więc liczone PRZED transakcją.
 * @param {string} seriesId
 * @param {string} predecessorId
 * @returns {Promise<string>}
 */
export async function successorId(seriesId, predecessorId) {
  const domain = new TextEncoder().encode(SUCCESSOR_ID_DOMAIN);
  const input = new Uint8Array(domain.length + 32);
  input.set(domain, 0);
  input.set(uuidBytes(seriesId), domain.length);
  input.set(uuidBytes(predecessorId), domain.length + 16);
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; // wersja 8
  b[8] = (b[8] & 0x3f) | 0x80; // wariant RFC
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
