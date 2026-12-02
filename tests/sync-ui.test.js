// Panel „Synchronizacja” (etap 6B.5b) z prawdziwym magazynem i DOM. „Serwer” to lokalna baza PouchDB (openRemote),
// więc bez sieci; adres w ustawieniach jest prawdziwy w formie, ale nie jest używany.
/* global PouchDB */
import { test, assert, assertEqual } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';
import { parseBackup } from '../app/src/backup.js';
import { wireSyncPanel, describeSyncStatus, syncStatusLevel } from '../app/src/sync-ui.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(check, what) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await wait(10);
  }
  throw new Error(`Nie doczekano się: ${what}`);
}
const noTimers = { setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} };

async function withPanel(fn, { encrypted = true, deps = {} } = {}) {
  const tag = crypto.randomUUID().slice(0, 8);
  const name = `teraz-test-ui-${tag}`;
  const store = await openStore({ name });
  await store.addReminder({ title: 'Sprawa' });
  if (encrypted) {
    window.__uiTestCode = (await store.prepareEncryption(PW, FAST)).recoveryCode; // kod tego klucza (test odzyskania)
    await store.confirmEncryption();
  }
  const server = new PouchDB(`teraz-test-ui-s-${tag}`);
  const root = document.createElement('div');
  root.hidden = true;
  document.body.append(root);
  const toasts = [];
  let remoteChanges = 0;
  const ui = wireSyncPanel({
    store, root, toast: (m) => toasts.push(m), onRemoteChanges: () => { remoteChanges++; },
    loadPouch: async () => PouchDB, timers: noTimers, isVisible: () => true, openRemote: async () => server, ...deps,
  });
  const button = (label) => [...root.querySelectorAll('button')].find((b) => b.textContent === label);
  const click = (label) => { const b = button(label); if (!b) throw new Error(`Brak przycisku: ${label}`); b.click(); };
  try {
    await fn({ store, root, ui, server, toasts, button, click, name, tag, remoteChanges: () => remoteChanges });
  } finally {
    await ui.stop().catch(() => {});
    root.remove();
    store.close();
    await server.destroy();
    await deleteDatabase(name);
  }
}

/** Wypełnia formularz ustawień i zapisuje. */
async function fillAndSave(root, { url = 'https://dell.tail0000.ts.net/teraz', user = 'teraz-telefon', password = 'hasło konta 123' } = {}) {
  const [u, n, p] = root.querySelectorAll('form input');
  u.value = url;
  n.value = user;
  p.value = password;
  root.querySelector('form').requestSubmit();
}

test('panel synchronizacji: bez szyfrowania — tylko wyjaśnienie, bez formularza', () => withPanel(async ({ root, ui }) => {
  await ui.refresh();
  await until(() => root.textContent.includes('wymaga włączonego szyfrowania'), 'wyjaśnienie');
  assertEqual(root.querySelectorAll('input').length, 0);
}, { encrypted: false }));

test('panel synchronizacji: zły adres — błąd przy polu adresu, nic nie zapisane', () => withPanel(async ({ root, ui, store }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root, { url: 'https://evil.example/teraz' });
  await until(() => root.querySelector('.sec-error:not([hidden])'), 'błąd');
  assert(root.querySelector('.sec-error:not([hidden])').textContent.includes('Tailscale'), 'komunikat o sieci Tailscale');
  assertEqual((await store.getSyncSettings()).configured, false);
}));

test('panel synchronizacji: zapis i połączenie — stan, serwer, konto; hasło nigdzie na ekranie', () => withPanel(async ({ root, ui, server, toasts }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), `stan po zapisie: ${root.textContent}`);
  assert(root.textContent.includes('https://dell.tail0000.ts.net/teraz') && root.textContent.includes('teraz-telefon'));
  assert(!root.innerHTML.includes('hasło konta 123'), 'hasło nie jest na ekranie');
  assert(toasts.some((t) => t.includes('Łączę')), 'komunikat');
  assert((await server.allDocs()).rows.length >= 2, 'sprawa i pęk kluczy na serwerze');
}));

test('panel synchronizacji: zmiany z innego urządzenia odświeżają widok; blokada czyści panel', () => withPanel(async ({ root, ui, store, server, tag, remoteChanges }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), 'pierwsza synchronizacja');
  // Drugie urządzenie (dołączone do tego klucza) dodaje sprawę przez ten sam „serwer”.
  const otherName = `teraz-test-ui-b-${tag}`;
  const other = await openStore({ name: otherName });
  try {
    await other.adoptBackup(parseBackup((await store.exportEncryptedBackup()).text).envelope, { password: PW });
    const sB = await other.openSync({ PouchDB });
    await other.addReminder({ title: 'Z telefonu' });
    await sB.cycle(server);
    await sB.destroy();
  } finally {
    other.close();
    await deleteDatabase(otherName);
  }
  await ui.controller.syncNow();
  await until(() => remoteChanges() > 0, 'odświeżenie po zmianach z serwera');
  assert((await store.listReminders()).some((r) => r.title === 'Z telefonu'));
  await ui.stop();
  assertEqual(root.children.length, 0, 'po blokadzie panel pusty');
  assertEqual(ui.controller.status.state, 'locked');
}));

