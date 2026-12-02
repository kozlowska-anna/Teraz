// Silnik synchronizacji (app/src/sync.js, etap 6B.3a). Bez sieci: trzy lokalne bazy PouchDB — „komputer”, „telefon”
// i „serwer” — replikują się w przeglądarce. Wymaga globalnego PouchDB (tests/index.html ładuje app/vendor).
/* global PouchDB */
import { test, assert, assertEqual } from './harness.js';
import { createKeyring, unlockWithPassword } from '../app/src/crypto.js';
import { uuidv7 } from '../app/src/ids.js';
import { createSyncEngine, KeyMismatchError, recordHash, PULL_BATCH } from '../app/src/sync.js';
import { KEYRING_DOC_ID, deriveIdKey, envelopeId, openEnvelope, MAX_ENVELOPE_CT } from '../app/src/envelope.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';

let keys;
async function sharedKeys() {
  if (!keys) {
    const { keyring } = await createKeyring(PW, FAST);
    keys = { keyring, keyId: uuidv7(), dekA: await unlockWithPassword(keyring, PW), dekB: await unlockWithPassword(keyring, PW) };
  }
  return keys;
}

/** Komputer A, telefon B (ten sam klucz) i serwer S — każdy test na świeżych bazach, sprzątanych na końcu. */
async function withSetup(fn) {
  const k = await sharedKeys();
  const tag = crypto.randomUUID().slice(0, 8);
  const server = new PouchDB(`teraz-test-serwer-${tag}`);
  const A = await createSyncEngine({ PouchDB, name: `teraz-test-A-${tag}`, dek: k.dekA, keyId: k.keyId, keyring: k.keyring });
  const B = await createSyncEngine({ PouchDB, name: `teraz-test-B-${tag}`, dek: k.dekB, keyId: k.keyId, keyring: k.keyring });
  try {
    await fn({ A, B, server, k, tag });
  } finally {
    await A.destroy();
    await B.destroy();
    await server.destroy();
  }
}

const rec = (title, extra = {}) => ({ id: uuidv7(), title, ...extra });
const r = (record) => ({ type: 'reminder', record });

/** Pełny obieg: A wysyła, obie strony wymieniają się z serwerem, B odbiera i „stosuje”. */
async function roundTrip(A, B, server, recordsA) {
  await A.push(recordsA);
  await A.replicate(server);
  await B.replicate(server);
  const got = await B.pull();
  await B.markApplied(got.items, got.seq);
  return got;
}

test('synchronizacja (silnik): sprawy z komputera docierają do telefonu przez serwer, w całości', () => withSetup(async ({ A, B, server }) => {
  const records = [r(rec('Lekarz', { notes: 'tajne' })), r(rec('Rachunek')), { type: 'series', record: { id: uuidv7(), rule: 'x' } }];
  const got = await roundTrip(A, B, server, records);
  assertEqual(got.items.length, 3);
  for (const { type, record } of records) {
    const item = got.items.find((i) => i.id === record.id);
    assert(item, `brak ${record.id}`);
    assertEqual([item.type, item.record, item.gone], [type, record, false]);
  }
}));

test('synchronizacja (silnik): serwer ma tylko koperty i pęk kluczy — bez treści i identyfikatorów', () => withSetup(async ({ A, B, server }) => {
  // Termin nie może wypaść „dziś”: pęk kluczy na serwerze ma jawny czas utworzenia (createdAt, jak w kopii) — 1.12.2026
  // test z terminem 2026-12-01 wykrył go jako „przeciek” terminu.
  const one = rec('Tajna sprawa Żółw', { notes: 'opis', due: '2099-07-15' });
  await roundTrip(A, B, server, [r(one)]);
  const all = await server.allDocs({ include_docs: true });
  const text = JSON.stringify(all.rows);
  for (const leak of ['Tajna', 'opis', '2099-07-15', one.id, 'reminder']) assert(!text.includes(leak), `serwer widzi: ${leak}`);
  assert(all.rows.some((x) => x.id === KEYRING_DOC_ID), 'pęk kluczy na serwerze');
  assert(!text.includes('teraz-stan'), 'stan lokalny (_local) nie trafia na serwer');
}));

test('synchronizacja (silnik): wysyłane są tylko zmienione rekordy; brak echa po stronie odbiorcy', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Jeden');
  const b = rec('Dwa');
  await roundTrip(A, B, server, [r(a), r(b)]);
  assertEqual(await A.push([r(a), r(b)]), { sent: 0, gone: 0, held: 0 }, 'bez zmian — nic nie wysłane');
  assertEqual(await B.push([r(a), r(b)]), { sent: 0, gone: 0, held: 0 }, 'telefon nie odsyła tego, co przyjął');
  const changed = { ...a, title: 'Jeden — zmiana' };
  const got = await roundTrip(A, B, server, [r(changed), r(b)]);
  assertEqual(got.items.map((i) => i.record.title), ['Jeden — zmiana'], 'tylko zmieniony');
  assertEqual((await A.pull()).items, [], 'komputer nie dostaje z powrotem własnych zmian');
}));

