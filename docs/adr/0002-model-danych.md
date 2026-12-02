# ADR 0002 — Model danych

- Status: **przyjęta** (schemat w wersji 1)
- Data: 2026-11-16
- Kod: `app/src/model.js`, `app/src/store.js`

## Przypomnienie (`reminders`)

| Pole | Typ | Znaczenie |
|---|---|---|
| `id` | string, UUIDv7 | Stały identyfikator nadawany na urządzeniu, także offline. Nigdy się nie zmienia. |
| `schemaVersion` | number | Wersja kształtu rekordu (teraz `2`, od 22.11.2026), na potrzeby migracji. |
| `title` | string, 1–500 znaków | Treść przypomnienia. |
| `notes` | string \| null | Opcjonalny opis, najwyżej 20 000 znaków (od 1B.2). Normalizowany przez `normalizeNotes`: końce linii `\n`, bez pustych linii i spacji na początku i końcu; akapity w środku zostają. Pusty opis → `null`. |
| `due` | `{date: "RRRR-MM-DD", time: "GG:MM" \| null}` \| null | **Termin**, czyli kiedy sprawa jest do zrobienia. Opcjonalny. „Pływający”: czas lokalny bez strefy, więc czwartek pozostaje czwartkiem także w podróży. |
| `categoryId` | string \| null | Odnośnik do kategorii. |
| `status` | `"open"` \| `"done"` | Czy sprawa jest wykonana. |
| `doneAt` | ISO-8601 UTC \| null | Kiedy oznaczono jako wykonane (do przywracania i porządkowania). |
| `focusRank` | string \| null | **Pozycja na liście „Na teraz”**. `null` oznacza, że sprawy nie ma na liście. Klucz porządkowy typu *fractional index* (np. `"a0"`, `"a0V"`, `"a1"`): przeniesienie elementu zmienia tylko jego własny rekord. |
| `createdAt` | ISO-8601 UTC | Data utworzenia. |
| `updatedAt` | ISO-8601 UTC | Data ostatniej modyfikacji. |
| `seriesId` | string, UUID \| null | Od wersji 2: seria zadań cyklicznych, której wystąpieniem jest przypomnienie; `null` dla zwykłego przypomnienia. Zob. [projekt-zadania-cykliczne.md](../projekt-zadania-cykliczne.md). |
| `occurrence` | liczba całkowita ≥ 0 \| null | Od wersji 2: numer tożsamości wystąpienia w serii (poprzedni + 1); razem z `seriesId` albo oba `null`. Para `[seriesId, occurrence]` jest unikalna (indeks `bySeriesOccurrence`). |
| `deletedAt` | ISO-8601 UTC \| null | Usunięcie miękkie (*tombstone*). Rekord zostaje, więc można go przywrócić, a synchronizacja przeniesie usunięcie na inne urządzenia. Usunięcie zmienia **tylko** to pole (`applyDelete`); „Cofnij” (`applyRestore`) działa wyłącznie dla tego samego usunięcia. |

### Trzy rozdzielone pojęcia

1. **Termin** (`due`) mówi, *kiedy* sprawa jest do zrobienia. Przełożenie zmienia tylko to pole.
2. **Powiadomienie**: *kiedy* telefon ma o sprawie przypomnieć. To **nie jest** pole przypomnienia. W przyszłości będzie osobną kolekcją `alerts` (`{id, reminderId, at: chwila UTC, …}`), bo jedno przypomnienie może mieć zero lub kilka powiadomień, a powiadomienie dotyczy konkretnej chwili, nie dnia.
3. **Priorytet** (`focusRank`) to ręczna kolejność na liście „Na teraz”, niezależna od terminów.

### Przekładanie terminu (Etap 1A, poprawki po teście ręcznym 17.11.2026)

Logika jest w `model.js` (`nextDue`, `applyReschedule`, `applyUndo`), a zapis w `store.js`
(`rescheduleReminder`, `undoReschedule`).

| Operacja | Nowy termin |
|---|---|
| **Dziś** | bieżąca data lokalna, niezależnie od poprzedniego terminu |
| **Jutro** | dziś + 1 dzień, **zawsze względem dzisiaj**, nie względem terminu |
| **Za tydzień** | dziś + 7 dni, **niezależnie od poprzedniego terminu**. Przykład: dziś 17 lis, termin 5 lis → 24 lis. |
| **+7 dni** | **dotychczasowy termin** + 7 dni (np. 5 lis → 12 lis, nawet jeśli to nadal przeszłość). Na przycisku widać obie daty: „5 lis → 12 lis”. **Bez terminu:** dziś + 7, czyli tyle samo co „Za tydzień”. |
| **Inna data** | dzień wybrany w kalendarzu (`calendar.js`), wyłącznie z lat 2000–2100 |
| **Bez terminu** | `due = null`, przypomnienie zostaje na liście |

„Za tydzień” i „+7 dni” to celowo dwie różne akcje, bo mają różne zastosowania: pierwsza planuje
od dziś, druga przesuwa istniejący termin o tydzień.

- Godzina terminu (`due.time`), jeśli była, zostaje zachowana. Zmienia się dzień, nie pora.
- Daty liczone są kalendarzowo w UTC na samych datach, więc zmiana czasu (DST) ani strefa nie przesuwa dnia.
- Zakres lat 2000–2100 to granice kalendarza i walidacji modelu. Chroni też przed wartościami typu `0002-…`.
- Datę wybiera się w kalendarzu (kliknięcie lub dotyk), a nie przez wpisywanie. Z klawiatury: strzałki (dzień, tydzień),
  Home/End (początek i koniec tygodnia), PageUp/PageDown (miesiąc), z Shift (rok), Enter wybiera, Escape anuluje.
  Kalendarz jest oparty na wzorcu WAI-ARIA „Date Picker”: dni mają pełne etykiety, np. „wtorek, 17 listopada 2026”,
  dziś oznacza `aria-current="date"`, a wybrany dzień `aria-selected`.
