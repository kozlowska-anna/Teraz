// Ekran główny Teraz: dodawanie, widoki „Na teraz” i „Wszystkie”, karteczki,
// przekładanie terminów, kopiowanie treści i widok szczegółów (1A, 1B.1, 1B.2, 1B.5).
// Treści od użytkowniczki wstawiamy wyłącznie przez textContent — nigdy innerHTML.

import {
  openStore, requestPersistentStorage, inspectDatabase, readCurrentData, upgradeNeedsConsent, DEFAULT_DB_NAME,
} from './store.js';
import { buildVerifiedBackup, backupFileName } from './backup.js';
import {
  compareForList, todayLocal, nextDue, hasUnsavedChanges, focusList, activeReminders, historyList, weekView,
  FOCUS_SUGGESTED_MAX, RESCHEDULE, TITLE_MAX, NOTES_MAX, splitEntry, sameDue,
} from './model.js';
import { describeDue, formatDate, plural, countReminders } from './format.js';
import { createCalendar } from './calendar.js';
import { wireBackupPanel, savedLabel } from './backup-ui.js';
import { saveTextFile, onBackButton, minimizeApp } from './platform.js';
import { wireSecurityPanel, askPassword, showEncryptionCorrupt, askPin, passwordReason } from './security-ui.js';
import { clipboardText, copyToClipboard } from './clipboard.js';
import { wireSyncPanel } from './sync-ui.js';
import { parseRoute, detailHash, SETTINGS_HASH } from './route.js';
import { copyIcon, pinIcon, checkIcon, pencilIcon, trashIcon, gearIcon } from './icons.js';
import { describeRule, nextAfterCompletion, validateRule, isoWeekday } from './recurrence.js';

const $ = (sel) => document.querySelector(sel);
const TOAST_MS = 8000; // dość czasu, by na telefonie zdążyć nacisnąć „Cofnij”
const VIEW_KEY = 'teraz.view'; // zapamiętany widok — tylko wygoda tej przeglądarki, nie dane

const VIEWS = ['focus', 'week', 'all', 'history'];

/** Ostatnio wybrany widok ('focus' | 'week' | 'all' | 'history'); przy braku dostępu do localStorage — „Wszystkie”. */
function loadView() {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return VIEWS.includes(v) ? v : 'all';
  } catch { return 'all'; }
}
function saveView(view) {
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* bez znaczenia dla danych */ }
}

const state = {
  store: null,
  reminders: [],
  view: loadView(),  // 'focus' = „Na teraz”, 'week' = „7 dni”, 'all' = „Wszystkie”, 'history' = „Historia”
  focusEnabled: true, // ustawienie „Na teraz” (sekcja J); wyłączone — bez pinezek i zakładki
  historyQuery: '',  // wyszukiwanie w Historii (tylko w pamięci, nie zapisujemy)
  reorder: false,    // tryb zmiany kolejności w „Na teraz”
  openId: null,      // przypomnienie z rozwiniętym paskiem przekładania
  calendarId: null,  // przypomnienie, przy którym otwarto kalendarz („Inna data”)
  highlightId: null, // świeżo przełożone — krótkie podświetlenie
  composerDue: null, // termin wybierany w formularzu dodawania (RRRR-MM-DD | null)
  // Widok szczegółów:
  listScroll: 0,       // pozycja przewinięcia listy przed otwarciem szczegółów
  returnFocusId: null, // karteczka, na którą wraca fokus po powrocie
  pushedDetail: false, // czy szczegóły otwarto z listy (wtedy „Wróć” = history.back())
  // Edycja w szczegółach: { id, base: {title, notes}, leave: null|'cancel'|'list' } albo null.
  edit: null,
  series: new Map(), // serie zadań cyklicznych: id → seria
  pendingEditId: null, // „Edytuj” w komunikacie po dodaniu: otwórz edycję, gdy pokażą się szczegóły
  conflicts: new Set(), // sprawy z dwiema wersjami po synchronizacji (6B.4b) — etykieta na liście, ramka w szczegółach
};

/** Etykieta „2 wersje” przy sprawie w konflikcie (6B.4b); szczegóły pokazują porównanie. */
function conflictBadge(r, openBtn) {
  if (!state.conflicts.has(r.id)) return null;
  const badge = el('span', 'conflict-badge', '2 wersje');
  badge.title = 'Ta sprawa ma dwie wersje z różnych urządzeń — wybierz jedną w szczegółach';
  openBtn.setAttribute('aria-label', `${openBtn.getAttribute('aria-label')} (dwie wersje do wyboru)`);
  return badge;
}

// ---------------------------------------------------------------------------
// Budowanie DOM
// ---------------------------------------------------------------------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function actionButton(action, label, sub, ariaLabel, extraClass = '') {
  const b = el('button', `action ${extraClass}`.trim());
  b.type = 'button';
  if (action) b.dataset.action = action;
  b.setAttribute('aria-label', ariaLabel);
  b.append(el('span', 'action-label', label));
  if (sub) b.append(el('span', 'action-sub', sub));
  return b;
}

function renderActions(r, today) {
  const box = el('div', 'item-actions');
  box.id = `actions-${r.id}`;
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', `Przełóż: ${r.title}`);

  const fmt = (action) => formatDate(nextDue(r.due, action, { today }).date, today);
  const todayText = fmt(RESCHEDULE.TODAY);
  const tomorrowText = fmt(RESCHEDULE.TOMORROW);
  const inWeekText = fmt(RESCHEDULE.IN_WEEK);
  const plus7Text = fmt(RESCHEDULE.PLUS_7);

  box.append(
    actionButton(RESCHEDULE.TODAY, 'Dziś', todayText, `Przełóż na dziś, ${todayText}`),
    actionButton(RESCHEDULE.TOMORROW, 'Jutro', tomorrowText, `Przełóż na jutro, ${tomorrowText}`),
    actionButton(RESCHEDULE.IN_WEEK, 'Za tydzień', inWeekText, `Przełóż na za tydzień od dziś, ${inWeekText}`),
  );

  // „+7 dni” liczy od DOTYCHCZASOWEGO terminu — pokazujemy to wprost: „5 lis → 12 lis”.
  const from = r.due ? formatDate(r.due.date, today) : 'dziś';
  box.append(actionButton(RESCHEDULE.PLUS_7, '+7 dni', `${from} → ${plus7Text}`,
    r.due
      ? `Dodaj 7 dni do obecnego terminu ${from}, nowy termin ${plus7Text}`
      : `Bez terminu: 7 dni od dziś, nowy termin ${plus7Text}`));

  const other = actionButton(null, 'Inna data', 'z kalendarza', 'Inna data — wybierz dzień z kalendarza', 'action-other');
  other.dataset.open = 'calendar';
  box.append(other);

  if (r.due) {
    box.append(actionButton(RESCHEDULE.CLEAR, 'Bez terminu', 'zostaje na liście',
      'Usuń termin, przypomnienie zostaje na liście', 'action-clear'));
  }
  return box;
}

function renderCalendarFor(r, today) {
  const cal = createCalendar({
    value: r.due?.date ?? null,
    today,
    label: `Wybierz nowy termin: ${r.title}`,
    onSelect: (date) => reschedule(r.id, RESCHEDULE.DATE, date),
    onCancel: () => {
      state.calendarId = null;
      render();
      document.querySelector(`#actions-${CSS.escape(r.id)} [data-open="calendar"]`)?.focus();
    },
  });
  cal.id = `actions-${r.id}`; // ten sam aria-controls co pasek akcji
  cal.classList.add('item-calendar');
  return cal;
}

/** Krótka wersja tytułu do etykiet dostępności (pełny tytuł bywa bardzo długi). */
function shortTitle(title, max = 60) {
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}

function copyButton(r) {
  const b = el('button', 'copy-btn');
  b.type = 'button';
  b.dataset.copy = r.id;
  b.title = 'Kopiuj treść';
  b.setAttribute('aria-label', `Kopiuj treść: ${shortTitle(r.title)}`);
  b.append(copyIcon());
  return b;
}

// Karteczka (bez zagnieżdżania przycisków):
//   li.item.card
//     div.card-head            ← obszar odniesienia dla „rozciągniętego” przycisku
//       div.card-main
//         button.card-open     ← tytuł; jego ::after pokrywa całą głowę karteczki
//         p.card-notes         ← 2 linie podglądu opisu
//       div.card-side          ← nad warstwą ::after (z-index), osobne przyciski
//         button.due-toggle    ← termin → pasek przekładania (jak w 1A)
//         button.pin-btn       ← „Na teraz”: dodaj / zdejmij (pinezka)
//         button.copy-btn      ← kopiuj tytuł i opis
//     div.reorder-row          ← tylko „Na teraz” w trybie zmiany kolejności
//     div.item-actions | kalendarz (gdy rozwinięte)
function pinButton(r) {
  const pinned = r.focusRank !== null;
  const b = el('button', `pin-btn${pinned ? ' is-pinned' : ''}`);
  b.type = 'button';
  b.dataset.pin = r.id;
  b.setAttribute('aria-pressed', String(pinned));
  const label = pinned ? `Zdejmij z „Na teraz”: ${shortTitle(r.title)}` : `Dodaj do „Na teraz”: ${shortTitle(r.title)}`;
  b.setAttribute('aria-label', label);
  b.title = pinned ? 'Na teraz — dotknij, aby zdjąć' : 'Dodaj do „Na teraz”';
  b.append(pinIcon(pinned));
  return b;
}

function reorderRow(r, position, count) {
  const row = el('div', 'reorder-row');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', `Kolejność: ${shortTitle(r.title)}`);
  const mk = (delta, text, label, disabled) => {
    const b = el('button', 'btn-move', text);
    b.type = 'button';
    b.dataset.move = String(delta);
    b.setAttribute('aria-label', `${label}: ${shortTitle(r.title)} (pozycja ${position} z ${count})`);
    b.disabled = disabled;
    return b;
  };
  row.append(
    mk(-1, '↑ Wyżej', 'Przesuń wyżej', position === 1),
    mk(1, '↓ Niżej', 'Przesuń niżej', position === count),
  );
  return row;
}

function renderItem(r, today, { position = null, count = 0 } = {}) {
  const open = state.openId === r.id;
  const li = el('li', 'item card');
  if (open) li.classList.add('is-open');
  if (state.highlightId === r.id) li.classList.add('just-moved');
  li.dataset.id = r.id;

  const head = el('div', 'card-head');
  if (position !== null) {
    const pos = el('span', 'card-pos', String(position)); // numer pozycji; czytnik dostaje go z <ol>
    pos.setAttribute('aria-hidden', 'true');
    head.append(pos);
  }
  // Kółko „wykonane” — jedno dotknięcie (1B.3). Osobny przycisk nad warstwą ::after karteczki.
  const check = el('button', 'check-btn');
  check.type = 'button';
  check.dataset.complete = r.id;
  check.setAttribute('aria-label', `Oznacz jako wykonane: ${shortTitle(r.title)}`);
  check.title = 'Oznacz jako wykonane';
  check.append(checkIcon());
  head.append(check);
  const main = el('div', 'card-main');
  const openBtn = el('button', 'card-open');
  openBtn.type = 'button';
  openBtn.dataset.openDetail = r.id;
  openBtn.append(el('span', 'card-title', r.title));
  openBtn.setAttribute('aria-label', `${shortTitle(r.title, 120)} — otwórz szczegóły`);
  main.append(openBtn);
  { const badge = conflictBadge(r, openBtn); if (badge) main.append(badge); }
  if (r.notes) {
    const preview = el('p', 'card-notes', r.notes);
    preview.setAttribute('aria-hidden', 'true'); // pełny opis czytnik dostaje w szczegółach
    main.append(preview);
  }

  const side = el('div', 'card-side');
  const toggle = el('button', 'due-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-controls', `actions-${r.id}`);
  const dueText = describeDue(r.due, today);
  if (dueText) {
    toggle.textContent = dueText;
    toggle.setAttribute('aria-label', `Termin: ${dueText}. Przełóż`);
    if (r.due.date < today) toggle.classList.add('is-past');
  } else {
    toggle.textContent = '+ termin';
    toggle.classList.add('is-none');
    toggle.setAttribute('aria-label', 'Bez terminu. Ustal termin');
  }
  const repeating = activeSeriesOf(r);
  if (repeating) {
    const mark = el('span', 'repeat-mark', '🔁');
    mark.setAttribute('aria-hidden', 'true');
    toggle.prepend(mark);
    toggle.setAttribute('aria-label', `${toggle.getAttribute('aria-label')}. Powtarza się ${describeRule(repeating.rule)}`);
  }
  side.append(toggle, pinButton(r), copyButton(r));
  head.append(main, side);
  li.append(head);

  if (position !== null && state.reorder) li.append(reorderRow(r, position, count));
  if (open) li.append(state.calendarId === r.id ? renderCalendarFor(r, today) : renderActions(r, today));
  return li;
}

