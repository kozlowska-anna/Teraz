// Sekcja „Bezpieczeństwo” w panelu „Kopia zapasowa i bezpieczeństwo” (ADR 0004, krok 3b): włączanie szyfrowania.
// Kroki: ostrzeżenie → świeża kopia → hasło i PIN → kod odzyskiwania (ekran / wydruk) → wpisanie dwóch grup kodu →
// szyfrowanie z postępem. Do chwili potwierdzenia kodu baza się nie zmienia (prepareEncryption trzyma klucz w pamięci).
// Hasła, PIN i kod nigdy nie trafiają do localStorage, adresu ani komunikatów; treść wstawiana przez textContent.

import { checkPassword, checkPin, parseRecoveryCode, PASSWORD_MIN_LENGTH, WrongSecretError } from './crypto.js';
import { eyeIcon } from './icons.js';

const $ = (sel) => document.querySelector(sel);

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

let fieldSeq = 0;
/** Pole formularza z etykietą i miejscem na błąd (powiązane przez aria-describedby). Używa go też backup-ui.js. */
/**
 * Skrót klucza do porównania urządzeń (wniosek z odbioru fazy 2, 30.11.2026): początek identyfikatora (8 znaków —
 * tak odczytywany z nagłówka kopii) i koniec (4 znaki losowej części UUIDv7 — początek to tylko czas utworzenia, więc
 * dwa klucze z tej samej minuty miałyby ten sam). Np. „01a212a1…3f9c”.
 */
export function keyFingerprint(keyId) {
  const hex = typeof keyId === 'string' ? keyId.replace(/-/g, '').toLowerCase() : '';
  return /^[0-9a-f]{32}$/.test(hex) ? `${hex.slice(0, 8)}…${hex.slice(-4)}` : null;
}

export function field(label, { type = 'password', autocomplete = 'off', inputmode, hint } = {}) {
  const id = `sec-field-${++fieldSeq}`;
  const wrap = el('div', 'sec-field');
  const lab = el('label', 'edit-label', label);
  lab.htmlFor = id;
  const input = el('input', 'edit-input');
  input.id = id;
  input.type = type;
  input.autocomplete = autocomplete;
  input.spellcheck = false;
  if (inputmode) input.inputMode = inputmode;
  const help = el('p', 'sec-hint', hint ?? '');
  help.id = `${id}-hint`;
  help.hidden = !hint;
  const err = el('p', 'sec-error');
  err.id = `${id}-err`;
  err.hidden = true;
  input.setAttribute('aria-describedby', `${help.id} ${err.id}`);
  if (type === 'password') {
    // „Oko”: pokazuje wpisane hasło/PIN, żeby sprawdzić literówki (prośba z odbioru 25.11.2026). Domyślnie ukryte;
    // blokada i wyczyszczenie panelu przywracają ukrycie (hideSecrets).
    input.dataset.secret = '1';
    const reveal = el('button', 'reveal-btn');
    reveal.type = 'button';
    reveal.setAttribute('aria-controls', id);
    const show = (visible) => {
      input.type = visible ? 'text' : 'password';
      reveal.setAttribute('aria-pressed', String(visible));
      reveal.setAttribute('aria-label', `${visible ? 'Ukryj' : 'Pokaż'}: ${label}`);
      reveal.title = visible ? 'Ukryj' : 'Pokaż';
      reveal.replaceChildren(eyeIcon(visible));
    };
    reveal.addEventListener('click', () => { show(input.type === 'password'); input.focus(); });
    reveal.hideSecret = () => show(false);
    show(false);
    const row = el('div', 'sec-input-row');
    row.append(input, reveal);
    wrap.append(lab, row, help, err);
  } else {
    wrap.append(lab, input, help, err);
  }
  const setError = (msg) => {
    err.textContent = msg ?? '';
    err.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  };
  return { wrap, input, setError };
}

/** Przywraca ukrycie wszystkich odsłoniętych haseł w `root` (blokada, czyszczenie panelu). */
export function hideSecrets(root) {
  for (const b of root.querySelectorAll('.reveal-btn')) b.hideSecret?.();
}

/** Dwie różne, losowe grupy kodu (numerowane od 1), rosnąco. */
function pickGroups(count) {
  const r = new Uint32Array(2);
  crypto.getRandomValues(r);
  const a = r[0] % count;
  let b = r[1] % (count - 1);
  if (b >= a) b++;
  return [a, b].sort((x, y) => x - y).map((i) => i + 1);
}

