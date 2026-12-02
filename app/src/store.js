// Lokalny magazyn danych na IndexedDB.
//
// Reszta aplikacji rozmawia wyłącznie z tym modułem — nie z IndexedDB.
// Dzięki temu silnik zapisu (np. SQLite w opakowaniu natywnym albo baza
// z wbudowaną replikacją) można później wymienić bez ruszania interfejsu.

import {
  createReminder, validateReminder, applyReschedule, applyUndo, applyEdit, applyDelete, applyRestore,
  focusList, rankBetween, rebalanceRanks, ranksAreHealthy, RankError, isValidRank,
  applyComplete, applyReopen, applyRecomplete, upgradeReminderV1ToV2, todayLocal, sameDue, EditConflictError,
  EDIT_CONFLICT_MESSAGE,
} from './model.js';
import { validateDataset, buildVerifiedEncryptedBackup, decryptEnvelope } from './backup.js';
import {
  createSyncEngine, canonical, KeyRotatedError, KeyMismatchError, ConflictChangedError, KeyringUpdatedError, keyringMacOf,
  beatsKeyring,
} from './sync.js';
import { sameKey, deriveIdKey } from './envelope.js';
import { nextAfterCompletion, validateRule, REPEAT_MODES } from './recurrence.js';
import { uuidv7, successorId } from './ids.js';
import {
  createKeyring, unlockWithPassword as openKeyring, unlockWithRecoveryCode as openKeyringWithCode,
  changePassword as rewrapPassword, encryptField, decryptField, validateKeyring,
  hashPin, verifyPin, checkPin, rotateKeyring, unlockRotating, validatePrevious, DecryptError, WrongSecretError,
  unlockTransition, validateTransition, encryptBlob, decryptBlob, toBase64,
} from './crypto.js';

export { KeyRotatedError, KeyMismatchError, ConflictChangedError, KeyringUpdatedError };

export const DEFAULT_DB_NAME = 'teraz';
/**
 * Wersja bazy IndexedDB, której oczekuje ta wersja aplikacji: 1 — przypomnienia; 2 — także serie zadań cyklicznych
 * (magazyn `series`); 3 — możliwa zaszyfrowana treść (ADR 0004). Wersja 3 nie zmienia magazynów ani rekordów —
 * istnieje po to, żeby karta ze starszym kodem (który nie zna szyfrowania) nie mogła zapisać jawnej treści
 * do zaszyfrowanej bazy: przy aktualizacji dostaje `versionchange` i przestaje zapisywać.
 * Format kopii ma własną wersję (backup.js); do wersji 2 obie numeracje szły razem.
 */
export const DB_VERSION = 3;

/**
 * Czy aktualizacja z tej wersji bazy wymaga potwierdzenia (i kopii) na ekranie aktualizacji.
 * Tylko 1 → 2 zmienia rekordy; 2 → 3 nie rusza danych, więc dzieje się bez pytania.
 */
export function upgradeNeedsConsent(fromVersion) {
  return fromVersion > 0 && fromVersion < 2;
}

/** Zaszyfrowana baza jest zablokowana — potrzebne hasło (albo kod odzyskiwania). */
export class LockedError extends Error {
  constructor() {
    super('Teraz jest zablokowane — odblokuj je hasłem.');
    this.name = 'LockedError';
  }
}

/** Szyfrowanie włączono, wyłączono albo zmieniono w innej karcie — ta karta nie może już bezpiecznie zapisywać. */
export class EncryptionChangedError extends Error {
  constructor() {
    super('Szyfrowanie zmieniło się w innej karcie. Nic nie zostało zapisane — przeładuj stronę.');
    this.name = 'EncryptionChangedError';
  }
}

/** Wiersz szyfrowania w bazie jest uszkodzony albo nieznany — nic nie zapisujemy, żeby nie zgubić ochrony ani danych. */
export class EncryptionCorruptError extends Error {
  constructor() {
    super('Dane szyfrowania w tej przeglądarce są uszkodzone albo pochodzą z nieznanej wersji Teraz. '
      + 'Nic nie zostało zmienione.');
    this.name = 'EncryptionCorruptError';
  }
}

/** Trwa przerwana wymiana klucza (krok 4e) — najpierw trzeba ją dokończyć (odblokowanie hasłem). */
export class RekeyPendingError extends Error {
  constructor() {
    super('Najpierw musi się zakończyć wymiana klucza — przeładuj stronę i odblokuj Teraz nowym hasłem. '
      + 'Nic nie zostało zmienione.');
    this.name = 'RekeyPendingError';
  }
}

/**
 * Jawny eksport przy włączonym szyfrowaniu bez hasła (projekt-zaszyfrowane-kopie.md, D6): jawny plik wymaga
 * podania hasła; zwykła kopia jest wtedy zaszyfrowana (exportEncryptedBackup).
 */
export class PlainExportBlockedError extends Error {
  constructor() {
    super('Przy włączonym szyfrowaniu kopia jawna wymaga podania hasła. Żaden plik nie został zapisany.');
    this.name = 'PlainExportBlockedError';
  }
}

/**
 * Klucz wiersza szyfrowania w `meta`: {key, keyId, token, state: 'migrating'|'on'|'disabling', keyring}.
 * keyId — tożsamość klucza treści (stała od włączenia do wyłączenia); token — NOWY przy każdym zapisie wiersza
 * (zmiana stanu, hasła, kodu). Transakcje porównują oba: karta, która zna starszą postać wiersza, nic nie zapisze.
 */
const ENCRYPTION_KEY = 'encryption';
/**
 * Wiersz blokady ekranu w `meta`: {key, keyId, pin: {salt, iterations, hash} | null, autoLockMinutes, lockOnHide}.
 * Osobno od wiersza szyfrowania, żeby zmiana PIN-u czy czasu blokady nie unieważniała innych kart. Należy do klucza
 * `keyId`; wiersz innego klucza albo uszkodzony = brak PIN-u i ustawienia domyślne (odblokowanie tylko hasłem —
 * nigdy słabiej). PIN nie otwiera danych: odsłania ekran, gdy klucz jest już w pamięci (ADR 0004, „PIN i blokada”).
 */
const LOCK_KEY = 'lock';
// Ustawienia synchronizacji (6B.5): adres serwera, konto urządzenia i hasło ZASZYFROWANE kluczem danych. Tylko na tym
// urządzeniu — kopie zapasowe biorą wyłącznie sprawy, kategorie, serie i pęk kluczy.
const SYNC_KEY = 'sync';
const SYNC_PASS_CONTEXT = 'teraz:sync-haslo:v1';
/**
 * Ustawienia aplikacji (sekcja J, 1.12.2026): które funkcje są włączone — tylko na tym urządzeniu, bez synchronizacji
 * i (decyzja użytkowniczki 1.12.2026) na razie bez kopii zapasowej. Same przełączniki, bez treści spraw — jawnie.
 * Brak wiersza = ustawienia domyślne.
 */
const APP_SETTINGS_KEY = 'app-settings';
export const APP_SETTINGS_DEFAULTS = Object.freeze({ focus: true });
const SYNC_DB_RE = /^[a-z][a-z0-9_$()+-]{0,127}$/;
const SYNC_USER_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Adres bazy na serwerze synchronizacji (D3): wyłącznie `https://<host>.ts.net/<baza>` — HTTPS, sieć Tailscale, bez
 * danych logowania, parametrów i portu innego niż domyślny. Zwraca {ok, url} (postać kanoniczna) albo {ok:false, error}.
 */
export function validateSyncUrl(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return { ok: false, error: 'To nie jest poprawny adres.' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'Adres musi zaczynać się od https://.' };
  const host = u.hostname.toLowerCase();
  if (!/^([a-z0-9-]+\.)+ts\.net$/.test(host) || host.split('.').length < 3) {
    return { ok: false, error: 'Dozwolony jest tylko serwer w Twojej sieci Tailscale (adres kończący się na .ts.net).' };
  }
  if (u.username || u.password) return { ok: false, error: 'Nazwy i hasła nie wpisuje się w adres — są osobne pola.' };
  if (u.port || u.search || u.hash) return { ok: false, error: 'Adres nie może mieć portu, parametrów ani #.' };
  const db = u.pathname.replace(/^\/+|\/+$/g, '');
  if (!SYNC_DB_RE.test(db)) return { ok: false, error: 'Na końcu adresu potrzebna jest nazwa bazy, np. …ts.net/teraz.' };
  return { ok: true, url: `https://${host}/${db}` };
}
export const AUTO_LOCK_CHOICES = [1, 5, 15, 30];
export const AUTO_LOCK_DEFAULT = 5;
export const PIN_ATTEMPTS = 5;
export const PASSWORD_AFTER_MS = 8 * 60 * 60 * 1000;

/** Ekran jest zablokowany — odblokuj PIN-em (albo hasłem). */
export class ScreenLockedError extends Error {
  constructor() {
    super('Teraz jest zablokowane — odblokuj je PIN-em.');
    this.name = 'ScreenLockedError';
  }
}

function lockRowProblems(row) {
  const e = [];
  if (!row || typeof row !== 'object') return ['brak danych'];
  if (row.key !== LOCK_KEY || typeof row.keyId !== 'string') e.push('zły wiersz');
  if (!AUTO_LOCK_CHOICES.includes(row.autoLockMinutes)) e.push('zły czas blokady');
  if (typeof row.lockOnHide !== 'boolean') e.push('złe ustawienie blokady przy ukryciu');
  const pin = row.pin;
  if (pin !== null && (!pin || typeof pin.salt !== 'string' || typeof pin.hash !== 'string'
    || !Number.isInteger(pin.iterations) || pin.iterations < 10000)) e.push('zły PIN');
  return e;
}
// 'rekeying' — wymiana klucza danych (krok 4e): treść przechodzi ze starego klucza na nowy; wiersz ma `previous`.
const ENCRYPTION_STATES = new Set(['migrating', 'on', 'disabling', 'rekeying']);

/** Błędy wiersza szyfrowania (pusta lista = poprawny). Nieznany stan nigdy nie oznacza „wyłączania”. */
function encryptionRowProblems(row) {
  if (!row || typeof row !== 'object') return ['brak danych'];
  const e = [];
  if (row.key !== ENCRYPTION_KEY) e.push('zły klucz wiersza');
  if (typeof row.keyId !== 'string' || row.keyId.length === 0) e.push('brak identyfikatora klucza');
  if (typeof row.token !== 'string' || row.token.length === 0) e.push('brak znacznika zmiany');
  if (!ENCRYPTION_STATES.has(row.state)) e.push(`nieznany stan: ${String(row.state)}`);
  e.push(...validateKeyring(row.keyring));
  // Stary klucz istnieje wyłącznie w trakcie wymiany; poza nią jego obecność to uszkodzenie, nie „ciche” przejście.
  if (row.state === 'rekeying') {
    if (!validatePrevious(row.previous) || typeof row.previous.keyId !== 'string') e.push('zły poprzedni klucz');
  } else if (row.previous !== undefined) {
    e.push('nieoczekiwany poprzedni klucz');
  }
  // 6B.3c: wycofane klucze (nigdy nie wracamy do nich) i dowód przejścia do bieżącego klucza.
  if (row.retired !== undefined && (!Array.isArray(row.retired) || row.retired.some((k) => typeof k !== 'string' || !k)
    || row.retired.includes(row.keyId))) e.push('zła lista wycofanych kluczy');
  if (row.transition !== undefined && (!validateTransition(row.transition) || row.transition.to !== row.keyId)) {
    e.push('zły dowód przejścia klucza');
  }
  // Numer wersji pęku TEGO SAMEGO klucza (odbiór 6B.5: odzyskanie kodem zmienia pęk, nie klucz).
  if (row.keyringRev !== undefined && (!Number.isInteger(row.keyringRev) || row.keyringRev < 0)) e.push('zły numer wersji pęku');
  return e;
}

/** Nowy pęk kluczy z serwera nie pochodzi od klucza tego urządzenia (albo to cofnięcie do wycofanego) — nic nie zmienione. */
export class RotationRejectedError extends Error {
  constructor(message = 'Nowy pęk kluczy nie pochodzi od klucza tego urządzenia. Nic nie zostało zmienione — dołącz '
    + 'to urządzenie do klucza z zaszyfrowanej kopii.') {
    super(message);
    this.name = 'RotationRejectedError';
  }
}

/** Znacznik wiersza do porównań w transakcjach: klucz, token i stan (null = baza jawna; uszkodzony wiersz nigdy nie równa się null). */
function rowStamp(row) {
  if (row === null || row === undefined) return null;
  return JSON.stringify([row.keyId ?? '?', row.token ?? '?', row.state ?? '?']);
}

/** Synchronizacja tylko przy włączonym i odblokowanym szyfrowaniu (D3: wyłącznie end-to-end). */
export class SyncRequiresEncryptionError extends Error {
  constructor() {
    super('Synchronizacja wymaga włączonego szyfrowania i odblokowanego Teraz.');
    this.name = 'SyncRequiresEncryptionError';
  }
}

/** Zmiany z innego urządzenia złamałyby reguły danych (np. dwa otwarte wystąpienia serii) — nic nie zapisane. */
export class SyncDataError extends Error {
  constructor(problems) {
    super(`Zmiany z innego urządzenia nie zostały zastosowane — łamałyby reguły danych: ${problems.join(' ')}`);
    this.name = 'SyncDataError';
    this.problems = problems;
  }
}

/** Sesja synchronizacji zakończona (blokada, wymiana klucza, przyjęcie kopii, wyłączenie szyfrowania) — otwórz nową. */
export class SyncSessionClosedError extends Error {
  constructor() {
    super('Sesja synchronizacji została zakończona (blokada albo zmiana klucza). Otwórz synchronizację ponownie.');
    this.name = 'SyncSessionClosedError';
  }
}

/**
 * Usunięcie lokalnych baz kopert tego magazynu poza bieżącą (Codex 6B, uwaga 5: po wymianie klucza albo przyjęciu
 * kopii stara baza ma stary pęk kluczy i koperty starym kluczem). Wymaga indexedDB.databases(); bez niego nic nie
 * robi. Bazy PouchDB w IndexedDB mają przedrostek `_pouch_`.
 */
async function dropOldEnvelopeDbs(PouchDB, prefix, keep) {
  if (typeof indexedDB?.databases !== 'function') return;
  const names = (await indexedDB.databases()).map((d) => d.name?.replace(/^_pouch_/, '')).filter(Boolean);
  for (const n of names) {
    if (n !== keep && (n === prefix || n.startsWith(`${prefix}-`))) await new PouchDB(n).destroy().catch(() => {});
  }
}

/** Baza została zaktualizowana w innej karcie — ta karta nie może już zapisywać. */
export class StaleDatabaseError extends Error {
  constructor() {
    super('Teraz zaktualizowano w innej karcie. Przeładuj stronę, aby dalej zapisywać — wpisana treść jest nadal na ekranie.');
    this.name = 'StaleDatabaseError';
  }
}

/**
 * Baza ma starszą wersję, a aktualizacji nie potwierdzono (np. inna karta utworzyła bazę między
 * sprawdzeniem a otwarciem). Migracja została przerwana bez zmian — trzeba pokazać ekran aktualizacji.
 */
export class UpgradeNotConfirmedError extends Error {
  constructor(fromVersion) {
    super(`Dane w wersji ${fromVersion} wymagają aktualizacji, której nie potwierdzono. Nic nie zostało zmienione.`);
    this.name = 'UpgradeNotConfirmedError';
    this.fromVersion = fromVersion;
  }
}

/** Dane zmieniły się (np. w innej karcie) od chwili, w której je sprawdzono — operacja przerwana bez zmian. */
export class ConcurrentChangeError extends Error {
  constructor() {
    super('Dane w Teraz zmieniły się od chwili podglądu (np. w innej karcie). Nic nie zostało zmienione — sprawdź dane ponownie.');
    this.name = 'ConcurrentChangeError';
  }
}

/** Klucz licznika zmian w magazynie `meta`: rośnie przy każdej transakcji zapisu. */
const REVISION_KEY = 'revision';

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * @param {{onBlocked?: () => void, allowUpgradeFrom?: number|null, failMigrationAfter?: number}} [opts]
 *   allowUpgradeFrom — wersja bazy, której aktualizację użytkowniczka POTWIERDZIŁA na ekranie aktualizacji.
 *     Sprawdzane wewnątrz migracji, bo między sprawdzeniem bazy a otwarciem inna karta mogła ją zmienić
 *     (Codex, 2. przegląd, uwaga 1). Nowa, pusta baza (wersja 0) nie wymaga potwierdzenia.
 *   failMigrationAfter — WYŁĄCZNIE dla testów: przerywa migrację po tylu rekordach (test wycofania).
 */
