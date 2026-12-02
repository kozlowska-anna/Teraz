# Plan rozwoju Teraz

> Nie wszystko naraz. Masz to w Teraz.
>
> Każdy etap jest mały i kończy się testami automatycznymi oraz odbiorem ręcznym przez użytkowniczkę. Do czasu wydań
> publicznych odbiór może nastąpić po zapisie w repozytorium (decyzja 22.11.2026), ale żaden etap nie jest uznany
> za gotowy bez testów i odbioru. Stan każdego etapu podaje tabela poniżej.
> Ostatnia aktualizacja: 22.11.2026.

Aplikacja ma pomagać świadomie gospodarować własnym czasem, bez wizualnego bałaganu i bez niepotrzebnego
komplikowania codziennych czynności.

## 1. Kolejność etapów (zatwierdzona)

| # | Etap | Stan |
|---|---|---|
| 1 | **Odbiór ręczny poprawek 1A** (Dziś, Za tydzień, kalendarz, logo) w Firefoksie | ✅ odebrane 17.11.2026 (6/6), commit `e3709d9` |
| 2 | **Eksport, import i podstawowe kopie zapasowe** (sekcja 3) | ✅ odebrane 20.11.2026 w Firefoksie (eksport, podgląd, Anuluj, import zastępujący przywracający stan sprzed testu); commit `f8ff8b7`. Ręcznego testu uszkodzonego pliku nie wykonano: pokrywają go testy automatyczne |
| 3 | **Etap 1B**: karteczki, szczegóły, kopiowanie, edycja, usuwanie, wykonane z Historią, „Na teraz” (sekcja 4, podetapy 1B.1–1B.5) | ✅ **1B.1** (commit `f51abfa`), **1B.2** (commit `51bec8b`) i **1B.5 „Na teraz”** odebrane 20.11.2026 w Firefoksie (odbior-reczny-zbiorczy.md, test-reczny-na-teraz.md); kopiowanie potwierdzone na prawdziwym schowku. 1B.5 wdrożony przed 1B.3–1B.4. **1B.3 „Wykonane”** (commit `464a3bf`) i **1B.4 Historia** (commit `3d06384`) odebrane 22.11.2026 w Firefoksie, wszystkie punkty zaliczone, dane przywrócone z kopii (test-reczny-1B3.md, test-reczny-1B4.md). **Cały etap 1B odebrany** |
| 4 | **Zadania cykliczne**: serie powtarzane według kalendarza, jedno aktywne wystąpienie, każde wykonanie osobno w Historii ([pomysly-na-pozniej.md](pomysly-na-pozniej.md), sekcja H) | **rozpoczęty 20.11.2026:** arytmetyka terminów gotowa i przetestowana (`recurrence.js`, 25 testów, w tym ponad 100 tys. terminów zgodnych z niezależnym wzorcem); decyzje z 20.11.2026: dwa tryby (stały termin i „od wykonania”), dni, tygodnie, miesiące i wybrane dni tygodnia, cykl ustawiany w edycji, „Zakończ powtarzanie” osobno od usuwania ([projekt-zadania-cykliczne.md](projekt-zadania-cykliczne.md)). Przegląd Codex 22.11.2026: 10 uwag, wszystkie trafne; poprawki arytmetyki zrobione, projekt uzupełniony. Kopia w formacie 2: walidacja i podnoszenie starszych kopii gotowe (22.11.2026). Kopia przed migracją, obsługa starej karty i **migracja bazy v1 → v2** gotowe (22.11.2026), drugi przegląd Codex: 6 uwag (wyścigi między kartami), wszystkie trafne i poprawione; poprawki potwierdzone przez Codex; **migracja odebrana 22.11.2026 w Firefoksie na prawdziwych danych** (ekran aktualizacji, ostrzeżenie bez kopii, kopia formatu 1: 6 przypomnień, aktualizacja z zachowaniem wszystkich 6, praca po aktualizacji, import kopii sprzed aktualizacji, eksport w formacie 2; test-reczny-migracja.md). Model serii, wykonanie, „Cofnij” i **interfejs „Powtarzaj”** gotowe (22.11.2026), przegląd Codex 4 (7 uwag) poprawiony i potwierdzony. ✅ **Odebrane 22.11.2026 w Firefoksie**, wszystkie części (test-reczny-powtarzaj.md), commit `ce0e2dd`. Krótki przegląd Codex zmian z odbioru ✅ 1.12.2026 (bez uwag; przy okazji 2 uwagi do 0.2.9–0.2.13, poprawione) |
| 4a | **Widok „7 dni”**: zaległe, najbliższe 7 dni i sprawy bez terminu (opis pod tabelą) | ✅ decyzje i **wdrożenie 22.11.2026** (na prośbę użytkowniczki od razu): `weekView` w `model.js`, `tests/week.test.js`; **odebrane w Firefoksie 22.11.2026** (podziały na dni i zaległe oceniona pozytywnie) |
| 5 | **Bezpieczeństwo**: PIN, blokowanie, szyfrowanie (sekcja 5) | **rozpoczęty 22.11.2026:** projekt i analiza zagrożeń przyjęte ([ADR 0004](adr/0004-bezpieczenstwo.md)); próba w Firefoksie zrobiona (600 000 iteracji PBKDF2); moduł `crypto.js` z testami gotowy; magazyn z zaszyfrowaną treścią gotowy (23.11.2026, baza v3); przegląd Codex magazynu: 4 uwagi, wszystkie trafne i poprawione; potwierdzenie: 2 dalsze uwagi (atomowy eksport, `saveRow`), poprawione; 3. potwierdzenie: magazyn gotowy do podłączenia ekranów, hak testowy ukryty (23.11.2026). Krok 3 podzielony na 3a–3e (decyzje 23.11.2026); **3a (PIN i blokada w magazynie), 3b (ekran włączania) i 3c (hasło przy otwarciu) gotowe** (23.11.2026, 281/281). Odbiór 3b+3c ✅ 23.11.2026 w Firefoksie na danych testowych (test-reczny-szyfrowanie.md). **3d (blokada PIN-em) i 3e (ustawienia) gotowe** (23.11.2026, 284/284). Projekt kroku 4 (zaszyfrowane kopie, format 3) przyjęty 25.11.2026 ([projekt-zaszyfrowane-kopie.md](projekt-zaszyfrowane-kopie.md)). **Krok 4 (kopie zaszyfrowane 4a–4d i wymiana klucza przy zmianie hasła 4e) gotowy** (25.11.2026). Przegląd Codex 3a–4e: 7 uwag, wszystkie poprawione; potwierdzenie Codex: 6 zamkniętych, 1 domknięta osobno (blokada w trakcie przygotowania wymiany) ([projekt-zaszyfrowane-kopie.md](projekt-zaszyfrowane-kopie.md), „Przegląd Codex 3a–4e”), 329/329. Potwierdzenie Codex: 4e gotowe do prawdziwych danych po odbiorze. ✅ **Odbiór 3d, 3e, 4c i 4e 25.11.2026 w Firefoksie** na danych testowych, części 7–17 zaliczone (test-reczny-szyfrowanie.md, „Wynik odbioru”); z odbioru: przycisk „Pokaż / Ukryj” przy hasłach. ✅ **Krok 5: szyfrowanie włączone na prawdziwych danych 25.11.2026** (Firefox, port 8173): świeża kopia jawna przed włączeniem, potem kopia zaszyfrowana sprawdzona podglądem importu, jawne kopie przeniesione albo usunięte. **Etap bezpieczeństwa zakończony.** |
| 6 | **Android i synchronizacja** (ADR 0001, ADR 0003) | **rozpoczęty 25.11.2026:** podział na **6A — Android bez synchronizacji** (dane przenosi zaszyfrowana kopia) i **6B — synchronizacja** (później); ✅ **krok 0 (próba na Redmi Note 13 Pro) 25.11.2026**: testy 332/332 na telefonie, klucz 156 ms, dane trwałe po restarcie; ✅ **6A.1–6A.3 odebrane 26.11.2026** na telefonie (Teraz 0.1.1: własny klucz podpisu, bez internetu i kopii Google, eksport do Dokumenty/Teraz, „wstecz”); ✅ **6A.4: prawdziwe dane na telefonie 26.11.2026** — import zaszyfrowanej kopii z komputera, szyfrowanie włączone na telefonie (własne hasło, PIN i kod odzyskiwania) ([projekt-android.md](projekt-android.md)); do czasu 6B dane na komputerze i telefonie są niezależne; **6B:** krok 0 (próba) ✅ 28.11.2026 na Dellu i telefonie przez Tailscale; decyzje D1–D3 przyjęte 28.11.2026 (wspólny klucz z kopii, serwer widzi tylko koperty, konto CouchDB na urządzenie); ✅ **6B.1 odebrane 28.11.2026**: telefon dołączony do klucza komputera (jedno hasło i jeden kod odzyskiwania); serwer docelowy na HP ([projekt-synchronizacja.md](projekt-synchronizacja.md)); serwer synchronizacji na HP z Ubuntu (ADR 0003) |
| — | **„Zaraz”**: dobrowolny licznik sesji pracy z przypomnieniami o przerwach, bez monitorowania aktywności urządzeń | osobna, późniejsza pozycja |
| — | **„Już”**: świadomy pomiar czasu sesji z drzewkiem rodzajów zajęć | osobna, późniejsza pozycja |