/** Grupa kodu wpisana przez człowieka, jak w parseRecoveryCode: bez wielkości liter i spacji, O → 0, I/L → 1. */
function normalizeGroup(text) {
  return text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/**
 * @param {{store: object, toast: (msg: string) => void, exportBackup: () => Promise<string|null>,
 *          setEncrypted: (on: boolean) => void}} deps
 */
export function wireSecurityPanel({ store, toast, exportBackup, setEncrypted }) {
  const panel = $('#security-panel');
  let busy = false; // trwa szyfrowanie — panelu nie da się przełączyć ani anulować
  // Pokolenie panelu: blokada je podbija (clearSensitive). Operacja, która czekała na coś asynchronicznego
  // (np. prepareRekey — PBKDF2 trwa sekundę), po powrocie sprawdza, czy jest nadal aktualna; jeśli nie,
  // anuluje to, co przygotowała, i niczego nie pokazuje (Codex, potwierdzenie poprawek, uwaga 3).
  let generation = 0;
  /** Przygotowanie wymiany klucza odporne na blokadę w trakcie; null = blokada przyszła w międzyczasie. */
  const prepareRekeyGuarded = async (password, newPassword) => {
    const gen = generation;
    const result = await store.prepareRekey(password, newPassword);
    if (gen !== generation) { store.cancelRekey(); return null; }
    return result;
  };

  function show(children, focus) {
    panel.replaceChildren(...children);
    (focus ?? panel).focus();
  }

  function clearPrint() {
    const box = $('#print-code');
    box.replaceChildren();
    document.body.classList.remove('printing-code');
  }

  /** Rezygnacja przed potwierdzeniem kodu: klucz i kod znikają z pamięci, baza bez zmian. */
  function cancel() {
    store.cancelEncryption();
    clearPrint();
    renderStatus();
    toast('Szyfrowanie nie zostało włączone. Nic nie zmieniono.');
  }

  let statusSeq = 0; // tylko ostatnie wywołanie renderStatus rysuje panel (odczyty są asynchroniczne)
  async function renderStatus() {
    const seq = ++statusSeq;
    let info;
    try {
      info = await store.getEncryption();
    } catch (err) {
      show([el('p', 'sec-error', `Nie udało się odczytać stanu szyfrowania. ${err?.message ?? ''}`.trim())]);
      return;
    }
    if (seq !== statusSeq) return;
    setEncrypted(info.enabled);
    if (info.enabled) {
      const text = info.state === 'on' ? 'Szyfrowanie jest włączone.'
        : info.state === 'migrating' ? 'Szyfrowanie jest włączane — dokończy się przy następnym odblokowaniu.'
          : info.state === 'disabling' ? 'Szyfrowanie jest wyłączane — dokończy się przy następnym odblokowaniu.'
            : info.state === 'rekeying' ? 'Trwa wymiana klucza — dokończy się przy następnym odblokowaniu (nowym hasłem).'
              : 'Dane szyfrowania są uszkodzone. Nic nie jest zmieniane.';
      panel.replaceChildren(el('p', 'sec-status', text));
      const fingerprint = keyFingerprint(info.keyId);
      if (info.state === 'on' && fingerprint) {
        panel.append(el('p', 'sec-hint', `Skrót klucza: ${fingerprint}. Urządzenia z synchronizacją powinny mieć `
          + 'ten sam — to samo hasło nie oznacza jeszcze tego samego klucza.'));
      }
      if (info.state === 'on' && !info.locked) await renderSettings(seq);
      return;
    }
    panel.replaceChildren(
      el('p', 'sec-status', 'Szyfrowanie jest wyłączone.'),
      el('p', 'data-warning', 'Po włączeniu tytuły, opisy i nazwy kategorii są zapisywane zaszyfrowane, a Teraz '
        + 'przy otwarciu prosi o hasło. Terminy, stan i powtarzanie zostają jawne (są potrzebne do działania).'),
      el('div', 'data-actions'),
    );
    panel.lastChild.append(button('Włącz szyfrowanie…', 'btn-secondary', renderWarning));
  }

  // --- Krok 1: ostrzeżenie i świeża kopia -----------------------------------

  function renderWarning() {
    const title = el('h4', 'sec-title', 'Włączanie szyfrowania — przeczytaj, zanim zaczniesz');
    title.tabIndex = -1;
    const list = el('ul', 'sec-list');
    for (const t of [
      'Jeśli zapomnisz hasło i zgubisz kod odzyskiwania, danych nie da się odzyskać. Nikt nie ma do nich zapasowego klucza.',
      'Szyfrowane są tytuły, opisy i nazwy kategorii. Terminy, stan spraw i powtarzanie zostają jawne.',
      'Kopie zapisane wcześniej (np. w Pobranych) zostają nieszyfrowane — po włączeniu przenieś je poza komputer albo usuń.',
      'Przeglądarka może jeszcze przez jakiś czas trzymać dawne, jawne dane w swoich plikach. Tego nie da się wymusić.',
      'Po włączeniu kopie zapasowe będą zaszyfrowane. Teraz zapiszesz jeszcze kopię jawną — na wypadek, gdyby coś poszło nie tak.',
      'Szyfrowanie chroni przed kimś, kto skopiuje pliki przeglądarki. Nie chroni odblokowanej aplikacji.',
    ]) list.append(el('li', null, t));

    const backupNote = el('p', 'sec-hint', 'Najpierw zapisz świeżą kopię (plik nieszyfrowany, jak dotąd).');
    const next = button('Dalej', 'btn-primary', renderSecrets);
    next.disabled = true;
    const save = button('Zapisz kopię teraz', 'btn-secondary', async () => {
      save.disabled = true;
      const name = await exportBackup();
      save.disabled = false;
      if (name) {
        backupNote.textContent = `Kopia zapisana: ${name}. Możesz przejść dalej.`;
        next.disabled = false;
        next.focus();
      }
    });
    const actions = el('div', 'data-actions');
    actions.append(save, next, button('Anuluj', 'btn-secondary', () => { renderStatus(); panel.focus(); }));
    show([title, list, backupNote, actions], title);
  }

  // --- Krok 2: hasło i PIN ----------------------------------------------------

  function renderSecrets() {
    const title = el('h4', 'sec-title', 'Hasło i PIN');
    title.tabIndex = -1;
    const pw = field('Hasło', { autocomplete: 'new-password',
      hint: `Co najmniej ${PASSWORD_MIN_LENGTH} znaków. Najłatwiej: kilka zwykłych słów, np. „zielony kubek pod oknem”.` });
    const pw2 = field('Powtórz hasło', { autocomplete: 'new-password' });
    const pin = field('PIN', { inputmode: 'numeric', autocomplete: 'off',
      hint: 'Od 4 do 8 cyfr. Odblokowuje ekran w trakcie pracy; nie otwiera danych po zamknięciu karty.' });
    const pin2 = field('Powtórz PIN', { inputmode: 'numeric', autocomplete: 'off' });
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');

    const next = button('Dalej', 'btn-primary', async () => {
      for (const f of [pw, pw2, pin, pin2]) f.setError(null);
      const problems = [
        [pw, checkPassword(pw.input.value)],
        [pw2, pw.input.value !== pw2.input.value ? 'Hasła się różnią.' : null],
        [pin, checkPin(pin.input.value)],
        [pin2, pin.input.value !== pin2.input.value ? 'PIN-y się różnią.' : null],
      ].filter(([, msg]) => msg);
      if (problems.length) {
        for (const [f, msg] of problems) f.setError(msg);
        problems[0][0].input.focus();
        return;
      }
      next.disabled = true;
      status.textContent = 'Tworzę klucz… (to trwa około sekundy)';
      try {
        const { recoveryCode } = await store.prepareEncryption(pw.input.value, { pin: pin.input.value });
        for (const f of [pw, pw2, pin, pin2]) f.input.value = '';
        renderCode(recoveryCode);
      } catch (err) {
        next.disabled = false;
        status.textContent = `Nie udało się utworzyć klucza. ${err?.message ?? ''}`.trim();
      }
    });
    const actions = el('div', 'data-actions');
    actions.append(next, button('Anuluj', 'btn-secondary', cancel));
    show([title, pw.wrap, pw2.wrap, pin.wrap, pin2.wrap, status, actions], title);
  }

  // --- Krok 3: kod odzyskiwania -------------------------------------------------

  /** Przebieg włączania szyfrowania (kroki kodu i potwierdzenia są wspólne z „Nowy kod odzyskiwania”). */
  const ENABLE_FLOW = {
    cancel,
    intro: 'Ten kod otworzy dane, jeśli zapomnisz hasło. Pokazuję go tylko teraz — nigdzie nie '
      + 'jest zapisywany. Wydrukuj go albo przepisz na kartkę i trzymaj poza komputerem (nie w pliku obok Teraz).',
    goLabel: 'Włącz szyfrowanie',
    workingText: 'Szyfruję… Zamknięcie karty teraz nie psuje danych: dokończę przy następnym odblokowaniu.',
    run: (onProgress) => store.confirmEncryption({ onProgress }),
    failText: (err) => `Szyfrowanie nie zostało dokończone. ${err?.message ?? ''} `
      + 'Dane są bezpieczne; przeładuj stronę i odblokuj Teraz hasłem, żeby dokończyć.',
    onFail: () => setEncrypted(true),
    done: () => renderDone(),
  };

  function renderCode(code, flow = ENABLE_FLOW) {
    const groups = code.split('-');
    const title = el('h4', 'sec-title', 'Kod odzyskiwania');
    title.tabIndex = -1;
    const intro = el('p', null, flow.intro);
    const box = el('ol', 'sec-code');
    box.setAttribute('aria-label', 'Kod odzyskiwania, grupy po kolei');
    groups.forEach((g, i) => {
      const li = el('li');
      li.append(el('span', 'sec-code-n', `${i + 1}.`), el('span', null, g));
      box.append(li);
    });

    const print = button('Drukuj', 'btn-secondary', () => {
      const out = $('#print-code');
      out.replaceChildren(
        el('p', 'print-code-title', 'Teraz — kod odzyskiwania'),
        el('p', 'print-code-value', code),
        el('p', null, `Wydrukowano: ${new Date().toLocaleString('pl-PL')}. Kod otwiera dane, gdy zapomnisz hasła. `
          + 'Trzymaj go poza komputerem.'),
      );
      document.body.classList.add('printing-code');
      window.addEventListener('afterprint', clearPrint, { once: true });
      window.print();
    });
    const next = button('Zapisałam kod — dalej', 'btn-primary', () => { clearPrint(); renderConfirm(code, flow); });
    const actions = el('div', 'data-actions');
    actions.append(print, next, button('Anuluj', 'btn-secondary', flow.cancel));
    show([title, intro, box, actions], title);
  }

  // --- Krok 4: potwierdzenie dwóch grup ----------------------------------------

  function renderConfirm(code, flow = ENABLE_FLOW) {
    const groups = code.split('-');
    const [a, b] = pickGroups(groups.length);
    const title = el('h4', 'sec-title', 'Sprawdźmy, czy kod jest zapisany');
    title.tabIndex = -1;
    const intro = el('p', null, `Wpisz z kartki grupę ${a}. i ${b}. (po 4 znaki).`);
    const fa = field(`Grupa ${a}.`, { type: 'text' });
    const fb = field(`Grupa ${b}.`, { type: 'text' });
    for (const f of [fa, fb]) { f.input.maxLength = 9; f.input.autocapitalize = 'characters'; }
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const bar = el('progress', 'sec-progress');
    bar.max = 1;
    bar.value = 0;
    bar.hidden = true;

    const go = button(flow.goLabel, 'btn-primary', async () => {
      fa.setError(null);
      fb.setError(null);
      const okA = normalizeGroup(fa.input.value) === groups[a - 1];
      const okB = normalizeGroup(fb.input.value) === groups[b - 1];
      if (!okA) fa.setError('Ta grupa się nie zgadza.');
      if (!okB) fb.setError('Ta grupa się nie zgadza.');
      if (!okA || !okB) { (okA ? fb : fa).input.focus(); return; }
      if (!parseRecoveryCode(code)) { status.textContent = 'Kod jest niepoprawny — zacznij od nowa.'; return; }

      busy = true;
      go.disabled = true;
      back.disabled = true;
      stop.disabled = true;
      status.textContent = flow.workingText;
      try {
        await flow.run(({ done, total }) => {
          bar.hidden = false;
          bar.max = Math.max(total, 1);
          bar.value = done;
          bar.textContent = `${done} z ${total}`;
        });
        busy = false;
        clearPrint();
        flow.done();
      } catch (err) {
        status.textContent = flow.failText(err);
        status.setAttribute('role', 'alert');
        flow.onFail?.();
      } finally {
        busy = false;
      }
    });
    const back = button('Pokaż kod jeszcze raz', 'btn-secondary', () => renderCode(code, flow));
    const stop = button('Anuluj', 'btn-secondary', flow.cancel);
    const actions = el('div', 'data-actions');
    actions.append(go, back, stop);
    show([title, intro, fa.wrap, fb.wrap, bar, status, actions], title);
  }

  // --- Krok 5: gotowe -----------------------------------------------------------

  function renderDone() {
    setEncrypted(true);
    const title = el('h4', 'sec-title', 'Szyfrowanie jest włączone');
    title.tabIndex = -1;
    const list = el('ul', 'sec-list');
    for (const t of [
      'Przy każdym otwarciu Teraz poprosi o hasło.',
      'Przenieś poza komputer albo usuń stare kopie (pliki teraz-backup-….json, np. w Pobranych) — są nieszyfrowane.',
      'Kod odzyskiwania trzymaj osobno od komputera.',
    ]) list.append(el('li', null, t));
    const actions = el('div', 'data-actions');
    actions.append(button('Gotowe', 'btn-secondary', () => { renderStatus(); panel.focus(); }));
    show([title, list, actions], title);
    toast('Szyfrowanie jest włączone.');
  }

  // --- Ustawienia (krok 3e): blokada, hasło, PIN, kod, wyłączenie ------------------

  /** Błąd operacji wymagającej hasła — komunikat przy polu hasła albo ogólny. */
  function secretError(err) {
    if (err instanceof WrongSecretError) return 'Nieprawidłowe hasło.';
    if (err?.name === 'EncryptionChangedError') return 'Szyfrowanie zmieniło się w innej karcie. Przeładuj stronę.';
    return `Nie udało się. ${err?.message ?? ''}`.trim();
  }

  async function renderSettings(seq) {
    let settings;
    try {
      settings = await store.getLockSettings();
    } catch (err) {
      if (seq === statusSeq) panel.append(el('p', 'sec-error', secretError(err)));
      return;
    }
    if (seq !== statusSeq) return;
    panel.append(el('p', 'data-warning', 'Tytuły, opisy i nazwy kategorii są zapisane zaszyfrowane. Przy każdym '
      + 'otwarciu Teraz prosi o hasło; w trakcie pracy blokadę zdejmuje PIN.'));

    // Czas blokady i blokada przy ukryciu — zapisują się od razu.
    const lockBox = el('fieldset', 'sec-box');
    lockBox.append(el('legend', 'edit-label', 'Blokada'));
    const timeId = 'sec-autolock';
    const timeLabel = el('label', null, 'Zablokuj po ');
    timeLabel.htmlFor = timeId;
    const time = el('select', 'edit-input sec-select');
    time.id = timeId;
    for (const m of [1, 5, 15, 30]) {
      const o = el('option', null, `${m} min`);
      o.value = String(m);
      o.selected = settings.autoLockMinutes === m;
      time.append(o);
    }
    const timeRow = el('p', 'sec-row');
    timeRow.append(timeLabel, time, el('span', null, ' bez używania'));
    const hideRow = el('p', 'sec-row');
    const hide = el('input');
    hide.type = 'checkbox';
    hide.id = 'sec-lockonhide';
    hide.checked = settings.lockOnHide;
    const hideLabel = el('label', null, 'Blokuj przy przejściu do innej karty lub okna');
    hideLabel.htmlFor = hide.id;
    hideRow.append(hide, hideLabel);
    const pinNote = el('p', 'sec-hint', settings.pinSet ? '' : 'PIN nie jest ustawiony — blokadę zdejmie tylko hasło.');
    pinNote.hidden = settings.pinSet;
    lockBox.append(timeRow, hideRow, pinNote);
    const saveLock = async (changes, message) => {
      try {
        await store.setLockSettings(changes);
        setEncrypted(true); // odświeża licznik blokady w aplikacji
        toast(message);
      } catch (err) {
        toast(secretError(err));
        renderStatus();
      }
    };
    time.addEventListener('change', () => saveLock({ autoLockMinutes: Number(time.value) },
      `Teraz zablokuje się po ${time.value} min bez używania.`));
    hide.addEventListener('change', () => saveLock({ lockOnHide: hide.checked },
      hide.checked ? 'Teraz zablokuje się przy przejściu do innej karty lub okna.'
        : 'Przejście do innej karty lub okna nie blokuje Teraz.'));

    const actions = el('div', 'data-actions');
    actions.append(
      button('Zmień hasło…', 'btn-secondary', renderChangePassword),
      button('Zmień PIN…', 'btn-secondary', renderChangePin),
      button('Nowy kod odzyskiwania…', 'btn-secondary', renderNewCode),
      button('Wyłącz szyfrowanie…', 'btn-secondary', renderDisable),
    );
    panel.append(lockBox, actions);
  }

  /** Formularz w panelu: tytuł, pola, status, przyciski; „Anuluj” wraca do ustawień. */
  function settingsForm(titleText, intro, fields, submitLabel, onSubmit, { danger = false } = {}) {
    const title = el('h4', 'sec-title', titleText);
    title.tabIndex = -1;
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const bar = el('progress', 'sec-progress');
    bar.max = 1;
    bar.value = 0;
    bar.hidden = true;
    const submit = el('button', danger ? 'btn-danger' : 'btn-primary', submitLabel);
    submit.type = 'submit';
    const back = button('Anuluj', 'btn-secondary', () => { renderStatus(); panel.focus(); });
    const actions = el('div', 'data-actions');
    actions.append(submit, back);
    form.append(...(intro ? [intro] : []), ...fields.map((f) => f.wrap), bar, status, actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      for (const f of fields) f.setError(null);
      submit.disabled = true;
      back.disabled = true;
      try {
        await onSubmit({ status, bar });
      } finally {
        submit.disabled = false;
        back.disabled = false;
      }
    });
    show([title, form], title);
    fields[0]?.input.focus();
  }

  /** Sprawdza pola; pokazuje błędy przy polach i ustawia kursor na pierwszym. true = wszystko w porządku. */
  function validate(pairs) {
    const problems = pairs.filter(([, msg]) => msg);
    for (const [f, msg] of problems) f.setError(msg);
    problems[0]?.[0].input.focus();
    return problems.length === 0;
  }

  function renderChangePassword() {
    const cur = field('Obecne hasło', { autocomplete: 'current-password' });
    const pw = field('Nowe hasło', { autocomplete: 'new-password', hint: `Co najmniej ${PASSWORD_MIN_LENGTH} znaków.` });
    const pw2 = field('Powtórz nowe hasło', { autocomplete: 'new-password' });
    const intro = el('p', 'sec-hint', 'Zmiana hasła wymienia też klucz: cała treść zostanie zaszyfrowana na nowo '
      + 'i dostaniesz nowy kod odzyskiwania (stary przestanie działać). Dzięki temu stare hasło ani stary kod nie '
      + 'otworzą niczego nowego. Zaszyfrowane kopie zrobione wcześniej nadal otworzy tylko dotychczasowe hasło '
      + '(albo stary kod). Inne otwarte karty Teraz trzeba będzie przeładować.');
    settingsForm('Zmiana hasła', intro, [cur, pw, pw2], 'Dalej', async ({ status }) => {
      const same = cur.input.value && cur.input.value.normalize('NFC') === pw.input.value.normalize('NFC');
      if (!validate([
        [cur, cur.input.value ? null : 'Wpisz obecne hasło.'],
        // Odbiór 28.11.2026: „takie samo jak obecne” brzmiało jak błąd, gdy hasło już jest wspólne dla urządzeń.
        [pw, same ? 'To hasło jest już ustawione na tym urządzeniu — nie trzeba go zmieniać.' : checkPassword(pw.input.value)],
        [pw2, pw.input.value !== pw2.input.value ? 'Hasła się różnią.' : null],
      ])) return;
      status.textContent = 'Przygotowuję nowy klucz…';
      try {
        const prepared = await prepareRekeyGuarded(cur.input.value, pw.input.value);
        for (const f of [cur, pw, pw2]) f.input.value = '';
        if (!prepared) return; // blokada w trakcie przygotowania — kod nie trafia do DOM
        const { recoveryCode } = prepared;
        renderCode(recoveryCode, rekeyFlow({
          intro: 'Nowe hasło dostaje nowy kod odzyskiwania. Pokazuję go tylko teraz. Wydrukuj go albo przepisz na '
            + 'kartkę; starą kartkę zniszcz dopiero po zakończeniu zmiany.',
          goLabel: 'Zmień hasło i kod',
          cancelText: 'Hasło nie zostało zmienione — stare hasło i kod działają dalej.',
          doneText: 'Hasło i kod odzyskiwania zostały zmienione, treść jest zaszyfrowana nowym kluczem.',
        }));
      } catch (err) {
        status.textContent = '';
        cur.setError(secretError(err));
        cur.input.focus();
      }
    });
  }

  /**
   * Wspólny przebieg wymiany klucza (zmiana hasła, nowy kod odzyskiwania; krok 4e): kod → potwierdzenie dwóch
   * grup → zapis i szyfrowanie na nowo z paskiem postępu. Do potwierdzenia nic nie jest zapisane.
   */
  function rekeyFlow({ intro, goLabel, cancelText, doneText }) {
    // Ustawiane przez magazyn zaraz po zapisie nowego klucza (onCommitted), nie po pierwszym ruchu paska —
    // komunikat o błędzie musi mówić prawdę o tym, które hasło i kod działają (Codex, uwaga 5).
    let saved = false;
    return {
      cancel: () => {
        store.cancelRekey();
        clearPrint();
        renderStatus();
        toast(cancelText);
      },
      intro,
      goLabel,
      workingText: 'Szyfruję na nowo… Zamknięcie karty teraz nie psuje danych: dokończę po odblokowaniu NOWYM hasłem.',
      run: (onProgress) => store.confirmRekey({ onProgress, onCommitted: () => { saved = true; } }),
      failText: (err) => (saved || err?.committed
        ? `Nowe hasło i nowy kod już działają, ale szyfrowanie na nowo nie zostało dokończone. ${err?.message ?? ''} `
          + 'Przeładuj stronę i odblokuj Teraz NOWYM hasłem — dokończę.'
        : `Nic nie zostało zmienione — stare hasło i kod działają dalej. ${secretError(err)}`),
      done: () => { renderStatus(); toast(doneText); },
    };
  }

  function renderChangePin() {
    const cur = field('Hasło', { autocomplete: 'current-password', hint: 'Zmiana PIN-u wymaga hasła.' });
    const pin = field('Nowy PIN', { inputmode: 'numeric', hint: 'Od 4 do 8 cyfr.' });
    const pin2 = field('Powtórz nowy PIN', { inputmode: 'numeric' });
    settingsForm('Zmiana PIN-u', null, [cur, pin, pin2], 'Zmień PIN', async ({ status }) => {
      if (!validate([
        [cur, cur.input.value ? null : 'Wpisz hasło.'],
        [pin, checkPin(pin.input.value)],
        [pin2, pin.input.value !== pin2.input.value ? 'PIN-y się różnią.' : null],
      ])) return;
      status.textContent = 'Zmieniam PIN…';
      try {
        await store.setPin(cur.input.value, pin.input.value);
        for (const f of [cur, pin, pin2]) f.input.value = '';
        renderStatus();
        toast('PIN został zmieniony.');
      } catch (err) {
        status.textContent = '';
        cur.setError(secretError(err));
        cur.input.focus();
      }
    });
  }

  function renderNewCode() {
    const cur = field('Hasło', { autocomplete: 'current-password' });
    const intro = el('p', 'sec-hint', 'Dostaniesz nowy kod, a treść zostanie zaszyfrowana nowym kluczem (stary kod '
      + 'nie otworzy niczego nowego). Hasło się nie zmienia. Stary kod przestanie działać dopiero wtedy, gdy '
      + 'potwierdzisz, że nowy jest zapisany.');
    settingsForm('Nowy kod odzyskiwania', intro, [cur], 'Dalej', async ({ status }) => {
      if (!validate([[cur, cur.input.value ? null : 'Wpisz hasło.']])) return;
      status.textContent = 'Tworzę nowy kod…';
      try {
        const prepared = await prepareRekeyGuarded(cur.input.value); // hasło bez zmian, nowy klucz i kod
        cur.input.value = '';
        if (!prepared) return; // blokada w trakcie przygotowania — kod nie trafia do DOM
        const { recoveryCode } = prepared;
        renderCode(recoveryCode, rekeyFlow({
          intro: 'To jest nowy kod odzyskiwania. Pokazuję go tylko teraz. Wydrukuj go albo przepisz na kartkę; '
            + 'starą kartkę zniszcz dopiero po zapisaniu nowego kodu.',
          goLabel: 'Zapisz nowy kod',
          cancelText: 'Kod nie został zmieniony — stary działa dalej.',
          doneText: 'Nowy kod odzyskiwania jest zapisany, treść jest zaszyfrowana nowym kluczem. Stary kod przestał działać.',
        }));
      } catch (err) {
        status.textContent = '';
        cur.setError(secretError(err));
        cur.input.focus();
      }
    });
  }

  function renderDisable() {
    const list = el('ul', 'sec-list');
    for (const t of [
      'Tytuły, opisy i nazwy kategorii zostaną zapisane jawnie, jak przed włączeniem.',
      'Hasło, PIN i kod odzyskiwania przestaną być potrzebne i przestaną działać.',
      'Nowe kopie będą znów jawnymi plikami. Zaszyfrowane kopie zrobione wcześniej otworzy hasło z chwili ich utworzenia.',
    ]) list.append(el('li', null, t));
    const cur = field('Hasło', { autocomplete: 'current-password' });
    settingsForm('Wyłączanie szyfrowania', list, [cur], 'Wyłącz szyfrowanie', async ({ status, bar }) => {
      if (!validate([[cur, cur.input.value ? null : 'Wpisz hasło.']])) return;
      busy = true;
      status.textContent = 'Odszyfrowuję… Zamknięcie karty teraz nie psuje danych: dokończę przy następnym odblokowaniu.';
      try {
        await store.disableEncryption(cur.input.value, {
          onProgress: ({ done, total }) => {
            bar.hidden = false;
            bar.max = Math.max(total, 1);
            bar.value = done;
            bar.textContent = `${done} z ${total}`;
          },
        });
        cur.input.value = '';
        busy = false;
        renderStatus();
        toast('Szyfrowanie jest wyłączone.');
      } catch (err) {
        status.textContent = '';
        cur.setError(secretError(err));
        cur.input.focus();
        // Nieudane w trakcie (nie złe hasło): stan „wyłączanie” — dokończy się przy następnym odblokowaniu.
        if (!(err instanceof WrongSecretError)) setEncrypted(true);
      } finally {
        busy = false;
      }
    }, { danger: true });
  }

  // Zamknięcie karty w trakcie szyfrowania jest bezpieczne, ale ostrzegamy, żeby nie robić tego przypadkiem.
  window.addEventListener('beforeunload', (event) => { if (busy) event.preventDefault(); });

  renderStatus();
  /** Początek włączania (np. po imporcie zaszyfrowanej kopii do jawnej bazy); nic, gdy trwa inna praca. */
  const startEnable = async () => {
    if (busy) return;
    const info = await store.getEncryption();
    if (!info.enabled) { panel.scrollIntoView({ block: 'start' }); renderWarning(); }
  };
  /**
   * Blokada ekranu (Codex, przegląd 3a–4e, uwaga 3): wpisane hasła, PIN-y, grupy kodu i kod do druku znikają
   * z DOM. Przygotowana, niepotwierdzona wymiana klucza jest anulowana (nic nie zapisano). Gdy praca już trwa
   * (busy: zapis nastąpił, szyfrowanie w toku), ekran postępu zostaje — znikają tylko wartości pól.
   */
  const clearSensitive = () => {
    generation++; // trwające przygotowanie wymiany po powrocie zobaczy, że jest nieaktualne
    clearPrint();
    for (const input of panel.querySelectorAll('input')) input.value = '';
    hideSecrets(panel); // odsłonięte hasło wraca do ukrycia
    if (busy) return;
    store.cancelRekey();
    panel.replaceChildren(); // m.in. kod odzyskiwania na ekranie; po odblokowaniu panel rysuje się od nowa
    renderStatus();
  };
  return { refresh: renderStatus, isBusy: () => busy, startEnable, clearSensitive };
}

