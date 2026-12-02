// Synchronizacja w aplikacji — logika (etap 6B.5a): ustawienia w magazynie, połączenie z serwerem, sterownik.
// Bez sieci: „serwer” to lokalna baza PouchDB, a połączenie HTTP sprawdzane na podstawionym PouchDB.
/* global PouchDB */
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, validateSyncUrl, SyncRequiresEncryptionError, LockedError,
} from '../app/src/store.js';
import { parseBackup } from '../app/src/backup.js';
import { createSyncController, classifyError } from '../app/src/sync-controller.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';
const URL1 = 'https://dell.tail0000.ts.net/teraz';
const SETTINGS = { url: URL1, user: 'teraz-telefon', password: 'hasło konta serwera ąę' };

async function withStore(fn, { encrypted = true } = {}) {
  const name = `teraz-test-app-${crypto.randomUUID().slice(0, 8)}`;
  const store = await openStore({ name });
  if (encrypted) {
    await store.addReminder({ title: 'Sprawa' });
    await store.prepareEncryption(PW, FAST);
    await store.confirmEncryption();
  }
  try {
    await fn({ store, name });
  } finally {
    store.close();
    await deleteDatabase(name);
  }
}

/** Surowy wiersz `meta` z IndexedDB (to, co zostaje na dysku). */
function rawMeta(name, key) {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(name);
    rq.onerror = () => reject(rq.error);
    rq.onsuccess = () => {
      const db = rq.result;
      const g = db.transaction('meta').objectStore('meta').get(key);
      g.onsuccess = () => { resolve(g.result); db.close(); };
      g.onerror = () => { reject(g.error); db.close(); };
    };
  });
}

/** Podstawiony PouchDB: zapamiętuje opcje połączenia i pozwala wywołać jego `fetch`. */
function fakePouch() {
  const made = [];
  function FakePouch(url, opts) { made.push({ url, opts }); }
  FakePouch.fetch = async (u, o) => ({ u: String(u), o });
  return { FakePouch, made };
}
const basicOf = (headers) => new TextDecoder().decode(Uint8Array.from(atob(headers.get('Authorization').slice(6)), (c) => c.charCodeAt(0)));

test('synchronizacja (aplikacja): adres tylko https://<host>.ts.net/<baza>, bez danych logowania i portu', () => {
  assertEqual(validateSyncUrl('https://Dell.Tail0000.TS.NET/teraz/'), { ok: true, url: 'https://dell.tail0000.ts.net/teraz' });
  for (const bad of ['http://dell.tail0000.ts.net/teraz', 'https://evil.example/teraz', 'https://a:b@dell.tail0000.ts.net/teraz',
    'https://dell.tail0000.ts.net:5984/teraz', 'https://dell.tail0000.ts.net/', 'https://dell.tail0000.ts.net/teraz?x=1',
    'https://ts.net/teraz', 'nie adres']) {
    assert(!validateSyncUrl(bad).ok, bad);
  }
});

test('synchronizacja (aplikacja): ustawienia — hasło zaszyfrowane na dysku, nie wraca z magazynu, nie trafia do kopii', () => withStore(async ({ store, name }) => {
  const saved = await store.setSyncSettings(SETTINGS);
  assertEqual(saved, { url: URL1, user: 'teraz-telefon' });
  assertEqual(await store.getSyncSettings(), { configured: true, url: URL1, user: 'teraz-telefon', needsPassword: false });
  const raw = await rawMeta(name, 'sync');
  assert(!JSON.stringify(raw).includes('hasło konta'), 'hasło nie leży jawnie w IndexedDB');
  const backup = await store.exportEncryptedBackup();
  for (const leak of ['teraz-telefon', 'tail0000', raw.pass.ct]) assert(!backup.text.includes(leak), `kopia zawiera: ${leak}`);
  let err = null;
  try { await store.setSyncSettings({ ...SETTINGS, url: 'https://evil.example/teraz' }); } catch (e) { err = e; }
  assert(err instanceof TypeError, 'zły adres odrzucony');
  await store.clearSyncSettings();
  assertEqual((await store.getSyncSettings()).configured, false);
}));

test('synchronizacja (aplikacja): bez szyfrowania nie da się ustawić synchronizacji', () => withStore(async ({ store }) => {
  let err = null;
  try { await store.setSyncSettings(SETTINGS); } catch (e) { err = e; }
  assert(err instanceof SyncRequiresEncryptionError, `${err?.name}`);
}, { encrypted: false }));