function activeList() {
  if (state.view === 'focus') return $('#focus-list');
  if (state.view === 'week') return $('#week-groups');
  if (state.view === 'history') return $('#history-list');
  return $('#list');
}

/** Nagłówek aktywnego widoku — tu trafia fokus, gdy karteczki, na której był, już nie ma. */
function viewHeading() {
  if (state.view === 'focus') return $('#focus-heading');
  if (state.view === 'week') return $('#week-heading');
  if (state.view === 'history') return $('#history-heading');
  return $('#list-heading');
}

const fmtMomentShort = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Karteczka w Historii: tytuł (szczegóły), podgląd opisu, data ukończenia i termin;
// po prawej „Przywróć” i kopiowanie. Bez kółka, pinezki i przekładania.
function renderHistoryItem(r, today) {
  const li = el('li', 'item card history-item');
  if (state.highlightId === r.id) li.classList.add('just-moved');
  li.dataset.id = r.id;
  const head = el('div', 'card-head');
  const main = el('div', 'card-main');
  const openBtn = el('button', 'card-open');
  openBtn.type = 'button';
  openBtn.dataset.openDetail = r.id;
  openBtn.append(el('span', 'card-title', r.title));
  openBtn.setAttribute('aria-label', `${shortTitle(r.title, 120)} — otwórz szczegóły`);
  main.append(openBtn);
  { const badge = conflictBadge(r, openBtn); if (badge) main.append(badge); }
  if (r.notes) {
    const preview = el('p', 'card-notes', r.notes);
    preview.setAttribute('aria-hidden', 'true');
    main.append(preview);
  }
  const dueText = describeDue(r.due, today);
  main.append(el('p', 'history-meta',
    `Wykonane: ${fmtMomentShort.format(new Date(r.doneAt))}${dueText ? ` · termin: ${dueText}` : ''}`));

  const side = el('div', 'card-side');
  const restore = el('button', 'btn-tool btn-restore', 'Przywróć');
  restore.type = 'button';
  restore.dataset.restore = r.id;
  restore.setAttribute('aria-label', `Przywróć do aktywnych: ${shortTitle(r.title)}`);
  side.append(restore, copyButton(r));
  head.append(main, side);
  li.append(head);
  return li;
}

// Renderujemy tylko aktywny widok (pozostałe są puste) — mniej pracy i brak
// podwójnych elementów o tym samym przypomnieniu w DOM.
function render() {
  const today = todayLocal();
  const focus = focusList(state.reminders);
  const active = activeReminders(state.reminders); // bez wykonanych (te są w Historii)
  const all = active.length;
  const doneCount = historyList(state.reminders).length;

  const week = weekView(state.reminders, today);
  const weekCount = week.overdue.length + week.upcoming.length + week.undated.length;

  if (!state.focusEnabled && state.view === 'focus') state.view = 'all';
  for (const [btn, view] of [[$('#view-focus'), 'focus'], [$('#view-week'), 'week'], [$('#view-all'), 'all'], [$('#view-history'), 'history']]) {
    btn.setAttribute('aria-pressed', String(state.view === view));
  }
  $('#focus-count').textContent = String(focus.length);
  $('#week-count').textContent = String(weekCount);
  $('#all-count').textContent = String(all);
  $('#history-count').textContent = String(doneCount);
  $('#focus-section').hidden = state.view !== 'focus';
  $('#week-section').hidden = state.view !== 'week';
  $('#all-section').hidden = state.view !== 'all';
  $('#history-section').hidden = state.view !== 'history';
  // Formularz dodawania nie dotyczy Historii — chowamy go, żeby nie mieszać widoków.
  $('#add-form').hidden = state.view === 'history';
  for (const id of ['#list', '#focus-list', '#history-list', '#week-groups']) {
    if (activeList() !== $(id)) $(id).replaceChildren();
  }

  if (state.view === 'history') {
    const items = historyList(state.reminders, state.historyQuery);
    $('#history-list').replaceChildren(...items.map((r) => renderHistoryItem(r, today)));
    const empty = $('#history-empty');
    empty.hidden = items.length > 0;
    empty.textContent = doneCount === 0
      ? 'Historia jest pusta. Sprawy oznaczone kółkiem jako wykonane pojawią się tutaj.'
      : `Brak wykonanych spraw pasujących do „${state.historyQuery.trim()}”.`;
  } else if (state.view === 'week') {
    renderWeek(week, today);
  } else if (state.view === 'focus') {
    $('#focus-list').replaceChildren(...focus.map((r, i) => renderItem(r, today, { position: i + 1, count: focus.length })));
    $('#focus-empty').hidden = focus.length > 0;
    const reorder = $('#reorder-toggle');
    reorder.hidden = focus.length < 2;
    if (focus.length < 2) state.reorder = false;
    reorder.setAttribute('aria-pressed', String(state.reorder));
    reorder.textContent = state.reorder ? 'Gotowe' : 'Zmień kolejność';
    const hint = $('#focus-hint');
    hint.hidden = focus.length <= FOCUS_SUGGESTED_MAX;
    hint.textContent = `Masz ${focus.length} ${plural(focus.length, 'sprawę', 'sprawy', 'spraw')} na teraz. `
      + 'Nie wszystko naraz — może któraś poczeka na liście „Wszystkie”?';
  } else {
    const sorted = [...active].sort(compareForList);
    $('#list').replaceChildren(...sorted.map((r) => renderItem(r, today)));
    $('#empty').hidden = sorted.length > 0;
    $('#count').textContent = sorted.length ? `· ${sorted.length}` : '';
  }
}

/** Grupa w widoku „7 dni”: nagłówek i lista karteczek. */
function weekGroup(title, items, today, { overdue = false } = {}) {
  const heading = el('h3', 'week-group-title', title);
  if (overdue) heading.classList.add('is-overdue');
  const list = el('ul', 'list');
  list.append(...items.map((r) => renderItem(r, today)));
  return [heading, list];
}

/** „7 dni”: zaległe → kolejne dni (dziś, jutro, …) → bez terminu. Puste dni pomijamy. */
function renderWeek(week, today) {
  const parts = [];
  if (week.overdue.length) parts.push(...weekGroup(`Zaległe · ${week.overdue.length}`, week.overdue, today, { overdue: true }));
  const byDay = new Map();
  for (const r of week.upcoming) byDay.set(r.due.date, [...(byDay.get(r.due.date) ?? []), r]);
  for (const [date, items] of byDay) {
    const label = describeDue({ date, time: null }, today);
    parts.push(...weekGroup(`${label.charAt(0).toUpperCase()}${label.slice(1)}`, items, today));
  }
  if (week.undated.length) parts.push(...weekGroup(`Bez terminu · ${week.undated.length}`, week.undated, today));
  $('#week-groups').replaceChildren(...parts);
  $('#week-empty').hidden = parts.length > 0;
}

function itemEl(id) {
  return activeList().querySelector(`.item[data-id="${CSS.escape(id)}"]`);
}

function focusToggle(id) {
  const li = itemEl(id);
  const toggle = li?.querySelector('.due-toggle');
  if (toggle) {
    toggle.focus({ preventScroll: true });
    li.scrollIntoView({ block: 'nearest' });
  }
}

// ---------------------------------------------------------------------------
// Komunikaty (z możliwością cofnięcia)
// ---------------------------------------------------------------------------

let toastTimer = null;

function toast(message, undo = null, { label = 'Cofnij' } = {}) {
  // Przy blokadzie komunikaty z treścią (np. tytuł po zakończonej w tle operacji) nie mogą się pokazać.
  if (lock.locked) return;
  $('#toast-text').textContent = message;
  const undoBtn = $('#toast-undo');
  undoBtn.textContent = label;
  undoBtn.hidden = !undo;
  undoBtn.onclick = undo ? () => { hideToast(); undo(); } : null;
  $('#toast-close').hidden = !undo;
  $('#toast').classList.add('is-visible');
  clearTimeout(toastTimer);
  // Komunikat z „Cofnij” nie znika sam: zostaje, aż go zamkniesz (×) albo pojawi się następny komunikat — także
  // po przejściu do Historii, żeby sprawdzić, co się kliknęło (decyzja 22.11.2026: przypadkowe kliknięcie musi dać
  // się cofnąć bez pośpiechu). Każde „Cofnij” i tak sprawdza w bazie, czy nic się w międzyczasie nie zmieniło.
  if (!undo) toastTimer = setTimeout(hideToast, TOAST_MS);
}

// Region aria-live zostaje w DOM (ukryty wizualnie), żeby czytniki ekranu
// niezawodnie odczytywały kolejne komunikaty.
function hideToast() {
  clearTimeout(toastTimer);
  $('#toast').classList.remove('is-visible');
  $('#toast-text').textContent = '';
  $('#toast-undo').hidden = true;
  $('#toast-close').hidden = true;
}

// ---------------------------------------------------------------------------
// Przekładanie
// ---------------------------------------------------------------------------

function replaceInState(reminder) {
  state.reminders = state.reminders.map((r) => (r.id === reminder.id ? reminder : r));
}

function flash(id) {
  state.highlightId = id;
  setTimeout(() => {
    if (state.highlightId !== id) return;
    state.highlightId = null;
    itemEl(id)?.classList.remove('just-moved');
  }, 1200);
}

function closePanels() {
  state.openId = null;
  state.calendarId = null;
}

async function reschedule(id, action, date) {
  const before = state.reminders.find((r) => r.id === id);
  if (!before) return;
  try {
    const { reminder, changed } = await state.store.rescheduleReminder(id, action, { date, today: todayLocal() });
    closePanels();
    if (!changed) {
      render();
      focusToggle(id);
      toast(reminder.due ? `Termin bez zmian: ${describeDue(reminder.due)}.` : 'To przypomnienie nie ma terminu.');
      return;
    }
    replaceInState(reminder);
    flash(id);
    render();
    focusToggle(id);
    const message = reminder.due
      ? `Nowy termin: ${describeDue(reminder.due)}.`
      : 'Termin usunięty. Przypomnienie zostało na liście.';
    toast(message, () => undoReschedule(id, reminder.due, before.due));
  } catch (err) {
    toast(`Nie udało się przełożyć. ${err?.message ?? ''}`.trim());
  }
}

