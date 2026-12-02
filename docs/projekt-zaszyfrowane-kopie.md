# Projekt: zaszyfrowane kopie (format 3)

- Status: **przyjęty 25.11.2026** — użytkowniczka zaakceptowała wszystkie propozycje D1–D8, w tym krok 4e
  (wymiana klucza przy zmianie hasła). Przed wdrożeniem; bez przeglądu Codex.
- Dotyczy: [ADR 0004](adr/0004-bezpieczenstwo.md), sekcja „Kopie zapasowe” i krok 4; [format-kopii.md](format-kopii.md); [plan.md](plan.md), etap 5.
- Punkt wyjścia: przy włączonym szyfrowaniu eksport jest dziś zablokowany (`PlainExportBlockedError`), bo jawny plik
  byłby wyciekiem. Krok 4 przywraca kopię zapasową — zaszyfrowaną.

## Decyzje do podjęcia (skrót)

| # | Pytanie | Propozycja |
|---|---|---|
| D1 | Co szyfrujemy w pliku? | **Cały dokument** (treść i strukturę), nie tylko tytuły jak w bazie |
| D2 | Jaki klucz szyfruje plik? | Klucz danych (DEK) z pęku kluczy z chwili eksportu — jak zapisano w ADR |
| D3 | Zmiana hasła a klucz danych (**ważne, patrz niżej**) | Przed włączeniem na prawdziwych danych dodać **wymianę klucza przy zmianie hasła** (osobny krok 4e) |
| D4 | Co widać w pliku bez hasła? | Tylko: format, wersja, data eksportu, identyfikator klucza |
| D5 | Import kopii zaszyfrowanej do bazy bez szyfrowania | **Dozwolony**, z komunikatem i przyciskiem „Włącz szyfrowanie” |
| D6 | Jawny eksport przy włączonym szyfrowaniu | Możliwy, ale **wymaga hasła** i wyraźnego ostrzeżenia |
| D7 | Nazwa pliku | `teraz-backup-RRRR-MM-DD-zaszyfrowana.json` (jawna bez zmian) |
| D8 | Kompresja przed szyfrowaniem | **Nie** (prościej, mniej miejsc na błąd; rozmiar i tak mały) |

## D1. Cały dokument zamiast pojedynczych pól

W bazie struktura (terminy, stany, reguły powtarzania) zostaje jawna z powodu ograniczenia transakcji IndexedDB
(ADR 0004). Plik kopii tego ograniczenia nie ma: powstaje w pamięci w całości. A plik **wychodzi poza komputer**
(OneDrive, poczta, pendrive), więc jawna struktura zdradzałaby więcej osobom: ile jest spraw, kiedy są terminy,
co i jak często się powtarza.

Propozycja: zbudować zwykły dokument formatu 2 (to, co dziś daje eksport, po odszyfrowaniu treści), zserializować
go i zaszyfrować **jako jedną całość** (AES-GCM, nowy losowy `iv`).

Zalety:
- bez hasła z pliku nie da się wyczytać niczego poza rozmiarem i datą eksportu;
- import po odszyfrowaniu używa **istniejącej, przetestowanej walidacji** formatu 2 (`parseBackup`) — nowy kod
  dotyczy tylko „koperty”, nie rekordów;
- starsze formaty 1 i 2 importują się jak dotąd.

Alternatywa: rekordy jak w bazie (`enc` w każdym rekordzie, struktura jawna). Prostsze o jeden krok, ale zdradza
strukturę i wymaga drugiej ścieżki walidacji. Nie polecam.

## D2. Klucz pliku

Plik zawiera kopię **pęku kluczy** z bazy z chwili eksportu (DEK opakowany hasłem i kodem odzyskiwania) oraz dane
zaszyfrowane tym DEK. Eksport nie wymaga hasła: DEK jest w pamięci odblokowanej karty, a pęk kluczy jest już
opakowany. Kopię otwiera hasło **z chwili eksportu** albo kod odzyskiwania z tamtej chwili (zgodnie z ADR).

## D3. Ważne: zmiana hasła nie wymienia klucza danych

To rzecz, o którą nikt nie pytał, a którą trzeba wiedzieć przed decyzją.