test('synchronizacja (silnik): rekord, który zniknął całkiem, przychodzi jako zaszyfrowany znacznik usunięcia', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Zostaje');
  const b = rec('Znika');
  await roundTrip(A, B, server, [r(a), r(b)]);
  const got = await roundTrip(A, B, server, [r(a)]);
  assertEqual(got.items.map((i) => [i.id, i.gone, i.record]), [[b.id, true, null]]);
  const docs = await server.allDocs({ include_docs: true });
  assert(!docs.rows.some((x) => x.doc?._deleted), 'bez jawnego _deleted (typ i identyfikator dalej ukryte)');
  assert(!JSON.stringify(docs.rows).includes(b.id), 'identyfikator usuniętego ukryty');
}));

test('synchronizacja (silnik): zmiana na obu urządzeniach bez połączenia — konflikt z obiema wersjami', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Wspólna');
  await roundTrip(A, B, server, [r(x)]);
  await A.push([r({ ...x, title: 'Wspólna — z komputera' })]);
  await B.push([r({ ...x, title: 'Wspólna — z telefonu' })]);
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const onA = await A.pull();
  const onB = await B.pull();
  const itemA = onA.items.find((i) => i.id === x.id);
  const itemB = onB.items.find((i) => i.id === x.id);
  assert(itemA && itemB, 'oba urządzenia widzą zmianę');
  assertEqual(itemA.record.title, itemB.record.title, 'ten sam zwycięzca na obu urządzeniach');
  const titles = [itemA.record.title, ...itemA.conflicts.map((c) => c.title)].sort();
  assertEqual(titles, ['Wspólna — z komputera', 'Wspólna — z telefonu'], 'obie wersje zachowane');
}));

test('synchronizacja (silnik): inny klucz na serwerze — synchronizacja wstrzymana, nic nie wysłane', () => withSetup(async ({ A, server, tag }) => {
  await A.push([r(rec('Komputer'))]);
  await A.replicate(server);
  const other = await createKeyring('obce hasło 123456', FAST);
  const C = await createSyncEngine({ PouchDB, name: `teraz-test-C-${tag}`, dek: other.dek, keyId: uuidv7(), keyring: other.keyring });
  try {
    let err = null;
    try { await C.replicate(server); } catch (e) { err = e; }
    assert(err instanceof KeyMismatchError, `oczekiwano KeyMismatchError, jest ${err?.name}`);
    let err2 = null;
    try { await C.push([r(rec('Obce'))]); } catch (e) { err2 = e; }
    assert(err2 instanceof KeyMismatchError, 'wysyłanie też wstrzymane');
    const ids = (await server.allDocs()).rows.map((x) => x.id);
    assertEqual(ids.length, 2, 'na serwerze tylko koperta komputera i pęk kluczy');
  } finally {
    await C.destroy();
  }
}));

test('synchronizacja (silnik): obce urządzenie zapisało coś offline, potem się łączy — wstrzymane, serwer czysty', () => withSetup(async ({ A, server, tag, k }) => {
  await A.push([r(rec('Komputer'))]);
  await A.replicate(server);
  const other = await createKeyring('obce hasło 123456', FAST);
  const C = await createSyncEngine({ PouchDB, name: `teraz-test-C2-${tag}`, dek: other.dek, keyId: uuidv7(), keyring: other.keyring });
  try {
    await C.push([r(rec('Obce offline'))]); // pęk C zapisany lokalnie, zanim zobaczył serwer
    for (let i = 0; i < 3; i++) { // wynik nie może zależeć od tego, która wersja pęku „wygra” w CouchDB
      let err = null;
      try { await C.replicate(server); } catch (e) { err = e; }
      assert(err instanceof KeyMismatchError, `próba ${i}: oczekiwano KeyMismatchError, jest ${err?.name}`);
    }
    const doc = await server.get(KEYRING_DOC_ID, { conflicts: true });
    assertEqual(doc.keyId, k.keyId, 'na serwerze pęk komputera');
    assertEqual(doc._conflicts, undefined, 'bez obcej wersji pęku na serwerze');
    assertEqual((await server.allDocs()).rows.length, 2, 'bez obcych kopert');
    await A.replicate(server);
    await A.push([r(rec('Komputer dalej działa'))]);
  } finally {
    await C.destroy();
  }
}));

test('synchronizacja (silnik): skrót rekordu z kluczem — nie zależy od kolejności pól, zależy od klucza', async () => {
  const k = await sharedKeys();
  const key = await deriveIdKey(k.dekA);
  assertEqual(await recordHash(key, { a: 1, b: { c: 2, d: [3] } }), await recordHash(key, { b: { d: [3], c: 2 }, a: 1 }));
  assert(await recordHash(key, { a: 1 }) !== await recordHash(key, { a: 2 }));
  const other = await deriveIdKey((await createKeyring('inne hasło 123456', FAST)).dek);
  assert(await recordHash(key, { a: 1 }) !== await recordHash(other, { a: 1 }), 'bez klucza nie da się zgadywać treści');
});

test('synchronizacja (silnik): konflikt zapamiętany bez treści; wersje odczytywane z kopert na żądanie', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Spór');
  await roundTrip(A, B, server, [r(x)]);
  await A.push([r({ ...x, title: 'Spór — komputer' })]);
  await B.push([r({ ...x, title: 'Spór — telefon' })]);
  await A.replicate(server);
  await B.replicate(server);
  const got = await B.pull();
  await B.markApplied(got.items, got.seq);
  assertEqual(await B.listConflicts(), [{ type: 'reminder', id: x.id, damaged: false }]);
  const state = await B.db.get('_local/teraz-stan');
  assert(!JSON.stringify(state).includes('Spór'), 'stan lokalny bez treści');
  const versions = (await B.conflictVersions('reminder', x.id)).map((v) => v.record.title).sort();
  assertEqual(versions, ['Spór — komputer', 'Spór — telefon']);
}));