test('synchronizacja (aplikacja): połączenie — nagłówek Authorization, bez ciasteczek, tylko zapisany adres, nic po blokadzie', () => withStore(async ({ store }) => {
  await store.setSyncSettings(SETTINGS);
  const { FakePouch, made } = fakePouch();
  await store.openSyncRemote({ PouchDB: FakePouch });
  assertEqual(made[0].url, URL1, 'adres bez danych logowania');
  const res = await made[0].opts.fetch(`${URL1}/_changes?since=0`, { headers: new Headers({ Accept: 'application/json' }) });
  assertEqual(basicOf(res.o.headers), 'teraz-telefon:hasło konta serwera ąę');
  assertEqual([res.o.credentials, res.o.headers.get('Accept')], ['omit', 'application/json']);
  let err = null;
  try { await made[0].opts.fetch('https://inny.tail0000.ts.net/teraz/_changes', {}); } catch (e) { err = e; }
  assert(err instanceof TypeError, 'inny adres odrzucony');
  let err2 = null;
  try { await made[0].opts.fetch(`${URL1}2/x`, {}); } catch (e) { err2 = e; }
  assert(err2 instanceof TypeError, 'adres z tym samym początkiem odrzucony');
  store.lock();
  let err3 = null;
  try { await made[0].opts.fetch(`${URL1}/_changes`, {}); } catch (e) { err3 = e; }
  assert(err3 instanceof LockedError, `po blokadzie: ${err3?.name}`);
}));

test('synchronizacja (aplikacja): wymiana klucza i dołączenie przenoszą hasło konta; wyłączenie szyfrowania je usuwa', () => withStore(async ({ store }) => {
  await store.setSyncSettings(SETTINGS);
  await store.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await store.confirmRekey();
  assertEqual((await store.getSyncSettings()).needsPassword, false, 'po wymianie klucza');
  const { FakePouch, made } = fakePouch();
  await store.openSyncRemote({ PouchDB: FakePouch });
  assertEqual(basicOf((await made[0].opts.fetch(`${URL1}/`, {})).o.headers), 'teraz-telefon:hasło konta serwera ąę');

  // Dołączenie do klucza z kopii innego urządzenia.
  const otherName = `teraz-test-app-o-${crypto.randomUUID().slice(0, 8)}`;
  const other = await openStore({ name: otherName });
  try {
    await other.addReminder({ title: 'Z komputera' });
    await other.prepareEncryption('hasło komputera 2026', FAST);
    await other.confirmEncryption();
    const env = parseBackup((await other.exportEncryptedBackup()).text).envelope;
    await store.adoptBackup(env, { password: 'hasło komputera 2026' }, { currentPassword: 'nowe hasło 2026' });
  } finally {
    other.close();
    await deleteDatabase(otherName);
  }
  assertEqual((await store.getSyncSettings()).needsPassword, false, 'po dołączeniu');
  await store.openSyncRemote({ PouchDB: FakePouch });
  assertEqual(basicOf((await made[1].opts.fetch(`${URL1}/`, {})).o.headers), 'teraz-telefon:hasło konta serwera ąę');

  await store.disableEncryption('hasło komputera 2026');
  assertEqual((await store.getSyncSettings()).configured, false, 'bez szyfrowania — bez synchronizacji');
}));

test('synchronizacja (aplikacja): rodzaje błędów połączenia', () => {
  assertEqual(classifyError({ name: 'unauthorized', status: 401 }), 'auth');
  assertEqual(classifyError({ name: 'forbidden', status: 403 }), 'auth');
  assertEqual(classifyError(Object.assign(new Error('NetworkError when attempting to fetch resource.'))), 'offline');
  assertEqual(classifyError(new TypeError('Failed to fetch')), 'offline');
  assertEqual(classifyError({ name: 'SyncSessionClosedError', message: 'x' }), 'paused');
  assertEqual(classifyError({ name: 'KeyRotatedError' }), 'rotated');
  assertEqual(classifyError({ name: 'KeyMismatchError' }), 'mismatch');
  assertEqual(classifyError({ name: 'Error', status: 500, message: 'x' }), 'error');
});

