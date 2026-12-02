// „Koperty” synchronizacji (etap 6B.2, docs/projekt-synchronizacja.md, D2): to, co widzi serwer CouchDB.
// Czyste funkcje (Web Crypto), bez bazy i bez sieci.
//
// Dokument na serwerze:  { _id, v, k, iv, ct }   (v2, 6B.3c: `k` = keyId klucza, którym zaszyfrowano)
// - `_id`  = HMAC-SHA256(kluczId, `${typ}:${id}`) → 32 znaki szesnastkowe. Serwer nie widzi ani identyfikatora
//            (UUIDv7 zawiera czas utworzenia), ani typu rekordu (przypomnienie / kategoria / seria).
// - `ct`   = AES-GCM(kluczDanych, JSON {t: typ, r: rekord} + wypełnienie do wielokrotności 256 B),
//            AAD = `teraz:koperta:v2:${_id}:${k}` — treści nie da się przenieść do innej koperty ani przypisać
//            innemu kluczowi. `k` pozwala po zmianie klucza rozpoznać starą kopertę jako NIEAKTUALNĄ, a nie uszkodzoną
//            (keyId serwer i tak widzi w dokumencie pęku — nic nowego nie ujawnia).
// - Przybliżony rozmiar, liczba kopert i chwile zmian pozostają widoczne (model zagrożeń, D2).
//
// Klucz identyfikatorów jest WYPROWADZANY z klucza danych, a nie przechowywany: AES-GCM(DEK, IV = 12 zer,
// stała etykieta) daje zawsze ten sam wynik dla tego samego DEK. Szyfrogram GCM to etykieta XOR strumień klucza
// AES-CTR (AES jako funkcja pseudolosowa), więc bierzemy pierwsze 32 bajty szyfrogramu — etykieta MUSI mieć
// co najmniej 32 bajty, inaczej do materiału wpadłyby bajty znacznika GCM (błąd v1: etykieta 30 B, uwaga 9
// przeglądu Codex 6B). Każde urządzenie ze wspólnym kluczem (6B.1) liczy go samo; bez DEK nie da się go odtworzyć.
// Zerowy IV jest używany wyłącznie tutaj i ten szyfrogram nigdy nie jest zapisywany ani wysyłany; zwykłe
// szyfrowanie używa losowych IV (szansa zderzenia z zerowym IV pomijalna, 2^-96).
// Wymiana klucza (krok 4e) zmienia DEK → zmienia też wszystkie `_id` (cała zawartość wysyłana na nowo).

import { toBase64, fromBase64, DecryptError, FIELD_VERSION } from './crypto.js';

export const ENVELOPE_VERSION = 2;
export const ENVELOPE_TYPES = Object.freeze(['reminder', 'category', 'series']);
const PAD = 256;
const ID_KEY_LABEL = 'teraz:klucz-identyfikatorow:v2:hmac-sha256'; // ≥ 32 bajty (patrz opis wyżej)
const AAD_PREFIX = 'teraz:koperta:v2:';
const ID_RE = /^[0-9a-f]{32}$/;
/** Najdłuższy przyjmowany szyfrogram koperty (base64), sprawdzany PRZED dekodowaniem (uwaga 6). */
export const MAX_ENVELOPE_CT = 512 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** Klucz HMAC do identyfikatorów kopert, wyprowadzony deterministycznie z klucza danych (patrz opis wyżej). */
export async function deriveIdKey(dek) {
  const label = enc.encode(ID_KEY_LABEL);
  if (label.length < 32) throw new Error('Etykieta klucza identyfikatorów za krótka.');
  const material = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: new Uint8Array(12) }, dek, label,
  )).slice(0, 32); // 32 bajty strumienia klucza (etykieta ≥ 32 B, więc bez bajtów znacznika GCM)
  return crypto.subtle.importKey('raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/** `_id` koperty: 128 bitów HMAC z typu i identyfikatora, szesnastkowo. */
export async function envelopeId(idKey, type, id) {
  if (!ENVELOPE_TYPES.includes(type)) throw new TypeError(`Nieznany typ rekordu: ${type}`);
  if (typeof id !== 'string' || !id) throw new TypeError('Brak identyfikatora rekordu.');
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', idKey, enc.encode(`${type}:${id}`)));
  return [...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const aad = (id, keyId) => enc.encode(`${AAD_PREFIX}${id}:${keyId}`);
const KEY_ID_RE = /^[0-9a-f-]{1,64}$/;

/**
 * Zapieczętowanie rekordu w kopertę. `record` musi mieć `id`. Wynik: dokument dla CouchDB (bez `_rev`).
 * @returns {Promise<{_id: string, v: number, iv: string, ct: string}>}
 */
export async function sealEnvelope(dek, idKey, type, record, keyId) {
  if (typeof keyId !== 'string' || !KEY_ID_RE.test(keyId)) throw new TypeError('Brak identyfikatora klucza koperty.');
  const _id = await envelopeId(idKey, type, record?.id);
  const json = JSON.stringify({ t: type, r: record });
  const bytes = enc.encode(json);
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / PAD) * PAD).fill(0x20); // spacje — JSON je pomija
  padded.set(bytes);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(_id, keyId) }, dek, padded);
  return { _id, v: ENVELOPE_VERSION, k: keyId, iv: toBase64(iv), ct: toBase64(ct) };
}

