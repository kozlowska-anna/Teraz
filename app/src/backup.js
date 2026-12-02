// Kopie zapasowe Teraz: budowanie pliku i walidacja importu.
// Czyste funkcje — bez DOM i bez bazy. Format opisuje docs/format-kopii.md.
//
// Bezpieczeństwo importu:
// - plik jest wyłącznie PARSOWANY (JSON.parse), nigdy wykonywany;
// - każdy rekord jest budowany od nowa wyłącznie z udokumentowanych pól
//   (nieznane pola = błąd), więc do bazy nie trafi nic poza modelem danych;
// - limity rozmiaru chronią przed zawieszeniem strony przez ogromny plik.

import {
  validateReminder, todayLocal, SCHEMA_VERSION, CATEGORY_COLORS, TIME_RE, upgradeReminderV1ToV2, MAX_OCCURRENCE,
} from './model.js';
import { UUID_RE } from './ids.js';
import { validateRule, REPEAT_MODES } from './recurrence.js';
import {
  encryptBlob, decryptBlob, unlockWithPassword, unlockWithRecoveryCode, validateKeyring, WrongSecretError,
} from './crypto.js';

export const BACKUP_FORMAT = 'teraz-backup';
/** Wersja formatu, w której aplikacja ZAPISUJE kopie JAWNE (i najwyższa jawna, którą przyjmuje). */
export const BACKUP_FORMAT_VERSION = 2;
/** Zaszyfrowana kopia (docs/projekt-zaszyfrowane-kopie.md): koperta z dokumentem formatu 2 w środku. */
export const ENCRYPTED_FORMAT_VERSION = 3;
/** Najwyższa wersja formatu, jaką ta aplikacja w ogóle rozumie. */
export const MAX_FORMAT_VERSION = ENCRYPTED_FORMAT_VERSION;
export const BACKUP_NOTE = 'Nieszyfrowana kopia zapasowa Teraz. Każdy, kto ma ten plik, może go przeczytać. '
  + 'Nie przechowuj w niej informacji poufnych.';
export const ENCRYPTED_NOTE = 'Zaszyfrowana kopia zapasowa Teraz. Otworzy ją hasło z chwili eksportu '
  + 'albo kod odzyskiwania z tamtej chwili.';

/** Limity importu (uzasadnienie: docs/format-kopii.md, sekcja „Limity”). */
export const LIMITS = Object.freeze({
  maxFileBytes: 10 * 1024 * 1024,
  // 10 MB danych po zaszyfrowaniu i zapisie base64 (×4/3) plus nagłówek.
  maxEncryptedFileBytes: 14 * 1024 * 1024,
  maxReminders: 50_000,
  maxCategories: 1_000,
  maxCategoryName: 100,
  maxSeries: 10_000,
  maxOccurrence: MAX_OCCURRENCE, // ta sama granica co w modelu
  maxErrorsShown: 20,
});

const TOP_REQUIRED = ['format', 'formatVersion', 'exportedAt', 'schemaVersion', 'reminders', 'categories'];
const TOP_REQUIRED_V2 = [...TOP_REQUIRED, 'series'];
const TOP_OPTIONAL = ['note'];
/** Pola przypomnienia w formacie 1 (model danych w wersji 1). */
export const REMINDER_KEYS = ['id', 'schemaVersion', 'title', 'notes', 'due', 'categoryId', 'status',
  'doneAt', 'focusRank', 'createdAt', 'updatedAt', 'deletedAt'];
/** Format 2 (model w wersji 2): przypomnienie może być wystąpieniem serii. */
export const REMINDER_KEYS_V2 = [...REMINDER_KEYS, 'seriesId', 'occurrence'];
export const CATEGORY_KEYS = ['id', 'name', 'color', 'createdAt', 'updatedAt', 'deletedAt'];
export const SERIES_KEYS = ['id', 'schemaVersion', 'rule', 'time', 'status', 'createdAt', 'updatedAt', 'deletedAt'];
/** Wszystkie pola reguły są obowiązkowe — bez cichych wartości domyślnych (przegląd Codex, uwaga 3). */
export const RULE_KEYS = ['mode', 'unit', 'interval', 'anchorDate', 'weekdays'];
export const SERIES_STATUSES = ['active', 'ended'];
const DUE_KEYS = ['date', 'time'];

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// ---------------------------------------------------------------------------
// Eksport
// ---------------------------------------------------------------------------

