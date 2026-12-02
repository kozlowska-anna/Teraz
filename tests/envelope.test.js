// Koperty synchronizacji (app/src/envelope.js, etap 6B.2): co widzi serwer i czy nie da się nimi manipulować.
import { test, assert, assertEqual } from './harness.js';
import { createKeyring, unlockWithPassword, DecryptError } from '../app/src/crypto.js';
import { createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';
import {
  deriveIdKey, envelopeId, sealEnvelope, openEnvelope, keyringDoc, KEYRING_DOC_ID, ENVELOPE_TYPES,
} from '../app/src/envelope.js';

const FAST = { iterations: 100000 };
const PW = 'hasło wspólne 2026';
const now = new Date('2026-11-28T10:00:00.000Z');
const KID = '01a2b3c4-0000-7000-8000-00000000000a'; // keyId klucza (koperta v2, 6B.3c)

let shared;
/** Jeden pęk, dwa „urządzenia”: każde odpakowuje klucz osobno (jak komputer i dołączony telefon). */
async function devices() {
  if (shared) return shared;
  const { keyring } = await createKeyring(PW, FAST);
  const dekA = await unlockWithPassword(keyring, PW);
  const dekB = await unlockWithPassword(keyring, PW);
  const other = await createKeyring('inne hasło 123456', FAST);
  shared = {
    keyring, dekA, dekB, idA: await deriveIdKey(dekA), idB: await deriveIdKey(dekB),
    dekX: other.dek, idX: await deriveIdKey(other.dek),
  };
  return shared;
}

const reminder = (title = 'Lekarz — wyniki badań', notes = 'tajny opis') => ({
  ...createReminder({ title, notes, due: '2026-12-01' }, { now }), schemaVersion: 2, seriesId: null, occurrence: null,
});

async function rejectsDecrypt(fn, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof DecryptError, `${msg}: oczekiwano DecryptError, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

test('koperty: urządzenia ze wspólnym kluczem liczą te same identyfikatory; inny klucz — inne', async () => {
  const d = await devices();
  const id = uuidv7();
  const a = await envelopeId(d.idA, 'reminder', id);
  assertEqual(await envelopeId(d.idB, 'reminder', id), a, 'telefon = komputer');
  assert(await envelopeId(d.idX, 'reminder', id) !== a, 'obcy klucz — inny identyfikator');
  assert(await envelopeId(d.idA, 'category', id) !== a, 'typ wchodzi do identyfikatora');
  assert(/^[0-9a-f]{32}$/.test(a), a);
});

test('koperty: serwer nie widzi treści, czasu utworzenia, typu ani dokładnej długości', async () => {
  const d = await devices();
  const r = reminder();
  const doc = await sealEnvelope(d.dekA, d.idA, 'reminder', r, KID);
  assertEqual(Object.keys(doc).sort(), ['_id', 'ct', 'iv', 'k', 'v'], 'k = keyId klucza (v2), nic więcej');
  const text = JSON.stringify(doc);
  for (const leak of [r.id, r.id.slice(0, 8), 'Lekarz', 'tajny', '2026-12-01', 'reminder', 'createdAt']) {
    assert(!text.includes(leak), `koperta zdradza: ${leak}`);
  }
  const short = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('A', null), KID);
  const longer = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('A'.repeat(60), null), KID);
  assertEqual(short.ct.length, longer.ct.length, 'tytuły o różnej długości → ten sam rozmiar (wyrównanie do 256 B)');
});

test('koperty: drugie urządzenie otwiera kopertę pierwszego; rekord bez zmian', async () => {
  const d = await devices();
  const r = reminder();
  const doc = await sealEnvelope(d.dekA, d.idA, 'reminder', r, KID);
  const opened = await openEnvelope(d.dekB, d.idB, { ...doc, _rev: '1-abc' });
  assertEqual(opened, { type: 'reminder', record: r, keyId: KID });
  for (const type of ENVELOPE_TYPES) {
    const rec = { id: uuidv7(), x: type };
    assertEqual((await openEnvelope(d.dekB, d.idB, await sealEnvelope(d.dekA, d.idA, type, rec, KID))).type, type);
  }
});

test('koperty: podmiana, uszkodzenie i obcy klucz są odrzucane', async () => {
  const d = await devices();
  const one = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('Jeden'), KID);
  const two = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('Dwa'), KID);
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, ct: two.ct, iv: two.iv }), 'treść przeniesiona do innej koperty (AAD)');
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, _id: two._id }), 'zmieniony _id');
  const flip = (s) => (s[5] === 'A' ? `${s.slice(0, 5)}B${s.slice(6)}` : `${s.slice(0, 5)}A${s.slice(6)}`);
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, ct: flip(one.ct) }), 'uszkodzony szyfrogram');
  await rejectsDecrypt(() => openEnvelope(d.dekX, d.idX, one), 'obcy klucz');
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, extra: 1 }), 'nieznane pole');
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, v: 1 }), 'nieznana (stara) wersja');
});

test('koperty: koperta z poprawnym szyfrogramem, ale rekordem innego identyfikatora — odrzucona', async () => {
  const d = await devices();
  // Ktoś z kluczem danych (ale to wciąż „nasze” urządzenie z błędem) zapisał rekord pod cudzym _id.
  const target = reminder('Cel');
  const fake = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('Podróbka'), KID);
  const targetId = await envelopeId(d.idA, 'reminder', target.id);
  // Przepieczętowanie podróbki z AAD celu — szyfrogram poprawny, ale identyfikator w środku inny niż _id.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new TextEncoder().encode(JSON.stringify({ t: 'reminder', r: reminder('Podróbka') }));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`teraz:koperta:v2:${targetId}:${KID}`) }, d.dekA, body);
  const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { _id: targetId, v: 2, k: KID, iv: b64(iv), ct: b64(ct) }), 'rekord niezgodny z _id');
  assert(fake._id !== targetId);
});

test('koperty: każde zapieczętowanie ma nowy IV; klucz identyfikatorów jest stały', async () => {
  const d = await devices();
  const r = reminder();
  const a = await sealEnvelope(d.dekA, d.idA, 'reminder', r, KID);
  const b = await sealEnvelope(d.dekA, d.idA, 'reminder', r, KID);
  assertEqual(a._id, b._id);
  assert(a.iv !== b.iv && a.ct !== b.ct, 'różne IV i szyfrogramy');
  const again = await deriveIdKey(d.dekA);
  assertEqual(await envelopeId(again, 'series', 'x'), await envelopeId(d.idA, 'series', 'x'));
});

test('koperty: dokument pęku kluczy — stały identyfikator, bez hasła i kodu', async () => {
  const d = await devices();
  const doc = keyringDoc({ keyId: uuidv7(), keyring: d.keyring });
  assertEqual(doc._id, KEYRING_DOC_ID);
  assert(!JSON.stringify(doc).includes(PW), 'bez hasła');
  assertEqual(Object.keys(doc).sort(), ['_id', 'keyId', 'keyring', 'v']);
});

test('koperty: podmiana samego znacznika klucza `k` — odrzucona (k jest w AAD)', async () => {
  const d = await devices();
  const one = await sealEnvelope(d.dekA, d.idA, 'reminder', reminder('Jeden'), KID);
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, k: '01a2b3c4-0000-7000-8000-0000000000ff' }), 'inny k');
  await rejectsDecrypt(() => openEnvelope(d.dekB, d.idB, { ...one, k: 'ZŁY KLUCZ' }), 'k w złym formacie');
});
