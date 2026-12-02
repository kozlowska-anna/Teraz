// Sterownik synchronizacji w aplikacji (etap 6B.5a, docs/projekt-synchronizacja.md, „6B.5”). Bez interfejsu: otwiera
// sesję magazynu i połączenie z serwerem, uruchamia cykle według harmonogramu i zgłasza stan.
//
// Harmonogram (decyzja użytkowniczki): kilka sekund po zmianie (`notifyChange`), co 5 minut, gdy aplikacja jest
// otwarta i widoczna, oraz na żądanie (`syncNow`). Po blokadzie nic się nie dzieje (`stop`). Cykle idą po kolei;
// prośba w trakcie cyklu = jeszcze jeden cykl zaraz po nim.
//
// Stany (`status.state`):
//   'off'      — synchronizacja nie jest skonfigurowana albo zatrzymana;
//   'syncing'  — trwa cykl;  'ok' — ostatni cykl udany (`lastSync`, `result`);
//   'offline'  — brak połączenia z serwerem (spróbuje znowu według harmonogramu);
//   'auth'     — serwer odrzucił nazwę konta albo hasło (401/403) — trzeba poprawić ustawienia;
//   'rotated'  — na innym urządzeniu zmieniono hasło albo kod: `acceptRotation(sekret)`;
//   'mismatch' — na serwerze jest inny klucz: dołączenie z zaszyfrowanej kopii (6B.1);
//   'paused'   — Teraz zablokowane albo klucz się zmienił (sesja zakończona) — wznowienie po odblokowaniu (`start`);
//   'error'    — inny błąd (`error.message`).

import { KeyRotatedError, KeyMismatchError, KeyringUpdatedError } from './sync.js';

export const DEBOUNCE_MS = 3000;
export const INTERVAL_MS = 5 * 60 * 1000;
const PAUSE_ERRORS = new Set(['SyncSessionClosedError', 'LockedError', 'ScreenLockedError', 'EncryptionChangedError', 'StaleDatabaseError']);

/** Rodzaj błędu połączenia — z obserwacji PouchDB 9: zły login = status 401, brak sieci = błąd bez statusu. */
export function classifyError(err) {
  if (err instanceof KeyRotatedError || err?.name === 'KeyRotatedError') return 'rotated';
  // Odzyskanie kodem na innym urządzeniu: dla użytkowniczki to samo — „wpisz nowe hasło”.
  if (err instanceof KeyringUpdatedError || err?.name === 'KeyringUpdatedError') return 'rotated';
  if (err instanceof KeyMismatchError || err?.name === 'KeyMismatchError') return 'mismatch';
  if (PAUSE_ERRORS.has(err?.name)) return 'paused';
  if (err?.status === 401 || err?.status === 403) return 'auth';
  if (err?.status === undefined && /network|fetch|failed|load|timeout|offline/i.test(String(err?.message ?? ''))) return 'offline';
  return 'error';
}

/**
 * @param {{store: object, loadPouch: () => Promise<Function>, onStatus?: (s: object) => void,
 *   timers?: {setTimeout: Function, clearTimeout: Function, setInterval: Function, clearInterval: Function},
 *   now?: () => Date, isVisible?: () => boolean, debounceMs?: number, intervalMs?: number,
 *   openRemote?: (PouchDB: Function) => Promise<object>}} opts
 *   openRemote — tylko testy: zamiast store.openSyncRemote (np. lokalna baza jako „serwer”)
 */