/**
 * Obiekt kopii z danych odczytanych z bazy (store.exportAll()).
 * `formatVersion` i `schemaVersion` podaje się tylko przy kopii danych w STARSZEJ wersji,
 * np. przed migracją (store.readCurrentData): baza v1 = model 1 = format 1.
 */
export function buildBackup({ reminders = [], categories = [], series = [] } = {}, {
  now = new Date(), formatVersion = BACKUP_FORMAT_VERSION, schemaVersion = SCHEMA_VERSION,
} = {}) {
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    format: BACKUP_FORMAT,
    formatVersion,
    note: BACKUP_NOTE,
    exportedAt: now.toISOString(),
    schemaVersion,
    reminders: [...reminders].sort(byId),
    categories: [...categories].sort(byId),
    // Format 1 nie ma listy serii (dokładny zestaw pól), od formatu 2 jest obowiązkowa.
    ...(formatVersion >= 2 ? { series: [...series].sort(byId) } : {}),
  };
}

/** Tekst pliku: czytelny JSON (wcięcia 2 spacje), zakończony nową linią. */
export function serializeBackup(backup) {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** „teraz-backup-2026-11-17.json” (albo „…-zaszyfrowana.json”) — data lokalna użytkowniczki. */
export function backupFileName(now = new Date(), { encrypted = false } = {}) {
  return `teraz-backup-${todayLocal(now)}${encrypted ? '-zaszyfrowana' : ''}.json`;
}

// ---------------------------------------------------------------------------
// Import: walidacja
// ---------------------------------------------------------------------------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIso = (v) => {
  if (typeof v !== 'string' || !ISO_RE.test(v)) return false;
  const d = new Date(v);
  return !Number.isNaN(d.getTime()) && d.toISOString() === v; // odrzuca np. 2026-13-45T…
};
const isIsoOrNull = (v) => v === null || isIso(v);

/** Sprawdza, czy obiekt ma DOKŁADNIE podane klucze (wymagane + opcjonalne). */
function keyProblems(obj, required, optional = []) {
  const keys = Object.keys(obj);
  const allowed = new Set([...required, ...optional]);
  const missing = required.filter((k) => !Object.prototype.hasOwnProperty.call(obj, k));
  const unknown = keys.filter((k) => !allowed.has(k));
  const problems = [];
  if (missing.length) problems.push(`brakuje pól: ${missing.join(', ')}`);
  if (unknown.length) problems.push(`nieznane pola: ${unknown.slice(0, 5).join(', ')}`);
  return problems;
}

/** Nowy obiekt wyłącznie z podanych pól — nic spoza modelu nie trafi do bazy. */
function pick(obj, keys) {
  const out = {};
  for (const k of keys) out[k] = obj[k];
  return out;
}

/** Przypomnienie w formacie 1 (`schemaVersion` 1) albo 2 (`schemaVersion` 2, z polami serii). */
function checkReminderFor(version) {
  const keys = version === 1 ? REMINDER_KEYS : REMINDER_KEYS_V2;
  return (raw) => {
    if (!isPlainObject(raw)) return { errors: ['to nie jest obiekt'] };
    const errors = keyProblems(raw, keys);
    if (errors.length) return { errors };

    let due = raw.due;
    if (due !== null) {
      if (!isPlainObject(due)) return { errors: ['pole „due” musi być obiektem albo null'] };
      const dueProblems = keyProblems(due, DUE_KEYS);
      if (dueProblems.length) return { errors: dueProblems.map((p) => `termin: ${p}`) };
      due = pick(due, DUE_KEYS);
    }
    const r = { ...pick(raw, keys), due };

    if (r.schemaVersion !== version) errors.push(`nieobsługiwana wersja rekordu (${JSON.stringify(r.schemaVersion)})`);
    errors.push(...validateReminder(r));
    if (!isIso(r.createdAt)) errors.push('niepoprawna data utworzenia');
    if (!isIso(r.updatedAt)) errors.push('niepoprawna data modyfikacji');
    if (!isIsoOrNull(r.doneAt)) errors.push('niepoprawna data wykonania');
    if (!isIsoOrNull(r.deletedAt)) errors.push('niepoprawna data usunięcia');
    if (version >= 2) {
      if (r.seriesId === null) {
        if (r.occurrence !== null) errors.push('numer wystąpienia bez serii');
      } else {
        if (typeof r.seriesId !== 'string' || !UUID_RE.test(r.seriesId)) errors.push('niepoprawny identyfikator serii');
        if (!Number.isSafeInteger(r.occurrence) || r.occurrence < 0 || r.occurrence > LIMITS.maxOccurrence) {
          errors.push('niepoprawny numer wystąpienia');
        }
      }
    }
    return { errors, value: r };
  };
}