// --- Odblokowanie hasłem (ADR 0004, krok 3c) -------------------------------------

/** Komunikat dla błędu odblokowania (bez szczegółów, które mogłyby coś zdradzić). */
function unlockErrorText(err, what) {
  if (err instanceof WrongSecretError) return what === 'code' ? 'Ten kod się nie zgadza.' : 'Nieprawidłowe hasło.';
  if (err?.name === 'EncryptionChangedError') return 'Szyfrowanie zmieniło się w innej karcie. Przeładuj stronę.';
  if (err?.name === 'EncryptionCorruptError') return err.message;
  return `Nie udało się odblokować. ${err?.message ?? ''}`.trim();
}

function progressBar() {
  const bar = el('progress', 'sec-progress');
  bar.max = 1;
  bar.value = 0;
  bar.hidden = true;
  return {
    bar,
    onProgress: ({ done, total }) => {
      bar.hidden = false;
      bar.max = Math.max(total, 1);
      bar.value = done;
      bar.textContent = `${done} z ${total}`;
    },
  };
}

/**
 * Ekran hasła: zakrywa całą aplikację, dopóki klucz nie jest w pamięci. Zwraca obietnicę spełnianą po odblokowaniu
 * (także po dokończeniu przerwanego włączania lub wyłączania). „Nie pamiętam hasła” = kod odzyskiwania + nowe hasło.
 * @param {{store: object, toast: (msg: string) => void, reason?: string, hide: () => void, restore: () => void}} deps
 *   hide/restore — ukrycie i przywrócenie reszty aplikacji (widok listy, szczegóły).
 */