async function undoReschedule(id, appliedDue, previousDue) {
  try {
    const { reminder, changed } = await state.store.undoReschedule(id, appliedDue, previousDue);
    if (!changed) {
      toast('Termin zmienił się w międzyczasie — nie cofnięto.');
      return;
    }
    replaceInState(reminder);
    flash(id);
    render();
    focusToggle(id);
    toast(previousDue ? `Przywrócono termin: ${describeDue(previousDue)}.` : 'Przywrócono: bez terminu.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

function toggleActions(id) {
  const opening = state.openId !== id;
  closePanels();
  if (opening) state.openId = id;
  render();
  if (opening) {
    document.querySelector(`#actions-${CSS.escape(id)} .action`)?.focus({ preventScroll: true });
    itemEl(id)?.scrollIntoView({ block: 'nearest' });
  } else {
    focusToggle(id);
  }
}

function openItemCalendar(id) {
  state.calendarId = id;
  render();
  const cal = document.querySelector(`#actions-${CSS.escape(id)}`);
  cal?.focusGrid?.();
  itemEl(id)?.scrollIntoView({ block: 'nearest' });
}

// ---------------------------------------------------------------------------
// „Na teraz”: przypinanie, zdejmowanie, kolejność, przełączanie widoków
// ---------------------------------------------------------------------------

function setView(view) {
  if (state.view === view) return;
  state.view = view;
  state.reorder = false;
  if (view !== 'history') {
    // Po wyjściu z Historii wyszukiwanie się czyści — po powrocie lista jest pełna.
    state.historyQuery = '';
    $('#history-query').value = '';
  }
  closePanels();
  saveView(view);
  render();
}

function focusPin(id) {
  itemEl(id)?.querySelector('.pin-btn')?.focus({ preventScroll: true });
}

async function togglePin(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (!r) return;
  try {
    if (r.focusRank === null) {
      const res = await state.store.pinReminder(id);
      for (const u of res.updated) replaceInState(u);
      if (!res.changed) await resync(); // już było na liście (np. z innej karty) — pokazujemy stan z bazy
      render();
      focusPin(id);
      const many = res.count > FOCUS_SUGGESTED_MAX ? ` Masz już ${res.count} ${plural(res.count, 'sprawę', 'sprawy', 'spraw')} na teraz.` : '';
      toast(`Dodano do „Na teraz” (pozycja ${res.position}).${many}`,
        res.changed ? () => undoPin(id) : null);
    } else {
      const res = await state.store.unpinReminder(id);
      for (const u of res.updated) replaceInState(u);
      if (!res.changed) await resync();
      render();
      // W widoku „Na teraz” karteczka znika — fokus na nagłówek, w „Wszystkie” zostaje na pinezce.
      if (state.view === 'focus') $('#focus-heading').focus({ preventScroll: true });
      else focusPin(id);
      toast('Zdjęto z „Na teraz”. Przypomnienie zostało na liście „Wszystkie”.',
        res.changed ? () => undoUnpin(id, res.previousRank) : null);
    }
  } catch (err) {
    toast(`Nie udało się zmienić listy „Na teraz”. ${err?.message ?? ''}`.trim());
  }
}

async function undoPin(id) {
  try {
    const res = await state.store.unpinReminder(id);
    for (const u of res.updated) replaceInState(u);
    render();
    toast('Cofnięto: zdjęto z „Na teraz”.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

async function undoUnpin(id, previousRank) {
  try {
    const res = await state.store.restoreFocusRank(id, previousRank);
    for (const u of res.updated) replaceInState(u);
    render();
    toast(res.changed ? 'Przywrócono na „Na teraz”, na poprzednie miejsce.' : 'Nie przywrócono — lista zmieniła się w międzyczasie.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

async function moveFocus(id, delta) {
  try {
    const res = await state.store.moveInFocus(id, delta);
    for (const u of res.updated) replaceInState(u);
    render();
    // Fokus zostaje na tym samym przycisku przesuwanej sprawy (o ile nie jest już na krańcu),
    // żeby kolejne naciśnięcia przesuwały ją dalej.
    const row = itemEl(id)?.querySelector('.reorder-row');
    const same = row?.querySelector(`[data-move="${delta}"]`);
    (same && !same.disabled ? same : row?.querySelector('.btn-move:not(:disabled)'))?.focus({ preventScroll: true });
    itemEl(id)?.scrollIntoView({ block: 'nearest' });
    toast(`Pozycja ${res.position} z ${res.count}.`);
  } catch (err) {
    toast(`Nie udało się zmienić kolejności. ${err?.message ?? ''}`.trim());
  }
}

// ---------------------------------------------------------------------------
// Wykonane (1B.3)
// ---------------------------------------------------------------------------

async function completeItem(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (!r) return;
  // Sąsiad, na którego przejdzie fokus — żeby kolejne sprawy dało się zamykać jedna po drugiej.
  const cards = [...activeList().querySelectorAll('.item')];
  const i = cards.findIndex((li) => li.dataset.id === id);
  const nextId = (cards[i + 1] ?? cards[i - 1])?.dataset.id ?? null;
  // Wystąpienie serii: wykonanie tworzy następne wystąpienie (jedna transakcja w bazie).
  if (r.seriesId !== null) { await completeOccurrenceItem(r, nextId); return; }
  try {
    const { reminder, changed, previousRank } = await state.store.completeReminder(id);
    if (!changed) { await resync(); return; }
    replaceInState(reminder);
    closePanels();
    render();
    const nextCheck = nextId ? itemEl(nextId)?.querySelector('.check-btn') : null;
    (nextCheck ?? viewHeading()).focus({ preventScroll: true });
    toast(`Wykonane: „${shortTitle(r.title, 40)}”.`, () => undoComplete(id, reminder.doneAt, previousRank));
  } catch (err) {
    await resync(); // np. rekord zmieniony w innej karcie — pokazujemy stan z bazy
    toast(`Nie udało się oznaczyć jako wykonane. ${err?.message ?? ''}`.trim());
  }
}

async function undoComplete(id, doneAt, previousRank) {
  try {
    const res = await state.store.reopenReminder(id, doneAt, previousRank);
    if (!res.changed) {
      toast('Nie cofnięto — przypomnienie zmieniło się w międzyczasie.');
      return false;
    }
    for (const u of res.updated) replaceInState(u);
    flash(id);
    refreshDetail(id);
    if (!$('#list-view').hidden) {
      render();
      itemEl(id)?.querySelector('.check-btn')?.focus({ preventScroll: true });
      itemEl(id)?.scrollIntoView({ block: 'nearest' });
    }
    toast(res.position ? `Przywrócono — także na „Na teraz” (pozycja ${res.position}).` : 'Przywrócono do aktywnych.');
    return true;
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
    return false;
  }
}

/** Szczegóły otwartej sprawy po zmianie z „Cofnij” (np. wykonanie cofnięte, gdy szczegóły są na ekranie). */
function refreshDetail(id) {
  if (currentDetailId() === id && !state.edit && !$('#detail-view').hidden) {
    fillDetail(state.reminders.find((x) => x.id === id));
  }
}

// ---------------------------------------------------------------------------
// Historia (1B.4): przywracanie z „Cofnij”, wyszukiwanie
// ---------------------------------------------------------------------------

async function restoreItem(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (!r || r.status !== 'done') return;
  const cards = [...activeList().querySelectorAll('.item')];
  const i = cards.findIndex((li) => li.dataset.id === id);
  const nextId = (cards[i + 1] ?? cards[i - 1])?.dataset.id ?? null;
  try {
    const res = await state.store.restoreFromHistory(id, r.doneAt);
    if (!res.changed) {
      await resync();
      toast(res.reason === 'successor-changed'
        ? 'Nie przywrócono — następne wystąpienie tego zadania zostało już zmienione. Jeśli trzeba, popraw jego termin w edycji.'
        : res.reason === 'not-latest'
          ? 'Nie przywrócono — przywrócić można tylko ostatnie wykonanie tego zadania cyklicznego.'
          : 'Nie przywrócono — przypomnienie zmieniło się w międzyczasie.');
      return;
    }
    // Wystąpienie serii: następca (jeśli był) znika z listy — to spóźnione „Cofnij” wykonania.
    if (res.removed) state.reminders = state.reminders.filter((x) => x.id !== res.removed.id);
    for (const u of res.updated) upsertInState(u);
    render();
    const next = nextId ? itemEl(nextId)?.querySelector('.btn-restore') : null;
    (next ?? viewHeading()).focus({ preventScroll: true });
    toast(`Przywrócono do listy „Wszystkie”: „${shortTitle(r.title, 40)}”.${res.removed ? ' Następne wystąpienie usunięte.' : ''}`,
      res.undo ? () => undoRestoreOccurrence(res.undo) : () => undoRestore(id, r.doneAt, res.reminder.updatedAt));
  } catch (err) {
    toast(`Nie udało się przywrócić. ${err?.message ?? ''}`.trim());
  }
}

async function undoRestore(id, doneAt, restoredUpdatedAt) {
  try {
    const res = await state.store.undoRestoreFromHistory(id, doneAt, restoredUpdatedAt);
    if (!res.changed) { toast('Nie cofnięto — przypomnienie zmieniło się w międzyczasie.'); return; }
    replaceInState(res.reminder);
    flash(id);
    render();
    toast('Cofnięto: z powrotem w Historii, z pierwotną datą wykonania.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

async function undoRestoreOccurrence(undo) {
  try {
    const res = await state.store.undoRestoreOccurrence(undo);
    if (!res.changed) { await resync(); toast('Nie cofnięto — zadanie zmieniło się w międzyczasie.'); return; }
    upsertInState(res.reminder);
    if (res.successor) upsertInState(res.successor);
    flash(undo.id);
    render();
    toast(res.successor ? 'Cofnięto: z powrotem w Historii, następne wystąpienie wróciło na listę.'
      : 'Cofnięto: z powrotem w Historii, z pierwotną datą wykonania.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

function wireViews() {
  $('#view-focus').addEventListener('click', () => setView('focus'));
  $('#view-week').addEventListener('click', () => setView('week'));
  $('#view-all').addEventListener('click', () => setView('all'));
  $('#view-history').addEventListener('click', () => setView('history'));
  $('#history-query').addEventListener('input', (e) => {
    state.historyQuery = e.target.value;
    render();
  });
  $('#reorder-toggle').addEventListener('click', () => {
    state.reorder = !state.reorder;
    closePanels();
    render();
    if (state.reorder) $('#focus-list .btn-move:not(:disabled)')?.focus({ preventScroll: true });
    else $('#reorder-toggle').focus({ preventScroll: true });
  });
}

function wireList() {
  for (const list of [$('#list'), $('#focus-list'), $('#history-list'), $('#week-groups')]) {
    list.addEventListener('click', (event) => {
      const item = event.target.closest('.item');
      if (!item || event.target.closest('.cal')) return; // kalendarz obsługuje się sam
      const id = item.dataset.id;
      const actionBtn = event.target.closest('[data-action]');
      if (actionBtn) { reschedule(id, actionBtn.dataset.action); return; }
      if (event.target.closest('[data-open="calendar"]')) { openItemCalendar(id); return; }
      if (event.target.closest('[data-copy]')) { copyReminder(id); return; }
      if (event.target.closest('[data-pin]')) { togglePin(id); return; }
      if (event.target.closest('[data-complete]')) { completeItem(id); return; }
      if (event.target.closest('[data-restore]')) { restoreItem(id); return; }
      const move = event.target.closest('[data-move]');
      if (move) { moveFocus(id, Number(move.dataset.move)); return; }
      // Termin = osobny przycisk rozwijający pasek przekładania (wygoda z 1A).
      if (event.target.closest('.due-toggle')) { toggleActions(id); return; }
      // Reszta karteczki (tytuł i podgląd, przez ::after przycisku) = szczegóły.
      if (event.target.closest('[data-open-detail]')) openDetail(id);
    });

    list.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.openId) {
        const id = state.openId;
        closePanels();
        render();
        focusToggle(id);
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Kopiowanie treści
// ---------------------------------------------------------------------------

async function copyReminder(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (!r) return;
  try {
    await copyToClipboard(clipboardText(r));
    toast('Skopiowano.');
  } catch (err) {
    toast(err?.message || 'Nie udało się skopiować.');
  }
}

// ---------------------------------------------------------------------------
// Widok szczegółów (#/p/<id>): odczyt, edycja tytułu i opisu, usuwanie
// ---------------------------------------------------------------------------

function openDetail(id) {
  state.listScroll = window.scrollY;
  state.returnFocusId = id;
  state.pushedDetail = true;
  location.hash = detailHash(id); // nowy wpis w historii → „Wstecz” wraca na listę
}

function currentDetailId() {
  const route = parseRoute(location.hash);
  return route.view === 'detail' ? route.id : null;
}

function fillDetail(r) {
  const title = $('#detail-title');
  const due = $('#detail-due');
  const notes = $('#detail-notes');
  const tools = ['#detail-copy', '#detail-edit', '#detail-delete'];
  if (!r) {
    title.textContent = 'Nie znaleziono przypomnienia';
    due.textContent = '';
    notes.textContent = 'Mogło zostać usunięte albo adres jest nieaktualny.';
    notes.classList.add('is-empty');
    for (const sel of tools) $(sel).hidden = true;
    return;
  }
  title.textContent = r.title;
  const dueText = describeDue(r.due);
  const s = seriesOf(r);
  const repeatText = !s || s.deletedAt !== null ? ''
    : s.status === 'active' ? ` · 🔁 powtarza się ${describeRule(s.rule)}${s.rule.mode === 'afterDone' ? ' od wykonania' : ''}`
      : ' · powtarzanie zakończone';
  due.textContent = (r.status === 'done' && r.doneAt ? `Wykonane: ${fmtMomentShort.format(new Date(r.doneAt))} · ` : '')
    + (dueText ? `Termin: ${dueText}` : 'Bez terminu') + repeatText;
  if (r.notes) {
    notes.textContent = r.notes;
    notes.classList.remove('is-empty');
  } else {
    notes.textContent = 'Brak opisu.';
    notes.classList.add('is-empty');
  }
  for (const sel of tools) $(sel).hidden = false;
  fillDetailConflict(r);
  // Wystąpienie aktywnej serii: „Usuń to wystąpienie” i osobno „Zakończ powtarzanie” (decyzja 20.11.2026).
  const occurrence = r.status === 'open' && activeSeriesOf(r);
  $('#detail-delete').title = occurrence ? 'Usuń to wystąpienie' : 'Usuń';
  const copy = $('#detail-copy');
  copy.dataset.copy = r.id;
  copy.setAttribute('aria-label', `Kopiuj treść: ${shortTitle(r.title)}`);
  $('#detail-edit').setAttribute('aria-label', `Edytuj: ${shortTitle(r.title)}`);
  $('#detail-delete').setAttribute('aria-label', `${occurrence ? 'Usuń to wystąpienie' : 'Usuń'}: ${shortTitle(r.title)}`);
}

/** Ramka „Ta sprawa ma dwie wersje” w szczegółach (6B.4b) — logika w sync-ui.js (detailConflict). */
function fillDetailConflict(r) {
  syncUi?.detailConflict($('#detail-conflict'), r?.id, !!r && state.conflicts.has(r.id));
}

function showDetail(id) {
  closePanels();
  if (state.edit && state.edit.id !== id) exitEdit({ focus: false });
  if (!state.edit) fillDetail(state.reminders.find((x) => x.id === id));
  $('#list-view').hidden = true;
  $('#settings-view').hidden = true;
  $('#detail-view').hidden = false;
  if (state.pendingEditId === id) {
    state.pendingEditId = null;
    window.scrollTo(0, 0);
    enterEdit();
    return;
  }
  if (!state.edit) {
    window.scrollTo(0, 0);
    $('#detail-title').focus({ preventScroll: true });
  }
}

function showList() {
  if (!$('#list-view').hidden) return;
  const fromSettings = !$('#settings-view').hidden;
  $('#detail-view').hidden = true;
  $('#settings-view').hidden = true;
  $('#list-view').hidden = false;
  render();
  const y = state.listScroll;
  const id = state.returnFocusId;
  state.pushedDetail = false;
  // Po odsłonięciu listy od razu przywracamy przewinięcie i fokus na tej samej
  // karteczce (scrollTo wymusza przeliczenie układu, więc nie trzeba czekać na klatkę).
  window.scrollTo(0, y);
  const card = id ? itemEl(id)?.querySelector('.card-open') : null;
  // Karteczki może już nie być (np. po usunięciu) — wtedy fokus na nagłówek listy.
  (fromSettings ? $('#settings-btn') : card ?? viewHeading()).focus({ preventScroll: true });
}

/** Ustawienia (#/ustawienia): przełączniki funkcji oraz kopia, bezpieczeństwo i synchronizacja. */
function openSettings() {
  state.listScroll = window.scrollY;
  state.returnFocusId = null;
  state.pushedDetail = true; // „← Lista” i „Wstecz” cofają ten wpis historii
  location.hash = SETTINGS_HASH;
}

function showSettings() {
  if (lock.locked) return; // przy blokadzie nic się nie odsłania (np. zmiana adresu)
  closePanels();
  $('#list-view').hidden = true;
  $('#detail-view').hidden = true;
  $('#settings-view').hidden = false;
  $('#set-focus').checked = state.focusEnabled;
  window.scrollTo(0, 0);
  $('#settings-title').focus({ preventScroll: true });
}

/** Ustawienie „Na teraz” w wyglądzie: klasa na <body> chowa pinezki i zakładkę (CSS: .no-focus). */
function applyFocusSetting(on) {
  state.focusEnabled = on;
  document.body.classList.toggle('no-focus', !on);
}

function wireSettings() {
  $('#settings-btn').append(gearIcon());
  $('#settings-btn').hidden = false;
  $('#settings-btn').addEventListener('click', openSettings);
  $('#settings-back').addEventListener('click', backToList);
  $('#settings-view').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && e.target.closest('#settings-view') && !e.defaultPrevented) { e.preventDefault(); backToList(); }
  });
  $('#set-focus').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      await state.store.setAppSettings({ focus: on });
      applyFocusSetting(on);
      render();
      toast(on ? '„Na teraz” włączone.' : '„Na teraz” wyłączone. Wybrane sprawy i ich kolejność czekają na ponowne włączenie.');
    } catch (err) {
      e.target.checked = state.focusEnabled;
      toast(`Nie zapisano ustawienia. ${err?.message ?? ''}`.trim());
    }
  });
}

function applyRoute() {
  const route = parseRoute(location.hash);
  // Opuszczenie edycji przyciskiem „Wstecz” przeglądarki (zmiana adresu).
  if (state.edit && !(route.view === 'detail' && route.id === state.edit.id)) {
    if (isEditDirty()) {
      // Wracamy na adres edytowanego przypomnienia i pytamy, co zrobić ze zmianami.
      history.pushState(null, '', detailHash(state.edit.id));
      state.pushedDetail = true;
      showLeaveWarning('list');
      return;
    }
    exitEdit({ focus: false });
  }
  if (route.view === 'detail') showDetail(route.id);
  else if (route.view === 'settings') showSettings();
  else showList();
}

function backToList() {
  if (state.pushedDetail) {
    history.back(); // ten sam efekt co „Wstecz” w przeglądarce
  } else {
    // Szczegóły otwarte bezpośrednio z adresu (np. po odświeżeniu) — bez cofania poza aplikację.
    history.replaceState(null, '', location.pathname + location.search);
    applyRoute();
  }
}

/**
 * Przycisk/gest „wstecz” Androida (docs/projekt-android.md, 6A.3; próba 0.6: bez obsługi zamykał aplikację).
 * Działa od najbardziej „wierzchniej” warstwy, jak Escape: ekran blokady → schowaj aplikację (blokada zostaje);
 * szczegóły/edycja → jak Escape w szczegółach (z pytaniem o niezapisane zmiany); rozwinięty pasek terminu lub
 * kalendarz → zamknij; otwarty panel kopii → zwiń; sama lista → schowaj aplikację (stan zostaje).
 */
function handleBack() {
  const lockScreen = document.querySelector('#unlock-screen');
  if (lockScreen && !lockScreen.hidden) { minimizeApp(); return; }
  if (!$('#detail-view').hidden) {
    if (!state.edit) backToList();
    else if (!$('#leave-warning').hidden) resolveLeave('stay');
    else requestLeave('cancel');
    return;
  }
  if (!$('#settings-view').hidden) {
    if (!$('#data-body').hidden) $('#data-toggle').click();
    else backToList();
    return;
  }
  if (state.openId || state.calendarId) {
    const id = state.openId;
    closePanels();
    render();
    if (id) focusToggle(id);
    return;
  }
  if (!$('#data-body').hidden) { $('#data-toggle').click(); return; }
  minimizeApp();
}

// --- Edycja ------------------------------------------------------------------

function editDraft() {
  return { title: $('#edit-title').value, notes: $('#edit-notes').value };
}

function editDueChanged() {
  return Boolean(state.edit) && !sameDue(state.edit.baseDue, state.edit.due);
}

function editFocusChanged() {
  return Boolean(state.edit) && !$('#edit-focus').hidden && editFocusOn() !== state.edit.baseFocus;
}

function editFocusOn() { return $('#edit-focus').getAttribute('aria-pressed') === 'true'; }

/** Pinezka w edycji — wygląd jak na liście; zmiana zapisuje się dopiero przyciskiem „Zapisz”. */
function setEditFocus(on) {
  const b = $('#edit-focus');
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('is-pinned', on);
  b.title = on ? 'Na teraz — dotknij, aby zdjąć (po zapisaniu)' : 'Dodaj do „Na teraz” (po zapisaniu)';
  b.replaceChildren(pinIcon(on));
}

/** „Wykonane” w edycji — zaznaczenie; samo wykonanie dopiero przy „Zapisz”. */
function editDoneOn() {
  return Boolean(state.edit) && !$('#edit-done').hidden && $('#edit-done').getAttribute('aria-pressed') === 'true';
}

function setEditDone(on) {
  const b = $('#edit-done');
  b.setAttribute('aria-pressed', String(on));
  // Etykieta stała (stan podaje aria-pressed), widoczny tekst mówi, co się stanie.
  b.setAttribute('aria-label', 'Oznacz jako wykonane (po zapisaniu)');
  b.replaceChildren(checkIcon(), el('span', null, on ? 'Wykonane — po zapisaniu' : 'Oznacz jako wykonane'));
}

function isEditDirty() {
  return Boolean(state.edit) && (hasUnsavedChanges(state.edit.base, editDraft()) || repeatChosen() || endChosen()
    || editDueChanged() || editFocusChanged() || editDoneOn());
}

// --- Termin w edycji (zapis dopiero przyciskiem „Zapisz”) ----------------------

function renderEditDue() {
  const due = state.edit?.due ?? null;
  const text = describeDue(due);
  const toggle = $('#edit-due-toggle');
  toggle.textContent = text ? `Termin: ${text}` : 'Bez terminu — ustaw';
  toggle.classList.toggle('is-none', !text);
  toggle.setAttribute('aria-label', text ? `Termin: ${text}. Zmień` : 'Bez terminu. Ustaw termin');
  $('#edit-due-clear').hidden = !text;
}

function closeEditPicker({ focus = true } = {}) {
  const picker = $('#edit-due-picker');
  picker.hidden = true;
  picker.replaceChildren();
  $('#edit-due-toggle').setAttribute('aria-expanded', 'false');
  if (focus) $('#edit-due-toggle').focus();
}

function openEditPicker() {
  const picker = $('#edit-due-picker');
  const cal = createCalendar({
    value: state.edit?.due?.date ?? null,
    label: 'Wybierz termin',
    onSelect: (date) => {
      // Godzina (jeśli była) zostaje — zmienia się dzień, nie pora.
      state.edit.due = { date, time: state.edit.due?.time ?? null };
      // Dni tygodnia: jeśli żaden nie jest wybrany, zaznaczamy dzień nowego terminu (jak przy otwarciu edycji).
      if (selectedWeekdays().length === 0) {
        const day = isoWeekday(date);
        for (const b of $('#repeat-days').querySelectorAll('.repeat-day')) b.setAttribute('aria-pressed', String(Number(b.dataset.day) === day));
      }
      renderEditDue();
      closeEditPicker();
      renderRepeatPreview();
    },
    onCancel: () => closeEditPicker(),
  });
  picker.replaceChildren(cal);
  picker.hidden = false;
  $('#edit-due-toggle').setAttribute('aria-expanded', 'true');
  cal.focusGrid();
}

function setEditError(message) {
  const box = $('#edit-error');
  box.textContent = message;
  box.hidden = !message;
}

function setDetailMode(editing) {
  $('#detail-read').hidden = editing;
  $('#edit-form').hidden = !editing;
  for (const sel of ['#detail-edit', '#detail-delete', '#detail-copy']) $(sel).hidden = editing;
  $('#detail-save').hidden = !editing;
  $('.detail-bar').classList.toggle('is-editing', editing);
}

function enterEdit() {
  const r = state.reminders.find((x) => x.id === currentDetailId());
  if (!r) return;
  state.edit = {
    id: r.id, base: { title: r.title, notes: r.notes }, leave: null,
    baseDue: r.due, due: r.due, baseFocus: r.focusRank !== null,
  };
  $('#edit-title').value = r.title;
  $('#edit-notes').value = r.notes ?? '';
  renderEditDue();
  closeEditPicker({ focus: false });
  // „Na teraz” dotyczy tylko niewykonanych spraw.
  $('#edit-focus').hidden = r.status !== 'open';
  setEditFocus(r.focusRank !== null);
  $('#edit-done').hidden = r.status !== 'open';
  setEditDone(false);
  resetRepeatForm(r);
  setEditError('');
  hideLeaveWarning();
  setDetailMode(true);
  $('#edit-title').focus();
}

function exitEdit({ focus = true } = {}) {
  closeEditPicker({ focus: false });
  state.edit = null;
  hideLeaveWarning();
  setEditError('');
  setDetailMode(false);
  fillDetail(state.reminders.find((x) => x.id === currentDetailId()));
  if (focus) $('#detail-title').focus({ preventScroll: true });
}

/** Zapisuje edycję. Zwraca true, gdy się udało (albo nie było czego zapisywać). */
async function saveEdit() {
  if (!state.edit) return true;
  const draft = editDraft();
  if (draft.title.trim() === '') {
    hideLeaveWarning();
    setEditError('Tytuł nie może być pusty.');
    $('#edit-title').focus();
    return false;
  }
  const tooLong = lengthProblem(draft.title.trim(), draft.notes);
  if (tooLong) {
    hideLeaveWarning();
    setEditError(tooLong);
    $('#edit-title').focus();
    return false;
  }
  const found = state.reminders.find((x) => x.id === state.edit.id);
  const current = { ...found, due: state.edit.due }; // termin wybrany w tej edycji
  const repeat = repeatChosen() ? readRepeat(current) : { value: null };
  if (repeat.error) {
    hideLeaveWarning();
    setEditError(repeat.error);
    $('#repeat-kind').focus();
    return false;
  }
  const id = state.edit.id;
  const dueChanged = editDueChanged();
  const newDue = state.edit.due;
  const baseDue = state.edit.baseDue;
  const focusChanged = editFocusChanged();
  const wantFocus = editFocusOn();
  const endSeriesId = endChosen() ? activeSeriesOf(found)?.id ?? null : null;
  const wantDone = editDoneOn();
  let textChanged;
  try {
    const { reminder, changed } = await state.store.editReminder(id, draft, { base: state.edit.base });
    replaceInState(reminder);
    textChanged = changed;
  } catch (err) {
    // Tekst zostaje w formularzu — nic nie ginie po cichu.
    hideLeaveWarning();
    setEditError(`Nie zapisano. ${err?.message ?? ''}`.trim());
    $('#edit-title').focus();
    return false;
  }
  // Kolejne zmiany to osobne zapisy w bazie. Gdyby któryś się nie udał, mówimy dokładnie, co zapisano, a co nie.
  const saved = textChanged ? ['tytuł i opis'] : [];
  let made = null;
  let ended = null;
  let done = null;
  let focusStale = false;
  let failing = '';
  try {
    if (dueChanged) {
      failing = 'termin';
      // expectedDue: termin sprzed edycji — jeśli inna karta zdążyła go zmienić, nie nadpisujemy po cichu.
      const res = await state.store.rescheduleReminder(id, newDue ? RESCHEDULE.DATE : RESCHEDULE.CLEAR,
        { date: newDue?.date, expectedDue: baseDue });
      replaceInState(res.reminder);
      saved.push('termin');
    }
    if (focusChanged) {
      failing = '„Na teraz”';
      const res = wantFocus ? await state.store.pinReminder(id) : await state.store.unpinReminder(id);
      for (const u of res.updated) replaceInState(u);
      if (!res.changed) focusStale = true; // już było w tym stanie (np. z innej karty) — odczyt z bazy na końcu
      saved.push('„Na teraz”');
    }
    if (endSeriesId) {
      // Odznaczona fajeczka: najpierw kończymy bieżące powtarzanie, dopiero potem ewentualnie ustawiamy nowe.
      failing = 'zakończenie powtarzania';
      const res = await state.store.endSeries(endSeriesId);
      putSeries(res.series);
      if (res.changed) ended = { seriesId: endSeriesId, updatedAt: res.series.updatedAt };
      saved.push('zakończenie powtarzania');
    }
    if (repeat.value) {
      failing = 'nowe powtarzanie';
      // expectedDue: termin z podglądu — seria powstaje tylko z tego, co było widać w formularzu (Codex, 4. przegląd, uwaga 5).
      made = await state.store.makeRecurring(id, repeat.value, { expectedDue: newDue });
      replaceInState(made.reminder);
      putSeries(made.series);
      // Po nowym powtarzaniu może jeszcze nie udać się „Wykonane” — komunikat musi wtedy powiedzieć, że powtarzanie
      // jest zapisane (Codex, przegląd 0.2.9–0.2.13, uwaga 1).
      saved.push('nowe powtarzanie');
    }
    if (wantDone) {
      // Na końcu: po zakończeniu powtarzania wykonanie nie tworzy następnego wystąpienia; przy działającym
      // powtarzaniu — tworzy, jak kółko na liście.
      failing = 'oznaczenie jako wykonane';
      done = await completeInEdit(id);
    }
  } catch (err) {
    exitEdit();
    await resync(); // pokazujemy to, co faktycznie jest w bazie
    toast(`${saved.length ? `Zapisano: ${saved.join(', ')}. ` : ''}Nie zapisano: ${failing}. ${err?.message ?? ''}`.trim());
    return true;
  }
  exitEdit();
  if (focusStale) await resync();
  // Powtarzanie ma własne zdanie w komunikacie — „Zapisano zmiany.” tylko przy pozostałych zmianach.
  const parts = saved.some((x) => x !== 'zakończenie powtarzania' && x !== 'nowe powtarzanie') ? ['Zapisano zmiany.'] : [];
  if (made) parts.push(sentence(`${endSeriesId ? 'Nowe powtarzanie: ' : 'Powtarza się '}${describeRule(made.series.rule)}`));
  else if (endSeriesId) parts.push('Powtarzanie zakończone.');
  if (done) parts.push(`Wykonane.${nextOccurrenceText(done.successor)}`);
  // „Cofnij” przywraca powtarzanie sprzed zapisu: zdejmuje nowe i (jeśli było zakończone tym zapisem) wznawia stare.
  const undoRepeat = made ? () => undoChangeRepeat(made, ended, id)
    : ended ? () => undoEndSeries(ended.seriesId, ended.updatedAt, id) : null;
  // Jedno „Cofnij” dla obu: najpierw wykonanie (sprawa znów otwarta), potem powtarzanie — wznowienie serii
  // wymaga otwartego wystąpienia.
  const undoDone = done
    ? () => (done.undo ? undoOccurrence(done.undo, id) : undoComplete(id, done.doneAt, done.previousRank))
    : null;
  const undo = undoDone && undoRepeat ? async () => {
    const back = await undoDone();
    if (!back) return;
    if (made) {
      // Nowe powtarzanie + wykonanie: po cofnięciu wykonania sprawa ma inny stan niż zaraz po ustawieniu powtarzania,
      // więc undoMakeRecurring (słusznie) odmawia. Cofamy samo wykonanie i mówimy wprost, co zostaje.
      toast('Cofnięto wykonanie. Nowe powtarzanie zostaje — możesz je zmienić albo zakończyć w edycji.');
      return;
    }
    // „Zakończ” + wykonanie: wykonanie i jego cofnięcie zapisują serię na nowo — cofnięcie zakończenia sprawdza stan
    // zapisany przez TO cofnięcie, nie sprzed wykonania (inaczej „zmieniło się w międzyczasie”).
    if (back.series?.id === ended.seriesId) ended.updatedAt = back.series.updatedAt;
    await undoRepeat();
  } : undoDone ?? undoRepeat;
  toast(parts.length ? parts.join(' ') : 'Bez zmian.', undo);
  return true;
}

/**
 * Wykonanie przy zapisie edycji. Sprawa w serii (także zakończonej) przez completeOccurrence, jak na liście.
 * Gdy sprawa zmieniła się w międzyczasie — błąd (saveEdit pokaże, co zapisano, a co nie).
 */
async function completeInEdit(id) {
  const r = state.reminders.find((x) => x.id === id);
  if (r?.seriesId != null) {
    const res = await state.store.completeOccurrence(id);
    if (!res.changed) throw new Error('Sprawa zmieniła się w międzyczasie.');
    replaceInState(res.reminder);
    if (res.successor) upsertInState(res.successor);
    putSeries(res.series);
    return { undo: res.undo, successor: res.successor ?? null };
  }
  const res = await state.store.completeReminder(id);
  if (!res.changed) throw new Error('Sprawa zmieniła się w międzyczasie.');
  replaceInState(res.reminder);
  return { doneAt: res.reminder.doneAt, previousRank: res.previousRank, successor: null };
}

/** Próba opuszczenia edycji: „cancel” (zostajemy w szczegółach) albo „list”. */
function requestLeave(kind) {
  if (!isEditDirty()) {
    exitEdit({ focus: kind === 'cancel' });
    if (kind === 'list') backToList();
    return;
  }
  showLeaveWarning(kind);
}

function showLeaveWarning(kind) {
  state.edit.leave = kind;
  $('#leave-warning-text').textContent = kind === 'list'
    ? 'Masz niezapisane zmiany. Zapisać je przed powrotem na listę?'
    : 'Masz niezapisane zmiany. Odrzucić je?';
  const box = $('#leave-warning');
  box.hidden = false;
  box.focus();
}

function hideLeaveWarning() {
  $('#leave-warning').hidden = true;
}

async function resolveLeave(choice) {
  const kind = state.edit?.leave;
  if (choice === 'stay') {
    hideLeaveWarning();
    $('#edit-title').focus();
    return;
  }
  if (choice === 'save' && !(await saveEdit())) return;
  if (choice === 'discard') exitEdit({ focus: kind !== 'list' });
  if (kind === 'list') backToList();
}

// --- Zadania cykliczne: „Powtarzaj” w edycji, wykonanie i usuwanie wystąpienia ----

const WEEKDAY_NAMES = ['poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota', 'niedziela'];
const WEEKDAY_SHORT = ['pn', 'wt', 'śr', 'cz', 'pt', 'sb', 'nd'];
const REPEAT_UNITS = {
  day: (n) => plural(n, 'dzień', 'dni', 'dni'),
  week: (n) => plural(n, 'tydzień', 'tygodnie', 'tygodni'),
  month: (n) => plural(n, 'miesiąc', 'miesiące', 'miesięcy'),
  year: (n) => plural(n, 'rok', 'lata', 'lat'),
};

/** Kropka na końcu zdania, bez podwójnej po skrócie („w pn, wt.”). */
function sentence(text) {
  return text.endsWith('.') ? text : `${text}.`;
}

function seriesOf(r) {
  return r?.seriesId ? state.series.get(r.seriesId) ?? null : null;
}

/** Seria, która nadal tworzy kolejne wystąpienia (nie zakończona i nie usunięta). */
function activeSeriesOf(r) {
  const s = seriesOf(r);
  return s && s.status === 'active' && s.deletedAt === null ? s : null;
}

function putSeries(s) {
  if (s) state.series.set(s.id, s);
}

async function loadSeries() {
  state.series = new Map((await state.store.listSeries()).map((s) => [s.id, s]));
}

/**
 * Ponowny odczyt z bazy po „changed: false” albo konflikcie — np. inna karta zrobiła to już wcześniej.
 * Bez tego ekran pokazywałby stan, którego w bazie już nie ma (Codex, 4. przegląd, uwaga 6).
 */
async function resync() {
  try {
    state.reminders = await state.store.listReminders();
    await loadSeries();
  } catch {
    return; // np. karta nieaktualna — komunikat pokazuje już showDbNotice
  }
  const id = currentDetailId();
  if (id && !state.edit) fillDetail(state.reminders.find((x) => x.id === id));
  render();
}

/** Dodaje albo podmienia przypomnienie w stanie (np. nowe wystąpienie serii). */
function upsertInState(reminder) {
  state.reminders = [...state.reminders.filter((r) => r.id !== reminder.id), reminder];
}

function nextOccurrenceText(successor) {
  return successor ? ` Następne: ${describeDue(successor.due)}.` : '';
}

async function completeOccurrenceItem(r, nextId) {
  try {
    const res = await state.store.completeOccurrence(r.id);
    if (!res.changed) {
      await resync();
      toast('Ta sprawa zmieniła się w międzyczasie (np. w innej karcie) — widok odświeżony.');
      return;
    }
    replaceInState(res.reminder);
    if (res.successor) upsertInState(res.successor);
    putSeries(res.series);
    closePanels();
    render();
    const nextCheck = nextId ? itemEl(nextId)?.querySelector('.check-btn') : null;
    (nextCheck ?? viewHeading()).focus({ preventScroll: true });
    toast(`Wykonane: „${shortTitle(r.title, 40)}”.${nextOccurrenceText(res.successor)}`,
      () => undoOccurrence(res.undo, r.id));
  } catch (err) {
    await resync();
    toast(`Nie udało się oznaczyć jako wykonane. ${err?.message ?? ''}`.trim());
  }
}

/** „Cofnij” wykonania albo usunięcia wystąpienia: poprzednie wraca, następne znika (usunięte miękko). */
async function undoOccurrence(undo, id) {
  try {
    const res = await state.store.undoCompleteOccurrence(undo);
    if (!res.changed) {
      await resync();
      toast(res.reason === 'successor-changed' ? 'Nie cofnięto — następne wystąpienie zostało już zmienione.'
        : res.reason === 'series-has-open' ? 'Nie cofnięto — to zadanie cykliczne ma już inne bieżące wystąpienie.'
          : 'Nie cofnięto — zadanie zmieniło się w międzyczasie.');
      return false;
    }
    if (res.removed) state.reminders = state.reminders.filter((x) => x.id !== res.removed.id);
    for (const u of res.updated) upsertInState(u);
    await loadSeries();
    flash(id);
    refreshDetail(id);
    if (!$('#list-view').hidden) {
      render();
      itemEl(id)?.querySelector('.check-btn')?.focus({ preventScroll: true });
      itemEl(id)?.scrollIntoView({ block: 'nearest' });
    }
    // Wykonanie po zakończeniu powtarzania nie miało następnego wystąpienia — wtedy nic nie zostało usunięte.
    toast(res.removed ? 'Cofnięto — następne wystąpienie zostało usunięte.' : 'Cofnięto — sprawa znów jest aktywna.');
    return res;
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
    return false;
  }
}

async function deleteOccurrence(r) {
  try {
    const res = await state.store.completeOccurrence(r.id, { skip: true });
    if (!res.changed) { await resync(); toast('Nie usunięto — zadanie zmieniło się w międzyczasie.'); return; }
    state.reminders = state.reminders.filter((x) => x.id !== r.id);
    if (res.successor) upsertInState(res.successor);
    putSeries(res.series);
    backToList();
    // Kosz w pasku wygląda tak samo jak przy zwykłej sprawie — komunikat mówi, że powtarzanie trwa.
    toast(`Usunięto to wystąpienie: „${shortTitle(r.title, 40)}”.${res.successor ? ' Powtarzanie trwa.' : ''}`
      + nextOccurrenceText(res.successor),
      () => undoOccurrence(res.undo, r.id));
  } catch (err) {
    await resync();
    toast(`Nie udało się usunąć. ${err?.message ?? ''}`.trim());
  }
}

/** Formularz powtarzania dla edytowanej sprawy, z terminem wybranym w tej edycji. */
function resetRepeatFormForEdit() {
  const r = state.reminders.find((x) => x.id === state.edit?.id);
  if (r) resetRepeatForm({ ...r, due: state.edit.due });
}

async function undoEndSeries(seriesId, endedUpdatedAt, id) {
  try {
    const res = await state.store.undoEndSeries(seriesId, endedUpdatedAt);
    if (!res.changed) {
      await resync();
      toast(res.reason === 'no-open-occurrence'
        ? 'Nie cofnięto — to zadanie nie ma już bieżącego wystąpienia, od którego mogłoby się dalej powtarzać.'
        : 'Nie cofnięto — powtarzanie zmieniło się w międzyczasie.');
      return;
    }
    putSeries(res.series);
    if (currentDetailId() === id && !state.edit) fillDetail(state.reminders.find((x) => x.id === id));
    if (state.edit?.id === id) resetRepeatFormForEdit(); // cofnięcie w trakcie edycji: znów „Powtarza się …”
    if (!$('#list-view').hidden) render();
    toast('Powtarzanie znowu działa.');
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
  }
}

/** Ustawienie powtarzania można zmienić tylko dla otwartej sprawy bez aktywnej serii. */
function canSetRepeat(r) {
  return Boolean(r) && r.status === 'open' && !activeSeriesOf(r);
}

function selectedWeekdays() {
  return [...$('#repeat-days').querySelectorAll('.repeat-day[aria-pressed="true"]')].map((b) => Number(b.dataset.day));
}

/**
 * Odczyt formularza powtarzania. `value` — dane dla store.makeRecurring, `rule` — reguła do podglądu.
 * @returns {{value: object|null, rule?: object, error?: string}}
 */
function readRepeat(r) {
  const kind = $('#repeat-kind').value;
  if (kind === 'none') return { value: null };
  const n = Number($('#repeat-interval').value);
  if (!Number.isInteger(n) || n < 1) return { value: null, error: 'Podaj, co ile powtarzać: liczbę całkowitą od 1.' };
  const mode = kind === 'afterDone' ? 'afterDone' : 'fixed';
  let unit = kind === 'weekdays' ? 'week' : $('#repeat-unit').value;
  let interval = n;
  if (unit === 'year') { unit = 'month'; interval = n * 12; }
  if (mode === 'fixed' && !r.due) {
    return { value: null, error: 'Stały termin i dni tygodnia biorą dzień z terminu — najpierw ustaw termin przyciskiem terminu na liście. Bez terminu wybierz „Co jakiś czas od wykonania”.' };
  }
  const weekdays = kind === 'weekdays' ? selectedWeekdays() : null;
  if (weekdays && weekdays.length === 0) return { value: null, error: 'Wybierz co najmniej jeden dzień tygodnia.' };
  const rule = { mode, unit, interval, anchorDate: r.due?.date ?? todayLocal(), weekdays };
  const problems = validateRule(rule);
  if (problems.length) return { value: null, error: problems.join(' ') };
  return { value: { mode, unit, interval, weekdays }, rule };
}

function renderRepeatUnits(kind) {
  const select = $('#repeat-unit');
  const n = Math.max(1, Number($('#repeat-interval').value) || 1);
  const units = kind === 'weekdays' ? ['week'] : ['day', 'week', 'month', 'year'];
  const current = select.value || 'month';
  select.replaceChildren(...units.map((u) => {
    const o = el('option', null, REPEAT_UNITS[u](n));
    o.value = u;
    return o;
  }));
  select.value = units.includes(current) ? current : units[0];
}

function renderRepeatPreview() {
  const found = state.reminders.find((x) => x.id === state.edit?.id);
  const r = found && state.edit ? { ...found, due: state.edit.due } : found;
  const kind = $('#repeat-kind').value;
  $('#repeat-every').hidden = kind === 'none';
  $('#repeat-days').hidden = kind !== 'weekdays';
  renderRepeatUnits(kind);
  const preview = $('#repeat-preview');
  if (!r || kind === 'none') { preview.textContent = ''; return; }
  const res = readRepeat(r);
  if (res.error) { preview.textContent = res.error; return; }
  const next = nextAfterCompletion({ ...res.rule }, { due: r.due?.date ?? null, doneDate: todayLocal(), current: 0 });
  const how = res.rule.mode === 'afterDone' ? ', liczone od wykonania' : '';
  preview.textContent = `${sentence(`Powtarza się ${describeRule(res.rule)}${how}`)} `
    + (next ? `Po wykonaniu dziś następny termin: ${formatDate(next.date)}.` : 'Kolejne terminy wychodzą poza rok 2100.');
}

/** Ustawia formularz powtarzania dla edytowanej sprawy (domyślnie „Nie powtarzaj”). */
function resetRepeatForm(r) {
  const s = activeSeriesOf(r);
  // Przyciski „Dodaj powtarzanie” / „Zmień” / „Zakończ” (decyzja użytkowniczki 22.11.2026); wszystko dzieje się
  // dopiero przy „Zapisz”. Przy wykonanej sprawie (Historia) tylko opis, bez przycisków.
  const text = s ? `🔁 Powtarza się ${describeRule(s.rule)}${s.rule.mode === 'afterDone' ? ', liczone od wykonania' : ''}` : '';
  $('#repeat-current-text').textContent = text;
  $('#repeat-box').dataset.base = s ? (r.status === 'open' ? 'series' : 'plain') : (canSetRepeat(r) ? 'none' : 'off');
  setRepeatMode('idle');
  $('#repeat-kind').value = 'none';
  $('#repeat-interval').value = '1';
  $('#repeat-unit').value = '';
  const dueDay = r?.due ? isoWeekday(r.due.date) : null;
  for (const b of $('#repeat-days').querySelectorAll('.repeat-day')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.day) === dueDay));
  }
  renderRepeatPreview();
}

/**
 * Stan sekcji „Powtarzanie”. base: 'none' (można dodać), 'series' (otwarte wystąpienie serii), 'plain' (tylko opis),
 * 'off' (sekcja schowana). mode: 'idle' | 'add' | 'change' | 'end'.
 */
function setRepeatMode(mode) {
  const box = $('#repeat-box');
  const base = box.dataset.base;
  box.dataset.mode = mode;
  box.hidden = base === 'off';
  $('#repeat-current').hidden = base !== 'series' && base !== 'plain';
  $('#repeat-current').classList.toggle('repeat-ending', mode === 'end');
  $('#repeat-end-note').hidden = mode !== 'end';
  $('#repeat-field').hidden = mode !== 'add' && mode !== 'change';
  $('#repeat-add').hidden = !(base === 'none' && mode === 'idle');
  $('#repeat-change').hidden = !(base === 'series' && mode === 'idle');
  $('#repeat-end').hidden = !(base === 'series' && mode === 'idle');
  $('#repeat-back').hidden = mode === 'idle';
  $('#repeat-back').textContent = mode === 'add' ? 'Nie dodawaj' : 'Nie zmieniaj';
}

function repeatMode() {
  return $('#repeat-box').hidden ? 'idle' : $('#repeat-box').dataset.mode;
}

/** „Zakończ” albo „Zmień” z wybranym nowym powtarzaniem = zakończyć bieżące przy „Zapisz”. */
function endChosen() {
  return repeatMode() === 'end' || (repeatMode() === 'change' && repeatChosen());
}

function repeatChosen() {
  const mode = repeatMode();
  return (mode === 'add' || mode === 'change') && $('#repeat-kind').value !== 'none';
}

async function undoMakeRecurring(id, seriesId, updatedAt, previous) {
  try {
    const res = await state.store.undoMakeRecurring(id, seriesId, updatedAt, { previous });
    if (!res.changed) { await resync(); toast('Nie cofnięto — zadanie zmieniło się w międzyczasie.'); return false; }
    replaceInState(res.reminder);
    await loadSeries();
    if (currentDetailId() === id && !state.edit) fillDetail(res.reminder);
    if (!$('#list-view').hidden) render();
    toast('Cofnięto — sprawa już się nie powtarza.');
    return true;
  } catch (err) {
    toast(`Nie udało się cofnąć. ${err?.message ?? ''}`.trim());
    return false;
  }
}

/** „Cofnij” zmiany powtarzania w edycji: zdjęcie nowego powtarzania, potem przywrócenie poprzedniego. */
async function undoChangeRepeat(made, ended, id) {
  if (!(await undoMakeRecurring(made.reminder.id, made.series.id, made.reminder.updatedAt, made.previous))) return;
  if (ended) await undoEndSeries(ended.seriesId, ended.updatedAt, id);
}

function wireRepeat() {
  const days = $('#repeat-days');
  WEEKDAY_SHORT.forEach((label, i) => {
    const b = el('button', 'repeat-day', label);
    b.type = 'button';
    b.dataset.day = String(i + 1);
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', WEEKDAY_NAMES[i]);
    b.addEventListener('click', () => {
      b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
      renderRepeatPreview();
    });
    days.append(b);
  });
  $('#repeat-kind').addEventListener('change', () => {
    if ($('#repeat-kind').value === 'weekdays') $('#repeat-interval').value = '1';
    renderRepeatPreview();
  });
  $('#repeat-interval').addEventListener('input', renderRepeatPreview);
  $('#repeat-unit').addEventListener('change', renderRepeatPreview);
  const pick = (mode) => {
    // Dodaj / Zmień odsłaniają wybór od razu z pierwszym sposobem powtarzania (żeby był podgląd);
    // „Nie dodawaj” / „Nie zmieniaj” chowają wszystko i czyszczą wybór.
    const noDue = !state.edit?.due;
    $('#repeat-kind').value = mode === 'add' || mode === 'change' ? (noDue ? 'afterDone' : 'fixed') : 'none';
    setRepeatMode(mode);
    renderRepeatPreview();
    if (mode === 'add' || mode === 'change') $('#repeat-kind').focus();
    else $(mode === 'idle' ? ($('#repeat-box').dataset.base === 'none' ? '#repeat-add' : '#repeat-change') : '#repeat-back').focus();
  };
  $('#repeat-add').addEventListener('click', () => pick('add'));
  $('#repeat-change').addEventListener('click', () => pick('change'));
  $('#repeat-end').addEventListener('click', () => pick('end'));
  $('#repeat-back').addEventListener('click', () => pick('idle'));
}

// --- Usuwanie ----------------------------------------------------------------

async function deleteCurrent() {
  const id = currentDetailId();
  const r = state.reminders.find((x) => x.id === id);
  if (!r) return;
  // Otwarte wystąpienie serii (także zakończonej) usuwa się jako wystąpienie — magazyn pilnuje następcy.
  if (r.status === 'open' && r.seriesId !== null) { await deleteOccurrence(r); return; }
  try {
    const { reminder } = await state.store.deleteReminder(id);
    state.reminders = state.reminders.filter((x) => x.id !== id);
    backToList();
    toast(`Usunięto: „${shortTitle(r.title, 40)}”.`, () => undoDelete(id, reminder.deletedAt));
  } catch (err) {
    await resync(); // np. w innej karcie sprawa stała się zadaniem cyklicznym
    toast(`Nie udało się usunąć. ${err?.message ?? ''}`.trim());
  }
}

async function undoDelete(id, deletedAt) {
  try {
    const { reminder, changed } = await state.store.restoreReminder(id, deletedAt);
    if (!changed) {
      toast('Nie przywrócono — przypomnienie zmieniło się w międzyczasie.');
      return;
    }
    state.reminders = [...state.reminders.filter((x) => x.id !== id), reminder];
    flash(id);
    if (!$('#list-view').hidden) {
      render();
      itemEl(id)?.querySelector('.card-open')?.focus({ preventScroll: true });
      itemEl(id)?.scrollIntoView({ block: 'nearest' });
    }
    toast(`Przywrócono: „${shortTitle(reminder.title, 40)}”.`);
  } catch (err) {
    toast(`Nie udało się przywrócić. ${err?.message ?? ''}`.trim());
  }
}

function wireDetail() {
  // Przewinięcie przy „Wstecz” przywracamy sami — automatyczne przywracanie
  // przeglądarki potrafi nadpisać pozycję listy pozycją z widoku szczegółów.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  $('#detail-copy').append(copyIcon());
  $('#detail-edit').append(pencilIcon());
  $('#detail-delete').append(trashIcon());
  $('#detail-back').addEventListener('click', () => (state.edit ? requestLeave('list') : backToList()));
  $('#detail-copy').addEventListener('click', (e) => copyReminder(e.currentTarget.dataset.copy));
  $('#detail-edit').addEventListener('click', enterEdit);
  $('#detail-delete').addEventListener('click', deleteCurrent);
  wireRepeat();
  $('#edit-due-toggle').addEventListener('click', () => {
    if ($('#edit-due-picker').hidden) openEditPicker();
    else closeEditPicker();
  });
  $('#edit-due-clear').addEventListener('click', () => {
    state.edit.due = null;
    renderEditDue();
    closeEditPicker();
    renderRepeatPreview();
  });
  $('#edit-form').addEventListener('submit', (e) => { e.preventDefault(); saveEdit(); });
  $('#edit-focus').addEventListener('click', () => setEditFocus(!editFocusOn()));
  $('#edit-done').addEventListener('click', () => setEditDone(!editDoneOn()));
  $('#edit-cancel').addEventListener('click', () => requestLeave('cancel'));
  $('#edit-notes').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveEdit(); }
  });
  $('#leave-save').addEventListener('click', () => resolveLeave('save'));
  $('#leave-discard').addEventListener('click', () => resolveLeave('discard'));
  $('#leave-stay').addEventListener('click', () => resolveLeave('stay'));
  $('#detail-view').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (!state.edit) backToList();
    else if (!$('#leave-warning').hidden) resolveLeave('stay');
    else requestLeave('cancel');
  });
  // Zamknięcie karty lub odświeżenie z niezapisanymi zmianami → standardowe pytanie przeglądarki.
  window.addEventListener('beforeunload', (e) => {
    if (isEditDirty()) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('hashchange', applyRoute);
}

// ---------------------------------------------------------------------------
// Dodawanie (z kalendarzem do wyboru terminu)
// ---------------------------------------------------------------------------

/**
 * Za długi tytuł lub opis: komunikat zamiast cichego ucinania. Pola nie mają atrybutu maxlength,
 * bo przeglądarka ucina wtedy wklejony tekst bez ostrzeżenia (zgłoszenie użytkowniczki, 22.11.2026).
 */
function lengthProblem(title, notes) {
  const chars = (n) => `${n} ${plural(n, 'znak', 'znaki', 'znaków')}`;
  if (title.length > TITLE_MAX) {
    return `Tytuł ma ${chars(title.length)}, a może mieć najwyżej ${TITLE_MAX}. Nic nie zostało ucięte — `
      + 'przenieś dłuższą część do opisu (przycisk „+ opis”).';
  }
  const notesLength = typeof notes === 'string' ? notes.trim().length : 0;
  if (notesLength > NOTES_MAX) {
    return `Opis ma ${chars(notesLength)}, a może mieć najwyżej ${NOTES_MAX}. Nic nie zostało ucięte — skróć go przed zapisem.`;
  }
  return '';
}

function showError(message) {
  const box = $('#form-error');
  box.textContent = message;
  box.hidden = !message;
}

function renderComposerDue() {
  const toggle = $('#due-toggle');
  const text = describeDue(state.composerDue ? { date: state.composerDue, time: null } : null);
  toggle.textContent = text ? `Termin: ${text}` : 'Termin (opcjonalnie)';
  toggle.classList.toggle('is-none', !text);
  toggle.setAttribute('aria-label', text ? `Termin: ${text}. Zmień` : 'Ustal termin (opcjonalnie)');
  $('#due-clear').hidden = !text;
}

function closeComposerPicker({ focus = true } = {}) {
  const picker = $('#due-picker');
  picker.hidden = true;
  picker.replaceChildren();
  $('#due-toggle').setAttribute('aria-expanded', 'false');
  if (focus) $('#due-toggle').focus();
}

function openComposerPicker() {
  const picker = $('#due-picker');
  const cal = createCalendar({
    value: state.composerDue,
    label: 'Wybierz termin nowego przypomnienia',
    onSelect: (date) => {
      state.composerDue = date;
      renderComposerDue();
      closeComposerPicker({ focus: false });
      $('#title').focus();
    },
    onCancel: () => closeComposerPicker(),
  });
  picker.replaceChildren(cal);
  picker.hidden = false;
  $('#due-toggle').setAttribute('aria-expanded', 'true');
  cal.focusGrid();
}

function setNotesFieldOpen(open) {
  $('#notes-field').hidden = !open;
  // Raz odsłonięte pole zostaje widoczne do dodania przypomnienia — nie da się
  // ukryć wpisanego opisu (ukryty tekst trafiłby do zapisu niezauważony).
  $('#notes-toggle').hidden = open;
  $('#notes-toggle').setAttribute('aria-expanded', String(open));
}

function wireForm() {
  const form = $('#add-form');
  const titleInput = $('#title');
  const notesInput = $('#notes');

  $('#notes-toggle').addEventListener('click', () => {
    setNotesFieldOpen(true);
    notesInput.focus();
  });
  notesInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
  });

  // Sekcja K: pole treści rośnie razem z tekstem; Enter dodaje, Shift+Enter robi nową linię.
  // Podczas składania znaków (IME, klawiatury ekranowe z podpowiedziami) Enter zatwierdza wybór, a nie formularz.
  const fitTitle = () => {
    titleInput.style.height = 'auto';
    titleInput.style.height = `${titleInput.scrollHeight}px`;
  };
  titleInput.addEventListener('input', fitTitle);
  titleInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    form.requestSubmit();
  });
  form.addEventListener('reset', () => requestAnimationFrame(fitTitle));

  $('#due-toggle').addEventListener('click', () => {
    if ($('#due-picker').hidden) openComposerPicker();
    else closeComposerPicker();
  });
  $('#due-clear').addEventListener('click', () => {
    state.composerDue = null;
    renderComposerDue();
    closeComposerPicker({ focus: false });
    $('#due-toggle').focus();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    // Pierwsza linia → tytuł (ucięty przy ok. 80 znakach), reszta → opis; przy uciętym tytule opis ma cały tekst.
    const { title, notes } = splitEntry(titleInput.value, notesInput.value);
    if (!title) {
      showError('Wpisz treść przypomnienia.');
      titleInput.focus();
      return;
    }
    const tooLong = lengthProblem(title, notes);
    if (tooLong) {
      showError(tooLong);
      titleInput.focus();
      return;
    }
    try {
      const saved = await state.store.addReminder({ title, notes, due: state.composerDue });
      state.reminders = [...state.reminders, saved];
      render();
      showError('');
      form.reset();
      state.composerDue = null;
      renderComposerDue();
      closeComposerPicker({ focus: false });
      setNotesFieldOpen(false);
      titleInput.focus();
      // Nowe przypomnienie NIE trafia samo do „Na teraz” — o tym decyduje użytkowniczka.
      // „Edytuj” w komunikacie: od razu termin, „Na teraz” albo powtarzanie, bez szukania sprawy na liście.
      const where = state.view === 'focus' ? ' do listy „Wszystkie”' : '';
      toast(`Dodano${where}: „${shortTitle(saved.title, 40)}”.`, () => {
        state.pendingEditId = saved.id;
        openDetail(saved.id);
      }, { label: 'Edytuj' });
    } catch (err) {
      // Wpisany tytuł, opis i termin zostają — nic nie ginie po cichu.
      showError(err?.name === 'StaleDatabaseError'
        ? `Nie zapisano. ${err.message}`
        : `Nie udało się zapisać. Treść została w polu — spróbuj ponownie. (${err?.message ?? 'nieznany błąd'})`);
    }
  });
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

/** Trwały komunikat nad aplikacją (inna karta blokuje aktualizację albo ją wykonała). */
// ---------------------------------------------------------------------------
// Blokada w trakcie pracy (ADR 0004, krok 3d): „Zablokuj”, bezczynność, opcjonalnie ukrycie karty.
// Przy blokadzie treść znika z ekranu i z DOM; to, co było wpisane, a niezapisane (formularz dodawania,
// edycja, wyszukiwanie w Historii), czeka w pamięci i wraca po odblokowaniu.

const ACTIVITY_EVENTS = ['keydown', 'pointerdown', 'touchstart', 'wheel'];
/** Panel bezpieczeństwa (wireSecurityPanel) — blokada czyści z niego dane wrażliwe. */
let securityUi = null;
/** Panel synchronizacji (6B.5): blokada ją wstrzymuje, odblokowanie wznawia; zmiany w magazynie ją budzą. */
let syncUi = null;

// Metody magazynu, które tylko czytają albo dotyczą blokady — po pozostałych synchronizacja dostaje sygnał zmiany
// (cykl za kilka sekund; gdy synchronizacja nie działa, sygnał nic nie robi).
const READ_ONLY = /^(get|list|export|inspect|open|close|lock|unlock|lockScreen|unlockScreen|cancel|prepare)/;
/** Magazyn z powiadamianiem synchronizacji o zmianach. */
function withChangeNotify(store) {
  return new Proxy(store, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function' || typeof prop !== 'string' || READ_ONLY.test(prop)) return value;
      return async (...args) => {
        const result = await value.apply(target, args);
        syncUi?.notifyChange();
        return result;
      };
    },
  });
}
const lock = {
  available: false,  // szyfrowanie włączone i odblokowane hasłem
  locked: false,     // trwa blokada (ekran PIN-u albo hasła)
  lastActivity: Date.now(),
  autoLockMinutes: 5,
  lockOnHide: false,
  timer: null,
};