test('panel synchronizacji: wyłączenie — ustawienia znikają, dane zostają', () => withPanel(async ({ root, ui, store, click }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), 'synchronizacja');
  click('Wyłącz synchronizację');
  await until(async () => !(await store.getSyncSettings()).configured, 'ustawienia usunięte');
  await until(() => root.querySelector('form'), 'znów formularz');
  assertEqual((await store.listReminders()).length, 1, 'dane zostają');
}));

test('panel synchronizacji: zmiana hasła na innym urządzeniu — prośba o nowe hasło, złe odrzucone, dobre przyjęte', () => withPanel(async ({ root, ui, store, server, tag }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), 'synchronizacja');
  // Komputer (dołączony do tego klucza) zmienia hasło i publikuje nowy pęk.
  const otherName = `teraz-test-ui-c-${tag}`;
  const other = await openStore({ name: otherName });
  try {
    await other.adoptBackup(parseBackup((await store.exportEncryptedBackup()).text).envelope, { password: PW });
    await other.prepareRekey(PW, 'nowe hasło wspólne 2026', FAST);
    await other.confirmRekey();
    const s = await other.openSync({ PouchDB });
    await s.cycle(server);
    await s.destroy();
  } finally {
    other.close();
    await deleteDatabase(otherName);
  }
  await ui.controller.syncNow();
  await until(() => root.textContent.includes('zmieniono na innym urządzeniu'), 'prośba o nowe hasło');
  const input = () => root.querySelector('form input');
  input().value = 'nie to hasło 2026';
  root.querySelector('form').requestSubmit();
  await until(() => root.querySelector('.sec-error:not([hidden])'), 'błąd złego hasła');
  input().value = 'nowe hasło wspólne 2026';
  root.querySelector('form').requestSubmit();
  await until(() => root.textContent.includes('Zsynchronizowano o'), `po przyjęciu: ${root.textContent}`);
  store.lock();
  await store.unlock('nowe hasło wspólne 2026');
}));

test('panel synchronizacji: odzyskanie kodem na innym urządzeniu — prośba o nowe hasło, przyjęte bez przeszyfrowania', () => withPanel(async ({ root, ui, store, server, tag }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), 'synchronizacja');
  // Komputer dołączony do tego klucza zapomina hasło i odzyskuje dostęp kodem (kod wspólny — z dołączenia).
  const otherName = `teraz-test-ui-r-${tag}`;
  const other = await openStore({ name: otherName });
  try {
    await other.adoptBackup(parseBackup((await store.exportEncryptedBackup()).text).envelope, { password: PW });
    other.lock();
    await other.recoverWithCode(window.__uiTestCode, 'hasło po odzyskaniu 2026', FAST);
    const s = await other.openSync({ PouchDB });
    await s.cycle(server);
    await s.destroy();
  } finally {
    other.close();
    await deleteDatabase(otherName);
  }
  await ui.controller.syncNow();
  await until(() => root.textContent.includes('zmieniono na innym urządzeniu'), 'prośba o nowe hasło');
  root.querySelector('form input').value = 'hasło po odzyskaniu 2026';
  root.querySelector('form').requestSubmit();
  await until(() => root.textContent.includes('Zsynchronizowano o'), `po przyjęciu: ${root.textContent}`);
  store.lock();
  await store.unlock('hasło po odzyskaniu 2026');
}));

test('panel synchronizacji: blokada czyści panel od razu, nawet gdy zatrzymanie synchronizacji wisi (uwaga 4)', () => withPanel(async ({ root, ui }) => {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  root.querySelector('form input[type="password"]').value = 'wpisane hasło konta';
  let release;
  const realStop = ui.controller.stop;
  ui.controller.stop = () => new Promise((r) => { release = r; }); // np. długie zamykanie PouchDB
  try {
    const stopping = ui.stop();
    assertEqual(root.children.length, 0, 'panel pusty natychmiast, przed końcem zatrzymania');
    assert(!root.innerHTML.includes('wpisane hasło konta'));
    release();
    await stopping;
  } finally {
    ui.controller.stop = realStop;
  }
}));