**Edycja: termin i „Na teraz” (decyzja użytkowniczki 22.11.2026, wdrożone tego samego dnia).** W edycji sprawy są teraz także
termin (kalendarz, „×” usuwa) i pinezka „Na teraz” (u góry, jak na liście — 27.11.2026); zapisują się razem z tytułem, opisem i powtarzaniem jednym „Zapisz”, a ich zmiana
uruchamia pytanie o niezapisane zmiany. Powtarzanie od razu uwzględnia termin wybrany w tej samej edycji. Po dodaniu sprawy
komunikat ma przycisk **„Edytuj”**, który otwiera edycję nowej sprawy (powód: w „Wszystkie” świeżo dodana sprawa bez terminu
ląduje daleko w dole). Przycisk terminu i pinezka na karteczce zostają do szybkich zmian z natychmiastowym „Cofnij”.

**Widok „7 dni” (decyzje użytkowniczki 22.11.2026).** Powód: „Wszystkie” zawiera też sprawy na za rok, a potrzebny jest
widok na najbliższy czas.
- Przełącznik: **„Na teraz · 7 dni · Wszystkie · Historia”**. Nazwa „7 dni” bez plusa, bo „+7 dni” to już przycisk przekładania terminu.
- „7 dni” = **najbliższe 7 dni od dziś** (nie tydzień kalendarzowy, który w niedzielę miałby jeden dzień).
- Kolejność w widoku: **zaległe** (po terminie, spokojny kolor, bez czerwieni) → **najbliższe 7 dni** (po dniach) → **bez terminu**.
- Tylko otwarte, nieusunięte sprawy; „Na teraz” bez zmian. Bez zmian w danych i bez migracji (filtr na liście).
- Do sprawdzenia przy budowie: cztery przyciski przełącznika na wąskim ekranie (uwaga o zbyt dużych przyciskach, sekcja 4.5).

Poza zakresem do odwołania: kategorie w interfejsie, Kanban, podzadania, rozbudowana automatyzacja.
**Wyjątek (zatwierdzony 18.11.2026):** ograniczona automatyzacja w zadaniach cyklicznych, czyli automatyczne utworzenie
kolejnego wystąpienia zadania po wykonaniu poprzedniego. Nic poza tym nie dzieje się samo
(np. nowe wystąpienia nie trafiają do „Na teraz”).

Koncepcje modułów **Już** i **Zaraz**, drzewko rodzajów sesji, zasady prywatności tych modułów oraz robocze hasła
są w **[pomysly-na-pozniej.md](pomysly-na-pozniej.md)** (backlog, nie zlecenie implementacji).