/** Wartości pól z treścią, które trzeba przechować na czas blokady (selektor → wartość). */
const DRAFT_FIELDS = ['#title', '#notes', '#edit-title', '#edit-notes', '#history-query'];

function noteActivity() { lock.lastActivity = Date.now(); }

/** Wczytuje ustawienia blokady i włącza/wyłącza przycisk oraz licznik bezczynności. */
async function refreshLock() {
  let info;
  try { info = await state.store.getEncryption(); } catch { return; }
  lock.available = info.enabled && !info.locked && info.state === 'on';
  $('#lock-btn').hidden = !lock.available;
  if (lock.available) {
    try {
      const s = await state.store.getLockSettings();
      lock.autoLockMinutes = s.autoLockMinutes;
      lock.lockOnHide = s.lockOnHide;
    } catch { /* zostają poprzednie */ }
    noteActivity();
    if (!lock.timer) lock.timer = setInterval(checkIdle, 10_000);
  } else if (lock.timer) {
    clearInterval(lock.timer);
    lock.timer = null;
  }
}

/** Bezczynność liczona z różnicy czasu (nie ufamy samemu setTimeout przy ukrytej karcie). */
function checkIdle() {
  if (!lock.available || lock.locked) return;
  if (Date.now() - lock.lastActivity >= lock.autoLockMinutes * 60_000) lockApp();
}