export function createSyncController({
  store, loadPouch, onStatus = () => {}, timers = globalThis, now = () => new Date(), isVisible = () => true,
  debounceMs = DEBOUNCE_MS, intervalMs = INTERVAL_MS, openRemote,
}) {
  let session = null;
  let remote = null;
  let running = null; // trwający cykl (Promise)
  let again = false;
  let debounce = null;
  let interval = null;
  let rotation = null;
  let active = false;
  let status = { state: 'off', lastSync: null, result: null, error: null, conflicts: 0, conflictList: [], held: 0, warnings: 0 };

  const emit = (changes) => {
    status = { ...status, ...changes };
    try { onStatus(status); } catch { /* błąd interfejsu nie zatrzymuje synchronizacji */ }
  };
  const clearTimers = () => {
    if (debounce) { timers.clearTimeout(debounce); debounce = null; }
    if (interval) { timers.clearInterval(interval); interval = null; }
  };
  const closeSession = async () => {
    const s = session;
    session = null;
    remote = null;
    if (s) await s.close().catch(() => {});
  };

  async function runCycle() {
    if (!active || !session) return;
    emit({ state: 'syncing', error: null });
    try {
      const result = await session.cycle(remote);
      const conflictList = await session.listConflicts();
      emit({
        state: 'ok', lastSync: now(), result, conflicts: conflictList.length, conflictList,
        held: result.held, warnings: result.warnings, error: null,
      });
    } catch (err) {
      const kind = classifyError(err);
      if (kind === 'rotated') rotation = err.update ? { kind: 'keyring', update: err.update } : { kind: 'key', rotation: err.rotation };
      if (kind === 'rotated' || kind === 'mismatch' || kind === 'paused' || kind === 'auth') {
        // Wymaga działania użytkowniczki (hasło, dołączenie, odblokowanie, poprawka ustawień) — bez dalszych prób
        // według harmonogramu; wznowienie przez start().
        active = false;
        clearTimers();
        await closeSession();
      }
      emit({ state: kind, error: kind === 'error' ? { name: err?.name, message: String(err?.message ?? err) } : null });
    }
  }

  /** Cykl teraz albo — gdy jakiś trwa — jeszcze jeden zaraz po nim. */
  function cycle() {
    if (!active) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do {
          again = false;
          await runCycle();
        } while (again && active);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    get status() { return status; },

    /** Start (po odblokowaniu albo po zapisaniu ustawień): sesja, połączenie, pierwszy cykl, harmonogram. */
    async start() {
      const settings = await store.getSyncSettings();
      if (!settings.configured || settings.needsPassword) {
        emit({ state: 'off', error: settings.needsPassword ? { name: 'NeedsPassword', message: 'Wpisz ponownie hasło konta na serwerze.' } : null });
        return status;
      }
      clearTimers();
      await closeSession();
      try {
        const PouchDB = await loadPouch();
        session = await store.openSync({ PouchDB });
        remote = openRemote ? await openRemote(PouchDB) : await store.openSyncRemote({ PouchDB });
      } catch (err) {
        await closeSession();
        emit({ state: classifyError(err), error: { name: err?.name, message: String(err?.message ?? err) } });
        return status;
      }
      active = true;
      rotation = null;
      interval = timers.setInterval(() => { if (isVisible()) cycle(); }, intervalMs);
      await cycle();
      return status;
    },

    /** Zatrzymanie (blokada, wyłączenie synchronizacji): bez dalszych cykli; trwający kończy się błędem sesji. */
    async stop({ state = 'paused' } = {}) {
      active = false;
      clearTimers();
      await closeSession();
      emit({ state });
    },

    /** Zmiana w magazynie: cykl za kilka sekund (kolejne zmiany w tym czasie odsuwają go). */
    notifyChange() {
      if (!active) return;
      if (debounce) timers.clearTimeout(debounce);
      debounce = timers.setTimeout(() => { debounce = null; cycle(); }, debounceMs);
    },

    /** „Synchronizuj teraz”. */
    syncNow() {
      if (debounce) { timers.clearTimeout(debounce); debounce = null; }
      return cycle();
    },

    /** Powrót aplikacji na ekran — cykl, jeśli synchronizacja działa. */
    onVisible() { if (active) cycle(); },

    /**
     * Wersje rekordu w konflikcie (6B.4b) — z bieżącej sesji. Bez działającej synchronizacji porównanie jest
     * niedostępne (dane wersji są tylko w lokalnej bazie kopert, otwieranej przez sesję).
     */
    async conflictVersions(type, id) {
      if (!session) throw new Error('Synchronizacja nie działa — porównanie wersji będzie dostępne po jej wznowieniu.');
      return session.conflictVersions(type, id);
    },

    /**
     * Wybór wersji (6B.4b): zostaje `rev`, pozostałe znikają; potem cykl, żeby wybór dotarł do innych urządzeń, i nowa
     * lista konfliktów. ConflictChangedError / SyncDataError — dla interfejsu (odśwież porównanie / reguły danych).
     */
    async resolveConflict(type, id, rev) {
      if (!session) throw new Error('Synchronizacja nie działa — wybór wersji będzie możliwy po jej wznowieniu.');
      const res = await session.resolveConflict(type, id, rev);
      const conflictList = await session.listConflicts();
      emit({ conflicts: conflictList.length, conflictList });
      cycle();
      return res;
    },

    /** Czy czeka zmiana klucza z innego urządzenia (stan 'rotated'). */
    get pendingRotation() { return rotation; },

    /** Przyjęcie zmiany hasła/kodu z innego urządzenia (sekret NOWY), potem wznowienie synchronizacji. */
    async acceptRotation(secret) {
      if (!rotation) throw new Error('Nie ma zmiany klucza do przyjęcia.');
      if (rotation.kind === 'keyring') await store.acceptKeyringUpdate(rotation.update, secret);
      else await store.acceptRotation(rotation.rotation, secret);
      rotation = null;
      return this.start();
    },
  };
}