**Zasada nadrzędna dla kolejności:** ważne lub poufne informacje trafiają do aplikacji dopiero po etapie 2 (kopie)
oraz, w przypadku danych poufnych, po etapie 5 (szyfrowanie). Synchronizacja rusza dopiero po etapie 5.

---

## 2. Odbiór poprawek 1A

Instrukcja testu: test-reczny-1A-poprawki.md. Po odbiorze następuje commit
(treść i ewentualne `Co-Authored-By` do uzgodnienia z użytkowniczką).

---

## 3. Eksport, import i kopie zapasowe

Cel: zanim w Teraz zamieszkają ważne informacje, użytkowniczka musi mieć sprawdzony sposób zrobienia kopii
i **odtworzenia** jej. Kopia, której nie da się odtworzyć, nie jest kopią.

**Stan (17.11.2026):** wersja 1 jest zaimplementowana. Format, walidację i limity opisuje [format-kopii.md](format-kopii.md).
Decyzje podjęte przy implementacji:
- nazwa pliku `teraz-backup-RRRR-MM-DD.json` (zamiast `teraz-kopia-…`), zgodnie z prośbą użytkowniczki,
- **import zastępujący** (decyzja użytkowniczki); łączący odłożony do synchronizacji,
- **nieznane pola są odrzucane**, a nie pomijane, żeby import nigdy po cichu nie gubił danych,
- limity: plik do 10 MB, do 50 000 przypomnień, do 1000 kategorii,
- kopia bezpieczeństwa przed importem jest **proponowana** w podglądzie („Najpierw eksportuj obecne dane”), a nie wymuszana.

Poniżej pierwotny plan etapu, zachowany jako opis założeń.

### Eksport

- Plik JSON w **udokumentowanym formacie** (opis w osobnym dokumencie `docs/format-kopii.md`, powstanie w tym etapie):
  ```json
  {
    "format": "teraz-backup",
    "formatVersion": 1,
    "exportedAt": "2026-11-20T18:05:00.000Z",
    "schemaVersion": 1,
    "reminders": [ … ],
    "categories": [ … ]
  }
  ```
- Eksport obejmuje **wszystkie** rekordy: aktywne, wykonane (historię) i usunięte (`deletedAt`), żeby kopia była pełna.
- Plik powstaje lokalnie (Blob + pobranie) i nie jest nigdzie wysyłany. Nazwa: `teraz-backup-2026-11-20.json`.
- **Ostrzeżenie w interfejsie i dokumentacji:** kopia nieszyfrowana to zwykły plik tekstowy, który przeczyta każdy,
  kto ma do niego dostęp (także usługi synchronizacji plików, np. OneDrive). **Nie jest bezpiecznym miejscem na dane poufne.**
  Szyfrowane kopie przyjdą w etapie bezpieczeństwa.

### Import

- Wybór pliku przez standardowe okno systemowe (`<input type="file">`). Bez dostępu do innych plików.
- **Walidacja przed jakąkolwiek zmianą bazy:**
  - poprawny JSON, `format` i `formatVersion` rozpoznane, rozsądny rozmiar pliku,
  - każdy rekord przechodzi `validateReminder` (UUID, daty, statusy),
  - unikalne identyfikatory,
  - nieznane pola są odrzucane albo pomijane, decyzja w projekcie etapu.
- **Podgląd przed zastosowaniem:** „Plik zawiera 42 przypomnienia, w tym 10 wykonanych. Zastosować?”
- **Wszystko albo nic:** import w jednej transakcji. Każdy błąd oznacza, że baza zostaje nietknięta, a komunikat mówi, co i gdzie jest nie tak.
- **Kopia bezpieczeństwa przed importem:** przed zastąpieniem danych aplikacja proponuje eksport bieżącego stanu.

### Import zastępujący a łączący (decyzja później)

| Tryb | Działanie | Ryzyko |
|---|---|---|
| **Zastępujący** | baza = zawartość pliku | utrata zmian nowszych niż kopia |
| **Łączący** | dopisanie brakujących rekordów; przy tym samym `id` zostaje nowszy (`updatedAt`) | zachowanie przy konfliktach trzeba dokładnie opisać |

Na start wystarczy jeden tryb. Propozycja: **zastępujący z obowiązkową kopią bieżącego stanu**, bo jest prostszy
i przewidywalny. Tryb łączący warto zaprojektować razem z synchronizacją, bo rozwiązuje ten sam problem.

### Testy

- Eksport, import do pustej bazy i porównanie: dane identyczne co do pola (**test odtworzenia kopii**).
- Uszkodzony JSON, obcy format, zła wersja, błędny rekord w środku pliku: baza nietknięta, czytelny komunikat.
- Duplikaty identyfikatorów są odrzucane.
- Instrukcja ręcznego testu odtworzenia: eksport, wyczyszczenie danych witryny, import, sprawdzenie.

---

## 4. Etap 1B: karteczki, szczegóły, „Na teraz”, Historia

### 4.1. Karteczki: otwieranie zamiast rozwijania (decyzja)

**Lista:**
- Kompaktowe karteczki o **przewidywalnej wysokości**.
- Widoczne: tytuł, termin i **najwyżej 2–3 linie** podglądu opisu (CSS `line-clamp`). Długa treść nie rozciąga karteczki.
- Dotknięcie lub kliknięcie karteczki **otwiera widok szczegółów**. Bez rozwijania długich opisów na liście.

**Widok szczegółów:**
- Pełny tytuł i opis, bez ucinania, wygodny do czytania długich wpisów.
- Docelowo: edycja, zmiana terminu, kopiowanie, oznaczenie jako wykonane, usunięcie.
- Łatwy powrót na listę z zachowaniem **pozycji przewijania i wybranego widoku**.
- Wygodny dla myszy, klawiatury i ekranu dotykowego.

**Propozycja techniczna:**
- Szczegóły jako osobny widok w tej samej stronie, z adresem w historii przeglądarki (np. `#/p/<id>`).
  Przycisk „Wstecz” przeglądarki i gest wstecz na Androidzie wracają wtedy na listę.
