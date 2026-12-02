# Format kopii zapasowej Teraz

- Format: `teraz-backup`, **wersja 2** od 22.11.2026 (zadania cykliczne, zob. „Format 2”) dla kopii jawnych,
  **wersja 3** od 25.11.2026 dla kopii zaszyfrowanych (zob. „Format 3” na końcu). Import przyjmuje wersje 1–3.
- Przykład i opis pól poniżej dotyczą wersji 1; wersja 2 dodaje do nich pola opisane w sekcji „Format 2”;
  wersja 3 to koperta z dokumentem wersji 2 w środku.
- Kod: `app/src/backup.js` (budowanie i walidacja), `app/src/store.js` (`exportAll`, `exportEncryptedBackup`,
  `replaceAll`), `app/src/backup-ui.js` (panel „Kopia zapasowa”)
- Testy: `tests/backup.test.js`, `tests/backup-v2.test.js`, `tests/backup-v3.test.js`, `tests/encrypted-backup-store.test.js`

> **Kopia jawna (formaty 1 i 2) nie jest szyfrowana.** Plik to zwykły tekst JSON. Przeczyta go każdy, kto ma do niego
> dostęp, także usługi synchronizacji plików (np. OneDrive) i programy z dostępem do folderu Pobrane.
> **Nie jest bezpiecznym miejscem na informacje poufne.** Przy włączonym szyfrowaniu Teraz zapisuje kopię
> zaszyfrowaną (format 3); jawną tylko po podaniu hasła.

## Plik

- Nazwa: `teraz-backup-RRRR-MM-DD.json`, z lokalną datą eksportu.
- Kodowanie: UTF-8, JSON z wcięciem 2 spacji, zakończony znakiem nowej linii.
- Powstaje lokalnie w przeglądarce (Blob) i jest zapisywany **standardowym mechanizmem pobierania**.
  Miejsce zapisu ustala przeglądarka lub użytkowniczka. Teraz niczego nie wysyła do sieci.

```json
{
  "format": "teraz-backup",
  "formatVersion": 1,
  "note": "Nieszyfrowana kopia zapasowa Teraz. …",
  "exportedAt": "2026-11-17T14:51:03.512Z",
  "schemaVersion": 1,
  "reminders": [
    {
      "id": "01a1e9fc-3862-783e-88b8-3bcc12294b06",
      "schemaVersion": 1,
      "title": "Odebrać paczkę",
      "notes": null,
      "due": { "date": "2026-11-20", "time": null },
      "categoryId": null,
      "status": "open",
      "doneAt": null,
      "focusRank": null,
      "createdAt": "2026-11-17T14:40:00.000Z",
      "updatedAt": "2026-11-17T14:45:00.000Z",
      "deletedAt": null
    }
  ],
  "categories": []
}
```

### Pola główne

| Pole | Wymagane | Znaczenie |
|---|---|---|
| `format` | tak | zawsze `"teraz-backup"` |
| `formatVersion` | tak | wersja **formatu pliku** (liczba całkowita, teraz `1`) |
| `note` | nie | ostrzeżenie dla osoby otwierającej plik; przy imporcie ignorowane |
| `exportedAt` | tak | chwila eksportu, ISO-8601 UTC z milisekundami |
| `schemaVersion` | tak | wersja **modelu danych** (teraz `1`, zob. ADR 0002) |
| `reminders` | tak | lista przypomnień: aktywne, wykonane **i usunięte** (`deletedAt`), czyli pełny stan |
| `categories` | tak | lista kategorii (na razie zwykle pusta) |

`formatVersion` i `schemaVersion` to dwie różne rzeczy. Pierwsza opisuje kształt pliku, druga kształt rekordów.
Rekordy są zapisane **dokładnie** jak w bazie. Znaczenie pól opisuje [ADR 0002](adr/0002-model-danych.md).
Listy są posortowane według `id`.

Magazyn `meta` w bazie jest obecnie pusty i nie trafia do kopii.

## Import (wersja 1: zastępujący)

