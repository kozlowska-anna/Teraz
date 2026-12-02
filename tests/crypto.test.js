// ADR 0004, krok 1: moduł szyfrowania. Testy używają mniejszej liczby iteracji, żeby trwały krótko.
import { test, assert, assertEqual, assertRejects } from './harness.js';
import {
  createKeyring, unlockWithPassword, unlockWithRecoveryCode, changePassword, renewRecoveryCode, validateKeyring,
  encryptField, decryptField, hashPin, verifyPin, checkPassword, checkPin, parseRecoveryCode, formatRecoveryCode,
  WrongSecretError, DecryptError, PASSWORD_ITERATIONS,
} from '../app/src/crypto.js';

const FAST = { iterations: 100000 };
const PW = 'zielony kubek 42';

async function rejectsWith(fn, Cls, msg) {
  try { await fn(); } catch (err) {
    assert(err instanceof Cls, `${msg}: oczekiwano ${Cls.name}, otrzymano ${err?.name}: ${err?.message}`);
    return;
  }
  throw new Error(`${msg}: oczekiwano błędu`);
}

let shared;
async function keyring() {
  if (!shared) shared = await createKeyring(PW, FAST);
  return shared;
}

test('szyfrowanie: domyślnie 600 000 iteracji (próba w Firefoksie)', () => {
  assertEqual(PASSWORD_ITERATIONS, 600000);
});

test('szyfrowanie: nowy pęk kluczy jest poprawny, klucz w pamięci nie do wyciągnięcia', async () => {
  const { keyring: k, dek, recoveryCode } = await keyring();
  assertEqual(validateKeyring(k), []);
  assertEqual(dek.extractable, false);
  await assertRejects(() => crypto.subtle.exportKey('raw', dek));
  assert(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/.test(recoveryCode), `kod: ${recoveryCode}`);
});

test('szyfrowanie: na dysku nie ma hasła ani kodu odzyskiwania', async () => {
  const { keyring: k, recoveryCode } = await keyring();
  const json = JSON.stringify(k);
  assert(!json.includes(PW), 'hasło w pęku');
  assert(!json.includes(recoveryCode) && !json.includes(recoveryCode.replace(/-/g, '')), 'kod w pęku');
});

test('szyfrowanie: tekst z polskimi znakami, emoji i null wracają bez zmian', async () => {
  const { dek } = await keyring();
  for (const text of ['Zażółć gęślą jaźń 🔁', '', 'a\nb\n\nc', null]) {
    assertEqual(await decryptField(dek, 'title', await encryptField(dek, 'title', text)), text);
  }
});

test('szyfrowanie: każde zaszyfrowanie ma nowy IV i inny szyfrogram', async () => {
  const { dek } = await keyring();
  const a = await encryptField(dek, 'title', 'to samo');
  const b = await encryptField(dek, 'title', 'to samo');
  assert(a.iv !== b.iv && a.ct !== b.ct);
});

test('szyfrowanie: skopiowane pole (kolejne wystąpienie serii) odczytuje się bez zmian', async () => {
  const { dek } = await keyring();
  const box = await encryptField(dek, 'title', 'Rachunek za prąd');
  const copy = JSON.parse(JSON.stringify(box));
  assertEqual(await decryptField(dek, 'title', copy), 'Rachunek za prąd');
});

test('szyfrowanie: podmiana pola, uszkodzenie i zły kształt są odrzucane', async () => {
  const { dek } = await keyring();
  const box = await encryptField(dek, 'title', 'tajne');
  await rejectsWith(() => decryptField(dek, 'notes', box), DecryptError, 'tytuł jako opis');
  const bytes = atob(box.ct);
  const flipped = btoa(String.fromCharCode(bytes.charCodeAt(0) ^ 1) + bytes.slice(1));
  await rejectsWith(() => decryptField(dek, 'title', { ...box, ct: flipped }), DecryptError, 'uszkodzony szyfrogram');
  await rejectsWith(() => decryptField(dek, 'title', { ...box, iv: btoa('krótki') }), DecryptError, 'zły IV');
  await rejectsWith(() => decryptField(dek, 'title', { ...box, ct: '%%%' }), DecryptError, 'zły base64');
  await rejectsWith(() => decryptField(dek, 'title', { ...box, v: 2 }), DecryptError, 'nieznana wersja');
  await rejectsWith(() => decryptField(dek, 'title', null), DecryptError, 'brak pola');
});

test('szyfrowanie: inny klucz nie odczyta treści', async () => {
  const { dek } = await keyring();
  const other = await createKeyring('zupełnie inne hasło', FAST);
  const box = await encryptField(dek, 'title', 'tajne');
  await rejectsWith(() => decryptField(other.dek, 'title', box), DecryptError, 'obcy klucz');
});

test('szyfrowanie: hasło otwiera dane, złe hasło nie', async () => {
  const { keyring: k, dek } = await keyring();
  const box = await encryptField(dek, 'notes', 'opis');
  const again = await unlockWithPassword(JSON.parse(JSON.stringify(k)), PW);
  assertEqual(again.extractable, false);
  assertEqual(await decryptField(again, 'notes', box), 'opis');
  await rejectsWith(() => unlockWithPassword(k, 'zielony kubek 43'), WrongSecretError, 'złe hasło');
  await rejectsWith(() => unlockWithPassword(k, PW.normalize('NFD') + ' '), WrongSecretError, 'spacja na końcu się liczy');
});