- Przed otwarciem zapamiętujemy przewinięcie i aktywny widok. Po powrocie odtwarzamy je i ustawiamy fokus z powrotem na tej samej karteczce.
- Bez nowych zależności i bez frameworka routingu.

### 4.2. Jak pogodzić otwieranie szczegółów z szybkim przekładaniem z 1A (propozycja)

Dziś dotknięcie wiersza rozwija pasek przekładania. Po zmianie dotknięcie karteczki otworzy szczegóły, a zmiana terminu
dostanie **osobną, wyraźnie widoczną akcję**:

```
  Odebrać paczkę z paczkomatu      [czw., 5 lis]  [⧉]
  Kod odbioru jest w SMS-ie od…

  [czw., 5 lis]  przycisk terminu → pasek przekładania z 1A
  [⧉]            kopiuj tytuł i opis
  druga linia    2–3 linie podglądu opisu
  reszta karteczki → widok szczegółów
```

- **Etykieta terminu na karteczce zostaje przyciskiem przekładania**: dotknięcie rozwija znany z 1A pasek
  (Dziś, Jutro, Za tydzień, +7 dni, Inna data, Bez terminu). Wygoda 1A zostaje: nadal dwa dotknięcia do przełożenia.
- Przy sprawie bez terminu ten przycisk ma postać „+ termin”, tak jak dziś.
- **Szczegóły** zawierają ten sam zestaw akcji przekładania.
- **Cele dotykowe** muszą być wyraźnie rozdzielone: przycisk terminu i ikona kopiowania mają co najmniej 44 × 44 px i odstęp, żeby nie trafić w szczegóły przypadkiem.
- **Dostępność:** karteczka nie jest jednym wielkim przyciskiem z zagnieżdżonymi przyciskami, bo to błąd dostępności.
  Tytuł jest właściwym przyciskiem „Otwórz szczegóły”, a jego obszar kliknięcia rozciągamy na karteczkę (wzorzec *stretched link*).
  Przycisk terminu i kopiowania to osobne, równorzędne elementy w kolejności Tab.

Do potwierdzenia przy odbiorze 1B.1: czy dotknięcie karteczki **poza** terminem i ikoną ma otwierać szczegóły (propozycja: tak).

### 4.3. Kopiowanie treści jednym kliknięciem (decyzja)

- Na każdej karteczce mała ikona **dwóch nakładających się karteczek** (własny, prosty kształt SVG, bez bibliotek ikon).
- Jedno kliknięcie kopiuje do schowka **pełny tytuł i opis**, także gdy na liście widać tylko podgląd. Bez otwierania szczegółów.
- Format: `tytuł`, a gdy opis istnieje, **znak nowej linii** i `opis` (decyzja użytkowniczki z 17.11.2026; wcześniej
  proponowano pustą linię). **Bez** dat, identyfikatorów i innych metadanych.
- Dyskretne potwierdzenie „Skopiowano” w istniejącym regionie komunikatów (`aria-live`). Przy błędzie: „Nie udało się skopiować”.
- Ikona ma opis dla czytników ekranu, np. „Kopiuj treść: Odebrać paczkę…”.
- Tylko po **świadomym działaniu** użytkowniczki. Aplikacja **nigdy** nie kopiuje automatycznie, **nie czyta** schowka
  i nie prosi o uprawnienie do jego odczytu. Używamy wyłącznie zapisu (`navigator.clipboard.writeText`), dostępnego
  w bezpiecznym kontekście (localhost, HTTPS) i po geście użytkownika.

**Uwaga o prywatności:** schowek jest wspólny dla całego systemu. Skopiowaną treść mogą odczytać inne programy,
historia schowka Windows (Win+V), synchronizacja schowka między urządzeniami w chmurze (jeśli jest włączona)
i niektóre klawiatury na Androidzie. Teraz nie ma na to wpływu. Opiszemy to w dokumentacji, a przy danych poufnych
warto wyłączyć historię i synchronizację schowka w systemie. Nie wprowadzamy automatycznego czyszczenia schowka,
bo wymagałoby to dalszych, niezamówionych operacji na nim.

### 4.4. „Na teraz”: mała lista wybranych spraw (decyzje potwierdzone)

- Do „Na teraz” trafiają **tylko ręcznie wybrane** przypomnienia.
- Kolejność ustala użytkowniczka, **niezależnie od terminów**.
- Sugerowana liczba to **około 5**, bez sztywnego limitu. Po przekroczeniu spokojna informacja, np. „Masz już 6 spraw na teraz”, bez blokady i bez czerwieni.
- Zaległe terminy **nie dodają się automatycznie**.
- Zdjęcie z „Na teraz” **nie usuwa** przypomnienia.
- Przypomnienie jest widoczne **także na liście ogólnej** i pozostaje **jednym rekordem**. Zmiana w jednym widoku jest od razu widoczna w drugim.
- Na liście ogólnej oznaczamy je **dyskretnym symbolem pinezki z etykietą „Na teraz”** (pinezka jako własny kształt SVG,
  nie emoji, żeby wyglądała tak samo na każdym systemie). **Nie używamy samej jedynki „¹”**, bo jest częścią logo T¹.
  W samej sekcji „Na teraz” pozycje mają zwykłą numerację 1, 2, 3, bez indeksów górnych.

**Model (zweryfikowany i zaimplementowany 18.11.2026, bez migracji):** pole `focusRank` istnieje w każdym rekordzie od
Etapu 0, jest walidowane (tekst albo `null`) i należy do formatu kopii. `null` oznacza, że sprawy nie ma w „Na teraz”.
Klucze z alfabetu `0–9A–Za–z`, porównywane zwykłym `<`, nie mogą kończyć się na `0` (np. `V`, `l`, `lV`).
Nowy klucz leży między sąsiadami (*fractional indexing*), więc przesunięcie zmienia jeden rekord.
Klucze nietypowe, np. `a0` z dawnych testów, powtórzone albo z obcymi znakami z importu, nie psują listy: przy następnej
zmianie cała lista dostaje nowe klucze w **jednej transakcji, z zachowaniem kolejności**. Remis kluczy rozstrzyga `id`.
Własny kod (`rankBetween`, `rebalanceRanks` w `model.js`), bez zależności. Indeks w bazie nie jest potrzebny,
bo kilka pozycji sortuje się w pamięci.