// --- Poprawki po przeglądzie Codex 6B (uwagi 3, 4, 6, 8, 9) ------------------------------------------------------

test('synchronizacja (silnik): jawne _deleted na serwerze — ostrzeżenie i rekord wysłany ponownie (uwaga 3)', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Nie do usunięcia przez serwer');
  await roundTrip(A, B, server, [r(a)]);
  const docId = await A.docIdFor('reminder', a.id);
  await server.remove(await server.get(docId));
  await A.replicate(server);
  const got = await A.pull();
  assertEqual(got.warnings, 1, 'ostrzeżenie o ingerencji');
  assertEqual(got.items, [], 'nic nie usunięte lokalnie');
  assertEqual(await A.push([r(a)]), { sent: 1, gone: 0, held: 0 }, 'rekord wysłany ponownie');
  await A.replicate(server);
  assert(!(await server.get(docId))._deleted, 'koperta wróciła na serwer');
}));

test('synchronizacja (silnik): koperta przeniesiona pod inny identyfikator — pominięta z ostrzeżeniem', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Pierwsza');
  const b = rec('Druga');
  await roundTrip(A, B, server, [r(a), r(b)]);
  const docA = await server.get(await A.docIdFor('reminder', a.id));
  const docB = await server.get(await A.docIdFor('reminder', b.id));
  await server.put({ ...docB, iv: docA.iv, ct: docA.ct }); // serwer podmienia treść B na treść A
  await B.replicate(server);
  const got = await B.pull();
  assertEqual(got.items, [], 'podmiana nie przyjęta');
  assertEqual(got.warnings, 1);
}));

test('synchronizacja (silnik): podmieniony pęk kluczy przy tym samym keyId — wstrzymane (uwaga 4)', () => withSetup(async ({ A, B, server }) => {
  await roundTrip(A, B, server, [r(rec('Jedna'))]);
  const doc = await server.get(KEYRING_DOC_ID);
  const forged = await createKeyring('hasło serwera 123456', FAST); // np. pęk z hasłem znanym atakującemu
  await server.put({ ...doc, keyring: forged.keyring });
  let err = null;
  try { await B.replicate(server); } catch (e) { err = e; }
  assert(err instanceof KeyMismatchError, `oczekiwano KeyMismatchError, jest ${err?.name}`);
  let err2 = null;
  try { await B.pull(); } catch (e) { err2 = e; }
  assert(err2 instanceof KeyMismatchError, 'odbiór też wstrzymany');
}));

test('synchronizacja (silnik): za duża koperta pominięta z ostrzeżeniem, pozostałe przyjęte (uwaga 6)', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Zwykła');
  await A.push([r(a)]);
  await A.replicate(server);
  await server.put({ _id: 'f'.repeat(32), v: 1, iv: 'A'.repeat(16), ct: 'A'.repeat(600 * 1024) });
  await B.replicate(server);
  const got = await B.pull();
  assertEqual(got.items.map((i) => i.id), [a.id]);
  assertEqual(got.warnings, 1);
  // Odrzucona już przy sprawdzaniu kształtu — przed dekodowaniem base64 i odszyfrowaniem.
  const k = await sharedKeys();
  let err = null;
  try {
    await openEnvelope(k.dekA, await deriveIdKey(k.dekA), { _id: 'f'.repeat(32), v: 1, iv: 'A'.repeat(16), ct: 'A'.repeat(MAX_ENVELOPE_CT + 4) });
  } catch (e) { err = e; }
  assertEqual(err?.message, 'Uszkodzona koperta synchronizacji.');
}));

test('synchronizacja (silnik): odbiór paczkami — duża liczba zmian w kilku krokach (uwaga 6)', () => withSetup(async ({ A, B, server }) => {
  const many = Array.from({ length: PULL_BATCH + 5 }, (_, i) => r(rec(`Sprawa ${i}`)));
  await A.push(many);
  await A.replicate(server);
  await B.replicate(server);
  const first = await B.pull();
  assert(first.more, 'są dalsze zmiany');
  assert(first.items.length <= PULL_BATCH);
  await B.markApplied(first.items, first.seq);
  const second = await B.pull();
  await B.markApplied(second.items, second.seq);
  assertEqual(first.items.length + second.items.length, many.length, 'wszystkie przyjęte');
  assert(!second.more);
}));

test('synchronizacja (silnik): stan lokalny bez UUID i typów rekordów (uwaga 8)', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Ukryta');
  const s = { type: 'series', record: { id: uuidv7(), rule: 'x' } };
  await roundTrip(A, B, server, [r(a), s]);
  for (const dev of [A, B]) {
    const text = JSON.stringify(await dev.db.get('_local/teraz-stan'));
    for (const leak of [a.id, s.record.id, 'reminder', 'series', 'Ukryta']) assert(!text.includes(leak), `stan zawiera: ${leak}`);
  }
  const got = await roundTrip(A, B, server, [s]); // usunięcie dalej działa (typ i id odszyfrowane ze stanu)
  assertEqual(got.items.map((i) => [i.type, i.id, i.gone]), [['reminder', a.id, true]]);
}));