function openDb(name, version, { onBlocked, allowUpgradeFrom = null, failMigrationAfter } = {}) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    let migrationError = null;
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction;
      if (upgradeNeedsConsent(event.oldVersion) && event.oldVersion !== allowUpgradeFrom) {
        migrationError = new UpgradeNotConfirmedError(event.oldVersion);
        tx.abort();
        return;
      }
      // Migracje są przyrostowe: każda wersja dokłada tylko swoje zmiany. Całość dzieje się
      // w JEDNEJ transakcji aktualizacji — błąd albo przerwanie wycofuje wszystko, baza zostaje w starej wersji.
      if (event.oldVersion < 1) {
        const reminders = db.createObjectStore('reminders', { keyPath: 'id' });
        reminders.createIndex('byUpdatedAt', 'updatedAt');
        db.createObjectStore('categories', { keyPath: 'id' });
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      if (event.oldVersion < 2) {
        // v2: serie zadań cyklicznych (docs/projekt-zadania-cykliczne.md).
        db.createObjectStore('series', { keyPath: 'id' });
        // Para [seria, numer wystąpienia] jest unikalna. Zwykłe przypomnienia (null) nie trafiają do indeksu.
        tx.objectStore('reminders').createIndex('bySeriesOccurrence', ['seriesId', 'occurrence'], { unique: true });
        let migrated = 0;
        const cursorReq = tx.objectStore('reminders').openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          if (failMigrationAfter !== undefined && migrated >= failMigrationAfter) {
            migrationError = new Error('Przerwanie migracji na potrzeby testu.');
            tx.abort();
            return;
          }
          let next;
          try {
            next = upgradeReminderV1ToV2(cursor.value);
          } catch (err) {
            migrationError = new Error(`Nieoczekiwany rekord ${cursor.value?.id ?? '?'}: ${err.message}`);
            tx.abort();
            return;
          }
          cursor.update(next);
          migrated++;
          cursor.continue();
        };
      }
      // v3 (ADR 0004): bez zmian w magazynach i rekordach — patrz komentarz przy DB_VERSION.
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = (event) => {
      if (migrationError instanceof UpgradeNotConfirmedError) {
        event.preventDefault();
        reject(migrationError);
      } else if (migrationError || req.error?.name === 'AbortError') {
        event.preventDefault();
        reject(new Error('Aktualizacja danych nie powiodła się i została w całości cofnięta — dane są bez zmian. '
          + `${migrationError?.message ?? req.error?.message ?? ''}`.trim()));
      } else if (req.error?.name === 'VersionError') {
        reject(new Error('Dane w tej przeglądarce pochodzą z nowszej wersji Teraz. Ta strona jest starsza — przeładuj ją '
          + '(Ctrl+F5). Dane nie zostały zmienione.'));
      } else {
        reject(req.error);
      }
    };
    // Inna karta trzyma bazę w starszej wersji. NIE odrzucamy obietnicy: żądanie otwarcia nadal trwa
    // i powiedzie się, gdy tamta karta zamknie połączenie (przegląd Codex, uwaga 8). Interfejs pokazuje komunikat.
    req.onblocked = () => onBlocked?.();
  });
}

/**
 * Sprawdza bazę BEZ jej aktualizacji i bez tworzenia pustej bazy (krok „kopia przed migracją”).
 * @returns {Promise<{exists: boolean, version: number}>}
 */
export function inspectDatabase(name = DEFAULT_DB_NAME) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name); // bez numeru wersji: istniejąca baza otwiera się w swojej wersji
    let missing = false;
    req.onupgradeneeded = () => {
      // Bazy nie było — przerwanie tworzenia sprawia, że nadal jej nie ma.
      missing = true;
      req.transaction.abort();
    };
    req.onsuccess = () => {
      const { version } = req.result;
      req.result.close();
      resolve({ exists: true, version });
    };
    req.onerror = (event) => {
      if (missing) {
        event.preventDefault();
        resolve({ exists: false, version: 0 });
      } else {
        reject(req.error);
      }
    };
  });
}

/**
 * Odczytuje wszystkie przypomnienia i kategorie z istniejącej bazy w JEJ obecnej wersji, bez aktualizacji.
 * Służy do kopii zapasowej przed migracją. Baza musi istnieć (sprawdź inspectDatabase).
 * @returns {Promise<{version: number, reminders: object[], categories: object[]}>}
 */
export async function readCurrentData(name = DEFAULT_DB_NAME) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onupgradeneeded = () => req.transaction.abort(); // nie tworzymy brakującej bazy
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Baza Teraz nie istnieje.'));
  });
  try {
    // Baza v1 nie ma magazynu serii — czytamy go tylko, jeśli istnieje.
    const hasSeries = db.objectStoreNames.contains('series');
    // Kopia przed migracją jest jawna — z zaszyfrowanej bazy jej nie robimy (dotyczy przyszłych migracji).
    // Sprawdzenie w tej samej transakcji co odczyt danych (inna karta mogłaby zacząć szyfrować pomiędzy).
    const stores = hasSeries ? ['reminders', 'categories', 'series', 'meta'] : ['reminders', 'categories', 'meta'];
    const [reminders, categories, series, enc] = await inTransaction(db, stores, 'readonly', (tx) => Promise.all([
      promisify(tx.objectStore('reminders').getAll()),
      promisify(tx.objectStore('categories').getAll()),
      hasSeries ? promisify(tx.objectStore('series').getAll()) : [],
      promisify(tx.objectStore('meta').get(ENCRYPTION_KEY)),
    ]));
    if (enc !== undefined) throw new PlainExportBlockedError();
    return { version: db.version, reminders, categories, series };
  } finally {
    db.close();
  }
}

/**
 * Wykonuje operację w transakcji i czeka na jej ZATWIERDZENIE (oncomplete),
 * nie tylko na sukces pojedynczego żądania.
 *
 * durability:'strict' to jedynie WSKAZÓWKA dla przeglądarki, by zrzuciła dane
 * na dysk przed zgłoszeniem zakończenia. Przeglądarka może ją zignorować, a
 * system operacyjny i dysk mają własne bufory. oncomplete oznacza, że
 * transakcja została zatwierdzona przez silnik bazy, a NIE gwarantuje
 * fizycznego zapisu na nośniku (np. przy nagłym odcięciu zasilania).
 * Patrz: docs/adr/0002-model-danych.md, sekcja „Trwałość zapisu”.
 */
function inTransaction(db, storeNames, mode, work, { expectedRevision, stamp } = {}) {
  return new Promise((resolve, reject) => {
    // Każda transakcja zapisu podnosi licznik zmian w `meta` — atomowo, w tej samej transakcji.
    // Dzięki temu import może sprawdzić, czy od podglądu nikt (np. inna karta) nic nie zapisał (Codex, 2. przegląd, uwaga 3).
    const counts = mode === 'readwrite' && db.objectStoreNames.contains('meta');
    const names = counts && !storeNames.includes('meta') ? [...storeNames, 'meta'] : storeNames;
    const tx = db.transaction(names, mode, { durability: 'strict' });
    let result;
    let failure = null;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(failure ?? tx.error);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('Transakcja przerwana.'));
    const abortWith = (err) => {
      failure = err;
      try { tx.abort(); } catch { /* transakcja mogła się już zakończyć — nic nie zapisano */ }
      reject(err);
    };
    const run = () => {
      // UWAGA dla przyszłych operacji: `work` musi zlecić pierwsze żądanie IndexedDB od razu, bez wcześniejszego
      // `await` na coś spoza bazy (np. Web Crypto) — inaczej transakcja zatwierdzi się sama (Codex, 3. przegląd).
      // Błąd rzucony synchronicznie (np. po zleceniu clear()) też MUSI przerwać
      // transakcję — inaczej zatwierdziłaby się sama z częścią zmian.
      let outcome;
      try { outcome = work(tx); } catch (err) { abortWith(err); return; }
      Promise.resolve(outcome).then((r) => { result = r; }, abortWith);
    };
    if (!counts) { run(); return; }
    const meta = tx.objectStore('meta');
    const read = meta.get(REVISION_KEY);
    read.onsuccess = () => {
      const current = read.result?.value ?? 0;
      if (expectedRevision !== undefined && current !== expectedRevision) {
        abortWith(new ConcurrentChangeError());
        return;
      }
      const go = () => {
        meta.put({ key: REVISION_KEY, value: current + 1 });
        run(); // wewnątrz onsuccess transakcja jest nadal aktywna
      };
      if (stamp === undefined) { go(); return; }
      // Każdy zapis sprawdza, czy wiersz szyfrowania jest DOKŁADNIE taki, jaki zna ta karta (keyId i token, ADR 0004):
      // inaczej karta zapisałaby jawną treść do zaszyfrowanej bazy, odwrotnie, albo działała według starego stanu
      // (np. kończyła włączanie, gdy inna karta już wyłącza — Codex, przegląd magazynu, uwaga 1).
      const enc = meta.get(ENCRYPTION_KEY);
      enc.onsuccess = () => {
        if (rowStamp(enc.result) !== stamp) { abortWith(new EncryptionChangedError()); return; }
        go();
      };
    };
  });
}

/**
 * Plan „Cofnij” wykonania / przywrócenia z Historii (czysta funkcja na odczytanych rekordach).
 * Przywraca tylko TO SAMO wykonanie (doneAt). Pozycja w „Na teraz” wraca na dawne miejsce; jeśli ten klucz
 * zajęła w międzyczasie inna sprawa, przywracana trafia tuż za nią (bez wspólnej pozycji).
 * Wystąpienie serii nie wraca, jeśli seria ma już inne otwarte wystąpienie (jedno otwarte na serię).
 * @param {object[]} all wszystkie przypomnienia (stan w transakcji)
 * @returns {{reminder: object, changed: boolean, updated: object[], position?: number|null}} rekordy do zapisu w `updated`
 */
function planReopen(all, id, doneAt, previousRank, iso) {
  const target = all.find((r) => r.id === id);
  if (!target || target.deletedAt !== null) throw new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.');
  if (target.status !== 'done' || target.doneAt !== doneAt) return { reminder: target, changed: false, updated: [] };
  if (target.seriesId !== null && all.some((r) => r.id !== id && r.seriesId === target.seriesId
      && r.status === 'open' && r.deletedAt === null)) {
    throw new Error('To wystąpienie zadania cyklicznego nie może wrócić na listę, bo seria ma już bieżące wystąpienie.');
  }

  const changes = new Map(); // id → nowy focusRank dla INNYCH rekordów (tylko przy przenumerowaniu)
  let rank = null;
  if (previousRank !== null) {
    const list = focusList(all);
    const taken = list.some((r) => r.focusRank === previousRank);
    if (isValidRank(previousRank) && !taken && ranksAreHealthy(list)) {
      rank = previousRank;
    } else {
      // Miejsce = za ostatnią sprawą o kluczu ≤ dawnemu (tak jak sortowała się przed wykonaniem).
      const at = list.filter((r) => r.focusRank <= previousRank).length;
      try {
        if (!ranksAreHealthy(list)) throw new RankError('przenumerowanie');
        rank = rankBetween(list[at - 1]?.focusRank ?? null, list[at]?.focusRank ?? null);
      } catch (err) {
        if (!(err instanceof RankError)) throw err;
        const keys = rebalanceRanks(list.length + 1);
        const order = [...list.slice(0, at), null, ...list.slice(at)];
        order.forEach((r, k) => { if (r) changes.set(r.id, keys[k]); else rank = keys[k]; });
      }
    }
  }

  const reopened = { ...applyReopen(target, doneAt, rank), updatedAt: iso };
  const errors = validateReminder(reopened);
  if (errors.length) throw new TypeError(errors.join(' '));
  const updated = [reopened];
  for (const r of all) {
    if (!changes.has(r.id) || changes.get(r.id) === r.focusRank) continue;
    updated.push({ ...r, focusRank: changes.get(r.id), updatedAt: iso });
  }
  const position = rank === null ? null
    : focusList([...all.filter((r) => !updated.some((u) => u.id === r.id)), ...updated]).findIndex((r) => r.id === id) + 1;
  return { reminder: reopened, changed: true, updated, position };
}

/**
 * Otwiera magazyn Teraz.
 * @param {{name?: string, version?: number, onBlocked?: () => void, onStale?: () => void}} [options]
 *   name — nazwa bazy (testy używają osobnych baz); version — tylko dla testów;
 *   onBlocked — inna karta blokuje aktualizację (otwarcie czeka); onStale — inna karta zaktualizowała bazę.
 *   testHooks — WYŁĄCZNIE dla testów: {beforeWrite: () => Promise} — sygnał chwili przed zapisem paczki migracji
 *     (bez argumentów: hak nie dostaje rekordów do zapisu, więc nie może ich zmienić; Codex, 3. potwierdzenie).
 */
