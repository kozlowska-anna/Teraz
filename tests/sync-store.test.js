// Synchronizacja magazynu Teraz (etap 6B.3b): store.openSync na prawdziwym magazynie. „Komputer” A, „telefon” B
// dołączony do klucza A (6B.1) i „serwer” S jako lokalna baza PouchDB — bez sieci.
/* global PouchDB */
import { test, assert, assertEqual } from './harness.js';
import {
  openStore, deleteDatabase, SyncRequiresEncryptionError, SyncDataError, EncryptionChangedError, SyncSessionClosedError,
  LockedError, ScreenLockedError, ConflictChangedError,
} from '../app/src/store.js';
import { parseBackup } from '../app/src/backup.js';
import { unlockWithPassword } from '../app/src/crypto.js';
import { createSyncEngine } from '../app/src/sync.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';
const sortById = (x) => [...x].sort((p, q) => (p.id < q.id ? -1 : 1));

async function withDevices(fn) {
  const tag = crypto.randomUUID().slice(0, 8);
  const nameA = `teraz-test-sA-${tag}`;
  const nameB = `teraz-test-sB-${tag}`;
  const server = new PouchDB(`teraz-test-sS-${tag}`);
  const hooksA = {}; // punkty zatrzymania komputera: hooksA[punkt] = async () => {...}
  const A = await openStore({ name: nameA, testHooks: { pause: async (point) => { await hooksA[point]?.(); } } });
  await A.addReminder({ title: 'Startowa sprawa' });
  await A.prepareEncryption(PW, FAST);
  await A.confirmEncryption();
  const B = await openStore({ name: nameB });
  const backup = await A.exportEncryptedBackup();
  await B.adoptBackup(parseBackup(backup.text).envelope, { password: PW });
  const sA = await A.openSync({ PouchDB });
  const sB = await B.openSync({ PouchDB });
  try {
    await fn({ A, B, sA, sB, server, tag, hooksA, nameA, nameB });
  } finally {
    for (const s of [sA, sB]) await s.destroy().catch(() => {});
    A.close();
    B.close();
    await server.destroy();
    await deleteDatabase(nameA);
    await deleteDatabase(nameB);
  }
}

const both = async (sA, sB, server) => {
  const a = await sA.cycle(server);
  const b = await sB.cycle(server);
  const a2 = await sA.cycle(server);
  return { a, b, a2 };
};

test('synchronizacja (magazyn): dodanie, edycja i usunięcie przechodzą między komputerem a telefonem', () => withDevices(async ({ A, B, sA, sB, server }) => {
  await both(sA, sB, server);
  const r = await A.addReminder({ title: 'Z komputera', notes: 'opis' });
  await both(sA, sB, server);
  assertEqual(await B.getReminder(r.id), await A.getReminder(r.id), 'nowa sprawa na telefonie');

  await B.editReminder(r.id, { title: 'Z komputera — poprawione na telefonie', notes: 'opis' });
  await both(sA, sB, server);
  assertEqual((await A.getReminder(r.id)).title, 'Z komputera — poprawione na telefonie', 'edycja wraca na komputer');

  await A.deleteReminder(r.id);
  await both(sA, sB, server);
  assert((await B.getReminder(r.id)).deletedAt, 'usunięcie (miękkie) na telefonie');
  assertEqual(sortById(await B.listReminders({ includeDeleted: true })), sortById(await A.listReminders({ includeDeleted: true })));
}));

test('synchronizacja (magazyn): seria i wykonanie wystąpienia przechodzą z regułami serii', () => withDevices(async ({ A, B, sA, sB, server }) => {
  const r = await A.addReminder({ title: 'Ćwiczenia', due: '2026-12-01' });
  await A.makeRecurring(r.id, { mode: 'fixed', unit: 'week', interval: 1 });
  await A.completeOccurrence(r.id);
  await both(sA, sB, server);
  assertEqual(sortById(await B.listSeries()), sortById(await A.listSeries()));
  assertEqual(sortById(await B.listReminders({ includeDeleted: true })), sortById(await A.listReminders({ includeDeleted: true })));
}));

