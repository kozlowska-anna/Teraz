// Szyfrowanie treści (ADR 0004). Wyłącznie Web Crypto, bez zależności.
//
// Klucze:
// - DEK: losowy AES-GCM 256, szyfruje pola z treścią. W pamięci zawsze `extractable: false`.
// - KEK z hasła: PBKDF2-SHA-256 (sól 16 B, PASSWORD_ITERATIONS) → AES-KW, opakowuje DEK.
// - KEK z kodu odzyskiwania: kod to 160 losowych bitów, więc wystarcza HKDF-SHA-256 → AES-KW.
// Na dysku (pęk kluczy, `keyring`) leżą tylko opakowane kopie DEK, sole i parametry — nic, co samo otwiera dane.
//
// Wszystkie bajty w pęku i w zaszyfrowanych polach są zapisane w base64, żeby ten sam kształt dało się wprost
// zapisać w IndexedDB i w kopii JSON.

export const PASSWORD_ITERATIONS = 600000; // próba w Firefoksie 22.11.2026: ok. 0,9 s
export const PIN_ITERATIONS = 100000;
export const KEYRING_VERSION = 1;
export const FIELD_VERSION = 1;
export const PASSWORD_MIN_LENGTH = 10;
const RECOVERY_BYTES = 20; // 160 bitów = 32 znaki base32
const RECOVERY_INFO = 'teraz:recovery:v1';
const AAD_PREFIX = 'teraz:field:v1:';
// Base32 Crockforda: bez I, L, O, U, żeby kod dało się przepisać z kartki bez pomyłek.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** Złe hasło, zły kod odzyskiwania albo zły PIN. Celowo bez rozróżniania przyczyny. */
export class WrongSecretError extends Error {
  constructor(message = 'Nieprawidłowe hasło albo kod.') {
    super(message);
    this.name = 'WrongSecretError';
  }
}

/** Zaszyfrowane pole nie daje się odczytać (uszkodzenie, podmiana albo inny klucz). */
export class DecryptError extends Error {
  constructor(message = 'Nie udało się odszyfrować treści — dane są uszkodzone albo pochodzą z innego klucza.') {
    super(message);
    this.name = 'DecryptError';
  }
}

// --- base64 i base32 -----------------------------------------------------------

export function toBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new DecryptError('Nieprawidłowy zapis base64.');
  }
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function toBase32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of text) {
    const v = B32.indexOf(ch);
    if (v < 0) return null;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

// --- kod odzyskiwania ------------------------------------------------------------

/** Kod do pokazania: 8 grup po 4 znaki, np. „7KQ4-…”. */
export function formatRecoveryCode(bytes) {
  return toBase32(bytes).match(/.{4}/g).join('-');
}

/**
 * Odczyt kodu wpisanego przez człowieka: bez znaczenia wielkość liter, spacje i myślniki;
 * O → 0, I i L → 1 (typowe pomyłki przy przepisywaniu). Zwraca bajty albo null.
 */
export function parseRecoveryCode(text) {
  if (typeof text !== 'string') return null;
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== (RECOVERY_BYTES * 8) / 5) return null;
  const bytes = fromBase32(clean);
  return bytes && bytes.length === RECOVERY_BYTES ? bytes : null;
}

// --- wyprowadzanie kluczy -------------------------------------------------------

const normalizePassword = (p) => String(p).normalize('NFC');

