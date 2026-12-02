# Projekt: zadania cykliczne (etap 4)

- Stan: **projekt z decyzjami z 20.11.2026, poprawiony po przeglądzie Codex z 22.11.2026** (sekcja 5).
  Arytmetyka terminów jest zaimplementowana i przetestowana, a model danych i interfejs jeszcze nie.
- Data: 20.11.2026, aktualizacja 22.11.2026
- Zasady zatwierdzone przez użytkowniczkę: [pomysly-na-pozniej.md](pomysly-na-pozniej.md), sekcja H.
- Kod: `app/src/recurrence.js`, testy: `tests/recurrence.test.js`.

## 1. Co jest gotowe (bez zmian w danych i interfejsie)

Moduł `recurrence.js` to czyste funkcje:

| Funkcja | Działanie |
|---|---|
| `occurrenceDate(rule, n)` | termin n-tego wystąpienia, liczony **od daty początkowej** (nie łańcuchowo) |
| `firstOccurrenceAfter(rule, date)` | pierwszy termin harmonogramu **ściśle po** podanej dacie |
| `nextAfterCompletion(rule, {due, doneDate, current})` | następne wystąpienie po wykonaniu: termin, nowa reguła i **numer wystąpienia = bieżący + 1**; nieprawidłowe dane dają błąd |
| `validateRule(rule)` | sprawdzenie reguły: tryb, jednostka, odstęp, data początkowa, dni tygodnia |
| `describeRule(rule)` | opis po polsku: „co tydzień”, „co 3 miesiące”, „co 6 miesięcy”, „co rok”, „co 2 lata”… |

Reguła: `{ mode: 'fixed' | 'afterDone', unit: 'day' | 'week' | 'month', interval, anchorDate, weekdays: number[] | null }`. Gotowe cykle z sekcji H to tydzień, miesiąc,
3 miesiące, 6 miesięcy i rok (12 miesięcy). Wzór obsługuje też inne odstępy, np. co 2 tygodnie, bez dodatkowego kodu.

**Testy (25):** wszystkie przypadki wymagane w planie przed implementacją oraz uzupełnione po przeglądzie Codex:
- przykłady z sekcji H,
- dni 28–31 przy odstępach 1, 3, 6 i 12 miesięcy,
- lata przestępne, w tym 2000 i 2100,
- koniec roku,
- powrót do dnia harmonogramu,
- 100 wystąpień bez dryfu, czyli ponad 100 tys. terminów zgodnych z niezależnym wzorcem,
- „co tydzień” przez zmianę czasu,
- zakres 2000–2100 (poza nim seria się kończy),
- testy właściwości w całym zakresie 2000–2100: dzień przed, w dniu i po każdym terminie, maksymalne odstępy,
  kotwica, która nie jest wybranym dniem tygodnia (wybrane dni przed nią, po niej i po obu stronach),
- trzy kolejne wykonania w trybie „od wykonania” z rosnącym numerem wystąpienia,
- błąd zamiast „naprawionego” terminu przy nieprawidłowej dacie, numerze albo regule.

## 2. Proponowany model danych (do akceptacji)

### Seria: nowy magazyn `series`

```js
{
  id,                // UUIDv7
  schemaVersion: 1,
  rule: {            // wszystkie pola OBOWIĄZKOWE, bez wartości domyślnych (Codex, uwaga 3)
    mode: 'fixed' | 'afterDone',
    unit: 'day' | 'week' | 'month',
    interval,
    anchorDate,      // RRRR-MM-DD
    weekdays: number[] | null,   // tylko 'fixed' + 'week'
  },
  time: 'GG:MM' | null,          // godzina dla kolejnych wystąpień (opcjonalna, sekcja I)
  status: 'active' | 'ended',    // „Zakończ powtarzanie” = ended (rekord zostaje, historia też)
  createdAt, updatedAt, deletedAt
}
```

Reguła jest walidowana tak samo w bazie, przy imporcie kopii i przy każdym wykonaniu.

Seria **nie przechowuje treści**. Treść ma wystąpienie, czyli zwykłe przypomnienie, a następne wystąpienie kopiuje
tytuł i opis z poprzedniego. Dzięki temu edycja działa jak dziś, a Historia zachowuje treść z chwili wykonania.