test('synchronizacja (silnik): klucz identyfikatorów z etykiety ≥ 32 bajtów (uwaga 9)', async () => {
  const k = await sharedKeys();
  const key = await deriveIdKey(k.dekA);
  const again = await deriveIdKey(k.dekB);
  const id = uuidv7();
  assertEqual(await envelopeId(key, 'reminder', id), await envelopeId(again, 'reminder', id), 'ten sam klucz na obu urządzeniach');
});

// --- Potwierdzenie Codex 6B (A, B, C) ----------------------------------------------------------------------------

const ZERO = '0'.repeat(32);
const FFFF = 'f'.repeat(32);
/** Ręczne ustawienie ostatnio znanej wersji koperty w stanie lokalnym (symulacja historii). */
async function setBase(engine, docId, rev) {
  const state = await engine.db.get('_local/teraz-stan');
  state.entries[docId].r = rev;
  await engine.db.put(state);
}

test('synchronizacja (silnik): wersja bazowa poza historią zwycięzcy — lokalna zmiana jako jej dziecko, cudza zostaje liściem (B)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Spór');
  await roundTrip(A, B, server, [r(x)]);
  const docId = await A.docIdFor('reminder', x.id);
  const v1 = await A.db.get(docId, { revs: true });
  const body = { _id: docId, v: v1.v, k: v1.k, iv: v1.iv, ct: v1.ct };
  const h = v1._revisions.ids[0];
  // Dwie gałęzie z v1: „własna” 2-000… (przegrywa) i „cudza” 2-fff… (wygrywa).
  await A.db.bulkDocs([
    { ...body, _rev: `2-${ZERO}`, _revisions: { start: 2, ids: [ZERO, h] } },
    { ...body, _rev: `2-${FFFF}`, _revisions: { start: 2, ids: [FFFF, h] } },
  ], { new_edits: false });
  await setBase(A, docId, `2-${ZERO}`);
  const res = await A.push([r({ ...x, title: 'Spór — lokalna zmiana' })]);
  assertEqual(res, { sent: 1, gone: 0, held: 0 });
  const doc = await A.db.get(docId, { conflicts: true });
  const leaves = [doc._rev, ...(doc._conflicts ?? [])];
  assert(leaves.includes(`2-${FFFF}`), `cudza wersja nadal osobnym liściem: ${leaves.join(', ')}`);
  const mine = (await A.db.get(docId, { rev: leaves.find((l) => l.startsWith('3-')), revs: true }))._revisions.ids;
  assertEqual(mine[1], ZERO, 'lokalna zmiana wyrasta z wersji bazowej');
}));

test('synchronizacja (silnik): nieznana wersja bazowa — nic nie nadpisane, rekord wstrzymany (B)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Wstrzymana');
  await roundTrip(A, B, server, [r(x)]);
  const docId = await A.docIdFor('reminder', x.id);
  await B.push([r({ ...x, title: 'Z telefonu' })]);
  await B.replicate(server);
  await A.replicate(server); // cudza wersja przyszła, jeszcze nieprzyjęta
  const winner = (await A.db.get(docId))._rev;
  await setBase(A, docId, `5-${'a'.repeat(32)}`); // historia, której baza nie zna
  assertEqual(await A.push([r({ ...x, title: 'Z komputera' })]), { sent: 0, gone: 0, held: 1 });
  const doc = await A.db.get(docId, { conflicts: true });
  assertEqual([doc._rev, doc._conflicts], [winner, undefined], 'wersja z telefonu nietknięta');
}));

test('synchronizacja (silnik): gałąź, której nie ma po zapisie, nie jest oznaczona jako wysłana (A)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Gałąź');
  await roundTrip(A, B, server, [r(x)]);
  await B.push([r({ ...x, title: 'Z telefonu' })]);
  await B.replicate(server);
  await A.replicate(server);
  const orig = A.db.bulkDocs.bind(A.db);
  A.db.bulkDocs = (docs, opts, ...rest) => (opts?.new_edits === false ? Promise.resolve([]) : orig(docs, opts, ...rest)); // „cichy” błąd zapisu
  try {
    assertEqual(await A.push([r({ ...x, title: 'Z komputera' })]), { sent: 0, gone: 0, held: 1 });
  } finally {
    A.db.bulkDocs = orig;
  }
  assertEqual(await A.push([r({ ...x, title: 'Z komputera' })]), { sent: 1, gone: 0, held: 0 }, 'ponowione przy następnym wysłaniu');
}));

test('synchronizacja (silnik): uszkodzona koperta znanego rekordu — odtworzona przy następnym wysłaniu (C)', () => withSetup(async ({ A, B, server }) => {
  const a = rec('Do naprawy');
  await roundTrip(A, B, server, [r(a)]);
  const docId = await A.docIdFor('reminder', a.id);
  const bad = await server.get(docId);
  await server.put({ ...bad, ct: bad.ct.replace(/^.{8}/, 'AAAAAAAA') }); // serwer psuje kopertę
  await A.replicate(server);
  const got = await A.pull();
  assertEqual([got.items.length, got.warnings], [0, 1]);
  assertEqual(await A.push([r(a)]), { sent: 1, gone: 0, held: 0 }, 'poprawna koperta wysłana ponownie');
  await A.replicate(server);
  await B.replicate(server);
  const onB = await B.pull();
  assertEqual(onB.warnings, 0, 'telefon dostaje poprawną kopertę');
}));