**Interfejs (zaimplementowany w 1B.5):**
- Przełącznik **„Na teraz · Wszystkie”** nad listą, z liczbą pozycji. Wybrany widok zapamiętuje przeglądarka
  (`localStorage`, wyłącznie jako wygoda; dane są w IndexedDB).
- **Pinezka** na każdej karteczce: dyskretna i półprzezroczysta, gdy sprawa nie jest wybrana, a wypełniona w kolorze akcentu,
  gdy jest w „Na teraz”. Jeden przycisk dodaje i zdejmuje. Ten sam przycisk jest na karteczkach w obu widokach.
- W „Na teraz” zwykła numeracja 1, 2, 3 (lista `<ol>`), bez indeksów górnych.
- **„Zmień kolejność”** włącza przy każdej karteczce przyciski „↑ Wyżej” i „↓ Niżej” (44 px, z pozycją w etykiecie dla czytnika).
  Fokus zostaje na przesuwanej sprawie, więc kolejne Entery przesuwają ją dalej. Poza tym trybem karteczki wyglądają zwyczajnie.
  Bez przeciągania i bez bibliotek. Przeciąganie można rozważyć później.
- „Cofnij” po dodaniu i po zdjęciu. Zdjęcie przywraca **to samo miejsce**, o ile sprawa nie została w międzyczasie przypięta ponownie.
- Powyżej 5 pozycji spokojna podpowiedź, bez blokady. Nowe przypomnienie dodane w widoku „Na teraz” trafia do „Wszystkie”,
  o czym informuje komunikat, i **nie** jest przypinane automatycznie.
- Szczegóły nie mają osobnego przycisku „Na teraz”. Przypinanie jest na karteczce, żeby nie mnożyć przycisków.

**Uwagi z odbioru ręcznego (20.11.2026):**
- Strzałki są zrozumiałe, ale użytkowniczka **wolałaby przeciąganie**. To kandydat na późniejsze usprawnienie
  (nie zlecenie): przeciąganie myszą i palcem bez bibliotek, z zachowaniem strzałek dla klawiatury i czytnika ekranu.
  Przed implementacją: mały prototyp na telefonie (dotyk, przewijanie listy podczas przeciągania), zgodnie z zasadą
  „najpierw sprawdzić zachowanie platformy, potem budować”.
- Pinezka jest wystarczająco dyskretna i łatwa do znalezienia. 8 sekund na „Cofnij” wystarcza.

### 4.5. Wykonane i osobny widok „Historia” (decyzje)

**Uwagi z odbioru ręcznego 1B.3 i 1B.4 (22.11.2026):**
- Wszystkie punkty zaliczone, także widok telefonu (drugi wiersz karteczki, trzy przyciski przełącznika, brak przewijania w bok).
- Użytkowniczka uważa przyciski za **niepotrzebnie duże** (obecnie 44 px wysokości). Kandydat na usprawnienie (nie zlecenie):
  mniejszy **wygląd** przycisków przy zachowaniu wygodnego **obszaru dotyku** (wzorzec z wielu aplikacji).
  Zalecenia: Apple 44 px, Android 48 dp, minimum WCAG 2.2 to 24 px. Przed zmianą: próba na Redmi Note 13 Pro.
- **Błąd zgłoszony 22.11.2026 i poprawiony:** wklejona długa notatka trafiła do tytułu i została **po cichu ucięta** do 500 znaków
  (atrybut `maxlength`). Pola tytułu i opisu (dodawanie i edycja) nie mają już `maxlength`; za długi tekst daje komunikat,
  a cały tekst zostaje w polu. Tego samego dnia wdrożona **sekcja K** ([pomysly-na-pozniej.md](pomysly-na-pozniej.md)): pole dodawania
  wielolinijkowe (Enter dodaje, Shift+Enter nowa linia), tytuł z pierwszej linii (ok. 80 znaków, granica słowa, „…”), przy uciętym
  tytule cały tekst w opisie i kopiowanie samego opisu. **Odebrane w Firefoksie na komputerze 22.11.2026** („działa bardzo dobrze”);
  zostaje sprawdzenie Shift+Enter na telefonie.

- Wykonanie **nie usuwa** przypomnienia: znika z list aktywnych („Na teraz” i ogólnej), ale zostaje w bazie.
- **Historia to osobny widok**, a nie sekcja pod listą, żeby nie zwiększać bałaganu na głównym ekranie.
  Wejście przez przełącznik widoków, np. „Lista · Historia”, który w 1B.5 rozszerzy się o „Na teraz”.
  *Zaimplementowane w 1B.4:* trzeci przycisk przełącznika **„Na teraz · Wszystkie · Historia”** z licznikami.
  W Historii formularz dodawania jest ukryty. Karteczka pokazuje tytuł, 2 linie opisu, „Wykonane: …” z datą i godziną,
  termin oraz przyciski „Przywróć” i kopiowanie. Szczegóły wykonanej sprawy też pokazują datę ukończenia.
  „Cofnij” przywrócenia odkłada sprawę z powrotem do Historii z **pierwotną** datą wykonania, o ile nic się w międzyczasie nie zmieniło.
  Wyszukiwanie obejmuje tytuł i opis, ignoruje wielkość liter i polskie znaki („zolw” znajduje „żółw”), a wszystkie słowa muszą wystąpić.
  Po wyjściu z Historii wyszukiwanie się czyści.
- Historia pokazuje: tytuł, opis, termin oraz **dokładną datę i godzinę ukończenia** (w czasie lokalnym, np. „wt., 17 lis 2026, 15:32”).
  Porządek: od najnowszych.
