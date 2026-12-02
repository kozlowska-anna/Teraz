// Silnik synchronizacji (etap 6B.3, docs/projekt-synchronizacja.md, „6B.3: projekt techniczny”).
//
// Magazyn Teraz zostaje źródłem prawdy. Ten moduł trzyma OSOBNĄ lokalną bazę PouchDB z kopertami (envelope.js, 6B.2)
// i replikuje ją z serwerem CouchDB. Nie zna IndexedDB magazynu: rekordy dostaje i oddaje jawnie przez wywołującego
// (store.openSync). Poprawki po przeglądzie Codex 6B.1–6B.3b (uwagi 2, 3, 4, 6, 8) opisane w projekcie.
//
// - wysyłanie: skrót HMAC każdego rekordu porównany z ostatnio wysłanym/przyjętym; zmienione → koperta;
//   rekord, który zniknął całkiem → zaszyfrowany znacznik usunięcia (typ i identyfikator ukryte);
// - odbieranie paczkami: echo własnych zapisów pomijane; konflikty CouchDB (zachowane wersje) zwracane z wersją
//   zwycięską; jawne `_deleted` z serwera (ingerencja) → rekord wysłany ponownie + ostrzeżenie; koperta za duża
//   albo nie do otwarcia → pominięta + ostrzeżenie (nie blokuje synchronizacji na zawsze);
// - pęk kluczy: zgodność CAŁEGO pęku (nie tylko keyId) we wszystkich wersjach; inny → KeyMismatchError;
// - stan lokalny (`_local`, poza replikacją): kluczowany identyfikatorem koperty (HMAC), bez jawnych typów i UUID;
//   typ i identyfikator potrzebne do znacznika usunięcia — zaszyfrowane kluczem danych;
// - `check()` od wywołującego przed każdym zapisem i każdą wymianą — unieważniona sesja (blokada, wymiana klucza)
//   przerywa pracę zamiast działać starym kluczem.

import {
  deriveIdKey, envelopeId, sealEnvelope, openEnvelope, keyringDoc, KEYRING_DOC_ID, MAX_ENVELOPE_CT,
} from './envelope.js';
import { encryptBlob, decryptBlob, validateKeyring, validateTransition, DecryptError } from './crypto.js';

const STATE_ID = '_local/teraz-stan';
const STATE_VERSION = 2;
const GONE = '__usunieto';
const ENTRY_CONTEXT = 'teraz:sync-wpis:v1';
/** Ile zmian z bazy kopert przetwarzamy naraz (limit pamięci przy dużej paczce z serwera). */
export const PULL_BATCH = 200;
const MAX_KEYRING_DOC = 8 * 1024;
/** Powody ostrzeżeń odbioru: {docId, rev, reason}. */
export const WARN = Object.freeze({
  deleted: 'usunieta-przez-serwer', tooBig: 'za-duza', damaged: 'uszkodzona', damagedVersion: 'uszkodzona-wersja',
});

/** Na serwerze jest pęk kluczy innego klucza albo podmieniony pęk — synchronizacja wstrzymana. */
/**
 * Na serwerze jest NOWY pęk kluczy z dowodem przejścia od klucza tego urządzenia — na innym urządzeniu zmieniono hasło
 * albo kod (6B.3c). Synchronizacja wstrzymana; `rotation` = {keyId, keyring, transition} do store.acceptRotation
 * (po wpisaniu nowego hasła albo kodu).
 */
export class KeyRotatedError extends Error {
  constructor(rotation) {
    super('Hasło albo kod zmieniono na innym urządzeniu. Wpisz nowe hasło (albo nowy kod), żeby dalej synchronizować.');
    this.name = 'KeyRotatedError';
    this.rotation = rotation;
  }
}

/** Konflikt zmienił się od pokazania (inna lista wersji, wybrana wersja nieczytelna albo sprawa zmieniona lokalnie). */
export class ConflictChangedError extends Error {
  constructor(message = 'Wersje tej sprawy zmieniły się od pokazania porównania. Odśwież je i wybierz jeszcze raz.') {
    super(message);
    this.name = 'ConflictChangedError';
  }
}

/**
 * Na serwerze jest NOWSZA wersja pęku TEGO SAMEGO klucza (ten sam keyId), podpisana kluczem danych — na innym urządzeniu
 * odzyskano dostęp kodem i ustawiono nowe hasło. `update` = {keyId, keyring, keyringRev, keyringMac} do
 * store.acceptKeyringUpdate (po wpisaniu nowego hasła albo kodu). Dane się nie zmieniają (ten sam klucz danych).
 */
export class KeyringUpdatedError extends Error {
  constructor(update) {
    super('Hasło zmieniono na innym urządzeniu (odzyskanie kodem). Wpisz nowe hasło, żeby dalej synchronizować.');
    this.name = 'KeyringUpdatedError';
    this.update = update;
  }
}