test('synchronizacja (magazyn): zmiana na obu bez połączenia — oba urządzenia pokazują nowszą, konflikt zapamiętany', () => withDevices(async ({ A, B, sA, sB, server }) => {
  const r = await A.addReminder({ title: 'Wspólna' });
  await both(sA, sB, server);
  await A.editReminder(r.id, { title: 'Wspólna — komputer', notes: null }, { now: new Date('2026-11-28T10:00:00.000Z') });
  await B.editReminder(r.id, { title: 'Wspólna — telefon (nowsza)', notes: null }, { now: new Date('2026-11-28T11:00:00.000Z') });
  await both(sA, sB, server);
  await both(sA, sB, server);
  assertEqual((await A.getReminder(r.id)).title, 'Wspólna — telefon (nowsza)');
  assertEqual((await B.getReminder(r.id)).title, 'Wspólna — telefon (nowsza)');
  const conflicts = [...await sA.listConflicts(), ...await sB.listConflicts()];
  assert(conflicts.some((c) => c.id === r.id), 'konflikt zapamiętany');
  const holder = (await sA.listConflicts()).length ? sA : sB;
  const titles = (await holder.conflictVersions('reminder', r.id)).map((v) => v.record.title);
  assert(titles.includes('Wspólna — komputer'), 'starsza wersja zachowana do wyboru');
}));

test('synchronizacja (magazyn): zmiany łamiące reguły danych nie są stosowane', () => withDevices(async ({ A, B, sB, server, tag }) => {
  // „Zepsute” urządzenie ze wspólnym kluczem wysyła rekord bez tytułu (np. błąd w innej wersji aplikacji).
  const backup = await A.exportEncryptedBackup();
  const env = parseBackup(backup.text).envelope;
  const dek = await unlockWithPassword(env.keyring, PW);
  const bad = await createSyncEngine({ PouchDB, name: `teraz-test-sBad-${tag}`, dek, keyId: env.keyId, keyring: env.keyring });
  try {
    const sample = (await A.listReminders())[0];
    await bad.push([{ type: 'reminder', record: { ...sample, id: '01a2b3c4-0000-7000-8000-000000000001', title: '' } }]);
    await bad.replicate(server);
    const before = sortById(await B.listReminders({ includeDeleted: true }));
    let err = null;
    try { await sB.cycle(server); } catch (e) { err = e; }
    assert(err instanceof SyncDataError, `oczekiwano SyncDataError, jest ${err?.name}: ${err?.message}`);
    assertEqual(sortById(await B.listReminders({ includeDeleted: true })), before, 'dane telefonu bez zmian');
  } finally {
    await bad.destroy();
  }
}));

test('synchronizacja (magazyn): tylko przy szyfrowaniu; sesja wstrzymana po wymianie klucza', () => withDevices(async ({ A, sA, server, tag }) => {
  const plainName = `teraz-test-plain-${tag}`;
  const plain = await openStore({ name: plainName });
  let err = null;
  try { await plain.openSync({ PouchDB }); } catch (e) { err = e; }
  assert(err instanceof SyncRequiresEncryptionError, `jawna baza: ${err?.name}`);
  plain.close();
  await deleteDatabase(plainName);

  await A.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await A.confirmRekey();
  let err2 = null;
  try { await sA.cycle(server); } catch (e) { err2 = e; }
  assert(err2 instanceof EncryptionChangedError, `po wymianie klucza: ${err2?.name}`);
}));

// --- Poprawki po przeglądzie Codex 6B (uwagi 1, 2, 5) ------------------------------------------------------------