export function askPassword({ store, toast, reason, hide, restore }) {
  const screen = $('#unlock-screen');
  const body = $('#unlock-body');
  const title = $('#unlock-title');
  hide();
  screen.hidden = false;

  return new Promise((resolve) => {
    const finish = (message) => {
      body.replaceChildren(); // pola z hasłem znikają z DOM
      screen.hidden = true;
      restore();
      if (message) toast(message);
      resolve();
    };

    function renderPassword() {
      title.textContent = 'Teraz jest zablokowane';
      const form = el('form', 'sec-form');
      form.noValidate = true;
      const intro = el('p', null, reason ?? 'Podaj hasło, żeby otworzyć swoje sprawy.');
      const pw = field('Hasło', { autocomplete: 'current-password' });
      const status = el('p', 'sec-hint');
      status.setAttribute('role', 'status');
      const { bar, onProgress } = progressBar();
      const submit = el('button', 'btn-primary', 'Odblokuj');
      submit.type = 'submit';
      const forgot = button('Nie pamiętam hasła', 'btn-secondary', renderRecovery);
      const actions = el('div', 'data-actions');
      actions.append(submit, forgot);
      form.append(intro, pw.wrap, bar, status, actions);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        pw.setError(null);
        if (!pw.input.value) { pw.setError('Wpisz hasło.'); pw.input.focus(); return; }
        submit.disabled = true;
        forgot.disabled = true;
        status.textContent = 'Sprawdzam hasło…';
        try {
          const { state } = await store.unlock(pw.input.value, { onProgress });
          pw.input.value = '';
          finish(state === 'off' ? 'Wyłączanie szyfrowania zostało dokończone.' : null);
        } catch (err) {
          status.textContent = '';
          pw.setError(unlockErrorText(err, 'password'));
          pw.input.select();
          pw.input.focus();
          submit.disabled = false;
          forgot.disabled = false;
        }
      });
      body.replaceChildren(form);
      pw.input.focus();
    }

    function renderRecovery() {
      title.textContent = 'Nowe hasło z kodem odzyskiwania';
      const form = el('form', 'sec-form');
      form.noValidate = true;
      const intro = el('p', null, 'Wpisz kod odzyskiwania z kartki (z myślnikami albo bez) i ustaw nowe hasło. '
        + 'Kod działa dalej — nowy możesz potem wygenerować w ustawieniach.');
      const code = field('Kod odzyskiwania', { type: 'text', autocomplete: 'off' });
      code.input.autocapitalize = 'characters';
      const pw = field('Nowe hasło', { autocomplete: 'new-password', hint: `Co najmniej ${PASSWORD_MIN_LENGTH} znaków.` });
      const pw2 = field('Powtórz nowe hasło', { autocomplete: 'new-password' });
      const status = el('p', 'sec-hint');
      status.setAttribute('role', 'status');
      const submit = el('button', 'btn-primary', 'Ustaw nowe hasło i odblokuj');
      submit.type = 'submit';
      const back = button('Wróć do hasła', 'btn-secondary', renderPassword);
      const actions = el('div', 'data-actions');
      actions.append(submit, back);
      form.append(intro, code.wrap, pw.wrap, pw2.wrap, status, actions);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        for (const f of [code, pw, pw2]) f.setError(null);
        const problems = [
          [code, parseRecoveryCode(code.input.value) ? null : 'Kod ma 32 znaki (8 grup po 4). Sprawdź, czy niczego nie brakuje.'],
          [pw, checkPassword(pw.input.value)],
          [pw2, pw.input.value !== pw2.input.value ? 'Hasła się różnią.' : null],
        ].filter(([, msg]) => msg);
        if (problems.length) {
          for (const [f, msg] of problems) f.setError(msg);
          problems[0][0].input.focus();
          return;
        }
        submit.disabled = true;
        back.disabled = true;
        status.textContent = 'Sprawdzam kod i ustawiam hasło…';
        try {
          await store.recoverWithCode(code.input.value, pw.input.value);
          for (const f of [code, pw, pw2]) f.input.value = '';
          finish('Nowe hasło jest ustawione. Kod odzyskiwania nadal działa.');
        } catch (err) {
          status.textContent = '';
          code.setError(unlockErrorText(err, 'code'));
          code.input.focus();
          submit.disabled = false;
          back.disabled = false;
        }
      });
      body.replaceChildren(form);
      title.focus();
    }

    renderPassword();
  });
}