Dziś zmiana hasła tylko **ponownie opakowuje** ten sam DEK (ADR: „bez przeszyfrowywania danych”). Dla samej bazy
na dysku to rozsądne. Z kopiami zaszyfrowanymi pojawia się jednak luka:

1. Stara kopia (np. leżąca w OneDrive) zawiera DEK opakowany **starym** hasłem.
2. Ktoś poznaje stare hasło — a to zwykle jest właśnie powód zmiany hasła.
3. Ze starej kopii i starego hasła odczytuje DEK.
4. Ten sam DEK otwiera **wszystkie nowsze kopie**, także zrobione po zmianie hasła, i treść w plikach bazy.

Zmiana hasła daje więc poczucie bezpieczeństwa, którego nie zapewnia. To samo dotyczy nowego kodu odzyskiwania:
stary kod plus dowolna stara kopia daje DEK.

Możliwe wyjścia:
- **(a) Wymiana klucza przy zmianie hasła** (propozycja): nowy DEK, cała treść w bazie szyfrowana na nowo —
  ta sama, już przetestowana maszyneria paczek co przy włączaniu i wyłączaniu (z paskiem postępu, odporna na
  przerwanie). Stare kopie nadal otwiera stare hasło, ale zawierają tylko **stare** dane; nic nowego nie wycieka.
  Opcjonalnie to samo przy nowym kodzie odzyskiwania.
- (b) Osobny klucz dla każdego pliku. Wymaga hasła przy każdym eksporcie, a kod odzyskiwania nie otwierałby
  wtedy kopii bez dodatkowej kryptografii (para kluczy publiczny/prywatny). Bardziej złożone.
- (c) Zostawić jak jest i powiedzieć to wprost na ekranie zmiany hasła. Najmniej pracy, ale luka zostaje.

Propozycja: format 3 zbudować na (a), czyli kroki 4a–4d jak niżej, a wymianę klucza dodać jako **krok 4e przed
włączeniem szyfrowania na prawdziwych danych** (ADR, krok 5). Format pliku od tego się nie zmienia, więc kolejność
jest bezpieczna.

## D4. Plik

```json
{
  "format": "teraz-backup",
  "formatVersion": 3,
  "note": "Zaszyfrowana kopia zapasowa Teraz. Otworzy ją hasło z chwili eksportu albo kod odzyskiwania z tamtej chwili.",
  "exportedAt": "2026-11-25T10:00:00.000Z",
  "keyId": "…",
  "keyring": { "…": "kopia pęku kluczy z bazy, bez zmian" },
  "payload": { "iv": "…", "ct": "…" }
}
```

- Jawne: `format`, `formatVersion`, `note`, `exportedAt`, `keyId`, `keyring`. Data eksportu jest potrzebna, żeby
  przed podaniem hasła pokazać „kopia z 25.11.2026”. `keyId` pozwala podpowiedzieć „to kopia sprzed zmiany hasła —
  podaj hasło z tamtej chwili” (gdy różni się od klucza w bazie; po kroku 4e będzie się różnić).
- **AAD** (dane dodatkowe) = `format`, `formatVersion`, `exportedAt` i `keyId` razem. Podmiana daty czy klucza
  w nagłówku psuje odszyfrowanie (zgodnie z zasadą „tylko udokumentowane pola, reszta odrzucona”).
- `payload` po odszyfrowaniu = **pełny dokument formatu 2**, sprawdzany istniejącym `parseBackup`.
- Walidacja koperty: dokładnie te pola, nic więcej; `validateKeyring` z `crypto.js`; rozmiar sprawdzany przed
  wczytaniem. Limit pliku: 14 MB (10 MB danych + narzut base64), limity rekordów bez zmian.
- Po zbudowaniu plik jest **odszyfrowany i sprawdzony w pamięci** przed pobraniem (jak `buildVerifiedBackup` dziś).

## D5. Import

1. Wybór pliku, sprawdzenie koperty. Nic nie jest jeszcze zapisywane.
2. Ekran: „Kopia zaszyfrowana z 25.11.2026. Podaj hasło z chwili eksportu.” Do wyboru: hasło albo kod
   odzyskiwania z tamtej chwili. Złe hasło — komunikat przy polu.
3. Odszyfrowanie (poza transakcją), walidacja formatu 2, **podgląd jak dziś** (liczby spraw, ostrzeżenie
   o zastąpieniu danych).