async function passwordKek(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(normalizePassword(password)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

async function recoveryKek(codeBytes, salt) {
  const base = await crypto.subtle.importKey('raw', codeBytes, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode(RECOVERY_INFO) }, base,
    { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']);
}

// Dowód przejścia klucza (6B.3c, projekt-synchronizacja.md): STARY klucz danych opakowany kluczem wyprowadzonym z NOWEGO.
// Publikowany razem z nowym pękiem; inne urządzenie po wpisaniu nowego hasła odpakowuje stary klucz i sprawdza, że
// to jego obecny klucz. Taki dowód umie zrobić tylko ktoś, kto miał oba klucze (serwer — żadnego).
const TRANSITION_INFO = 'teraz:przejscie-klucza:v1';
const TRANSITION_MAC_INFO = 'teraz:przejscie-klucza:podpis:v1';
const KEY_ID_RE = /^[0-9a-f-]{1,64}$/; // jak w envelope.js (identyfikator klucza w kopercie)

/** Klucz z surowego (wyciągalnego, tylko wewnątrz modułu) nowego klucza danych: AES-KW albo HMAC, osobne `info`. */
async function fromNewKey(extractableNew, info, algo, usages) {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', extractableNew));
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  raw.fill(0);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) },
    base, algo, false, usages);
}
const transitionKek = (k) => fromNewKey(k, TRANSITION_INFO, { name: 'AES-KW', length: 256 }, ['wrapKey', 'unwrapKey']);
const transitionMacKey = (k) => fromNewKey(k, TRANSITION_MAC_INFO, { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign', 'verify']);

/** Kanoniczny JSON (klucze posortowane) — podpis nie zależy od kolejności pól. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
/**
 * Treść podpisu przejścia: identyfikatory, CAŁY nowy pęk i opakowany stary klucz (potwierdzenie Codex 6B.3c, uwaga 1 —
 * serwer nie podmieni `keyId`/`to` przy niezmienionym pęku).
 */
const transitionPayload = (t, keyring) => enc.encode(canonicalJson({ from: t.from, to: t.to, prev: t.prev, keyring }));

/** Czy dowód przejścia ma poprawny kształt: {from, to, prev, mac} (prev = 40 B AES-KW, mac = 32 B HMAC, base64). */
export function validateTransition(t) {
  if (!t || typeof t !== 'object' || Object.keys(t).some((k) => !['from', 'to', 'prev', 'mac'].includes(k))) return false;
  if (typeof t.from !== 'string' || !KEY_ID_RE.test(t.from) || typeof t.to !== 'string' || !KEY_ID_RE.test(t.to)
    || t.from === t.to) return false;
  try {
    return typeof t.prev === 'string' && fromBase64(t.prev).length === 40
      && typeof t.mac === 'string' && fromBase64(t.mac).length === 32;
  } catch { return false; }
}

/** Otwarcie pęku hasłem albo kodem — klucz wyciągalny, wyłącznie wewnątrz modułu. */
async function openExtractable(keyring, secret) {
  if (typeof secret?.password === 'string') return unlockWithPassword(keyring, secret.password, { extractable: true });
  if (typeof secret?.recoveryCode === 'string') return unlockWithRecoveryCode(keyring, secret.recoveryCode, { extractable: true });
  throw new WrongSecretError();
}

/** Stary klucz z `prev` i nowy jako nie do wyciągnięcia. */
async function unwrapPrev(fresh, prevWrapped) {
  let oldDek;
  try {
    oldDek = await crypto.subtle.unwrapKey('raw', fromBase64(prevWrapped), await transitionKek(fresh), 'AES-KW', 'AES-GCM',
      false, ['encrypt', 'decrypt']);
  } catch {
    throw new DecryptError('Uszkodzony dowód przejścia klucza.');
  }
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', fresh));
  const dek = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  raw.fill(0);
  return { dek, oldDek };
}

/**
 * Przyjęcie dowodu przejścia z innego urządzenia (6B.3c): otwarcie NOWEGO pęku hasłem albo kodem, sprawdzenie podpisu
 * (identyfikatory, pęk, opakowany stary klucz) i odpakowanie STAREGO klucza. Oba wyniki nie do wyciągnięcia.
 * Rzuca WrongSecretError (złe hasło/kod) albo DecryptError (zły podpis albo uszkodzony dowód).
 */
export async function unlockTransition(keyring, transition, secret) {
  assertKeyring(keyring);
  if (!validateTransition(transition)) throw new DecryptError('Uszkodzony dowód przejścia klucza.');
  const fresh = await openExtractable(keyring, secret);
  const ok = await crypto.subtle.verify('HMAC', await transitionMacKey(fresh), fromBase64(transition.mac),
    transitionPayload(transition, keyring));
  if (!ok) throw new DecryptError('Podpis przejścia klucza się nie zgadza.');
  return unwrapPrev(fresh, transition.prev);
}

async function unwrapDek(wrapped, kek, extractable) {
  try {
    return await crypto.subtle.unwrapKey('raw', fromBase64(wrapped), kek, 'AES-KW', 'AES-GCM', extractable,
      ['encrypt', 'decrypt']);
  } catch (err) {
    if (err instanceof DecryptError) throw err;
    throw new WrongSecretError();
  }
}

const random = (n) => crypto.getRandomValues(new Uint8Array(n));

async function wrapWithPassword(dek, password, iterations) {
  const salt = random(16);
  const kek = await passwordKek(password, salt, iterations);
  return { salt: toBase64(salt), iterations, wrapped: toBase64(await crypto.subtle.wrapKey('raw', dek, kek, 'AES-KW')) };
}

async function wrapWithRecovery(dek) {
  const code = random(RECOVERY_BYTES);
  const salt = random(16);
  const kek = await recoveryKek(code, salt);
  return {
    entry: { salt: toBase64(salt), wrapped: toBase64(await crypto.subtle.wrapKey('raw', dek, kek, 'AES-KW')) },
    code: formatRecoveryCode(code),
  };
}

export function checkPassword(password) {
  if (typeof password !== 'string' || [...normalizePassword(password)].length < PASSWORD_MIN_LENGTH) {
    return `Hasło musi mieć co najmniej ${PASSWORD_MIN_LENGTH} znaków.`;
  }
  return null;
}

// --- pęk kluczy -------------------------------------------------------------------

/**
 * Nowy pęk kluczy przy włączaniu szyfrowania.
 * @returns {Promise<{keyring: object, dek: CryptoKey, recoveryCode: string}>} `recoveryCode` pokazujemy raz
 *   i nigdzie nie zapisujemy.
 */
export async function createKeyring(password, { iterations = PASSWORD_ITERATIONS, now = new Date() } = {}) {
  const problem = checkPassword(password);
  if (problem) throw new Error(problem);
  const raw = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const pw = await wrapWithPassword(raw, password, iterations);
  const rec = await wrapWithRecovery(raw);
  const keyring = {
    version: KEYRING_VERSION,
    createdAt: now.toISOString(),
    password: { kdf: 'PBKDF2-SHA-256', ...pw },
    recovery: { kdf: 'HKDF-SHA-256', ...rec.entry },
  };
  // W pamięci zostaje wyłącznie wersja nie do wyciągnięcia.
  const dek = await unwrapDek(pw.wrapped, await passwordKek(password, fromBase64(pw.salt), iterations), false);
  return { keyring, dek, recoveryCode: rec.code };
}

/** Lista problemów z kształtem pęku (pusta = poprawny). Nie sprawdza hasła. */
export function validateKeyring(k) {
  const e = [];
  const b64 = (v, bytes) => {
    try { return fromBase64(v).length === bytes; } catch { return false; }
  };
  if (!k || typeof k !== 'object') return ['Brak danych klucza.'];
  if (k.version !== KEYRING_VERSION) e.push('Nieznana wersja klucza.');
  const p = k.password;
  if (!p || p.kdf !== 'PBKDF2-SHA-256' || !b64(p.salt, 16) || !b64(p.wrapped, 40)
    || !Number.isInteger(p.iterations) || p.iterations < 100000 || p.iterations > 10000000) {
    e.push('Uszkodzony klucz hasła.');
  }
  const r = k.recovery;
  if (!r || r.kdf !== 'HKDF-SHA-256' || !b64(r.salt, 16) || !b64(r.wrapped, 40)) e.push('Uszkodzony klucz odzyskiwania.');
  return e;
}

function assertKeyring(k) {
  const problems = validateKeyring(k);
  if (problems.length) throw new DecryptError(problems.join(' '));
}

/** Odblokowanie hasłem. Rzuca WrongSecretError. */
export async function unlockWithPassword(keyring, password, { extractable = false } = {}) {
  assertKeyring(keyring);
  const p = keyring.password;
  return unwrapDek(p.wrapped, await passwordKek(password, fromBase64(p.salt), p.iterations), extractable);
}

/** Odblokowanie kodem odzyskiwania. Rzuca WrongSecretError (także dla kodu w złym formacie). */
export async function unlockWithRecoveryCode(keyring, code, { extractable = false } = {}) {
  assertKeyring(keyring);
  const bytes = parseRecoveryCode(code);
  if (!bytes) throw new WrongSecretError();
  return unwrapDek(keyring.recovery.wrapped, await recoveryKek(bytes, fromBase64(keyring.recovery.salt)), extractable);
}

/**
 * Nowe hasło (po starym haśle albo po kodzie odzyskiwania). DEK się nie zmienia, więc dane nie są przeszyfrowywane.
 * @param {{password?: string, recoveryCode?: string}} proof
 */
export async function changePassword(keyring, proof, newPassword, { iterations = PASSWORD_ITERATIONS } = {}) {
  const problem = checkPassword(newPassword);
  if (problem) throw new Error(problem);
  const raw = await unlockForRewrap(keyring, proof);
  return { ...keyring, password: { kdf: 'PBKDF2-SHA-256', ...(await wrapWithPassword(raw, newPassword, iterations)) } };
}

/** Nowy kod odzyskiwania; stary przestaje działać. */
export async function renewRecoveryCode(keyring, proof) {
  const raw = await unlockForRewrap(keyring, proof);
  const rec = await wrapWithRecovery(raw);
  return { keyring: { ...keyring, recovery: { kdf: 'HKDF-SHA-256', ...rec.entry } }, recoveryCode: rec.code };
}

/**
 * Wymiana klucza danych (docs/projekt-zaszyfrowane-kopie.md, D3, krok 4e): NOWY klucz danych, opakowany NOWYM hasłem
 * i NOWYM kodem odzyskiwania. Stare hasło ani stary kod (ani stara kopia zapasowa z dawnym pękiem) nie otworzą
 * niczego, co zostanie zaszyfrowane nowym kluczem.
 * Stary klucz jest dodatkowo opakowany tymi samymi NOWYMI kluczami (`previous`) — dzięki temu przerwaną wymianę
 * (zamknięta karta) da się dokończyć po odblokowaniu nowym hasłem albo nowym kodem. Po zakończeniu `previous` znika.
 * Kod odzyskiwania musi być nowy, bo starego aplikacja nie zna (pokazuje go tylko raz).
 * @param {{password?: string, recoveryCode?: string}} proof dowód dla OBECNEGO pęku
 * @returns {Promise<{keyring: object, previous: {password: string, recovery: string}, dek: CryptoKey,
 *   oldDek: CryptoKey, recoveryCode: string, transitionPrev: string, transition?: object}>} transitionPrev — stary
 *   klucz opakowany nowym; transition — podpisany dowód przejścia {from, to, prev, mac} (gdy podano fromKeyId/toKeyId;
 *   dla innych urządzeń, 6B.3c)
 */
export async function rotateKeyring(keyring, proof, newPassword, {
  iterations = PASSWORD_ITERATIONS, now = new Date(), fromKeyId, toKeyId,
} = {}) {
  const problem = checkPassword(newPassword);
  if (problem) throw new Error(problem);
  const oldRaw = await unlockForRewrap(keyring, proof);
  const newRaw = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const salt = random(16);
  const kek = await passwordKek(newPassword, salt, iterations);
  const code = random(RECOVERY_BYTES);
  const rsalt = random(16);
  const rkek = await recoveryKek(code, rsalt);
  const wrap = async (key, by) => toBase64(await crypto.subtle.wrapKey('raw', key, by, 'AES-KW'));
  const next = {
    version: KEYRING_VERSION,
    createdAt: now.toISOString(),
    password: { kdf: 'PBKDF2-SHA-256', salt: toBase64(salt), iterations, wrapped: await wrap(newRaw, kek) },
    recovery: { kdf: 'HKDF-SHA-256', salt: toBase64(rsalt), wrapped: await wrap(newRaw, rkek) },
  };
  const previous = { password: await wrap(oldRaw, kek), recovery: await wrap(oldRaw, rkek) };
  const transitionPrev = await wrap(oldRaw, await transitionKek(newRaw));
  // Podpis przejścia (gdy znane są identyfikatory kluczy): ten sam klucz z nowego klucza danych podpisuje całość.
  let transition;
  if (fromKeyId !== undefined && toKeyId !== undefined) {
    transition = { from: fromKeyId, to: toKeyId, prev: transitionPrev };
    transition.mac = toBase64(new Uint8Array(await crypto.subtle.sign('HMAC', await transitionMacKey(newRaw),
      transitionPayload(transition, next))));
  }
  // W pamięci zostają wyłącznie wersje nie do wyciągnięcia.
  const dek = await unwrapDek(next.password.wrapped, kek, false);
  const oldDek = await unwrapDek(previous.password, kek, false);
  return { keyring: next, previous, dek, oldDek, recoveryCode: formatRecoveryCode(code), transitionPrev, transition };
}

/**
 * Czy `previous` (stary klucz w trakcie wymiany) ma poprawny kształt: {password, recovery} (wymiana na tym urządzeniu)
 * albo {viaNew} (przyjęcie zmiany klucza z innego urządzenia, 6B.3c — stary klucz opakowany nowym).
 */
export function validatePrevious(previous) {
  const b64 = (v) => {
    try { return fromBase64(v).length === 40; } catch { return false; }
  };
  if (!previous || typeof previous !== 'object') return false;
  if (previous.viaNew !== undefined) return b64(previous.viaNew) && previous.password === undefined && previous.recovery === undefined;
  return b64(previous.password) && b64(previous.recovery);
}

/**
 * Odblokowanie w trakcie wymiany klucza: nowy i stary klucz z JEDNEGO wyprowadzenia (hasło albo kod).
 * Rzuca WrongSecretError (złe hasło/kod) albo DecryptError (uszkodzony pęk).
 */
export async function unlockRotating(keyring, previous, secret) {
  assertKeyring(keyring);
  if (!validatePrevious(previous)) throw new DecryptError('Uszkodzony poprzedni klucz.');
  // Przyjęta zmiana klucza (6B.3c): podpis sprawdzony przy przyjęciu, wiersz jest lokalny — wystarczy odpakowanie.
  if (previous.viaNew !== undefined) return unwrapPrev(await openExtractable(keyring, secret), previous.viaNew);
  let kek;
  let which;
  if (typeof secret?.password === 'string') {
    which = 'password';
    kek = await passwordKek(secret.password, fromBase64(keyring.password.salt), keyring.password.iterations);
  } else if (typeof secret?.recoveryCode === 'string') {
    which = 'recovery';
    const bytes = parseRecoveryCode(secret.recoveryCode);
    if (!bytes) throw new WrongSecretError();
    kek = await recoveryKek(bytes, fromBase64(keyring.recovery.salt));
  } else {
    throw new WrongSecretError();
  }
  const dek = await unwrapDek(keyring[which].wrapped, kek, false);
  const oldDek = await unwrapDek(previous[which], kek, false);
  return { dek, oldDek };
}

function unlockForRewrap(keyring, proof) {
  // Opakowanie wymaga klucza wyciągalnego; istnieje tylko w tej funkcji i nie wychodzi z modułu.
  if (typeof proof?.password === 'string') return unlockWithPassword(keyring, proof.password, { extractable: true });
  if (typeof proof?.recoveryCode === 'string') return unlockWithRecoveryCode(keyring, proof.recoveryCode, { extractable: true });
  throw new WrongSecretError();
}

// --- pola -------------------------------------------------------------------------

// Dane dodatkowe wiążą szyfrogram z nazwą pola (tytuł nie podmieni się w opis), ale nie z rekordem: kolejne
// wystąpienie serii kopiuje zaszyfrowaną treść poprzednika bez odszyfrowania (ADR 0004).
const aad = (field) => enc.encode(AAD_PREFIX + field);

/** Szyfruje tekst (albo null) do postaci {v, iv, ct}. Każde wywołanie ma nowy, losowy IV. */
export async function encryptField(dek, field, text) {
  if (text !== null && typeof text !== 'string') throw new TypeError('Szyfrować można tylko tekst albo null.');
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(field) }, dek,
    enc.encode(JSON.stringify(text)));
  return { v: FIELD_VERSION, iv: toBase64(iv), ct: toBase64(ct) };
}