/** Dane szyfrowania są uszkodzone: zostaje komunikat, aplikacja nie startuje (nic nie jest zmieniane). */
export function showEncryptionCorrupt({ hide }) {
  hide();
  $('#unlock-screen').hidden = false;
  $('#unlock-title').textContent = 'Nie można otworzyć Teraz';
  $('#unlock-body').replaceChildren(
    el('p', null, 'Dane szyfrowania w tej przeglądarce są uszkodzone albo pochodzą z nieznanej wersji Teraz. '
      + 'Nic nie zostało zmienione. Nie usuwaj danych przeglądarki ani nie instaluj Teraz od nowa.'),
  );
  $('#unlock-title').focus();
}

// --- Blokada ekranu PIN-em (ADR 0004, krok 3d) ------------------------------------

/**
 * Ekran PIN-u (treść aplikacji jest już ukryta i usunięta z DOM przez wywołującego). Zwraca obietnicę:
 * {ok: true} po poprawnym PIN-ie albo po haśle („Użyj hasła”), {needPassword: true, reason} gdy magazyn usunął
 * klucz (5 błędnych PIN-ów, ponad 8 h, brak PIN-u) — wtedy wywołujący pokazuje ekran hasła.
 */
export function askPin({ store }) {
  const screen = $('#unlock-screen');
  const body = $('#unlock-body');
  const title = $('#unlock-title');
  screen.hidden = false;
  title.textContent = 'Teraz jest zablokowane';

  return new Promise((resolve) => {
    const done = (result) => {
      body.replaceChildren();
      screen.hidden = true;
      resolve(result);
    };
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const pin = field('PIN', { inputmode: 'numeric', autocomplete: 'off' });
    pin.input.maxLength = 8;
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const submit = el('button', 'btn-primary', 'Odblokuj');
    submit.type = 'submit';
    const usePassword = button('Użyj hasła', 'btn-secondary', () => done({ needPassword: true, reason: 'choice' }));
    const actions = el('div', 'data-actions');
    actions.append(submit, usePassword);
    form.append(pin.wrap, status, actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      pin.setError(null);
      if (!pin.input.value) { pin.setError('Wpisz PIN.'); pin.input.focus(); return; }
      submit.disabled = true;
      let result;
      try {
        result = await store.unlockScreen(pin.input.value);
      } catch (err) {
        result = { needPassword: true, reason: 'error', message: err?.message };
      }
      pin.input.value = '';
      submit.disabled = false;
      if (result.ok) { done({ ok: true }); return; }
      if (result.needPassword) { done(result); return; }
      const left = result.left;
      pin.setError(`Zły PIN. ${left === 1 ? 'Została 1 próba' : `Zostały ${left} próby`}, potem trzeba będzie podać hasło.`);
      pin.input.focus();
    });
    body.replaceChildren(form);
    pin.input.focus();
  });
}

/** Powód, dla którego po blokadzie potrzebne jest hasło (tekst na ekranie hasła). */
export function passwordReason(reason) {
  switch (reason) {
    case 'attempts': return 'Pięć razy podano zły PIN, więc klucz został usunięty z pamięci. Podaj hasło.';
    case 'time': return 'Teraz było zablokowane dłużej niż 8 godzin. Podaj hasło.';
    case 'nopin': return 'PIN nie jest ustawiony. Podaj hasło.';
    default: return 'Podaj hasło, żeby odblokować Teraz.';
  }
}