1. Użytkowniczka wskazuje plik w systemowym oknie wyboru. Aplikacja czyta **tylko** ten plik.
2. **Walidacja** (patrz niżej). Nic nie jest jeszcze zapisywane ani usuwane.
3. **Podgląd:** data kopii, liczba przypomnień w pliku (aktywne, wykonane, usunięte), liczba obecnych przypomnień
   i ostrzeżenie, że import zastąpi wszystkie dane. Do wyboru: „Najpierw eksportuj obecne dane”, „Zastąp obecne dane…”, „Anuluj”.
4. Dopiero po kliknięciu **„Zastąp obecne dane danymi z pliku”** następuje zapis.
5. Zapis jest **atomowy**: wyczyszczenie i wstawienie wszystkich rekordów odbywa się w **jednej transakcji IndexedDB**.
   Dowolny błąd (walidacja, powtórzony klucz, błąd zapisu) przerywa transakcję i baza zostaje taka jak przed importem.
6. Komunikat o powodzeniu albo błędzie.

Import łączący (scalanie z obecnymi danymi) świadomie odłożono. Zaprojektujemy go razem z synchronizacją ([plan.md](plan.md)).

### Walidacja

Plik jest wyłącznie **parsowany** (`JSON.parse`). Nic z niego nie jest wykonywane. Kolejne kroki:

1. Rozmiar pliku sprawdzany **przed** wczytaniem.
2. Poprawny JSON, obiekt z `format = "teraz-backup"`.
3. `formatVersion` jest liczbą całkowitą ≥ 1. Wersja nowsza niż obsługiwana daje komunikat „Plik pochodzi z nowszej wersji Teraz”.
4. Pola główne: wymagane są obecne, **nieznane pola są odrzucane** (np. z nowszej wersji, której nie rozumiemy,
   albo wstawione ręcznie). Dzięki temu import nigdy po cichu nie gubi danych.
5. `schemaVersion = 1`, a `exportedAt` jest poprawną chwilą.
6. Każde przypomnienie:
   - dokładnie 12 udokumentowanych pól, bez braków i bez nadmiarowych,
   - termin `due` to `null` albo `{date, time}`,
   - `validateReminder` sprawdza identyfikator UUID, tytuł (1–500 znaków), opis (najwyżej 20 000 znaków, od 1B.2),
     datę terminu z lat 2000–2100,
     godzinę `GG:MM`, status `open` lub `done`, `focusRank`,
   - daty `createdAt`, `updatedAt`, `doneAt`, `deletedAt` to poprawne chwile ISO-8601 UTC albo `null` tam, gdzie wolno.
7. Każda kategoria: 6 pól, UUID, nazwa 1–100 znaków, kolor z palety, poprawne daty.
8. **Identyfikatory unikalne** w obrębie przypomnień i w obrębie kategorii.
9. Rekordy są budowane **od nowa** tylko z udokumentowanych pól, więc do bazy nie trafia nic spoza modelu.

Komunikat błędu wskazuje miejsce, np. „Przypomnienie nr 3 (01a1…): Niepoprawna data terminu.”.
Pokazujemy najwyżej 20 błędów i liczbę pozostałych.

## Limity

| Limit | Wartość | Uzasadnienie |
|---|---|---|
| Rozmiar pliku | 10 MB | Z dużym zapasem mieści ok. 20 tys. przypomnień z długimi opisami (typowy rekord to ok. 0,5 KB). Parsowanie trwa ułamek sekundy, więc strona się nie zawiesi, a ogromny lub przypadkowo wybrany plik (np. film) zostaje odrzucony przed wczytaniem. |
| Przypomnienia | 50 000 | Daleko ponad osobiste potrzeby. Chroni przed plikiem, który mógłby zablokować interfejs przy renderowaniu listy. |
| Kategorie | 1 000 | j.w. |
| Nazwa kategorii | 100 znaków | Rozsądna etykieta. |

Limity można podnieść w przyszłości bez zmiany formatu.

## Zmiany formatu w przyszłości

- Nowe **opcjonalne** pole główne albo nowe pole rekordu oznacza nowy `formatVersion` (lub `schemaVersion`), a importer przekształca starsze wersje.
- Starsza aplikacja odmawia importu nowszego pliku zamiast gubić nieznane dane.
- Szyfrowana kopia ma osobny format z własną wersją (format 3, niżej). Plik jawny pozostaje możliwy do odczytu.