/**
 * Otwarcie koperty z serwera. Sprawdza kształt, AAD (`_id`), typ i zgodność `_id` z identyfikatorem w środku
 * (koperta nie może udawać innego rekordu). Pełną walidację rekordu robi magazyn przy zapisie (6B.3).
 * Rzuca DecryptError przy uszkodzeniu, podmianie albo obcym kluczu.
 * @returns {Promise<{type: string, record: object}>}
 */
export async function openEnvelope(dek, idKey, doc) {
  const allowed = new Set(['_id', '_rev', 'v', 'k', 'iv', 'ct', '_conflicts', '_revisions', '_deleted']);
  if (!doc || typeof doc !== 'object' || Object.keys(doc).some((k) => !allowed.has(k))
    || !ID_RE.test(doc._id ?? '') || doc.v !== ENVELOPE_VERSION
    || typeof doc.k !== 'string' || !KEY_ID_RE.test(doc.k)
    || typeof doc.iv !== 'string' || doc.iv.length !== 16
    || typeof doc.ct !== 'string' || doc.ct.length > MAX_ENVELOPE_CT) {
    throw new DecryptError('Uszkodzona koperta synchronizacji.');
  }
  let parsed;
  try {
    const iv = fromBase64(doc.iv);
    if (iv.length !== 12) throw new DecryptError();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(doc._id, doc.k) }, dek, fromBase64(doc.ct));
    parsed = JSON.parse(dec.decode(plain));
  } catch {
    throw new DecryptError('Nie udało się otworzyć koperty — uszkodzona, podmieniona albo z innego klucza.');
  }
  if (!parsed || !ENVELOPE_TYPES.includes(parsed.t) || !parsed.r || typeof parsed.r !== 'object') {
    throw new DecryptError('Nieprawidłowa zawartość koperty.');
  }
  if (await envelopeId(idKey, parsed.t, parsed.r.id) !== doc._id) {
    throw new DecryptError('Koperta nie pasuje do swojego identyfikatora.');
  }
  return { type: parsed.t, record: parsed.r, keyId: doc.k };
}

/** Czy dwa klucze danych (nie do wyciągnięcia) są tym samym kluczem — porównanie wyprowadzonych kluczy HMAC. */
export async function sameKey(a, b) {
  const tag = async (key) => new Uint8Array(await crypto.subtle.sign('HMAC', await deriveIdKey(key), enc.encode('teraz:porownanie-kluczy')));
  const [x, y] = await Promise.all([tag(a), tag(b)]);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

// --- Dokument pęku kluczy (D1): dociera do pozostałych urządzeń przy zmianie hasła ---------------------------

/** Stały `_id` dokumentu pęku kluczy (jeden na bazę). Treść jak w zaszyfrowanej kopii: nic nie otwiera danych bez hasła. */
export const KEYRING_DOC_ID = 'teraz-pek-kluczy';

/**
 * Dokument pęku kluczy z wiersza szyfrowania. Po zmianie klucza (6B.3c) z dowodem przejścia `transition`
 * ({from, to, prev}: stary klucz opakowany nowym) — inne urządzenia po wpisaniu nowego hasła sprawdzają nim, że nowy
 * pęk pochodzi od ich obecnego klucza.
 */
export function keyringDoc(row) {
  const doc = { _id: KEYRING_DOC_ID, v: FIELD_VERSION, keyId: row.keyId, keyring: row.keyring };
  if (row.transition && row.transition.to === row.keyId) doc.transition = row.transition;
  return doc;
}