function checkCategory(raw) {
  if (!isPlainObject(raw)) return { errors: ['to nie jest obiekt'] };
  const errors = keyProblems(raw, CATEGORY_KEYS);
  if (errors.length) return { errors };
  const c = pick(raw, CATEGORY_KEYS);
  if (typeof c.id !== 'string' || !UUID_RE.test(c.id)) errors.push('niepoprawny identyfikator');
  if (typeof c.name !== 'string' || c.name.trim() === '' || c.name.length > LIMITS.maxCategoryName) {
    errors.push(`nazwa musi mieć 1–${LIMITS.maxCategoryName} znaków`);
  }
  if (!CATEGORY_COLORS.includes(c.color)) errors.push('nieznany kolor');
  if (!isIso(c.createdAt) || !isIso(c.updatedAt) || !isIsoOrNull(c.deletedAt)) errors.push('niepoprawne daty');
  return { errors, value: c };
}

/** Seria zadań cyklicznych (format 2). Reguła ma wszystkie pola, bez wartości domyślnych. */
function checkSeries(raw) {
  if (!isPlainObject(raw)) return { errors: ['to nie jest obiekt'] };
  const errors = keyProblems(raw, SERIES_KEYS);
  if (errors.length) return { errors };
  if (!isPlainObject(raw.rule)) return { errors: ['pole „rule” musi być obiektem'] };
  const ruleProblems = keyProblems(raw.rule, RULE_KEYS);
  if (ruleProblems.length) return { errors: ruleProblems.map((p) => `reguła: ${p}`) };
  const rule = pick(raw.rule, RULE_KEYS);
  if (Array.isArray(rule.weekdays)) rule.weekdays = [...rule.weekdays];
  const s = { ...pick(raw, SERIES_KEYS), rule };

  if (typeof s.id !== 'string' || !UUID_RE.test(s.id)) errors.push('niepoprawny identyfikator');
  if (s.schemaVersion !== 1) errors.push(`nieobsługiwana wersja rekordu (${JSON.stringify(s.schemaVersion)})`);
  if (!REPEAT_MODES.includes(rule.mode)) errors.push('reguła: nieznany tryb powtarzania');
  if (rule.weekdays !== null && !Array.isArray(rule.weekdays)) errors.push('reguła: dni tygodnia muszą być listą albo null');
  errors.push(...validateRule(rule).map((p) => `reguła: ${p}`));
  if (s.time !== null && !(typeof s.time === 'string' && TIME_RE.test(s.time))) errors.push('niepoprawna godzina');
  if (!SERIES_STATUSES.includes(s.status)) errors.push('niepoprawny status serii');
  if (!isIso(s.createdAt) || !isIso(s.updatedAt) || !isIsoOrNull(s.deletedAt)) errors.push('niepoprawne daty');
  return { errors, value: s };
}

function checkList(list, checkOne, label) {
  const values = [];
  const errors = [];
  const seen = new Set();
  list.forEach((raw, i) => {
    const where = `${label} nr ${i + 1}${typeof raw?.id === 'string' ? ` (${raw.id})` : ''}`;
    const { errors: e, value } = checkOne(raw);
    if (e.length) { errors.push(`${where}: ${e.join('; ')}.`); return; }
    if (seen.has(value.id)) { errors.push(`${where}: powtórzony identyfikator.`); return; }
    seen.add(value.id);
    values.push(value);
  });
  return { values, errors };
}

/**
 * Zależności między rekordami formatu 2: każde wystąpienie wskazuje istniejącą serię,
 * para [seria, numer wystąpienia] jest unikalna, a seria ma najwyżej jedno otwarte wystąpienie.
 */