async function lockApp() {
  if (!lock.available || lock.locked) return;
  lock.locked = true;
  try {
    await state.store.lockScreen();
  } catch { /* np. karta nieaktualna — i tak chowamy treść */ }
  // Synchronizacja: panel czyszczony od razu, zatrzymanie w tle — treść znika z ekranu bez czekania na PouchDB
  // (Codex, uwaga 4). Sesje są już unieważnione przez lockScreen, więc nic nie wyjdzie do serwera.
  syncUi?.stop().catch(() => {});
  const views = { list: !$('#list-view').hidden, detail: !$('#detail-view').hidden, settings: !$('#settings-view').hidden };
  const drafts = new Map(DRAFT_FIELDS.map((sel) => [sel, $(sel)?.value ?? '']));
  for (const sel of DRAFT_FIELDS) if ($(sel)) $(sel).value = '';
  hideToast();
  // Treść znika z DOM: puste listy i szczegóły (render z pustym stanem).
  state.reminders = [];
  state.series = new Map();
  render();
  for (const sel of ['#detail-title', '#detail-due', '#detail-notes']) $(sel).textContent = '';
  // Porównanie wersji (odszyfrowane) — też znika od razu; syncUi.stop() czyści je razem z panelem (Codex, uwaga 1).
  const conflictBox = $('#detail-conflict');
  conflictBox.replaceChildren();
  conflictBox.hidden = true;
  conflictBox.dataset.id = '';
  // Etykiety przycisków szczegółów zawierają tytuł (dla czytnika ekranu) — też znikają; fillDetail je odtworzy.
  for (const sel of ['#detail-copy', '#detail-edit', '#detail-delete']) $(sel).removeAttribute('aria-label');
  // Panel importu/eksportu może trzymać wpisane hasło albo odszyfrowaną kopię — blokada go zamyka (import anulowany,
  // dane bez zmian).
  $('#import-panel').replaceChildren();
  $('#import-panel').hidden = true;
  securityUi?.clearSensitive(); // hasła, PIN-y i kod odzyskiwania z panelu bezpieczeństwa (Codex, uwaga 3)
  hideApp();
  $('#lock-btn').hidden = true;
  $('#settings-btn').hidden = true;

  let result = await askPin({ store: state.store });
  if (!result.ok) {
    await askPassword({ store: state.store, toast, reason: passwordReason(result.reason), hide: hideApp, restore: () => {} });
  }

  // Odblokowane: pola wracają, dane są czytane na nowo.
  for (const [sel, value] of drafts) if ($(sel)) $(sel).value = value;
  $('#list-view').hidden = !views.list;
  $('#detail-view').hidden = !views.detail;
  $('#settings-view').hidden = !views.settings;
  $('#settings-btn').hidden = false;
  lock.locked = false;
  noteActivity();
  await resync();
  const id = currentDetailId();
  if (id) fillDetail(state.reminders.find((x) => x.id === id)); // także w trybie edycji (pola edycji są osobno)
  await refreshLock();
  syncUi?.start().catch(() => {});
}