test('synchronizacja (magazyn): edycja między wysłaniem a odbiorem nie ginie — obie wersje jako konflikt (uwaga 1)', () => withDevices(async ({ A, B, sA, sB, server, hooksA }) => {
  const r = await A.addReminder({ title: 'Wspólna' });
  await both(sA, sB, server);
  await B.editReminder(r.id, { title: 'Wspólna — telefon', notes: null }, { now: new Date('2026-11-28T10:00:00.000Z') });
  await sB.cycle(server);
  // Komputer: wysłanie (nic do wysłania) → wymiana (przychodzi wersja telefonu) → TU edycja → odbiór.
  hooksA.syncBeforePull = async () => {
    hooksA.syncBeforePull = null;
    await A.editReminder(r.id, { title: 'Wspólna — komputer (nowsza)', notes: null }, { now: new Date('2026-11-28T11:00:00.000Z') });
  };
  await sA.cycle(server);
  assertEqual((await A.getReminder(r.id)).title, 'Wspólna — komputer (nowsza)', 'lokalna edycja nie nadpisana');
  await both(sA, sB, server);
  await both(sA, sB, server);
  assertEqual((await A.getReminder(r.id)).title, 'Wspólna — komputer (nowsza)');
  assertEqual((await B.getReminder(r.id)).title, 'Wspólna — komputer (nowsza)', 'telefon pokazuje nowszą');
  const holder = (await sA.listConflicts()).length ? sA : sB;
  const titles = (await holder.conflictVersions('reminder', r.id)).map((v) => v.record?.title);
  assert(titles.includes('Wspólna — telefon'), `wersja telefonu zachowana do wyboru: ${JSON.stringify(titles)}`);
}));

test('synchronizacja (magazyn): blokada w trakcie cyklu przerywa go; po odblokowaniu stara sesja nie działa (uwaga 2)', () => withDevices(async ({ A, sA, server, hooksA }) => {
  await A.addReminder({ title: 'Przed blokadą' });
  hooksA.syncBeforePull = async () => { hooksA.syncBeforePull = null; await A.lock(); };
  let err = null;
  try { await sA.cycle(server); } catch (e) { err = e; }
  assert(err instanceof LockedError || err instanceof SyncSessionClosedError, `w trakcie: ${err?.name}`);
  await A.unlock(PW);
  let err2 = null;
  try { await sA.push(); } catch (e) { err2 = e; }
  assert(err2 instanceof SyncSessionClosedError, `stara sesja po odblokowaniu: ${err2?.name}`);
  const fresh = await A.openSync({ PouchDB });
  await fresh.cycle(server); // nowa sesja działa (ta sama baza kopert — ten sam klucz)
  await A.lockScreen();
  let err3 = null;
  try { await fresh.push(); } catch (e) { err3 = e; }
  assert(err3 instanceof ScreenLockedError, `blokada ekranu: ${err3?.name}`);
}));

test('synchronizacja (magazyn): wymiana klucza czeka na koniec cyklu, a cykl nie dokończy się starym kluczem (uwaga 2)', () => withDevices(async ({ A, sA, server, hooksA }) => {
  await A.addReminder({ title: 'Przed wymianą' });
  await A.prepareRekey(PW, 'nowe hasło 2026', FAST);
  let release;
  const held = new Promise((r) => { release = r; });
  let entered;
  const inCycle = new Promise((r) => { entered = r; });
  hooksA.syncBeforePull = async () => { hooksA.syncBeforePull = null; entered(); await held; };
  const order = [];
  const cycle = sA.cycle(server).then(() => order.push('cykl ok'), (e) => order.push(`cykl: ${e.name}`));
  await inCycle;
  const rekey = A.confirmRekey().then(() => order.push('wymiana ok'));
  await new Promise((r) => setTimeout(r, 50));
  assertEqual(order, [], 'wymiana czeka na trwający cykl');
  release();
  await Promise.all([cycle, rekey]);
  assertEqual(order, ['cykl: SyncSessionClosedError', 'wymiana ok'], 'cykl przerwany, potem wymiana');
  assertEqual((await A.getEncryption()).state, 'on');
}));