## Format 2: zadania cykliczne (obowiązuje od 22.11.2026)

> Od migracji bazy v1 → v2 aplikacja **zapisuje format 2** i przyjmuje formaty 1 i 2. Import zastępuje przypomnienia,
> kategorie i serie w **jednej** transakcji. Kopia zrobiona na ekranie „Aktualizacja danych” ma format 1
> (stan sprzed migracji) i wczytuje się także po migracji ([projekt-zadania-cykliczne.md](projekt-zadania-cykliczne.md)).

Różnice względem formatu 1:

| Miejsce | Zmiana |
|---|---|
| plik | `formatVersion: 2`, `schemaVersion: 2`, nowe wymagane pole główne `series` (lista serii) |
| przypomnienie | `schemaVersion: 2` i dwa nowe pola: `seriesId` (UUID albo `null`), `occurrence` (liczba całkowita ≥ 0 albo `null`) |
| seria | nowy rekord: `id`, `schemaVersion: 1`, `rule`, `time`, `status`, `createdAt`, `updatedAt`, `deletedAt` |
| reguła serii | **wszystkie pola wymagane**: `mode` (`fixed` / `afterDone`), `unit` (`day` / `week` / `month`), `interval`, `anchorDate`, `weekdays` (lista dni ISO albo `null`) |

```json
{
  "id": "…",
  "schemaVersion": 1,
  "rule": { "mode": "fixed", "unit": "week", "interval": 1, "anchorDate": "2026-11-23", "weekdays": [1, 3, 5] },
  "time": null,
  "status": "active",
  "createdAt": "2026-11-22T10:00:00.000Z",
  "updatedAt": "2026-11-22T10:00:00.000Z",
  "deletedAt": null
}
```

Walidacja formatu 2 (oprócz zasad formatu 1):
- reguła jak w `recurrence.js` (`validateRule`), z obowiązkowym trybem i bez wartości domyślnych;
- `time` to `GG:MM` albo `null`, `status` to `active` albo `ended`;
- `seriesId` i `occurrence` występują razem: oba `null` (zwykłe przypomnienie) albo oba ustawione;
- każde wystąpienie wskazuje **istniejącą** serię, a para `[seriesId, occurrence]` jest unikalna;
- seria ma **najwyżej jedno otwarte** (nieusunięte) wystąpienie;
- limit: 10 000 serii, numer wystąpienia do 1 000 000.

Do zrobienia przy migracji: sprawdzenie identyfikatorów następców wyprowadzonych z poprzednika (SHA-256 jest asynchroniczne,
więc to sprawdzenie trafi do importu w `store.js`, nie do czystej walidacji pliku).

### Starsze kopie po migracji

Plik jest sprawdzany według **swojej** wersji formatu, a potem podnoszony krok po kroku do bieżącego modelu danych
(`upgradeDocument`). Kopia w formacie 1 po migracji: przypomnienia dostają `seriesId: null` i `occurrence: null`,
lista serii jest pusta (`upgradeV1ToV2`, tej samej zamiany użyje migracja bazy). Dane nowsze niż model aplikacji
są odrzucane, nigdy „obcinane”.

## Format 3: kopia zaszyfrowana (obowiązuje od 25.11.2026)

> Projekt i uzasadnienie decyzji: [projekt-zaszyfrowane-kopie.md](projekt-zaszyfrowane-kopie.md);
> klucze i zagrożenia: [ADR 0004](adr/0004-bezpieczenstwo.md).

Przy włączonym szyfrowaniu przycisk eksportu zapisuje **kopię zaszyfrowaną**. To koperta z jawnym nagłówkiem
i **całym dokumentem formatu 2** zaszyfrowanym jako jedna całość. Bez hasła z pliku nie da się wyczytać treści
ani struktury (terminów, serii, liczby spraw) — tylko datę eksportu i rozmiar.

- Nazwa: `teraz-backup-RRRR-MM-DD-zaszyfrowana.json`.
- Otwiera ją **hasło z chwili eksportu** albo **kod odzyskiwania z tamtej chwili**. Po zmianie hasła starsze kopie
  nadal wymagają dawnego hasła.