- Odczyt i zapis odbywają się w **jednej transakcji** (`updateReminder`), więc zmiana z innej karty nie zostanie nadpisana starszą kopią.
- Operacja bez skutku (np. „Dziś”, gdy termin już jest dziś) **niczego nie zapisuje** i nie zmienia `updatedAt`.
- Zmiana zapisuje się od razu, bez potwierdzenia. Ochroną przed pomyłką jest „Cofnij” w komunikacie (8 s),
  dostępne dla każdej z akcji. Cofnięcie (`applyUndo`) zadziała tylko wtedy, gdy termin nie zmienił się
  w międzyczasie. W przeciwnym razie niczego nie nadpisuje.

### Świadome pominięcia

- **Nie liczymy przełożeń** i nie ma statusu „zaległe”. Zmiana planów nie jest błędem. Miniony termin interfejs pokazuje spokojnie, bez czerwieni.
- Brak podzadań i tagów. Powtarzalność (od wersji 2) **nie** jest polem `repeat` w `due`, jak zakładał pierwotny szkic, tylko osobną serią
  w magazynie `series` z odnośnikiem w przypomnieniu (`seriesId`, `occurrence`). Uzasadnienie: [projekt-zadania-cykliczne.md](../projekt-zadania-cykliczne.md).

## Kategoria (`categories`)

`{id, name, color, createdAt, updatedAt, deletedAt}`. Pole `color` to nazwa z palety (`sage`, `sky`, `sand`, `rose`, `lilac`, `slate`), a nie wartość hex. Dzięki temu kolor dobrze wygląda w jasnym i ciemnym motywie. Magazyn jest już utworzony, ale interfejs kategorii jeszcze nie.

## Metadane synchronizacji (przyszłość)

Model nie zawiera metadanych synchronizacji. Gdy będą potrzebne, trafią **obok** danych, a nie do nich:

- albo do podobiektu `_sync` (np. `{rev, deviceId, hlc}`), który ignoruje cała logika aplikacji,
- albo do osobnego magazynu `changes` (dziennik zmian do synchronizacji przyrostowej).

Fundament już istnieje: UUIDv7, `updatedAt`, indeks `byUpdatedAt` i usunięcia miękkie.
Przy wariancie CouchDB/PouchDB (ADR 0003) `id` mapuje się na `_id`, a `_rev` przejmuje rolę wersji.

## Trwałość zapisu: co faktycznie gwarantujemy

`store.js` zgłasza sukces dopiero po zdarzeniu `complete` transakcji IndexedDB, z opcją `durability: 'strict'`.
To najsilniejsze, co daje API przeglądarki, ale **nie jest gwarancją fizycznego zapisu na dysku**:

- `durability` to wskazówka. Przeglądarka może ją zignorować, a domyślne zachowanie różni się między przeglądarkami.
- `complete` oznacza, że silnik bazy zatwierdził transakcję. System operacyjny i kontroler dysku mogą nadal
  trzymać dane w buforach. Przy nagłej utracie zasilania lub awarii systemu ostatnie zmiany mogą przepaść.
- Niezależnie od tego przeglądarka może usunąć dane witryny przy braku miejsca, jeśli nie przyznała
  `navigator.storage.persist()`. Usunie je też użytkowniczka, wybierając „wyczyść dane witryny”.
- Testy w `tests/` sprawdzają odczyt po zamknięciu połączenia i po przeładowaniu strony **w tej samej przeglądarce**.
  Nie dowodzą zapisu na nośniku ani odporności na utratę zasilania.

Wniosek: lokalny zapis jest wiarygodny w codziennym użyciu, ale **nie zastępuje kopii zapasowych**.
Eksport do pliku i kopie niezależne od synchronizacji pozostają obowiązkowym elementem kolejnych etapów.

## Migracje

`store.js` stosuje przyrostowe migracje IndexedDB (`if (oldVersion < N) …`). Każda zmiana schematu
podnosi `DB_VERSION` i dokłada jeden blok. Istniejących bloków nie zmieniamy.

| Wersja bazy | Zmiana | Data |
|---|---|---|
| 1 | magazyny `reminders` (indeks `byUpdatedAt`), `categories`, `meta` | 16.11.2026 |
| 2 | magazyn `series`, indeks unikalny `bySeriesOccurrence` (`[seriesId, occurrence]`); każde przypomnienie dostaje `seriesId: null`, `occurrence: null`, `schemaVersion: 2` (kursor, jedna transakcja; przerwanie cofa całość) | 22.11.2026 |

Wersja bazy = wersja modelu danych = wersja formatu kopii. Przed migracją aplikacja pokazuje ekran „Aktualizacja danych”
z kopią w formacie bazy (`inspectDatabase`, `readCurrentData`). Starsza wersja aplikacji nie otworzy bazy po migracji
(czytelny komunikat), więc **powrót do starszej wersji = import kopii sprzed migracji**.

Migracja z istniejącej bazy wymaga potwierdzenia sprawdzanego w samej migracji (`allowUpgradeFrom`). Magazyn `meta` ma licznik
zmian `revision`, podnoszony przez każdą transakcję zapisu; import porównuje go z chwilą podglądu (drugi przegląd Codex, 22.11.2026).