4. Zapis:
   - **baza zaszyfrowana:** treść szyfrowana **obecnym** DEK przed transakcją, potem `replaceAll` w jednej
     transakcji z kontrolą wiersza szyfrowania (`keyId`, `token`, `state`) — tak jak każdy zapis;
   - **baza bez szyfrowania** (np. nowy komputer): dane zapisane jawnie, po imporcie komunikat
     „Kopia była zaszyfrowana, dane w tej przeglądarce nie są. Włącz szyfrowanie” z przyciskiem.
5. Hasło z pliku nie zmienia hasła w bazie.

Rozważone i odrzucone na teraz: przejęcie pęku kluczy z pliku (baza od razu zaszyfrowana tym samym hasłem).
Wygodne, ale wymaga też PIN-u i nowej ścieżki włączania. Można wrócić przy synchronizacji.

## D6. Jawny eksport przy włączonym szyfrowaniu

Potrzebny np. przy przejściu do innej aplikacji. Propozycja: osobny przycisk „Eksportuj bez szyfrowania…”,
ostrzeżenie (tekst jak dzisiejsza notka formatu 2) i **podanie hasła**. Powód: przy chwilowo odblokowanej
aplikacji ktoś mógłby w dwie sekundy wynieść wszystkie dane jednym plikiem; samo patrzenie na ekran tego nie daje.

## Kroki (każdy z testami, odbiorem i osobnym zapisem)

- **4a.** ✅ (25.11.2026, `tests/backup-v3.test.js`, 16 testów, razem 300/300; w `crypto.js` doszły `encryptBlob`/`decryptBlob` z osobnym AAD) `backup.js`: budowanie i walidacja koperty formatu 3 (czyste funkcje z kryptografią z `crypto.js`),
  testy: złe hasło, kod odzyskiwania, podmiana nagłówka (AAD), uszkodzony `ct`, nieznane pola, za duży plik,
  dokument w środku z błędem formatu 2, kopia ze starym `keyId`.
- **4b.** ✅ (25.11.2026, `tests/encrypted-backup-store.test.js`, 8 testów, razem 308/308; `exportEncryptedBackup`, `exportAll({password})`; import bez zmian w magazynie — `replaceAll` już szyfrował kluczem bazy) `store.js`: eksport zaszyfrowany (odczyt i sprawdzenie wiersza szyfrowania w tej samej transakcji, jak
  dziś), import formatu 3 do bazy zaszyfrowanej i jawnej, jawny eksport z hasłem zamiast `PlainExportBlockedError`.
- **4c.** ✅ (25.11.2026, sprawdzone w przeglądarce wbudowanej na bazie testowej: eksport zaszyfrowany, import złym hasłem, kodem odzyskiwania i do bazy jawnej z propozycją włączenia, jawny eksport z hasłem, blokada zamyka panel z hasłem, wąski ekran; 308/308) Interfejs: przycisk eksportu znów aktywny, ekran hasła przy imporcie, „Eksportuj bez szyfrowania…”.
- **4d.** ✅ (25.11.2026: sekcja „Format 3” w `format-kopii.md`, część trzecia instrukcji odbioru — części 12–17 w `test-reczny-szyfrowanie.md`) `format-kopii.md` (sekcja „Format 3”), ADR 0004, instrukcja odbioru ręcznego (osobny port = baza testowa).
- **4e.** ✅ (25.11.2026; decyzja użytkowniczki: nowe hasło = nowy kod odzyskiwania) Wymiana klucza danych przy zmianie hasła i przy nowym kodzie: `rotateKeyring`/`unlockRotating` w `crypto.js`, stan `rekeying` ze starym kluczem w `previous` (opakowanym nowym hasłem i nowym kodem), PIN i ustawienia blokady przeniesione na nowy klucz w tej samej transakcji, dokończenie po odblokowaniu nowym hasłem albo kodem; „Nie pamiętam hasła” bez wymiany. `tests/rekey.test.js` (9 testów, razem 317/317; test mutacyjny: bez odczytu starym kluczem 6 testów czerwonych).

Potem: przegląd Codex (zgodnie z README „Jak powstaje”), odbiór ręczny na danych testowych, dopiero wtedy
szyfrowanie na prawdziwych danych.

## Przegląd Codex 3a–4e (25.11.2026)

