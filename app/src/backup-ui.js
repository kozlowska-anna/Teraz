// Panel „Kopia zapasowa”: eksport do pliku i import zastępujący z podglądem.
// Import: wybór pliku → walidacja (bez zmian w bazie) → [kopia zaszyfrowana: hasło albo kod z chwili eksportu] →
// podgląd → jednoznaczne potwierdzenie → atomowa podmiana danych (store.replaceAll). Treści z pliku
// wstawiamy wyłącznie przez textContent.
// Przy włączonym szyfrowaniu eksport zapisuje kopię zaszyfrowaną (format 3); jawna wymaga hasła
// (docs/projekt-zaszyfrowane-kopie.md, D5–D7).

import {
  buildBackup, serializeBackup, backupFileName, parseBackup, openEncryptedBackup, LIMITS,
} from './backup.js';
import { countReminders, formatMoment } from './format.js';
import { field } from './security-ui.js';
import { WrongSecretError, checkPin } from './crypto.js';
import { saveTextFile } from './platform.js';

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

/** „teraz-backup-….json” albo „teraz-backup-….json (Dokumenty/Teraz)” — gdzie szukać pliku na telefonie. */
export function savedLabel({ name, where }) {
  return where ? `${name} (${where})` : name;
}

/**
 * @param {{store: object, toast: (msg: string) => void, onImported: () => Promise<void>,
 *          onSuggestEncryption?: () => void}} deps
 */