### Wystąpienie: zwykłe przypomnienie z dwoma nowymi polami

| Pole | Znaczenie |
|---|---|
| `seriesId` | odnośnik do serii albo `null` dla zwykłego przypomnienia |
| `occurrence` | **numer tożsamości** wystąpienia: 0, 1, 2… (zawsze poprzedni + 1) albo `null` |

`occurrence` **nie jest** numerem terminu w harmonogramie. Spóźnione wykonanie w trybie stałym może pominąć termin
(15 marca wykonane 2 maja → 15 maja), a tryb „od wykonania” liczy harmonogram od nowej kotwicy. Numer tożsamości
i tak rośnie o 1 (Codex, uwaga 1; poprawione w kodzie 22.11.2026).

Unikalny indeks złożony `[seriesId, occurrence]` to druga linia obrony przed duplikatem.

Wszystko inne bez zmian: karteczki, szczegóły, kopiowanie, „Na teraz”, Historia, eksport.

### Identyfikator następnego wystąpienia

**Wyprowadzany z serii i identyfikatora bieżącego wystąpienia**, a nie z terminu ani numeru w harmonogramie:
`id następcy = UUID z SHA-256(„teraz:occurrence-successor:v2” + bajty UUID serii + bajty UUID poprzednika)`. Wejście skrótu
jest kanoniczne i wersjonowane (Codex, uwaga 6). Skutek: wykonanie tego samego wystąpienia w tej samej serii zawsze tworzy
następcę o tym samym identyfikatorze, niezależnie od daty wykonania, urządzenia i trybu. Seria jest w skrócie od 4. przeglądu
(sekcja 7): w v1 ten sam rekord ustawiony jako początek nowej serii dawał tego samego następcę co w starej. Przywracany jest
tylko usunięty rekord o tej samej serii i numerze; inny rekord pod tym identyfikatorem przerywa wykonanie bez zmian.

### Wykonanie wystąpienia

1. **Przed transakcją:** obliczyć termin (`nextAfterCompletion`) i identyfikator następcy. Web Crypto jest asynchroniczne,
   a oczekiwanie na nie wewnątrz transakcji IndexedDB powoduje jej samoczynne zatwierdzenie (Codex, uwaga 6).
2. **W jednej krótkiej transakcji** (`reminders` + `series`), bez oczekiwania na nic poza żądaniami IndexedDB:
   - ponownie odczytać wystąpienie i serię, sprawdzić warunki: wystąpienie nadal `open` i niezmienione (`updatedAt`),
     seria nadal `active` i niezmieniona;
   - jeśli warunki nie są spełnione: przerwać i zwrócić `changed: false` (podwójne kliknięcie, druga karta);
   - bieżące wystąpienie: `status = 'done'`, `doneAt`, zdjęcie z „Na teraz” (jak w 1B.3);
   - następca: zapis przez **`add`**, nigdy `put`, z tytułem i opisem poprzedniego, `focusRank = null`
     (zasada 7: nie trafia samo do „Na teraz”); w trybie „od wykonania” także nowa kotwica w serii.
3. Wyjątek: jeśli następca o tym identyfikatorze już istnieje jako **usunięty po „Cofnij”** (punkt niżej),
   transakcja go przywraca i aktualizuje termin zamiast `add`.

### „Cofnij” wykonania

- Sprawdza, że następca nie był zmieniany od chwili wykonania (`updatedAt`) i że poprzednik nadal jest tym wykonanym.
- **Nie kasuje fizycznie** następcy: ustawia mu `deletedAt` (istniejące w Teraz miękkie usuwanie), atomowo
  z przywróceniem poprzednika. Dzięki temu przyszła synchronizacja nie „wskrzesi” usuniętego rekordu (Codex, uwaga 7).
- Przywraca kotwicę serii sprzed wykonania (tryb „od wykonania”).

### Konflikty między urządzeniami: wymaganie dla etapu synchronizacji

Dwa urządzenia offline mogą wykonać to samo wystąpienie w różne dni. Dzięki identyfikatorowi wyprowadzonemu
z poprzednika powstanie **ten sam** rekord następcy, ale z różnym terminem (Codex, uwaga 2). Zapobiega to duplikatom,
ale nie rozstrzyga konfliktu treści. **Wymaganie dla etapu 6 (synchronizacja):** jawna, deterministyczna reguła wyboru
zwycięskiego wykonania (np. zapis zdarzenia wykonania z urządzeniem i czasem; wcześniejsze wykonanie wygrywa,
pozostałe są oznaczane jako zastąpione), z testami. Do tego czasu Teraz działa na jednym urządzeniu.