test('synchronizacja (silnik): dispose() przerywa trwającą replikację i usuwa klucz (D)', async () => {
  const k = await sharedKeys();
  const tag = crypto.randomUUID().slice(0, 8);
  const server = new PouchDB(`teraz-test-serwer-${tag}`);
  let engine = null;
  engine = await createSyncEngine({
    PouchDB, name: `teraz-test-D-${tag}`, dek: k.dekA, keyId: k.keyId, keyring: k.keyring,
    pause: async (point) => { if (point === 'replicateTo') engine.dispose(); },
  });
  try {
    await engine.push(Array.from({ length: 30 }, (_, i) => r(rec(`Sprawa ${i}`))));
    const res = await engine.replicate(server);
    assertEqual(res.push.status, 'cancelled', 'wysyłanie przerwane');
    let err = null;
    try { await engine.push([r(rec('Po zamknięciu'))]); } catch (e) { err = e; }
    assert(err, 'silnik bez klucza nie wysyła');
  } finally {
    await engine.destroy();
    await server.destroy();
  }
});

// --- Drugie potwierdzenie Codex 6B (1–4, A) ----------------------------------------------------------------------

test('synchronizacja (silnik): uszkodzona przegrana wersja — konflikt oznaczony, pozostałe wersje czytelne (2)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Spór');
  await roundTrip(A, B, server, [r(x)]);
  const docId = await A.docIdFor('reminder', x.id);
  const v1 = await A.db.get(docId, { revs: true });
  const h = v1._revisions.ids[0];
  const good = await A.db.get(docId);
  // Zwycięzca poprawny (2-fff…), przegrana wersja (2-000…) uszkodzona przez serwer.
  await server.bulkDocs([
    { _id: docId, v: good.v, k: good.k, iv: good.iv, ct: good.ct, _rev: `2-${FFFF}`, _revisions: { start: 2, ids: [FFFF, h] } },
    { _id: docId, v: good.v, k: good.k, iv: good.iv, ct: `AAAA${good.ct.slice(4)}`, _rev: `2-${ZERO}`, _revisions: { start: 2, ids: [ZERO, h] } },
  ], { new_edits: false });
  await B.replicate(server);
  const got = await B.pull();
  assertEqual(got.warnings, 1);
  await B.markApplied(got.items, got.seq);
  assertEqual(await B.listConflicts(), [{ type: 'reminder', id: x.id, damaged: true }]);
  const versions = await B.conflictVersions('reminder', x.id);
  assertEqual(versions.map((v) => [v.rev, v.damaged, v.record?.title ?? null]),
    [[`2-${FFFF}`, false, 'Spór'], [`2-${ZERO}`, true, null]], 'poprawna wersja czytelna, uszkodzona oznaczona');
}));

test('synchronizacja (silnik): błąd pojedynczego dokumentu w zwykłym zapisie — wstrzymany, nie „wysłany” (3)', () => withSetup(async ({ A }) => {
  const a = rec('Pierwsza');
  const b = rec('Druga');
  const orig = A.db.bulkDocs.bind(A.db);
  A.db.bulkDocs = (docs, opts, ...rest) => {
    if (!Array.isArray(docs) || docs.length < 2) return orig(docs, opts, ...rest); // wewnętrzne zapisy PouchDB bez zmian
    return orig(docs.slice(1), opts).then((res) => [{ id: docs[0]._id, error: 'conflict' }, ...res]);
  };
  let first;
  try {
    first = await A.push([r(a), r(b)]);
  } finally {
    A.db.bulkDocs = orig;
  }
  assertEqual(first, { sent: 1, gone: 0, held: 1 });
  assertEqual((await A.listHeld()).map((x) => x.id).length, 1, 'wstrzymany zapamiętany');
  assert([a.id, b.id].includes((await A.listHeld())[0].id), 'z identyfikatorem rekordu');
  assertEqual(await A.push([r(a), r(b)]), { sent: 1, gone: 0, held: 0 }, 'ponowiony');
  assertEqual(await A.listHeld(), [], 'ostrzeżenie zdjęte po wysłaniu');
}));

test('synchronizacja (silnik): wstrzymany znacznik usunięcia — liczniki spójne, typ i id w listHeld (4)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Do usunięcia');
  await roundTrip(A, B, server, [r(x)]);
  const docId = await A.docIdFor('reminder', x.id);
  await B.push([r({ ...x, title: 'Zmiana na telefonie' })]);
  await B.replicate(server);
  await A.replicate(server);
  await setBase(A, docId, `5-${'a'.repeat(32)}`);
  assertEqual(await A.push([]), { sent: 0, gone: 0, held: 1 });
  assertEqual(await A.listHeld(), [{ type: 'reminder', id: x.id }]);
}));

test('synchronizacja (silnik): odbiór tej samej treści bez konfliktu usuwa stare oznaczenie konfliktu (ścieżka echo)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Rozstrzygnięta');
  await roundTrip(A, B, server, [r(x)]);
  const docId = await A.docIdFor('reminder', x.id);
  const state = await A.db.get('_local/teraz-stan');
  state.conflicts[docId] = { damaged: [`2-${ZERO}`] }; // pozostałość po wcześniejszym konflikcie
  await A.db.put(state);
  const cur = await server.get(docId);
  await server.put({ ...cur }); // nowa wersja o tej samej treści (np. po rozstrzygnięciu na innym urządzeniu)
  await A.replicate(server);
  const got = await A.pull();
  assertEqual(got.items, [], 'ta sama treść — nic do przyjęcia');
  assertEqual((await A.db.get('_local/teraz-stan')).conflicts, {}, 'oznaczenie usunięte');
}));

