// Panel bezpieczeństwa z prawdziwym DOM i udawanym magazynem (Codex, potwierdzenie poprawek, uwaga 3):
// blokada w trakcie trwającego prepareRekey nie może pozwolić, żeby kod odzyskiwania trafił potem do DOM.
import { test, assert, assertEqual } from './harness.js';
import { wireSecurityPanel, field, hideSecrets, keyFingerprint } from '../app/src/security-ui.js';
import { openStore, deleteDatabase } from '../app/src/store.js';

const CODE = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await wait(10);
  }
  throw new Error(`Nie doczekano się: ${what}`);
}

/** Panel na stronie testów + magazyn, którego prepareRekey czeka na `release()`. */
function setup() {
  const host = document.createElement('div');
  host.hidden = true;
  host.innerHTML = '<div id="security-panel" tabindex="-1"></div><div id="print-code"></div>';
  document.body.append(host);
  const calls = { prepare: 0, cancel: 0, cancelAfterRelease: 0 };
  let release;
  let released = false;
  const store = {
    getEncryption: async () => ({ enabled: true, state: 'on', locked: false, changed: false, corrupt: false, screenLocked: false }),
    getLockSettings: async () => ({ pinSet: true, autoLockMinutes: 5, lockOnHide: false }),
    prepareRekey: () => {
      calls.prepare++;
      return new Promise((resolve, reject) => {
        release = (ok = true) => {
          released = true;
          if (ok) resolve({ recoveryCode: CODE }); else reject(new Error('Błąd przygotowania (test).'));
        };
      });
    },
    cancelRekey: () => { calls.cancel++; if (released) calls.cancelAfterRelease++; },
  };
  const ui = wireSecurityPanel({ store, toast: () => {}, exportBackup: async () => null, setEncrypted: () => {} });
  const panel = host.querySelector('#security-panel');
  const click = (label) => {
    const b = [...panel.querySelectorAll('button')].find((x) => x.textContent === label);
    if (!b) throw new Error(`Brak przycisku: ${label}`);
    b.click();
  };
  const codeInDom = () => CODE.split('-').some((g) => host.innerHTML.includes(g));
  return { host, panel, ui, calls, click, codeInDom, release: (ok) => release(ok) };
}

const FLOWS = {
  'zmiana hasła': (t) => {
    t.click('Zmień hasło…');
    const [cur, pw, pw2] = t.panel.querySelectorAll('input');
    cur.value = 'obecne hasło 123';
    pw.value = 'nowe hasło 45678';
    pw2.value = 'nowe hasło 45678';
  },
  'nowy kod': (t) => {
    t.click('Nowy kod odzyskiwania…');
    t.panel.querySelector('input').value = 'obecne hasło 123';
  },
};

for (const [name, fill] of Object.entries(FLOWS)) {
  test(`panel bezpieczeństwa (${name}): bez blokady przygotowany kod pojawia się na ekranie (kontrola testu)`, async () => {
    const t = setup();
    try {
      await until(() => t.panel.querySelector('button'), 'ustawienia');
      fill(t);
      t.panel.querySelector('form').requestSubmit();
      await until(() => t.calls.prepare === 1, 'prepareRekey');
      t.release();
      await until(() => t.codeInDom(), 'kod na ekranie');
      assertEqual(t.calls.cancel, 0);
    } finally {
      t.host.remove();
    }
  });

  test(`panel bezpieczeństwa (${name}): blokada w trakcie prepareRekey — kod nie trafia do DOM, wymiana anulowana`, async () => {
    const t = setup();
    try {
      await until(() => t.panel.querySelector('button'), 'ustawienia');
      fill(t);
      t.panel.querySelector('form').requestSubmit();
      await until(() => t.calls.prepare === 1, 'prepareRekey');
      t.ui.clearSensitive(); // blokada, zanim PBKDF2 się skończył
      assert(![...t.host.querySelectorAll('input')].some((i) => i.value), 'pola wyczyszczone od razu');
      t.release();
      await wait(50);
      await wait(50);
      assert(!t.codeInDom(), 'kod nie może pojawić się po blokadzie');
      assert(t.calls.cancelAfterRelease >= 1, 'przygotowana później wymiana anulowana');
      assertEqual(t.host.querySelector('#print-code').innerHTML, '');
    } finally {
      t.host.remove();
    }
  });
}