test('szyfrowanie: hasło porównywane po normalizacji Unicode (NFC i NFD to to samo)', async () => {
  const pw = 'źdźbło żółte ąę';
  const { keyring: k } = await createKeyring(pw.normalize('NFD'), FAST);
  await unlockWithPassword(k, pw.normalize('NFC'));
});

test('szyfrowanie: kod odzyskiwania działa także małymi literami, ze spacjami i O zamiast 0', async () => {
  const { keyring: k, dek, recoveryCode } = await keyring();
  const box = await encryptField(dek, 'title', 'x');
  const messy = recoveryCode.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
  assertEqual(await decryptField(await unlockWithRecoveryCode(k, messy), 'title', box), 'x');
});

test('szyfrowanie: zły albo źle zapisany kod odzyskiwania jest odrzucany', async () => {
  const { keyring: k, recoveryCode } = await keyring();
  const last = recoveryCode.at(-1) === '0' ? '1' : '0';
  await rejectsWith(() => unlockWithRecoveryCode(k, recoveryCode.slice(0, -1) + last), WrongSecretError, 'zły znak');
  await rejectsWith(() => unlockWithRecoveryCode(k, recoveryCode.slice(0, -1)), WrongSecretError, 'za krótki');
  await rejectsWith(() => unlockWithRecoveryCode(k, 'UUUU-UUUU'), WrongSecretError, 'obce znaki');
  assertEqual(parseRecoveryCode(42), null);
});

test('szyfrowanie: zapis i odczyt kodu odzyskiwania są zgodne', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  assertEqual([...parseRecoveryCode(formatRecoveryCode(bytes))], [...bytes]);
});

test('szyfrowanie: zmiana hasła starym hasłem — stare dane czytelne, stare hasło już nie działa', async () => {
  const { keyring: k, dek } = await createKeyring(PW, FAST);
  const box = await encryptField(dek, 'title', 'zostaje');
  const k2 = await changePassword(k, { password: PW }, 'nowe dłuższe hasło', FAST);
  assertEqual(validateKeyring(k2), []);
  assertEqual(k2.recovery, k.recovery);
  assertEqual(await decryptField(await unlockWithPassword(k2, 'nowe dłuższe hasło'), 'title', box), 'zostaje');
  await rejectsWith(() => unlockWithPassword(k2, PW), WrongSecretError, 'stare hasło');
  await rejectsWith(() => changePassword(k2, { password: PW }, 'jeszcze inne hasło', FAST), WrongSecretError, 'zły dowód');
});

test('szyfrowanie: nowe hasło po kodzie odzyskiwania (zapomniane hasło)', async () => {
  const { keyring: k, dek, recoveryCode } = await createKeyring(PW, FAST);
  const box = await encryptField(dek, 'title', 'odzyskane');
  const k2 = await changePassword(k, { recoveryCode }, 'hasło po odzyskaniu', FAST);
  assertEqual(await decryptField(await unlockWithPassword(k2, 'hasło po odzyskaniu'), 'title', box), 'odzyskane');
  await rejectsWith(() => changePassword(k, {}, 'hasło bez dowodu', FAST), WrongSecretError, 'bez dowodu');
});

test('szyfrowanie: nowy kod odzyskiwania unieważnia stary', async () => {
  const { keyring: k, recoveryCode } = await createKeyring(PW, FAST);
  const { keyring: k2, recoveryCode: code2 } = await renewRecoveryCode(k, { password: PW });
  assert(code2 !== recoveryCode);
  assertEqual(k2.password, k.password);
  await unlockWithRecoveryCode(k2, code2);
  await rejectsWith(() => unlockWithRecoveryCode(k2, recoveryCode), WrongSecretError, 'stary kod');
});

test('szyfrowanie: za krótkie hasło jest odrzucane', async () => {
  assert(checkPassword('krótkie') !== null);
  assertEqual(checkPassword('dziesięć!!'), null);
  await assertRejects(() => createKeyring('krótkie', FAST), /co najmniej/);
});

test('szyfrowanie: uszkodzony pęk kluczy jest rozpoznawany i nie udaje złego hasła', async () => {
  const { keyring: k } = await keyring();
  assert(validateKeyring(null).length > 0);
  assert(validateKeyring({ ...k, version: 2 }).length > 0);
  assert(validateKeyring({ ...k, password: { ...k.password, iterations: 10 } }).length > 0);
  assert(validateKeyring({ ...k, recovery: { ...k.recovery, wrapped: 'AAAA' } }).length > 0);
  await rejectsWith(() => unlockWithPassword({ ...k, password: { ...k.password, salt: '!' } }, PW), DecryptError, 'zła sól');
});

test('PIN: tylko skrót, właściwy PIN pasuje, inny nie', async () => {
  const rec = await hashPin('2580', { iterations: 1000 });
  assert(!JSON.stringify(rec).includes('2580'));
  assertEqual(await verifyPin(rec, '2580'), true);
  assertEqual(await verifyPin(rec, '2581'), false);
  assertEqual(await verifyPin(rec, '258'), false);
  assertEqual(await verifyPin(null, '2580'), false);
});

test('PIN: od 4 do 8 cyfr', async () => {
  assertEqual(checkPin('1234'), null);
  assertEqual(checkPin('12345678'), null);
  assert(checkPin('123') && checkPin('123456789') && checkPin('12a4') && checkPin(1234));
  await assertRejects(() => hashPin('12'), /cyfr/);
});