export function wireBackupPanel({ store, toast, onImported, onSuggestEncryption, onAdopted }) {
  const toggle = $('#data-toggle');
  const body = $('#data-body');
  const fileInput = $('#import-file');
  const panel = $('#import-panel');
  const exportBtn = $('#export-btn');
  const exportPlainBtn = $('#export-plain-btn');
  let encrypted = false;

  toggle.addEventListener('click', () => {
    const open = body.hidden;
    body.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (!open) closeImportPanel();
  });

  // --- Eksport -------------------------------------------------------------

  /** Jawny plik z odczytanych danych. */
  async function savePlain(data) {
    const now = new Date();
    const saved = await saveTextFile(backupFileName(now), serializeBackup(buildBackup(data, { now })));
    toast(`Zapisano kopię: ${savedLabel(saved)} (${countReminders(data.reminders.length)}). Plik jest nieszyfrowany.`);
    return saved.name;
  }

  /**
   * Eksport do pliku: przy włączonym szyfrowaniu kopia zaszyfrowana, inaczej jawna.
   * Zwraca nazwę zapisanego pliku albo null (błąd pokazany w komunikacie).
   */
  async function exportToFile() {
    try {
      if (!encrypted) return savePlain(await store.exportAll());
      const now = new Date();
      const result = await store.exportEncryptedBackup({ now });
      if (!result.ok) throw new Error(result.error);
      const saved = await saveTextFile(backupFileName(now, { encrypted: true }), result.text);
      toast(`Zapisano zaszyfrowaną kopię: ${savedLabel(saved)} (${countReminders(result.count)}). `
        + 'Otworzy ją obecne hasło albo kod odzyskiwania.');
      return saved.name;
    } catch (err) {
      toast(`Nie udało się wyeksportować danych. ${err?.message ?? ''}`.trim());
      return null;
    }
  }

  exportBtn.addEventListener('click', exportToFile);

  /** Jawna kopia przy włączonym szyfrowaniu: ostrzeżenie i hasło (D6). */
  function showPlainExport() {
    const pw = field('Hasło', { autocomplete: 'current-password' });
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const submit = el('button', 'btn-danger', 'Zapisz plik bez szyfrowania');
    submit.type = 'submit';
    const cancel = button('Anuluj', 'btn-secondary', () => { closeImportPanel(); exportPlainBtn.focus(); });
    const actions = el('div', 'data-actions');
    actions.append(submit, cancel);
    form.append(
      el('p', 'import-warning', 'Ten plik NIE będzie zaszyfrowany. Każdy, kto go zdobędzie (także usługi '
        + 'synchronizacji plików, np. OneDrive), przeczyta wszystkie Twoje sprawy. Używaj go tylko wtedy, gdy '
        + 'naprawdę potrzebujesz jawnych danych, np. przy przejściu do innej aplikacji, i usuń go po użyciu.'),
      pw.wrap, status, actions,
    );
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      pw.setError(null);
      if (!pw.input.value) { pw.setError('Wpisz hasło.'); pw.input.focus(); return; }
      submit.disabled = true;
      status.textContent = 'Sprawdzam hasło…';
      try {
        const data = await store.exportAll({ password: pw.input.value });
        pw.input.value = '';
        await savePlain(data); // błąd zapisu (np. na telefonie) pokaże się jeszcze przy formularzu
        closeImportPanel();
        exportPlainBtn.focus();
      } catch (err) {
        status.textContent = '';
        pw.setError(err instanceof WrongSecretError ? 'Nieprawidłowe hasło.'
          : `Nie udało się wyeksportować danych. ${err?.message ?? ''}`.trim());
        pw.input.select();
        pw.input.focus();
        submit.disabled = false;
      }
    });
    panel.removeAttribute('role');
    showPanel([el('h3', 'import-title', 'Kopia bez szyfrowania'), form], pw.input);
  }

  exportPlainBtn.addEventListener('click', showPlainExport);

  /** Stan szyfrowania z panelu bezpieczeństwa: inny przycisk, inna notka. */
  function setEncrypted(on) {
    if (encrypted !== on) closeImportPanel(); // np. formularz jawnej kopii po wyłączeniu szyfrowania
    encrypted = on;
    exportBtn.disabled = false;
    exportBtn.textContent = on ? 'Eksportuj zaszyfrowaną kopię' : 'Eksportuj do pliku';
    exportPlainBtn.hidden = !on;
    $('#export-off-note').hidden = !on;
    $('#plain-backup-note').hidden = on;
  }

  // --- Import --------------------------------------------------------------

  function closeImportPanel() {
    panel.hidden = true;
    panel.replaceChildren(); // także pola z hasłem znikają z DOM
  }

  function showPanel(children, focus = panel) {
    panel.replaceChildren(...children);
    panel.hidden = false;
    focus.focus();
  }

  function showErrors(fileName, errors) {
    const list = el('ul', 'import-errors');
    for (const e of errors) list.append(el('li', null, e));
    const actions = el('div', 'data-actions');
    actions.append(button('Zamknij', 'btn-secondary', () => { closeImportPanel(); $('#import-btn').focus(); }));
    panel.setAttribute('role', 'alert'); // przed wstawieniem treści, by czytnik ją odczytał
    showPanel([
      el('h3', 'import-title', 'Nie można zaimportować tego pliku'),
      el('p', 'import-file', fileName),
      list,
      el('p', 'import-safe', 'Obecne dane w Teraz nie zostały zmienione.'),
      actions,
    ]);
  }

  /** Kopia zaszyfrowana: hasło albo kod odzyskiwania z chwili eksportu, potem zwykły podgląd. */
  function showSecretPrompt(fileName, envelope) {
    let useCode = false;
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const intro = el('p', null, `Kopia z: ${formatMoment(envelope.exportedAt)}. Podaj hasło z chwili jej utworzenia — `
      + 'jeśli od tamtej pory zmieniłaś hasło, to dawne. Zamiast hasła możesz użyć kodu odzyskiwania z tamtej chwili.');
    const pw = field('Hasło z chwili utworzenia kopii', { autocomplete: 'current-password' });
    const code = field('Kod odzyskiwania', { type: 'text', hint: 'Z myślnikami albo bez, wielkość liter bez znaczenia.' });
    code.wrap.hidden = true;
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const submit = el('button', 'btn-primary', 'Otwórz kopię');
    submit.type = 'submit';
    const swap = button('Użyj kodu odzyskiwania', 'btn-secondary', () => {
      useCode = !useCode;
      pw.wrap.hidden = useCode;
      code.wrap.hidden = !useCode;
      swap.textContent = useCode ? 'Użyj hasła' : 'Użyj kodu odzyskiwania';
      pw.setError(null);
      code.setError(null);
      (useCode ? code : pw).input.focus();
    });
    const cancel = button('Anuluj', 'btn-secondary', () => {
      closeImportPanel();
      toast('Import anulowany. Dane nie zostały zmienione.');
      $('#import-btn').focus();
    });
    const actions = el('div', 'data-actions');
    actions.append(submit, swap, cancel);
    form.append(intro, pw.wrap, code.wrap, status, actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const f = useCode ? code : pw;
      f.setError(null);
      if (!f.input.value.trim()) { f.setError(useCode ? 'Wpisz kod.' : 'Wpisz hasło.'); f.input.focus(); return; }
      submit.disabled = true;
      swap.disabled = true;
      status.textContent = 'Otwieram kopię…';
      const secret = useCode ? { recoveryCode: code.input.value } : { password: pw.input.value };
      const result = await openEncryptedBackup(envelope, secret);
      status.textContent = '';
      if (result.ok) {
        pw.input.value = '';
        code.input.value = '';
        // Koperta i sekret zostają tylko w tym podglądzie — do ewentualnego dołączenia urządzenia (6B.1).
        await showPreview(fileName, result.backup, { envelope, secret });
        return;
      }
      if (result.wrongSecret) {
        // Uszkodzonego klucza w pliku nie da się odróżnić od złego hasła (Codex, uwaga 7) — mówimy to wprost.
        f.setError(`${useCode ? 'Ten kod nie pasuje' : 'To hasło nie pasuje'} do tej kopii. `
          + `Jeśli masz pewność co do ${useCode ? 'kodu' : 'hasła'}, plik mógł zostać uszkodzony.`);
        f.input.select();
        f.input.focus();
        submit.disabled = false;
        swap.disabled = false;
        return;
      }
      showErrors(fileName, result.errors);
    });
    panel.removeAttribute('role');
    showPanel([el('h3', 'import-title', 'Kopia jest zaszyfrowana'), el('p', 'import-file', fileName), form], pw.input);
  }

  /** Po imporcie zaszyfrowanej kopii do jawnej bazy: dane w przeglądarce są jawne (D5). */
  function showEncryptionSuggestion() {
    const actions = el('div', 'data-actions');
    actions.append(
      button('Włącz szyfrowanie…', 'btn-primary', () => { closeImportPanel(); onSuggestEncryption?.(); }),
      button('Nie teraz', 'btn-secondary', () => { closeImportPanel(); $('#import-btn').focus(); }),
    );
    panel.setAttribute('role', 'status');
    showPanel([
      el('h3', 'import-title', 'Dane wczytane — ale nie są zaszyfrowane'),
      el('p', 'data-warning', 'Kopia była zaszyfrowana, a w tej przeglądarce szyfrowanie jest wyłączone, więc dane '
        + 'są teraz zapisane jawnie. Hasło z kopii nie zostało tu ustawione.'),
      actions,
    ]);
  }

  /**
   * Dołączenie urządzenia do klucza z kopii (etap 6B.1, projekt-synchronizacja.md, D1): dane zastąpione danymi z kopii,
   * a hasło i kod odzyskiwania urządzenia, z którego pochodzi kopia, zaczynają obowiązywać tutaj.
   */
  function showAdoptForm(fileName, adopt, revision) {
    const form = el('form', 'sec-form');
    form.noValidate = true;
    const list = el('ul', 'sec-list');
    for (const t of [
      'WSZYSTKIE sprawy na tym urządzeniu zostaną zastąpione sprawami z kopii.',
      'Na tym urządzeniu zacznie obowiązywać hasło i kod odzyskiwania urządzenia, z którego pochodzi kopia '
        + '(to samo hasło na obu urządzeniach — warunek przyszłej synchronizacji).',
      encrypted
        ? 'Obecne hasło i kod odzyskiwania tego urządzenia przestaną działać. PIN i ustawienia blokady zostają.'
        : 'Szyfrowanie zostanie włączone. Ustaw PIN do szybkiego odblokowania tego urządzenia.',
    ]) list.append(el('li', null, t));
    const fields = encrypted
      ? [field('Obecne hasło TEGO urządzenia', { autocomplete: 'current-password' })]
      : [field('PIN', { inputmode: 'numeric', hint: 'Od 4 do 8 cyfr.' }), field('Powtórz PIN', { inputmode: 'numeric' })];
    const status = el('p', 'sec-hint');
    status.setAttribute('role', 'status');
    const submit = el('button', 'btn-danger', 'Dołącz i zastąp dane');
    submit.type = 'submit';
    const cancel = button('Anuluj', 'btn-secondary', () => {
      closeImportPanel();
      toast('Nic nie zostało zmienione.');
      $('#import-btn').focus();
    });
    const actions = el('div', 'data-actions');
    actions.append(submit, cancel);
    form.append(list, ...fields.map((f) => f.wrap), status, actions);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      for (const f of fields) f.setError(null);
      const opts = { expectedRevision: revision };
      if (encrypted) {
        if (!fields[0].input.value) { fields[0].setError('Wpisz hasło.'); fields[0].input.focus(); return; }
        opts.currentPassword = fields[0].input.value;
      } else {
        const [pin, pin2] = fields;
        const problem = checkPin(pin.input.value);
        if (problem) { pin.setError(problem); pin.input.focus(); return; }
        if (pin.input.value !== pin2.input.value) { pin2.setError('PIN-y się różnią.'); pin2.input.focus(); return; }
        opts.pin = pin.input.value;
      }
      submit.disabled = true;
      cancel.disabled = true;
      status.textContent = 'Dołączam urządzenie…';
      try {
        const result = await store.adoptBackup(adopt.envelope, adopt.secret, opts);
        for (const f of fields) f.input.value = '';
        closeImportPanel();
        await onImported();
        await onAdopted?.();
        // Odbiór 28.11.2026: po dołączeniu nie było jasne, że hasło urządzenia się zmieniło — mówimy to wprost.
        toast(`Urządzenie dołączone: ${countReminders(result.reminders)} z pliku ${fileName}. `
          + 'Od teraz to urządzenie otwiera hasło z kopii — to samo co na drugim urządzeniu. Poprzednie hasło tego '
          + 'urządzenia już nie działa. Kod odzyskiwania też jest ten z kopii.');
        $('#import-btn').focus();
      } catch (err) {
        status.textContent = '';
        submit.disabled = false;
        cancel.disabled = false;
        if (err instanceof WrongSecretError && encrypted) {
          fields[0].setError('Nieprawidłowe hasło tego urządzenia.');
          fields[0].input.select();
          fields[0].input.focus();
          return;
        }
        showErrors(fileName, [err?.name === 'ConcurrentChangeError'
          ? `${err.message} Wybierz plik jeszcze raz, żeby zobaczyć aktualny podgląd.`
          : err?.name === 'EncryptionChangedError'
            ? 'Szyfrowanie zmieniło się w innej karcie. Przeładuj stronę i spróbuj ponownie.'
            : `Dołączenie nie powiodło się: ${err?.message ?? 'nieznany błąd'}`]);
      }
    });
    panel.removeAttribute('role');
    showPanel([el('h3', 'import-title', 'Dołącz to urządzenie do klucza z kopii'), el('p', 'import-file', fileName), form],
      fields[0].input);
  }

  async function showPreview(fileName, backup, adopt = null) {
    // Licznik zmian odczytany PRZED liczeniem obecnych danych: każdy późniejszy zapis (także w innej karcie)
    // sprawi, że potwierdzenie importu zostanie odrzucone zamiast skasować tę zmianę (Codex, 2. przegląd, uwaga 3).
    const revision = await store.getRevision();
    const current = (await store.listReminders({ includeDeleted: true })).length;
    const { summary } = backup;
    const facts = el('ul', 'import-facts');
    facts.append(
      el('li', null, `Kopia z: ${formatMoment(backup.exportedAt)}${backup.encrypted ? ' (zaszyfrowana)' : ''}`),
      el('li', null, `W pliku: ${countReminders(summary.total)} `
        + `(aktywne: ${summary.open}, wykonane: ${summary.done}, usunięte: ${summary.deleted})`),
      el('li', null, `Obecnie w Teraz: ${countReminders(current)}`),
    );
    if (summary.series) facts.append(el('li', null, `Zadania cykliczne (serie): ${summary.series}`));

    const confirm = button(`Zastąp obecne dane danymi z pliku`, 'btn-danger', async () => {
      confirm.disabled = true;
      cancel.disabled = true;
      try {
        // Wszystkie trzy listy — pominięcie serii zgubiłoby je po cichu.
        const result = await store.replaceAll({
          reminders: backup.reminders, categories: backup.categories, series: backup.series,
        }, { expectedRevision: revision });
        closeImportPanel();
        await onImported();
        toast(`Zaimportowano ${countReminders(result.reminders)} z pliku ${fileName}.`);
        if (backup.encrypted && !encrypted) showEncryptionSuggestion();
        else $('#import-btn').focus();
      } catch (err) {
        showErrors(fileName, [err?.name === 'ConcurrentChangeError'
          ? `${err.message} Wybierz plik jeszcze raz, żeby zobaczyć aktualny podgląd.`
          : `Zapis nie powiódł się: ${err?.message ?? 'nieznany błąd'}`]);
      }
    });
    confirm.setAttribute('aria-describedby', 'import-warning');
    const cancel = button('Anuluj', 'btn-secondary', () => {
      closeImportPanel();
      toast('Import anulowany. Dane nie zostały zmienione.');
      $('#import-btn').focus();
    });
    const exportFirst = button('Najpierw eksportuj obecne dane', 'btn-secondary', exportToFile);

    const warning = el('p', 'import-warning',
      'Import zastąpi WSZYSTKIE obecne przypomnienia danymi z pliku. Tej operacji nie można cofnąć — '
      + 'jeśli chcesz zachować obecne dane, najpierw je wyeksportuj.');
    warning.id = 'import-warning';

    const actions = el('div', 'data-actions');
    actions.append(exportFirst, confirm, cancel);
    const extra = [];
    if (adopt) {
      // Zaszyfrowana kopia: zamiast zwykłego importu można przejąć jej klucz (wspólne hasło z innym urządzeniem).
      const adoptBtn = button('Dołącz to urządzenie do klucza z kopii…', 'btn-secondary',
        () => showAdoptForm(fileName, adopt, revision));
      extra.push(
        el('p', 'sec-hint', 'Zwykły import zaszyfruje dane hasłem TEGO urządzenia. Dołączenie przejmie hasło i kod '
          + 'odzyskiwania z kopii — tak, jak będzie potrzebne do synchronizacji urządzeń.'),
        adoptBtn,
      );
    }
    panel.removeAttribute('role');
    showPanel([
      el('h3', 'import-title', 'Plik jest poprawny — sprawdź, co się stanie'),
      el('p', 'import-file', fileName),
      facts,
      warning,
      actions,
      ...extra,
    ]);
  }

  $('#import-btn').addEventListener('click', () => {
    fileInput.value = ''; // ten sam plik można wybrać ponownie
    fileInput.click();
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    // Rozmiar sprawdzamy, ZANIM wczytamy plik do pamięci. Kopia zaszyfrowana może być większa (base64);
    // jawna i tak jest potem sprawdzana swoim limitem w parseBackup.
    if (file.size > LIMITS.maxEncryptedFileBytes) {
      showErrors(file.name, [`Plik jest za duży (limit: ${LIMITS.maxEncryptedFileBytes / 1024 / 1024} MB).`]);
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch {
      showErrors(file.name, ['Nie udało się odczytać pliku.']);
      return;
    }
    const result = parseBackup(text);
    if (result.encrypted) showSecretPrompt(file.name, result.envelope);
    else if (!result.ok) showErrors(file.name, result.errors);
    else await showPreview(file.name, result.backup);
  });

  return { exportToFile, setEncrypted };
}