test('synchronizacja (magazyn): po przyjęciu kopii z nowym kluczem stara baza kopert usunięta, brak KeyMismatch (uwaga 5)', () => withDevices(async ({ A, B, sA, sB, server, nameB, tag }) => {
  await both(sA, sB, server);
  await A.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await A.confirmRekey();
  const backup = await A.exportEncryptedBackup();
  await B.adoptBackup(parseBackup(backup.text).envelope, { password: 'nowe hasło 2026' }, { currentPassword: PW });
  const server2 = new PouchDB(`teraz-test-sS2-${tag}`); // nowy klucz = nowa baza na serwerze (6B.3c)
  const sA2 = await A.openSync({ PouchDB });
  const sB2 = await B.openSync({ PouchDB });
  try {
    const r = await A.addReminder({ title: 'Po nowym kluczu' });
    await both(sA2, sB2, server2);
    assertEqual((await B.getReminder(r.id)).title, 'Po nowym kluczu');
    const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => n.startsWith(`_pouch_${nameB}-koperty`));
    assertEqual(names, [`_pouch_${nameB}-koperty-${parseBackup(backup.text).envelope.keyId}`], 'tylko baza kopert nowego klucza');
  } finally {
    await sA2.destroy();
    await sB2.destroy();
    await server2.destroy();
  }
}));

// --- Potwierdzenie Codex 6B (D, F) -------------------------------------------------------------------------------

test('synchronizacja (magazyn): blokada w trakcie samej replikacji przerywa ją od razu, sesja bez klucza (D)', () => withDevices(async ({ A, sA, server, hooksA }) => {
  await A.addReminder({ title: 'W trakcie wysyłania' });
  let locked = false;
  hooksA.replicateTo = async () => { hooksA.replicateTo = null; A.lock(); locked = true; };
  let err = null;
  try { await sA.cycle(server); } catch (e) { err = e; }
  assert(locked, 'blokada w trakcie replicate.to');
  assert(err instanceof LockedError || err instanceof SyncSessionClosedError, `po blokadzie: ${err?.name}: ${err?.message}`);
  await A.unlock(PW);
  let err2 = null;
  try { await sA.cycle(server); } catch (e) { err2 = e; }
  assert(err2 instanceof SyncSessionClosedError, `stara sesja: ${err2?.name}`);
}));

test('synchronizacja (magazyn): wymiana klucza w DRUGIEJ karcie czeka na cykl pierwszej; potem pierwsza się zatrzymuje (D)', () => withDevices(async ({ sA, server, hooksA, nameA }) => {
  const tab2 = await openStore({ name: nameA });
  try {
    await tab2.unlock(PW);
    await tab2.prepareRekey(PW, 'nowe hasło 2026', FAST);
    let release;
    const held = new Promise((r) => { release = r; });
    let entered;
    const inCycle = new Promise((r) => { entered = r; });
    hooksA.replicateFrom = async () => { hooksA.replicateFrom = null; entered(); await held; };
    const order = [];
    const cycle = sA.cycle(server).then(() => order.push('cykl ok'), (e) => order.push(`cykl: ${e.name}`));
    await inCycle;
    const rekey = tab2.confirmRekey().then(() => order.push('wymiana ok'), (e) => order.push(`wymiana: ${e.name}`));
    await new Promise((r) => setTimeout(r, 100));
    assertEqual(order, [], 'druga karta czeka na blokadę synchronizacji');
    release();
    await Promise.all([cycle, rekey]);
    assertEqual(order, ['cykl ok', 'wymiana ok'], 'cykl pierwszej karty dokończony przed wymianą');
    let err = null;
    try { await sA.cycle(server); } catch (e) { err = e; }
    assert(err instanceof EncryptionChangedError, `pierwsza karta po wymianie w drugiej: ${err?.name}`);
  } finally {
    tab2.close();
  }
}));

test('synchronizacja (magazyn): baza kopert starego klucza usunięta już przy wymianie klucza (F)', () => withDevices(async ({ A, sA, server, nameA }) => {
  await sA.cycle(server);
  const before = (await indexedDB.databases()).map((d) => d.name).filter((n) => n.startsWith(`_pouch_${nameA}-koperty-`));
  assertEqual(before.length, 1, 'baza kopert istnieje');
  await A.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await A.confirmRekey();
  const after = (await indexedDB.databases()).map((d) => d.name).filter((n) => n.startsWith(`_pouch_${nameA}-koperty-`));
  assertEqual(after, [], 'usunięta bez ponownego otwarcia synchronizacji');
}));

// --- Drugie potwierdzenie Codex 6B (1, F) ------------------------------------------------------------------------