### Migracja v1 → v2 i kopie zapasowe

| Zmiana | Skutek |
|---|---|
| nowy magazyn `series` i indeks `[seriesId, occurrence]` | IndexedDB v1 → v2 (pierwsza migracja w projekcie) |
| pola `seriesId`, `occurrence` w przypomnieniach | `schemaVersion` przypomnień 1 → 2; migracja dopisuje `null` istniejącym rekordom |
| kopia zapasowa | `formatVersion` 2 (serie + nowe pola) |

**Kopia przed migracją** (Codex, uwaga 4). Obecnie migracja startuje przy otwarciu bazy, zanim pojawi się interfejs,
więc „propozycja eksportu przed migracją” wymaga osobnego kroku:
1. otworzyć bazę **bez** podawania wersji i sprawdzić, czy ma wersję 1;
2. jeśli tak: odczytać dane, pokazać ekran „Aktualizacja danych” z eksportem kopii w formacie 1, zamknąć połączenie;
3. dopiero po decyzji użytkowniczki otworzyć bazę w wersji 2.

**Sama migracja:** wszystkie rekordy kursorem w jednej transakcji aktualizacji, test przerwania w połowie
(transakcja wycofana, dane v1 nietknięte), test na kopii prawdziwego układu danych.

**Import kopii** (Codex, uwaga 5): parser rozgałęziony według `formatVersion`. Format 1 walidowany dokładnie
jak dziś, potem konwertowany (dopisanie `seriesId: null`, `occurrence: null`, wersja rekordu 2). Format 2 walidowany
z odwołaniami (`seriesId` istnieje), unikalnością `[seriesId, occurrence]` i pełną regułą. Import zastępujący obejmuje
`reminders`, `categories` i `series` w **jednej** transakcji. Eksport i import formatu 2 trafiają do aplikacji
**razem z migracją albo wcześniej**, nigdy później.

**Stara karta** (Codex, uwaga 8): po `versionchange` karta przechodzi w tryb „wersja nieaktualna”: zapisy zablokowane,
komunikat z prośbą o przeładowanie. `onblocked` pokazuje trwały komunikat i czeka; jeśli otwarcie uda się później,
połączenie jest zamykane albo przejmowane świadomie. Testy dwóch kart: `blocked`, `versionchange`, późny sukces,
próba zapisu ze starej karty.

ADR 0002 sugerował pole `repeat` w terminie (`due`). Ten projekt proponuje zamiast tego osobną serię z odnośnikiem, a ADR 0002
zaktualizujemy po akceptacji, zgodnie z uwagą w planie.

## 3. Decyzje (20.11.2026)

| # | Temat | Decyzja |
|---|---|---|
| — | Opis cyklu | Bez „co pół roku”: wystarczy „co 6 miesięcy”. |
| 1 | Termin po wykonaniu | **Dwa tryby do wyboru:** „co X dni/tygodni/miesięcy/lat od wykonania” oraz stały termin, np. „15. każdego miesiąca” (patrz niżej). |
| 2 | Przełożenie wystąpienia | Zmienia tylko to wystąpienie, harmonogram zostaje. |
| 4 | Usuwanie | Dwie osobne akcje: „Usuń to wystąpienie” oraz „Zakończ powtarzanie”, obie z „Cofnij”. |
| 7 | Gdzie ustawiać cykl | W **edycji** istniejącego zadania. Formularz dodawania zostaje prosty. |

Do potwierdzenia przy odbiorze projektu (propozycje bez zmian):
- 3. Edycja treści dotyczy bieżącego wystąpienia i przechodzi na następne.
- 5. Godzina z serii przechodzi na kolejne wystąpienia.
- 6. Symbol 🔁 przy terminie na karteczce, z opisem dla czytnika.

### Pytanie 1: dwa tryby serii (decyzja 20.11.2026)

Potrzebne są **oba** warianty, do wyboru przy każdej serii:

