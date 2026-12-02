// Zmiana klucza między urządzeniami (etap 6B.3c, docs/projekt-synchronizacja.md). „Komputer” A zmienia hasło,
// „telefon” B (dołączony do klucza A, 6B.1) przyjmuje zmianę po wpisaniu nowego hasła; „serwer” S to lokalna baza
// PouchDB — bez sieci. Do tego próby podrobienia, cofnięcia i przerwania.
/* global PouchDB */
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, KeyRotatedError, KeyMismatchError, RotationRejectedError, KeyringUpdatedError,
} from '../app/src/store.js';
import { parseBackup } from '../app/src/backup.js';
import { createKeyring, rotateKeyring, WrongSecretError } from '../app/src/crypto.js';
import { KEYRING_DOC_ID } from '../app/src/envelope.js';
import { uuidv7 } from '../app/src/ids.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';
const PW2 = 'nowe hasło wspólne 2026';

async function withDevices(fn) {
  const tag = crypto.randomUUID().slice(0, 8);
  const nameA = `teraz-test-rA-${tag}`;
  const nameB = `teraz-test-rB-${tag}`;
  const server = new PouchDB(`teraz-test-rS-${tag}`);
  const hooksB = {};
  const A = await openStore({ name: nameA });
  await A.addReminder({ title: 'Startowa sprawa' });
  const { recoveryCode: codeA } = await A.prepareEncryption(PW, FAST);
  await A.confirmEncryption();
  const B = await openStore({ name: nameB, testHooks: { pause: async (p) => { await hooksB[p]?.(); } } });
  await B.adoptBackup(parseBackup((await A.exportEncryptedBackup()).text).envelope, { password: PW });
  const sessions = [];
  const open = async (store) => { const s = await store.openSync({ PouchDB }); sessions.push(s); return s; };
  try {
    await fn({ A, B, server, open, hooksB, nameB, codeA, reopenB: async () => { B.close(); return openStore({ name: nameB }); } });
  } finally {
    for (const s of sessions) await s.destroy().catch(() => {});
    A.close();
    B.close();
    await server.destroy();
    await deleteDatabase(nameA);
    await deleteDatabase(nameB);
  }
}

