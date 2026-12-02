// Panel „Synchronizacja” (etap 6B.5b, docs/projekt-synchronizacja.md, „6B.5”). Ustawienia (adres serwera, konto
// urządzenia, hasło), stan, „Synchronizuj teraz”, przyjęcie zmiany hasła z innego urządzenia. Logika: sync-controller.js.
//
// PouchDB jest ładowany dopiero przy pierwszym starcie synchronizacji (bez niej aplikacja nic nie traci).

import { field, hideSecrets } from './security-ui.js';
import { createSyncController } from './sync-controller.js';
import { renderCompare, resolveErrorText } from './conflict-ui.js';

const POUCH_SRC = 'vendor/pouchdb-9.0.0.min.js';
let pouchPromise = null;

/** PouchDB (vendor, Apache-2.0) wczytany raz, na żądanie. */
export function loadPouchDB() {
  if (globalThis.PouchDB) return Promise.resolve(globalThis.PouchDB);
  pouchPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = POUCH_SRC;
    s.onload = () => resolve(globalThis.PouchDB);
    s.onerror = () => { pouchPromise = null; reject(new Error('Nie udało się wczytać modułu synchronizacji.')); };
    document.head.append(s);
  });
  return pouchPromise;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text, className, onClick) {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const time = (d) => d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });

/**
 * Waga stanu dla koloru (prośba z odbioru 28.11.2026 — komunikaty były słabo widoczne): 'error' = czerwony (wymaga
 * poprawki: zły login, inny klucz, błąd), 'warn' = bursztynowy (przejściowe albo czeka na decyzję), null = zwykły.
 */
export function syncStatusLevel(state) {
  if (state === 'auth' || state === 'mismatch' || state === 'error') return 'error';
  if (state === 'offline' || state === 'rotated' || state === 'paused') return 'warn';
  return null;
}

/** Zdanie o stanie synchronizacji (dla panelu i czytnika ekranu). */
export function describeSyncStatus(s) {
  switch (s.state) {
    case 'syncing': return 'Synchronizuję…';
    case 'ok': return `Zsynchronizowano o ${time(s.lastSync)}.`;
    case 'offline': return `Brak połączenia z serwerem — spróbuję ponownie.${s.lastSync ? ` Ostatnio: ${time(s.lastSync)}.` : ''}`;
    case 'auth': return 'Serwer odrzucił nazwę konta albo hasło. Popraw ustawienia.';
    case 'rotated': return 'Hasło albo kod zmieniono na innym urządzeniu. Wpisz nowe, żeby dalej synchronizować.';
    case 'mismatch': return 'Na serwerze jest inny klucz niż na tym urządzeniu. Synchronizacja wstrzymana — dołącz to '
      + 'urządzenie do klucza z zaszyfrowanej kopii („Importuj z pliku…”).';
    case 'paused': return 'Synchronizacja wstrzymana — klucz albo hasło zmieniło się na tym urządzeniu.';
    case 'locked': return 'Synchronizacja wstrzymana do odblokowania.';
    case 'error': return `Błąd synchronizacji: ${s.error?.message ?? 'nieznany'}`;
    default: return 'Synchronizacja wyłączona.';
  }
}

/**
 * @param {{store: object, toast: (msg: string) => void, onRemoteChanges: () => Promise<void>|void,
 *   root?: HTMLElement, loadPouch?: () => Promise<Function>, timers?: object, isVisible?: () => boolean,
 *   openRemote?: (PouchDB: Function) => Promise<object>, labelFor?: (type: string, id: string) => string,
 *   shownRecord?: (type: string, id: string) => Promise<object|null|undefined>, categoryName?: (id: string) => string|null,
 *   onConflicts?: (list: {type: string, id: string, damaged: boolean}[]) => void, onResolved?: () => Promise<void>|void}} deps
 *   openRemote tylko testy (lokalna baza jako „serwer”); pozostałe — konflikty (6B.4b)
 */