Zakres `5762631..82b3cdc`. 7 uwag, wszystkie przyjęte przez użytkowniczkę i poprawione; werdykt Codex: 4e nie
nadawało się jeszcze do prawdziwych danych.

1. **Krytyczna — klucz i znacznik rozjechane przy zapisie.** Zapis szyfrował bieżącym `dek`, a transakcja brała
   znacznik z bieżącego `encRow` w chwili zapisu; wymiana klucza w tej samej karcie pomiędzy dawała rekord starym
   albo mieszanym kluczem. Poprawka: `writeContext()` — klucz i znacznik zapamiętane razem na początku operacji
   (`addReminder`, `putReminder`, `editReminder`, `replaceAll`), wszystkie pola jednym kluczem, transakcja z tym
   znacznikiem; zmiana w międzyczasie = `EncryptionChangedError`.
2. **Eksport: klucz i pęk z różnych chwil.** `readAllChecked(expectedStamp)`, odszyfrowanie i koperta dokładnie
   zapamiętanym kluczem (`openAllWith`); jawny eksport sprawdza hasło dla tego samego wiersza co odczyt.
3. **Hasła i kod w DOM po blokadzie.** `clearSensitive()` w panelu bezpieczeństwa (wywoływane z `lockApp`): pola,
   kod na ekranie i do druku znikają; przygotowana wymiana anulowana.
4. **PIN/ustawienia blokady nadpisane przez wymianę.** Przeniesienie `meta.lock` liczone z wiersza odczytanego
   w tej samej transakcji co zapis nowego pęku.
5. **Komunikat „nic się nie zmieniło” po zapisie nowego pęku.** `confirmRekey({onCommitted})` zaraz po zapisie
   i `err.committed` w błędach po nim; interfejs nie zgaduje z paska postępu.
6. **Obejście wymiany klucza w API.** Usunięte `changePassword`, `prepareRecoveryCode`, `confirmRecoveryCode`,
   `renewRecoveryCode`; zostaje `recoverWithCode`. `prepareRekey(hasło)` bez nowego hasła = sam nowy kod;
   to samo hasło jako „nowe” jest odrzucane.
7. **Uszkodzony klucz w pliku wygląda jak złe hasło.** Nie do odróżnienia kryptograficznie — komunikat mówi to
   wprost („…plik mógł zostać uszkodzony”).

Testy: przeploty w jednej karcie przez punkty zatrzymania `testHooks.pause` (zapis/eksport/jawny eksport z wymianą
w środku, błąd przed i po zapisie pęku, zmiana rekordu przed końcem wymiany, PIN z innej karty), uszkodzony
opakowany klucz; testy starych funkcji przepisane na wymianę klucza. Razem 325/325; testy mutacyjne: cofnięcie
poprawek 1 i 2 daje czerwone testy. Blokada przy formularzu hasła i przy pokazanym kodzie sprawdzona
w przeglądarce wbudowanej (brak wartości i kodu w DOM).

**Potwierdzenie Codex (25.11.2026, `82b3cdc..6c0f406`):** uwagi 1, 2, 4, 5, 6 i 7 zamknięte; 3 — częściowo: blokada
w trakcie trwającego `prepareRekey` (PBKDF2) mogła po jego powrocie wpuścić kod odzyskiwania do DOM. Poprawka:
pokolenie panelu (`generation`, podbijane w `clearSensitive`); `prepareRekeyGuarded` po powrocie sprawdza pokolenie
i przy blokadzie anuluje wymianę bez pokazania kodu. Test z prawdziwym DOM i udawanym magazynem
(`tests/security-ui.test.js`: zmiana hasła i nowy kod, z kontrolą „bez blokady kod się pokazuje”); test mutacyjny
bez strażnika — 2 testy czerwone. Razem 329/329.

## Sprawy na później (nie w tym kroku)

- „Kopia przed migracją” (`readCurrentData`) odmawia pracy na zaszyfrowanej bazie. Przy następnej migracji bazy
  trzeba ją przerobić na format 3.
- Kopia zaszyfrowana a synchronizacja i Android (ADR 0001, 0003): inny KDF (Argon2id) zmieni pęk kluczy; format 3
  ma wersję pęku (`KEYRING_VERSION`), więc da się to rozróżnić.