- **Przywrócenie** z historii zwraca sprawę do aktywnych, ale **nie** dodaje jej automatycznie do „Na teraz”.
- **„Cofnij” zaraz po wykonaniu** odtwarza poprzedni stan, **w tym miejsce w „Na teraz”**, ale tylko wtedy, gdy nic nowszego
  tego nie wyklucza. Mechanizm jest ten sam co w `applyUndo`: jeśli rekord zmienił się w międzyczasie, cofnięcie niczego nie nadpisuje.
  Przy kolizji pozycji (ktoś wstawił inną sprawę w to samo miejsce) wybieramy najbliższą wolną pozycję.
  *Zaimplementowane w 1B.3:* `completeReminder` i `reopenReminder` w `store.js`. Przy kolizji klucza przywracana sprawa
  trafia tuż za tę, która zajęła jej miejsce, a przy nietypowych kluczach lista dostaje nowe klucze w tej samej transakcji.
- **Ponowne wykonanie** zapisuje datę **ostatniego** ukończenia (`doneAt` jest nadpisywany). Pełny dziennik kolejnych
  wykonań odkładamy na później.
- **Zwykłe przypomnienie a seria cykliczna:** zasada powyżej dotyczy **zwykłych** przypomnień, które mają jeden rekord
  z ostatnią datą ukończenia. W **serii** (etap 4) każde wykonane wystąpienie to **osobny rekord historyczny**,
  więc historia wszystkich wykonań serii jest zachowana bez nadpisywania.
- **Wyszukiwanie w historii**: docelowo po tytule i opisie. Filtrowanie po datach może przyjść później.
- **Wykonanie i usunięcie to dwie różne operacje.** Usunięte nie trafia do Historii.

| Stan | `status` | `doneAt` | `deletedAt` | `focusRank` |
|---|---|---|---|---|
| aktywne | `"open"` | `null` | `null` | `null` lub pozycja |
| wykonane (Historia) | `"done"` | chwila ukończenia, ISO-8601 UTC | `null` | `null` |
| przywrócone z Historii | `"open"` | `null` | `null` | `null` |
| usunięte | bez zmian | bez zmian | chwila usunięcia | bez zmian (ukryte razem z rekordem) |

Zmiana względem pierwotnej propozycji: przy usunięciu **nie zerujemy** `focusRank` ani innych pól. Ustawiamy wyłącznie
`deletedAt`, więc „Cofnij” przywraca rekord dokładnie w poprzednim stanie. Widoki pomijają rekordy z `deletedAt`.

### 4.6. Usuwanie (zaimplementowane w 1B.2)

- „Usuń” w szczegółach ustawia `deletedAt` i wraca na listę, a „Cofnij” w komunikacie (8 s) przywraca rekord.
  Usuwanie jest miękkie, bo synchronizacja musi wiedzieć, że coś usunięto (tzw. *tombstone*).
- Bez okna potwierdzenia: ochroną jest „Cofnij”, a przycisk „Usuń” jest tylko w szczegółach (świadoma akcja).
- „Cofnij” działa tylko dla **tego samego** usunięcia (porównanie `deletedAt`), więc nie nadpisze późniejszych zmian.
- Usuniętego rekordu nie da się edytować ani przełożyć. Po zniknięciu komunikatu można go odzyskać tylko z kopii zapasowej,
  dopóki nie powstanie widok Historii lub kosza (decyzja na później).
- Treść usuniętego rekordu zostaje w bazie lokalnej do czasu fizycznego wyczyszczenia. **Trwałe wyczyszczenie** usuniętych
  (np. po 30 dniach albo ręcznie z widoku „Kosz”) to osobna decyzja. Musi uwzględnić synchronizację, żeby usunięty
  rekord nie „zmartwychwstał” z innego urządzenia.
- Nazewnictwo w interfejsie musi to odróżniać: „Usuń” (z możliwością cofnięcia) a ewentualne „Usuń trwale”.

### 4.7. Proponowany podział 1B na podetapy

Każdy podetap kończy się testami, odbiorem ręcznym i osobnym commitem. Nie zaczynamy następnego bez odbioru poprzedniego.

| Podetap | Zakres | Model / baza | Dlaczego w tej kolejności |
|---|---|---|---|
| **1B.1** ✅ zaimpl. | Kompaktowe karteczki (podgląd **2 linii**, tytuł najwyżej 2 linie), widok szczegółów (odczyt, adres `#/p/<id>`), powrót z zachowaniem przewinięcia i fokusu (także „Wstecz” przeglądarki), przycisk terminu jako wejście do przekładania (4.2), **kopiowanie** z listy i ze szczegółów | bez zmian | zmienia sposób pracy z listą, więc najpierw trzeba sprawdzić, czy jest wygodny |
| **1B.2** ✅ zaimpl. | Edycja tytułu i opisu w szczegółach (ostrzeżenie o niezapisanych zmianach, wykrywanie zmian z innej karty), pole opisu przy tworzeniu („+ opis”), usuwanie z „Cofnij” | bez migracji (`notes`, `deletedAt` istnieją); nowy limit opisu 20 000 znaków | bez edycji opisy nie mają skąd się wziąć |
| **1B.3** ✅ zaimpl. | Oznaczanie jako wykonane **kółkiem z lewej strony karteczki** (decyzja użytkowniczki 20.11.2026; na telefonie termin, pinezka i kopiowanie przechodzą do drugiego wiersza), „Cofnij” z powrotem na miejsce w „Na teraz”, znikanie z aktywnych. Wykonane są w bazie, ale **do czasu 1B.4 nie ma ich gdzie zobaczyć** (tylko „Cofnij” albo kopia zapasowa). | bez migracji (`status`, `doneAt` zweryfikowane) | mała, samodzielna zmiana |
| **1B.4** ✅ zaimpl. | Osobny widok **Historia**, przywracanie (z „Cofnij”), wyszukiwanie w historii (tytuł i opis) | **bez migracji** (zmiana planu, zob. sekcja 8) | wymaga 1B.3 |
| **1B.5** ✅ zaimpl. (przed 1B.3) | Lista **„Na teraz”**: dodawanie, zdejmowanie, kolejność, pinezka na liście ogólnej. „Cofnij” po *wykonaniu* (powrót na miejsce) dojdzie razem z 1B.3. | bez migracji (`focusRank` zweryfikowany) | przesunięty wcześniej na prośbę użytkowniczki; wykonane sprawy będą znikać z „Na teraz” (`focusList` już pomija `status = "done"`) |