// --- Potwierdzenie Codex 6B.3c (uwagi 2–4) ------------------------------------------------------------------------

const RETIRED = '01a2b3c4-0000-7000-8000-0000000000aa';
/** Silnik z listą wycofanych kluczy (jak urządzenie po zmianie klucza). */
async function engineWithRetired(k, tag, name) {
  return createSyncEngine({ PouchDB, name: `teraz-test-${name}-${tag}`, dek: k.dekA, keyId: k.keyId, keyring: k.keyring, retired: [RETIRED] });
}
/** Dokument „starej koperty” wycofanego klucza na serwerze (treść nieistotna — nie jest otwierana). */
const staleDoc = (i) => ({ _id: `${'e'.repeat(31)}${i}`, v: 2, k: RETIRED, iv: 'A'.repeat(16), ct: 'A'.repeat(64) });

test('synchronizacja (silnik): nieaktualne są tylko koperty WYCOFANYCH kluczy; nieznane k = podmiana (uwaga 2)', () => withSetup(async ({ A, B, server, k, tag }) => {
  const x = rec('Aktualna');
  await roundTrip(A, B, server, [r(x)]);
  const C = await engineWithRetired(k, tag, 'C2');
  try {
    await server.put(staleDoc(1));
    const docId = await A.docIdFor('reminder', x.id);
    const cur = await server.get(docId);
    await server.put({ ...cur, k: '01a2b3c4-0000-7000-8000-0000000000bb' }); // podmiana samego k aktualnej koperty
    await C.push([r({ ...x })]);
    await C.replicate(server);
    const got = await C.pull();
    assertEqual(got.warningDetails.map((w) => [w.docId, w.reason]), [[docId, 'uszkodzona']], 'podmiana zgłoszona');
    const state = await C.db.get('_local/teraz-stan');
    assertEqual(Object.keys(state.stale), [staleDoc(1)._id], 'do sprzątania tylko koperta wycofanego klucza');
    assertEqual((await C.cleanupStale()).deleted, 1);
    assert(!(await C.db.get(docId))._deleted, 'aktualna (podmieniona) koperta NIE usunięta');
    assertEqual(await C.push([r({ ...x })]), { sent: 1, gone: 0, held: 0 }, 'aktualna wysłana ponownie');
  } finally {
    await C.destroy();
  }
}));

test('synchronizacja (silnik): błąd pojedynczego usunięcia przy sprzątaniu — ponowione w następnym cyklu (uwaga 3)', () => withSetup(async ({ server, k, tag }) => {
  const C = await engineWithRetired(k, tag, 'C3');
  try {
    await server.bulkDocs([staleDoc(1), staleDoc(2)]);
    await C.replicate(server);
    await C.pull();
    const orig = C.db.bulkDocs.bind(C.db);
    C.db.bulkDocs = (docs, opts, ...rest) => {
      if (!Array.isArray(docs) || !docs.every((d) => d._deleted)) return orig(docs, opts, ...rest);
      return orig(docs.slice(1), opts).then((res) => [{ id: docs[0]._id, error: 'conflict' }, ...res]);
    };
    try {
      assertEqual(await C.cleanupStale(), { deleted: 1, failed: 1 });
    } finally {
      C.db.bulkDocs = orig;
    }
    assertEqual(await C.cleanupStale(), { deleted: 1, failed: 0 }, 'ponowione');
    assertEqual(await C.cleanupStale(), { deleted: 0, failed: 0 }, 'nic już do sprzątania');
  } finally {
    await C.destroy();
  }
}));

// --- 6B.4a: identyczne wersje łączone automatycznie -------------------------------------------------------------

/** Liście (wersje nieusunięte) dokumentu w bazie. */
async function leavesOf(db, docId) {
  const doc = await db.get(docId, { conflicts: true });
  return [doc._rev, ...(doc._conflicts ?? [])];
}

test('synchronizacja (silnik): ta sama treść wysłana z dwóch urządzeń — jedna wersja, bez konfliktu (6B.4a)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Startowa');
  await A.push([r(x)]);
  await B.push([r(x)]); // np. oba urządzenia wysłały swoje dane po dołączeniu
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const docId = await A.docIdFor('reminder', x.id);
  assertEqual((await leavesOf(A.db, docId)).length, 2, 'przed odbiorem dwie gałęzie');
  const got = await A.pull();
  assertEqual([got.items.length, got.merged], [0, 1], 'bez konfliktu, zbędna gałąź usunięta');
  assertEqual(await A.listConflicts(), []);
  assertEqual((await leavesOf(A.db, docId)).length, 1);
  await A.replicate(server);
  await B.replicate(server);
  const onB = await B.pull();
  assertEqual([onB.items.length, onB.merged], [0, 0], 'telefon też bez konfliktu');
  assertEqual((await leavesOf(server, docId)).length, 1, 'serwer: jedna wersja');
  assertEqual(await A.push([r(x)]), { sent: 0, gone: 0, held: 0 }, 'nic do wysłania');
}));