```json
{
  "format": "teraz-backup",
  "formatVersion": 3,
  "note": "Zaszyfrowana kopia zapasowa Teraz. Otworzy ją hasło z chwili eksportu albo kod odzyskiwania z tamtej chwili.",
  "exportedAt": "2026-11-25T10:00:00.000Z",
  "keyId": "019ab…",
  "keyring": {
    "version": 1,
    "createdAt": "2026-11-23T09:00:00.000Z",
    "password": { "kdf": "PBKDF2-SHA-256", "salt": "…", "iterations": 600000, "wrapped": "…" },
    "recovery": { "kdf": "HKDF-SHA-256", "salt": "…", "wrapped": "…" }
  },
  "payload": { "v": 1, "iv": "…", "ct": "…" }
}
```

| Pole | Znaczenie |
|---|---|
| `formatVersion` | zawsze `3` |
| `note` | opcjonalne; przy imporcie ignorowane |
| `exportedAt` | chwila eksportu (pokazywana przed podaniem hasła) |
| `keyId` | identyfikator klucza danych z chwili eksportu (UUID) |
| `keyring` | kopia pęku kluczy z bazy z chwili eksportu: klucz danych opakowany hasłem i kodem odzyskiwania (ADR 0004, „Klucze”); nie zawiera hasła ani kodu |
| `payload` | `iv` (12 B) i `ct` w base64: AES-GCM-256 z kluczem danych; po odszyfrowaniu — tekst JSON dokumentu formatu 2 (bez `note`) |

Dane dodatkowe (AAD) szyfrogramu: `teraz:blob:v1:` + JSON `[format, formatVersion, exportedAt, keyId]`. Zmiana daty
albo `keyId` w nagłówku psuje odszyfrowanie. Przestrzeń AAD jest inna niż dla pól w bazie, więc szyfrogram pola nie
przejdzie jako kopia.

### Import formatu 3

1. Sprawdzenie koperty bez hasła: dokładnie powyższe pola (nieznane = błąd), poprawna data, UUID, kształt pęku
   kluczy i `payload`. Nic nie jest zapisywane.
2. Ekran hasła (albo kodu odzyskiwania). Złe hasło — komunikat przy polu: „To hasło nie pasuje do tej kopii.
   Jeśli masz pewność co do hasła, plik mógł zostać uszkodzony.” Uszkodzenia samego opakowanego klucza w pęku
   (`keyring.*.wrapped`) nie da się odróżnić od złego hasła — AES-KW odrzuca jedno i drugie tak samo — stąd druga
   część komunikatu (Codex, przegląd 3a–4e, uwaga 7). Celowo bez osobnego „weryfikatora hasła”, który ułatwiałby
   zgadywanie.
3. Odszyfrowanie poza bazą. Uszkodzony albo zmieniony szyfrogram albo nagłówek — „plik jest uszkodzony albo
   został zmieniony” (nie „złe hasło”).
4. Dokument w środku przechodzi **pełną walidację formatu 2** (jak przy imporcie jawnej kopii); musi mieć
   `formatVersion` 2 i tę samą datę co nagłówek.
5. Dalej jak zawsze: podgląd, potwierdzenie, atomowa podmiana. W bazie zaszyfrowanej dane są szyfrowane **jej**
   kluczem (hasło z pliku nie zmienia hasła bazy). W bazie bez szyfrowania dane są zapisywane jawnie, a aplikacja
   proponuje włączenie szyfrowania.

### Eksport formatu 3

- Bez hasła: klucz danych jest w pamięci odblokowanej karty. Dane, `keyId` i pęk kluczy są odczytywane w jednej
  transakcji, więc w pliku na pewno do siebie pasują.
- Przed pobraniem plik jest odszyfrowany w pamięci i sprawdzony (liczba rekordów jak w bazie).
- Jawna kopia przy włączonym szyfrowaniu: tylko po podaniu hasła, z ostrzeżeniem.

### Limity formatu 3

| Limit | Wartość |
|---|---|
| Rozmiar pliku | 14 MB (10 MB danych po zaszyfrowaniu i zapisie base64) |
| Dokument w środku | jak plik formatu 2 (10 MB, te same limity rekordów) |