Jeśli „Na teraz” ma być dostępne szybciej, 1B.5 można przesunąć przed 1B.3 lub 1B.4. Wtedy powrót na miejsce w „Na teraz”
po „Cofnij” wykonania dojdzie razem z 1B.3.

### 4.8. Testy 1B (zbiorczo)

- Karteczka ma tę samą wysokość niezależnie od długości opisu. Szczegóły pokazują pełną treść.
- Powrót ze szczegółów odtwarza przewinięcie, widok i fokus. Działa przycisk „Wstecz” przeglądarki.
- Kopiowanie: dokładny format tekstu, brak metadanych, komunikat, obsługa braku dostępu do schowka.
- Klucze pozycji „Na teraz”: wstawianie na początek, koniec, między sąsiadów i wielokrotnie w to samo miejsce.
- Trwałość kolejności po ponownym otwarciu bazy. Zdjęcie z listy pozostawia rekord. Zaległy termin nie trafia do „Na teraz” sam.
- Ten sam rekord w „Na teraz” i na liście ogólnej: zmiana terminu widoczna w obu.
- Wykonanie: `status`, `doneAt`, znika z aktywnych, zostaje w bazie po ponownym otwarciu.
- „Cofnij” wykonania przywraca status i miejsce w „Na teraz”, ale nie nadpisuje nowszej zmiany.
- Historia od najnowszych. Przywrócenie nie dodaje do „Na teraz”. Usunięte nie pojawia się w Historii.
- Migracja v1 → v2 zachowuje wszystkie rekordy.

---

## 5. Etap bezpieczeństwa: PIN, blokowanie, szyfrowanie

**Warunek wstępny:** przed implementacją powstaje **projekt techniczny i analiza zagrożeń** (osobny ADR).
Etap ma być zaprojektowany i przetestowany **przed** synchronizacją i przed przechowywaniem danych poufnych.
Nie projektujemy własnych algorytmów kryptograficznych.

### Zakres

- PIN do odblokowania widoku Teraz.
- Ręczne blokowanie aplikacji.
- Automatyczna blokada po bezczynności.
- **Rzeczywiste szyfrowanie** danych przechowywanych lokalnie.
- Bezpieczne zarządzanie kluczami.
- Zasady odzyskiwania dostępu i jasno opisane konsekwencje utraty hasła lub klucza.
- Szyfrowane kopie zapasowe.
- Migracja istniejących danych IndexedDB.

### PIN to nie szyfrowanie

- **Blokada ekranu (PIN)** ukrywa interfejs. Dane na dysku pozostają czytelne dla każdego, kto ma dostęp do profilu przeglądarki.
- **Szyfrowanie** sprawia, że dane na dysku są nieczytelne bez klucza.
- **Krótki PIN nie może być jedyną podstawą ochrony klucza szyfrującego.** 4–6 cyfr to najwyżej milion możliwości.
  Kto skopiuje zaszyfrowaną bazę, sprawdzi je wszystkie w krótkim czasie, bo ograniczenie liczby prób w aplikacji
  nie działa poza nią. Do analizy w projekcie:
  - **Hasło (passphrase)** do szyfrowania plus krótki PIN wyłącznie do szybkiego odblokowania ekranu w trakcie sesji.
  - Na **Androidzie**: klucz chroniony sprzętowo (Android Keystore przez powłokę Capacitor), gdzie limit prób PIN-u
    egzekwuje sprzęt, a nie aplikacja.
  - W przeglądarce nie ma odpowiednika sprzętowego limitu prób. To ograniczenie trzeba nazwać wprost.

### Standardowe mechanizmy do rozważenia (Web Crypto API)

| Element | Kandydat | Uwagi i ograniczenia |
|---|---|---|
| Szyfrowanie danych | **AES-GCM** 256 bit, losowy 96-bitowy IV dla każdego zapisu | IV nie może się powtórzyć z tym samym kluczem |
| Klucz danych | losowy klucz (DEK), **opakowany** kluczem z hasła (KEK) | zmiana hasła = ponowne opakowanie DEK, bez ponownego szyfrowania wszystkich danych |
| Klucz z hasła | **PBKDF2-SHA-256** z dużą liczbą iteracji (dostępny w Web Crypto) | PBKDF2 jest słabszy wobec ataków GPU niż Argon2id. Argon2id nie ma w Web Crypto, więc wymagałby zależności (WASM), do oceny jako osobna decyzja. |
| Przechowywanie klucza w sesji | `CryptoKey` z `extractable: false` | chroni przed odczytem surowego klucza przez skrypt, ale nie przed atakiem wewnątrz strony (XSS, złośliwe rozszerzenie) |

### Zagrożenia do analizy (m.in.)

- Kradzież lub skopiowanie profilu przeglądarki i plików IndexedDB.
- Inne osoby z dostępem do odblokowanego komputera lub telefonu.
- Złośliwe rozszerzenia przeglądarki i XSS (dlatego zostaje restrykcyjne CSP i `textContent`).
- Pozostałości danych jawnych po migracji: przeglądarka może przechowywać stare kopie w plikach bazy aż do ich kompaktowania.
  Nie możemy obiecać fizycznego wymazania z dysku.
- Metadane, które mogą zostać jawne (np. `id`, `updatedAt` potrzebne do synchronizacji): decyzja, co ujawniamy.
- Wyszukiwanie po zaszyfrowaniu: indeksy IndexedDB na treści przestają działać, więc wyszukiwanie odbywa się w pamięci po odszyfrowaniu.
- Synchronizacja: serwer (np. HP) powinien widzieć wyłącznie szyfrogramy (szyfrowanie end-to-end). To wpływa na wybór z ADR 0003.
- Android: inny model przechowywania i kluczy niż przeglądarka.

### Odzyskiwanie dostępu