test('synchronizacja (silnik): znacznik usunięcia łączy się tylko ze znacznikiem; z rekordem — zwykły konflikt (6B.4a)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Znika');
  const y = rec('Spór');
  await roundTrip(A, B, server, [r(x), r(y)]);
  await A.push([r(y)]); // x zniknął na komputerze
  await B.push([r(y)]); // i na telefonie (ten sam znacznik)
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const got = await A.pull();
  assertEqual(got.merged, 1, 'dwa znaczniki usunięcia = jedna wersja');
  assertEqual(await A.listConflicts(), []);
  // y: usunięty na komputerze, zmieniony na telefonie — to NIE jest duplikat.
  await A.push([]);
  await B.push([r(x), r({ ...y, title: 'Spór — telefon' })]);
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const got2 = await A.pull();
  const item = got2.items.find((i) => i.id === y.id);
  assert(item && item.conflicts.length === 1, 'usunięcie kontra zmiana — konflikt');
}));

test('synchronizacja (silnik): późniejsza zmiana na usuniętej gałęzi duplikatu wraca jako zwykły konflikt (6B.4a)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Wspólna');
  await A.push([r(x)]);
  await B.push([r(x)]);
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const docId = await A.docIdFor('reminder', x.id);
  const winner = (await A.db.get(docId))._rev;
  const ownA = (await A.db.get('_local/teraz-stan')).entries[docId].r;
  // Łączy urządzenie, którego gałąź wygrała; drugie (z przegraną gałęzią) zmienia sprawę, zanim zobaczy połączenie.
  const [keeper, other] = ownA === winner ? [A, B] : [B, A];
  if (keeper === B) await B.replicate(server);
  assertEqual((await keeper.pull()).merged, 1);
  await keeper.replicate(server);
  await other.push([r({ ...x, title: 'Wspólna — zmiana na przegranej gałęzi' })]);
  await other.replicate(server);
  await keeper.replicate(server);
  const got = await keeper.pull();
  const item = got.items.find((i) => i.id === x.id);
  assert(item, 'zmiana dotarła');
  const titles = [item.record.title, ...item.conflicts.map((c) => c.title)].sort();
  assertEqual(titles, ['Wspólna', 'Wspólna — zmiana na przegranej gałęzi'], 'zwykły konflikt dwóch różnych treści');
}));

// --- Przegląd Codex 0343077..b5e4a2a (uwagi 3, 6) ---------------------------------------------------------------

test('synchronizacja (silnik): znana koperta oznaczona przez serwer WYCOFANYM kluczem — ingerencja, nie sprzątanie (uwaga 3)', () => withSetup(async ({ server, k, tag }) => {
  const C = await engineWithRetired(k, tag, 'C4');
  try {
    const x = rec('Aktualna');
    await C.push([r(x)]);
    await C.replicate(server);
    const docId = await C.docIdFor('reminder', x.id);
    await server.put({ ...(await server.get(docId)), k: RETIRED });
    await C.replicate(server);
    const got = await C.pull();
    assertEqual(got.warningDetails.map((w) => [w.docId, w.reason]), [[docId, 'uszkodzona']], 'zgłoszona ingerencja');
    assertEqual(Object.keys((await C.db.get('_local/teraz-stan')).stale), [], 'nic do sprzątania');
    assertEqual((await C.cleanupStale()).deleted, 0);
    assertEqual(await C.push([r(x)]), { sent: 1, gone: 0, held: 0 }, 'aktualna wysłana ponownie');
  } finally {
    await C.destroy();
  }
}));

test('synchronizacja (silnik): verifyRemote — zachowany przodek usuniętej koperty to brak koperty (uwaga 3)', () => withSetup(async ({ A, server }) => {
  const x = rec('Usunięta na serwerze');
  await A.push([r(x)]);
  await A.replicate(server);
  assertEqual(await A.verifyRemote(server, { force: true }), 0, 'koperta jest');
  const docId = await A.docIdFor('reminder', x.id);
  await server.remove(await server.get(docId)); // wersja zostaje w historii jako przodek usuniętego liścia
  assertEqual(await A.verifyRemote(server, { force: true }), 1, 'brak żywej koperty wykryty');
  assertEqual(await A.push([r(x)]), { sent: 1, gone: 0, held: 0 }, 'oznaczona do ponownego wysłania');
}));

test('synchronizacja (silnik): nieudane usunięcie duplikatu ponawiane przy następnym odbiorze (uwaga 6)', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Startowa');
  await A.push([r(x)]);
  await B.push([r(x)]);
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const docId = await A.docIdFor('reminder', x.id);
  const orig = A.db.bulkDocs.bind(A.db);
  A.db.bulkDocs = (docs, opts, ...rest) => (Array.isArray(docs) && docs.length && docs.every((d) => d._deleted)
    ? Promise.resolve(docs.map((d) => ({ id: d._id, error: 'conflict' }))) : orig(docs, opts, ...rest));
  try {
    const got = await A.pull();
    await A.markApplied(got.items, got.seq);
  } finally {
    A.db.bulkDocs = orig;
  }
  assertEqual((await leavesOf(A.db, docId)).length, 2, 'usunięcie się nie udało');
  await A.pull();
  assertEqual((await leavesOf(A.db, docId)).length, 1, 'ponowione przy następnym odbiorze');
}));