function crossCheckV2(reminders, series) {
  const errors = [];
  const seriesIds = new Set(series.map((s) => s.id));
  const pairs = new Set();
  const openPerSeries = new Map();
  for (const r of reminders) {
    if (r.seriesId === null) continue;
    if (!seriesIds.has(r.seriesId)) {
      errors.push(`Przypomnienie ${r.id}: wskazuje nieistniejącą serię ${r.seriesId}.`);
      continue;
    }
    const pair = `${r.seriesId}#${r.occurrence}`;
    if (pairs.has(pair)) errors.push(`Przypomnienie ${r.id}: powtórzony numer wystąpienia ${r.occurrence} w serii ${r.seriesId}.`);
    pairs.add(pair);
    if (r.status === 'open' && r.deletedAt === null) {
      const n = (openPerSeries.get(r.seriesId) ?? 0) + 1;
      openPerSeries.set(r.seriesId, n);
      if (n === 2) errors.push(`Seria ${r.seriesId}: więcej niż jedno otwarte wystąpienie.`);
    }
  }
  return errors;
}

const tooManyErrors = (errors) => {
  const shown = errors.slice(0, LIMITS.maxErrorsShown);
  if (errors.length > shown.length) shown.push(`…oraz ${errors.length - shown.length} kolejnych błędów.`);
  return shown;
};

/**
 * Sprawdza dane kopii w KONKRETNEJ wersji formatu (po wspólnych sprawdzeniach nagłówka).
 * Czysta funkcja: zwraca dokument w kształcie tej wersji albo listę błędów.
 * @param {object} data sparsowany JSON
 * @param {1|2} version wersja formatu
 * @returns {{ok: true, doc: {schemaVersion: number, exportedAt: string, reminders: object[],
 *            categories: object[], series: object[]}} | {ok: false, errors: string[]}}
 */
export function checkBackupData(data, version) {
  const fail = (...errors) => ({ ok: false, errors });
  if (version !== 1 && version !== 2) return fail(`Nieobsługiwana wersja formatu kopii (${version}).`);
  const topProblems = keyProblems(data, version === 1 ? TOP_REQUIRED : TOP_REQUIRED_V2, TOP_OPTIONAL);
  if (topProblems.length) return fail(`Nieprawidłowa struktura pliku: ${topProblems.join('; ')}.`);
  // Format 1 zawiera model danych w wersji 1, format 2 — w wersji 2. Porównujemy ze stałą
  // tej wersji formatu, a nie z bieżącym SCHEMA_VERSION aplikacji (który się zmieni).
  if (data.schemaVersion !== version) {
    return fail(`Nieobsługiwana wersja danych (${JSON.stringify(data.schemaVersion)}).`);
  }
  if (!isIso(data.exportedAt)) return fail('Niepoprawna data utworzenia kopii.');
  if (!Array.isArray(data.reminders) || !Array.isArray(data.categories)) {
    return fail('Nieprawidłowa struktura pliku: „reminders” i „categories” muszą być listami.');
  }
  if (version === 2 && !Array.isArray(data.series)) {
    return fail('Nieprawidłowa struktura pliku: „series” musi być listą.');
  }
  if (data.reminders.length > LIMITS.maxReminders) {
    return fail(`Za dużo przypomnień w pliku (limit: ${LIMITS.maxReminders}).`);
  }
  if (data.categories.length > LIMITS.maxCategories) {
    return fail(`Za dużo kategorii w pliku (limit: ${LIMITS.maxCategories}).`);
  }
  if (version === 2 && data.series.length > LIMITS.maxSeries) {
    return fail(`Za dużo serii w pliku (limit: ${LIMITS.maxSeries}).`);
  }

  const rem = checkList(data.reminders, checkReminderFor(version), 'Przypomnienie');
  const cat = checkList(data.categories, checkCategory, 'Kategoria');
  const ser = version === 2 ? checkList(data.series, checkSeries, 'Seria') : { values: [], errors: [] };
  const errors = [...rem.errors, ...cat.errors, ...ser.errors];
  if (!errors.length && version === 2) errors.push(...crossCheckV2(rem.values, ser.values));
  if (errors.length) return { ok: false, errors: tooManyErrors(errors) };

  return {
    ok: true,
    doc: { schemaVersion: version, exportedAt: data.exportedAt, reminders: rem.values, categories: cat.values, series: ser.values },
  };
}

