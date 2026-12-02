// Uruchomienie całej aplikacji (main.js + index.html) w ramce o szerokości telefonu, na tymczasowej bazie.
// Powód (1.12.2026): brak importu w main.js zatrzymał aplikację, a pozostałe testy (magazyn, logika) przeszły —
// one nie ładują main.js. Ten test łapie błędy uruchomienia i sprawdza pasek szczegółów (jeden wiersz, ikony).
import { test, assert, assertEqual } from './harness.js';
import { openStore, deleteDatabase } from '../app/src/store.js';

const KEY = 'teraz-test-db';

async function waitFor(fn, what, ms = 15000) {
  const t0 = performance.now();
  for (;;) {
    let v = null;
    try { v = fn(); } catch { /* jeszcze nie */ }
    if (v) return v;
    if (performance.now() - t0 > ms) throw new Error(`Aplikacja nie doszła do stanu: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('aplikacja: uruchamia się i pokazuje szczegóły; pasek szczegółów w jednym wierszu przy 375 px', async () => {
  const name = `teraz-test-smoke-${crypto.randomUUID().slice(0, 8)}`;
  const store = await openStore({ name });
  const plain = await store.addReminder({ title: 'Zwykła sprawa' });
  const occ = await store.addReminder({ title: 'Sprawa z powtarzaniem', due: '2099-07-15' });
  await store.makeRecurring(occ.id, { mode: 'fixed', unit: 'month', interval: 1 });
  store.close();

  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:375px;height:700px;border:1px solid #ccc';
  const errors = [];
  sessionStorage.setItem(KEY, name);
  try {
    // Adres i nasłuch ustawione przed dołączeniem ramki, a potem czekanie na dokument aplikacji — pusty dokument
    // ramki (about:blank) też bywa „complete” i też wysyła „load” (Codex, przegląd 0.2.9–0.2.13, uwaga 2).
    frame.src = `../app/index.html#/p/${occ.id}`;
    document.body.append(frame);
    await waitFor(() => frame.contentWindow.location.pathname.endsWith('/app/index.html')
      && frame.contentDocument.readyState === 'complete', 'dokument aplikacji wczytany');
    const w = frame.contentWindow;
    w.addEventListener('error', (e) => errors.push(String(e.message)));
    w.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason?.message ?? e.reason)));
    const d = frame.contentDocument;

    // Szczegóły wystąpienia powtarzania: tytuł, ikony, kosz = „Usuń to wystąpienie”.
    await waitFor(() => !d.querySelector('#detail-view').hidden
      && d.querySelector('#detail-title').textContent === 'Sprawa z powtarzaniem', 'szczegóły sprawy z powtarzaniem');
    for (const id of ['detail-edit', 'detail-delete', 'detail-copy']) {
      assert(d.querySelector(`#${id} svg`), `ikona w #${id}`);
    }
    assertEqual(d.querySelector('#detail-delete').title, 'Usuń to wystąpienie');
    const bar = d.querySelector('.detail-bar');
    const back = d.querySelector('#detail-back');
    assert(bar.offsetHeight < back.offsetHeight * 1.5, `pasek w jednym wierszu (wysokość ${bar.offsetHeight})`);
    assertEqual(d.documentElement.scrollWidth <= d.documentElement.clientWidth, true, 'strona nie szersza niż ekran');

    // Zwykła sprawa: kosz = „Usuń”.
    w.location.hash = `#/p/${plain.id}`;
    await waitFor(() => d.querySelector('#detail-title').textContent === 'Zwykła sprawa', 'szczegóły zwykłej sprawy');
    assertEqual(d.querySelector('#detail-delete').title, 'Usuń');

    // Edycja: przyklejony pasek z „Zapisz”, bez ikon.
    d.querySelector('#detail-edit').click();
    await waitFor(() => !d.querySelector('#edit-form').hidden, 'edycja');
    assertEqual(d.querySelector('#detail-save').hidden, false, '„Zapisz” u góry');
    assertEqual(d.querySelector('#detail-edit').hidden, true, 'ołówek schowany w edycji');
    // Ustawienia (sekcja J): trybik → wyłączenie „Na teraz” chowa zakładkę i pinezki; włączenie przywraca.
    d.querySelector('#detail-back').click();
    w.location.hash = '';
    await waitFor(() => !d.querySelector('#list-view').hidden, 'lista');
    d.querySelector('#settings-btn').click();
    await waitFor(() => !d.querySelector('#settings-view').hidden, 'ustawienia');
    assert(d.querySelector('#settings-view #data-toggle'), 'kopia, bezpieczeństwo i synchronizacja w ustawieniach');
    assertEqual(d.querySelector('#set-focus').checked, true, '„Na teraz” domyślnie włączone');
    d.querySelector('#set-focus').click();
    await waitFor(() => d.body.classList.contains('no-focus'), '„Na teraz” wyłączone');
    d.querySelector('#settings-back').click();
    await waitFor(() => !d.querySelector('#list-view').hidden, 'lista po ustawieniach');
    assertEqual(w.getComputedStyle(d.querySelector('#view-focus')).display, 'none', 'zakładka „Na teraz” schowana');
    const pin = d.querySelector('#list-view .pin-btn');
    assert(pin && w.getComputedStyle(pin).display === 'none', 'pinezki schowane');
    d.querySelector('#settings-btn').click();
    await waitFor(() => !d.querySelector('#settings-view').hidden, 'ustawienia ponownie');
    assertEqual(d.querySelector('#set-focus').checked, false, 'zapamiętane wyłączenie');
    d.querySelector('#set-focus').click();
    await waitFor(() => !d.body.classList.contains('no-focus'), '„Na teraz” włączone ponownie');
    assertEqual(errors, [], 'błędy w aplikacji');
  } finally {
    sessionStorage.removeItem(KEY);
    frame.remove();
    // Usunięcie bazy czeka samo, aż ramka zamknie połączenie (żądanie IndexedDB kończy się po zamknięciu).
    await deleteDatabase(name);
  }
});