test('panel synchronizacji: dwie wersje sprawy — lista, porównanie, wybór starszej; konflikt znika (6B.4b)', () => {
  const seen = [];
  return withPanel(async ({ root, ui, store, server, tag, click }) => {
    await ui.refresh();
    await until(() => root.querySelector('form'), 'formularz');
    await fillAndSave(root);
    await until(() => root.textContent.includes('Zsynchronizowano o'), 'synchronizacja');
    const r = (await store.listReminders())[0];
    // Drugie urządzenie zmienia tę samą sprawę inaczej, zanim obie strony się zsynchronizują.
    const otherName = `teraz-test-ui-k-${tag}`;
    const other = await openStore({ name: otherName });
    try {
      await other.adoptBackup(parseBackup((await store.exportEncryptedBackup()).text).envelope, { password: PW });
      const s = await other.openSync({ PouchDB });
      await s.cycle(server);
      await other.editReminder(r.id, { title: 'Sprawa — telefon (nowsza)', notes: null }, { now: new Date('2026-11-28T12:00:00.000Z') });
      await store.editReminder(r.id, { title: 'Sprawa — komputer', notes: null }, { now: new Date('2026-11-28T11:00:00.000Z') });
      await s.cycle(server);
      await s.destroy();
    } finally {
      other.close();
      await deleteDatabase(otherName);
    }
    await ui.controller.syncNow();
    await until(() => root.textContent.includes('Sprawy z dwiema wersjami do wyboru: 1'), `konflikt w panelu: ${root.textContent}`);
    assert(seen.some((list) => list.some((c) => c.id === r.id)), 'aplikacja dostaje listę konfliktów');
    assertEqual((await store.getReminder(r.id)).title, 'Sprawa — telefon (nowsza)', 'pokazana nowsza');
    click('Pokaż');
    await until(() => root.textContent.includes('Sprawa testowa'), 'etykieta sprawy');
    click('Porównaj');
    await until(() => root.querySelectorAll('.conflict-version').length === 2, 'porównanie');
    const older = [...root.querySelectorAll('.conflict-version')].find((c) => c.textContent.includes('Sprawa — komputer'));
    assert(!older.textContent.includes('teraz widoczna'));
    older.querySelector('button').click();
    await until(async () => (await store.getReminder(r.id)).title === 'Sprawa — komputer', 'wybrana starsza wersja');
    await until(() => !root.textContent.includes('dwiema wersjami'), 'konflikt zniknął z panelu');
    assertEqual(seen.at(-1), [], 'aplikacja dostaje pustą listę');
  }, { deps: {
    onConflicts: (list) => seen.push(list),
    labelFor: () => 'Sprawa testowa',
    shownRecord: async () => undefined,
  } });
});

/**
 * Konflikt „na żywo”: panel połączony z serwerem, drugie urządzenie (dołączone) i ta sama sprawa zmieniona na obu.
 * Zwraca sprawę i drugie urządzenie (do dalszych zmian); sprzątanie: `close()`.
 */
async function liveConflict({ root, ui, store, server, tag }) {
  await ui.refresh();
  await until(() => root.querySelector('form'), 'formularz');
  await fillAndSave(root);
  await until(() => root.textContent.includes('Zsynchronizowano o'), 'synchronizacja');
  const r = (await store.listReminders())[0];
  const otherName = `teraz-test-ui-x-${tag}`;
  const other = await openStore({ name: otherName });
  await other.adoptBackup(parseBackup((await store.exportEncryptedBackup()).text).envelope, { password: PW });
  const s = await other.openSync({ PouchDB });
  await s.cycle(server);
  await other.editReminder(r.id, { title: 'Wersja z telefonu', notes: null }, { now: new Date('2026-11-28T12:00:00.000Z') });
  await store.editReminder(r.id, { title: 'Wersja z komputera', notes: null }, { now: new Date('2026-11-28T11:00:00.000Z') });
  await s.cycle(server);
  await ui.controller.syncNow();
  await until(() => ui.controller.status.conflicts === 1, 'konflikt');
  return {
    r, other, s,
    close: async () => { await s.destroy().catch(() => {}); other.close(); await deleteDatabase(otherName); },
  };
}

test('panel synchronizacji: blokada usuwa otwarte porównanie z ekranu i z DOM (uwaga 1)', () => withPanel(async (ctx) => {
  const live = await liveConflict(ctx);
  const box = document.createElement('div');
  box.id = 'detail-conflict';
  document.body.append(box);
  try {
    ctx.ui.detailConflict(box, live.r.id, true);
    box.querySelector('button').click(); // „Porównaj wersje”
    await until(() => box.querySelectorAll('.conflict-version').length === 2, 'porównanie w szczegółach');
    assert(document.body.textContent.includes('Wersja z komputera'));
    await ctx.ui.stop();
    assert(!document.body.textContent.includes('Wersja z komputera') && !document.body.textContent.includes('Wersja z telefonu'),
      'treść wersji zniknęła z DOM');
    assertEqual([box.hidden, box.children.length], [true, 0]);
  } finally {
    box.remove();
    await live.close();
  }
}));