function wireLock() {
  for (const type of ACTIVITY_EVENTS) document.addEventListener(type, noteActivity, { capture: true, passive: true });
  $('#lock-btn').addEventListener('click', () => lockApp());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (lock.lockOnHide) lockApp();
    } else {
      checkIdle(); // po powrocie do karty — czy minął czas blokady
      if (!lock.locked) syncUi?.onVisible();
    }
  });
  // Przejście do innego okna (karta zostaje widoczna) — tylko gdy włączone w ustawieniach.
  window.addEventListener('blur', () => { if (lock.lockOnHide) lockApp(); });
}

/** Ukrycie całej treści aplikacji na czas ekranu hasła (widok listy i szczegóły). */
function hideApp() {
  $('#list-view').hidden = true;
  $('#detail-view').hidden = true;
  $('#settings-view').hidden = true;
}

/** Przywrócenie widoku po odblokowaniu — szczegóły wracają według adresu. */
function showApp() {
  $('#list-view').hidden = false;
}

function showDbNotice(text, { reload = false } = {}) {
  $('#db-notice-text').textContent = text;
  $('#db-notice-reload').hidden = !reload;
  $('#db-notice').hidden = false;
}

function hideDbNotice() {
  $('#db-notice').hidden = true;
}

/**
 * Kopia przed migracją (przegląd Codex, uwaga 4): baza w przeglądarce ma starszą wersję niż aplikacja.
 * Zanim otworzymy ją w nowej wersji (co uruchamia migrację), proponujemy pobranie kopii danych
 * w ich OBECNEJ wersji. Obietnica kończy się dopiero po decyzji użytkowniczki.
 * Obsługa przycisków przez właściwości onclick: przy ponownym pokazaniu ekranu zastępuje poprzednią.
 */