| Tryb | Przykład w interfejsie | Następny termin po wykonaniu |
|---|---|---|
| `fixed`: stały termin | „15. każdego miesiąca”, „co 3 miesiące, 15.”, „co tydzień w środę”, „co rok 29 lutego” | najbliższy termin harmonogramu po terminie lub wykonaniu |
| `afterDone`: od wykonania | „co 10 dni”, „co 2 tygodnie”, „co 3 miesiące”, „co rok” od wykonania | jeden odstęp od dnia wykonania |

Jednostki: dni, tygodnie, miesiące (rok = 12 miesięcy). Dni dodane 20.11.2026 dla trybu „od wykonania”.

**Wybrane dni tygodnia** (decyzja 20.11.2026): w trybie stałym tydzień może mieć listę dni `weekdays`
(ISO, 1 = pon. … 7 = niedz.), np. `[1, 3, 5]` = „w pon., śr., pt.”, `[1,2,3,4,5]` = „w dni robocze”.
Działa też z odstępem: „co 2 tygodnie: wt., czw.”. Po wykonaniu następny jest najbliższy wybrany dzień po terminie
lub wykonaniu (pon. wykonany w czw. → pt.). W trybie „od wykonania” dni tygodnia nie mają sensu, więc walidacja ich nie przyjmuje.
Funkcja: `nextAfterCompletion(rule, {due, doneDate, current})`; pole `mode` jest obowiązkowe (bez wartości domyślnej).

Seria co miesiąc, wystąpienie z 15 marca:

| Wykonane | stały termin (`fixed`) | od wykonania (`afterDone`) |
|---|---|---|
| 2 maja (spóźnione) | 15 maja | 2 czerwca |
| 10 marca (wcześniej) | 15 kwietnia | 10 kwietnia |
| 15 marca (w terminie) | 15 kwietnia | 15 kwietnia |

- stały termin: seria trzyma dzień (np. rachunek zawsze 15.), a zaległości się nie mnożą,
- od wykonania: seria przesuwa się razem z wykonaniem (np. podlewanie, wymiana filtra), a data początkowa serii
  zmienia się na datę wykonania.

**Propozycja interfejsu w edycji** (do odbioru): „Powtarzaj” → dwie opcje:
1. „co [X] [dni | tygodni | miesięcy | lat] od wykonania”,
2. „w stałym terminie: [co tydzień | co miesiąc | co 3 miesiące | co 6 miesięcy | co rok | inny odstęp]”,
   dzień brany z terminu zadania (np. 15.), z podpowiedzią „następny: 15 grudnia”,
3. „w wybrane dni tygodnia”: siedem przycisków P W Ś C P S N (zaznaczany dzień z terminu), opcjonalnie „co 2 tygodnie”.

Zadanie bez terminu może mieć tylko tryb „od wykonania”, a tryb stały wymaga terminu, bo z niego bierze dzień.

### Usunięcie wystąpienia przy „od wykonania” (decyzja 1.12.2026, Teraz 0.2.13)

Zauważone przez Claude przy sprawdzaniu paska z ikonami: „Usuń to wystąpienie” liczyło następny termin jak wykonanie
**dziś** — przy „co miesiąc od wykonania” usunięcie 1.12 wystąpienia z terminem 1.01 dawało następne znowu 1.01, a z
terminem 20.01 — **wcześniejsze** (1.01). Decyzja użytkowniczki: przy usunięciu liczyć od **późniejszej** z dat
(termin usuniętego albo dziś). Zwykłe wykonanie bez zmian (od dnia wykonania); stały termin bez zmian (już brał
późniejszą). Test: `series.test.js`, „Usuń to wystąpienie liczy od późniejszej z dat”.

## 4. Proponowana kolejność dalszych prac