/**
 * Model danych 1 → 2: przypomnienia dostają `seriesId: null` i `occurrence: null`, lista serii jest pusta.
 * Niczego nie zmienia w argumencie. Tej samej zamiany użyje migracja bazy v1 → v2.
 */
export function upgradeV1ToV2(doc) {
  if (doc.schemaVersion !== 1) throw new TypeError(`Oczekiwano danych w wersji 1, otrzymano ${doc.schemaVersion}.`);
  return {
    ...doc,
    schemaVersion: 2,
    reminders: doc.reminders.map(upgradeReminderV1ToV2),
    categories: doc.categories.map((c) => ({ ...c })),
    series: [],
  };
}

/** Kolejne kroki podnoszenia modelu danych (z wersji → do następnej). */
const UPGRADES = { 1: upgradeV1ToV2 };

/** Podnosi dokument kopii do wskazanej wersji modelu danych, krok po kroku. */
export function upgradeDocument(doc, targetSchema = SCHEMA_VERSION) {
  let d = doc;
  if (d.schemaVersion > targetSchema) {
    throw new RangeError(`Dane w wersji ${d.schemaVersion} są nowsze niż obsługiwana wersja ${targetSchema}.`);
  }
  while (d.schemaVersion < targetSchema) d = UPGRADES[d.schemaVersion](d);
  return d;
}

/**
 * Sprawdza tekst pliku kopii. NICZEGO nie zapisuje.
 * Plik w starszym formacie jest sprawdzany według SWOJEJ wersji, a potem podnoszony do bieżącego
 * modelu danych (np. kopia z formatu 1 po migracji do wersji 2).
 * @param {string} text zawartość pliku
 * @param {{maxBytes?: number, maxFormat?: number, targetSchema?: number}} [opts]
 * @returns {{ok: true, backup: {exportedAt: string, reminders: object[], categories: object[], series: object[],
 *            summary: {total: number, open: number, done: number, deleted: number, categories: number, series?: number}}}
 *          | {ok: false, errors: string[]}}
 */
export function parseBackup(text, {
  maxBytes = LIMITS.maxFileBytes, maxFormat = BACKUP_FORMAT_VERSION, targetSchema = SCHEMA_VERSION,
  allowEncrypted = true, exactFormat = null,
} = {}) {
  const fail = (...errors) => ({ ok: false, errors });
  const tooBig = (limit) => fail(`Plik jest za duży (limit: ${Math.round(limit / 1024 / 1024)} MB).`);

  if (typeof text !== 'string') return fail('Nie udało się odczytać pliku.');
  // Kopia zaszyfrowana może być większa (base64); jawna i tak jest sprawdzana niżej swoim limitem.
  const bytes = new TextEncoder().encode(text).length;
  const outerLimit = allowEncrypted ? Math.max(maxBytes, LIMITS.maxEncryptedFileBytes) : maxBytes;
  if (bytes > outerLimit) return tooBig(outerLimit);

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('To nie jest poprawny plik JSON — mógł zostać uszkodzony lub obcięty.');
  }

  if (!isPlainObject(data) || data.format !== BACKUP_FORMAT) {
    return fail('To nie jest plik kopii zapasowej Teraz.');
  }
  if (!Number.isInteger(data.formatVersion) || data.formatVersion < 1) {
    return fail('Niepoprawna wersja formatu kopii.');
  }
  if (exactFormat !== null && data.formatVersion !== exactFormat) {
    return fail(`Nieoczekiwana wersja formatu kopii (${data.formatVersion}).`);
  }
  if (allowEncrypted && data.formatVersion === ENCRYPTED_FORMAT_VERSION) {
    const env = checkEnvelope(data);
    if (!env.ok) return env;
    // Nie błąd pliku, tylko następny krok: potrzebne hasło (openEncryptedBackup).
    return { ok: false, encrypted: true, envelope: env.envelope,
      errors: ['Ta kopia jest zaszyfrowana — do jej wczytania potrzebne jest hasło.'] };
  }
  if (data.formatVersion > maxFormat) {
    const supported = allowEncrypted ? Math.max(maxFormat, MAX_FORMAT_VERSION) : maxFormat;
    return fail(`Plik pochodzi z nowszej wersji Teraz (format ${data.formatVersion}). `
      + `Ta wersja obsługuje format ${supported}.`);
  }
  if (bytes > maxBytes) return tooBig(maxBytes);

  const checked = checkBackupData(data, data.formatVersion);
  if (!checked.ok) return checked;
  let upgraded;
  try {
    upgraded = upgradeDocument(checked.doc, targetSchema);
  } catch (err) {
    return fail(`Nie można odczytać danych tej kopii w tej wersji Teraz: ${err.message}`);
  }
  const { reminders, categories, series, exportedAt } = upgraded;

  const summary = {
    total: reminders.length,
    open: reminders.filter((r) => r.deletedAt === null && r.status === 'open').length,
    done: reminders.filter((r) => r.deletedAt === null && r.status === 'done').length,
    deleted: reminders.filter((r) => r.deletedAt !== null).length,
    categories: categories.length,
  };
  if (series.length) summary.series = series.length;
  return { ok: true, backup: { exportedAt, reminders, categories, series, summary } };
}