export function wireSyncPanel({
  store, toast, onRemoteChanges, root = document.querySelector('#sync-panel'), loadPouch = loadPouchDB,
  timers, isVisible = () => document.visibilityState === 'visible', openRemote,
  labelFor = (type) => type, shownRecord = async () => undefined, categoryName = () => null,
  onConflicts = () => {}, onResolved = () => {},
}) {
  let editing = false;
  let conflictsOpen = false; // lista spraw z dwiema wersjami rozwinięta w panelu
  let comparing = null; // `${type}:${id}` porównywany w panelu
  // Porównania pokazują odszyfrowaną treść: blokada czyści wszystkie miejsca, w których są (także ramkę w szczegółach),
  // a wynik wczytywania rozpoczętego przed blokadą niczego nie wstawia (Codex, przegląd adf8022..3490bc0, uwaga 1).
  let compareGen = 0;
  const compareTargets = new Set();
  let restartTimer = null;
  const controller = createSyncController({
    store, loadPouch, timers, isVisible, openRemote,
    onStatus: (s) => {
      if (s.state === 'ok' && ((s.result?.applied ?? 0) + (s.result?.removed ?? 0)) > 0) {
        Promise.resolve(onRemoteChanges?.()).catch(() => {});
      }
      try { onConflicts(s.conflictList ?? []); } catch { /* błąd widoku nie zatrzymuje synchronizacji */ }
      // Sesja zakończona przez zmianę klucza na TYM urządzeniu (nie blokada) — wznowienie za chwilę, nową sesją.
      if (s.state === 'paused' && !restartTimer) {
        restartTimer = setTimeout(async () => {
          restartTimer = null;
          const enc = await store.getEncryption().catch(() => null);
          if (enc && enc.state === 'on' && !enc.locked && !enc.screenLocked) controller.start();
        }, 1000);
      }
      render();
    },
  });

  async function render() {
    if (!root) return;
    for (const c of compareTargets) if (!c.isConnected) compareTargets.delete(c); // porównania z poprzedniego widoku
    let enc;
    let settings;
    try {
      enc = await store.getEncryption();
      settings = await store.getSyncSettings();
    } catch {
      root.replaceChildren(); // zablokowane — nic z ustawień na ekranie
      return;
    }
    const nodes = [];
    if (!enc.enabled || enc.state !== 'on') {
      nodes.push(el('p', 'sec-hint', 'Synchronizacja między urządzeniami wymaga włączonego szyfrowania (wyżej). '
        + 'Serwer dostaje wyłącznie zaszyfrowane dane.'));
      root.replaceChildren(...nodes);
      return;
    }
    if (!settings.configured || editing || settings.needsPassword) {
      nodes.push(settingsForm(settings));
      root.replaceChildren(...nodes);
      return;
    }
    const s = controller.status;
    const level = syncStatusLevel(s.state);
    const status = el('p', `sec-status${level ? ` is-${level}` : ''}`, describeSyncStatus(s));
    status.setAttribute('role', level === 'error' ? 'alert' : 'status');
    nodes.push(status);
    const details = el('ul', 'sec-list');
    details.append(el('li', null, `Serwer: ${settings.url}`), el('li', null, `Konto urządzenia: ${settings.user}`));
    if (s.conflicts) {
      const li = el('li', 'is-warn', `Sprawy z dwiema wersjami do wyboru: ${s.conflicts}. `);
      li.append(button(conflictsOpen ? 'Ukryj' : 'Pokaż', 'btn-secondary btn-small', () => {
        conflictsOpen = !conflictsOpen;
        if (!conflictsOpen) comparing = null;
        render();
      }));
      details.append(li);
    }
    if (s.held) details.append(el('li', 'is-warn', `Zmiany, których nie udało się wysłać: ${s.held} — spróbuję ponownie.`));
    if (s.warnings) details.append(el('li', 'is-warn', `Ostrzeżenia z serwera (uszkodzone albo usunięte koperty): ${s.warnings}.`));
    nodes.push(details);
    if (s.conflicts && conflictsOpen) nodes.push(conflictList(s.conflictList ?? []));
    if (s.state === 'rotated') nodes.push(rotationForm());
    const actions = el('div', 'data-actions');
    if (s.state !== 'rotated' && s.state !== 'mismatch') {
      actions.append(button('Synchronizuj teraz', 'btn-secondary', async () => {
        if (controller.status.state === 'off' || controller.status.state === 'auth' || controller.status.state === 'paused'
          || controller.status.state === 'error') await controller.start();
        else await controller.syncNow();
      }));
    }
    actions.append(
      button('Zmień ustawienia', 'btn-secondary', () => { editing = true; render(); }),
      button('Wyłącz synchronizację', 'btn-secondary', async () => {
        await controller.stop({ state: 'off' });
        await store.clearSyncSettings();
        toast('Synchronizacja wyłączona. Dane na tym urządzeniu zostają.');
        render();
      }),
    );
    nodes.push(actions);
    root.replaceChildren(...nodes);
  }

  /** Lista spraw z dwiema wersjami w panelu: etykieta i „Porównaj” (porównanie pod spodem). */
  function conflictList(list) {
    const ul = el('ul', 'conflict-list');
    for (const c of list) {
      const key = `${c.type}:${c.id}`;
      const li = el('li', null, labelFor(c.type, c.id) + (c.damaged ? ' (jedna wersja uszkodzona)' : ''));
      li.append(' ', button(comparing === key ? 'Zamknij porównanie' : 'Porównaj', 'btn-secondary btn-small', () => {
        comparing = comparing === key ? null : key;
        render();
      }));
      if (comparing === key) {
        const box = el('div', 'conflict-box');
        li.append(box);
        compareInto(box, c.type, c.id);
      }
      ul.append(li);
    }
    return ul;
  }

  /** Porównanie wersji w podanym miejscu (panel albo szczegóły sprawy) z wyborem jednej. */
  async function compareInto(container, type, id, { focus = true } = {}) {
    const gen = compareGen;
    compareTargets.add(container);
    container.replaceChildren(el('p', 'sec-hint', 'Wczytuję wersje…'));
    let versions;
    let shown;
    try {
      versions = await controller.conflictVersions(type, id);
      shown = await shownRecord(type, id);
    } catch (err) {
      if (gen !== compareGen) return;
      container.replaceChildren(el('p', 'sec-error', err?.message ?? String(err)));
      return;
    }
    if (gen !== compareGen) return; // blokada w trakcie wczytywania — nic nie wraca na ekran
    container.replaceChildren(renderCompare({
      type, versions, shown, categoryName,
      onChoose: async (rev) => {
        try {
          await controller.resolveConflict(type, id, rev);
          toast('Zostawiono wybraną wersję. Pozostałe znikną na wszystkich urządzeniach.');
          comparing = null;
          compareTargets.delete(container);
          await onResolved();
          render();
        } catch (err) {
          if (gen !== compareGen) return;
          await compareInto(container, type, id, { focus: false });
          if (gen !== compareGen) return;
          const msg = el('p', 'sec-error', resolveErrorText(err));
          msg.setAttribute('role', 'alert');
          msg.tabIndex = -1;
          container.prepend(msg);
          msg.focus();
        }
      },
    }));
    if (focus) container.querySelector('.conflict-heading')?.focus();
  }

  /**
   * Ramka „Ta sprawa ma dwie wersje” w szczegółach sprawy (6B.4b; przeniesiona z main.js, żeby dało się ją testować).
   * `has` = sprawa jest w konflikcie. Porównanie dopiero po „Porównaj wersje”.
   */
  function detailConflict(box, id, has) {
    if (!box) return;
    if (!has || !id) { box.hidden = true; box.replaceChildren(); box.dataset.id = ''; compareTargets.delete(box); return; }
    if (box.dataset.id === id && !box.hidden) return; // już pokazana (np. otwarte porównanie) — bez przebudowy
    box.dataset.id = id;
    box.hidden = false;
    compareTargets.add(box);
    const text = el('p', null, 'Ta sprawa ma dwie wersje z różnych urządzeń. Pokazana jest nowsza — druga czeka na Twój wybór.');
    const place = el('div');
    const btn = button('Porównaj wersje', 'btn-secondary', () => { btn.hidden = true; compareInto(place, 'reminder', id); });
    box.replaceChildren(text, btn, place);
  }

  /** Synchroniczne usunięcie wszystkich porównań z ekranu (blokada). */
  function clearCompares() {
    compareGen++;
    for (const c of compareTargets) {
      c.replaceChildren();
      if (c.dataset) c.dataset.id = '';
      if (c.id === 'detail-conflict') c.hidden = true;
    }
    compareTargets.clear();
    comparing = null;
  }

  function settingsForm(settings) {
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const intro = el('p', 'sec-hint', 'Serwer CouchDB w Twojej sieci Tailscale. Każde urządzenie ma własne konto. '
      + 'Hasło konta jest przechowywane zaszyfrowane i nie trafia do kopii zapasowych.');
    const url = field('Adres bazy na serwerze', { type: 'url', hint: 'np. https://dell.tail1234.ts.net/teraz' });
    url.input.value = settings.url ?? '';
    url.input.inputMode = 'url';
    const user = field('Nazwa konta tego urządzenia', { type: 'text', hint: 'np. teraz-telefon' });
    user.input.value = settings.user ?? '';
    const pass = field('Hasło konta na serwerze', settings.needsPassword
      ? { hint: 'Klucz danych się zmienił — wpisz hasło konta ponownie.' } : {});
    const actions = el('div', 'data-actions');
    const save = el('button', 'btn-primary', 'Zapisz i połącz');
    save.type = 'submit';
    actions.append(save);
    if (settings.configured && !settings.needsPassword) {
      actions.append(button('Anuluj', 'btn-secondary', () => { editing = false; pass.input.value = ''; render(); }));
    }
    form.append(intro, url.wrap, user.wrap, pass.wrap, actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      for (const f of [url, user, pass]) f.setError(null);
      save.disabled = true;
      try {
        await store.setSyncSettings({ url: url.input.value, user: user.input.value.trim(), password: pass.input.value });
      } catch (err) {
        const target = /adres|https|Tailscale|bazy|portu/i.test(err.message) ? url : /konta|Nazwa/i.test(err.message) && !/hasło/i.test(err.message) ? user : pass;
        target.setError(err.message);
        save.disabled = false;
        return;
      }
      pass.input.value = '';
      editing = false;
      toast('Zapisano. Łączę z serwerem…');
      await controller.start();
      render();
    });
    return form;
  }

  function rotationForm() {
    const form = el('form', 'sec-form');
    form.noValidate = true;
    let useCode = false;
    const secret = field('Nowe hasło (ustawione na innym urządzeniu)');
    const toggle = button('Mam nowy kod odzyskiwania zamiast hasła', 'btn-secondary', () => {
      useCode = !useCode;
      secret.wrap.querySelector('label').textContent = useCode ? 'Nowy kod odzyskiwania' : 'Nowe hasło (ustawione na innym urządzeniu)';
      toggle.textContent = useCode ? 'Wpiszę nowe hasło' : 'Mam nowy kod odzyskiwania zamiast hasła';
      secret.input.value = '';
      secret.input.focus();
    });
    const ok = el('button', 'btn-primary', 'Przyjmij nowe hasło');
    ok.type = 'submit';
    const hint = el('p', 'sec-hint', 'Dane na tym urządzeniu zostaną przeszyfrowane nowym kluczem. Stare hasło przestanie '
      + 'tu działać. Niewysłane zmiany nie zginą.');
    form.append(hint, secret.wrap, toggle, el('div', 'data-actions'));
    form.lastChild.append(ok);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      secret.setError(null);
      ok.disabled = true;
      try {
        await controller.acceptRotation(useCode ? { recoveryCode: secret.input.value } : { password: secret.input.value });
        secret.input.value = '';
        toast('Przyjęto nowe hasło. Synchronizacja działa dalej.');
      } catch (err) {
        secret.setError(err?.name === 'WrongSecretError' ? (useCode ? 'Ten kod nie pasuje do nowego klucza.' : 'To hasło nie pasuje do nowego klucza.')
          : err?.message ?? String(err));
        ok.disabled = false;
        return;
      }
      render();
    });
    return form;
  }

  return {
    controller,
    /** Po odblokowaniu, przy starcie aplikacji i po zmianie klucza: start, jeśli skonfigurowana. */
    async start() { await controller.start(); render(); },
    /** Blokada: bez cykli; wpisane hasła znikają z panelu. */
    async stop() {
      // Najpierw (synchronicznie) znika wszystko z ekranu, dopiero potem czekamy na zatrzymanie synchronizacji —
      // blokada nie może zależeć od tego, jak długo zamyka się PouchDB (Codex, przegląd 0343077..b5e4a2a, uwaga 4).
      if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
      clearCompares();
      this.clearSensitive();
      if (root) root.replaceChildren();
      await controller.stop({ state: 'locked' });
    },
    notifyChange: () => controller.notifyChange(),
    /** Porównanie wersji rekordu w podanym miejscu (szczegóły sprawy). */
    compareInto,
    /** Ramka konfliktu w szczegółach sprawy. */
    detailConflict,
    onVisible: () => controller.onVisible(),
    refresh: () => render(),
    clearSensitive() {
      if (!root) return;
      hideSecrets(root);
      for (const i of root.querySelectorAll('input[type="password"], input[data-secret]')) i.value = '';
    },
  };
}