/** Nazwa lokalnej bazy kopert magazynu (jedyna o tym przedrostku). */
async function envelopeDbOf(storeName) {
  const names = (await indexedDB.databases()).map((d) => d.name).filter((n) => n.startsWith(`_pouch_${storeName}-koperty-`));
  return names.map((n) => n.slice('_pouch_'.length));
}

test('synchronizacja (magazyn): wstrzymany rekord widoczny w wyniku cyklu i w listHeld (1)', () => withDevices(async ({ A, B, sA, sB, server, nameA }) => {
  const x = await A.addReminder({ title: 'Wspólna' });
  await both(sA, sB, server);
  await B.editReminder(x.id, { title: 'Wspólna — telefon', notes: null });
  await sB.cycle(server);
  await sA.replicate(server); // wersja telefonu jest już w bazie kopert komputera, jeszcze nieprzyjęta
  const [dbName] = await envelopeDbOf(nameA);
  const raw = new PouchDB(dbName);
  const state = await raw.get('_local/teraz-stan');
  for (const e of Object.values(state.entries)) e.r = `9-${'b'.repeat(32)}`; // historia, której baza nie zna
  await raw.put(state);
  // bez raw.close(): PouchDB dzieli połączenie z bazą między instancjami o tej samej nazwie
  await A.editReminder(x.id, { title: 'Wspólna — komputer', notes: null });
  const res = await sA.cycle(server);
  assertEqual([res.held, res.retry], [1, true], `wynik cyklu: ${JSON.stringify(res)}`);
  assertEqual(await sA.listHeld(), [{ type: 'reminder', id: x.id }]);
  assertEqual((await A.getReminder(x.id)).title, 'Wspólna — komputer', 'lokalna zmiana nietknięta');
}));

