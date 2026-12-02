// Kopie zaszyfrowane, format 3 (docs/projekt-zaszyfrowane-kopie.md, krok 4a): koperta, hasło i kod z chwili
// eksportu, AAD nagłówka, uszkodzenia, dokument w środku. Mniej iteracji PBKDF2, żeby testy trwały krótko.
import { test, assert, assertEqual } from './harness.js';
import { createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';
import { createKeyring, changePassword, encryptBlob, decryptBlob, encryptField, DecryptError } from '../app/src/crypto.js';
import {
  parseBackup, buildEncryptedBackup, buildVerifiedEncryptedBackup, openEncryptedBackup, backupFileName,
  ENCRYPTED_FORMAT_VERSION, ENCRYPTED_NOTE, MAX_FORMAT_VERSION, LIMITS,
} from '../app/src/backup.js';

const FAST = { iterations: 100000 };
const PW = 'zielony kubek 42';
const now = new Date('2026-11-25T10:00:00.000Z');
const T = '2026-11-25T10:00:00.000Z';

let shared;
/** Jeden pęk kluczy na cały plik (PBKDF2 trwa). */
async function key() {
  if (!shared) {
    const { keyring, dek, recoveryCode } = await createKeyring(PW, FAST);
    shared = { keyring, dek, recoveryCode, keyId: uuidv7() };
  }
  return shared;
}

function data() {
  const series = {
    id: uuidv7(), schemaVersion: 1,
    rule: { mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-11-23', weekdays: [1, 3] },
    time: null, status: 'active', createdAt: T, updatedAt: T, deletedAt: null,
  };
  const v2 = (r, seriesId = null, occurrence = null) => ({ ...r, schemaVersion: 2, seriesId, occurrence });
  const category = { id: uuidv7(), name: 'Zdrowie', color: 'sage', createdAt: T, updatedAt: T, deletedAt: null };
  return {
    reminders: [
      v2(createReminder({ title: 'Lekarz — wyniki badań', notes: 'tajne 😊', due: '2026-11-27' }, { now })),
      v2({ ...createReminder({ title: 'Ćwiczenia', due: '2026-11-23' }, { now }), status: 'done', doneAt: T }, series.id, 0),
      v2(createReminder({ title: 'Ćwiczenia', due: '2026-11-25' }, { now }), series.id, 1),
      v2({ ...createReminder({ title: 'Usunięte', categoryId: category.id }, { now }), deletedAt: T }),
    ],
    categories: [category],
    series: [series],
  };
}

async function encryptedText(d = data()) {
  const k = await key();
  return buildEncryptedBackup(d, { dek: k.dek, keyId: k.keyId, keyring: k.keyring, now });
}

/** Koperta po zmianie pliku: tekst → JSON → mutate → tekst. */
async function mutated(mutate) {
  const obj = JSON.parse(await encryptedText());
  mutate(obj);
  return JSON.stringify(obj);
}

async function openText(text, secret = { password: PW }) {
  const outer = parseBackup(text);
  if (!outer.encrypted) return outer;
  return openEncryptedBackup(outer.envelope, secret);
}

test('kopia zaszyfrowana: nazwa pliku z „-zaszyfrowana”, jawna bez zmian', () => {
  const d = new Date(2026, 10, 25, 12);
  assertEqual(backupFileName(d), 'teraz-backup-2026-11-25.json');
  assertEqual(backupFileName(d, { encrypted: true }), 'teraz-backup-2026-11-25-zaszyfrowana.json');
});

test('kopia zaszyfrowana: w pliku nie ma treści ani struktury (terminów, serii, liczby spraw)', async () => {
  const text = await encryptedText();
  // exportedAt i keyring.createdAt są jawne z założenia — pomijamy je, bo w dniu równym terminowi z danych testowych dawało fałszywy alarm.
  const parsed = JSON.parse(text);
  const scanned = JSON.stringify({ ...parsed, exportedAt: null, keyring: { ...parsed.keyring, createdAt: null } });
  for (const s of ['Lekarz', 'tajne', 'Ćwiczenia', 'Zdrowie', '2026-11-27', 'weekdays', 'fixed', 'reminders', 'seriesId', PW]) {
    assert(!scanned.includes(s), `plik zdradza: ${s}`);
  }
  const obj = JSON.parse(text);
  assertEqual(Object.keys(obj).sort(), ['exportedAt', 'format', 'formatVersion', 'keyId', 'keyring', 'note', 'payload']);
  assertEqual(obj.formatVersion, ENCRYPTED_FORMAT_VERSION);
  assertEqual(obj.note, ENCRYPTED_NOTE);
  assertEqual(obj.exportedAt, T);
  assert(text.endsWith('}\n'), 'zakończony nową linią');
});

test('kopia zaszyfrowana: parseBackup rozpoznaje kopertę i prosi o hasło, niczego nie odszyfrowując', async () => {
  const k = await key();
  const res = parseBackup(await encryptedText());
  assert(!res.ok && res.encrypted, 'koperta rozpoznana');
  assert(/zaszyfrowana.*hasło/.test(res.errors[0]), res.errors[0]);
  assertEqual(res.envelope.exportedAt, T);
  assertEqual(res.envelope.keyId, k.keyId);
  assert(!('reminders' in res.envelope), 'bez danych przed hasłem');
});

test('kopia zaszyfrowana: hasło z chwili eksportu otwiera pełne dane formatu 2', async () => {
  const d = data();
  const res = await openText(await encryptedText(d));
  assert(res.ok, res.errors?.join(' | '));
  const byId = (a, b) => (a.id < b.id ? -1 : 1);
  assertEqual(res.backup.reminders, [...d.reminders].sort(byId));
  assertEqual(res.backup.categories, d.categories);
  assertEqual(res.backup.series, d.series);
  assertEqual(res.backup.exportedAt, T);
  assertEqual(res.backup.summary, { total: 4, open: 2, done: 1, deleted: 1, categories: 1, series: 1 });
  assertEqual(res.backup.encrypted.keyId, (await key()).keyId);
});

test('kopia zaszyfrowana: kod odzyskiwania z chwili eksportu też otwiera (małe litery, O zamiast 0)', async () => {
  const k = await key();
  const typed = k.recoveryCode.toLowerCase().replace(/0/g, 'o');
  const res = await openText(await encryptedText(), { recoveryCode: typed });
  assert(res.ok, res.errors?.join(' | '));
  assertEqual(res.backup.summary.total, 4);
});

test('kopia zaszyfrowana: złe hasło, zły kod i brak sekretu → wrongSecret, bez danych', async () => {
  const text = await encryptedText();
  for (const secret of [{ password: 'inne hasło 1234' }, { password: '' }, { recoveryCode: 'ABCD-EFGH' },
    { recoveryCode: '0000-0000-0000-0000-0000-0000-0000-0000' }, {}, null]) {
    const res = await openText(text, secret);
    assert(!res.ok && res.wrongSecret, `sekret ${JSON.stringify(secret)}`);
    assert(!res.backup, 'bez danych');
    assert(/hasła z chwili/.test(res.errors[0]), res.errors[0]);
  }
});

test('kopia zaszyfrowana: po zmianie hasła stara kopia wymaga STAREGO hasła', async () => {
  const k = await key();
  const text = await encryptedText();
  const newRing = await changePassword(k.keyring, { password: PW }, 'nowe hasło 2026', FAST);
  const newer = await buildEncryptedBackup(data(), { dek: k.dek, keyId: k.keyId, keyring: newRing, now });
  assert((await openText(text, { password: PW })).ok, 'stara kopia: stare hasło');
  assert((await openText(text, { password: 'nowe hasło 2026' })).wrongSecret, 'stara kopia: nowe hasło nie działa');
  assert((await openText(newer, { password: 'nowe hasło 2026' })).ok, 'nowa kopia: nowe hasło');
});

test('kopia zaszyfrowana: podmiana nagłówka (data, klucz, wersja w AAD) psuje odszyfrowanie', async () => {
  const cases = {
    data: (o) => { o.exportedAt = '2026-11-24T10:00:00.000Z'; },
    klucz: (o) => { o.keyId = uuidv7(); },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const res = await openText(await mutated(mutate));
    assert(!res.ok && !res.wrongSecret, `${name}: odrzucone, ale nie jako złe hasło`);
    assert(/odszyfrować/.test(res.errors[0]), `${name}: ${res.errors[0]}`);
  }
  // Notka nie jest w AAD: nie ma znaczenia przy imporcie, zmiana jej nie psuje danych.
  assert((await openText(await mutated((o) => { o.note = 'cokolwiek'; }))).ok, 'zmieniona notka');
});

test('kopia zaszyfrowana: uszkodzony szyfrogram albo IV → czytelny błąd, nie „złe hasło”', async () => {
  const flip = (b64) => (b64[10] === 'A' ? `${b64.slice(0, 10)}B${b64.slice(11)}` : `${b64.slice(0, 10)}A${b64.slice(11)}`);
  for (const mutate of [
    (o) => { o.payload.ct = flip(o.payload.ct); },
    (o) => { o.payload.ct = o.payload.ct.slice(0, -8); },
    (o) => { o.payload.iv = flip(o.payload.iv); },
    (o) => { o.payload.iv = 'AAAA'; },
    (o) => { o.payload.ct = 'nie base64!'; },
  ]) {
    const res = await openText(await mutated(mutate));
    assert(!res.ok && !res.wrongSecret, 'odrzucone');
    assert(/uszkodzony|zmieniony|odszyfrować/.test(res.errors.join(' ')), res.errors.join(' '));
  }
});

test('kopia zaszyfrowana: koperta z brakującymi lub nieznanymi polami jest odrzucana przed hasłem', async () => {
  const bad = [
    (o) => { delete o.payload; },
    (o) => { delete o.keyring; },
    (o) => { delete o.keyId; },
    (o) => { o.reminders = []; },
    (o) => { o.keyId = 'nie-uuid'; },
    (o) => { o.exportedAt = '2026-13-45T10:00:00.000Z'; },
    (o) => { o.keyring.extra = 1; },
    (o) => { o.keyring.password.extra = 1; },
    (o) => { o.keyring.version = 2; },
    (o) => { o.keyring.password.iterations = 10; },
    (o) => { o.keyring.recovery.salt = 'AAAA'; },
    (o) => { o.payload.v = 2; },
    (o) => { o.payload.extra = 'x'; },
    (o) => { o.payload = 'tekst'; },
  ];
  for (const [i, mutate] of bad.entries()) {
    const res = parseBackup(await mutated(mutate));
    assert(!res.ok && !res.encrypted, `przypadek ${i}: powinien być odrzucony bez prośby o hasło`);
    assert(/Uszkodzona zaszyfrowana kopia/.test(res.errors[0]), `przypadek ${i}: ${res.errors[0]}`);
  }
});

test('kopia zaszyfrowana: dokument w środku przechodzi pełną walidację formatu 2', async () => {
  const k = await key();
  const pack = async (inner) => {
    const head = { format: 'teraz-backup', formatVersion: 3, exportedAt: T, keyId: k.keyId, keyring: k.keyring };
    const context = JSON.stringify([head.format, head.formatVersion, head.exportedAt, head.keyId]);
    return JSON.stringify({ ...head, payload: await encryptBlob(k.dek, context, inner) });
  };
  const good = { format: 'teraz-backup', formatVersion: 2, exportedAt: T, schemaVersion: 2,
    ...JSON.parse(JSON.stringify(data())) };
  assert((await openText(await pack(JSON.stringify(good)))).ok, 'poprawny dokument w środku');

  const cases = {
    'zły tytuł': () => { const g = structuredClone(good); g.reminders[0].title = ''; return JSON.stringify(g); },
    'nieznane pole': () => JSON.stringify({ ...good, extra: 1 }),
    'format 1 w środku': () => JSON.stringify({ ...good, formatVersion: 1 }),
    'koperta w kopercie': () => JSON.stringify({ ...good, formatVersion: 3 }),
    'inna data niż w nagłówku': () => JSON.stringify({ ...good, exportedAt: '2026-11-24T10:00:00.000Z' }),
    'nie JSON': () => 'to nie jest JSON',
    'wystąpienie nieistniejącej serii': () => {
      const g = structuredClone(good); g.reminders[1].seriesId = uuidv7(); return JSON.stringify(g);
    },
  };
  for (const [name, make] of Object.entries(cases)) {
    const res = await openText(await pack(make()));
    assert(!res.ok && !res.wrongSecret, `${name}: odrzucone`);
    assert(/Zawartość kopii|nagłówkiem/.test(res.errors[0]), `${name}: ${res.errors[0]}`);
  }
});

test('kopia zaszyfrowana: szyfrogram pola nie przejdzie jako blok kopii (osobne AAD)', async () => {
  const k = await key();
  const field = await encryptField(k.dek, 'title', 'x');
  let threw = false;
  try { await decryptBlob(k.dek, 'title', field); } catch (err) { threw = err instanceof DecryptError; }
  assert(threw, 'blok z pola odrzucony');
  const blob = await encryptBlob(k.dek, 'kontekst', 'tekst');
  assertEqual(await decryptBlob(k.dek, 'kontekst', blob), 'tekst');
  threw = false;
  try { await decryptBlob(k.dek, 'inny kontekst', blob); } catch (err) { threw = err instanceof DecryptError; }
  assert(threw, 'inny kontekst odrzucony');
});

test('kopia zaszyfrowana: każdy eksport ma nowy IV', async () => {
  const a = JSON.parse(await encryptedText());
  const b = JSON.parse(await encryptedText());
  assert(a.payload.iv !== b.payload.iv && a.payload.ct !== b.payload.ct, 'różne IV i szyfrogramy');
});

test('kopia zaszyfrowana: limity rozmiaru (koperta 14 MB, jawna nadal 10 MB)', async () => {
  const big = 'x'.repeat(LIMITS.maxEncryptedFileBytes + 1);
  assert(/za duży.*14 MB/.test(parseBackup(big).errors[0]), 'koperta ponad limit');
  // Jawny plik między 10 a 14 MB jest odrzucany limitem jawnym.
  const plain = JSON.stringify({ format: 'teraz-backup', formatVersion: 2, exportedAt: T, schemaVersion: 2,
    reminders: [], categories: [], series: [], note: 'y'.repeat(LIMITS.maxFileBytes) });
  assert(/za duży.*10 MB/.test(parseBackup(plain).errors[0]), parseBackup(plain).errors[0]);
  // Za duże dane nie dają pliku, którego nie dałoby się wczytać.
  const k = await key();
  const huge = data();
  huge.reminders[0].notes = 'z'.repeat(LIMITS.maxFileBytes);
  const res = await buildVerifiedEncryptedBackup(huge, { dek: k.dek, keyId: k.keyId, keyring: k.keyring, now });
  assert(!res.ok && /za duże/.test(res.error), res.error);
});

test('kopia zaszyfrowana: wersja sprawdzona przed pobraniem (bez hasła, kluczem z pamięci)', async () => {
  const k = await key();
  const d = data();
  const res = await buildVerifiedEncryptedBackup(d, { dek: k.dek, keyId: k.keyId, keyring: k.keyring, now });
  assert(res.ok, res.error);
  assertEqual(res.count, 4);
  assert((await openText(res.text)).ok, 'plik da się otworzyć hasłem');
  // Uwaga: sprawdzenie używa klucza z pamięci, więc nie dowodzi, że pęk w pliku opakowuje TEN klucz.
  // Tę zgodność zapewnia magazyn (krok 4b): klucz, keyId i pęk z tego samego wiersza szyfrowania.
});

test('kopia zaszyfrowana: bez zgody na kopertę (dokument w środku) format 3 to „nowsza wersja”', async () => {
  const res = parseBackup(await encryptedText(), { allowEncrypted: false });
  assert(!res.ok && !res.encrypted && /nowszej wersji/.test(res.errors[0]), res.errors[0]);
  assertEqual(MAX_FORMAT_VERSION, 3);
});

test('kopia zaszyfrowana: uszkodzony opakowany klucz w pęku — komunikat mówi, że plik mógł być uszkodzony (Codex, uwaga 7)', async () => {
  const flip = (b64) => (b64[10] === 'A' ? `${b64.slice(0, 10)}B${b64.slice(11)}` : `${b64.slice(0, 10)}A${b64.slice(11)}`);
  const k = await key();
  const pwBroken = await mutated((o) => { o.keyring.password.wrapped = flip(o.keyring.password.wrapped); });
  assert(parseBackup(pwBroken).encrypted, 'kształt koperty nadal poprawny');
  const res = await openText(pwBroken);
  assert(!res.ok && res.wrongSecret, 'nie do odróżnienia od złego hasła');
  assert(/mógł zostać uszkodzony/.test(res.errors[0]), res.errors[0]);
  assert((await openText(pwBroken, { recoveryCode: k.recoveryCode })).ok, 'kod odzyskiwania nadal otwiera');
  const codeBroken = await mutated((o) => { o.keyring.recovery.wrapped = flip(o.keyring.recovery.wrapped); });
  assert((await openText(codeBroken, { recoveryCode: k.recoveryCode })).wrongSecret, 'uszkodzony klucz kodu');
  assert((await openText(codeBroken)).ok, 'hasło nadal otwiera');
});