/** Odszyfrowuje pole; rzuca DecryptError przy uszkodzeniu, podmianie albo innym kluczu. */
export async function decryptField(dek, field, box) {
  if (!box || box.v !== FIELD_VERSION || typeof box.iv !== 'string' || typeof box.ct !== 'string') throw new DecryptError();
  let plain;
  try {
    const iv = fromBase64(box.iv);
    if (iv.length !== 12) throw new DecryptError();
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(field) }, dek, fromBase64(box.ct));
  } catch {
    throw new DecryptError();
  }
  let value;
  try { value = JSON.parse(dec.decode(plain)); } catch { throw new DecryptError(); }
  if (value !== null && typeof value !== 'string') throw new DecryptError();
  return value;
}

// --- bloki (cała kopia zapasowa, format 3) ----------------------------------------

// Osobna przestrzeń danych dodatkowych niż pola: szyfrogram pola nie da się podać jako bloku i odwrotnie.
const BLOB_AAD_PREFIX = 'teraz:blob:v1:';
const blobAad = (context) => enc.encode(BLOB_AAD_PREFIX + context);

/**
 * Szyfruje dowolny tekst jako jeden blok {v, iv, ct}. `context` trafia do danych dodatkowych (AAD) —
 * np. nagłówek kopii, którego podmiana ma psuć odszyfrowanie. Każde wywołanie ma nowy, losowy IV.
 */