function confirmUpgrade(info) {
  const screen = $('#upgrade-screen');
  const status = $('#upgrade-status');
  const backupBtn = $('#upgrade-backup');
  const continueBtn = $('#upgrade-continue');
  let saved = false;
  let warned = false;
  status.textContent = '';
  backupBtn.className = 'btn-primary';
  continueBtn.className = 'btn-secondary';
  $('#list-view').hidden = true;
  screen.hidden = false;
  $('#upgrade-title').focus();

  backupBtn.onclick = async () => {
    try {
      const data = await readCurrentData(dbName());
      const now = new Date();
      // Wersja z ODCZYTANYCH danych musi się zgadzać z tą na ekranie, a gotowy plik musi się wczytać
      // jak przy imporcie — dopiero wtedy zapisujemy i mówimy „zapisano” (Codex, 2. przegląd, uwaga 2).
      const result = buildVerifiedBackup(data, info.version, { now });
      if (!result.ok) {
        status.textContent = result.error;
        if (result.changed) {
          showDbNotice('Dane Teraz zmieniły się w innej karcie. Przeładuj stronę, żeby zobaczyć ich aktualny stan.', { reload: true });
        }
        return;
      }
      const file = await saveTextFile(backupFileName(now), result.text);
      saved = true;
      status.textContent = `Zapisano kopię: ${savedLabel(file)} (${countReminders(result.count)}). Plik jest nieszyfrowany.`;
      continueBtn.className = 'btn-primary';
      backupBtn.className = 'btn-secondary';
    } catch (err) {
      status.textContent = `Nie udało się zapisać kopii. Aktualizacja nie została wykonana. (${err?.message ?? 'nieznany błąd'})`;
    }
  };

  return new Promise((resolve) => {
    continueBtn.onclick = () => {
      if (!saved && !warned) {
        warned = true;
        status.textContent = 'Nie pobrano kopii. Kliknij „Aktualizuj teraz” jeszcze raz, aby kontynuować bez kopii.';
        return;
      }
      screen.hidden = true;
      $('#list-view').hidden = false;
      resolve();
    };
  });
}