/** Ręczne zegary: zadania uruchamiane jawnie w teście. */
function fakeTimers() {
  let id = 0;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    setTimeout: (fn) => { timeouts.set(++id, fn); return id; },
    clearTimeout: (t) => timeouts.delete(t),
    setInterval: (fn) => { intervals.set(++id, fn); return id; },
    clearInterval: (t) => intervals.delete(t),
    fireTimeouts: async () => { const fns = [...timeouts.values()]; timeouts.clear(); for (const f of fns) await f(); },
    fireIntervals: async () => { for (const f of intervals.values()) await f(); },
    get pending() { return { timeouts: timeouts.size, intervals: intervals.size }; },
  };
}

test('synchronizacja (aplikacja): sterownik — start, zmiana z opóźnieniem, co 5 minut, „teraz”, stop', () => withStore(async ({ store }) => {
  await store.setSyncSettings(SETTINGS);
  const server = new PouchDB(`teraz-test-app-s-${crypto.randomUUID().slice(0, 8)}`);
  const timers = fakeTimers();
  const states = [];
  let visible = true;
  const c = createSyncController({
    store, timers, loadPouch: async () => PouchDB, openRemote: async () => server,
    onStatus: (s) => states.push(s.state), isVisible: () => visible,
  });
  try {
    await c.start();
    assertEqual(c.status.state, 'ok', JSON.stringify(c.status.error));
    assert(c.status.lastSync instanceof Date);
    const before = (await server.allDocs()).rows.length;
    await store.addReminder({ title: 'Nowa' });
    c.notifyChange();
    c.notifyChange(); // kolejna zmiana odsuwa cykl, a nie dokłada drugi
    assertEqual(timers.pending.timeouts, 1);
    await timers.fireTimeouts();
    await c.syncNow();
    assert((await server.allDocs()).rows.length > before, 'zmiana dotarła na serwer');
    const n = states.length;
    visible = false;
    await timers.fireIntervals();
    assertEqual(states.length, n, 'ukryta aplikacja — bez cyklu co 5 minut');
    visible = true;
    await timers.fireIntervals();
    await c.syncNow();
    assert(states.length > n, 'widoczna — cykl');
    await c.stop();
    assertEqual([c.status.state, timers.pending.intervals], ['paused', 0]);
    c.notifyChange();
    assertEqual(timers.pending.timeouts, 0, 'po zatrzymaniu zmiana nic nie planuje');
  } finally {
    await c.stop();
    await server.destroy();
  }
}));