1. ✅ Poprawki arytmetyki po przeglądzie Codex: numer wystąpienia, walidacja, testy właściwości (22.11.2026).
2. ✅ Kopia zapasowa: parser rozgałęziony według formatu (1 i 2), walidacja formatu 2 i podnoszenie 1 → 2, eksport formatu 2, import trzech magazynów w jednej transakcji (22.11.2026, `tests/backup-v2.test.js`).
3. ✅ Krok „kopia przed migracją” i obsługa starej karty (22.11.2026): `inspectDatabase` (bez tworzenia pustej bazy), `readCurrentData`, ekran „Aktualizacja danych” z kopią w formacie bazy, tryb „karta nieaktualna” (`StaleDatabaseError`), czekanie przy blokadzie, czytelny błąd dla bazy z nowszej wersji; `tests/upgrade.test.js`. Ekran aktualizacji pojawi się dopiero przy migracji (DB_VERSION 2), więc odbiór ręczny razem z nią.
4. ✅ Migracja v1 → v2 (22.11.2026): magazyn `series`, indeks unikalny `[seriesId, occurrence]`, kursor w jednej transakcji, test przerwania w połowie i nieoczekiwanego rekordu, test kopii sprzed migracji (`tests/migration.test.js`). **Odebrana 22.11.2026** na prawdziwych danych (test-reczny-migracja.md).
5. ✅ Model serii, wykonanie i „Cofnij” według sekcji 2 (22.11.2026): `makeRecurring` / `undoMakeRecurring`, `completeOccurrence` (także `skip: true` = „Usuń to wystąpienie”) / `undoCompleteOccurrence`, `endSeries` / `undoEndSeries`, `successorId` w `ids.js` (UUID v8 z SHA-256); zwykłe wykonanie wystąpienia zablokowane, przywrócenie z Historii nie tworzy drugiego otwartego wystąpienia; `tests/series.test.js` (15 testów, m.in. dwie karty naraz). Interfejs jeszcze nie korzysta z serii.
6. ✅ Drugi przegląd przez Codex na migracji (sekcja 6). Przegląd logiki serii **przesunięty** na prośbę użytkowniczki (22.11.2026):
   Codex oceni logikę serii i interfejs razem.
7. ✅ Interfejs (22.11.2026): sekcja „Powtarzanie” w edycji (stały termin, wybrane dni tygodnia, od wykonania; liczba i jednostka
   z odmianą; podgląd następnego terminu), 🔁 przy terminie na karteczce i w szczegółach, wykonanie tworzy następne wystąpienie
   (komunikat z datą i „Cofnij”), „Usuń to wystąpienie” i „Zakończ powtarzanie” z „Cofnij”. Po zakończeniu można ustawić powtarzanie
   od nowa. Zmiana reguły istniejącej serii: przez zakończenie i ponowne ustawienie.
8. ✅ Przegląd Codex (logika serii + interfejs, sekcja 7), poprawki i ich sprawdzenie przez Codex (22.11.2026). Dalej:
   odbiór ręczny (test-reczny-powtarzaj.md).
9. ✅ Zmiany w trakcie odbioru (22.11.2026) — przegląd Codex 1.12.2026 (razem z 0.2.9–0.2.13, stan `439497d`): bez
   uwag do tych zmian; integralność danych serii bez uwag. Dwie uwagi do 0.2.9–0.2.13, obie trafne i poprawione
   (`31f07a9`): (1) komunikat częściowego zapisu pomijał zapisane nowe powtarzanie, gdy po nim nie udało się
   „Wykonane”; (2) test uruchomienia aplikacji mógł obserwować pusty dokument ramki. Zmiany z odbioru:
   - w edycji sekcja „Powtarzanie” z przyciskami (najpierw była fajeczka — użytkowniczka wolała przyciski):
     **Dodaj powtarzanie** / **Nie dodawaj**, a przy serii **Zmień** / **Zakończ** / **Nie zmieniaj**. Nic nie dzieje się
     przed „Zapisz”: wtedy „Zakończ” albo „Zmień” z wybranym sposobem kończy powtarzanie (`endSeries`), a „Zmień”
     ustawia nowe (`makeRecurring`); „Cofnij” zdejmuje nowe i wznawia stare (`undoMakeRecurring` + `undoEndSeries`);
   - **Przywróć w Historii przy wystąpieniu serii = spóźnione „Cofnij”** (`restoreOccurrence` / `undoRestoreOccurrence`):
     tylko ostatnie wykonanie i tylko gdy następca jest jedynym otwartym wystąpieniem i nie zmieniał się od wykonania
     (`updatedAt` następcy = `doneAt` poprzednika); następca dostaje `deletedAt`. Kotwica serii „od wykonania” zostaje
     przesunięta — nie ma znaczenia, bo następny termin i tak liczy się od daty kolejnego wykonania;
   - komunikat z „Cofnij” nie znika sam (zamyka go × albo następny komunikat).