/**
 * Pełna kontrola zestawu danych w BIEŻĄCYM modelu (przypomnienia, kategorie, serie), z powiązaniami:
 * te same zasady co przy imporcie pliku. Używa jej podgląd importu i — jako ostatnia bariera przed
 * wyczyszczeniem bazy — store.replaceAll (przegląd Codex, 2. przegląd, uwaga 4).
 * @returns {string[]} lista błędów (pusta = poprawne), skrócona jak w komunikacie importu
 */
export function validateDataset({ reminders = [], categories = [], series = [] } = {}) {
  if (!Array.isArray(reminders) || !Array.isArray(categories) || !Array.isArray(series)) {
    return ['Przypomnienia, kategorie i serie muszą być listami.'];
  }
  const rem = checkList(reminders, checkReminderFor(SCHEMA_VERSION), 'Przypomnienie');
  const cat = checkList(categories, checkCategory, 'Kategoria');
  const ser = checkList(series, checkSeries, 'Seria');
  const errors = [...rem.errors, ...cat.errors, ...ser.errors];
  if (!errors.length) errors.push(...crossCheckV2(rem.values, ser.values));
  return errors.length ? tooManyErrors(errors) : [];
}

/**
 * Kopia danych odczytanych z bazy w JEJ wersji (krok „kopia przed migracją”), sprawdzona przed zapisem:
 * - wersja odczytanych danych musi być tą, którą pokazano użytkowniczce (inna karta mogła w międzyczasie
 *   zaktualizować bazę — Codex, 2. przegląd, uwaga 2);
 * - gotowy plik musi się wczytać tak, jak przy imporcie, z tą samą liczbą rekordów.
 * @param {{version: number, reminders: object[], categories: object[], series?: object[]}} data z store.readCurrentData
 * @param {number} expectedVersion wersja bazy pokazana na ekranie aktualizacji
 * @returns {{ok: true, text: string, count: number} | {ok: false, changed?: boolean, error: string}}
 */
/**
 * Format kopii dla danych odczytanych z bazy w danej wersji: baza 1 → format 1, baza 2 i 3 → format 2
 * (baza 3 różni się tylko możliwością szyfrowania, rekordy jawne mają kształt formatu 2 — ADR 0004).
 */
export function backupFormatForDb(dbVersion) {
  return Math.min(dbVersion, BACKUP_FORMAT_VERSION);
}

export function buildVerifiedBackup(data, expectedVersion, { now = new Date() } = {}) {
  if (data.version !== expectedVersion) {
    return {
      ok: false,
      changed: true,
      error: `Dane zmieniły się w innej karcie (wersja ${expectedVersion} → ${data.version}). Kopia nie została zapisana.`,
    };
  }
  const format = backupFormatForDb(data.version);
  const text = serializeBackup(buildBackup(data, { now, formatVersion: format, schemaVersion: format }));
  const check = parseBackup(text);
  if (!check.ok) return { ok: false, error: `Kopia nie przeszła sprawdzenia: ${check.errors.join(' ')}` };
  const total = data.reminders.length;
  if (check.backup.summary.total !== total || (check.backup.series?.length ?? 0) !== (data.series?.length ?? 0)) {
    return { ok: false, error: 'Kopia nie przeszła sprawdzenia: liczba rekordów w pliku nie zgadza się z bazą.' };
  }
  return { ok: true, text, count: total };
}