- **Nie ma tylnych drzwi.** Utrata hasła bez kodu odzyskiwania oznacza **nieodwracalną utratę danych**. Interfejs musi to powiedzieć jasno, przed włączeniem szyfrowania.
- Do decyzji: jednorazowy **kod odzyskiwania** do wydrukowania lub zapisania offline.
- Szyfrowana kopia zapasowa jest odtwarzalna tylko hasłem użytym przy jej tworzeniu (albo kodem odzyskiwania).

### Migracja danych

Kolejne kroki: odczyt jawnych rekordów, zaszyfrowanie, zapis nowej wersji schematu, **weryfikacja odczytu**, dopiero potem usunięcie
jawnych danych. Przed migracją obowiązkowy eksport kopii. Migracja musi być odporna na przerwanie, np. zamknięcie karty w trakcie.

---

## 6. Android i synchronizacja

Bez zmian względem ADR 0001 (powłoka Capacitor) i ADR 0003 (kierunek: CouchDB/PouchDB, decyzja po prototypie).
Nowe zależności: synchronizacja dopiero **po** etapie bezpieczeństwa, a wybór mechanizmu musi uwzględnić szyfrowanie end-to-end
(serwer nie może scalać zaszyfrowanych pól, więc rozwiązywanie konfliktów odbywa się na urządzeniach).

---

## 7. „Zaraz” (późniejsza, osobna pozycja)

Dobrowolnie uruchamiany licznik sesji pracy z przypomnieniami o przerwach. Bez monitorowania aktywności urządzeń,
bez statystyk produktywności. Szczegóły zaprojektujemy, gdy przyjdzie jego kolej.

Zatwierdzone założenia Zaraz i pokrewnego modułu Już (pomiar czasu sesji, drzewko rodzajów zajęć)
są zebrane w [pomysly-na-pozniej.md](pomysly-na-pozniej.md).

---

## 8. Przyszłe zmiany modelu danych i migracje (zbiorczo)

| Kiedy | Zmiana | Migracja |
|---|---|---|
| Eksport/import ✅ | format pliku `teraz-backup` w wersji 1, niezależny od `schemaVersion` | brak zmian w bazie |
| 1B.1–1B.3 | wykorzystanie istniejących pól `notes`, `deletedAt`, `status`, `doneAt` | brak |
| 1B.4 ✅ | **Bez indeksu `byDoneAt` i bez migracji** (decyzja z 20.11.2026, zmiana względem pierwotnego planu). Aplikacja przy starcie i tak wczytuje wszystkie rekordy do pamięci, a sortowanie i wyszukiwanie Historii odbywają się w pamięci, więc indeks nie byłby używany. Migracja to dodatkowe ryzyko dla danych bez korzyści. Indeks dodamy, gdy pomiar pokaże, że duża historia spowalnia start. | brak |
| 1B.5 ✅ | wykorzystanie istniejącego `focusRank` (zweryfikowane: pole, walidacja i kopie bez zmian) | brak |
| „Cofnij” wykonania | poprzednia pozycja „Na teraz” pamiętana w pamięci operacji cofania, nie w bazie | brak |
| Później | dziennik wszystkich wykonań (osobny magazyn `completions`) | nowa wersja bazy |
| Zadania cykliczne | kolekcja **serii** (reguła, data początkowa, dzień harmonogramu, stan) i **powiązanie wystąpień z serią** (wystąpienia to zwykłe przypomnienia z odnośnikiem do serii); **aktualizacja formatu kopii** (`formatVersion` 2), żeby eksport zawierał serie i powiązania | **nowa wersja bazy** i migracja (nowe pole odnośnika w rekordzie oznacza kolejny `schemaVersion`); import plików w formacie 1 nadal obsługiwany |
| Bezpieczeństwo | rekordy jako `{id, …jawne metadane, iv, ciphertext}`, opakowany klucz w magazynie `meta`, ustawienia blokady | **duża migracja** z weryfikacją, kolejny `schemaVersion` (po zadaniach cyklicznych) |
| Synchronizacja | metadane synchronizacji obok danych (`_sync` albo magazyn `changes`, ADR 0002) | nowa wersja bazy |

**Uwaga do ADR 0002:** wcześniejsza sugestia, by powtarzalność zapisać jako pole `repeat` w terminie (`due`),
**wymaga ponownego rozpatrzenia** przy projektowaniu modelu serii. Koncepcja z sekcji H w
[pomysly-na-pozniej.md](pomysly-na-pozniej.md) skłania się ku osobnej kolekcji serii. ADR 0002 zostaje na razie bez zmian.

---

## 9. Otwarte pytania (nie trzeba ich rozstrzygać teraz)

1. ~~**Import:** tryb zastępujący na start, łączący później? Jak traktować nieznane pola w pliku?~~
   Rozstrzygnięte: zastępujący; nieznane pola odrzucane ([format-kopii.md](format-kopii.md)).
2. **Karteczki:** czy dotknięcie poza przyciskiem terminu i ikoną kopiowania otwiera szczegóły (propozycja: tak)? Ile linii podglądu: 2 czy 3?
3. **Kopiowanie:** czy w szczegółach kopiować też fragmenty (zaznaczenie zwykłym tekstem wystarczy)?
4. **Przełącznik widoków:** zakładki „Na teraz · Lista · Historia” na górze czy na dole ekranu (wygoda kciuka na telefonie)?
5. **Usuwanie trwałe:** po jakim czasie i gdzie (widok „Kosz”)? Jak to pogodzić z synchronizacją?
6. **Historia:** czy przywrócona sprawa zachowuje stary termin, czy pytamy o nowy (propozycja: zachowuje, przełożyć można jednym dotknięciem)?
7. **Bezpieczeństwo:** hasło + PIN czy samo hasło? Kod odzyskiwania? Czy PBKDF2 wystarczy, czy warto rozważyć Argon2id jako zależność?
8. **Bezpieczeństwo:** które metadane mogą pozostać jawne?
9. **Na teraz:** czy po przekroczeniu około 5 pozycji pokazywać informację za każdym razem, czy tylko raz?
10. **„Zaraz”:** czy licznik ma się wiązać z konkretnym przypomnieniem z „Na teraz”?