const rejects = async (fn, Cls, msg) => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, jest ${err?.name}: ${err?.message}`);
  return err;
};

/** Komputer zmienia hasło i publikuje nowy pęk (nowa sesja po wymianie klucza). */
async function rotateOnA(A, open, server, newPassword = PW2) {
  const { recoveryCode } = await A.prepareRekey(PW, newPassword, FAST);
  await A.confirmRekey();
  const sA = await open(A);
  const res = await sA.cycle(server);
  return { sA, res, recoveryCode };
}

test('zmiana klucza: telefon przyjmuje nowe hasło z komputera; nic nie ginie, stare hasło przestaje działać', () => withDevices(async ({ A, B, server, open }) => {
  const sA0 = await open(A);
  const sB = await open(B);
  await sA0.cycle(server);
  await sB.cycle(server);
  const offline = await B.addReminder({ title: 'Z telefonu, jeszcze niewysłane' });
  const { sA, res } = await rotateOnA(A, open, server);
  assert(res.cleaned > 0, `stare koperty usunięte: ${JSON.stringify(res)}`);
  const newKeyId = (await server.get(KEYRING_DOC_ID)).keyId;
  const envs = (await server.allDocs({ include_docs: true })).rows.filter((x) => x.doc?.ct).map((x) => x.doc);
  assert(envs.length > 0 && envs.every((d) => d.k === newKeyId), 'na serwerze tylko koperty nowego klucza');
  const after = await A.addReminder({ title: 'Po zmianie hasła' });
  await sA.cycle(server);

  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'telefon widzi zmianę klucza');
  await B.acceptRotation(err.rotation, { password: PW2 }, { batchSize: 1 });
  assertEqual((await B.getEncryption()).state, 'on');
  const sB2 = await open(B);
  await sB2.cycle(server);
  await sA.cycle(server);
  await sB2.cycle(server);
  assertEqual((await B.getReminder(after.id)).title, 'Po zmianie hasła', 'zmiany z komputera na telefonie');
  assertEqual((await A.getReminder(offline.id)).title, 'Z telefonu, jeszcze niewysłane', 'niewysłana zmiana telefonu nie zginęła');

  B.lock();
  await rejects(() => B.unlock(PW), WrongSecretError, 'stare hasło na telefonie');
  await B.unlock(PW2);
}));

test('zmiana klucza: złe nowe hasło — nic nie zmienione, telefon działa dalej starym', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  await rotateOnA(A, open, server);
  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'zmiana widoczna');
  const before = await B.getEncryption();
  await rejects(() => B.acceptRotation(err.rotation, { password: 'nie to hasło 2026' }), WrongSecretError, 'złe hasło');
  assertEqual(await B.getEncryption(), before, 'stan szyfrowania bez zmian');
  B.lock();
  await B.unlock(PW);
}));

test('zmiana klucza: podrobiony pęk bez dowodu przejścia — KeyMismatch, nie prośba o hasło', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  const fake = await createKeyring('hasło atakującego 2026', FAST);
  const doc = await server.get(KEYRING_DOC_ID);
  await server.put({ _id: KEYRING_DOC_ID, _rev: doc._rev, v: doc.v, keyId: uuidv7(), keyring: fake.keyring });
  await rejects(() => sB.cycle(server), KeyMismatchError, 'bez dowodu');
}));

test('zmiana klucza: dowód od innego klucza (atakujący zna hasło nowego pęku, nie zna klucza telefonu) — odrzucone', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  const myKeyId = (await server.get(KEYRING_DOC_ID)).keyId; // wspólny klucz komputera i telefonu
  const own = await createKeyring('hasło atakującego 2026', FAST);
  // Atakujący podpisuje dowód SWOIM nowym kluczem (podpis poprawny), ale opakowany stary klucz to jego własny.
  const forgedId = uuidv7();
  const r = await rotateKeyring(own.keyring, { password: 'hasło atakującego 2026' }, 'nowe hasło atakującego',
    { ...FAST, fromKeyId: myKeyId, toKeyId: forgedId });
  const forged = { keyId: forgedId, keyring: r.keyring, transition: r.transition };
  const doc = await server.get(KEYRING_DOC_ID);
  await server.put({ _id: KEYRING_DOC_ID, _rev: doc._rev, v: doc.v, ...forged });
  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'kształt dowodu poprawny');
  await rejects(() => B.acceptRotation(err.rotation, { password: 'nowe hasło atakującego' }), RotationRejectedError,
    'stary klucz z dowodu to nie klucz telefonu');
  B.lock();
  await B.unlock(PW); // klucz i hasło telefonu bez zmian
}));

test('zmiana klucza: cofnięcie do wycofanego klucza — urządzenia nie wracają, przywracają nowy pęk; przyjęcie odrzucone', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  const oldDoc = await server.get(KEYRING_DOC_ID);
  const { sA } = await rotateOnA(A, open, server);
  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'zmiana widoczna');
  await B.acceptRotation(err.rotation, { password: PW2 });
  const sB2 = await open(B);
  await sB2.cycle(server);
  // Serwer przywraca stary pęk (np. ten, którego hasło wyciekło).
  const cur = await server.get(KEYRING_DOC_ID);
  await server.put({ ...oldDoc, _rev: cur._rev });
  // Stary klucz jest na liście wycofanych obu urządzeń: każde z nich nadpisuje go nowym pękiem (z dowodem przejścia).
  await sB2.cycle(server);
  assertEqual((await server.get(KEYRING_DOC_ID)).keyId, err.rotation.keyId, 'telefon przywrócił nowy pęk');
  await server.put({ ...oldDoc, _rev: (await server.get(KEYRING_DOC_ID))._rev });
  await sA.cycle(server);
  assertEqual((await server.get(KEYRING_DOC_ID)).keyId, err.rotation.keyId, 'komputer też');
  B.lock();
  await rejects(() => B.unlock(PW), WrongSecretError, 'stare hasło nadal nie działa');
  await B.unlock(PW2);
  const rotation = { keyId: oldDoc.keyId, keyring: oldDoc.keyring, transition: { from: err.rotation.keyId, to: oldDoc.keyId, prev: err.rotation.transition.prev } };
  await rejects(() => B.acceptRotation(rotation, { password: PW }), RotationRejectedError, 'wycofany klucz');
}));

test('zmiana klucza: przerwanie przeszyfrowania na telefonie — dokończone po odblokowaniu nowym hasłem', () => withDevices(async ({ A, B, server, open }) => {
  for (let i = 0; i < 5; i++) await B.addReminder({ title: `Sprawa ${i}` });
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  await rotateOnA(A, open, server);
  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'zmiana widoczna');
  let failed = null;
  try { await B.acceptRotation(err.rotation, { password: PW2 }, { batchSize: 2, failAfterBatches: 1 }); } catch (e) { failed = e; }
  assert(failed, 'przerwane w trakcie');
  assertEqual((await B.getEncryption()).state, 'rekeying');
  B.lock();
  await rejects(() => B.unlock(PW), WrongSecretError, 'stare hasło już nie działa');
  await B.unlock(PW2);
  assertEqual((await B.getEncryption()).state, 'on');
  assertEqual((await B.listReminders()).length, 6, 'wszystkie sprawy czytelne');
}));

test('zmiana klucza: dwie zmiany pod rząd, telefon offline — KeyMismatch (dołączenie z kopii)', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  await rotateOnA(A, open, server);
  await A.prepareRekey(PW2, 'trzecie hasło wspólne 2026', FAST);
  await A.confirmRekey();
  await (await open(A)).cycle(server);
  await rejects(() => sB.cycle(server), KeyMismatchError, 'dowód K2→K3 nie od klucza telefonu');
}));

// --- Potwierdzenie Codex 6B.3c (uwagi 1 i 4, brakujące testy) ----------------------------------------------------

/** Telefon zsynchronizowany, komputer zmienia hasło; zwraca sesję telefonu i zgłoszoną zmianę. */
async function rotatedSetup({ A, B, server, open }) {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  const rot = await rotateOnA(A, open, server);
  const err = await rejects(() => sB.cycle(server), KeyRotatedError, 'zmiana widoczna');
  return { sB, rotation: err.rotation, ...rot };
}

test('zmiana klucza: podmieniony keyId/to przy prawdziwym pęku i dowodzie — odrzucone (podpis, uwaga 1)', () => withDevices(async (ctx) => {
  const { rotation } = await rotatedSetup(ctx);
  const otherId = uuidv7();
  const forged = { keyId: otherId, keyring: rotation.keyring, transition: { ...rotation.transition, to: otherId } };
  await rejects(() => ctx.B.acceptRotation(forged, { password: PW2 }), RotationRejectedError, 'podpis nie obejmuje nowego to');
  ctx.B.lock();
  await ctx.B.unlock(PW); // telefon bez zmian
  await ctx.B.acceptRotation(rotation, { password: PW2 }); // prawdziwa zmiana nadal przyjmowalna
}));

test('zmiana klucza: identyfikator nowego klucza w złym formacie — odrzucony (silnik i acceptRotation)', () => withDevices(async (ctx) => {
  const { rotation } = await rotatedSetup(ctx);
  const bad = { ...rotation, keyId: 'ZŁY KLUCZ!', transition: { ...rotation.transition, to: 'ZŁY KLUCZ!' } };
  await rejects(() => ctx.B.acceptRotation(bad, { password: PW2 }), RotationRejectedError, 'zły format');
  const doc = await ctx.server.get(KEYRING_DOC_ID);
  await ctx.server.put({ ...doc, keyId: bad.keyId, transition: bad.transition });
  const sB2 = await ctx.open(ctx.B);
  // replicate: najpierw pobranie podmienionego pęku, dopiero potem sprawdzenie (cycle zaczyna od lokalnego wysłania).
  await rejects(() => sB2.replicate(ctx.server), KeyMismatchError, 'silnik nie zgłasza takiej zmiany');
}));

test('zmiana klucza: serwer odmawia nowej koperty — stare nie są sprzątane, brakująca wysłana ponownie (uwaga 4)', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  await A.prepareRekey(PW, PW2, FAST);
  await A.confirmRekey();
  const sA = await open(A);
  // Serwer odmawia JEDNEJ nowej koperty (jak CouchDB przy odmowie zapisu: odpowiedź 403 dla dokumentu).
  const orig = server.bulkDocs.bind(server);
  let denied = null;
  server.bulkDocs = function (req, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    const docs = req?.docs;
    const victim = req?.new_edits === false && !denied && docs?.find((d) => d.ct && d.k);
    if (victim) {
      denied = victim._id;
      const p = orig({ docs: docs.filter((d) => d._id !== denied), new_edits: false }, opts)
        .then((res) => [...res, { id: denied, error: 'forbidden', name: 'forbidden', status: 403, reason: 'odmowa' }]);
      if (cb) { p.then((x) => cb(null, x), cb); return undefined; }
      return p;
    }
    return cb ? orig(req, opts, cb) : orig(req, opts);
  };
  let res;
  try { res = await sA.cycle(server); } finally { server.bulkDocs = orig; }
  assert(denied, 'odmowa wystąpiła');
  assertEqual([res.notOnServer, res.cleaned], [1, 0], `bez sprzątania: ${JSON.stringify(res)}`);
  const newKeyId = (await server.get(KEYRING_DOC_ID)).keyId;
  const oldLeft = (await server.allDocs({ include_docs: true })).rows.filter((x) => x.doc?.ct && x.doc.k !== newKeyId);
  assert(oldLeft.length > 0, 'stare koperty zostały');
  const res2 = await sA.cycle(server);
  assertEqual(res2.notOnServer, 0, 'brakująca wysłana ponownie');
  assert(res2.cleaned > 0, 'teraz sprzątanie');
  assert(!(await server.get(denied))._deleted, 'odrzucona koperta jest już na serwerze');
}));

test('zmiana klucza: zamknięcie aplikacji w połowie przyjmowania — po ponownym otwarciu dokończone nowym hasłem', () => withDevices(async (ctx) => {
  for (let i = 0; i < 5; i++) await ctx.B.addReminder({ title: `Sprawa ${i}` });
  const { rotation } = await rotatedSetup(ctx);
  let failed = null;
  try { await ctx.B.acceptRotation(rotation, { password: PW2 }, { batchSize: 2, failAfterBatches: 1 }); } catch (e) { failed = e; }
  assert(failed, 'przerwane');
  const B2 = await ctx.reopenB();
  try {
    assertEqual((await B2.getEncryption()).state, 'rekeying');
    await rejects(() => B2.unlock(PW), WrongSecretError, 'stare hasło');
    await B2.unlock(PW2);
    assertEqual((await B2.getEncryption()).state, 'on');
    assertEqual((await B2.listReminders()).length, 6);
  } finally {
    B2.close();
  }
}));

test('zmiana klucza: przyjęcie nowym KODEM odzyskiwania; przerwane — dokończone tym kodem', () => withDevices(async (ctx) => {
  for (let i = 0; i < 4; i++) await ctx.B.addReminder({ title: `Sprawa ${i}` });
  const { rotation, recoveryCode } = await rotatedSetup(ctx);
  await rejects(() => ctx.B.acceptRotation(rotation, { recoveryCode: 'AAAA-BBBB' }), WrongSecretError, 'zły kod');
  let failed = null;
  try { await ctx.B.acceptRotation(rotation, { recoveryCode }, { batchSize: 2, failAfterBatches: 1 }); } catch (e) { failed = e; }
  assert(failed, 'przerwane');
  const B2 = await ctx.reopenB();
  try {
    await B2.recoverWithCode(recoveryCode, 'hasło po odzyskaniu 2026', FAST);
    assertEqual((await B2.getEncryption()).state, 'on');
    assertEqual((await B2.listReminders()).length, 5, 'wszystkie sprawy czytelne');
    B2.lock();
    await B2.unlock('hasło po odzyskaniu 2026');
  } finally {
    B2.close();
  }
}));

// --- Odbiór 6B.5: odzyskanie kodem na jednym urządzeniu dociera do pozostałych -------------------------------------

test('odzyskanie kodem: nowe hasło z komputera trafia na telefon (ten sam klucz, bez przeszyfrowania)', () => withDevices(async ({ A, B, server, open, codeA }) => {
  const sA = await open(A);
  const sB = await open(B);
  await sA.cycle(server);
  await sB.cycle(server);
  A.lock();
  await A.recoverWithCode(codeA, 'hasło po odzyskaniu 2026', FAST);
  const sA2 = await open(A);
  await sA2.cycle(server); // publikuje nową wersję pęku
  assertEqual((await server.get(KEYRING_DOC_ID)).keyringRev, 1, 'na serwerze nowa wersja pęku');
  const err = await rejects(() => sB.cycle(server), KeyringUpdatedError, 'telefon widzi nową wersję pęku');
  await rejects(() => B.acceptKeyringUpdate(err.update, { password: PW }), WrongSecretError, 'stare hasło nie otwiera nowego pęku');
  await B.acceptKeyringUpdate(err.update, { password: 'hasło po odzyskaniu 2026' });
  const sB2 = await open(B);
  const r = await A.addReminder({ title: 'Po odzyskaniu' });
  await sA2.cycle(server);
  await sB2.cycle(server);
  assertEqual((await B.getReminder(r.id)).title, 'Po odzyskaniu', 'synchronizacja działa dalej');
  B.lock();
  await rejects(() => B.unlock(PW), WrongSecretError, 'stare hasło na telefonie');
  await B.unlock('hasło po odzyskaniu 2026');
}));

test('odzyskanie kodem: podrobiona „nowsza wersja” pęku (bez podpisu kluczem danych) — KeyMismatch', () => withDevices(async ({ A, B, server, open }) => {
  const sB = await open(B);
  await (await open(A)).cycle(server);
  await sB.cycle(server);
  const doc = await server.get(KEYRING_DOC_ID);
  const fake = await createKeyring('hasło atakującego 2026', FAST);
  await server.put({ ...doc, keyring: fake.keyring, keyringRev: 7, keyringMac: 'ab'.repeat(32) });
  await rejects(() => sB.replicate(server), KeyMismatchError, 'zły podpis');
  const forged = { keyId: doc.keyId, keyring: fake.keyring, keyringRev: 7, keyringMac: 'ab'.repeat(32) };
  await rejects(() => B.acceptKeyringUpdate(forged, { password: 'hasło atakującego 2026' }), RotationRejectedError, 'przyjęcie odrzucone');
}));

test('odzyskanie kodem: serwer cofa do starszej wersji pęku — urządzenie przywraca nowszą', () => withDevices(async ({ A, server, open, codeA }) => {
  const sA = await open(A);
  await sA.cycle(server);
  const oldDoc = await server.get(KEYRING_DOC_ID);
  A.lock();
  await A.recoverWithCode(codeA, 'hasło po odzyskaniu 2026', FAST);
  const sA2 = await open(A);
  await sA2.cycle(server);
  await server.put({ ...oldDoc, _rev: (await server.get(KEYRING_DOC_ID))._rev });
  await sA2.cycle(server);
  assertEqual((await server.get(KEYRING_DOC_ID)).keyringRev, 1, 'komputer przywrócił nowszą wersję');
}));

test('odzyskanie kodem na DWÓCH urządzeniach naraz — ta sama wersja wygrywa wszędzie, drugie urządzenie prosi o jej hasło (uwaga 5)', () => withDevices(async ({ A, B, server, open, codeA }) => {
  const sA = await open(A);
  const sB = await open(B);
  await sA.cycle(server);
  await sB.cycle(server);
  A.lock();
  B.lock();
  await A.recoverWithCode(codeA, 'hasło komputera po odzyskaniu', FAST);
  await B.recoverWithCode(codeA, 'hasło telefonu po odzyskaniu', FAST);
  const devices = [
    { store: A, pw: 'hasło komputera po odzyskaniu', s: await open(A) },
    { store: B, pw: 'hasło telefonu po odzyskaniu', s: await open(B) },
  ];
  // Kilka okrążeń: wersja, która przegrywa, zostaje zastąpiona; jej urządzenie dostaje prośbę o hasło zwycięzcy.
  let accepted = 0;
  for (let round = 0; round < 4; round++) {
    for (const [i, d] of devices.entries()) {
      try {
        await d.s.cycle(server);
      } catch (err) {
        assert(err instanceof KeyringUpdatedError, `okrążenie ${round}: ${err?.name}: ${err?.message}`);
        const other = devices[1 - i];
        await d.store.acceptKeyringUpdate(err.update, { password: other.pw });
        d.pw = other.pw;
        d.s = await open(d.store);
        accepted++;
      }
    }
  }
  assertEqual(accepted, 1, 'dokładnie jedno urządzenie przyjęło wersję drugiego');
  assertEqual(devices[0].pw, devices[1].pw, 'wspólne hasło');
  const r = await A.addReminder({ title: 'Po wszystkim' });
  await devices[0].s.cycle(server);
  await devices[1].s.cycle(server);
  assertEqual((await B.getReminder(r.id)).title, 'Po wszystkim', 'synchronizacja działa');
}));