// --- Przegląd Codex b5e4a2a..e23a797 (uwagi 3, 6) ---------------------------------------------------------------

test('synchronizacja (silnik): przegrana gałąź z k WYCOFANEGO klucza — uszkodzona wersja konfliktu, nie sprzątanie', () => withSetup(async ({ server, k, tag }) => {
  const C = await engineWithRetired(k, tag, 'C5');
  try {
    const x = rec('Sprawa w konflikcie');
    await C.push([r(x)]);
    await C.replicate(server);
    const docId = await C.docIdFor('reminder', x.id);
    const good = await server.get(docId);
    // Serwer dokłada przegraną gałąź (ta sama generacja co oryginał, najniższy skrót — przegrywa): ta sama treść,
    // ale `k` podmienione na rzeczywiście wycofany klucz.
    await server.bulkDocs([{ _id: docId, v: good.v, k: RETIRED, iv: good.iv, ct: good.ct,
      _rev: `1-${ZERO}`, _revisions: { start: 1, ids: [ZERO] } }], { new_edits: false });
    const winner = (await server.get(docId))._rev;
    assert(winner !== `1-${ZERO}`, 'podmieniona gałąź przegrywa');
    await C.replicate(server);
    const got = await C.pull();
    assertEqual(got.warningDetails.map((w) => [w.docId, w.rev, w.reason]), [[docId, `1-${ZERO}`, 'uszkodzona-wersja']]);
    await C.markApplied(got.items, got.seq);
    assertEqual(Object.keys((await C.db.get('_local/teraz-stan')).stale), [], 'nic nie trafiło do sprzątania');
    assertEqual((await C.cleanupStale()).deleted, 0);
    assertEqual(await C.listConflicts(), [{ type: 'reminder', id: x.id, damaged: true }], 'widoczna jako uszkodzona');
  } finally {
    await C.destroy();
  }
}));

test('synchronizacja (silnik): dwa dokumenty w kolejce ponowień — jeden odbiór obsługuje oba, bez konfliktu stanu', () => withSetup(async ({ A, B, server }) => {
  const x = rec('Pierwsza');
  const y = rec('Druga');
  await A.push([r(x), r(y)]);
  await B.push([r(x), r(y)]);
  await A.replicate(server);
  await B.replicate(server);
  await A.replicate(server);
  const orig = A.db.bulkDocs.bind(A.db);
  A.db.bulkDocs = (docs, opts, ...rest) => (Array.isArray(docs) && docs.length && docs.every((d) => d._deleted)
    ? Promise.resolve(docs.map((d) => ({ id: d._id, error: 'conflict' }))) : orig(docs, opts, ...rest));
  try {
    const got = await A.pull();
    await A.markApplied(got.items, got.seq);
  } finally {
    A.db.bulkDocs = orig;
  }
  assertEqual(Object.keys((await A.db.get('_local/teraz-stan')).recheck).length, 2, 'oba w kolejce');
  await A.pull(); // bez 409 na _local/teraz-stan
  for (const rec2 of [x, y]) assertEqual((await leavesOf(A.db, await A.docIdFor('reminder', rec2.id))).length, 1);
  assertEqual((await A.db.get('_local/teraz-stan')).recheck, {}, 'kolejka pusta');
}));

test('synchronizacja (silnik): oznaczenie „do sprzątania” zostawione przez starszą wersję przy znanym rekordzie — gałąź zostaje', () => withSetup(async ({ server, k, tag }) => {
  const C = await engineWithRetired(k, tag, 'C6');
  try {
    const x = rec('Sprawa w konflikcie');
    await C.push([r(x)]);
    await C.replicate(server);
    const docId = await C.docIdFor('reminder', x.id);
    const good = await server.get(docId);
    await server.bulkDocs([{ _id: docId, v: good.v, k: RETIRED, iv: good.iv, ct: good.ct,
      _rev: `1-${ZERO}`, _revisions: { start: 1, ids: [ZERO] } }], { new_edits: false });
    await C.replicate(server);
    // Stan po wersji e23a797: dokument jednocześnie znany i oznaczony do sprzątania.
    const state = await C.db.get('_local/teraz-stan');
    state.stale[docId] = true;
    await C.db.put(state);
    assertEqual((await C.cleanupStale()).deleted, 0, 'sprzątanie nie rusza znanego dokumentu');
    assertEqual((await leavesOf(C.db, docId)).length, 2, 'gałąź została');
    assertEqual((await C.db.get('_local/teraz-stan')).stale, {}, 'błędne oznaczenie zdjęte');
    // To samo przez odbiór: oznaczenie dodane jeszcze raz, odbiór je zdejmuje, gałąź widoczna jako uszkodzona.
    const again = await C.db.get('_local/teraz-stan');
    again.stale[docId] = true;
    await C.db.put(again);
    const got = await C.pull();
    await C.markApplied(got.items, got.seq);
    assertEqual((await C.db.get('_local/teraz-stan')).stale, {}, 'odbiór też zdejmuje oznaczenie');
    assertEqual(await C.listConflicts(), [{ type: 'reminder', id: x.id, damaged: true }]);
    assertEqual((await C.cleanupStale()).deleted, 0);
    assertEqual((await leavesOf(C.db, docId)).length, 2);
  } finally {
    await C.destroy();
  }
}));