// ---------------------------------------------------------------------------
// Format 3: kopia zaszyfrowana (docs/projekt-zaszyfrowane-kopie.md)
// ---------------------------------------------------------------------------
//
// Koperta = jawny nagłówek (format, wersja, data, identyfikator klucza, pęk kluczy z chwili eksportu)
// + `payload`: CAŁY dokument formatu 2 zaszyfrowany jako jeden blok kluczem danych (DEK).
// Nagłówek jest związany z szyfrogramem przez dane dodatkowe (AAD), więc podmiana daty albo klucza psuje
// odszyfrowanie. Po odszyfrowaniu dokument przechodzi zwykłą walidację formatu 2 (parseBackup).

const ENVELOPE_REQUIRED = ['format', 'formatVersion', 'exportedAt', 'keyId', 'keyring', 'payload'];
const KEYRING_KEYS = ['version', 'createdAt', 'password', 'recovery'];
const KEYRING_PASSWORD_KEYS = ['kdf', 'salt', 'iterations', 'wrapped'];
const KEYRING_RECOVERY_KEYS = ['kdf', 'salt', 'wrapped'];
const PAYLOAD_KEYS = ['v', 'iv', 'ct'];
/** Wersja formatu dokumentu wewnątrz koperty. */
const INNER_FORMAT_VERSION = 2;

/** Kontekst AAD: nagłówek w ustalonej kolejności. */
const envelopeContext = (e) => JSON.stringify([e.format, e.formatVersion, e.exportedAt, e.keyId]);

/**
 * Sprawdza kształt koperty formatu 3 (bez hasła i bez odszyfrowania).
 * @returns {{ok: true, envelope: {exportedAt: string, keyId: string, keyring: object, payload: object, context: string}}
 *          | {ok: false, errors: string[]}}
 */
function checkEnvelope(data) {
  const fail = (...errors) => ({ ok: false, errors });
  const bad = 'Uszkodzona zaszyfrowana kopia';
  const top = keyProblems(data, ENVELOPE_REQUIRED, TOP_OPTIONAL);
  if (top.length) return fail(`${bad}: ${top.join('; ')}.`);
  if (!isIso(data.exportedAt)) return fail(`${bad}: niepoprawna data utworzenia kopii.`);
  if (typeof data.keyId !== 'string' || !UUID_RE.test(data.keyId)) return fail(`${bad}: niepoprawny identyfikator klucza.`);
  const k = data.keyring;
  if (!isPlainObject(k) || keyProblems(k, KEYRING_KEYS).length || !isIso(k.createdAt)
    || !isPlainObject(k.password) || keyProblems(k.password, KEYRING_PASSWORD_KEYS).length
    || !isPlainObject(k.recovery) || keyProblems(k.recovery, KEYRING_RECOVERY_KEYS).length
    || validateKeyring(k).length) {
    return fail(`${bad}: niepoprawne dane klucza.`);
  }
  const p = data.payload;
  if (!isPlainObject(p) || keyProblems(p, PAYLOAD_KEYS).length || p.v !== 1
    || typeof p.iv !== 'string' || typeof p.ct !== 'string') {
    return fail(`${bad}: niepoprawna zawartość.`);
  }
  // Nowe obiekty tylko z udokumentowanych pól.
  const keyring = {
    version: k.version,
    createdAt: k.createdAt,
    password: pick(k.password, KEYRING_PASSWORD_KEYS),
    recovery: pick(k.recovery, KEYRING_RECOVERY_KEYS),
  };
  return {
    ok: true,
    envelope: {
      exportedAt: data.exportedAt, keyId: data.keyId, keyring, payload: pick(p, PAYLOAD_KEYS),
      context: envelopeContext(data),
    },
  };
}

/**
 * Tekst zaszyfrowanej kopii z danych odczytanych z bazy (odszyfrowanych, w bieżącym modelu).
 * Hasło nie jest potrzebne: DEK jest w pamięci odblokowanej karty, a pęk kluczy jest już opakowany.
 * @param {{reminders: object[], categories: object[], series: object[]}} data
 * @param {{dek: CryptoKey, keyId: string, keyring: object, now?: Date}} key
 */