export async function encryptBlob(dek, context, text) {
  if (typeof text !== 'string' || typeof context !== 'string') throw new TypeError('Blok i kontekst muszą być tekstem.');
  const iv = random(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: blobAad(context) }, dek, enc.encode(text));
  return { v: FIELD_VERSION, iv: toBase64(iv), ct: toBase64(ct) };
}

/** Odszyfrowuje blok; rzuca DecryptError przy uszkodzeniu, innym kontekście albo innym kluczu. */
export async function decryptBlob(dek, context, box) {
  if (!box || box.v !== FIELD_VERSION || typeof box.iv !== 'string' || typeof box.ct !== 'string'
    || typeof context !== 'string') {
    throw new DecryptError();
  }
  try {
    const iv = fromBase64(box.iv);
    if (iv.length !== 12) throw new DecryptError();
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: blobAad(context) }, dek,
      fromBase64(box.ct));
    return dec.decode(plain);
  } catch {
    throw new DecryptError();
  }
}

// --- PIN ----------------------------------------------------------------------------

export function checkPin(pin) {
  return typeof pin === 'string' && /^[0-9]{4,8}$/.test(pin) ? null : 'PIN to od 4 do 8 cyfr.';
}

async function pinBits(pin, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}

/** Zapis PIN-u: tylko skrót. PIN nie otwiera danych, odsłania jedynie ekran w trakcie sesji (ADR 0004). */
export async function hashPin(pin, { iterations = PIN_ITERATIONS } = {}) {
  const problem = checkPin(pin);
  if (problem) throw new Error(problem);
  const salt = random(16);
  return { salt: toBase64(salt), iterations, hash: toBase64(await pinBits(pin, salt, iterations)) };
}

export async function verifyPin(record, pin) {
  if (checkPin(pin) || !record) return false;
  const got = await pinBits(pin, fromBase64(record.salt), record.iterations);
  const want = fromBase64(record.hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}