test('panel synchronizacji: blokada w trakcie wczytywania wersji — wynik nie wraca na ekran (uwaga 1)', () => withPanel(async (ctx) => {
  const live = await liveConflict(ctx);
  const box = document.createElement('div');
  document.body.append(box);
  const real = ctx.ui.controller.conflictVersions;
  const ready = await real('reminder', live.r.id); // wersje już wczytane — oddane dopiero po blokadzie
  let release;
  ctx.ui.controller.conflictVersions = () => new Promise((res) => { release = () => res(ready); });
  try {
    const loading = ctx.ui.compareInto(box, 'reminder', live.r.id);
    await until(() => release, 'wczytywanie rozpoczęte');
    await ctx.ui.stop();
    release();
    await loading;
    assertEqual(box.children.length, 0, 'nic nie wróciło');
    assert(!document.body.textContent.includes('Wersja z komputera'));
  } finally {
    ctx.ui.controller.conflictVersions = real;
    box.remove();
    await live.close();
  }
}));

test('panel synchronizacji: nieaktualny przycisk wyboru — nic nie usunięte, porównanie odświeżone i ogłoszone; fokus', () => withPanel(async (ctx) => {
  const live = await liveConflict(ctx);
  const box = document.createElement('div');
  document.body.append(box);
  try {
    await ctx.ui.compareInto(box, 'reminder', live.r.id);
    assert(document.activeElement?.classList.contains('conflict-heading'), 'fokus na nagłówku porównania');
    const stale = [...box.querySelectorAll('.conflict-version')].find((c) => c.textContent.includes('Wersja z telefonu'))
      .querySelector('button');
    // Telefon zmienia swoją wersję jeszcze raz; komputer odbiera nową wersję, zanim użytkowniczka kliknie.
    await live.other.editReminder(live.r.id, { title: 'Telefon — jeszcze nowsza', notes: null }, { now: new Date('2026-11-28T13:00:00.000Z') });
    await live.s.cycle(ctx.server);
    await ctx.ui.controller.syncNow();
    stale.click();
    await until(() => box.querySelector('[role="alert"]'), 'komunikat o zmianie');
    assert(box.querySelector('[role="alert"]').textContent.includes('odświeżone'));
    assert(document.activeElement === box.querySelector('[role="alert"]'), 'fokus na komunikacie'); // tożsamość elementu
    const titles = (await ctx.ui.controller.conflictVersions('reminder', live.r.id)).map((v) => v.record?.title).sort();
    assertEqual(titles, ['Telefon — jeszcze nowsza', 'Wersja z komputera'], 'obie aktualne wersje zostały');
    assert(box.textContent.includes('Telefon — jeszcze nowsza'), 'porównanie pokazuje aktualne wersje');
  } finally {
    box.remove();
    await live.close();
  }
}));

test('panel synchronizacji: ramka w szczegółach — tylko dla sprawy z dwiema wersjami', () => withPanel(async ({ ui }) => {
  const box = document.createElement('div');
  ui.detailConflict(box, 'r1', true);
  assert(!box.hidden && box.textContent.includes('dwie wersje') && box.querySelector('button'));
  ui.detailConflict(box, 'r1', false);
  assertEqual([box.hidden, box.children.length], [true, 0]);
}));

test('panel synchronizacji: opisy stanów', () => {
  const at = new Date('2026-11-28T14:05:00');
  assert(describeSyncStatus({ state: 'ok', lastSync: at }).includes('14:05'));
  assert(describeSyncStatus({ state: 'auth' }).includes('nazwę konta albo hasło'));
  assert(describeSyncStatus({ state: 'mismatch' }).includes('zaszyfrowanej kopii'));
  assert(describeSyncStatus({ state: 'offline', lastSync: null }).includes('Brak połączenia'));
  assertEqual(describeSyncStatus({ state: 'off' }), 'Synchronizacja wyłączona.');
  assertEqual(['auth', 'mismatch', 'error', 'offline', 'rotated', 'paused', 'ok', 'syncing', 'off'].map(syncStatusLevel),
    ['error', 'error', 'error', 'warn', 'warn', 'warn', null, null, null], 'kolory: czerwony / bursztynowy / zwykły');
});