export async function openStore({
  name = DEFAULT_DB_NAME, version = DB_VERSION, onBlocked, onStale, allowUpgradeFrom = null, failMigrationAfter,
  testHooks = {},
} = {}) {
  const db = await openDb(name, version, { onBlocked, allowUpgradeFrom, failMigrationAfter });
  // Inna karta aktualizuje bazę: zwalniamy połączenie, a ta karta przechodzi w tryb „nieaktualna” —
  // każda dalsza operacja kończy się jawnym błędem zamiast działać na zamkniętym połączeniu (Codex, uwaga 8).
  let stale = false;
  db.onversionchange = () => {
    stale = true;
    db.close();
    onStale?.();
  };

  // --- Szyfrowanie treści (ADR 0004) ----------------------------------------------
  // `encRow` — wiersz szyfrowania z `meta` w postaci, którą zna ta karta (null = baza jawna).
  // `dek` — klucz treści w pamięci (null = zablokowane). Klucz nigdy nie trafia na dysk.
  // Szyfrowanie i odszyfrowanie dzieje się PRZED i PO transakcjach (Web Crypto jest asynchroniczne),
  // a każda transakcja zapisu sprawdza, że wiersz szyfrowania w bazie jest ten sam (inTransaction, keyId).
  const readMeta = (key) => inTransaction(db, ['meta'], 'readonly', (tx) => promisify(tx.objectStore('meta').get(key)))
    .then((row) => row ?? null);
  let encRow = await readMeta(ENCRYPTION_KEY);
  // Uszkodzony wiersz: nie zgadujemy, co oznacza (Codex, przegląd magazynu, uwaga 4) — wszystko poza
  // getEncryption kończy się błędem, nic nie jest zapisywane ani odszyfrowywane.
  let corrupt = encRow !== null && encryptionRowProblems(encRow).length > 0;
  let dek = null;
  // Stary klucz treści — tylko w trakcie wymiany klucza (stan 'rekeying'); odczyt próbuje najpierw nowego.
  let oldDek = null;
  // Wymiana klucza przygotowana, ale niezatwierdzona: nowe klucze i kod tylko w pamięci (jak przy włączaniu).
  let pendingRekey = null;
  // Włączanie przygotowane, ale niezatwierdzone: pęk kluczy i klucz tylko w pamięci (uwaga 3).
  let prepared = null;
  // Blokada ekranu (krok 3a): klucz zostaje w pamięci, ale magazyn nic nie odczyta ani nie zapisze do odblokowania.
  // `screen` = {since: ms} albo null; licznik błędnych PIN-ów żyje tylko w pamięci tej karty.
  let screen = null;
  let pinFailures = 0;
  let pinQueue = Promise.resolve(); // sprawdzanie PIN-u po kolei — równoległe próby nie ominą limitu
  /** Pełna blokada: klucz znika z pamięci, potrzebne hasło. */
  const dropKey = () => { dek = null; oldDek = null; screen = null; pinFailures = 0; abortSyncSessions(); };
  // Sesje synchronizacji (Codex 6B, uwaga 2): każda blokada, wymiana klucza, przyjęcie kopii i wyłączenie
  // szyfrowania podbija `syncGen` — otwarte sesje stają się nieważne (trzeba otworzyć nową po odblokowaniu).
  // `syncBusy` = trwająca operacja sesji; wymiana klucza i podobne czekają na jej koniec, zanim cokolwiek zapiszą.
  let syncGen = 0;
  let syncBusy = Promise.resolve();
  const syncSessions = new Set(); // otwarte sesje tej karty: {abort()}
  /**
   * Natychmiastowe zakończenie sesji tej karty (blokada nie czeka): przerwanie trwającej replikacji i usunięcie
   * referencji do klucza w sesji i silniku (potwierdzenie Codex 6B, D).
   */
  function abortSyncSessions() {
    syncGen++;
    for (const s of syncSessions) s.abort();
    syncSessions.clear();
  }
  // Koordynacja MIĘDZY KARTAMI (potwierdzenie Codex 6B, D): jedna blokada Web Locks na magazyn. Trzyma ją każda
  // operacja sesji synchronizacji i każda zmiana klucza (wymiana, przyjęcie kopii, wyłączenie, odzyskanie kodem)
  // w dowolnej karcie — zmiana klucza w karcie 2 nie wydarzy się w trakcie wymiany z serwerem w karcie 1, a karta 1
  // po wejściu pod blokadę czyta wiersz szyfrowania z bazy, więc zauważy zmianę zrobioną wcześniej w karcie 2.
  // Bez Web Locks (bardzo stare przeglądarki) — tylko kolejka tej karty.
  const SYNC_LOCK = `teraz-sync:${name}`;
  const underSyncLock = (fn) => (globalThis.navigator?.locks
    ? navigator.locks.request(SYNC_LOCK, () => fn()) : fn());
  /** Lokalna baza kopert danego klucza (nazwa jak w openSync). Usunięcie bez PouchDB — wprost w IndexedDB. */
  const envelopeDbName = (keyId) => `${name}-koperty-${keyId}`;
  const deleteEnvelopeDb = (dbName) => new Promise((resolve) => {
    try {
      const rq = indexedDB.deleteDatabase(`_pouch_${dbName}`);
      // „blocked” = otwarta w innej karcie; usunięcie dokończy się, gdy ją zamknie (PouchDB zamyka na versionchange).
      rq.onsuccess = rq.onerror = rq.onblocked = () => resolve();
    } catch { resolve(); }
  });
  /**
   * Zmiana klucza: koniec sesji tej karty, czekanie na trwającą operację, potem praca POD blokadą wszystkich kart.
   * Gdy klucz się zmienił (albo szyfrowanie wyłączono) — od razu usunięcie bazy kopert starego klucza (potwierdzenie, F).
   */
  const withSyncSessionsEnded = async (fn) => {
    abortSyncSessions();
    await syncBusy;
    return underSyncLock(async () => {
      const before = encRow?.keyId;
      try {
        return await fn();
      } finally {
        if (before && encRow?.keyId !== before) {
          await deleteEnvelopeDb(envelopeDbName(before));
          await deleteEnvelopeDb(`${name}-koperty`); // nazwa sprzed poprawki 5
        }
      }
    });
  };
  // Zapis i usunięcie ustawień synchronizacji też: pod tą samą blokadą wszystkich kart co zmiana klucza (przepakowanie
  // hasła konta nie nadpisze nowszych ustawień — uwaga 2) i z zakończeniem sesji tej karty (uwaga 1).
  const KEY_CHANGES = new Set(['recoverWithCode', 'adoptBackup', 'disableEncryption', 'confirmRekey', 'acceptRotation',
    'acceptKeyringUpdate', 'setSyncSettings', 'clearSyncSettings']);
  /**
   * Hasło konta synchronizacji przepakowane ze starego klucza danych na nowy (wymiana klucza, przyjęcie zmiany,
   * dołączenie). Liczone PRZED transakcją (Web Crypto jest asynchroniczne); null = nie ma czego przenosić.
   */
  const resealSync = async (oldKey, oldKeyId, newKey, newKeyId) => {
    const row = await readMeta(SYNC_KEY);
    if (!row || row.keyId !== oldKeyId || !oldKey) return null;
    try {
      const pass = await decryptBlob(oldKey, SYNC_PASS_CONTEXT, row.pass);
      return { ...row, keyId: newKeyId, pass: await encryptBlob(newKey, SYNC_PASS_CONTEXT, pass) };
    } catch (err) {
      if (err instanceof DecryptError) return null; // nieczytelne — użytkowniczka wpisze hasło ponownie
      throw err;
    }
  };
  // Znacznik domyślnie z `encRow` tej karty; zapis wiersza szyfrowania podaje własny (saveRow).
  const runTx = (names, mode, work, opts = {}) => inTransaction(db, names, mode, work,
    { ...opts, stamp: 'stamp' in opts ? opts.stamp : rowStamp(encRow) });
  /** Nowa postać wiersza szyfrowania: zawsze nowy token. */
  const nextRow = (row, changes) => ({ ...row, ...changes, token: uuidv7() });

  /**
   * Kontekst zapisu (Codex, przegląd 3a–4e, uwaga 1): klucz i znacznik wiersza szyfrowania zapamiętane RAZEM na
   * początku operacji. Wszystkie pola rekordu są szyfrowane tym jednym kluczem, a transakcja sprawdza ten sam
   * znacznik — jeśli w międzyczasie (także w tej karcie, np. wymiana klucza) szyfrowanie się zmieniło, zapis jest
   * odrzucany (EncryptionChangedError) zamiast zapisać rekord starym albo mieszanym kluczem.
   */
  const writeContext = () => ({ key: dek, stamp: rowStamp(encRow) });

  const sealReminder = async (r, key = dek) => (r.enc !== undefined ? r : {
    ...r, title: null, notes: null,
    enc: { title: await encryptField(key, 'title', r.title), notes: await encryptField(key, 'notes', r.notes) },
  });
  /** Jawna wersja z polami w tej samej kolejności co przed szyfrowaniem (kopie i porównania idą przez JSON). */
  const unseal = (rec, values) => {
    const out = {};
    for (const [k, v] of Object.entries(rec)) if (k !== 'enc') out[k] = k in values ? values[k] : v;
    return out;
  };
  /**
   * Odszyfrowuje wszystkie pola rekordu JEDNYM kluczem: najpierw bieżącym, a w trakcie wymiany klucza — jeśli
   * bieżący nie pasuje — starym. Pola rekordu są zawsze szyfrowane razem, więc nie mieszamy kluczy w jednym rekordzie.
   */
  const openFields = async (box, fields, only = null) => {
    const read = async (key) => {
      const out = {};
      for (const f of fields) out[f] = await decryptField(key, f, box[f]);
      return out;
    };
    if (only) return read(only); // eksport: dokładnie klucz z chwili odczytu, bez zgadywania
    try {
      return await read(dek);
    } catch (err) {
      if (!(err instanceof DecryptError) || !oldDek) throw err;
      return read(oldDek);
    }
  };
  /** `only` — odszyfrowanie wyłącznie tym kluczem (np. zapamiętanym na początku eksportu). */
  const openReminder = async (r, only = null) => unseal(r, await openFields(r.enc, ['title', 'notes'], only));
  const sealCategory = async (c, key = dek) => (c.enc !== undefined ? c
    : { ...c, name: null, enc: { name: await encryptField(key, 'name', c.name) } });
  const openCategory = async (c, only = null) => unseal(c, await openFields(c.enc, ['name'], only));
  /** Jawne kopie rekordów odczytanych z dysku, odszyfrowane dokładnie kluczem `key`. */
  const openAllWith = async (key, { reminders, categories, series }) => ({
    reminders: await Promise.all(reminders.map((r) => (r.enc !== undefined ? openReminder(r, key) : r))),
    categories: await Promise.all(categories.map((c) => (c.enc !== undefined ? openCategory(c, key) : c))),
    series,
  });
  /** Odszyfrowuje wszystkie zaszyfrowane rekordy w wyniku operacji (dowolnie zagnieżdżone). */
  const openDeep = async (value) => {
    if (Array.isArray(value)) return Promise.all(value.map(openDeep));
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
    if (value.enc !== undefined && typeof value.id === 'string') {
      if (!dek) throw encRow ? new LockedError() : new EncryptionChangedError();
      return 'title' in value ? openReminder(value) : openCategory(value);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await openDeep(v);
    return out;
  };
  /** Szyfruje i od razu sprawdza odczytem — jawna treść znika z bazy dopiero po udanym sprawdzeniu. */
  const sealVerified = async (r, isCategory) => {
    const sealed = isCategory ? await sealCategory(r) : await sealReminder(r);
    const back = isCategory ? await openCategory(sealed) : await openReminder(sealed);
    const same = isCategory ? back.name === r.name : back.title === r.title && back.notes === r.notes;
    if (!same) throw new Error('Sprawdzenie zaszyfrowanej treści nie powiodło się — ten rekord nie został zmieniony.');
    return sealed;
  };
  const sameContent = (a, b) => JSON.stringify([a.title, a.notes, a.enc ?? null])
    === JSON.stringify([b.title, b.notes, b.enc ?? null]);
  const rawGet = (id) => runTx(['reminders'], 'readonly', (tx) => promisify(tx.objectStore('reminders').get(id)))
    .then((r) => r ?? null);
  /** Świeży wiersz szyfrowania. Inny niż znany tej karcie (klucz, stan, hasło) = zmiana w innej karcie. */
  const currentRow = async () => {
    const row = await readMeta(ENCRYPTION_KEY);
    if (row !== null && encryptionRowProblems(row).length > 0) { corrupt = true; throw new EncryptionCorruptError(); }
    if (!row || rowStamp(row) !== rowStamp(encRow)) throw new EncryptionChangedError();
    return row;
  };
  /**
   * Wszystkie dane (surowe, jak na dysku) i wiersz szyfrowania z JEDNEJ transakcji; wiersz musi być tym, który zna
   * ta karta. Odczyt nie sprawdza go sam (inTransaction pilnuje tylko zapisów), więc robimy to tutaj.
   * Karta jawna, gdy inna już szyfruje = PlainExportBlockedError (nic nie wychodzi jawnie).
   */
  const readAllChecked = async (expectedStamp = rowStamp(encRow)) => {
    const [reminders, categories, series, enc] = await runTx(['reminders', 'categories', 'series', 'meta'], 'readonly',
      (tx) => Promise.all([
        promisify(tx.objectStore('reminders').getAll()),
        promisify(tx.objectStore('categories').getAll()),
        promisify(tx.objectStore('series').getAll()),
        promisify(tx.objectStore('meta').get(ENCRYPTION_KEY)),
      ]));
    // Porównanie z oczekiwanym znacznikiem z POCZĄTKU operacji (Codex, uwaga 2), nie z bieżącym `encRow`.
    if (rowStamp(enc) !== expectedStamp) throw expectedStamp ? new EncryptionChangedError() : new PlainExportBlockedError();
    return { reminders, categories, series, enc: enc ?? null };
  };
  /** Punkty zatrzymania WYŁĄCZNIE dla testów przeplotów w jednej karcie (openStore({testHooks: {pause}})). */
  const pause = async (point) => { if (testHooks.pause) await testHooks.pause(point); };
  /**
   * Zapis nowej postaci wiersza szyfrowania zbudowanej z `expected` (null = baza jawna); `extra` — inne wiersze
   * `meta` zapisywane w tej samej transakcji (np. PIN przy włączaniu). Transakcja sprawdza, że
   * w bazie jest nadal DOKŁADNIE `expected` — nie bieżące `encRow`, które mogła już zmienić równoległa operacja
   * w tej samej karcie (Codex, potwierdzenie poprawek: np. zmiana hasła i nowy kod naraz). Z dwóch operacji
   * zaczętych od tego samego wiersza jedna wygrywa, druga dostaje EncryptionChangedError i niczego nie nadpisuje.
   */
  const saveRow = async (expected, next, extra = []) => {
    await runTx(['meta'], 'readwrite', (tx) => {
      const meta = tx.objectStore('meta');
      meta.put(next);
      for (const row of extra) meta.put(row);
    }, { stamp: rowStamp(expected) });
    encRow = next;
    return next;
  };

  /**
   * Dokończenie włączania (state 'migrating') albo wyłączania ('disabling') szyfrowania: paczkami, każda paczka
   * w osobnej transakcji, rekord zmieniany tylko wtedy, gdy od odczytu nic go nie zmieniło. Przerwanie w trakcie
   * (zamknięcie karty) zostawia bazę spójną: część rekordów jawna, część zaszyfrowana — obie postaci są czytelne,
   * a następne odblokowanie dokończy pracę. `updatedAt` zostaje bez zmian (to nie jest zmiana treści).
   */
  /** Wiersz blokady tego klucza; inny klucz albo uszkodzony = null (brak PIN-u, ustawienia domyślne). */
  const readLockRow = async () => {
    const row = await readMeta(LOCK_KEY);
    if (!row || !encRow || row.keyId !== encRow.keyId || lockRowProblems(row).length) return null;
    return row;
  };
  const lockRowFor = (keyId, changes, base = null) => ({
    key: LOCK_KEY, keyId, pin: base?.pin ?? null,
    autoLockMinutes: base?.autoLockMinutes ?? AUTO_LOCK_DEFAULT, lockOnHide: base?.lockOnHide ?? false, ...changes,
  });
  /** Zapis wiersza blokady; runTx pilnuje, że szyfrowanie nie zmieniło się w międzyczasie. */
  const saveLockRow = (row) => runTx(['meta'], 'readwrite', (tx) => { tx.objectStore('meta').put(row); });

  const checkBatchSize = (batchSize = 50) => {
    if (!Number.isInteger(batchSize) || batchSize < 1) throw new TypeError('Rozmiar paczki musi być dodatnią liczbą całkowitą.');
  };
  const finishPending = async (opts = {}) => {
    try {
      await finishPendingOnce(opts);
    } catch (err) {
      if (!(err instanceof EncryptionChangedError)) throw err;
      // Inna karta mogła dokończyć tę samą pracę (ten sam klucz, ten sam kierunek) — to nie błąd.
      // Każdy inny stan (np. ktoś zaczął wyłączać, gdy ta karta włączała) przerywa bez zapisu.
      const was = encRow?.state;
      const row = await readMeta(ENCRYPTION_KEY);
      if ((was === 'migrating' || was === 'rekeying') && row && row.keyId === encRow.keyId && row.state === 'on'
        && encryptionRowProblems(row).length === 0) { encRow = row; oldDek = null; return; }
      if (was === 'disabling' && row === null) { encRow = null; dek = null; screen = null; return; }
      throw err;
    }
  };
  /**
   * Zapis paczki: każdy rekord zmieniany tylko wtedy, gdy na dysku jest nadal dokładnie `before`.
   * @returns {Promise<number>} ile rekordów zapisano
   */
  const writeIfUnchanged = (prepared) => runTx(['reminders', 'categories'], 'readwrite', (tx) => new Promise((resolve, reject) => {
    let left = prepared.length;
    let count = 0;
    for (const { store, before, after } of prepared) {
      const os = tx.objectStore(store);
      const q = os.get(before.id);
      q.onerror = () => reject(q.error);
      q.onsuccess = () => {
        if (q.result && JSON.stringify(q.result) === JSON.stringify(before)) { os.put(after); count++; }
        if (--left === 0) resolve(count);
      };
    }
  }));

  /**
   * Dokończenie wymiany klucza (stan 'rekeying', krok 4e): każdy rekord, którego nie otwiera nowy klucz, jest
   * odszyfrowany starym i zaszyfrowany nowym — paczkami, jak przy włączaniu. Którym kluczem zaszyfrowano rekord,
   * sprawdzamy próbą odszyfrowania POZA transakcją; zapamiętujemy dokładną postać `enc` potwierdzonych rekordów.
   * Koniec: w JEDNEJ transakcji wszystkie rekordy muszą mieć dokładnie potwierdzoną postać — wtedy stan 'on'
   * i stary klucz znika z wiersza. Zmiana rekordu w międzyczasie = kolejne przejście, nie zgadywanie.
   */
  const finishRekeyOnce = async ({ batchSize = 50, failAfterBatches, onProgress } = {}) => {
    checkBatchSize(batchSize);
    if (!dek || !oldDek) throw new LockedError();
    const verified = new Map(); // `${magazyn}:${id}` → JSON(enc) potwierdzony nowym kluczem
    const tag = (store, x) => `${store}:${x.id}`;
    const fieldsOf = (store) => (store === 'categories' ? ['name'] : ['title', 'notes']);
    const isNew = async (store, x) => {
      if (x.enc === undefined) return false; // jawny rekord w zaszyfrowanej bazie — też do zaszyfrowania
      const json = JSON.stringify(x.enc);
      if (verified.get(tag(store, x)) === json) return true;
      try {
        for (const f of fieldsOf(store)) await decryptField(dek, f, x.enc[f]);
      } catch (err) {
        if (err instanceof DecryptError) return false;
        throw err;
      }
      verified.set(tag(store, x), json);
      return true;
    };
    let total = null;
    let batches = 0;
    let idle = 0;
    let limit = null;
    for (;;) {
      const [rs, cs] = await runTx(['reminders', 'categories'], 'readonly', (tx) => Promise.all([
        promisify(tx.objectStore('reminders').getAll()), promisify(tx.objectStore('categories').getAll()),
      ]));
      const todo = [];
      for (const r of rs) if (!(await isNew('reminders', r))) todo.push({ store: 'reminders', r });
      for (const c of cs) if (!(await isNew('categories', c))) todo.push({ store: 'categories', r: c });
      if (limit === null) limit = Math.ceil(todo.length / batchSize) * 3 + 10;
      if (total === null) total = todo.length;
      try { onProgress?.({ done: Math.max(0, total - todo.length), total }); } catch { /* błąd paska nie przerywa pracy */ }
      todo.length = Math.min(todo.length, batchSize);
      if (todo.length > 0) {
        if (batches >= limit) throw new Error('Nie udało się dokończyć — dane ciągle się zmieniają. Spróbuj ponownie za chwilę.');
        if (failAfterBatches !== undefined && batches >= failAfterBatches) throw new Error('Przerwanie na potrzeby testu.');
        const prepared = [];
        for (const { store, r } of todo) {
          const isCategory = store === 'categories';
          const plain = r.enc === undefined ? r : await (isCategory ? openCategory(r) : openReminder(r));
          prepared.push({ store, before: r, after: await sealVerified(plain, isCategory) }); // nowym kluczem
        }
        if (testHooks.beforeWrite) await testHooks.beforeWrite();
        const written = await writeIfUnchanged(prepared);
        for (const p of prepared) verified.set(tag(p.store, p.after), JSON.stringify(p.after.enc));
        batches++;
        idle = written === 0 ? idle + 1 : 0;
        if (idle > 5) throw new Error('Nie udało się dokończyć — dane ciągle się zmieniają. Spróbuj ponownie za chwilę.');
        continue;
      }
      await pause('rekeyBeforeFinish'); // tylko testy: zmiana rekordu między ostatnim skanem a końcem
      const finished = await runTx(['reminders', 'categories', 'meta'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rq = tx.objectStore('reminders').getAll();
        const cq = tx.objectStore('categories').getAll();
        rq.onerror = () => reject(rq.error);
        cq.onerror = () => reject(cq.error);
        cq.onsuccess = () => {
          const all = [...rq.result.map((x) => ['reminders', x]), ...cq.result.map((x) => ['categories', x])];
          if (all.some(([s, x]) => x.enc === undefined || verified.get(tag(s, x)) !== JSON.stringify(x.enc))) {
            resolve(null); // coś zmieniło się po sprawdzeniu — kolejne przejście
            return;
          }
          // runTx sprawdził już w tej transakcji, że wiersz w bazie to dokładnie `encRow`.
          const { previous, ...rest } = nextRow(encRow, { state: 'on' });
          tx.objectStore('meta').put(rest);
          resolve(rest);
        };
      }));
      if (finished) { encRow = finished; oldDek = null; return; }
    }
  };

  const finishPendingOnce = async ({ batchSize = 50, failAfterBatches, onProgress } = {}) => {
    if (encRow?.state === 'rekeying') {
      await finishRekeyOnce({ batchSize, failAfterBatches, onProgress });
      return;
    }
    let total = null; // ile rekordów było do zrobienia przy pierwszym odczycie (do paska postępu)
    checkBatchSize(batchSize);
    let batches = 0;
    let idle = 0;
    let limit = null;
    while (encRow && encRow.state !== 'on') {
      if (encRow.state !== 'migrating' && encRow.state !== 'disabling') throw new EncryptionCorruptError();
      const encrypting = encRow.state === 'migrating';
      const snap = await runTx(['reminders', 'categories'], 'readonly', (tx) => Promise.all([
        promisify(tx.objectStore('reminders').getAll()), promisify(tx.objectStore('categories').getAll()),
      ]));
      const todo = [
        ...snap[0].filter((r) => (r.enc !== undefined) !== encrypting).map((r) => ({ store: 'reminders', r })),
        ...snap[1].filter((c) => (c.enc !== undefined) !== encrypting).map((r) => ({ store: 'categories', r })),
      ];
      // Górna granica liczby paczek: przy stałym dopływie zmian praca nie może trwać bez końca (uwaga 1).
      if (limit === null) limit = Math.ceil(todo.length / batchSize) * 3 + 10;
      if (total === null) total = todo.length;
      // Postęp: same liczby — wywołujący nie dostaje rekordów (Codex, 3. potwierdzenie).
      try { onProgress?.({ done: Math.max(0, total - todo.length), total }); } catch { /* błąd paska nie przerywa pracy */ }
      todo.length = Math.min(todo.length, batchSize);
      if (todo.length > 0) {
        if (batches >= limit) throw new Error('Nie udało się dokończyć — dane ciągle się zmieniają. Spróbuj ponownie za chwilę.');
        if (failAfterBatches !== undefined && batches >= failAfterBatches) throw new Error('Przerwanie na potrzeby testu.');
        const prepared = [];
        for (const { store, r } of todo) {
          const isCategory = store === 'categories';
          const after = encrypting ? await sealVerified(r, isCategory) : await (isCategory ? openCategory(r) : openReminder(r));
          prepared.push({ store, before: r, after });
        }
        if (testHooks.beforeWrite) await testHooks.beforeWrite(); // tylko testy: zmiany „z zewnątrz” w trakcie pracy
        const written = await runTx(['reminders', 'categories'], 'readwrite', (tx) => new Promise((resolve, reject) => {
          let left = prepared.length;
          let count = 0;
          for (const { store, before, after } of prepared) {
            const os = tx.objectStore(store);
            const q = os.get(before.id);
            q.onerror = () => reject(q.error);
            q.onsuccess = () => {
              if (q.result && JSON.stringify(q.result) === JSON.stringify(before)) { os.put(after); count++; }
              if (--left === 0) resolve(count);
            };
          }
        }));
        batches++;
        idle = written === 0 ? idle + 1 : 0;
        if (idle > 5) throw new Error('Nie udało się dokończyć — dane ciągle się zmieniają. Spróbuj ponownie za chwilę.');
        continue;
      }
      // Nic nie zostało: w JEDNEJ transakcji sprawdzamy to jeszcze raz i zmieniamy stan.
      const finished = await runTx(['reminders', 'categories', 'meta'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rq = tx.objectStore('reminders').getAll();
        const cq = tx.objectStore('categories').getAll();
        rq.onerror = () => reject(rq.error);
        cq.onerror = () => reject(cq.error);
        cq.onsuccess = () => {
          const left = [...rq.result, ...cq.result].some((x) => (x.enc !== undefined) !== encrypting);
          if (left) { resolve(null); return; }
          const meta = tx.objectStore('meta');
          // runTx sprawdził już w tej transakcji, że wiersz w bazie to dokładnie `encRow` (keyId i token).
          if (encrypting) {
            const next = nextRow(encRow, { state: 'on' });
            meta.put(next);
            resolve(next);
          } else {
            meta.delete(ENCRYPTION_KEY);
            meta.delete(LOCK_KEY); // PIN i ustawienia blokady należą do szyfrowania
            resolve({ off: true });
          }
        };
      }));
      if (finished?.off) { encRow = null; dek = null; screen = null; } else if (finished) encRow = finished;
    }
  };

  const api = {
    /** Dodaje przypomnienie; zwraca obiekt dopiero po zatwierdzeniu transakcji (zob. inTransaction). */
    async addReminder(input, options) {
      const reminder = createReminder(input, options);
      const ctx = writeContext();
      const disk = ctx.key ? await sealReminder(reminder, ctx.key) : reminder;
      await pause('sealed');
      await runTx(['reminders'], 'readwrite', (tx) => {
        tx.objectStore('reminders').add(disk);
      }, { stamp: ctx.stamp });
      return reminder;
    },

    async getReminder(id) {
      const r = await runTx(['reminders'], 'readonly', (tx) =>
        promisify(tx.objectStore('reminders').get(id)));
      return r ?? null;
    },

    /** Wszystkie przypomnienia; usunięte (deletedAt) są pomijane, chyba że includeDeleted. */
    async listReminders({ includeDeleted = false } = {}) {
      const all = await runTx(['reminders'], 'readonly', (tx) =>
        promisify(tx.objectStore('reminders').getAll()));
      return includeDeleted ? all : all.filter((r) => r.deletedAt === null);
    },

    /** Zapisuje zmienione przypomnienie (waliduje i ustawia updatedAt). */
    async putReminder(reminder, { now = new Date() } = {}) {
      const next = { ...reminder, updatedAt: now.toISOString() };
      const errors = validateReminder(next);
      if (errors.length) throw new TypeError(errors.join(' '));
      const ctx = writeContext();
      const disk = ctx.key ? await sealReminder(next, ctx.key) : next;
      await pause('sealed');
      await runTx(['reminders'], 'readwrite', (tx) => {
        tx.objectStore('reminders').put(disk);
      }, { stamp: ctx.stamp });
      return next;
    },

    /**
     * Atomowa zmiana jednego przypomnienia: odczyt i zapis w JEDNEJ transakcji,
     * więc równoległa zmiana z innej karty nie zostanie po cichu nadpisana
     * starszą kopią z pamięci.
     * @param {string} id
     * @param {(current: object) => object} change zwraca nowy obiekt albo ten sam (= bez zmian)
     * @param {{now?: Date, allowDeleted?: boolean}} [opts] allowDeleted — tylko dla przywracania
     * @returns {Promise<{reminder: object, changed: boolean}>}
     */
    async updateReminder(id, change, { now = new Date(), allowDeleted = false, stamp } = {}) {
      // `stamp` — znacznik zapamiętany przez wywołującego razem z kluczem (editReminder); domyślnie bieżący.
      return runTx(['reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const os = tx.objectStore('reminders');
        const req = os.get(id);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const current = req.result;
          if (!current || (current.deletedAt !== null && !allowDeleted)) {
            reject(new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.'));
            return;
          }
          let next;
          try { next = change(current); } catch (err) { reject(err); return; }
          if (next === current) { resolve({ reminder: current, changed: false }); return; }

          next = { ...next, id: current.id, createdAt: current.createdAt, updatedAt: now.toISOString() };
          const errors = validateReminder(next);
          if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
          os.put(next);
          resolve({ reminder: next, changed: true });
        };
      }), stamp === undefined ? {} : { stamp }); // `stamp: undefined` wyłączyłby kontrolę — tylko podany
    },

    /**
     * Przekłada termin (RESCHEDULE.TOMORROW / PLUS_7 / DATE / CLEAR) i od razu zapisuje.
     * @param {{today?: string, date?: string, now?: Date}} [opts]
     */
    rescheduleReminder(id, action, { today, date, now, expectedDue } = {}) {
      return api.updateReminder(id, (r) => {
        // expectedDue: termin, od którego zaczęła się edycja — inny = zmiana z innej karty, bez nadpisania.
        if (expectedDue !== undefined && !sameDue(r.due, expectedDue)) {
          throw new EditConflictError('Termin zmienił się w międzyczasie (np. w innej karcie).');
        }
        return applyReschedule(r, action, { today, date });
      }, { now });
    },

    /**
     * Cofa przełożenie: przywraca previousDue tylko wtedy, gdy obecny termin
     * to nadal appliedDue (zob. applyUndo). changed:false = nic nie cofnięto.
     */
    undoReschedule(id, appliedDue, previousDue, { now } = {}) {
      return api.updateReminder(id, (r) => applyUndo(r, appliedDue, previousDue), { now });
    },

    // --- Edycja i usuwanie (1B.2) ------------------------------------------

    /**
     * Zmienia tytuł i opis (pozostałe pola bez zmian). Z `base` — stanem, od
     * którego zaczęto edycję — wykrywa zmianę w międzyczasie (EditConflictError).
     */
    async editReminder(id, { title, notes }, { base, now } = {}) {
      const ctx = writeContext();
      if (!ctx.key) {
        return api.updateReminder(id, (r) => applyEdit(r, { title, notes }, base), { now, stamp: ctx.stamp });
      }
      // Zaszyfrowana treść: porównanie z `base` i szyfrowanie przed transakcją, a w transakcji — sprawdzenie,
      // że zapisana treść jest nadal ta, którą odszyfrowano (inaczej ktoś zmienił ją w międzyczasie).
      const current = await rawGet(id);
      if (!current || current.deletedAt !== null) throw new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.');
      const plain = current.enc !== undefined ? await openReminder(current) : current;
      const edited = applyEdit(plain, { title, notes }, base);
      if (edited === plain) return { reminder: plain, changed: false };
      const errors = validateReminder(edited);
      if (errors.length) throw new TypeError(errors.join(' '));
      const { enc } = await sealReminder(edited, ctx.key);
      await pause('sealed');
      return api.updateReminder(id, (r) => {
        if (!sameContent(r, current)) throw new EditConflictError(EDIT_CONFLICT_MESSAGE);
        return { ...r, title: null, notes: null, enc };
      }, { now, stamp: ctx.stamp });
    },

    /**
     * Miękkie usunięcie (deletedAt). Rekord zostaje w bazie i w kopiach zapasowych.
     * Otwartego wystąpienia serii tak nie usuwamy — tylko przez completeOccurrence({skip: true}),
     * które pilnuje następcy (Codex, 4. przegląd, uwaga 2). Wykonane wystąpienia (Historia) — normalnie.
     */
    deleteReminder(id, { now = new Date() } = {}) {
      // Ta sama chwila w deletedAt i updatedAt.
      return api.updateReminder(id, (r) => {
        if (r.seriesId !== null && r.status === 'open') {
          throw new EditConflictError('To wystąpienie zadania cyklicznego — usuń je jako wystąpienie. Odśwież widok i spróbuj ponownie.');
        }
        return applyDelete(r, { now });
      }, { now });
    },

    /**
     * Cofnięcie usunięcia: tylko jeśli rekord jest nadal usunięty TYM SAMYM
     * usunięciem (deletedAt). changed:false = nic nie przywrócono.
     * Otwarte wystąpienie serii wraca tylko przez undoCompleteOccurrence (jedno otwarte na serię).
     */
    restoreReminder(id, deletedAt, { now } = {}) {
      return api.updateReminder(id, (r) => {
        if (r.seriesId !== null && r.status === 'open') {
          throw new EditConflictError('To wystąpienie zadania cyklicznego — nie można go przywrócić w ten sposób.');
        }
        return applyRestore(r, deletedAt);
      }, { now, allowDeleted: true });
    },

    // --- „Na teraz” (1B.5) --------------------------------------------------

    /**
     * Operacja na liście „Na teraz” w JEDNEJ transakcji: odczyt wszystkich
     * przypomnień, wyliczenie zmian, zapis. `plan(all)` zwraca
     * { changes: Map<id, focusRank|null>, result } — zapisujemy tylko zmienione rekordy.
     */
    async updateFocus(plan, { now = new Date() } = {}) {
      return runTx(['reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const os = tx.objectStore('reminders');
        const req = os.getAll();
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          let outcome;
          try { outcome = plan(req.result); } catch (err) { reject(err); return; }
          const updated = [];
          for (const r of req.result) {
            if (!outcome.changes.has(r.id)) continue;
            const focusRank = outcome.changes.get(r.id);
            if (focusRank === r.focusRank) continue;
            const next = { ...r, focusRank, updatedAt: now.toISOString() };
            const errors = validateReminder(next);
            if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
            os.put(next);
            updated.push(next);
          }
          resolve({ ...outcome.result, updated, changed: updated.length > 0 });
        };
      }));
    },

    /** Dodaje na KONIEC listy „Na teraz”. Ponowne dodanie tego samego nic nie zmienia (bez duplikatów). */
    pinReminder(id, opts) {
      return api.updateFocus((all) => {
        const target = all.find((r) => r.id === id);
        if (!target || target.deletedAt !== null) throw new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.');
        const list = focusList(all);
        if (target.focusRank !== null && list.some((r) => r.id === id)) {
          return { changes: new Map(), result: { position: list.findIndex((r) => r.id === id) + 1, count: list.length } };
        }
        const changes = new Map();
        if (ranksAreHealthy(list)) {
          changes.set(id, rankBetween(list.at(-1)?.focusRank ?? null, null));
        } else {
          // Nietypowe klucze (np. z importu) — porządkujemy całą listę, zachowując kolejność.
          const keys = rebalanceRanks(list.length + 1);
          list.forEach((r, i) => changes.set(r.id, keys[i]));
          changes.set(id, keys.at(-1));
        }
        return { changes, result: { position: list.length + 1, count: list.length + 1 } };
      }, opts);
    },

    /** Zdejmuje z „Na teraz” (focusRank = null). Przypomnienie zostaje. Zwraca poprzednią pozycję do „Cofnij”. */
    unpinReminder(id, opts) {
      return api.updateFocus((all) => {
        const target = all.find((r) => r.id === id);
        if (!target) throw new Error('Nie znaleziono przypomnienia.');
        return { changes: new Map([[id, null]]), result: { previousRank: target.focusRank } };
      }, opts);
    },

    /**
     * „Cofnij” zdjęcia: przywraca poprzedni klucz, ale tylko jeśli przypomnienie
     * nadal jest poza listą (nikt go w międzyczasie nie przypiął ponownie).
     */
    restoreFocusRank(id, previousRank, opts) {
      return api.updateFocus((all) => {
        const target = all.find((r) => r.id === id);
        const ok = target && target.deletedAt === null && target.focusRank === null && previousRank !== null;
        return { changes: ok ? new Map([[id, previousRank]]) : new Map(), result: {} };
      }, opts);
    },

    /**
     * Przesuwa o jedną pozycję w górę (-1) lub w dół (+1). Zmienia zwykle JEDEN
     * rekord; przy nietypowych kluczach porządkuje całą listę (w tej samej transakcji).
     */
    moveInFocus(id, delta, opts) {
      return api.updateFocus((all) => {
        const list = focusList(all);
        const i = list.findIndex((r) => r.id === id);
        if (i === -1) throw new Error('Tego przypomnienia nie ma na liście „Na teraz”.');
        const j = i + delta;
        if (delta === 0 || j < 0 || j >= list.length) {
          return { changes: new Map(), result: { position: i + 1, count: list.length } };
        }
        const order = list.filter((r) => r.id !== id);
        order.splice(j, 0, list[i]); // docelowa kolejność
        const changes = new Map();
        try {
          if (!ranksAreHealthy(list)) throw new RankError('przenumerowanie');
          const before = order[j - 1]?.focusRank ?? null;
          const after = order[j + 1]?.focusRank ?? null;
          changes.set(id, rankBetween(before, after));
        } catch (err) {
          if (!(err instanceof RankError)) throw err;
          const keys = rebalanceRanks(order.length);
          order.forEach((r, k) => changes.set(r.id, keys[k]));
        }
        return { changes, result: { position: j + 1, count: list.length } };
      }, opts);
    },

    // --- Wykonane (1B.3) -----------------------------------------------------

    /**
     * Oznacza jako wykonane (status „done”, doneAt, zdjęcie z „Na teraz”).
     * Zwraca też poprzednią pozycję w „Na teraz” — do „Cofnij”.
     */
    async completeReminder(id, { now = new Date() } = {}) {
      let previousRank = null;
      const res = await api.updateReminder(id, (r) => {
        // Wystąpienie serii wykonuje się przez completeOccurrence (tworzy następne wystąpienie).
        if (r.seriesId !== null) throw new Error('To wystąpienie zadania cyklicznego — użyj wykonania wystąpienia.');
        previousRank = r.focusRank;
        return applyComplete(r, { now });
      }, { now });
      return { ...res, previousRank };
    },

    /**
     * „Cofnij” wykonania. Przywraca tylko TO SAMO wykonanie (doneAt). Pozycja w
     * „Na teraz” wraca na dawne miejsce; jeśli ten klucz zajęła w międzyczasie
     * inna sprawa, przywracana trafia tuż za nią (bez wspólnej pozycji).
     */
    async reopenReminder(id, doneAt, previousRank, { now = new Date() } = {}) {
      return runTx(['reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const os = tx.objectStore('reminders');
        const req = os.getAll();
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          let plan;
          try { plan = planReopen(req.result, id, doneAt, previousRank, now.toISOString()); } catch (err) { reject(err); return; }
          for (const r of plan.updated) os.put(r);
          resolve(plan);
        };
      }));
    },

    // --- Zadania cykliczne (etap 4, docs/projekt-zadania-cykliczne.md) --------

    async getSeries(id) {
      const s = await runTx(['series'], 'readonly', (tx) => promisify(tx.objectStore('series').get(id)));
      return s ?? null;
    },

    async listSeries() {
      return runTx(['series'], 'readonly', (tx) => promisify(tx.objectStore('series').getAll()));
    },

    /**
     * „Powtarzaj”: zwykłe otwarte przypomnienie staje się wystąpieniem nr 0 nowej serii.
     * Data początkowa = termin przypomnienia; tryb stały wymaga terminu (z niego bierze dzień),
     * tryb „od wykonania” bez terminu liczy od dziś. Godzina terminu przechodzi na serię.
     * @param {{mode: 'fixed'|'afterDone', unit: 'day'|'week'|'month', interval: number, weekdays?: number[]|null}} repeat
     * @returns {Promise<{reminder: object, series: object}>} `reminder.updatedAt` służy do „Cofnij”
     */
    async makeRecurring(reminderId, { mode, unit, interval, weekdays = null }, { now = new Date(), expectedDue } = {}) {
      const iso = now.toISOString();
      return runTx(['reminders', 'series'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const ss = tx.objectStore('series');
        const req = rs.get(reminderId);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const r = req.result;
          if (!r || r.deletedAt !== null) { reject(new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.')); return; }
          if (r.status !== 'open') { reject(new Error('Powtarzanie można ustawić tylko dla niewykonanej sprawy.')); return; }
          // expectedDue: termin, z którego liczono podgląd w formularzu. Inny = seria nie byłaby tą, którą pokazano
          // (Codex, 4. przegląd, uwaga 5).
          if (expectedDue !== undefined && !sameDue(r.due, expectedDue)) {
            reject(new EditConflictError('Termin zmienił się w międzyczasie (np. w innej karcie).'));
            return;
          }
          if (r.seriesId === null) { create(r); return; }
          // Sprawa była w serii: nowe powtarzanie tylko wtedy, gdy tamta seria jest zakończona albo usunięta.
          const oq = ss.get(r.seriesId);
          oq.onerror = () => reject(oq.error);
          oq.onsuccess = () => {
            const old = oq.result;
            if (old && old.status === 'active' && old.deletedAt === null) { reject(new Error('To przypomnienie już się powtarza.')); return; }
            create(r);
          };
        };
        const create = (r) => {
          if (mode === 'fixed' && !r.due) {
            reject(new Error('Stały termin wymaga terminu — dzień powtarzania bierze się z terminu. Ustaw termin albo wybierz „od wykonania”.'));
            return;
          }
          const rule = { mode, unit, interval, anchorDate: r.due?.date ?? todayLocal(now), weekdays: weekdays ?? null };
          const problems = validateRule(rule);
          if (!REPEAT_MODES.includes(mode)) problems.push('Nieznany tryb powtarzania.');
          if (problems.length) { reject(new TypeError(problems.join(' '))); return; }
          const series = {
            id: uuidv7(now.getTime()), schemaVersion: 1, rule, time: r.due?.time ?? null,
            status: 'active', createdAt: iso, updatedAt: iso, deletedAt: null,
          };
          const next = { ...r, seriesId: series.id, occurrence: 0, updatedAt: iso };
          const errors = validateReminder(next);
          if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
          tx.objectStore('series').add(series);
          rs.put(next);
          // `previous`: przynależność sprzed zmiany (np. zakończona seria) — „Cofnij” ją przywraca.
          resolve({ reminder: next, series, previous: { seriesId: r.seriesId, occurrence: r.occurrence } });
        };
      }));
    },

    /**
     * „Cofnij” ustawienia powtarzania: tylko jeśli od tamtej chwili ani przypomnienie, ani seria się nie zmieniły.
     * Seria jest usuwana miękko (deletedAt), przypomnienie wraca do zwykłego.
     */
    async undoMakeRecurring(reminderId, seriesId, expectedUpdatedAt, { now = new Date(), previous = null } = {}) {
      const iso = now.toISOString();
      return runTx(['reminders', 'series'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const ss = tx.objectStore('series');
        const aq = rs.getAll();
        aq.onerror = () => reject(aq.error);
        aq.onsuccess = () => {
          const all = aq.result;
          const sq = ss.get(seriesId);
          sq.onerror = () => reject(sq.error);
          sq.onsuccess = () => {
            const r = all.find((x) => x.id === reminderId);
            const s = sq.result;
            const same = r && s && r.seriesId === seriesId && r.occurrence === 0 && r.updatedAt === expectedUpdatedAt
              && s.updatedAt === expectedUpdatedAt && s.deletedAt === null;
            if (!same) { resolve({ changed: false, reminder: r ?? null }); return; }
            const back = { seriesId: previous?.seriesId ?? null, occurrence: previous?.occurrence ?? null };
            const restore = () => {
              const plain = { ...r, ...back, updatedAt: iso };
              const errors = validateReminder(plain);
              if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
              rs.put(plain);
              ss.put({ ...s, deletedAt: iso, updatedAt: iso });
              resolve({ changed: true, reminder: plain });
            };
            if (back.seriesId === null) { restore(); return; }
            // Powrót do dawnej serii: `previous` przychodzi z interfejsu, więc sprawdzamy go w tej transakcji —
            // seria musi istnieć, nie mieć innego otwartego wystąpienia ani zajętego numeru (Codex, 4. przegląd, uwaga 3).
            const pq = ss.get(back.seriesId);
            pq.onerror = () => reject(pq.error);
            pq.onsuccess = () => {
              const old = pq.result;
              const taken = all.some((x) => x.id !== reminderId && x.seriesId === back.seriesId && x.occurrence === back.occurrence);
              if (!old || old.deletedAt !== null || taken || openOccurrences(all, back.seriesId, reminderId).length > 0) {
                resolve({ changed: false, reason: 'previous-series-changed', reminder: r });
                return;
              }
              restore();
            };
          };
        };
      }));
    },

    /**
     * Wykonanie wystąpienia serii (albo „Usuń to wystąpienie”, gdy skip: true) i utworzenie następnego —
     * w JEDNEJ transakcji (projekt, sekcja 2, „Wykonanie wystąpienia”).
     * Termin i identyfikator następcy są liczone PRZED transakcją (Web Crypto jest asynchroniczne).
     * W transakcji: ponowny odczyt i warunki (wystąpienie nadal otwarte i niezmienione, seria niezmieniona) —
     * inaczej `changed: false` bez żadnego zapisu (podwójne kliknięcie, druga karta).
     * Następca jest tworzony przez add(); tylko następca usunięty wcześniej przez „Cofnij” jest przywracany.
     * Seria zakończona („Zakończ powtarzanie”) albo bez terminu w zakresie lat: wykonanie bez następcy.
     * @returns {Promise<{changed: boolean, reminder: object, successor?: object|null, undo?: object}>}
     */
    async completeOccurrence(id, { now = new Date(), skip = false } = {}) {
      const before = await api.getReminder(id);
      if (!before || before.deletedAt !== null) throw new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.');
      if (before.seriesId === null) throw new Error('To przypomnienie nie należy do serii.');
      if (before.status !== 'open') return { changed: false, reminder: before };
      const seriesBefore = await api.getSeries(before.seriesId);
      if (!seriesBefore || seriesBefore.deletedAt !== null) throw new Error('Nie znaleziono serii tego przypomnienia.');
      // „Usuń to wystąpienie” (skip) przy „od wykonania”: liczymy od późniejszej z dat — termin usuniętego albo dziś —
      // żeby następne nie wypadło tego samego dnia ani wcześniej niż usunięte (decyzja użytkowniczki 1.12.2026).
      // Przy stałym terminie nextAfterCompletion i tak bierze późniejszą z dat; zwykłe wykonanie — od dziś.
      const today = todayLocal(now);
      const dueDate = before.due?.date ?? null;
      const fromDate = skip && dueDate !== null && dueDate > today ? dueDate : today;
      const next = seriesBefore.status === 'active'
        ? nextAfterCompletion(seriesBefore.rule, { due: dueDate, doneDate: fromDate, current: before.occurrence })
        : null;
      const succId = next ? await successorId(before.seriesId, before.id) : null;
      const iso = now.toISOString();

      return runTx(['reminders', 'series'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const ss = tx.objectStore('series');
        const rq = rs.get(id);
        rq.onerror = () => reject(rq.error);
        rq.onsuccess = () => {
          const sq = ss.get(before.seriesId);
          sq.onerror = () => reject(sq.error);
          sq.onsuccess = () => {
            const r = rq.result;
            const s = sq.result;
            const unchanged = r && s && r.status === 'open' && r.deletedAt === null && r.updatedAt === before.updatedAt
              && s.updatedAt === seriesBefore.updatedAt && s.deletedAt === null;
            if (!unchanged) { resolve({ changed: false, reminder: r ?? before }); return; }

            const done = skip ? { ...applyDelete(r, { now }), updatedAt: iso } : { ...applyComplete(r, { now }), updatedAt: iso };
            const undo = {
              id, mode: skip ? 'skip' : 'done', at: skip ? done.deletedAt : done.doneAt, previousRank: r.focusRank,
              successorId: null, successorUpdatedAt: null, seriesBefore: s, seriesAfterUpdatedAt: null,
            };
            rs.put(done);

            const finish = (successor) => {
              // Seria zmienia się tylko, gdy przesuwa się kotwica („od wykonania”) albo harmonogram wyszedł poza zakres lat.
              let seriesAfter = null;
              if (s.status === 'active' && !next) seriesAfter = { ...s, status: 'ended', updatedAt: iso };
              else if (next && s.rule.mode === 'afterDone') seriesAfter = { ...s, rule: next.rule, updatedAt: iso };
              // Zakończona seria straciła ostatnie otwarte wystąpienie: nowy znacznik unieważnia wcześniejsze
              // „Cofnij zakończenie” z innej karty (Codex, 4. przegląd, uwaga 4).
              else if (s.status !== 'active') seriesAfter = { ...s, updatedAt: iso };
              if (seriesAfter) { ss.put(seriesAfter); undo.seriesAfterUpdatedAt = iso; }
              resolve({ changed: true, reminder: done, successor, series: seriesAfter ?? s, undo });
            };
            if (!next) { finish(null); return; }

            const eq = rs.get(succId);
            eq.onerror = () => reject(eq.error);
            eq.onsuccess = () => {
              const existing = eq.result;
              if (existing && existing.deletedAt === null) {
                reject(new Error('Następne wystąpienie już istnieje — wykonanie przerwane bez zmian.'));
                return;
              }
              // Przywracamy tylko „własny” rekord: ta sama seria i ten sam numer. Inny nigdy nie jest nadpisywany.
              if (existing && (existing.seriesId !== r.seriesId || existing.occurrence !== next.occurrence)) {
                reject(new Error('Identyfikator następnego wystąpienia jest zajęty przez inny rekord — wykonanie przerwane bez zmian.'));
                return;
              }
              const successor = {
                id: succId, schemaVersion: done.schemaVersion, title: r.title, notes: r.notes,
                ...(r.enc !== undefined ? { enc: r.enc } : {}), // zaszyfrowana treść przechodzi bez zmian (ADR 0004)
                due: { date: next.date, time: s.time }, categoryId: r.categoryId, status: 'open', doneAt: null,
                focusRank: null, // zasada 7: następne wystąpienie nie trafia samo do „Na teraz”
                createdAt: existing?.createdAt ?? iso, updatedAt: iso, deletedAt: null,
                seriesId: r.seriesId, occurrence: next.occurrence,
              };
              const errors = validateReminder(successor);
              if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
              if (existing) rs.put(successor); else rs.add(successor); // add(): powtórka = błąd = przerwanie całości
              undo.successorId = succId;
              undo.successorUpdatedAt = iso;
              finish(successor);
            };
          };
        };
      }));
    },

    /**
     * „Cofnij” wykonania (albo pominięcia) wystąpienia. Tylko jeśli następca nie był od tamtej chwili zmieniany
     * i seria jest w stanie po wykonaniu — inaczej `changed: false`, bez zapisu.
     * Następca NIE jest kasowany fizycznie: dostaje deletedAt (przyszła synchronizacja go nie „wskrzesi”).
     * Poprzednik wraca na swoje miejsce (także w „Na teraz”), seria — do stanu sprzed wykonania.
     */
    async undoCompleteOccurrence(undo, { now = new Date() } = {}) {
      const iso = now.toISOString();
      return runTx(['reminders', 'series'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const ss = tx.objectStore('series');
        const aq = rs.getAll();
        aq.onerror = () => reject(aq.error);
        aq.onsuccess = () => {
          const sq = ss.get(undo.seriesBefore.id);
          sq.onerror = () => reject(sq.error);
          sq.onsuccess = () => {
            const all = aq.result;
            const s = sq.result;
            const succ = undo.successorId ? all.find((r) => r.id === undo.successorId) : null;
            if (undo.successorId && (!succ || succ.deletedAt !== null || succ.updatedAt !== undo.successorUpdatedAt)) {
              resolve({ changed: false, reason: 'successor-changed' });
              return;
            }
            if (undo.seriesAfterUpdatedAt !== null && s?.updatedAt !== undo.seriesAfterUpdatedAt) {
              resolve({ changed: false, reason: 'series-changed' });
              return;
            }
            const tombstone = succ ? { ...succ, deletedAt: iso, updatedAt: iso } : null;
            const view = tombstone ? all.map((r) => (r.id === tombstone.id ? tombstone : r)) : all;

            let writes;
            let restored;
            try {
              if (undo.mode === 'done') {
                const plan = planReopen(view, undo.id, undo.at, undo.previousRank, iso);
                if (!plan.changed) { resolve({ changed: false, reason: 'occurrence-changed' }); return; }
                writes = plan.updated;
                restored = plan.reminder;
              } else {
                const r = view.find((x) => x.id === undo.id);
                const back = r && applyRestore(r, undo.at);
                if (!r || back === r) { resolve({ changed: false, reason: 'occurrence-changed' }); return; }
                // Jedno otwarte wystąpienie na serię — także po cofnięciu „Usuń to wystąpienie”.
                if (openOccurrences(view, r.seriesId, r.id).length > 0) {
                  resolve({ changed: false, reason: 'series-has-open' });
                  return;
                }
                restored = { ...back, updatedAt: iso };
                writes = [restored];
              }
            } catch (err) { reject(err); return; }

            if (tombstone) rs.put(tombstone);
            for (const w of writes) rs.put(w);
            const series = undo.seriesAfterUpdatedAt !== null ? { ...undo.seriesBefore, updatedAt: iso } : null;
            if (series) ss.put(series);
            resolve({ changed: true, reminder: restored, removed: tombstone, updated: writes, series });
          };
        };
      }));
    },

    /** „Zakończ powtarzanie”: nowe wystąpienia już nie powstają; bieżące zostaje jako zwykła sprawa w serii. */
    async endSeries(seriesId, { now = new Date() } = {}) {
      const iso = now.toISOString();
      return runTx(['series'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const ss = tx.objectStore('series');
        const q = ss.get(seriesId);
        q.onerror = () => reject(q.error);
        q.onsuccess = () => {
          const s = q.result;
          if (!s || s.deletedAt !== null) { reject(new Error('Nie znaleziono serii.')); return; }
          if (s.status === 'ended') { resolve({ changed: false, series: s }); return; }
          const ended = { ...s, status: 'ended', updatedAt: iso };
          ss.put(ended);
          resolve({ changed: true, series: ended, previousUpdatedAt: s.updatedAt });
        };
      }));
    },

    /**
     * „Cofnij” zakończenia powtarzania — tylko jeśli seria nie zmieniła się od tamtej chwili
     * i ma dokładnie jedno otwarte wystąpienie, od którego może iść dalej (Codex, 4. przegląd, uwaga 4).
     */
    async undoEndSeries(seriesId, endedUpdatedAt, { now = new Date() } = {}) {
      const iso = now.toISOString();
      return runTx(['series', 'reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const ss = tx.objectStore('series');
        const aq = tx.objectStore('reminders').getAll();
        aq.onerror = () => reject(aq.error);
        const q = ss.get(seriesId);
        q.onerror = () => reject(q.error);
        q.onsuccess = () => {
          const s = q.result;
          if (!s || s.status !== 'ended' || s.updatedAt !== endedUpdatedAt) { resolve({ changed: false, series: s ?? null }); return; }
          if (openOccurrences(aq.result, seriesId).length !== 1) { resolve({ changed: false, series: s, reason: 'no-open-occurrence' }); return; }
          const active = { ...s, status: 'active', updatedAt: iso };
          ss.put(active);
          resolve({ changed: true, series: active });
        };
      }));
    },

    // --- Historia (1B.4) ---------------------------------------------------

    /**
     * Przywrócenie z Historii do aktywnych. NIE wraca do „Na teraz” (decyzja
     * użytkowniczki). Tylko jeśli to nadal to samo wykonanie (doneAt).
     */
    async restoreFromHistory(id, doneAt, opts) {
      const before = await api.getReminder(id);
      if (before && before.seriesId !== null) return api.restoreOccurrence(before, doneAt, opts);
      return api.reopenReminder(id, doneAt, null, opts);
    },

    /**
     * Przywrócenie z Historii wystąpienia serii = spóźnione „Cofnij” (decyzja 22.11.2026, wariant B):
     * sprawa wraca na listę, a jej następca dostaje deletedAt — ale tylko wtedy, gdy następca jest jedynym
     * otwartym wystąpieniem i nikt go od wykonania nie zmieniał (updatedAt = chwila wykonania poprzednika).
     * Bez następcy (seria zakończona) — zwykłe przywrócenie, o ile seria nie ma innego otwartego wystąpienia.
     * @returns {Promise<{changed: boolean, reason?: string, reminder?: object, updated?: object[], removed?: object|null, undo?: object}>}
     *   reason: 'occurrence-changed' | 'successor-changed' | 'not-latest'
     */
    async restoreOccurrence(before, doneAt, { now = new Date() } = {}) {
      const iso = now.toISOString();
      const succId = await successorId(before.seriesId, before.id); // przed transakcją (Web Crypto)
      return runTx(['reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const aq = rs.getAll();
        aq.onerror = () => reject(aq.error);
        aq.onsuccess = () => {
          const all = aq.result;
          const target = all.find((r) => r.id === before.id);
          if (!target || target.deletedAt !== null) { reject(new Error('Nie znaleziono przypomnienia — mogło zostać usunięte.')); return; }
          if (target.status !== 'done' || target.doneAt !== doneAt || target.seriesId !== before.seriesId) {
            resolve({ changed: false, reason: 'occurrence-changed', reminder: target });
            return;
          }
          const others = openOccurrences(all, target.seriesId, target.id);
          let tombstone = null;
          if (others.length > 0) {
            const succ = others.length === 1 && others[0].id === succId ? others[0] : null;
            if (!succ) { resolve({ changed: false, reason: 'not-latest', reminder: target }); return; }
            if (succ.updatedAt !== target.doneAt) { resolve({ changed: false, reason: 'successor-changed', reminder: target }); return; }
            tombstone = { ...succ, deletedAt: iso, updatedAt: iso };
          }
          const view = tombstone ? all.map((r) => (r.id === tombstone.id ? tombstone : r)) : all;
          let plan;
          try { plan = planReopen(view, target.id, doneAt, null, iso); } catch (err) { reject(err); return; }
          if (tombstone) rs.put(tombstone);
          for (const w of plan.updated) rs.put(w);
          resolve({
            ...plan, removed: tombstone,
            undo: { id: target.id, doneAt, restoredUpdatedAt: iso, successorId: tombstone?.id ?? null, successorUpdatedAt: tombstone ? iso : null },
          });
        };
      }));
    },

    /**
     * „Cofnij” przywrócenia wystąpienia: wystąpienie wraca do Historii z pierwotną chwilą wykonania, a następca
     * (jeśli był) wraca na listę — tylko jeśli od przywrócenia żadne z nich się nie zmieniło.
     */
    async undoRestoreOccurrence(undo, { now = new Date() } = {}) {
      const iso = now.toISOString();
      return runTx(['reminders'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const rs = tx.objectStore('reminders');
        const aq = rs.getAll();
        aq.onerror = () => reject(aq.error);
        aq.onsuccess = () => {
          const all = aq.result;
          const target = all.find((r) => r.id === undo.id);
          const succ = undo.successorId ? all.find((r) => r.id === undo.successorId) : null;
          const back = target && target.deletedAt === null ? applyRecomplete(target, undo.doneAt, undo.restoredUpdatedAt) : target;
          const succOk = !undo.successorId || (succ && succ.deletedAt !== null && succ.updatedAt === undo.successorUpdatedAt);
          if (!target || back === target || !succOk
              || (succ && openOccurrences(all, target.seriesId, target.id).length > 0)) {
            resolve({ changed: false, reminder: target ?? null });
            return;
          }
          const done = { ...back, updatedAt: iso };
          const revived = succ ? { ...succ, deletedAt: null, updatedAt: iso } : null;
          for (const r of [done, revived].filter(Boolean)) {
            const errors = validateReminder(r);
            if (errors.length) { reject(new TypeError(errors.join(' '))); return; }
          }
          rs.put(done);
          if (revived) rs.put(revived);
          resolve({ changed: true, reminder: done, successor: revived });
        };
      }));
    },

    /**
     * „Cofnij” przywrócenia: z powrotem do Historii z ORYGINALNĄ chwilą ukończenia,
     * o ile od przywrócenia nic się nie zmieniło (updatedAt).
     */
    undoRestoreFromHistory(id, doneAt, restoredUpdatedAt, { now } = {}) {
      return api.updateReminder(id, (r) => applyRecomplete(r, doneAt, restoredUpdatedAt), { now });
    },

    // --- Kopie zapasowe (docs/format-kopii.md) ----------------------------

    /**
     * Wszystkie dane do kopii: przypomnienia (także wykonane i usunięte)
     * oraz kategorie — odczytane w JEDNEJ transakcji, czyli spójny stan.
     */
    /**
     * @param {{password?: string}} [opts] przy włączonym szyfrowaniu jawny eksport wymaga hasła
     *   (projekt-zaszyfrowane-kopie.md, D6); złe hasło = WrongSecretError, nic nie odczytane.
     */
    async exportAll({ password } = {}) {
      // Jawny plik przy włączonym szyfrowaniu byłby wyciekiem (Codex, przegląd magazynu, uwaga 2) — chyba że
      // użytkowniczka świadomie poda hasło. Sprawdzenie wiersza w TEJ SAMEJ transakcji co odczyt: karta otwarta
      // przed włączeniem (encRow === null) nie wyeksportuje jawnych danych, gdy inna karta właśnie zaczęła szyfrować
      // (Codex, potwierdzenie poprawek, uwaga 2).
      // Klucz i wiersz zapamiętane RAZEM na początku (Codex, przegląd 3a–4e, uwaga 2): hasło sprawdzamy dla tego
      // wiersza, odczyt musi zobaczyć ten sam wiersz, a treść odszyfrowujemy tym samym kluczem. Wymiana klucza
      // w międzyczasie = EncryptionChangedError (stare hasło nie autoryzuje eksportu danych po wymianie).
      const ctx = writeContext();
      if (encRow) {
        if (typeof password !== 'string') throw new PlainExportBlockedError();
        if (encRow.state !== 'on') throw new EncryptionChangedError();
        const row = await currentRow();
        if (rowStamp(row) !== ctx.stamp) throw new EncryptionChangedError();
        await openKeyring(row.keyring, password);
      }
      await pause('exportAuth');
      const raw = await readAllChecked(ctx.stamp);
      if (!ctx.key) return { reminders: raw.reminders, categories: raw.categories, series: raw.series };
      return openAllWith(ctx.key, raw);
    },

    /**
     * Zaszyfrowana kopia (format 3, projekt-zaszyfrowane-kopie.md). Hasło nie jest potrzebne: klucz jest
     * w pamięci odblokowanej karty, a pęk kluczy bierzemy z wiersza szyfrowania odczytanego w TEJ SAMEJ
     * transakcji co dane — więc klucz, `keyId` i pęk w pliku na pewno do siebie pasują.
     * @returns {Promise<{ok: true, text: string, count: number} | {ok: false, error: string}>}
     */
    async exportEncryptedBackup({ now = new Date() } = {}) {
      if (!encRow) throw new Error('Zaszyfrowana kopia wymaga włączonego szyfrowania.');
      if (encRow.state !== 'on') throw new EncryptionChangedError();
      // Klucz zapamiętany razem ze znacznikiem; odczyt musi zobaczyć DOKŁADNIE ten wiersz, więc pęk i keyId w pliku
      // należą do tego klucza — także gdy w tej karcie zaczęła się w międzyczasie wymiana (Codex, uwaga 2).
      const ctx = writeContext();
      const raw = await readAllChecked(ctx.stamp);
      await pause('exportRead');
      const data = await openAllWith(ctx.key, raw);
      return buildVerifiedEncryptedBackup(data, { dek: ctx.key, keyId: raw.enc.keyId, keyring: raw.enc.keyring, now });
    },

    /**
     * Zastępuje WSZYSTKIE przypomnienia, kategorie i serie — atomowo, w JEDNEJ transakcji: wszystko albo nic.
     * Dane muszą być wcześniej sprawdzone (backup.js → parseBackup); tu dla
     * pewności każdy rekord jest walidowany jeszcze raz PRZED wyczyszczeniem bazy.
     * Jakikolwiek błąd (walidacja, duplikat klucza lub pary [seria, wystąpienie], błąd zapisu)
     * przerywa transakcję i baza zostaje dokładnie taka jak przed importem.
     */
    /**
     * @param {{reminders: object[], categories?: object[], series?: object[]}} data
     * @param {{expectedRevision?: number, failAfterClear?: boolean}} [opts]
     *   expectedRevision — licznik zmian z chwili podglądu; inny = ConcurrentChangeError, bez zmian w bazie;
     *   failAfterClear — WYŁĄCZNIE dla testów: błąd po wyczyszczeniu i zapisie (test pełnego wycofania).
     */
    async replaceAll({ reminders, categories = [], series = [] }, { expectedRevision, failAfterClear = false } = {}) {
      // Ostatnia bariera: te same zasady co przy imporcie pliku, z powiązaniami między rekordami,
      // sprawdzone PRZED wyczyszczeniem bazy (Codex, 2. przegląd, uwaga 4).
      const problems = validateDataset({ reminders, categories, series });
      if (problems.length) throw new TypeError(`Dane do zastąpienia są niepoprawne: ${problems.join(' ')}`);
      const ctx = writeContext();
      if (ctx.key) { // sprawdzone na jawnej treści — dopiero teraz szyfrujemy (ADR 0004), jednym kluczem
        reminders = await Promise.all(reminders.map((r) => sealReminder(r, ctx.key)));
        categories = await Promise.all(categories.map((c) => sealCategory(c, ctx.key)));
      }
      await pause('sealed');
      return runTx(['reminders', 'categories', 'series'], 'readwrite', (tx) => {
        const rs = tx.objectStore('reminders');
        const cs = tx.objectStore('categories');
        const ss = tx.objectStore('series');
        rs.clear();
        cs.clear();
        ss.clear();
        // add() (nie put()): powtórzony identyfikator = błąd = przerwanie całej transakcji.
        for (const r of reminders) rs.add(r);
        for (const c of categories) cs.add(c);
        for (const s of series) ss.add(s);
        if (failAfterClear) throw new Error('Przerwanie importu na potrzeby testu.');
        return { reminders: reminders.length, categories: categories.length, series: series.length };
      }, { expectedRevision, stamp: ctx.stamp });
    },

    /** Licznik zmian: rośnie przy każdym zapisie. Do porównania przy imporcie (podgląd → potwierdzenie). */
    async getRevision() {
      const row = await runTx(['meta'], 'readonly', (tx) => promisify(tx.objectStore('meta').get(REVISION_KEY)));
      return row?.value ?? 0;
    },

    // --- Szyfrowanie (ADR 0004) ---------------------------------------------

    /**
     * Stan szyfrowania: enabled, state ('off' | 'migrating' | 'on' | 'disabling' | 'corrupt'), locked;
     * changed — wiersz zmieniono w innej karcie (trzeba przeładować); corrupt — wiersz uszkodzony.
     */
    async getEncryption() {
      const row = await readMeta(ENCRYPTION_KEY);
      const bad = row !== null && encryptionRowProblems(row).length > 0;
      return {
        enabled: row !== null, state: bad ? 'corrupt' : (row?.state ?? 'off'), locked: encRow !== null && !dek,
        changed: rowStamp(row) !== rowStamp(encRow), corrupt: bad, screenLocked: screen !== null && dek !== null,
        // Tożsamość klucza (jawna — jest też w nagłówku zaszyfrowanej kopii); w ustawieniach jako skrót klucza.
        keyId: bad ? null : row?.keyId ?? null,
      };
    },

    /** Odblokowanie hasłem (WrongSecretError przy złym). Dokańcza przerwane włączanie/wyłączanie. */
    async unlock(password, { batchSize, failAfterBatches, onProgress } = {}) {
      checkBatchSize(batchSize);
      const row = await currentRow();
      if (row.state === 'rekeying') ({ dek, oldDek } = await unlockRotating(row.keyring, row.previous, { password }));
      else dek = await openKeyring(row.keyring, password);
      screen = null; // hasło odblokowuje także ekran
      pinFailures = 0;
      await finishPending({ batchSize, failAfterBatches, onProgress });
      return { state: encRow?.state ?? 'off' };
    },

    /** Zapomniane hasło: kod odzyskiwania + nowe hasło. Kod nadal działa (nowy daje wymiana klucza — prepareRekey). */
    async recoverWithCode(code, newPassword, { iterations } = {}) {
      let row = await currentRow();
      if (row.state === 'rekeying') {
        // Najpierw dokończenie wymiany klucza (nowe hasło opakuje tylko nowy klucz; stary przestałby się otwierać).
        // Zapomniane hasło to nie wyciek — samo odzyskanie klucza nie wymienia (kod działa dalej).
        ({ dek, oldDek } = await unlockRotating(row.keyring, row.previous, { recoveryCode: code }));
        screen = null;
        pinFailures = 0;
        await finishPending();
        row = await currentRow();
      }
      const key = await openKeyringWithCode(row.keyring, code);
      const keyring = await rewrapPassword(row.keyring, { recoveryCode: code }, newPassword, iterations ? { iterations } : {});
      // Odbiór 6B.5: nowa WERSJA pęku tego samego klucza — synchronizacja opublikuje ją (podpisaną kluczem danych),
      // a inne urządzenia poproszą o nowe hasło (acceptKeyringUpdate). Dowód przejścia (6B.3c) podpisywał poprzednią
      // treść pęku, więc znika: urządzenie, które nie przyjęło jeszcze zmiany klucza, dołącza się z kopii.
      const { transition: _dropped, ...rest } = row;
      await saveRow(row, nextRow(rest, { keyring, keyringRev: (row.keyringRev ?? 0) + 1 }));
      dek = key;
      screen = null;
      pinFailures = 0;
      await finishPending();
      return { state: encRow?.state ?? 'off' };
    },

    /** Pełna blokada: klucz znika z pamięci tej karty, potrzebne hasło. */
    lock() { dropKey(); },

    // --- Blokada ekranu i PIN (ADR 0004, krok 3a) ----------------------------

    /** Ustawienia blokady: pinSet, autoLockMinutes, lockOnHide. */
    /**
     * Ustawienia synchronizacji (6B.5): {configured, url, user, needsPassword} — bez hasła. `needsPassword` = hasło
     * zapisane innym kluczem (np. po nieudanym przepakowaniu) — trzeba je wpisać ponownie.
     */
    /** Ustawienia aplikacji (sekcja J): włączone funkcje; brakujące pola — wartości domyślne. */
    async getAppSettings() {
      const row = await readMeta(APP_SETTINGS_KEY);
      return { focus: typeof row?.focus === 'boolean' ? row.focus : APP_SETTINGS_DEFAULTS.focus };
    },

    /** Zmiana ustawień aplikacji; podane pola zastępują zapisane. Wyłączenie funkcji nie zmienia żadnych danych spraw. */
    async setAppSettings(changes = {}) {
      const known = Object.keys(APP_SETTINGS_DEFAULTS);
      for (const [k, v] of Object.entries(changes)) {
        if (!known.includes(k)) throw new TypeError(`Nieznane ustawienie: ${k}.`);
        if (typeof v !== 'boolean') throw new TypeError(`Ustawienie ${k}: tak albo nie.`);
      }
      return runTx(['meta'], 'readwrite', (tx) => new Promise((resolve, reject) => {
        const meta = tx.objectStore('meta');
        const rq = meta.get(APP_SETTINGS_KEY);
        rq.onerror = () => reject(rq.error);
        rq.onsuccess = () => {
          const cur = rq.result ?? {};
          const next = { focus: typeof cur.focus === 'boolean' ? cur.focus : APP_SETTINGS_DEFAULTS.focus, ...changes };
          meta.put({ key: APP_SETTINGS_KEY, ...next });
          resolve(next);
        };
      }));
    },

    async getSyncSettings() {
      const row = await readMeta(SYNC_KEY);
      if (!row) return { configured: false, url: null, user: null, needsPassword: false };
      return { configured: true, url: row.url, user: row.user, needsPassword: row.keyId !== encRow?.keyId };
    },

    /** Zapis ustawień synchronizacji; hasło konta szyfrowane kluczem danych. Wymaga włączonego szyfrowania. */
    async setSyncSettings({ url, user, password } = {}) {
      if (!encRow || encRow.state !== 'on' || !dek) throw new SyncRequiresEncryptionError();
      const checked = validateSyncUrl(url);
      if (!checked.ok) throw new TypeError(checked.error);
      if (typeof user !== 'string' || !SYNC_USER_RE.test(user)) {
        throw new TypeError('Nazwa konta: litery, cyfry, kropka, minus lub podkreślenie (do 64 znaków).');
      }
      if (typeof password !== 'string' || !password) throw new TypeError('Podaj hasło konta na serwerze.');
      const ctx = writeContext();
      // `token`: każde zapisanie ustawień to nowa „wersja” — sesje i połączenia z poprzednimi ustawieniami (także
      // w innych kartach) przestają działać (Codex, przegląd 0343077..b5e4a2a, uwaga 1).
      const row = {
        key: SYNC_KEY, url: checked.url, user, keyId: encRow.keyId, token: uuidv7(),
        pass: await encryptBlob(ctx.key, SYNC_PASS_CONTEXT, password),
      };
      await runTx(['meta'], 'readwrite', (tx) => { tx.objectStore('meta').put(row); }, { stamp: ctx.stamp });
      return { url: row.url, user };
    },

    /** Usunięcie ustawień synchronizacji (dane i lokalna baza kopert zostają). */
    async clearSyncSettings() {
      await runTx(['meta'], 'readwrite', (tx) => { tx.objectStore('meta').delete(SYNC_KEY); });
    },

    /**
     * Baza na serwerze synchronizacji jako zdalna baza PouchDB. Dane logowania wyłącznie w nagłówku `Authorization`
     * (nigdy w adresie), bez ciasteczek; hasło odszyfrowywane przy KAŻDYM żądaniu bieżącym kluczem — po blokadzie albo
     * zmianie klucza żądania są odrzucane. Łączność tylko z zapisanym adresem.
     */
    async openSyncRemote({ PouchDB } = {}) {
      const row = await readMeta(SYNC_KEY);
      if (!row) throw new TypeError('Synchronizacja nie jest skonfigurowana.');
      if (row.keyId !== encRow?.keyId) throw new WrongSecretError('Wpisz ponownie hasło konta na serwerze.');
      const ctx = writeContext();
      const base = row.url;
      const realFetch = PouchDB.fetch ?? globalThis.fetch;
      return new PouchDB(base, {
        skip_setup: true,
        fetch: async (u, opts = {}) => {
          if (stale) throw new StaleDatabaseError();
          if (!dek || screen || rowStamp(encRow) !== ctx.stamp) throw new LockedError();
          // Ustawienia zmienione albo synchronizacja wyłączona (także w innej karcie) — nic więcej do tego serwera.
          const cur = await readMeta(SYNC_KEY);
          if (!cur || cur.token !== row.token || cur.url !== row.url || cur.user !== row.user) throw new SyncSessionClosedError();
          const target = String(u);
          if (target !== base && !target.startsWith(`${base}/`)) throw new TypeError('Połączenie poza adresem synchronizacji.');
          const pass = await decryptBlob(ctx.key, SYNC_PASS_CONTEXT, row.pass);
          const headers = new Headers(opts.headers ?? {});
          headers.set('Authorization', `Basic ${toBase64(new TextEncoder().encode(`${row.user}:${pass}`))}`);
          return realFetch(u, { ...opts, headers, credentials: 'omit' });
        },
      });
    },

    async getLockSettings() {
      const row = await readLockRow();
      return {
        pinSet: row?.pin != null, autoLockMinutes: row?.autoLockMinutes ?? AUTO_LOCK_DEFAULT, lockOnHide: row?.lockOnHide ?? false,
      };
    },

    /** Zmiana ustawień blokady (bez PIN-u). */
    async setLockSettings({ autoLockMinutes, lockOnHide } = {}) {
      if (!encRow) throw new Error('Blokada działa tylko przy włączonym szyfrowaniu.');
      if (autoLockMinutes !== undefined && !AUTO_LOCK_CHOICES.includes(autoLockMinutes)) {
        throw new TypeError(`Czas blokady: ${AUTO_LOCK_CHOICES.join(', ')} min.`);
      }
      if (lockOnHide !== undefined && typeof lockOnHide !== 'boolean') throw new TypeError('lockOnHide: tak albo nie.');
      const changes = {};
      if (autoLockMinutes !== undefined) changes.autoLockMinutes = autoLockMinutes;
      if (lockOnHide !== undefined) changes.lockOnHide = lockOnHide;
      await saveLockRow(lockRowFor(encRow.keyId, changes, await readLockRow()));
    },

    /** Nowy PIN; wymaga hasła (PIN odsłania ekran, więc jego zmiana nie może wymagać tylko PIN-u). */
    async setPin(password, pin, { iterations } = {}) {
      if (!encRow) throw new Error('PIN działa tylko przy włączonym szyfrowaniu.');
      const problem = checkPin(pin);
      if (problem) throw new TypeError(problem);
      const row = await currentRow();
      await openKeyring(row.keyring, password); // tylko sprawdzenie hasła
      const hashed = await hashPin(pin, iterations ? { iterations } : {});
      await saveLockRow(lockRowFor(row.keyId, { pin: hashed }, await readLockRow()));
    },

    /** Blokada ekranu (przycisk „Zablokuj”, bezczynność, ukrycie karty). Bez klucza w pamięci — nic do zrobienia. */
    async lockScreen({ now = Date.now() } = {}) {
      if (!dek || screen) return;
      screen = { since: now };
      abortSyncSessions();
      pinFailures = 0;
    },

    /**
     * Odblokowanie ekranu PIN-em. Zwraca {ok: true} albo {ok: false, left} (ile prób zostało), albo
     * {ok: false, needPassword: true, reason: 'attempts' | 'time' | 'nopin' | 'key'} — wtedy klucz jest już usunięty
     * z pamięci i trzeba podać hasło (ADR 0004: 5 błędnych PIN-ów albo ponad 8 h blokady).
     */
    unlockScreen(pin, { now = Date.now() } = {}) {
      const attempt = pinQueue.then(async () => {
        if (!dek) return { ok: false, needPassword: true, reason: 'key' };
        if (!screen) return { ok: true };
        if (now - screen.since > PASSWORD_AFTER_MS) { dropKey(); return { ok: false, needPassword: true, reason: 'time' }; }
        const row = await readLockRow();
        if (!row?.pin) { dropKey(); return { ok: false, needPassword: true, reason: 'nopin' }; }
        if (await verifyPin(row.pin, pin)) { screen = null; pinFailures = 0; return { ok: true }; }
        pinFailures++;
        if (pinFailures >= PIN_ATTEMPTS) { dropKey(); return { ok: false, needPassword: true, reason: 'attempts' }; }
        return { ok: false, left: PIN_ATTEMPTS - pinFailures };
      });
      pinQueue = attempt.catch(() => {});
      return attempt;
    },

    /**
     * Włączanie, krok 1 z 2: nowy klucz i kod odzyskiwania — WYŁĄCZNIE w pamięci, baza bez zmian.
     * Interfejs pokazuje kod i czeka na potwierdzenie zapisania; dopiero potem confirmEncryption().
     * Kod nigdzie nie jest zapisywany (Codex, przegląd magazynu, uwaga 3: kod musi być znany przed zmianą bazy).
     */
    async prepareEncryption(password, { iterations, pin, pinIterations } = {}) {
      if (encRow) throw new Error('Szyfrowanie jest już włączone.');
      // PIN sprawdzany przed kosztownym tworzeniem klucza; zapisany razem z kluczem (jedna transakcja).
      if (pin !== undefined && checkPin(pin)) throw new TypeError(checkPin(pin));
      const { keyring, dek: key, recoveryCode } = await createKeyring(password, iterations ? { iterations } : {});
      const pinHash = pin === undefined ? null : await hashPin(pin, pinIterations ? { iterations: pinIterations } : {});
      prepared = { keyring, key, pinHash };
      return { recoveryCode };
    },

    /** Rezygnacja z przygotowanego włączenia (klucz znika z pamięci). */
    cancelEncryption() { prepared = null; },

    /** Włączanie, krok 2 z 2: zapis klucza i zaszyfrowanie całej treści (z weryfikacją odczytem). */
    async confirmEncryption({ batchSize, failAfterBatches, onProgress } = {}) {
      if (!prepared) throw new Error('Najpierw przygotuj szyfrowanie (hasło i kod odzyskiwania).');
      checkBatchSize(batchSize);
      if (encRow) throw new Error('Szyfrowanie jest już włączone.');
      const { keyring, key, pinHash } = prepared;
      const row = { key: ENCRYPTION_KEY, keyId: uuidv7(), token: uuidv7(), state: 'migrating', keyring };
      // runTx sprawdza, że w bazie nie ma żadnego wiersza szyfrowania (np. włączonego w innej karcie).
      await saveRow(null, row, [lockRowFor(row.keyId, { pin: pinHash })]);
      prepared = null;
      dek = key;
      await finishPending({ batchSize, failAfterBatches, onProgress });
      return { state: encRow?.state ?? 'off' };
    },

    /**
     * Dołączenie urządzenia do klucza innego urządzenia (etap 6B.1, projekt-synchronizacja.md, D1): import zaszyfrowanej
     * kopii z PRZEJĘCIEM jej pęku kluczy. Po operacji urządzenie ma ten sam klucz, keyId, hasło i kod odzyskiwania co
     * urządzenie, z którego pochodzi kopia; dotychczasowy klucz, hasło i kod tego urządzenia przestają działać.
     * PIN i ustawienia blokady są lokalne — zostają (albo nowy PIN, jeśli podany).
     *
     * Kolejność: sprawdzenia i całe szyfrowanie PRZED transakcją; potem JEDNA transakcja: dane, wiersz szyfrowania
     * (stan 'on', pęk z kopii) i wiersz blokady — wszystko albo nic. Zmiana szyfrowania w innej karcie od początku
     * operacji (znacznik) albo zapis po podglądzie (expectedRevision) = odrzucenie bez zmian.
     *
     * @param {object} envelope koperta z parseBackup(…).envelope (format 3)
     * @param {{password?: string, recoveryCode?: string}} secret hasło lub kod z chwili utworzenia kopii
     * @param {{currentPassword?: string, pin?: string, pinIterations?: number, expectedRevision?: number}} [opts]
     *   currentPassword — wymagane, gdy to urządzenie ma już szyfrowanie (wymiana klucza całego urządzenia)
     */
    async adoptBackup(envelope, secret, { currentPassword, pin, pinIterations, expectedRevision } = {}) {
      const ctx = writeContext();
      let expected = null;
      if (encRow) {
        if (encRow.state !== 'on') throw new EncryptionChangedError();
        if (typeof currentPassword !== 'string') throw new WrongSecretError('Podaj obecne hasło tego urządzenia.');
        expected = await currentRow();
        if (rowStamp(expected) !== ctx.stamp) throw new EncryptionChangedError();
        await openKeyring(expected.keyring, currentPassword); // WrongSecretError przy złym haśle
      }
      if (pin !== undefined && pin !== null && checkPin(pin)) throw new TypeError(checkPin(pin));
      if (!envelope || typeof envelope.keyId !== 'string' || validateKeyring(envelope.keyring).length) {
        throw new TypeError('To nie jest poprawna zaszyfrowana kopia.');
      }
      let fileKey;
      if (typeof secret?.password === 'string') fileKey = await openKeyring(envelope.keyring, secret.password);
      else if (typeof secret?.recoveryCode === 'string') fileKey = await openKeyringWithCode(envelope.keyring, secret.recoveryCode);
      else throw new WrongSecretError();
      const opened = await decryptEnvelope(envelope, fileKey);
      if (!opened.ok) throw new TypeError(opened.errors.join(' '));
      const { reminders, categories, series } = opened.backup;
      const problems = validateDataset({ reminders, categories, series });
      if (problems.length) throw new TypeError(`Dane z kopii są niepoprawne: ${problems.join(' ')}`);
      const sealedReminders = await Promise.all(reminders.map((r) => sealReminder(r, fileKey)));
      const sealedCategories = await Promise.all(categories.map((c) => sealCategory(c, fileKey)));
      const pinHash = pin === undefined || pin === null ? undefined
        : await hashPin(pin, pinIterations ? { iterations: pinIterations } : {});
      const row = { key: ENCRYPTION_KEY, keyId: envelope.keyId, token: uuidv7(), state: 'on', keyring: envelope.keyring };
      // Klucz urządzenia sprzed przyjęcia kopii — wycofany (6B.3c: serwer nie cofnie urządzenia do niego).
      if (expected) {
        const retired = [...new Set([...(expected.retired ?? []), expected.keyId])].filter((k) => k !== row.keyId);
        if (retired.length) row.retired = retired;
      }
      const syncNext = expected ? await resealSync(ctx.key, expected.keyId, fileKey, row.keyId) : null;
      await pause('adoptBeforeCommit');
      await runTx(['reminders', 'categories', 'series', 'meta'], 'readwrite', (tx) => {
        const rs = tx.objectStore('reminders');
        const cs = tx.objectStore('categories');
        const ss = tx.objectStore('series');
        const meta = tx.objectStore('meta');
        rs.clear();
        cs.clear();
        ss.clear();
        for (const r of sealedReminders) rs.add(r);
        for (const c of sealedCategories) cs.add(c);
        for (const s of series) ss.add(s);
        meta.put(row);
        if (syncNext) meta.put(syncNext);
        // Blokada: z wiersza odczytanego w TEJ transakcji (jak przy wymianie klucza), przeniesiona na nowy keyId.
        const q = meta.get(LOCK_KEY);
        q.onsuccess = () => {
          const old = q.result;
          const base = old && expected && old.keyId === expected.keyId && lockRowProblems(old).length === 0 ? old : null;
          meta.put(lockRowFor(row.keyId, pinHash === undefined ? {} : { pin: pinHash }, base));
        };
      }, { stamp: ctx.stamp, ...(expectedRevision === undefined ? {} : { expectedRevision }) });
      encRow = row;
      dek = fileKey;
      oldDek = null;
      screen = null;
      pinFailures = 0;
      return { reminders: reminders.length, categories: categories.length, series: series.length, keyId: row.keyId };
    },

    /**
     * Sesja synchronizacji (etap 6B.3b, projekt-synchronizacja.md). Klucz danych zostaje w magazynie — sesja dostaje
     * tylko operacje: `push` (zmienione rekordy do kopert), `pull` (zmiany z innych urządzeń do magazynu), `replicate`,
     * `cycle` (push → replicate → pull), konflikty. Sesja jest związana z kluczem i stanem szyfrowania z chwili
     * otwarcia i kończy się przy blokadzie (także ekranu), wymianie klucza, przyjęciu kopii i wyłączeniu szyfrowania
     * (SyncSessionClosedError — trzeba otworzyć nową). Operacje sesji idą po kolei, a wymiana klucza czeka na koniec
     * trwającej (Codex 6B, uwaga 2). Wymaga włączonego i odblokowanego szyfrowania (D3: tylko end-to-end).
     * Lokalna baza kopert ma w nazwie keyId (uwaga 5): po wymianie klucza albo przyjęciu kopii powstaje nowa, a stare
     * bazy tego magazynu są usuwane.
     * @param {{PouchDB: Function, name?: string}} opts
     */
    async openSync({ PouchDB, name: syncName } = {}) {
      if (!encRow || encRow.state !== 'on' || !dek) {
        throw new SyncRequiresEncryptionError();
      }
      const ctx = writeContext();
      const gen = syncGen;
      const row = await currentRow();
      // Sesja związana z ustawieniami synchronizacji z chwili otwarcia (uwaga 1): ich zmiana albo usunięcie ją kończy.
      // Wpis bez tokenu (zapisany przez starszą wersję) to co innego niż brak wpisu (Codex, przegląd b5e4a2a..e23a797,
      // uwaga 1): usunięcie go w innej karcie też kończy sesję.
      const syncMark = (r) => (r ? `wpis:${r.token ?? 'bez-tokenu'}` : 'brak');
      const syncToken = syncMark(await readMeta(SYNC_KEY));
      const prefix = `${name}-koperty`;
      const dbName = syncName ?? envelopeDbName(row.keyId);
      if (syncName === undefined) await dropOldEnvelopeDbs(PouchDB, prefix, dbName);
      const guard = () => {
        if (stale) throw new StaleDatabaseError();
        if (rowStamp(encRow) !== ctx.stamp) throw new EncryptionChangedError();
        if (!dek) throw new LockedError();
        if (screen) throw new ScreenLockedError();
        if (gen !== syncGen) throw new SyncSessionClosedError();
      };
      const engine = await createSyncEngine({
        PouchDB, name: dbName, dek: ctx.key, keyId: row.keyId, keyring: row.keyring,
        transition: row.transition ?? null, retired: row.retired ?? [], keyringRev: row.keyringRev ?? 0, check: guard, pause,
      });
      if (gen !== syncGen) { engine.dispose(); throw new SyncSessionClosedError(); }
      const handle = { abort: () => { engine.dispose(); ctx.key = null; } };
      syncSessions.add(handle);
      const TYPES = [['reminder', 'reminders'], ['category', 'categories'], ['series', 'series']];
      /** Jawny stan magazynu + licznik zmian z JEDNEJ transakcji (licznik chroni zapis zmian przed równoległą edycją). */
      const snapshot = async () => {
        const [reminders, categories, series, enc, rev] = await runTx(['reminders', 'categories', 'series', 'meta'], 'readonly',
          (tx) => Promise.all([
            promisify(tx.objectStore('reminders').getAll()),
            promisify(tx.objectStore('categories').getAll()),
            promisify(tx.objectStore('series').getAll()),
            promisify(tx.objectStore('meta').get(ENCRYPTION_KEY)),
            promisify(tx.objectStore('meta').get(REVISION_KEY)),
          ]));
        if (rowStamp(enc) !== ctx.stamp) throw new EncryptionChangedError();
        guard();
        return { plain: await openAllWith(ctx.key, { reminders, categories, series }), revision: rev?.value ?? 0 };
      };
      const newer = (a, b) => (String(b?.updatedAt ?? '') > String(a?.updatedAt ?? '') ? b : a);

      /**
       * Zmiany z innych urządzeń → magazyn: reguły jak przy imporcie, szyfrowanie kluczem sesji, jedna transakcja.
       * Rekord zmieniony lokalnie od ostatniej synchronizacji i jeszcze niewysłany NIE jest nadpisywany (uwaga 1):
       * wynik `{retry: true}`, nic nie zapisane ani nie oznaczone jako przyjęte; następne wysłanie zapisze lokalną
       * wersję jako konflikt kopert (sync.js: rodzeństwo ostatnio znanej wersji), więc obie zostaną zachowane.
       */
      const applyIncoming = async (items) => {
        const { plain, revision } = await snapshot();
        const maps = Object.fromEntries(TYPES.map(([t, k]) => [t, new Map(plain[k].map((x) => [x.id, x]))]));
        for (const it of items) {
          if (await engine.localChanged(it.type, it.id, maps[it.type].get(it.id) ?? null)) return { retry: true };
        }
        const put = [];
        const del = [];
        let conflicts = 0;
        for (const it of items) {
          let chosen = it.gone ? null : it.record;
          // Jeden konflikt na dokument — także wtedy, gdy jedyna druga wersja jest uszkodzona (potwierdzenie Codex 3, uwaga 2).
          if (it.conflicts.length || it.damaged?.length) conflicts++;
          if (it.conflicts.length) {
            // D2: pokazywana nowsza wersja (updatedAt); pozostałe zostają w kopercie do wyboru (6B.4).
            for (const other of it.conflicts) if (other) chosen = chosen ? newer(chosen, other) : other;
          }
          if (it.conflicts.length) it.shown = chosen; // silnik zapamięta skrót pokazanej wersji (nie odeśle jej)
          const map = maps[it.type];
          const cur = map.get(it.id);
          if (chosen === null) {
            if (cur) { map.delete(it.id); del.push(it); }
          } else if (!cur || canonical(cur) !== canonical(chosen)) {
            map.set(it.id, chosen);
            put.push({ type: it.type, record: chosen });
          }
        }
        const merged = Object.fromEntries(TYPES.map(([t, k]) => [k, [...maps[t].values()]]));
        const problems = validateDataset(merged);
        if (problems.length) throw new SyncDataError(problems);
        if (!put.length && !del.length) return { applied: 0, removed: 0, conflicts };
        const sealed = await Promise.all(put.map(async ({ type, record }) => ({
          type,
          record: type === 'reminder' ? await sealReminder(record, ctx.key)
            : type === 'category' ? await sealCategory(record, ctx.key) : record,
        })));
        const storeOf = Object.fromEntries(TYPES);
        await pause('syncBeforeApply');
        guard();
        await runTx(['reminders', 'categories', 'series'], 'readwrite', (tx) => {
          for (const { type, record } of sealed) tx.objectStore(storeOf[type]).put(record);
          for (const it of del) tx.objectStore(storeOf[it.type]).delete(it.id);
        }, { stamp: ctx.stamp, expectedRevision: revision });
        return { applied: put.length, removed: del.length, conflicts };
      };

      const push = async () => {
        guard();
        const { plain } = await snapshot();
        return engine.push(TYPES.flatMap(([t, k]) => plain[k].map((record) => ({ type: t, record }))));
      };
      /** Paczki zmian aż do końca; ostrzeżenia (pominięte koperty, jawne usunięcia na serwerze) sumowane. */
      const pull = async () => {
        const total = { applied: 0, removed: 0, conflicts: 0, warnings: 0, warningDetails: [], retry: false };
        for (;;) {
          guard();
          const { items, seq, warningDetails, more } = await engine.pull();
          // Ostrzeżenia zbierane ZAWSZE, także z paczki kończącej się `retry` (potwierdzenie Codex 4, uwaga 1): po
          // powtórce zepsuta koperta może być już naprawiona i drugi odbiór by jej nie zgłosił. Powtórki usuwa cycle().
          total.warningDetails.push(...warningDetails);
          total.warnings = total.warningDetails.length;
          const res = items.length ? await applyIncoming(items) : { applied: 0, removed: 0, conflicts: 0 };
          if (res.retry) { total.retry = true; return total; }
          await engine.markApplied(items, seq);
          await pause('syncAfterBatch');
          total.applied += res.applied;
          total.removed += res.removed;
          total.conflicts += res.conflicts;
          if (!more) return total;
        }
      };
      const replicate = (remote) => { guard(); return engine.replicate(remote); };
      /**
       * Operacje sesji po kolei (w tej karcie) i pod blokadą wszystkich kart. Pod blokadą najpierw wiersz szyfrowania
       * Z BAZY — zmiana klucza w innej karcie (zrobiona przed wejściem) daje EncryptionChangedError, zanim cokolwiek
       * zostanie wysłane; w trakcie operacji żadna karta klucza nie zmieni.
       */
      const exclusive = (fn) => (...args) => {
        const run = syncBusy.then(() => underSyncLock(async () => {
          guard();
          if (rowStamp(await readMeta(ENCRYPTION_KEY)) !== ctx.stamp) throw new EncryptionChangedError();
          if (syncMark(await readMeta(SYNC_KEY)) !== syncToken) throw new SyncSessionClosedError();
          guard();
          return fn(...args);
        }));
        syncBusy = run.catch(() => {});
        return run;
      };

      return {
        /** Zmienione rekordy magazynu → koperty w lokalnej bazie kopert. */
        push: exclusive(push),
        /** Zmiany z innych urządzeń → magazyn. `retry` = lokalna zmiana czeka na wysłanie, nic nie przyjęte. */
        pull: exclusive(pull),
        replicate: exclusive(replicate),
        /**
         * Pełny cykl: najpierw własne zmiany (konflikt widać wtedy jako konflikt kopert), wymiana, potem cudze.
         * Gdy w trakcie przybyła lokalna zmiana (retry) — jeszcze jedno okrążenie, żeby trafiła na serwer jako konflikt.
         */
        cycle: exclusive(async (remote) => {
          // Wynik: odbiór (applied, removed, conflicts, warnings, retry) + wysłanie (sent, gone, held). `held` z ostatniego
          // wysłania — rekordy, których nie dało się wysłać (listHeld); trwałe ostrzeżenie, nie zwykłe „spróbuj ponownie”.
          // Odbiór i wysłanie SUMOWANE ze wszystkich okrążeń (potwierdzenie Codex 3, uwaga 1) — paczki przyjęte
          // w pierwszym okrążeniu i ich ostrzeżenia nie giną; `retry` i `held` opisują stan końcowy.
          const total = { applied: 0, removed: 0, conflicts: 0, warnings: 0, retry: false, sent: 0, gone: 0, held: 0 };
          const seen = new Map(); // ostrzeżenia bez powtórek: docId|rev|powód
          let pushFailures = 0; // serwer odmówił dokumentów (replikacja i tak kończy się `ok`)
          for (let round = 0; round < 2; round++) {
            const pushed = await push();
            total.sent += pushed.sent;
            total.gone += pushed.gone;
            total.held = pushed.held;
            const rep = await replicate(remote);
            pushFailures += rep.push?.doc_write_failures ?? 0;
            await pause('syncBeforePull');
            const got = await pull();
            for (const k of ['applied', 'removed', 'conflicts']) total[k] += got[k];
            for (const w of got.warningDetails) seen.set(`${w.docId}|${w.rev}|${w.reason}`, w);
            total.retry = got.retry;
            if (!got.retry) break;
          }
          total.warningDetails = [...seen.values()];
          total.warnings = total.warningDetails.length;
          // Nieaktualne koperty wycofanych kluczy (6B.3c) usuwane dopiero, gdy serwer potwierdzi, że ma wszystko nowym
          // kluczem (sprawdzenie wprost na serwerze — wynik replikacji nie wystarcza, potwierdzenie Codex, uwaga 4).
          total.cleaned = 0;
          total.cleanupFailed = 0;
          total.notOnServer = 0;
          if (!total.retry) {
            total.notOnServer = await engine.verifyRemote(remote, { force: pushFailures > 0 });
          }
          if (!total.retry && total.held === 0) {
            if (total.notOnServer === 0) {
              const c = await engine.cleanupStale();
              total.cleaned = c.deleted;
              total.cleanupFailed = c.failed;
              if (c.deleted) await replicate(remote);
            }
          }
          return total;
        }),
        /** Rekordy wstrzymane przy ostatnim wysłaniu: [{type, id}]. */
        listHeld: exclusive(() => { guard(); return engine.listHeld(); }),
        listConflicts: exclusive(() => { guard(); return engine.listConflicts(); }),
        conflictVersions: exclusive((type, id) => { guard(); return engine.conflictVersions(type, id); }),
        /**
         * Rozstrzygnięcie konfliktu (6B.4a): zostaje wersja `keepRev` (z conflictVersions), pozostałe — także
         * uszkodzone — są usuwane; następne cykle rozniosą to na inne urządzenia. Wybrana wersja przechodzi te same
         * reguły co import (SyncDataError). Gdy sprawa zmieniła się lokalnie od ostatniej synchronizacji i nie jest
         * wybraną wersją — ConflictChangedError (świeża edycja nie ginie; trzeba odświeżyć porównanie).
         */
        resolveConflict: exclusive(async (type, id, keepRev) => {
          guard();
          const plan = await engine.planResolve(type, id, keepRev);
          const { plain, revision } = await snapshot();
          const maps = Object.fromEntries(TYPES.map(([t, k]) => [t, new Map(plain[k].map((x) => [x.id, x]))]));
          const map = maps[type];
          const cur = map.get(id) ?? null;
          const same = canonical(cur) === canonical(plan.record);
          if (!same && await engine.localChanged(type, id, cur)) throw new ConflictChangedError();
          if (!same) {
            if (plan.record === null) map.delete(id);
            else map.set(id, plan.record);
            const merged = Object.fromEntries(TYPES.map(([t, k]) => [k, [...maps[t].values()]]));
            const problems = validateDataset(merged);
            if (problems.length) throw new SyncDataError(problems);
            const storeOf = Object.fromEntries(TYPES);
            const sealed = plan.record === null ? null
              : type === 'reminder' ? await sealReminder(plan.record, ctx.key)
                : type === 'category' ? await sealCategory(plan.record, ctx.key) : plan.record;
            guard();
            await runTx([storeOf[type]], 'readwrite', (tx) => {
              if (sealed === null) tx.objectStore(storeOf[type]).delete(id);
              else tx.objectStore(storeOf[type]).put(sealed);
            }, { stamp: ctx.stamp, expectedRevision: revision });
          }
          // Przerwanie tutaj (zamknięcie aplikacji, błąd): wybrana wersja jest już w magazynie, gałęzie jeszcze są —
          // ponowne rozstrzygnięcie tą samą wersją dokończy sprawę (zapis magazynu pominięty, bo bez zmian).
          await pause('resolveBeforeFinish');
          return engine.finishResolve(plan);
        }),
        close: () => { syncSessions.delete(handle); handle.abort(); return engine.close(); },
        destroy: () => { syncSessions.delete(handle); handle.abort(); return engine.destroy(); },
      };
    },

    /** Wyłączenie szyfrowania (wymaga hasła także w odblokowanej karcie). */
    async disableEncryption(password, { batchSize, failAfterBatches, onProgress } = {}) {
      checkBatchSize(batchSize);
      const row = await currentRow();
      const key = await openKeyring(row.keyring, password);
      if (row.state === 'migrating') throw new Error('Najpierw musi się zakończyć włączanie szyfrowania — odblokuj Teraz hasłem.');
      if (row.state === 'rekeying') throw new RekeyPendingError();
      // Synchronizacja tylko end-to-end (D3): bez szyfrowania jej ustawienia znikają.
      await runTx(['meta'], 'readwrite', (tx) => { tx.objectStore('meta').delete(SYNC_KEY); });
      await saveRow(row, nextRow(row, { state: 'disabling' }));
      dek = key;
      await finishPending({ batchSize, failAfterBatches, onProgress });
    },

    // Zmiana hasła i nowy kod odzyskiwania istnieją WYŁĄCZNIE jako wymiana klucza (prepareRekey/confirmRekey).
    // Dawne changePassword / prepareRecoveryCode / confirmRecoveryCode / renewRecoveryCode (samo ponowne
    // opakowanie klucza) usunięte z API — omijały gwarancję z kroku 4e (Codex, przegląd 3a–4e, uwaga 6).
    // Ponowne opakowanie zostaje tylko w recoverWithCode („Nie pamiętam hasła” — zapomnienie to nie wyciek).

    /**
     * Wymiana klucza, krok 1 z 2 (krok 4e): nowy klucz, nowy kod i — jeśli podane — nowe hasło, TYLKO w pamięci;
     * baza bez zmian. Interfejs pokazuje kod i czeka na potwierdzenie; zapis i szyfrowanie na nowo robi dopiero
     * confirmRekey().
     * @param {string} password obecne hasło
     * @param {string} [newPassword] nowe hasło (inne niż obecne); pominięte = hasło bez zmian, sam nowy kod
     */
    async prepareRekey(password, newPassword, { iterations } = {}) {
      if (typeof password !== 'string') throw new WrongSecretError();
      if (newPassword !== undefined && newPassword !== null
        && String(newPassword).normalize('NFC') === password.normalize('NFC')) {
        throw new TypeError('To hasło jest już ustawione na tym urządzeniu — nie trzeba go zmieniać.');
      }
      const row = await currentRow();
      if (row.state === 'rekeying') throw new RekeyPendingError();
      if (row.state !== 'on') throw new EncryptionChangedError();
      const target = newPassword ?? password;
      // Identyfikator nowego klucza znany już tutaj: dowód przejścia podpisuje oba identyfikatory (6B.3c).
      const keyId = uuidv7();
      const r = await rotateKeyring(row.keyring, { password }, target,
        { ...(iterations ? { iterations } : {}), fromKeyId: row.keyId, toKeyId: keyId });
      pendingRekey = { expected: row, keyId, ...r };
      return { recoveryCode: r.recoveryCode };
    },

    /**
     * Wymiana klucza, krok 2 z 2: zapis nowego pęku (stan 'rekeying', stary klucz w `previous`) razem z PIN-em
     * i ustawieniami blokady przeniesionymi na nowy klucz — w JEDNEJ transakcji; potem szyfrowanie na nowo paczkami.
     * Od zapisu działa tylko nowe hasło i nowy kod. Przerwanie = dokończenie przy następnym odblokowaniu.
     * Zmiana w innej karcie od przygotowania = EncryptionChangedError, nic nie zapisane.
     */
    async confirmRekey({ batchSize, failAfterBatches, onProgress, onCommitted } = {}) {
      if (!pendingRekey) throw new Error('Najpierw przygotuj wymianę klucza.');
      checkBatchSize(batchSize);
      const { expected, keyId, keyring, previous, dek: newKey, oldDek: oldKey, transition } = pendingRekey;
      pendingRekey = null;
      // 6B.3c: podpisany dowód przejścia dla pozostałych urządzeń i lista wycofanych kluczy.
      const next = {
        key: ENCRYPTION_KEY, keyId, token: uuidv7(), state: 'rekeying', keyring,
        previous: { keyId: expected.keyId, ...previous },
        retired: [...(expected.retired ?? []), expected.keyId],
        transition,
      };
      const syncNext = await resealSync(oldKey, expected.keyId, newKey, keyId);
      await pause('rekeyBeforeCommit');
      // PIN i ustawienia blokady przenoszone na nowy klucz z wiersza odczytanego W TEJ SAMEJ transakcji co zapis
      // nowego pęku — zmiana PIN-u w innej karcie tuż przed nie zostanie nadpisana starszą kopią (Codex, uwaga 4).
      await runTx(['meta'], 'readwrite', (tx) => {
        const meta = tx.objectStore('meta');
        if (syncNext) meta.put(syncNext);
        const q = meta.get(LOCK_KEY);
        q.onsuccess = () => {
          const old = q.result;
          const base = old && old.keyId === expected.keyId && lockRowProblems(old).length === 0 ? old : null;
          meta.put(next);
          meta.put(lockRowFor(keyId, {}, base));
        };
      }, { stamp: rowStamp(expected) });
      encRow = next;
      dek = newKey;
      oldDek = oldKey;
      // Od tej chwili działa tylko nowe hasło i nowy kod — interfejs musi to wiedzieć, nawet jeśli dalsza praca
      // się nie uda (Codex, uwaga 5). Błąd w wywołaniu zwrotnym nie przerywa wymiany.
      try { onCommitted?.(); } catch { /* tylko informacja dla interfejsu */ }
      try {
        await pause('rekeyCommitted');
        await finishPending({ batchSize, failAfterBatches, onProgress });
      } catch (err) {
        err.committed = true;
        throw err;
      }
      return { state: encRow?.state ?? 'off' };
    },

    /**
     * Przyjęcie zmiany klucza z innego urządzenia (6B.3c, projekt-synchronizacja.md). `rotation` z KeyRotatedError,
     * `secret` = {password} albo {recoveryCode} — NOWE, ustawione na tamtym urządzeniu. Warunki: dowód przejścia od
     * klucza tego urządzenia, nowy klucz nie jest wycofany, sekret otwiera nowy pęk, a stary klucz z dowodu to dokładnie
     * obecny klucz tego urządzenia. Potem lokalne przeszyfrowanie (stan 'rekeying' — przerwanie dokańcza odblokowanie
     * nowym hasłem), PIN i ustawienia blokady przeniesione, obecny klucz wycofany. Stare hasło przestaje działać.
     */
    async acceptRotation(rotation, secret, { batchSize, failAfterBatches, onProgress } = {}) {
      checkBatchSize(batchSize);
      const row = await currentRow();
      if (row.state === 'rekeying') throw new RekeyPendingError();
      if (row.state !== 'on' || !dek || rowStamp(row) !== rowStamp(encRow)) throw new EncryptionChangedError();
      const { keyId: newId, keyring, transition } = rotation ?? {};
      if (typeof newId !== 'string' || !newId || newId === row.keyId || (row.retired ?? []).includes(newId)
        || !validateTransition(transition) || transition.from !== row.keyId || transition.to !== newId
        || validateKeyring(keyring).length) {
        throw new RotationRejectedError();
      }
      let opened;
      try {
        // Podpis (identyfikatory + pęk + opakowany stary klucz) sprawdzany kluczem z NOWEGO pęku; WrongSecretError przy złym sekrecie.
        opened = await unlockTransition(keyring, transition, secret);
      } catch (err) {
        if (err instanceof DecryptError) throw new RotationRejectedError();
        throw err;
      }
      if (!(await sameKey(opened.oldDek, dek))) throw new RotationRejectedError();
      const next = {
        key: ENCRYPTION_KEY, keyId: newId, token: uuidv7(), state: 'rekeying', keyring,
        previous: { keyId: row.keyId, viaNew: transition.prev },
        retired: [...new Set([...(row.retired ?? []), row.keyId])],
        transition,
      };
      const syncNext = await resealSync(dek, row.keyId, opened.dek, newId);
      await pause('acceptBeforeCommit');
      await runTx(['meta'], 'readwrite', (tx) => {
        const meta = tx.objectStore('meta');
        if (syncNext) meta.put(syncNext);
        const q = meta.get(LOCK_KEY);
        q.onsuccess = () => {
          const old = q.result;
          const base = old && old.keyId === row.keyId && lockRowProblems(old).length === 0 ? old : null;
          meta.put(next);
          meta.put(lockRowFor(newId, {}, base));
        };
      }, { stamp: rowStamp(row) });
      encRow = next;
      oldDek = dek;
      dek = opened.dek;
      await finishPending({ batchSize, failAfterBatches, onProgress });
      return { state: encRow?.state ?? 'off', keyId: newId };
    },

    /**
     * Przyjęcie nowszej wersji pęku TEGO SAMEGO klucza z innego urządzenia (odzyskanie kodem tam; odbiór 6B.5).
     * `update` z KeyringUpdatedError, `secret` = NOWE hasło albo kod. Warunki: ten sam keyId, wyższy numer wersji,
     * podpis kluczem danych, a sekret otwiera pęk do DOKŁADNIE obecnego klucza danych (sameKey). Bez przeszyfrowania —
     * zmienia się tylko pęk (od teraz hasło z tamtego urządzenia). PIN i ustawienia blokady bez zmian.
     */
    async acceptKeyringUpdate(update, secret) {
      const row = await currentRow();
      if (row.state === 'rekeying') throw new RekeyPendingError();
      if (row.state !== 'on' || !dek || rowStamp(row) !== rowStamp(encRow)) throw new EncryptionChangedError();
      const { keyId, keyring, keyringRev, keyringMac } = update ?? {};
      const idKey = await deriveIdKey(dek);
      const own = { keyringRev: row.keyringRev ?? 0 };
      own.keyringMac = await keyringMacOf(idKey, { keyId: row.keyId, keyring: row.keyring, keyringRev: own.keyringRev });
      if (keyId !== row.keyId || !Number.isInteger(keyringRev) || keyringRev < 0
        || validateKeyring(keyring).length || typeof keyringMac !== 'string'
        || !beatsKeyring({ keyringRev, keyringMac }, own)
        || keyringMac !== await keyringMacOf(idKey, { keyId, keyring, keyringRev })) {
        throw new RotationRejectedError();
      }
      let key;
      if (typeof secret?.password === 'string') key = await openKeyring(keyring, secret.password);
      else if (typeof secret?.recoveryCode === 'string') key = await openKeyringWithCode(keyring, secret.recoveryCode);
      else throw new WrongSecretError();
      if (!(await sameKey(key, dek))) throw new RotationRejectedError();
      const { transition: _dropped, ...rest } = row;
      await saveRow(row, nextRow(rest, { keyring, keyringRev }));
      return { state: encRow?.state ?? 'off', keyringRev };
    },

    /** Rezygnacja z wymiany klucza — hasło i kod bez zmian. */
    cancelRekey() { pendingRekey = null; },

    close() { db.close(); },
  };
  /** Otwarte, nieusunięte wystąpienia serii (poza rekordem `exceptId`). */
  const openOccurrences = (all, seriesId, exceptId = null) => all.filter((r) => r.id !== exceptId
    && r.seriesId === seriesId && r.status === 'open' && r.deletedAt === null);

  // Przy zablokowanej bazie działa tylko to, co potrzebne do odblokowania. Wyniki są zawsze odszyfrowane.
  const WHEN_LOCKED = new Set(['getEncryption', 'unlock', 'recoverWithCode', 'unlockScreen', 'lockScreen']);
  // Przy zablokowanym ekranie (klucz w pamięci): tylko odblokowanie, nic z treści.
  const WHEN_SCREEN_LOCKED = new Set([...WHEN_LOCKED, 'getLockSettings']);
  for (const [key, fn] of Object.entries(api)) {
    if (key === 'close' || key === 'lock' || key === 'cancelEncryption'
      || key === 'cancelRekey') continue;
    const run = KEY_CHANGES.has(key) ? (args) => withSyncSessionsEnded(() => fn.apply(api, args)) : (args) => fn.apply(api, args);
    api[key] = async (...args) => {
      if (stale) throw new StaleDatabaseError();
      if (corrupt && key !== 'getEncryption') throw new EncryptionCorruptError();
      if (encRow && !dek && !WHEN_LOCKED.has(key)) throw new LockedError();
      if (screen && dek && !WHEN_SCREEN_LOCKED.has(key)) throw new ScreenLockedError();
      return openDeep(await run(args));
    };
  }
  return api;
}

/** Usuwa całą bazę — wyłącznie dla testów. */
export function deleteDatabase(name) {
  return promisify(indexedDB.deleteDatabase(name));
}

/**
 * Prosi przeglądarkę, by nie usuwała danych przy braku miejsca.
 * Zainstalowana PWA zwykle dostaje zgodę automatycznie. Zwraca true/false,
 * a null, gdy przeglądarka nie obsługuje tego API.
 */
export async function requestPersistentStorage() {
  if (!navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