const KEYRING_MAC_PREFIX = 'teraz:pek-kluczy:v1:';
/**
 * Podpis wersji pęku kluczem identyfikatorów (wyprowadzonym z klucza danych — serwer go nie ma): keyId, cały pęk
 * i numer wersji. Prefiks oddziela te podpisy od identyfikatorów kopert liczonych tym samym kluczem.
 */
export async function keyringMacOf(idKey, { keyId, keyring, keyringRev }) {
  const msg = new TextEncoder().encode(KEYRING_MAC_PREFIX + canonical({ keyId, keyring, keyringRev }));
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', idKey, msg))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Czy wersja pęku `a` jest nowsza od `b`: wyższy numer, a przy równym — wyższy podpis (porządek wspólny dla urządzeń). */
export function beatsKeyring(a, b) {
  return a.keyringRev > b.keyringRev || (a.keyringRev === b.keyringRev && String(a.keyringMac) > String(b.keyringMac));
}

export class KeyMismatchError extends Error {
  constructor() {
    super('Na serwerze jest inny pęk kluczy niż na tym urządzeniu. Synchronizacja wstrzymana — dołącz to urządzenie '
      + 'do klucza z kopii (albo zmieniono hasło na innym urządzeniu).');
    this.name = 'KeyMismatchError';
  }
}

/** Kanoniczny JSON (klucze posortowane) — skrót i porównania nie zależą od kolejności pól. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Skrót rekordu do wykrywania zmian: HMAC kluczem identyfikatorów (nie zwykły SHA-256 — skrót krótkiej treści,
 * np. tytułu „Lekarz”, dałoby się z kopii dysku sprawdzić zgadywaniem; skrót z kluczem nie).
 */
export async function recordHash(idKey, record) {
  const mac = await crypto.subtle.sign('HMAC', idKey, new TextEncoder().encode(canonical(record)));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {{PouchDB: Function, name: string, dek: CryptoKey, keyId: string, keyring: object, check?: () => void}} opts
 *   check — rzuca, gdy sesja jest już nieważna (wołane przed każdym zapisem i wymianą)
 */
export async function createSyncEngine({
  PouchDB, name, dek: dekIn, keyId, keyring, transition = null, retired = [], keyringRev = 0,
  check = () => {}, pause = async () => {},
}) {
  const db = new PouchDB(name);
  // `let`: dispose() usuwa referencje do kluczy (Codex 6B, potwierdzenie, D). JavaScript nie wymaże pamięci, ale
  // zamknięta sesja nie trzyma już klucza — zostaje on tylko w magazynie, dopóki ten jest odblokowany.
  let dek = dekIn;
  let idKey = await deriveIdKey(dek);
  const active = new Set(); // trwające replikacje — abort() je przerywa

  async function readState() {
    try {
      const s = await db.get(STATE_ID);
      if (s.v === STATE_VERSION) return { held: {}, stale: {}, recheck: {}, ...s };
      return { _id: STATE_ID, _rev: s._rev, v: STATE_VERSION, entries: {}, conflicts: {}, held: {}, stale: {}, recheck: {}, seq: 0 };
    } catch (err) {
      if (err.status !== 404) throw err;
      return { _id: STATE_ID, v: STATE_VERSION, entries: {}, conflicts: {}, held: {}, stale: {}, recheck: {}, seq: 0 };
    }
  }
  // Po zapisie bieżąca wersja dokumentu stanu trafia do obiektu — kolejny zapis w tej samej operacji nie
  // koliduje z poprzednim (Codex, przegląd b5e4a2a..e23a797, uwaga 6: konflikt 409 przy kilku zapisach).
  const writeState = async (state) => { check(); const res = await db.put(state); state._rev = res.rev; return res; };
  const sealWho = (type, id) => encryptBlob(dek, ENTRY_CONTEXT, `${type}\n${id}`);
  const openWho = async (box) => {
    const [type, ...rest] = (await decryptBlob(dek, ENTRY_CONTEXT, box)).split('\n');
    return { type, id: rest.join('\n') };
  };

  /**
   * Pęk kluczy na serwerze (wszystkie wersje, także przegrane):
   * - brak → zapisujemy swój;
   * - taki sam jak nasz (keyId i cała treść) → dalej;
   * - wyłącznie nasze wycofane klucze albo STARSZE wersje naszego pęku (podpisane, niższy numer) → publikujemy swój
   *   (6B.3c: zmiana klucza na tym urządzeniu; odbiór 6B.5: odzyskanie kodem na tym urządzeniu);
   * - NOWSZA podpisana wersja naszego pęku (ten sam keyId, wyższy numer) → KeyringUpdatedError (odzyskanie kodem
   *   na innym urządzeniu — wpisanie nowego hasła);
   * - nowy pęk z dowodem przejścia OD naszego klucza, nie wycofany → KeyRotatedError (zmiana hasła na innym urządzeniu);
   * - cokolwiek innego (obcy klucz, niepodpisana albo źle podpisana treść przy tym samym keyId, cofnięcie do
   *   wycofanego) → KeyMismatchError.
   * Nic nie jest wysyłane ani przyjmowane, dopóki pęk się nie zgadza.
   */
  async function ensureKeyring() {
    let doc = null;
    try { doc = await db.get(KEYRING_DOC_ID, { conflicts: true }); } catch (err) { if (err.status !== 404) throw err; }
    const mineDoc = { ...keyringDoc({ keyId, keyring, transition }), keyringRev };
    mineDoc.keyringMac = await keyringMacOf(idKey, mineDoc);
    if (!doc) { check(); await db.put(mineDoc); return; }
    const leaves = [doc];
    for (const rev of doc._conflicts ?? []) leaves.push(await db.get(KEYRING_DOC_ID, { rev }));
    const mine = canonical(keyring);
    const valid = (d) => typeof d.keyId === 'string' && JSON.stringify(d).length <= MAX_KEYRING_DOC
      && validateKeyring(d.keyring).length === 0;
    const same = (d) => valid(d) && d.keyId === keyId && canonical(d.keyring) === mine;
    if (leaves.every(same)) return;
    // Wersje naszego klucza z inną treścią: tylko podpisane kluczem danych się liczą (serwer nie podrobi podpisu).
    const signed = async (d) => valid(d) && d.keyId === keyId && Number.isInteger(d.keyringRev) && d.keyringRev >= 0
      && typeof d.keyringMac === 'string' && d.keyringMac === await keyringMacOf(idKey, d);
    let newer = null;
    let olderOrSame = true;
    let unknown = false;
    for (const d of leaves) {
      if (same(d) || (valid(d) && retired.includes(d.keyId))) continue;
      if (await signed(d)) {
        // Równe numery (odzyskanie kodem na dwóch urządzeniach naraz — Codex, uwaga 5): zwycięża ta sama wersja
        // na wszystkich urządzeniach (wyższy podpis); przegrane urządzenie poprosi o hasło z drugiego.
        if (!beatsKeyring(d, mineDoc)) continue;
        if (!newer || beatsKeyring(d, newer)) newer = d;
        olderOrSame = false;
        continue;
      }
      unknown = true;
      olderOrSame = false;
    }
    if (olderOrSame) {
      check();
      await db.put({ ...mineDoc, _rev: doc._rev });
      for (const d of leaves.slice(1)) await db.remove(KEYRING_DOC_ID, d._rev);
      return;
    }
    if (newer && !unknown) {
      throw new KeyringUpdatedError({ keyId, keyring: newer.keyring, keyringRev: newer.keyringRev, keyringMac: newer.keyringMac });
    }
    const rotated = leaves.find((d) => valid(d) && d.keyId !== keyId && !retired.includes(d.keyId)
      && validateTransition(d.transition) && d.transition.from === keyId && d.transition.to === d.keyId);
    if (rotated) throw new KeyRotatedError({ keyId: rotated.keyId, keyring: rotated.keyring, transition: rotated.transition });
    throw new KeyMismatchError();
  }

  /**
   * Wysłanie zmian do lokalnej bazy kopert (z niej replikacja zabiera je na serwer).
   * @param {{type: string, record: object}[]} records WSZYSTKIE bieżące rekordy (jawne)
   * @returns {Promise<{sent: number, gone: number, held: number}>} sent = zapisane rekordy, gone = zapisane znaczniki
   *   usunięcia, held = wstrzymane (nieznana historia albo błąd zapisu) — zapamiętane w stanie (`listHeld`), ponawiane
   */
  async function push(records) {
    check();
    await ensureKeyring();
    const state = await readState();
    const seen = new Set();
    const writes = [];
    for (const { type, record } of records) {
      const docId = await envelopeId(idKey, type, record.id);
      seen.add(docId);
      const hash = await recordHash(idKey, record);
      if (state.entries[docId]?.h === hash) continue;
      writes.push({ docId, type, id: record.id, hash, env: await sealEnvelope(dek, idKey, type, record, keyId) });
    }
    for (const [docId, entry] of Object.entries(state.entries)) {
      if (seen.has(docId) || entry.h === GONE || !entry.k) continue;
      const { type, id } = await openWho(entry.k);
      writes.push({ docId, type, id, hash: GONE, env: await sealEnvelope(dek, idKey, type, { id, [GONE]: true }, keyId) });
    }
    // Wstrzymane liczone od nowa przy każdym wysłaniu (każde wysłanie ocenia wszystkie rekordy).
    const hadHeld = Object.keys(state.held ?? {}).length > 0;
    state.held = {};
    const count = { sent: 0, gone: 0, held: 0 };
    const done = async (w, rev) => {
      state.entries[w.docId] = { h: w.hash, k: await sealWho(w.type, w.id), r: rev };
      count[w.hash === GONE ? 'gone' : 'sent']++;
    };
    const hold = async (w) => { state.held[w.docId] = await sealWho(w.type, w.id); count.held++; };
    if (!writes.length) {
      if (hadHeld) await writeState(state);
      return count;
    }
    const existing = await db.allDocs({ keys: writes.map((w) => w.docId) });
    const normal = [];
    const branches = [];
    for (const [i, w] of writes.entries()) {
      const rev = existing.rows[i]?.value?.rev;
      const base = state.entries[w.docId]?.r;
      if (!rev || !base || rev === base) { normal.push({ w, doc: rev ? { ...w.env, _rev: rev } : w.env }); continue; }
      // Od ostatniej synchronizacji przyszła cudza wersja, jeszcze nieprzyjęta (uwaga 1): zapis na niej by ją
      // nadpisał. Lokalna zmiana idzie jako DZIECKO ostatnio znanej wersji `base` — rodzeństwo cudzej, konflikt CouchDB.
      // Nieznana historia `base` → NIE nadpisujemy (potwierdzenie Codex, B): rekord czeka, ostrzeżenie.
      const branch = await childOf(w.docId, base);
      if (branch) branches.push({ w, doc: { ...w.env, ...branch } });
      else await hold(w);
    }
    check();
    const results = normal.length ? await db.bulkDocs(normal.map((x) => x.doc)) : [];
    for (const [i, { w }] of normal.entries()) {
      const res = results[i];
      if (res?.ok) await done(w, res.rev);
      else await hold(w); // błąd pojedynczego dokumentu — ponowienie przy następnym wysłaniu
    }
    if (branches.length) {
      check();
      // `new_edits: false` nie zwraca wyników dla dokumentów (sprawdzone na PouchDB 9: zawsze []) — dlatego każdą
      // gałąź sprawdzamy odczytem i oznaczamy jako wysłaną tylko wtedy, gdy naprawdę jest w bazie (potwierdzenie, A).
      await db.bulkDocs(branches.map((x) => x.doc), { new_edits: false });
      for (const { w, doc } of branches) {
        const there = await db.get(w.docId, { rev: doc._rev })
          .then((d) => d.v === doc.v && d.iv === doc.iv && d.ct === doc.ct, () => false);
        if (there) await done(w, doc._rev);
        else await hold(w);
      }
    }
    await writeState(state);
    return count;
  }

  /**
   * Usunięcie nieaktualnych kopert starszych kluczy (6B.3c) z lokalnej bazy kopert — następna wymiana zabiera usunięcia
   * na serwer. Usuwane są tylko wersje z `k` na liście wycofanych; wywołujący robi to dopiero, gdy serwer ma już
   * wszystko nowym kluczem (verifyRemote). Dokument zostaje na liście do sprzątania, dopóki WSZYSTKIE jego stare
   * wersje nie są usunięte (błąd pojedynczego usunięcia = ponowienie w następnym cyklu; potwierdzenie Codex, uwaga 3).
   * @returns {Promise<{deleted: number, failed: number}>}
   */
  async function cleanupStale() {
    check();
    const state = await readState();
    const ids = Object.keys(state.stale ?? {});
    if (!ids.length) return { deleted: 0, failed: 0 };
    const dels = [];
    const known = []; // dokumenty, które urządzenie zna — nigdy nie sprzątane (oznaczenie ze starszej wersji aplikacji)
    for (const docId of ids) {
      // Znany dokument nie bywa nieaktualną kopertą starego klucza (identyfikatory zależą od klucza): ewentualne
      // oznaczenie zostało zapisane przez wcześniejszą wersję (e23a797) — zdejmujemy je, gałąź zostaje jako
      // konflikt do świadomego rozstrzygnięcia (Codex, przegląd e23a797..6c192e2).
      if (state.entries[docId]) { known.push(docId); continue; }
      let doc;
      try { doc = await db.get(docId, { conflicts: true }); } catch (err) { if (err.status === 404) continue; throw err; }
      const leaves = [doc];
      for (const rev of doc._conflicts ?? []) leaves.push(await db.get(docId, { rev }));
      for (const d of leaves) if (retired.includes(d.k)) dels.push({ _id: docId, _rev: d._rev, _deleted: true });
    }
    check();
    const res = dels.length ? await db.bulkDocs(dels) : [];
    const failedDocs = new Set();
    for (const [i, del] of dels.entries()) if (!res[i]?.ok) failedDocs.add(del._id);
    for (const docId of ids) if (!failedDocs.has(docId)) delete state.stale[docId];
    await writeState(state);
    return { deleted: dels.length - [...dels].filter((d, i) => !res[i]?.ok).length, failed: failedDocs.size };
  }

  /**
   * Czy serwer ma WSZYSTKIE bieżące koperty tego urządzenia w wersjach zapamiętanych w stanie (potwierdzenie Codex,
   * uwaga 4: PouchDB kończy replikację z `ok: true` także wtedy, gdy serwer odmówił pojedynczych dokumentów — widać to
   * tylko w `doc_write_failures`; sprawdzone na PouchDB 9). Sprawdzane wprost na serwerze, paczkami — gdy jest co
   * sprzątać albo gdy wymiana zgłosiła odmowy (`force`); inaczej wynik 0 bez zapytań.
   * Brakujące koperty są oznaczane do PONOWNEGO wysłania: replikacja przesuwa punkt kontrolny także za odrzuconym
   * dokumentem, więc sama by go już nie wysłała.
   * @returns {Promise<number>} ile kopert brakuje na serwerze
   */
  async function verifyRemote(remote, { force = false } = {}) {
    check();
    const state = await readState();
    if (!force && !Object.keys(state.stale ?? {}).length) return 0;
    const wanted = Object.entries(state.entries).filter(([, e]) => e.r).map(([id, e]) => ({ id, rev: e.r }));
    const missing = [];
    // Wersja musi być ŻYWYM liściem (zwycięskim albo w konflikcie), nie tylko istnieć w historii — zachowany przodek
    // usuniętego liścia nie znaczy, że serwer ma kopertę (Codex, uwaga 3).
    for (let i = 0; i < wanted.length; i += PULL_BATCH) {
      const part = wanted.slice(i, i + PULL_BATCH);
      const { rows } = await remote.allDocs({ keys: part.map((w) => w.id), include_docs: true, conflicts: true });
      for (const [j, row] of rows.entries()) {
        const leaves = row.value && !row.value.deleted && row.doc ? [row.doc._rev, ...(row.doc._conflicts ?? [])] : [];
        if (!leaves.includes(part[j].rev)) missing.push(part[j].id);
      }
    }
    if (missing.length) {
      // Skrót `null` nie pasuje do niczego: następne wysłanie zapisze rekord (albo znacznik usunięcia) na nowo.
      for (const docId of missing) state.entries[docId] = { ...state.entries[docId], h: null };
      await writeState(state);
    }
    return missing.length;
  }

  /** Rekordy wstrzymane przy ostatnim wysłaniu (typ i identyfikator odszyfrowane ze stanu) — trwałe ostrzeżenie. */
  async function listHeld() {
    const state = await readState();
    const out = [];
    for (const box of Object.values(state.held ?? {})) out.push(await openWho(box));
    return out;
  }

  /** `_rev`/`_revisions` nowej wersji wyrastającej z `base`; null, gdy tej wersji (i jej historii) nie ma w bazie. */
  async function childOf(docId, base) {
    let hist;
    try {
      hist = (await db.get(docId, { rev: base, revs: true }))._revisions;
    } catch (err) {
      if (err.status === 404) return null;
      throw err;
    }
    if (!hist?.ids?.length) return null;
    const leaf = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { _rev: `${hist.start + 1}-${leaf}`, _revisions: { start: hist.start + 1, ids: [leaf, ...hist.ids] } };
  }

  /**
   * Jedna paczka zmian od ostatniego odbioru (najwyżej PULL_BATCH). Nie zmienia stanu poza obsługą ingerencji
   * (jawne `_deleted`: zapomnienie wpisu, żeby rekord został wysłany ponownie). Po zastosowaniu zmian wywołujący
   * woła `markApplied(items, seq)`; `more` = są dalsze zmiany.
   */
  async function pull() {
    check();
    await ensureKeyring();
    const state = await readState();
    // Ponowienie usunięć duplikatów, które poprzednio się nie udały.
    let rechecked = false;
    for (const docId of Object.keys(state.recheck ?? {})) {
      if (await removeDuplicates(docId)) { delete state.recheck[docId]; rechecked = true; }
    }
    if (rechecked) await writeState(state);
    const changes = await db.changes({ since: state.seq, include_docs: true, conflicts: true, limit: PULL_BATCH });
    const items = [];
    const duplicates = []; // zbędne gałęzie o identycznej treści — do usunięcia po przejrzeniu paczki
    // Ostrzeżenia z trwałymi identyfikatorami (potwierdzenie Codex 4, uwaga 1): wywołujący zbiera je z kolejnych
    // okrążeń i usuwa powtórki — ostrzeżenie nie ginie przy powtórce paczki i nie liczy się dwa razy.
    const warnings = [];
    const warn = (docId, rev, reason) => warnings.push({ docId, rev: rev ?? null, reason });
    let forgot = false;
    for (const ch of changes.results) {
      if (ch.id === KEYRING_DOC_ID || ch.id.startsWith('_local/')) continue;
      const rev = ch.doc?._rev ?? ch.changes?.[0]?.rev;
      if (ch.deleted || !ch.doc) {
        // Teraz usuwa jawnie WYŁĄCZNIE nieaktualne koperty starego klucza (6B.3c). Usunięcie koperty, którą znamy, to
        // ingerencja serwera albo administratora → ostrzeżenie i ponowne wysłanie. Nieznanej — nic nie ginie, bez ostrzeżenia.
        if (state.entries[ch.id]) {
          delete state.entries[ch.id];
          forgot = true;
          warn(ch.id, rev, WARN.deleted);
        }
        if (state.stale[ch.id]) { delete state.stale[ch.id]; forgot = true; }
        continue;
      }
      // Koperta WYCOFANEGO klucza — nieaktualna po zmianie klucza, nie uszkodzona; do usunięcia przez cleanupStale().
      // Tylko klucze z listy wycofanych (potwierdzenie Codex 6B.3c, uwaga 2): nieznane `k` to podmiana pola — idzie
      // dalej do otwarcia, które (k jest w AAD) się nie uda → ostrzeżenie „uszkodzona” i ponowne wysłanie, bez usuwania.
      // Ale: koperta rekordu, który ZNAMY, z `k` wycofanego klucza to ingerencja (po prawdziwej zmianie klucza
      // identyfikatory kopert są inne — Codex, przegląd 0343077..b5e4a2a, uwaga 3) → ostrzeżenie, ponowne wysłanie,
      // nigdy sprzątanie.
      if (retired.includes(ch.doc.k)) {
        if (state.entries[ch.id]) {
          warn(ch.id, rev, WARN.damaged);
          delete state.entries[ch.id];
          forgot = true;
          continue;
        }
        if (!state.stale[ch.id]) { state.stale[ch.id] = true; forgot = true; }
        continue;
      }
      // Koperta za duża, uszkodzona albo przeniesiona: pominięta z ostrzeżeniem. Jeśli to koperta rekordu, który
      // znamy, zapominamy wpis — następne wysłanie odtworzy poprawną kopertę (potwierdzenie Codex, C).
      const reject = (reason) => {
        warn(ch.id, rev, reason);
        if (state.entries[ch.id]) { delete state.entries[ch.id]; forgot = true; }
      };
      if (typeof ch.doc.ct !== 'string' || ch.doc.ct.length > MAX_ENVELOPE_CT) { reject(WARN.tooBig); continue; }
      let opened;
      try {
        opened = await openEnvelope(dek, idKey, ch.doc);
      } catch (err) {
        if (!(err instanceof DecryptError)) throw err;
        reject(WARN.damaged);
        continue;
      }
      const { type, record } = opened;
      const gone = record[GONE] === true;
      const hash = gone ? GONE : await recordHash(idKey, record);
      const conflicts = [];
      const damaged = []; // przegrane wersje, których nie da się otworzyć (uszkodzone albo podmienione przez serwer)
      for (const rev of ch.doc._conflicts ?? []) {
        try {
          const loserDoc = await db.get(ch.id, { rev });
          // Gałąź z `k` wycofanego klucza w dokumencie, którego zwycięska wersja jest NASZYM kluczem: prawdziwa być nie
          // może (identyfikatory kopert zależą od klucza), więc to podmiana — uszkodzona wersja konfliktu, widoczna
          // i nigdy nie sprzątana (Codex, przegląd b5e4a2a..e23a797, uwaga 3).
          if (retired.includes(loserDoc.k)) {
            warn(ch.id, rev, WARN.damagedVersion);
            damaged.push(rev);
            if (state.stale[ch.id]) { delete state.stale[ch.id]; forgot = true; } // zastane błędne oznaczenie
            continue;
          }
          const loser = await openEnvelope(dek, idKey, loserDoc);
          const loserGone = loser.record[GONE] === true;
          // Wersja o IDENTYCZNEJ treści (ten sam skrót HMAC całego rekordu; znacznik usunięcia tylko z innym znacznikiem)
          // to nie konflikt — np. oba urządzenia wysłały te same sprawy po dołączeniu (6B.4a). Zbędna gałąź jest
          // usuwana; zostaje zwycięska (ta sama na wszystkich urządzeniach). Uszkodzona wersja nigdy nie jest duplikatem.
          if ((loserGone ? GONE : await recordHash(idKey, loser.record)) === hash) {
            duplicates.push({ _id: ch.id, _rev: rev, _deleted: true });
            continue;
          }
          conflicts.push(loserGone ? null : loser.record);
        } catch (err) {
          if (!(err instanceof DecryptError)) throw err;
          warn(ch.id, rev, WARN.damagedVersion);
          damaged.push(rev);
        }
      }
      const entry = state.entries[ch.id];
      if (entry?.h === hash && !conflicts.length && !damaged.length) { // echo własnego zapisu albo ta sama treść
        if (entry.r !== ch.doc._rev) { entry.r = ch.doc._rev; forgot = true; }
        // Bez konfliktu (np. rozstrzygnięty) — stare oznaczenie usunięte także tutaj (potwierdzenie Codex 4, uwaga 2).
        if (state.conflicts[ch.id]) { delete state.conflicts[ch.id]; forgot = true; }
        continue;
      }
      items.push({ type, id: record.id, docId: ch.id, rev: ch.doc._rev, record: gone ? null : record, gone, conflicts, damaged, hash });
    }
    if (duplicates.length) {
      check();
      const res = await db.bulkDocs(duplicates);
      // Nieudane usunięcie nie tworzy nowej zmiany, więc samo by nie wróciło — kolejka ponowień (Codex, uwaga 6).
      for (const [i, d] of duplicates.entries()) {
        if (!res[i]?.ok) { state.recheck[d._id] = true; forgot = true; }
      }
    }
    if (forgot) await writeState(state);
    return {
      items, seq: changes.last_seq, warnings: warnings.length, warningDetails: warnings,
      merged: duplicates.length, more: changes.results.length >= PULL_BATCH,
    };
  }

  /** Po zastosowaniu zmian w magazynie: zapamiętanie skrótów (bez echa) i numeru odebranych zmian. */
  async function markApplied(items, seq) {
    const state = await readState();
    for (const it of items) {
      // Przy konflikcie zapamiętujemy skrót wersji POKAZANEJ (it.shown): bez tego następne wysłanie zapisałoby ją na
      // miejscu zwycięskiej i druga wersja przestałaby być dostępna do wyboru (D2; błąd znaleziony testem 6B.3b).
      const h = it.shown === undefined ? it.hash : it.shown === null ? GONE : await recordHash(idKey, it.shown);
      state.entries[it.docId] = { h, k: await sealWho(it.type, it.id), r: it.rev };
      // Uszkodzone przegrane wersje zapamiętane przy konflikcie — interfejs 6B.4 pokaże je jako uszkodzone i pozwoli
      // je świadomie usunąć (potwierdzenie Codex, 2).
      if (it.conflicts?.length || it.damaged?.length) state.conflicts[it.docId] = it.damaged?.length ? { damaged: it.damaged } : true;
      else delete state.conflicts[it.docId]; // dokument bez konfliktu — stare oznaczenie (także `damaged`) usunięte
    }
    if (seq !== undefined) state.seq = seq;
    await writeState(state);
  }

  /**
   * Czy lokalny stan rekordu różni się od ostatnio zsynchronizowanego (zmiana jeszcze niewysłana — uwaga 1).
   * `record` = bieżący lokalny rekord albo null, gdy go lokalnie nie ma.
   */
  async function localChanged(type, id, record) {
    const entry = (await readState()).entries[await envelopeId(idKey, type, id)];
    if (!record) return !!entry && entry.h !== GONE;
    return entry?.h !== await recordHash(idKey, record);
  }

  /**
   * Rekordy z nierozstrzygniętym konfliktem: typ i identyfikator odczytywane z kopert (stan ich nie zawiera).
   * `damaged` = co najmniej jedna wersja nie daje się otworzyć.
   */
  async function listConflicts() {
    const state = await readState();
    const out = [];
    for (const [docId, info] of Object.entries(state.conflicts)) {
      const doc = await db.get(docId, { conflicts: true });
      if (!doc._conflicts?.length) continue;
      let opened;
      try { opened = await openEnvelope(dek, idKey, doc); } catch (err) { if (!(err instanceof DecryptError)) throw err; continue; }
      out.push({ type: opened.type, id: opened.record.id, damaged: !!info?.damaged?.length });
    }
    return out;
  }

  /**
   * Wszystkie wersje rekordu w konflikcie, odszyfrowane w pamięci (do pokazania i wyboru w 6B.4). Wersja, której nie
   * da się otworzyć, NIE przerywa odczytu: `{rev, record: null, damaged: true}`. Usunięty rekord: `record: null`.
   */
  async function conflictVersions(type, id) {
    const docId = await envelopeId(idKey, type, id);
    const doc = await db.get(docId, { conflicts: true });
    const open = async (d) => {
      try {
        const { record } = await openEnvelope(dek, idKey, d);
        return { rev: d._rev, record: record[GONE] ? null : record, damaged: false };
      } catch (err) {
        if (!(err instanceof DecryptError)) throw err;
        return { rev: d._rev, record: null, damaged: true };
      }
    };
    const versions = [await open(doc)];
    for (const rev of doc._conflicts ?? []) versions.push(await open(await db.get(docId, { rev })));
    return versions;
  }

  /**
   * Usunięcie gałęzi o treści identycznej ze zwycięską (jak w pull). @returns {Promise<boolean>} true = nic już nie
   * zostało do usunięcia (albo dokumentu nie ma / zwycięska nieczytelna — wtedy zajmie się nim zwykły odbiór).
   */
  async function removeDuplicates(docId) {
    let doc;
    try { doc = await db.get(docId, { conflicts: true }); } catch (err) { if (err.status === 404) return true; throw err; }
    let winner;
    try { winner = await openEnvelope(dek, idKey, doc); } catch (err) { if (err instanceof DecryptError) return true; throw err; }
    const hashOf = async (rec) => (rec[GONE] === true ? GONE : recordHash(idKey, rec));
    const hash = await hashOf(winner.record);
    const dels = [];
    for (const rev of doc._conflicts ?? []) {
      try {
        const loser = await openEnvelope(dek, idKey, await db.get(docId, { rev }));
        if (await hashOf(loser.record) === hash) dels.push({ _id: docId, _rev: rev, _deleted: true });
      } catch (err) {
        if (!(err instanceof DecryptError)) throw err;
      }
    }
    if (!dels.length) return true;
    check();
    const res = await db.bulkDocs(dels);
    return res.every((x) => x.ok);
  }

  /**
   * Rozstrzygnięcie konfliktu (6B.4a), krok 1: plan — wybrana wersja (musi być jednym z liści i dać się otworzyć) i lista
   * pozostałych liści do usunięcia (także uszkodzonych). Nic nie zmienia; magazyn najpierw zapisuje wybraną wersję,
   * potem woła finishResolve(plan).
   */
  async function planResolve(type, id, keepRev) {
    const docId = await envelopeId(idKey, type, id);
    const doc = await db.get(docId, { conflicts: true });
    const leaves = [doc._rev, ...(doc._conflicts ?? [])];
    if (!leaves.includes(keepRev)) throw new ConflictChangedError();
    let opened;
    try {
      opened = await openEnvelope(dek, idKey, await db.get(docId, { rev: keepRev }));
    } catch (err) {
      if (err instanceof DecryptError) throw new ConflictChangedError('Wybranej wersji nie da się odczytać (uszkodzona).');
      throw err;
    }
    if (opened.type !== type || opened.record.id !== id) throw new ConflictChangedError();
    const gone = opened.record[GONE] === true;
    return {
      type, id, docId, keepRev, others: leaves.filter((r) => r !== keepRev),
      record: gone ? null : opened.record, hash: gone ? GONE : await recordHash(idKey, opened.record),
    };
  }

  /** Rozstrzygnięcie konfliktu, krok 2: usunięcie pozostałych liści; stan — wybrana wersja zsynchronizowana, bez konfliktu. */
  async function finishResolve(plan) {
    check();
    const res = await db.bulkDocs(plan.others.map((rev) => ({ _id: plan.docId, _rev: rev, _deleted: true })));
    const failed = res.filter((x) => !x.ok).length;
    const state = await readState();
    state.entries[plan.docId] = { h: plan.hash, k: await sealWho(plan.type, plan.id), r: plan.keepRev };
    if (!failed) delete state.conflicts[plan.docId];
    await writeState(state);
    return { removed: plan.others.length - failed, failed };
  }

  /**
   * Wymiana z serwerem (albo inną bazą — w testach): NAJPIERW pobranie, potem sprawdzenie pęku kluczy, dopiero potem
   * wysłanie. Urządzenie z innym (albo podmienionym) pękiem nie wyśle niczego i serwer zostaje czysty.
   */
  async function replicate(remote) {
    check();
    const pulled = await tracked(db.replicate.from(remote), 'replicateFrom');
    check();
    await ensureKeyring();
    check();
    const pushed = await tracked(db.replicate.to(remote), 'replicateTo');
    check();
    return { pull: pulled, push: pushed };
  }

  /** Replikacja, którą abort() może przerwać w trakcie (blokada nie czeka na koniec wymiany). */
  async function tracked(rep, point) {
    active.add(rep);
    try {
      await pause(point);
      return await rep;
    } finally {
      active.delete(rep);
    }
  }

  /** Przerwanie trwających replikacji i usunięcie referencji do kluczy — silnik nie nadaje się już do użycia. */
  function dispose() {
    for (const rep of active) rep.cancel();
    active.clear();
    dek = null;
    idKey = null;
  }

  return {
    db, push, pull, markApplied, localChanged, replicate, ensureKeyring, listConflicts, conflictVersions, listHeld, cleanupStale,
    verifyRemote, planResolve, finishResolve, dispose,
    docIdFor: (type, id) => envelopeId(idKey, type, id),
    close: () => db.close(), destroy: () => db.destroy(),
  };
}