## 5. Przegląd Codex (22.11.2026)

Przegląd projektu i arytmetyki przed migracją. Wszystkie 10 uwag zweryfikowano w kodzie: trafne.

| # | Waga | Uwaga | Gdzie rozwiązane |
|---|---|---|---|
| 1 | krytyczna | tryb „od wykonania” zawsze zwracał wystąpienie nr 1, więc powtarzał się identyfikator | **kod**: `nextAfterCompletion` zwraca `occurrence = bieżący + 1`; test trzech wykonań |
| 2 | krytyczna | konflikt dwóch wykonań offline | sekcja 2: identyfikator z poprzednika; reguła konfliktu jako wymaganie etapu 6 |
| 3 | ważna | model serii nie zapisywał `mode` i `weekdays` | sekcja 2: pełna reguła, pola obowiązkowe; kod: tryb wymagany przy wykonaniu |
| 4 | ważna | kopia przed migracją niewykonalna przy obecnym otwieraniu bazy | sekcja 2: osobny krok przed otwarciem wersji 2 |
| 5 | ważna | import kopii formatu 1 zostałby odrzucony | sekcja 2: parser według `formatVersion` |
| 6 | ważna | oczekiwanie na SHA-256 w transakcji ją zamyka | sekcja 2: skrót przed transakcją, kanoniczne wejście |
| 7 | ważna | idempotencja wykonania i „Cofnij” bez kasowania | sekcja 2: warunki, `add`, indeks, miękkie usunięcie |
| 8 | ważna | stara karta po migracji | sekcja 2: tryb „wersja nieaktualna”, testy dwóch kart |
| 9 | drobna | brak walidacji dat wykonania | **kod**: błąd zamiast „naprawionego” terminu; test |
| 10 | sugestia | luki w testach, nieaktualna liczba testów | **kod**: testy właściwości 2000–2100; liczby poprawione |

## 6. Drugi przegląd Codex (22.11.2026, stan `c023e40`)

Sama migracja oceniona jako poprawna i niepodzielna (bez scenariusza częściowego zapisu). Przed uruchomieniem na prawdziwych
danych do usunięcia były wyścigi między kartami. Wszystkie 6 uwag zweryfikowano w kodzie: trafne. Poprawki:

| # | Waga | Uwaga | Rozwiązanie |
|---|---|---|---|
| 1 | ważna | migracja mogła ruszyć bez zgody, gdy inna karta utworzyła bazę między sprawdzeniem a otwarciem | `allowUpgradeFrom` sprawdzane **w samej migracji**; bez zgodnego potwierdzenia `UpgradeNotConfirmedError`, baza bez zmian, aplikacja sprawdza bazę ponownie i pokazuje ekran aktualizacji (`openWithConsent`). Świeża instalacja (wersja 0) bez pytania |
| 2 | ważna | kopia z ekranu aktualizacji mogła dostać złą wersję i komunikat „zapisano” | `buildVerifiedBackup`: wersja z odczytanych danych musi być tą z ekranu, a plik musi się wczytać jak przy imporcie z tą samą liczbą rekordów; inaczej brak zapisu i prośba o przeładowanie |
| 3 | ważna | import mógł skasować zmianę z drugiej karty zrobioną po podglądzie | licznik zmian `revision` w `meta`, podnoszony atomowo przez każdą transakcję zapisu (`inTransaction`); podgląd go zapamiętuje, a `replaceAll` sprawdza go przed `clear()` (`ConcurrentChangeError`) |
| 4 | ważna | `replaceAll` sprawdzał dane słabiej niż import pliku | wspólne `validateDataset` (rekordy, serie, kategorie, powiązania, jedno otwarte wystąpienie) w podglądzie i w `replaceAll` przed wyczyszczeniem bazy |
| 5 | drobna | bardzo duży numer wystąpienia przestaje rosnąć | jedna granica `MAX_OCCURRENCE` (1 000 000) z `Number.isSafeInteger` w modelu, arytmetyce serii i kopii |
| 6 | sugestia | brak testów wyścigów | testy dwóch kart i bezpośrednich danych w `tests/migration.test.js` (m.in. baza powstająca między sprawdzeniem a otwarciem, migracja w drugiej karcie przed kopią, zapis w drugiej karcie przed importem, `meta` po migracji, indeks z wartościami `null`) |