test('synchronizacja (aplikacja): sterownik — blokada w trakcie zatrzymuje, zły login bez ponawiania', () => withStore(async ({ store }) => {
  await store.setSyncSettings(SETTINGS);
  const server = new PouchDB(`teraz-test-app-s2-${crypto.randomUUID().slice(0, 8)}`);
  const timers = fakeTimers();
  const c = createSyncController({ store, timers, loadPouch: async () => PouchDB, openRemote: async () => server });
  try {
    await c.start();
    store.lock();
    await c.syncNow();
    assertEqual(c.status.state, 'paused', 'po blokadzie');
    assertEqual(timers.pending.intervals, 0, 'harmonogram zatrzymany');
    await store.unlock(PW);
    // Serwer odpowiada 401 na każde żądanie (jak CouchDB przy złym haśle).
    const failing = new PouchDB(URL1, { skip_setup: true, fetch: async () => new Response(
      JSON.stringify({ error: 'unauthorized', reason: 'Name or password is incorrect.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    ) });
    const c2 = createSyncController({ store, timers, loadPouch: async () => PouchDB, openRemote: async () => failing });
    await c2.start();
    assertEqual(c2.status.state, 'auth');
    assertEqual(timers.pending.intervals, 0, 'bez ponawiania przy złym loginie');
    await c2.stop();
  } finally {
    await c.stop();
    await server.destroy();
  }
}));

// --- Przegląd Codex 0343077..b5e4a2a (uwagi 1, 2) ---------------------------------------------------------------

test('synchronizacja (aplikacja): wyłączenie albo zmiana ustawień w innej karcie kończy sesję i połączenie tej karty (uwaga 1)', () => withStore(async ({ store, name }) => {
  await store.setSyncSettings(SETTINGS);
  const tab2 = await openStore({ name });
  const server = new PouchDB(`teraz-test-app-t-${crypto.randomUUID().slice(0, 8)}`);
  const sessions = [];
  try {
    await tab2.unlock(PW);
    const { FakePouch, made } = fakePouch();
    await store.openSyncRemote({ PouchDB: FakePouch });
    const s1 = await store.openSync({ PouchDB });
    sessions.push(s1);
    await s1.cycle(server);
    await tab2.clearSyncSettings(); // „Wyłącz synchronizację” w drugiej karcie
    let e1 = null;
    try { await s1.cycle(server); } catch (e) { e1 = e; }
    assertEqual(e1?.name, 'SyncSessionClosedError', 'sesja tej karty zakończona');
    let e2 = null;
    try { await made[0].opts.fetch(`${URL1}/_changes`, {}); } catch (e) { e2 = e; }
    assertEqual(e2?.name, 'SyncSessionClosedError', 'połączenie tej karty nic nie wysyła');
    // Zmiana konta w drugiej karcie — tak samo.
    await tab2.setSyncSettings(SETTINGS);
    const s2 = await store.openSync({ PouchDB });
    sessions.push(s2);
    await s2.cycle(server);
    await tab2.setSyncSettings({ ...SETTINGS, user: 'inne-konto' });
    let e3 = null;
    try { await s2.cycle(server); } catch (e) { e3 = e; }
    assertEqual(e3?.name, 'SyncSessionClosedError', 'po zmianie konta w innej karcie');
  } finally {
    for (const s of sessions) await s.destroy().catch(() => {});
    tab2.close();
    await server.destroy();
  }
}));

test('synchronizacja (aplikacja): wyłączenie synchronizacji w trakcie wymiany klucza nie zostaje cofnięte (uwaga 2)', async () => {
  const name = `teraz-test-app-r-${crypto.randomUUID().slice(0, 8)}`;
  let fire = false;
  let pending = null;
  let store = null;
  store = await openStore({
    name,
    testHooks: {
      pause: async (point) => {
        if (point !== 'rekeyBeforeCommit' || !fire) return;
        fire = false;
        pending = store.clearSyncSettings(); // między przepakowaniem hasła konta a zapisem nowego pęku
        await new Promise((r) => setTimeout(r, 50));
      },
    },
  });
  try {
    await store.addReminder({ title: 'Sprawa' });
    await store.prepareEncryption(PW, FAST);
    await store.confirmEncryption();
    await store.setSyncSettings(SETTINGS);
    await store.prepareRekey(PW, 'nowe hasło 2026', FAST);
    fire = true;
    await store.confirmRekey();
    await pending;
    assertEqual((await store.getSyncSettings()).configured, false, 'wyłączenie nie zostało nadpisane przepakowaniem');
  } finally {
    store.close();
    await deleteDatabase(name);
  }
});

/** Zapis surowego wiersza `meta` (symulacja danych ze starszej wersji aplikacji). */
function putRawMeta(name, row) {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(name);
    rq.onerror = () => reject(rq.error);
    rq.onsuccess = () => {
      const db = rq.result;
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(row);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

test('synchronizacja (aplikacja): ustawienia ze starszej wersji (bez tokenu) usunięte w innej karcie — sesja i połączenie zamknięte', () => withStore(async ({ store, name }) => {
  await store.setSyncSettings(SETTINGS);
  const raw = await rawMeta(name, 'sync');
  delete raw.token;
  await putRawMeta(name, raw);
  const tab2 = await openStore({ name });
  const server = new PouchDB(`teraz-test-app-l-${crypto.randomUUID().slice(0, 8)}`);
  let s1 = null;
  try {
    await tab2.unlock(PW);
    const { FakePouch, made } = fakePouch();
    await store.openSyncRemote({ PouchDB: FakePouch });
    s1 = await store.openSync({ PouchDB });
    await s1.cycle(server);
    await tab2.clearSyncSettings();
    let e1 = null;
    try { await s1.cycle(server); } catch (e) { e1 = e; }
    assertEqual(e1?.name, 'SyncSessionClosedError', 'sesja');
    let e2 = null;
    try { await made[0].opts.fetch(`${URL1}/_changes`, {}); } catch (e) { e2 = e; }
    assertEqual(e2?.name, 'SyncSessionClosedError', 'połączenie');
  } finally {
    await s1?.destroy().catch(() => {});
    tab2.close();
    await server.destroy();
  }
}));