/**
 * Otwiera bazę. Aktualizacja starszej bazy wymaga potwierdzenia na ekranie aktualizacji, a zgoda jest
 * sprawdzana także w samej migracji: jeśli inna karta zmieniła bazę między sprawdzeniem a otwarciem,
 * migracja się przerywa i ekran pojawia się ponownie (Codex, 2. przegląd, uwaga 1).
 */
/**
 * Nazwa bazy. Test uruchomienia aplikacji (tests/app-smoke.test.js) otwiera ją w ramce na osobnej, tymczasowej bazie:
 * nazwa z sessionStorage, tylko z przedrostkiem „teraz-test-” — zwykłe uruchomienie zawsze używa bazy „teraz”.
 */
function dbName() {
  try {
    const name = sessionStorage.getItem('teraz-test-db');
    if (name && /^teraz-test-[0-9a-z-]+$/.test(name)) return name;
  } catch { /* brak sessionStorage — zwykła baza */ }
  return DEFAULT_DB_NAME;
}

async function openWithConsent(handlers) {
  for (;;) {
    const info = await inspectDatabase(dbName());
    let allowUpgradeFrom = null;
    if (info.exists && upgradeNeedsConsent(info.version)) {
      await confirmUpgrade(info);
      allowUpgradeFrom = info.version;
    }
    try {
      return await openStore({ ...handlers, name: dbName(), allowUpgradeFrom });
    } catch (err) {
      if (err?.name !== 'UpgradeNotConfirmedError') throw err;
      // Baza zmieniła się w międzyczasie — sprawdzamy ją jeszcze raz i pytamy ponownie.
    }
  }
}

async function start() {
  $('#db-notice-reload').addEventListener('click', () => location.reload());
  try {
    state.store = await openWithConsent({
      onBlocked: () => showDbNotice('Teraz jest otwarte w innej karcie w starszej wersji, więc aktualizacja danych czeka. '
        + 'Zamknij tamtą kartę albo ją przeładuj — ta karta dokończy otwieranie sama.'),
      onStale: () => showDbNotice('Teraz zaktualizowano w innej karcie. Ta karta jest nieaktualna, więc zapisy są wstrzymane, '
        + 'żeby nic nie zginęło. Skopiuj wpisaną treść, jeśli jest, i przeładuj stronę.', { reload: true }),
    });
    hideDbNotice();
  } catch (err) {
    showError(`Nie można otworzyć lokalnej bazy danych. ${err?.message ?? ''}`.trim());
    return;
  }
  state.store = withChangeNotify(state.store);

  // Zaszyfrowana baza (ADR 0004): zanim pokaże się jakakolwiek treść — hasło (albo kod odzyskiwania).
  const encryption = await state.store.getEncryption();
  if (encryption.corrupt) {
    showEncryptionCorrupt({ hide: hideApp });
    return;
  }
  if (encryption.locked) {
    await askPassword({ store: state.store, toast, hide: hideApp, restore: showApp });
  }

  try {
    applyFocusSetting((await state.store.getAppSettings()).focus);
  } catch { applyFocusSetting(true); } // bez odczytu — domyślnie, jak dotąd
  state.reminders = await state.store.listReminders();
  await loadSeries();
  render();
  renderComposerDue();
  $('#toast-close').addEventListener('click', hideToast);
  wireForm();
  wireList();
  wireViews();
  wireDetail();
  wireSettings();
  applyRoute(); // np. odświeżenie strony na adresie szczegółów

  const backup = wireBackupPanel({
    store: state.store,
    toast,
    onImported: async () => {
      closePanels();
      await resync(); // także otwarte szczegóły — pokazują dane z importu albo „Nie znaleziono”
    },
    onSuggestEncryption: () => securityUi?.startEnable(),
    onAdopted: async () => { await securityUi?.refresh(); syncUi?.start().catch(() => {}); }, // stan, „Zablokuj”, nowy klucz
  });
  securityUi = wireSecurityPanel({
    store: state.store, toast, exportBackup: backup.exportToFile,
    setEncrypted: (on) => { backup.setEncrypted(on); refreshLock(); syncUi?.refresh(); },
  });
  syncUi = wireSyncPanel({
    store: state.store, toast, onRemoteChanges: () => resync(),
    // Konflikty (6B.4b): etykiety na liście, ramka w szczegółach, porównanie w panelu.
    labelFor: (type, id) => (type === 'reminder' ? state.reminders.find((x) => x.id === id)?.title ?? 'Sprawa (usunięta z listy)'
      : type === 'category' ? 'Kategoria' : `Powtarzanie: ${state.series.get(id) ? describeRule(state.series.get(id).rule) : '—'}`),
    shownRecord: async (type, id) => {
      try {
        if (type === 'reminder') return await state.store.getReminder(id);
        if (type === 'series') return (await state.store.listSeries()).find((x) => x.id === id) ?? null;
      } catch { /* brak — bez oznaczenia „teraz widoczna” */ }
      return undefined;
    },
    onConflicts: (list) => {
      const ids = new Set(list.filter((c) => c.type === 'reminder').map((c) => c.id));
      const same = ids.size === state.conflicts.size && [...ids].every((x) => state.conflicts.has(x));
      if (same) return;
      state.conflicts = ids;
      render();
      const id = currentDetailId();
      if (id) { $('#detail-conflict').dataset.id = ''; fillDetailConflict(state.reminders.find((x) => x.id === id)); }
    },
    onResolved: async () => {
      $('#detail-conflict').dataset.id = '';
      await resync();
      const id = currentDetailId();
      if (id && !state.edit) fillDetail(state.reminders.find((x) => x.id === id));
    },
  });
  wireLock();
  onBackButton(handleBack); // tylko w aplikacji na Androidzie (platform.js); w przeglądarce nic się nie zmienia
  await refreshLock();
  syncUi.start().catch(() => {}); // tylko gdy skonfigurowana i odblokowane

  const persisted = await requestPersistentStorage().catch(() => null);
  if (persisted === false) {
    $('#storage-status').textContent =
      'Dane zapisują się tylko na tym urządzeniu. Przeglądarka nie potwierdziła trwałego przechowywania — zainstaluj aplikację, aby je zapewnić.';
  }
}

start();