export async function buildEncryptedBackup(data, { dek, keyId, keyring, now = new Date() }) {
  const inner = buildBackup(data, { now });
  delete inner.note; // notka o jawnej kopii nie pasuje do zawartości koperty
  const innerText = JSON.stringify(inner);
  if (new TextEncoder().encode(innerText).length > LIMITS.maxFileBytes) {
    throw new RangeError(`Dane są za duże na kopię (limit: ${Math.round(LIMITS.maxFileBytes / 1024 / 1024)} MB).`);
  }
  const head = {
    format: BACKUP_FORMAT,
    formatVersion: ENCRYPTED_FORMAT_VERSION,
    note: ENCRYPTED_NOTE,
    exportedAt: now.toISOString(),
    keyId,
    keyring,
  };
  const payload = await encryptBlob(dek, envelopeContext(head), innerText);
  return serializeBackup({ ...head, payload });
}

/** Odszyfrowanie koperty gotowym kluczem i walidacja dokumentu w środku (też: dołączanie urządzenia, 6B.1). */
export async function decryptEnvelope(envelope, dek, opts) {
  const fail = (...errors) => ({ ok: false, errors });
  let innerText;
  try {
    innerText = await decryptBlob(dek, envelope.context, envelope.payload);
  } catch {
    return fail('Nie udało się odszyfrować kopii — plik jest uszkodzony albo został zmieniony.');
  }
  const inner = parseBackup(innerText, { ...opts, allowEncrypted: false, exactFormat: INNER_FORMAT_VERSION,
    maxFormat: INNER_FORMAT_VERSION });
  if (!inner.ok) return fail(...inner.errors.map((e) => `Zawartość kopii: ${e}`));
  if (inner.backup.exportedAt !== envelope.exportedAt) {
    return fail('Zawartość kopii nie zgadza się z jej nagłówkiem (data utworzenia).');
  }
  return { ok: true, backup: { ...inner.backup, encrypted: { keyId: envelope.keyId } } };
}

/**
 * Otwiera zaszyfrowaną kopię hasłem albo kodem odzyskiwania z chwili eksportu. NICZEGO nie zapisuje.
 * @param {object} envelope z parseBackup(…).envelope
 * @param {{password?: string, recoveryCode?: string}} secret
 * @returns {Promise<{ok: true, backup: object} | {ok: false, wrongSecret?: true, errors: string[]}>}
 *   `backup` ma ten sam kształt co z parseBackup, plus `encrypted: {keyId}`.
 */
export async function openEncryptedBackup(envelope, secret, opts = {}) {
  let dek;
  try {
    if (typeof secret?.password === 'string') dek = await unlockWithPassword(envelope.keyring, secret.password);
    else if (typeof secret?.recoveryCode === 'string') dek = await unlockWithRecoveryCode(envelope.keyring, secret.recoveryCode);
    else throw new WrongSecretError();
  } catch (err) {
    if (err instanceof WrongSecretError) {
      return { ok: false, wrongSecret: true,
        errors: ['Nieprawidłowe hasło albo kod. Ta kopia wymaga hasła z chwili jej utworzenia. '
          + 'Jeśli masz pewność co do hasła, plik mógł zostać uszkodzony.'] };
    }
    return { ok: false, errors: ['Uszkodzona zaszyfrowana kopia: niepoprawne dane klucza.'] };
  }
  return decryptEnvelope(envelope, dek, opts);
}

/**
 * Zaszyfrowana kopia sprawdzona przed pobraniem: koperta, odszyfrowanie kluczem z pamięci (bez hasła)
 * i ta sama liczba rekordów co w bazie.
 * @returns {Promise<{ok: true, text: string, count: number} | {ok: false, error: string}>}
 */
export async function buildVerifiedEncryptedBackup(data, key) {
  let text;
  try {
    text = await buildEncryptedBackup(data, key);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  const outer = parseBackup(text);
  if (!outer.encrypted) return { ok: false, error: `Kopia nie przeszła sprawdzenia: ${outer.errors.join(' ')}` };
  const check = await decryptEnvelope(outer.envelope, key.dek);
  if (!check.ok) return { ok: false, error: `Kopia nie przeszła sprawdzenia: ${check.errors.join(' ')}` };
  const total = data.reminders.length;
  if (check.backup.summary.total !== total || check.backup.series.length !== (data.series?.length ?? 0)
    || check.backup.categories.length !== (data.categories?.length ?? 0)) {
    return { ok: false, error: 'Kopia nie przeszła sprawdzenia: liczba rekordów w pliku nie zgadza się z bazą.' };
  }
  return { ok: true, text, count: total };
}