for (const [name, fill] of Object.entries(FLOWS)) {
  test(`panel bezpieczeństwa (${name}): błąd prepareRekey PO blokadzie — bez kodu, bez komunikatu w panelu`, async () => {
    const t = setup();
    try {
      const settingsShown = () => !t.panel.querySelector('form')
        && [...t.panel.querySelectorAll('button')].some((b) => b.textContent === 'Zmień hasło…');
      await until(settingsShown, 'ustawienia');
      fill(t);
      t.panel.querySelector('form').requestSubmit();
      await until(() => t.calls.prepare === 1, 'prepareRekey');
      t.ui.clearSensitive();
      await until(settingsShown, 'ustawienia po blokadzie'); // panel rysuje się na nowo asynchronicznie
      await wait(30);
      const after = t.panel.innerHTML;
      t.release(false);
      await wait(50);
      assert(!t.codeInDom(), 'bez kodu');
      assertEqual(t.panel.innerHTML, after, 'błąd dotyczy tylko usuniętego formularza');
      assert(!/Błąd przygotowania/.test(t.host.textContent), 'komunikat nie wraca do panelu');
    } finally {
      t.host.remove();
    }
  });
}

test('pole hasła: „oko” pokazuje i ukrywa wpisany tekst; hideSecrets przywraca ukrycie', () => {
  const f = field('Hasło');
  const btn = f.wrap.querySelector('.reveal-btn');
  assert(btn, 'jest przycisk');
  assertEqual(f.input.type, 'password');
  assertEqual(btn.getAttribute('aria-pressed'), 'false');
  assertEqual(btn.getAttribute('aria-label'), 'Pokaż: Hasło');
  btn.click();
  assertEqual(f.input.type, 'text');
  assertEqual(btn.getAttribute('aria-pressed'), 'true');
  assertEqual(btn.getAttribute('aria-label'), 'Ukryj: Hasło');
  hideSecrets(f.wrap);
  assertEqual(f.input.type, 'password');
  assertEqual(btn.getAttribute('aria-pressed'), 'false');
  assert(!field('Kod', { type: 'text' }).wrap.querySelector('.reveal-btn'), 'pole tekstowe bez oka');
});

// --- Skrót klucza (wniosek z odbioru fazy 2, 30.11.2026) ---------------------

test('skrót klucza: początek (czas) i koniec (część losowa) identyfikatora; zły identyfikator → brak', () => {
  assertEqual(keyFingerprint('01a212a1-5b2c-7d3e-8f40-1234abcd3f9c'), '01a212a1…3f9c');
  // Dwa klucze z tej samej minuty: ten sam początek, różne skróty.
  assert(keyFingerprint('01a212a1-0000-7000-8000-00000000aaaa') !== keyFingerprint('01a212a1-0000-7000-8000-00000000bbbb'));
  for (const bad of [null, undefined, '', 'abc', 42, '01a212a1-zzzz-7d3e-8f40-1234abcd3f9c']) assertEqual(keyFingerprint(bad), null);
});

test('panel bezpieczeństwa: skrót klucza widoczny przy włączonym szyfrowaniu', async () => {
  const host = document.createElement('div');
  host.hidden = true;
  host.innerHTML = '<div id="security-panel" tabindex="-1"></div><div id="print-code"></div>';
  document.body.append(host);
  try {
    const store = {
      getEncryption: async () => ({ enabled: true, state: 'on', locked: false, changed: false, corrupt: false,
        screenLocked: false, keyId: '01a217ec-1111-7222-8333-44445555beef' }),
      getLockSettings: async () => ({ pinSet: true, autoLockMinutes: 5, lockOnHide: false }),
    };
    wireSecurityPanel({ store, toast: () => {}, exportBackup: async () => null, setEncrypted: () => {} });
    await until(() => /Skrót klucza/.test(host.textContent), 'skrót klucza');
    assert(host.textContent.includes('Skrót klucza: 01a217ec…beef.'), host.textContent);
  } finally {
    host.remove();
  }
});

test('magazyn: getEncryption podaje identyfikator klucza tylko przy włączonym szyfrowaniu', async () => {
  const name = `teraz-test-skrot-${crypto.randomUUID().slice(0, 8)}`;
  const store = await openStore({ name });
  try {
    assertEqual((await store.getEncryption()).keyId, null, 'bez szyfrowania');
    await store.addReminder({ title: 'Sprawa' });
    await store.prepareEncryption('hasło testowe 2026', { iterations: 100000 });
    await store.confirmEncryption();
    const { keyId } = await store.getEncryption();
    assert(keyFingerprint(keyId), `poprawny identyfikator: ${keyId}`);
    const out = await store.exportEncryptedBackup();
    assert(out.ok, out.error);
    const backup = JSON.parse(out.text);
    assertEqual(backup.keyId, keyId, 'ten sam co w nagłówku kopii');
  } finally {
    store.close();
    await deleteDatabase(name);
  }
});