**Sprawdzenie poprawek przez Codex (22.11.2026, stan `1afbb24`):** wszystkie 6 uwag rozwiązanych, brak nowych problemów.
Decyzja Codexa: migrację można bezpiecznie uruchomić na prawdziwych danych. Wskazówka na przyszłość (zapisana w `inTransaction`):
operacja w transakcji nie może czekać na nic spoza IndexedDB przed pierwszym żądaniem.

## 7. Czwarty przegląd Codex: logika serii i interfejs (22.11.2026, stan `3827935`)

Zakres: logika serii, „Powtarzaj”, widok „7 dni”, termin i „Na teraz” w edycji, warstwa komunikatu. Sama transakcja
`completeOccurrence` oceniona jako poprawna przy podwójnym kliknięciu; „7 dni” i `z-index` bez uwag. Decyzja Codexa: przed
poprawkami nie używać zadań cyklicznych na prawdziwych danych. Wszystkie uwagi zweryfikowano w kodzie: trafne. Poprawki:

| # | Waga | Uwaga | Rozwiązanie |
|---|---|---|---|
| 1 | krytyczna | nowa seria na tym samym rekordzie przejmowała usuniętego następcę starej serii | `successorId(seriesId, predecessorId)`, domena `v2`; przywracany tylko usunięty rekord o tej samej serii i numerze, inny = przerwanie bez zmian |
| 2 | ważna | zwykłe usuwanie i przywracanie omijało reguły serii | `deleteReminder` i `restoreReminder` odmawiają dla otwartego wystąpienia; usuwanie przez `completeOccurrence({skip})` (interfejs także dla zakończonej serii); cofnięcie pominięcia sprawdza, czy seria nie ma innego otwartego wystąpienia. Wykonane wystąpienia (Historia) bez zmian |
| 3 | ważna | „Cofnij” nowej serii mogło dać dwa otwarte wystąpienia starej | `undoMakeRecurring` w tej samej transakcji sprawdza dawną serię: istnieje, nieusunięta, bez innego otwartego wystąpienia i bez zajętego numeru; `previous` z interfejsu nie jest przyjmowany na wiarę |
| 4 | ważna | „Cofnij zakończenie” mogło reaktywować serię bez otwartego wystąpienia | wykonanie lub pominięcie w zakończonej serii zmienia jej `updatedAt`; `undoEndSeries` wymaga dokładnie jednego otwartego wystąpienia |
| 5 | ważna | wieloetapowy zapis edycji nie wykrywał zmiany z innej karty między krokami | `rescheduleReminder(…, {expectedDue})` (termin sprzed edycji) i `makeRecurring(…, {expectedDue})` (termin z podglądu); inny termin = `EditConflictError`, komunikat mówi, co zapisano, a co nie |
| 6 | drobna | po `changed: false` lub konflikcie ekran pokazywał nieaktualny stan | `resync()`: ponowny odczyt przypomnień i serii, odświeżenie listy i otwartych szczegółów (także po imporcie) |
| 7 | sugestia | brak testów konfliktów | 7 testów regresji w `tests/series.test.js` (dwie karty, ponowne użycie rekordu, zajęty identyfikator, blokady, `expectedDue`) |

**Sprawdzenie poprawek przez Codex (22.11.2026, stan `d74b6e1`):** uwagi 1–5 rozwiązane, brak nowych problemów w warstwie
danych. Decyzja Codexa: logiki zadań cyklicznych można używać na prawdziwych danych. Dokończone po sprawdzeniu:
`resync()` także w blokach błędu (wykonanie i usunięcie wystąpienia, zwykłe usunięcie i wykonanie) oraz po „Na teraz” w edycji,
gdy baza była już w żądanym stanie (uwaga 6); dosłowna regresja „zapis terminu → zmiana w drugiej karcie → `makeRecurring`”
(uwaga 7). Bez automatycznych testów interfejsu — `resync()` sprawdzany ręcznie. Serie z domeną v1 nie trafiły do prawdziwego
użycia, więc migracja identyfikatorów nie jest potrzebna.