test('synchronizacja (magazyn): baza starego klucza otwarta w drugiej karcie — usunięta po jej zamknięciu (F)', () => withDevices(async ({ A, sA, server, nameA }) => {
  await sA.cycle(server);
  const [oldName] = await envelopeDbOf(nameA);
  const other = new PouchDB(oldName);
  await other.info(); // „druga karta” trzyma bazę otwartą
  await A.prepareRekey(PW, 'nowe hasło 2026', FAST);
  await A.confirmRekey();
  await other.close().catch(() => {});
  let left = null;
  for (let i = 0; i < 40; i++) {
    left = await envelopeDbOf(nameA);
    if (!left.includes(oldName)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert(!left.includes(oldName), `stara baza nadal jest: ${left.join(', ')}`);
}));

// --- Trzecie potwierdzenie Codex 6B (1, 2) -----------------------------------------------------------------------

test('synchronizacja (magazyn): wynik cyklu sumuje oba okrążenia — paczka przyjęta przed powtórką nie ginie (1)', () => withDevices(async ({ A, B, sA, sB, server, hooksA }) => {
  const x = await A.addReminder({ title: 'Wspólna' });
  await both(sA, sB, server);
  const many = 205; // więcej niż jedna paczka odbioru (200)
  for (let i = 0; i < many; i++) await B.addReminder({ title: `Z telefonu ${i}` });
  await sB.cycle(server);
  await B.editReminder(x.id, { title: 'Wspólna — telefon', notes: null }); // osobny cykl → ostatnia zmiana, druga paczka
  await sB.cycle(server);
  // Po pierwszej przyjętej paczce komputer zmienia „Wspólną” — druga paczka wymusi drugie okrążenie.
  hooksA.syncAfterBatch = async () => {
    hooksA.syncAfterBatch = null;
    await A.editReminder(x.id, { title: 'Wspólna — komputer', notes: null });
  };
  const res = await sA.cycle(server);
  assertEqual(res.retry, false, 'po drugim okrążeniu bez powtórki');
  // Nowe sprawy telefonu (obie paczki); „Wspólna” pokazuje nowszą wersję komputera, więc nie liczy się jako przyjęta.
  assertEqual(res.applied, many, `przyjęte z obu okrążeń: ${JSON.stringify(res)}`);
  assertEqual(res.sent, 1, 'zmiana komputera wysłana w drugim okrążeniu');
  assertEqual(res.conflicts, 1, 'konflikt „Wspólnej”');
  assertEqual((await A.listReminders()).length, many + 2);
}));

test('synchronizacja (magazyn): konflikt z samą uszkodzoną drugą wersją liczony jako konflikt (2)', () => withDevices(async ({ A, sA, sB, server }) => {
  await both(sA, sB, server);
  // Świeża sprawa (sprawy startowe mają już zdrowy konflikt — oba urządzenia wysłały je po dołączeniu).
  const before = new Set((await server.allDocs()).rows.map((x) => x.id));
  await A.addReminder({ title: 'Świeża' });
  await sA.cycle(server);
  const doc = (await server.allDocs({ include_docs: true })).rows.map((x) => x.doc).find((d) => d.ct && !before.has(d._id));
  const [n] = doc._rev.split('-');
  const ZERO = '0'.repeat(32);
  // Rodzeństwo zwycięzcy o niższym skrócie (przegrywa), z uszkodzonym szyfrogramem.
  const sibling = { _id: doc._id, v: doc.v, k: doc.k, iv: doc.iv, ct: `AAAA${doc.ct.slice(4)}`, _rev: `${n}-${ZERO}` };
  const parent = (await server.get(doc._id, { revs: true }))._revisions;
  sibling._revisions = { start: Number(n), ids: [ZERO, ...parent.ids.slice(1)] };
  await server.bulkDocs([sibling], { new_edits: false });
  const res = await sB.cycle(server);
  assertEqual([res.conflicts, res.warnings], [1, 1], JSON.stringify(res));
  assertEqual((await sB.listConflicts()).filter((c) => c.damaged).length, 1, 'świeża sprawa oznaczona jako uszkodzony konflikt');
}));

test('synchronizacja (magazyn): uszkodzona koperta w paczce z powtórką — ostrzeżenie zgłoszone raz, mimo naprawy', () => withDevices(async ({ A, B, sA, sB, server, hooksA }) => {
  const q = await A.addReminder({ title: 'Q' });
  await A.addReminder({ title: 'P' });
  await both(sA, sB, server);
  await B.editReminder(q.id, { title: 'Q — telefon', notes: null });
  await sB.cycle(server);
  // Serwer psuje jedną kopertę, której telefon NIE zmieniał (wersja 1-…; zmieniona Q ma już wersję 2-…).
  const victim = (await server.allDocs({ include_docs: true })).rows.map((x) => x.doc)
    .find((d) => d.ct && d._rev.startsWith('1-'));
  const broken = `AAAA${victim.ct.slice(4)}`;
  await server.put({ ...victim, ct: broken });
  // W tej samej paczce co uszkodzona koperta: Q z telefonu + lokalna zmiana Q na komputerze → powtórka paczki.
  hooksA.syncBeforePull = async () => {
    hooksA.syncBeforePull = null;
    await A.editReminder(q.id, { title: 'Q — komputer', notes: null });
  };
  const res = await sA.cycle(server);
  assertEqual(res.retry, false, 'po drugim okrążeniu bez powtórki');
  // W drugim okrążeniu koperta jest już naprawiona (wysłana ponownie) — ostrzeżenie pochodzi z pierwszego.
  assertEqual(res.warnings, 1, `jedno ostrzeżenie: ${JSON.stringify(res.warningDetails)}`);
  assertEqual([res.warningDetails[0].docId, res.warningDetails[0].reason], [victim._id, 'uszkodzona']);
  const after = await server.get(victim._id);
  assert(after.ct !== broken, 'koperta na serwerze naprawiona');
}));

test('synchronizacja (magazyn): to samo ostrzeżenie w obu okrążeniach liczone raz (usuwanie powtórek)', () => withDevices(async ({ A, B, sA, sB, server, hooksA }) => {
  const q = await A.addReminder({ title: 'Q' });
  const p = await A.addReminder({ title: 'P' });
  await both(sA, sB, server);
  await B.editReminder(q.id, { title: 'Q — telefon', notes: null });
  await sB.cycle(server);
  // Uszkodzona PRZEGRANA wersja koperty P: wysłanie jej nie naprawia, więc drugie okrążenie odczyta to samo zdarzenie.
  const docs = (await server.allDocs({ include_docs: true })).rows.map((x) => x.doc).filter((d) => d.ct);
  const victim = docs.find((d) => d._rev.startsWith('1-'));
  const ZERO = '0'.repeat(32);
  await server.bulkDocs([{ _id: victim._id, v: victim.v, k: victim.k, iv: victim.iv, ct: `AAAA${victim.ct.slice(4)}`,
    _rev: `1-${ZERO}`, _revisions: { start: 1, ids: [ZERO] } }], { new_edits: false });
  hooksA.syncBeforePull = async () => {
    hooksA.syncBeforePull = null;
    await A.editReminder(q.id, { title: 'Q — komputer', notes: null }); // lokalna zmiana → powtórka paczki
  };
  const res = await sA.cycle(server);
  assertEqual(res.retry, false);
  assertEqual(res.warningDetails, [{ docId: victim._id, rev: `1-${ZERO}`, reason: 'uszkodzona-wersja' }],
    'jedno zdarzenie mimo odczytu w obu okrążeniach');
  assertEqual(res.warnings, 1);
  assertEqual((await A.getReminder(p.id)).title, 'P');
}));

// --- 6B.4a: rozstrzyganie konfliktów ----------------------------------------------------------------------------

/** Konflikt „Wspólnej”: komputer starszy, telefon nowszy (pokazywana). Zwraca sesję, która ma konflikt. */
async function makeConflict({ A, B, sA, sB, server }) {
  const r = await A.addReminder({ title: 'Wspólna' });
  await both(sA, sB, server);
  await A.editReminder(r.id, { title: 'Wspólna — komputer', notes: null }, { now: new Date('2026-11-28T10:00:00.000Z') });
  await B.editReminder(r.id, { title: 'Wspólna — telefon', notes: null }, { now: new Date('2026-11-28T11:00:00.000Z') });
  await both(sA, sB, server);
  await both(sA, sB, server);
  const holder = (await sA.listConflicts()).some((c) => c.id === r.id) ? { s: sA, store: A } : { s: sB, store: B };
  return { r, holder };
}

test('synchronizacja (magazyn): po dołączeniu urządzenia sprawy startowe nie są konfliktem (identyczne wersje, 6B.4a)', () => withDevices(async ({ sA, sB, server }) => {
  await both(sA, sB, server);
  await both(sA, sB, server);
  assertEqual([...await sA.listConflicts(), ...await sB.listConflicts()], [], 'brak konfliktów');
}));

test('synchronizacja (magazyn): wybór starszej wersji — zostaje na obu urządzeniach, konflikt znika (6B.4a)', () => withDevices(async (ctx) => {
  const { A, B, sA, sB, server } = ctx;
  const { r, holder } = await makeConflict(ctx);
  assertEqual((await A.getReminder(r.id)).title, 'Wspólna — telefon', 'pokazywana nowsza');
  const versions = await holder.s.conflictVersions('reminder', r.id);
  const older = versions.find((v) => v.record?.title === 'Wspólna — komputer');
  const res = await holder.s.resolveConflict('reminder', r.id, older.rev);
  assertEqual(res, { removed: 1, failed: 0 });
  assertEqual((await holder.store.getReminder(r.id)).title, 'Wspólna — komputer', 'wybrana wersja w magazynie od razu');
  await both(sA, sB, server);
  await both(sA, sB, server);
  assertEqual((await A.getReminder(r.id)).title, 'Wspólna — komputer');
  assertEqual((await B.getReminder(r.id)).title, 'Wspólna — komputer');
  assertEqual([...await sA.listConflicts(), ...await sB.listConflicts()], [], 'konflikt zniknął na obu');
  assertEqual((await holder.s.conflictVersions('reminder', r.id)).length, 1, 'jedna wersja');
}));

test('synchronizacja (magazyn): sprawa zmieniona po pokazaniu porównania — rozstrzygnięcie odrzucone, edycja zostaje (6B.4a)', () => withDevices(async (ctx) => {
  const { r, holder } = await makeConflict(ctx);
  const versions = await holder.s.conflictVersions('reminder', r.id);
  const older = versions.find((v) => v.record?.title === 'Wspólna — komputer');
  await holder.store.editReminder(r.id, { title: 'Wspólna — świeża edycja', notes: null });
  let err = null;
  try { await holder.s.resolveConflict('reminder', r.id, older.rev); } catch (e) { err = e; }
  assert(err instanceof ConflictChangedError, `oczekiwano ConflictChangedError, jest ${err?.name}`);
  assertEqual((await holder.store.getReminder(r.id)).title, 'Wspólna — świeża edycja', 'świeża edycja nie zginęła');
  let err2 = null;
  try { await holder.s.resolveConflict('reminder', r.id, '9-nieistniejaca'); } catch (e) { err2 = e; }
  assert(err2 instanceof ConflictChangedError, 'nieznana wersja');
}));

test('synchronizacja (magazyn): uszkodzonej wersji nie da się wybrać; rozstrzygnięcie ją usuwa (6B.4a)', () => withDevices(async ({ A, sA, sB, server }) => {
  await both(sA, sB, server);
  const before = new Set((await server.allDocs()).rows.map((x) => x.id));
  const fresh = await A.addReminder({ title: 'Świeża' });
  await sA.cycle(server);
  const doc = (await server.allDocs({ include_docs: true })).rows.map((x) => x.doc).find((d) => d.ct && !before.has(d._id));
  const [n] = doc._rev.split('-');
  const ZERO = '0'.repeat(32);
  const parent = (await server.get(doc._id, { revs: true }))._revisions;
  await server.bulkDocs([{ _id: doc._id, v: doc.v, k: doc.k, iv: doc.iv, ct: `AAAA${doc.ct.slice(4)}`, _rev: `${n}-${ZERO}`,
    _revisions: { start: Number(n), ids: [ZERO, ...parent.ids.slice(1)] } }], { new_edits: false });
  await sB.cycle(server);
  const versions = await sB.conflictVersions('reminder', fresh.id);
  const bad = versions.find((v) => v.damaged);
  const good = versions.find((v) => !v.damaged);
  let err = null;
  try { await sB.resolveConflict('reminder', fresh.id, bad.rev); } catch (e) { err = e; }
  assert(err instanceof ConflictChangedError, 'uszkodzonej nie da się wybrać');
  assertEqual(await sB.resolveConflict('reminder', fresh.id, good.rev), { removed: 1, failed: 0 });
  assertEqual((await sB.listConflicts()).filter((c) => c.id === fresh.id), [], 'konflikt rozstrzygnięty');
  await sB.cycle(server);
  assertEqual((await server.get(doc._id, { conflicts: true }))._conflicts, undefined, 'uszkodzona usunięta także z serwera');
}));

test('synchronizacja (magazyn): przerwanie między zapisem wybranej wersji a usunięciem gałęzi — ponowienie dokańcza', () => withDevices(async (ctx) => {
  const { r, holder } = await makeConflict(ctx);
  const versions = await holder.s.conflictVersions('reminder', r.id);
  const older = versions.find((v) => v.record?.title === 'Wspólna — komputer');
  assert(holder.store === ctx.A, 'konflikt na komputerze (tylko tam są punkty zatrzymania)');
  ctx.hooksA.resolveBeforeFinish = async () => { ctx.hooksA.resolveBeforeFinish = null; throw new Error('Przerwanie (test).'); };
  let err = null;
  try { await holder.s.resolveConflict('reminder', r.id, older.rev); } catch (e) { err = e; }
  assert(err, 'przerwane');
  assertEqual((await holder.store.getReminder(r.id)).title, 'Wspólna — komputer', 'wybrana wersja już w magazynie');
  assertEqual((await holder.s.listConflicts()).length, 1, 'gałęzie jeszcze są');
  assertEqual(await holder.s.resolveConflict('reminder', r.id, older.rev), { removed: 1, failed: 0 }, 'ponowienie dokańcza');
  assertEqual(await holder.s.listConflicts(), []);
}));
