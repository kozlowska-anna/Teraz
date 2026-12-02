# Projekt: synchronizacja (etap 6B)

- Status: **krok 0 (próba) zakończony 28.11.2026; decyzje D1–D3 przyjęte 28.11.2026** („wszystko ok”) — sekcja
  „Decyzje” niżej. Przed wdrożeniem; bez przeglądu Codex.
- Dotyczy: [ADR 0003](adr/0003-synchronizacja-kierunek.md) (CouchDB + PouchDB, serwer na laptopie),
  [ADR 0004](adr/0004-bezpieczenstwo.md) (szyfrowanie), [projekt-android.md](projekt-android.md), [plan.md](plan.md), etap 6.
- Decyzja użytkowniczki (26.11.2026): **próba najpierw na Dellu z Windows** (ten komputer — prościej),
  **docelowo serwer na HP z Ubuntu** (ADR 0003).

## Sprawy, które trzeba rozstrzygnąć przed budową (o nie nikt nie pytał)

1. **Wspólny klucz urządzeń.** Dziś komputer i telefon mają **różne klucze danych** (każde urządzenie włączyło
   szyfrowanie osobno, każde ma własny kod odzyskiwania). Synchronizowane szyfrogramy muszą dać się odczytać na obu,
   więc urządzenia muszą mieć **ten sam klucz**. Potrzebne „parowanie”: jedno urządzenie przejmuje pęk kluczy
   drugiego (np. z zaszyfrowanej kopii — w kroku 4 odłożone „do synchronizacji”, projekt-zaszyfrowane-kopie.md, D5)
   albo przez jednorazowy kod. Skutek: jedno hasło i jeden kod odzyskiwania dla wszystkich urządzeń.
2. **Co widzi serwer.** W bazie lokalnej struktura (terminy, stany, powtarzanie) jest jawna (ADR 0004). Na serwerze
   — który stoi w sieci i robi kopie — rozsądniej, żeby widział **tylko szyfrogramy całych rekordów** (identyfikator,
   wersja, rozmiar). Konflikty rozwiązują wtedy urządzenia, nie serwer.
3. **Telefon ↔ laptop wymaga HTTPS.** Aplikacja na telefonie działa pod `https://localhost`; przeglądarka (WebView)
   blokuje zwykłe `http://` do innego komputera (mixed content), a Android domyślnie blokuje ruch bez szyfrowania.
   Rozwiązanie bez otwierania portów do internetu: **Tailscale** (prywatna sieć, HTTPS z certyfikatem, działa też
   poza domem). Aplikacja odzyska uprawnienie INTERNET (6A celowo go nie ma).

## Krok 0: próba (Dell, Windows)

| # | Co sprawdzamy | Jak |
|---|---|---|
| 0.1 | CouchDB jako usługa Windows: start z systemem, tylko `127.0.0.1`, osobne konto do jednej bazy | instalator MSI, panel Fauxton |
| 0.2 | Replikacja PouchDB ↔ CouchDB dwóch „urządzeń” (dwie przeglądarki na tym komputerze) | strona próby z PouchDB (plik w repo, przypięta wersja, bez CDN) |
| 0.3 | Praca offline: zmiany przy wyłączonym serwerze, potem dosynchronizowanie | zatrzymanie usługi CouchDB |
| 0.4 | Konflikt: ta sama sprawa zmieniona na obu „urządzeniach” offline | czy obie wersje są zachowane i widoczne |
| 0.5 | Rekordy jako szyfrogram (punkt 2): co faktycznie widać w Fauxton | podgląd dokumentów na serwerze |
| 0.6 | (osobno, później) telefon ↔ Dell przez Tailscale i HTTPS | po 0.1–0.5 |

Wyniki → sekcja „Wyniki kroku 0”; dopiero potem decyzje 1–3 i projekt właściwy.

## Wyniki kroku 0

### Stan na 26.11.2026 (przerwane, ciąg dalszy następnego dnia)

- **0.1 częściowo:** CouchDB **3.5.3** zainstalowany z MSI jako usługa Windows „Apache CouchDB” (start automatyczny),
  słucha **tylko na 127.0.0.1:5984**, bez logowania odpowiada 401. Baza `teraz-proba`, konto `teraz-proba` (członek
  bazy), CORS dla `http://localhost:8179`. Logowanie kontem sprawdzone przez `_session`.
- **Pułapki instalacji (ważne dla HP):**
  1. Instalator **nie utworzył baz systemowych** `_users` i `_replicator` — konto zapisane w Fauxton trafiło
     do złej bazy (z jawnym hasłem, usunięte). Bazy utworzone ręcznie (PUT jako administrator).
  2. Po utworzeniu `_users` serwer nadal odrzucał konto (401) **do restartu usługi** — CouchDB nie podjął bazy
     kont utworzonej po starcie.
  3. Pole „cookie” w instalatorze to klucz łączenia serwerów w klaster — przy jednym serwerze bez znaczenia.
- Strona próbna: `sync-probe/` (PouchDB 9.0.0 w repozytorium, Apache-2.0, SHA-256
  `17ED174BF4D3230E7BD0FD13A0EB92163F68AC0FA38A71946662BD45B58D8FCB`); serwowana `scripts/serve.ps1 -Port 8179`.
  Poprawka po pierwszej próbie: jawne sprawdzenie loginu (wcześniej złe hasło wyglądało na połączenie).

### Wyniki 28.11.2026 — diagnostyka w dwóch torach (na prośbę użytkowniczki)

Zasada: komunikacja (A) osobno od synchronizacji danych (B); bez publicznych portów, DMZ, wyłączania zapór i zmian
w routerze. Cały krok 0.1–0.5 działa na jednym komputerze (127.0.0.1) — sieć domowa (router LTE, możliwy CGNAT,
AP Isolation) nie ma na niego wpływu.

**Tor A — komunikacja: zaliczony.**
- A1 proces: usługa wstaje sama po restarcie Windows (start 13 s po uruchomieniu systemu); słucha tylko na
  `127.0.0.1:5984`. Wcześniejsze „zatrzymana” = zatrzymana ręcznie przy próbie, bez restartu od tamtej pory.
- A2 połączenie: `/` → 200, baza bez logowania → 401.
- A3 CORS: zapytanie wstępne z `http://localhost:8179` → 204, zgoda tylko dla tego adresu i nagłówka `authorization`.

**Tor B — synchronizacja danych: zaliczony.**
- B1 logowanie i dostęp: po naprawach (niżej) konto `teraz-proba` łączy się z bazą.
- B2 replikacja: oba „urządzenia” mają te same 9 spraw.
- B3 praca offline: sprawa dodana przy zatrzymanym serwerze dotarła po jego uruchomieniu. Dodatkowo: sprawy z 26.11
  (utworzone, gdy synchronizacja nie działała) przeleżały 2 dni lokalnie i dziś trafiły na serwer i do drugiego urządzenia.
- B4 konflikt: oba urządzenia pokazują **tego samego zwycięzcę**, przegrana wersja **zachowana i widoczna** — nic nie ginie.
- B5 serwer widzi tylko `_id`, `_rev`, `v`, `iv`, `ct` (szyfrogram), bez treści.

**Kolejne pułapki z 28.11 (ważne dla HP):**
4. **Nowa baza w CouchDB 3 jest domyślnie zamknięta** dla zwykłych kont (`members: roles ["_admin"]`); wpis członka
   w Fauxton się nie zapisał. Ustawione poleceniem: `members.names = ["teraz-proba"]`, bez ról i bez uprawnień
   administratora (najmniejsze uprawnienia).
5. **Blokada konta po kilku błędnych hasłach** (`Account is temporarily locked…`) — wbudowana ochrona przed
   zgadywaniem; mija po kilku minutach. Hasła trzymać w menedżerze haseł i wklejać, nie wpisywać z pamięci.

**Znalezisko do projektu:** serwer nie widzi treści, ale widzi `_id`. W próbie zawiera czas i literę urządzenia;
w Teraz identyfikatory to **UUIDv7 z czasem utworzenia** — serwer poznałby, kiedy powstawały sprawy. Do decyzji:
osobne losowe identyfikatory na serwerze (mapowanie po stronie urządzeń) albo świadoma akceptacja.

### Wyniki 0.6 (28.11.2026): telefon ↔ Dell przez Tailscale — zaliczone

**Tor A — komunikacja.**
- Tailscale na Dellu (konto Windows `<konto użytkowniczki>`), to samo konto Tailscale co na telefonie; MagicDNS włączony, HTTPS
  Certificates włączone przez użytkowniczkę. Nazwa Della w sieci: `komputer` (bez imienia — trafia do publicznego
  rejestru certyfikatów CT). Uwaga na przyszłość: HP nazywa się `<imię>-hp` — zmienić przed włączeniem HTTPS na HP.
- `tailscale ping` Dell → telefon: pierwsze odpowiedzi przez przekaźnik Warszawa (86–111 ms), potem **bezpośrednio
  (12 ms)** — w domu ruch nie idzie przez internet. `netcheck`: operator zmienia odwzorowanie portów (typowe dla
  CGNAT) — poza domem spodziewany przekaźnik (działa, zaszyfrowane, wolniej).
- **CouchDB nadal tylko na 127.0.0.1.** Most: `tailscale serve --bg http://127.0.0.1:5984` → HTTPS wyłącznie w sieci
  Tailscale (bez `funnel`, bez portów w routerze, bez zmian zapory). Telefon (Chrome): `{"couchdb":"Welcome"…}`
  z poprawnym certyfikatem.

**Tor B — synchronizacja.**
- Strona próbna z telefonu pod tym samym adresem HTTPS (`/sync-probe/`), więc bez CORS. Telefon widzi te same sprawy
  co Dell; sprawa z Della pojawia się na telefonie **od razu, na żywo**. Sprawa z telefonu na Dellu pojawiła się po
  odświeżeniu — przyczyna: strona na Dellu nie była połączona („Połącz” nie kliknięte), nie błąd synchronizacji.
  **Potwierdzone:** po połączeniu obu stron zmiany przechodzą na żywo w obie strony, bez odświeżania.

**Pułapki 0.6:**
6. `scripts/serve.ps1` (HttpListener) przyjmuje tylko nazwę `localhost` — przez proxy Tailscale dawał **400 Bad Request**.
   Rozwiązanie: `sync-probe/serve.mjs` (Node) na `127.0.0.1:8180`, tylko pliki z `sync-probe/`, bez sprawdzania nazwy;
   proxy `tailscale serve --bg --set-path /sync-probe http://127.0.0.1:8180`.
7. **Dwa konta Windows:** Tailscale przyjmuje polecenia tylko od konta, które go uruchomiło (`<konto użytkowniczki>`), a usługi
   (`Stop/Start-Service`) wymagają okna administratora (`<konto administratora>`). Podawanie folderu przez `tailscale serve` wymaga
   administratora Windows → niemożliwe z `<konto użytkowniczki>`; stąd proxy do serwera Node zamiast folderu (bez podnoszenia uprawnień).

**Do rozważenia (najmniejsze uprawnienia):** w sieci Tailscale jest też HP — dostęp do adresu CouchDB ma każde urządzenie
w sieci (bazę chroni hasło). Reguły dostępu Tailscale mogą zawęzić to np. do telefonu i HP — decyzja użytkowniczki.

**Zostaje:** decyzje 1–3 (wspólny klucz, co widzi serwer — w tym identyfikatory, HTTPS i uprawnienie INTERNET
w aplikacji) i projekt właściwy; serwer docelowy na HP.

## Decyzje (przyjęte 28.11.2026)

### D1. Wspólny klucz: dołączanie urządzenia z zaszyfrowanej kopii

- Urządzenie dołączane importuje zaszyfrowaną kopię (format 3) z urządzenia głównego i **przejmuje jego pęk kluczy**
  (hasło urządzenia głównego) zamiast zakładać własny. Odłożone w kroku 4 („przejęcie pęku z pliku”, D5) wraca tutaj.
- Skutek: **jedno hasło i jeden kod odzyskiwania** dla wszystkich urządzeń. Kod odzyskiwania telefonu z 26.11 przestaje
  obowiązywać — obowiązuje kod komputera. PIN i ustawienia blokady zostają osobne na każdym urządzeniu.
- Pęk kluczy (wyłącznie opakowany klucz, sole, parametry — nigdy hasło ani kod) jest synchronizowany jako osobny
  dokument: zmiana hasła / nowy kod (wymiana klucza, krok 4e) dociera do pozostałych urządzeń, które po jej odebraniu
  proszą o nowe hasło. Serwer dostaje to samo, co już jest w zaszyfrowanych kopiach (np. w chmurze).
- Odrzucone na start: parowanie kodem QR / jednorazowym kodem (więcej kryptografii i interfejsu, ten sam efekt).

### D2. Serwer widzi tylko „zaklejone koperty”

- **Cały rekord zaszyfrowany** (treść i struktura: terminy, stan, powtarzanie, serie, kategorie) — jak w próbie.
- **`_id` na serwerze bez czasu utworzenia:** skrót HMAC identyfikatora liczony osobnym kluczem z pęku (każde
  urządzenie liczy sam — bez tabeli przekładającej). Prawdziwy UUIDv7 jest tylko w szyfrogramie.
- Nie da się ukryć (zapisać w modelu zagrożeń): liczby rekordów, przybliżonych rozmiarów, chwil nadejścia zmian.
- **Konflikty:** urządzenie pokazuje automatycznie **nowszą** wersję, **zachowuje drugą** i oznacza sprawę;
  wybór należy do użytkowniczki (nadrzędność decyzji człowieka). Nic nie ginie po cichu.

### D3. Połączenie i uprawnienia

- **Uprawnienie INTERNET w aplikacji na Androidzie dopiero z synchronizacją**; łączność wyłącznie z adresem wpisanym
  w ustawieniach (serwer `*.ts.net`), tylko HTTPS, ruch nieszyfrowany zablokowany.
- **Osobne konto CouchDB na każde urządzenie** (np. `teraz-telefon`, `teraz-dell`), członek wyłącznie bazy Teraz;
  zgubione urządzenie = wyłączenie jego konta.
- **Reguły dostępu Tailscale:** adres serwera Teraz tylko z urządzeń synchronizujących Teraz (przy serwerze na HP).
- **Serwer docelowy na HP** (ADR 0003), z pułapkami 1–7 z kroku 0; Dell zostaje poligonem.

## Kroki (propozycja; każdy z testami, odbiorem i osobnym zapisem)

- **6B.1 — dołączanie urządzenia** — ✅ **odebrane 28.11.2026 na telefonie** (Teraz 0.1.2, prawdziwe dane, test-reczny-dolaczanie.md); kod: `store.adoptBackup` (hasło urządzenia, jeśli ma szyfrowanie; dane, pęk z kopii i blokada w jednej transakcji; PIN i ustawienia blokady zostają), w podglądzie zaszyfrowanej kopii przycisk „Dołącz to urządzenie do klucza z kopii…”; `tests/adopt.test.js` (6), razem 347/347; test mutacyjny i przebieg w przeglądarce. Pierwotny opis: import kopii z przejęciem pęku (ostrzeżenie: dane urządzenia zastąpione danymi
  z kopii; własny klucz i kod urządzenia przestają działać). Odbiór: telefon dołączony do klucza komputera.
- **6B.2 — koperty** — ✅ kod 28.11.2026 (`app/src/envelope.js`, `tests/envelope.test.js` — 7 testów, razem 354/354; test mutacyjny). Bez interfejsu — odbiór razem z 6B.3. Szczegóły w sekcji „6B.2: koperty — projekt techniczny” niżej. Pierwotny opis: format rekordu na serwerze (`_id` = HMAC, szyfrogram całego rekordu), osobny klucz do HMAC
  w pęku (wersja pęku 2), dokument pęku; testy jak przy formacie 3 (AAD, uszkodzenia, podmiany).
- **6B.3 — synchronizacja w magazynie:** silnik replikacji (PouchDB jako lokalna kolejka kopert obok obecnej bazy —
  do potwierdzenia w projekcie technicznym), odbiór zmian przychodzących, praca offline, wymiana klucza (4e) między
  urządzeniami.
- **6B.4 — konflikty w interfejsie:** znacznik przy sprawie, porównanie wersji, wybór. Podzielone: **6B.4a** ✅ mechanizm (28.11.2026), **6B.4b** ✅ ekran (28.11.2026; sekcje „6B.4 — konflikty: podział” i „6B.4b”).
- **6B.5 — ustawienia połączenia:** adres serwera, konto urządzenia (hasło w aplikacji, jak hasło do danych —
  nigdy w kopii jawnej), stan synchronizacji; uprawnienie INTERNET w wersji Androida z synchronizacją.
- **6B.6 — serwer na HP:** instalacja (pułapki z kroku 0), konta urządzeń, `tailscale serve`, reguły dostępu,
  neutralna nazwa hosta przed HTTPS.

Potem: przegląd Codex, odbiór ręczny na danych testowych, dopiero wtedy prawdziwe dane.

### ❓ Do rozstrzygnięcia w projekcie technicznym

1. Silnik: PouchDB jako kolejka kopert obok obecnej bazy IndexedDB czy własna replikacja przez API CouchDB
   (`_changes`, `_bulk_docs`).
2. Co z historią wersji na serwerze (CouchDB trzyma stare rewizje do kompaktowania) — kompaktowanie i jego częstość.
3. Usuwanie na zawsze (tombstone) a „Kosz” w Teraz (plan, sekcja 4).

## 6B.2: koperty — projekt techniczny (28.11.2026)

Moduł `app/src/envelope.js` (czyste funkcje, Web Crypto). Dokument na serwerze: `{_id, v, iv, ct}`.

- **`_id`** = pierwsze 128 bitów HMAC-SHA256(klucz identyfikatorów, `typ:id`), szesnastkowo. Serwer nie widzi
  identyfikatora (UUIDv7 z czasem utworzenia) ani typu rekordu (przypomnienie / kategoria / seria).
- **`ct`** = AES-GCM(klucz danych, JSON `{t: typ, r: rekord}` dopełniony spacjami do wielokrotności 256 B),
  AAD = `teraz:koperta:v1:` + `_id`. Wyrównanie ukrywa dokładną długość treści; AAD wiąże treść z kopertą.
- **Otwieranie** sprawdza kształt (tylko znane pola, wersja), AAD, typ i **zgodność `_id` z identyfikatorem rekordu
  w środku** — koperta nie może udawać innego rekordu. Pełną walidację rekordu robi magazyn przy zapisie (6B.3).
- **Klucz identyfikatorów jest wyprowadzany, nie przechowywany:** AES-GCM(klucz danych, IV = 12 zer, stały napis),
  pierwsze 32 bajty → klucz HMAC. Deterministyczne dla tego samego klucza danych, więc każde urządzenie ze wspólnym
  kluczem (6B.1) liczy go samo, bez zmiany pęku kluczy i bez przesyłania czegokolwiek. Uzasadnienie: klucz danych
  w przeglądarce jest nie do wyciągnięcia i ma tylko użycia encrypt/decrypt (nie da się z niego wprost wyprowadzić
  klucza HKDF); AES-GCM na stałym IV to strumień AES-CTR na stałym liczniku, czyli AES jako funkcja pseudolosowa.
  Ten jeden szyfrogram nie jest nigdzie zapisywany; zwykłe szyfrowanie używa losowych IV (zderzenie z zerowym IV
  pomijalne). **⚠ Nietypowy zabieg — do oceny w przeglądzie Codex.**
- **Wymiana klucza (4e)** zmienia klucz danych → zmienia wszystkie `_id`: po wymianie zawartość serwera jest wysyłana
  na nowo, a stare koperty usuwane (do zaprojektowania w 6B.3).
- **Dokument pęku kluczy:** stały `_id` `teraz-pek-kluczy`, treść `{keyId, keyring}` jak w zaszyfrowanej kopii
  (opakowany klucz, sole, parametry — bez hasła i kodu).
- Widoczne dla serwera (model zagrożeń): liczba kopert, rozmiar w krokach po 256 B, chwile zmian, liczba wersji
  (`_rev`).

## 6B.3: synchronizacja w aplikacji — projekt techniczny (przyjęty 28.11.2026)

1. **Magazyn Teraz zostaje źródłem prawdy.** Osobny moduł `app/src/sync.js` z lokalną bazą PouchDB, która trzyma
   wyłącznie koperty (6B.2); PouchDB replikuje je z serwerem. Synchronizację da się wyłączyć bez ruszania danych.
2. **Wysyłanie:** po zapisie moduł porównuje skrót (SHA-256) każdego rekordu z ostatnio wysłanym i pakuje do kopert
   tylko zmienione. Stan (skróty, numer ostatniej zmiany) w dokumencie `_local` bazy kopert — nie jest replikowany.
3. **Odbieranie:** osobna operacja magazynu „zastosuj zmiany z synchronizacji” — te same reguły co import (poprawność,
   serie, jedno otwarte wystąpienie na serię), szyfrowanie kluczem urządzenia, zapis tylko gdy lokalnie sprawa nie
   zmieniła się od ostatniej synchronizacji; inaczej konflikt.
4. **Konflikty (D2):** pokazywana nowsza wersja, druga zachowana na liście konfliktów; wybór użytkowniczki — interfejs w 6B.4.
5. **Zabezpieczenia przed pomieszaniem kluczy:** synchronizacja tylko przy włączonym szyfrowaniu; przed wymianą
   porównanie klucza urządzenia z dokumentem pęku kluczy — inny klucz zatrzymuje synchronizację (prowadzi do 6B.1).
6. **Wymiana klucza (4e):** urządzenie, które ją zrobiło, przepakowuje wszystko w nowe koperty i usuwa stare; pozostałe
   widzą nowy pęk, wstrzymują synchronizację, proszą o nowe hasło i pobierają wszystko od nowa.
7. **Usuwanie:** zwykłe usunięcie jest miękkie (`deletedAt`) i przechodzi jak każda zmiana. Rekord znikający całkiem
   (import, dołączanie — zastępują dane) wysyłany jako zaszyfrowany znacznik usunięcia w kopercie (typ i identyfikator
   zostają ukryte, w odróżnieniu od jawnego `_deleted`).

Kroki: **6B.3a** silnik (lokalna baza kopert, wysyłanie, odbieranie; testy bez serwera — dwie lokalne bazy PouchDB
replikują się w przeglądarce), **6B.3b** stosowanie zmian w magazynie i konflikty, **6B.3c** wymiana klucza między
urządzeniami; potem 6B.4, 6B.5 i przegląd Codex całości.

### 6B.3a — silnik: ✅ kod 28.11.2026

`app/src/sync.js` (PouchDB 9.0.0 w `app/vendor/`), `tests/sync-engine.test.js` — 8 testów bez sieci (komputer,
telefon i serwer jako trzy lokalne bazy PouchDB), razem 362/362 w trzech kolejnych przebiegach.

- Wysyłanie tylko zmienionych rekordów (skrót SHA-256 kanonicznego JSON), brak echa po stronie odbiorcy,
  zaszyfrowany znacznik usunięcia zamiast jawnego `_deleted`, konflikty z obiema wersjami, ten sam zwycięzca na obu
  urządzeniach, serwer bez treści i identyfikatorów, stan lokalny (`_local`) poza replikacją.
- **Błąd znaleziony testem (naprawiony przed zapisem):** urządzenie z obcym kluczem zapisywało swój pęk kluczy,
  zanim zobaczyło serwer; po replikacji powstawał konflikt dwóch pęków i — zależnie od tego, którą wersję CouchDB
  wybrał na zwycięską — niezgodność nie była wykrywana, a obcy pęk trafiał na serwer. Ujawnił go niestabilny test
  (czerwony przy niezwiązanym teście kontrolnym). Poprawka: **najpierw pobranie, potem sprawdzenie pęku, dopiero
  potem wysłanie**; sprawdzane są **wszystkie wersje** pęku (także przegrane w konflikcie). Nowy test: obce
  urządzenie zapisuje offline, potem łączy się trzy razy — zawsze wstrzymane, serwer bez obcej wersji pęku i kopert.
- Test kontrolny: bez pomijania echa — czerwony.

### 6B.3b — synchronizacja magazynu: ✅ kod 28.11.2026

`store.openSync({PouchDB})` — sesja związana z kluczem i stanem szyfrowania z chwili otwarcia (klucz danych zostaje
w magazynie; blokada, wymiana klucza, zmiana w innej karcie → błąd zamiast zapisu starym kluczem). Operacje: `push`,
`pull`, `replicate`, `cycle` (push → wymiana → pull), `listConflicts`, `conflictVersions`.

- **Odbieranie** (`applyIncoming`): zmiany nałożone na jawny stan magazynu, **cały wynik sprawdzony `validateDataset`**
  (te same reguły co import — w tym serie i jedno otwarte wystąpienie); zła zmiana → `SyncDataError`, nic nie zapisane.
  Zapis jedną transakcją z kontrolą znacznika szyfrowania i licznika zmian (równoległa edycja → następny cykl).
- **Konflikty (D2):** pokazywana nowsza wersja (`updatedAt`); **obie wersje zostają w kopercie** do wyboru w 6B.4.
  Błąd znaleziony testem i naprawiony: pokazana wersja była przy następnym wysłaniu zapisywana na miejscu zwycięskiej,
  przez co druga wersja przestawała być dostępna — teraz silnik zapamiętuje skrót wersji pokazanej i jej nie odsyła.
- **Ochrona stanu lokalnego:** skróty rekordów liczone **HMAC kluczem identyfikatorów** (nie zwykłym SHA-256 —
  skrót krótkiego tytułu dałoby się z kopii dysku zgadywać); lista konfliktów trzyma **tylko typ i identyfikator**,
  wersje są odczytywane z kopert na żądanie.
- `tests/sync-store.test.js` (5 testów na prawdziwym magazynie: dodanie/edycja/usunięcie w obie strony, seria
  i wykonanie wystąpienia, konflikt, zła zmiana z innego urządzenia, wymagane szyfrowanie i wstrzymanie po wymianie
  klucza) + 2 nowe testy silnika; razem 368/368 w trzech przebiegach. Test mutacyjny: bez sprawdzania reguł — czerwony.
- **Jeszcze nie:** wymiana klucza między urządzeniami (6B.3c), interfejs konfliktów (6B.4), ustawienia połączenia
  i automatyczne cykle (6B.5).

### Przegląd Codex 6B.1–6B.3b — 9 uwag, wszystkie przyjęte przez użytkowniczkę i poprawione (28.11.2026)

1. **(krytyczna) Edycja między wysłaniem a odbiorem nadpisywana.** Teraz przy odbiorze rekord zmieniony lokalnie od
   ostatniej synchronizacji (skrót ≠ zapamiętany) **nie jest nadpisywany**: odbiór kończy się `retry`, nic nie przyjęte.
   Następne wysłanie zapisuje lokalną wersję jako **rodzeństwo ostatnio znanej wersji** (`new_edits: false`, ta sama
   historia), więc CouchDB zapisuje konflikt i obie wersje zostają; `cycle` robi w takim razie drugie okrążenie.
   Stan lokalny pamięta dla każdej koperty ostatnio znaną wersję (`r`).
2. **Sesja działała dalej po blokadzie / wymianie klucza.** Licznik pokoleń sesji: blokada, blokada ekranu, wymiana
   klucza, przyjęcie kopii, wyłączenie szyfrowania i odzyskanie kodem kończą wszystkie sesje (`SyncSessionClosedError`,
   także po ponownym odblokowaniu — trzeba otworzyć nową). Sprawdzenie przed każdym zapisem i każdą wymianą (`check`
   przekazany do silnika). Operacje sesji idą po kolei, a wymiana klucza i pozostałe **czekają na koniec trwającej**.
3. **Jawne `_deleted` z serwera ignorowane.** Teraz: ostrzeżenie (`warnings`) i zapomnienie wpisu → rekord wysłany
   ponownie (Teraz nigdy nie usuwa kopert jawnie, więc to ingerencja).
4. **Pęk kluczy porównywany tylko po keyId.** Teraz porównanie **całego pęku** (kanoniczny JSON) + walidacja i limit
   rozmiaru, we wszystkich wersjach (także przegranych).
5. **Stara baza kopert po przyjęciu kopii** (KeyMismatch). Nazwa lokalnej bazy kopert zawiera keyId; przy otwarciu
   sesji stare bazy tego magazynu są usuwane (`indexedDB.databases()`).
6. **Brak limitów.** Szyfrogram koperty ≤ 512 KB i IV dokładnie 16 znaków — sprawdzane **przed** dekodowaniem;
   odbiór paczkami po 200 zmian; koperta za duża albo nie do otwarcia → pominięta z ostrzeżeniem (nie blokuje
   synchronizacji na zawsze).
7. **Serwer lokalny: nasłuch nie wszystko-albo-nic.** Teraz błąd na którymkolwiek adresie zamyka oba i kończy proces
   (wyjątek: brak IPv6), z wpisem w `%LOCALAPPDATA%\Teraz\serwer.log` (autostart nie ma konsoli). Dodatkowo
   dowiązania i połączenia katalogów: plik docelowy musi leżeć w `app/` albo `tests/`.
8. **Stan lokalny zawierał jawne `typ:UUID`.** Teraz kluczem jest identyfikator koperty (HMAC); typ i identyfikator
   (potrzebne do znacznika usunięcia) są zaszyfrowane kluczem danych. Stary stan (v1) jest odrzucany — pierwszy cykl
   wysyła wszystko ponownie (przed wydaniem, bez danych użytkowniczki na serwerze).
9. **Etykieta klucza identyfikatorów miała 30 bajtów** (do materiału wpadały 2 bajty znacznika GCM). Nowa etykieta
   `teraz:klucz-identyfikatorow:v2:hmac-sha256` (≥ 32 B, sprawdzane w kodzie); opis poprawiony. Zmienia wszystkie
   `_id` kopert — dopuszczalne przed wydaniem.

**Granica modelu zagrożeń (dopisana na prośbę z przeglądu):** serwer nie przeczyta ani nie podrobi treści, ale **może
wstrzymać albo cofnąć dane** — nie oddać części kopert, oddać starszą wersję koperty (prawidłowo zaszyfrowaną, bo
kiedyś prawdziwą) albo ukryć zmiany z innego urządzenia. Teraz nie gwarantuje świeżości danych z serwera. Przeniesienie
treści do innej koperty jest wykrywane (AAD = `_id`). Ochrona przed cofnięciem (np. podpisany licznik wersji na
urządzenie) — możliwa później, poza zakresem 6B.

Testy: 379/379 w przeglądarce (3 przebiegi) + 9/9 serwera w Node. Nowe: edycja między wysłaniem a odbiorem, blokada
w trakcie cyklu i stara sesja po odblokowaniu, blokada ekranu, wymiana klucza w trakcie cyklu, przyjęcie kopii przy
istniejącej bazie kopert, jawne `_deleted`, przeniesienie koperty, podmieniony pęk przy tym samym keyId, za duża
koperta, odbiór paczkami, stan bez UUID i typów, etykieta, dowiązanie katalogu, zajęty port. Testy mutacyjne (celowe
psucie poprawek): bez zapisu rodzeństwa, bez czekania wymiany klucza, bez trójstronnego sprawdzenia, bez porównania
całego pęku, bez limitu rozmiaru, bez sprawdzenia dowiązań — każdy czerwony.

### Potwierdzenie Codex — uwagi 1, 2, 6 domknięte częściowo; poprawki A–F przyjęte przez użytkowniczkę (28.11.2026)

- **A. Zapis gałęzi sprawdzany odczytem.** Sprawdzone na PouchDB 9 przed zmianą: `bulkDocs(..., {new_edits:false})`
  zwraca `[]` także po udanym zapisie — wyniku nie da się sprawdzić per dokument. Dlatego każda gałąź jest po zapisie
  odczytywana (`get` z jej `_rev`, porównanie szyfrogramu); tylko obecna jest oznaczana jako wysłana, reszta → `held`
  i ponowienie przy następnym wysłaniu.
- **B. Brak przodka nie kończy się nadpisaniem.** Lokalna zmiana jest zawsze dzieckiem ostatnio znanej wersji
  (historia pobierana z tej wersji, `revs: true` — działa także dla wersji, która nie jest liściem). Gdy tej wersji
  w bazie nie ma, rekord jest wstrzymany (`held`), nic nie jest zapisywane na cudzej wersji.
- **C. Odrzucona koperta znanego rekordu** (za duża, uszkodzona, przeniesiona) → wpis zapomniany → następne wysłanie
  odtwarza poprawną kopertę.
- **D. Karty i blokada:** jedna blokada Web Locks (`teraz-sync:<magazyn>`) dla operacji sesji i zmian klucza we
  wszystkich kartach; pod blokadą sesja czyta wiersz szyfrowania z bazy (zmiana klucza zrobiona w innej karcie →
  `EncryptionChangedError` przed wysłaniem czegokolwiek). Blokada i blokada ekranu nie czekają: przerywają trwającą
  replikację (`cancel`) i usuwają referencje do klucza w sesji i silniku (`dispose`). **Ograniczenie:** JavaScript nie
  pozwala wymazać pamięci — klucz jest nieeksportowalny, a zwolnienie referencji tylko umożliwia sprzątanie pamięci.
  Bez Web Locks (bardzo stare przeglądarki) zostaje kolejka jednej karty.
- **E. Rozmiar danych z serwera:** sprawdzanie po stronie aplikacji następuje po pobraniu — **złośliwy serwer może
  zalać urządzenie danymi** (dostępność, nie poufność; ta sama granica co wstrzymanie danych). Limity w CouchDB
  (`max_document_size`, `max_http_request_size`) chronią przed wadliwym albo obcym **urządzeniem**; użytkowniczka
  zgodziła się na nie na Dellu — ustawia je sama (instrukcja niżej).
- **F. Baza kopert starego klucza usuwana od razu** przy wymianie klucza, przyjęciu kopii i wyłączeniu szyfrowania
  (wprost przez `indexedDB.deleteDatabase`, nazwa wynika z keyId — bez `indexedDB.databases()`). Przy otwarciu
  synchronizacji dodatkowe sprzątanie, gdy `indexedDB.databases()` jest dostępne. Baza otwarta w innej karcie zostaje
  usunięta, gdy ta karta ją zamknie.

**Limity CouchDB na Dellu** (Fauxton → Configuration → Add option, albo `local.ini` i restart usługi):
`[couchdb] max_document_size = 1048576` (1 MB na dokument) i `[chttpd] max_http_request_size = 4194304` (4 MB).

Testy: 387/387 (3 przebiegi) + 9/9 w Node. Testy mutacyjne: zapis na cudzej wersji przy braku przodka, oznaczanie
gałęzi bez sprawdzenia, odrzucona koperta bez zapomnienia wpisu, brak blokady między kartami, brak usuwania starej bazy,
brak przerywania replikacji — każdy czerwony (ostatni dopiero po dopisaniu testu silnika; test magazynu go nie łapał,
bo strażnik zatrzymuje cykl i tak).

### Drugie potwierdzenie Codex — A, B, D, F potwierdzone; poprawki 1–4 i drobna z A przyjęte (28.11.2026)

Codex nie znalazł utraty danych ani zakleszczenia (`syncBusy` → Web Lock w jednej kolejności na wszystkich ścieżkach).
Nowe uwagi dotyczyły widoczności problemów:

1. **`held` widoczne:** `cycle()` zwraca `sent / gone / held` obok wyniku odbioru; wstrzymane rekordy są zapamiętane
   w stanie lokalnym (typ i identyfikator zaszyfrowane), `session.listHeld()` je wypisuje, a ostrzeżenie znika po
   udanym wysłaniu. Komunikat w interfejsie — 6B.5.
2. **Uszkodzona przegrana wersja:** zapamiętana przy konflikcie; `listConflicts()` zwraca `damaged`, a
   `conflictVersions()` nie przerywa odczytu — uszkodzona wersja ma `damaged: true` i `record: null`, pozostałe są
   czytelne. **Świadome usunięcie uszkodzonej wersji — w 6B.4** (to ta sama operacja co rozstrzygnięcie konfliktu).
3. **Błąd pojedynczego dokumentu w zwykłym zapisie** liczony jako `held` (wcześniej mógł być liczony jako wysłany).
4. **Liczniki:** osobno zapisane rekordy (`sent`), zapisane znaczniki usunięcia (`gone`) i wstrzymane (`held`);
   wynik nie może być ujemny.
- **A (drobna):** po zapisie gałęzi porównywana cała koperta (`v`, `iv`, `ct`).

Nowe testy: uszkodzona przegrana wersja i `conflictVersions`, `held` przez pełny `cycle()`, błąd pojedynczego
dokumentu, wstrzymany znacznik usunięcia, usunięcie bazy starego klucza otwartej w drugiej instancji. Testy: 392/392
(3 przebiegi), 9/9 w Node; mutacje dla 1–4 czerwone. `tests/harness.js` pokazuje bieżący test (`window.__currentTest`)
— pomaga znaleźć test, który się zawiesił.

### Trzecie potwierdzenie Codex — 1–3 i A potwierdzone, 4 częściowo; poprawki przyjęte (28.11.2026)

1. **Wynik `cycle()` sumuje wszystkie okrążenia:** `applied / removed / conflicts / warnings` i `sent / gone`;
   `retry` i `held` opisują stan końcowy. Ostrzeżenia paczki, która wymusiła powtórkę, liczy dopiero następne okrążenie
   (ta paczka jest odczytywana ponownie — bez podwójnego liczenia).
2. **Konflikt z samą uszkodzoną drugą wersją** liczony jako konflikt (jeden na dokument).
- Dokument bez konfliktu przy kolejnym odbiorze traci stare oznaczenie konfliktu (także `damaged`). Test
  „po rozstrzygnięciu” — w 6B.4, razem z rozstrzyganiem.

Testy: 394/394 (3 przebiegi), 9/9 w Node; mutacje obu poprawek czerwone. Nowy punkt zatrzymania `syncAfterBatch`
(tylko testy) — zmiana lokalna między paczkami odbioru.

**Zauważone przy testach (do decyzji przed 6B.4):** po dołączeniu urządzenia oba urządzenia wysyłają te same rekordy,
więc każda sprawa sprzed dołączenia ma „konflikt” dwóch wersji o identycznej treści. Dane są poprawne, ale
`listConflicts()` pokaże je jako konflikty do rozstrzygnięcia. Propozycja: przy odbiorze traktować wersje o tej samej
treści (ten sam skrót HMAC) jako jedną — bez konfliktu.

### Czwarte potwierdzenie Codex — poprawki 1 i 2 przyjęte (28.11.2026)

1. **Ostrzeżenia z identyfikatorami:** odbiór zwraca `warningDetails` — `{docId, rev, reason}`, powody:
   `usunieta-przez-serwer`, `za-duza`, `uszkodzona`, `uszkodzona-wersja`. Zbierane także z paczki kończącej się
   powtórką; `cycle()` usuwa powtórki (`docId|rev|powód`), a `warnings` = liczba różnych zdarzeń. Zamyka przypadek:
   uszkodzona koperta i lokalna zmiana w jednej paczce → powtórka naprawia kopertę → ostrzeżenie dawniej znikało.
2. **Ścieżka „echo”** (ta sama treść, inna wersja, bez konfliktu) też usuwa stare oznaczenie konfliktu.

**Identyczne wersje po dołączeniu urządzenia — decyzja: w 6B.4**, jako automatyczne bezstratne rozstrzygnięcie
(doprecyzowanie Codex): duplikat tylko przy identycznym skrócie HMAC całego rekordu; uszkodzona wersja nigdy nie jest
duplikatem; znacznik usunięcia — tylko innego znacznika; zbędne gałęzie usuwane mechanizmem rozstrzygania,
`entries.r` = zachowana wersja; późniejszy potomek usuniętej gałęzi o innej treści = zwykły konflikt.

Testy: 396/396 (3 przebiegi), 9/9 w Node; mutacje obu poprawek czerwone.

**Przegląd 6B zamknięty** (piąta odpowiedź Codex, 28.11.2026): brak nowych błędów. Dopisany brakujący test usuwania
powtórek ostrzeżeń (to samo zdarzenie w obu okrążeniach → 1); 397/397 w trzech przebiegach, mutacja czerwona.

## 6B.3c: zmiana klucza między urządzeniami — projekt techniczny (przyjęty 28.11.2026; ✅ kod — wyniki niżej)

**Problem.** Po zmianie hasła lub kodu (wymiana klucza, krok 4e) urządzenie A ma nowy klucz K2, a urządzenie B nadal
K1. Dziś B słusznie odrzuca każdy obcy pęk kluczy (`KeyMismatchError`) — inaczej serwer mógłby podsunąć własny.
Trzeba odróżnić **prawdziwą zmianę klucza** od **podmiany** i od **cofnięcia do starego klucza** (np. takiego, którego
hasło wyciekło — po to przecież zmienia się hasło).

**Zasada bezpieczeństwa.** Nowy pęk kluczy przyjmuje się tylko wtedy, gdy spełnione są WSZYSTKIE warunki:
1. **Dowód przejścia:** dokument pęku K2 zawiera `transition = {from: K1, to: K2, mac}`, gdzie `mac` to HMAC
   z klucza wyprowadzonego ze **starego** klucza danych (K1) po kanonicznym zapisie nowego pęku. Policzyć go może tylko
   ktoś, kto miał K1 — serwer nie. B sprawdza go swoim K1.
2. **Przejście ze swojego klucza:** `from` = bieżący keyId urządzenia B.
3. **Bez cofania:** urządzenie pamięta wycofane keyId i nigdy do nich nie wraca (nawet z poprawnym hasłem).
4. **Hasło (albo kod) wpisane przez użytkowniczkę otwiera K2.** To jest właściwa gwarancja: hasło nie opuszcza
   urządzenia; podrobionego pęku nie otworzy hasło, którego atakujący nie zna.

**Przebieg na urządzeniu, które zmieniło klucz (A):**
- `confirmRekey` liczy dowód przejścia, póki ma stary klucz, i zapisuje go w wierszu szyfrowania.
- Następna synchronizacja: nowa lokalna baza kopert (już jest — nazwa z keyId), na serwerze dokument pęku zastąpiony
  nowym **tylko wtedy**, gdy serwer ma pęk K1 (`from`); wysłanie wszystkich rekordów w nowych kopertach.
- Potem A **usuwa stare koperty** (klucza K1) z serwera — po potwierdzeniu, że nowe są wysłane.

**Przebieg na pozostałych urządzeniach (B):**
- Synchronizacja (pobranie → sprawdzenie pęku, jak dziś) widzi K2 z dowodem od K1 → nowy błąd `KeyRotatedError`
  zamiast `KeyMismatchError`: nic nie wysłane, nic nie przyjęte.
- Aplikacja (interfejs w 6B.5): „Hasło zmieniono na innym urządzeniu. Wpisz nowe hasło (albo nowy kod), żeby dalej
  synchronizować”.
- `store.acceptRotation(dokumentPęku, sekret)`: sprawdzenie warunków 1–4 → lokalne przeszyfrowanie na K2 tym samym
  mechanizmem co wymiana klucza (stan `rekeying`, przerwanie = dokończenie przy odblokowaniu), PIN i ustawienia
  blokady przeniesione, K1 dopisane do wycofanych. Stare hasło B przestaje działać (jak przy dołączaniu, 6B.1).
- Potem zwykła synchronizacja na K2: B wysyła wszystkie swoje rekordy. Te same co na serwerze = identyczne wersje
  (automatycznie rozstrzygane w 6B.4), różne = zwykły konflikt (nowsza pokazana, druga zachowana). **Niewysłane zmiany
  B nie giną.**

**Format koperty v2: znacznik klucza.** Koperta dostaje pole `k` (keyId klucza, którym ją zaszyfrowano). Dzięki temu
stara koperta (K1) po zmianie klucza jest rozpoznawana jako **nieaktualna**, a nie jako uszkodzona — bez fałszywych
ostrzeżeń. Serwer i tak widzi keyId w dokumencie pęku, więc to nic nowego nie ujawnia. Zmienia format kopert (przed
wydaniem — bez migracji). Usunięcie (`_deleted`) koperty, której urządzenie nie znało, przestaje być ostrzeżeniem
(nic nie ginie); usunięcie znanej koperty — nadal ostrzeżenie i ponowne wysłanie.

**Kilka zmian klucza pod rząd, gdy B było offline** (K1 → K2 → K3): B zna tylko K1 i nie sprawdzi dowodu K2 → K3.
Propozycja: **wtedy B dołącza się na nowo z zaszyfrowanej kopii** (6B.1 — świadomy, jawny krok), zamiast budować
łańcuch dowodów z historią kluczy. Rzadki przypadek; prostsza i łatwiejsza do sprawdzenia kryptografia.

**Granice (model zagrożeń):** serwer może ukryć zmianę klucza (B zostaje na K1 i nie dostaje nowych danych) — to
wstrzymanie danych, opisane już wyżej. Kto ma K1 (np. wykradziony klucz z pamięci urządzenia), może policzyć dowód
przejścia — ale bez nowego hasła B i tak nie przyjmie podrobionego pęku (warunek 4).

**Kroki:** 6B.3c-1 dowód przejścia i format koperty v2; 6B.3c-2 publikacja nowego pęku i sprzątanie starych kopert
(A); 6B.3c-3 `KeyRotatedError` i `acceptRotation` (B); testy: prawdziwa zmiana, podrobiony pęk (bez dowodu, zły dowód,
z innego klucza), cofnięcie do wycofanego klucza, złe hasło, przerwanie w trakcie, niewysłane zmiany B, dwie zmiany pod
rząd → komunikat o dołączeniu z kopii. Potem przegląd Codex.

### 6B.3c — kod: ✅ 28.11.2026

**Zmiana względem projektu (zgłoszona użytkowniczce):** dowód przejścia to nie MAC, tylko **stary klucz danych
opakowany kluczem wyprowadzonym z nowego** (`transition = {from, to, prev}`, HKDF z nowego klucza → AES-KW). Powód
znaleziony przy czytaniu kodu: przerwane przeszyfrowanie da się dokończyć tylko, gdy w wierszu zapisany jest stary klucz
do odtworzenia nowym sekretem; telefon nie może go sam opakować (ma stary klucz tylko jako nieeksportowalny i nie zna
nowego hasła do niego). Z `prev` — może (`previous = {viaNew}`), a dowód jest mocniejszy: zrobi go tylko ktoś, kto miał
**oba** klucze. Telefon po wpisaniu nowego hasła odpakowuje stary klucz i porównuje go ze swoim (`sameKey`).

- `crypto.js`: `rotateKeyring` zwraca `transitionPrev`; `unlockTransition`, `validateTransition`; `previous.viaNew`
  w `validatePrevious`/`unlockRotating`.
- `envelope.js`: koperta **v2** z polem `k` (keyId, w AAD); `keyringDoc` z `transition`; `sameKey`.
- `sync.js`: `ensureKeyring` — taki sam / **publikacja** (na serwerze wyłącznie nasze wycofane klucze) /
  `KeyRotatedError` (dowód od naszego klucza, nie wycofany) / `KeyMismatchError`; koperty innego klucza = nieaktualne
  (bez ostrzeżeń), `cleanupStale()`; usunięcie nieznanej koperty bez ostrzeżenia.
- `store.js`: `confirmRekey` zapisuje dowód i `retired`; `adoptBackup` wycofuje poprzedni klucz; `acceptRotation`
  (pod blokadą synchronizacji wszystkich kart); `cycle()` sprząta nieaktualne koperty dopiero przy `held = 0`
  (`cleaned` w wyniku); wiersz szyfrowania sprawdza `retired` i `transition`.
- **Cofnięcie do wycofanego pęku:** urządzenie nie zgłasza błędu, tylko **przywraca nowy pęk** na serwerze (stary keyId
  jest na jego liście wycofanych) — nie wraca do starego klucza i naprawia serwer.

Testy (`tests/key-rotation.test.js`, 7): prawdziwa zmiana z niewysłaną zmianą telefonu i sprawdzeniem starego hasła,
złe nowe hasło, pęk bez dowodu, dowód od innego klucza (atakujący zna hasło nowego pęku), cofnięcie, przerwanie
przeszyfrowania, dwie zmiany pod rząd. Razem 404/404 (3 przebiegi), 9/9 w Node. Mutacje (bez porównania starego klucza,
bez sprawdzenia `from`, bez sprzątania, bez `viaNew`) — czerwone. Lista wycofanych kluczy w `acceptRotation` to
zabezpieczenie dodatkowe: jej usunięcie nie czerwieni testów, bo cofnięcia i tak nie da się udowodnić bez obecnego
klucza (dowód wymaga opakowania klucza, który urządzenie ma teraz).

**Do wiedzenia:** usunięte koperty zostawiają w CouchDB małe znaczniki usunięcia (bez treści) — do sprzątania
(`_purge`/kompaktowanie) przy serwerze na HP (6B.6). Interfejs „wpisz nowe hasło” — 6B.5.

### Przegląd Codex 6B.3c — 4 uwagi, przyjęte przez użytkowniczkę i poprawione (28.11.2026)

1. **Dowód przejścia nie chronił identyfikatorów** (serwer mógł podmienić `keyId`/`to` przy prawdziwym pęku i `prev`
   → rozjazd tożsamości klucza po wpisaniu poprawnego hasła). Teraz `transition.mac` = HMAC kluczem z NOWEGO klucza
   danych (HKDF, osobne `info`) po kanonicznym `{from, to, prev, keyring}`; sprawdzany w `unlockTransition` przed
   odpakowaniem. Identyfikator nowego klucza zostaje wygenerowany już w `prepareRekey`, więc podpis go obejmuje.
   `from`/`to` w formacie identyfikatora koperty.
2. **Każde `k` inne niż nasze uznawane za stare** (serwer mógł podmienić `k` aktualnej koperty i doprowadzić do jej
   usunięcia). Teraz nieaktualne są wyłącznie koperty kluczy z listy wycofanych; nieznane `k` idzie do otwarcia, które
   się nie udaje (k w AAD) → ostrzeżenie „uszkodzona” i ponowne wysłanie, nigdy usunięcie.
3. **Sprzątanie zapominało nieudane usunięcia.** Dokument schodzi z listy dopiero po usunięciu wszystkich jego starych
   wersji; wynik `{deleted, failed}`, w cyklu `cleaned` i `cleanupFailed`.
4. **Sprzątanie bez potwierdzenia na serwerze.** Sprawdzone na PouchDB 9: przy odmowie pojedynczego dokumentu (403)
   replikacja kończy się `ok: true`, `status: complete`, błąd widać tylko w `doc_write_failures`, a punkt kontrolny
   idzie dalej (odrzucony dokument nie byłby wysłany ponownie). Teraz `verifyRemote` pyta serwer wprost (`bulkGet`
   wersji zapamiętanych w stanie), gdy jest co sprzątać albo gdy wymiana zgłosiła odmowy; brakujące koperty są
   oznaczane do ponownego wysłania, a sprzątanie czeka (`notOnServer` w wyniku cyklu).

Nowe testy: podmiana `keyId/to`, zły format identyfikatora, podmiana samego `k` (też test AAD koperty), nieznane `k`
a wycofane, nieudane usunięcie i ponowienie, odmowa serwera przed sprzątaniem i ponowne wysłanie, zamknięcie aplikacji
w połowie przyjmowania, przyjęcie i dokończenie kodem odzyskiwania. 412/412 (3 przebiegi), 9/9 w Node; mutacje
(bez podpisu, dowolne `k` jako stare, zapominanie błędów sprzątania, bez ponownego wysłania, bez sprawdzenia serwera)
— czerwone.

**Przegląd Codex poprawek 6B.3c — odłożony** (decyzja użytkowniczki, 28.11.2026): zrobimy go później razem z kolejnymi
krokami, jednym większym zakresem od `0343077`.

## 6B.4 — konflikty: podział (decyzja użytkowniczki, 28.11.2026)

Aplikacja nie ma jeszcze sesji synchronizacji (działa tylko w testach), więc ekran konfliktów nie miałby skąd brać
danych. Kolejność: **6B.4a** mechanizm (bez interfejsu) → **6B.5** synchronizacja w aplikacji (adres serwera, konto
urządzenia, stan, cykle automatyczne, prośba o nowe hasło po zmianie klucza, INTERNET na Androidzie) → **6B.4b** ekran
konfliktów na prawdziwej sesji.

### 6B.4a — mechanizm rozstrzygania: ✅ kod 28.11.2026

- **Identyczne wersje łączone przy odbiorze** (decyzja z czwartego potwierdzenia Codex): duplikat tylko przy tym samym
  skrócie HMAC całego rekordu; znacznik usunięcia — tylko z innym znacznikiem; uszkodzona wersja nigdy. Zbędne gałęzie
  usuwane (zostaje zwycięska — ta sama na wszystkich urządzeniach), `merged` w wyniku odbioru. Po dołączeniu urządzenia
  sprawy startowe nie są już konfliktem. Późniejsza zmiana na usuniętej gałęzi wraca jako zwykły konflikt.
- **`session.resolveConflict(type, id, keepRev)`:** zostaje wybrana wersja, pozostałe liście (także uszkodzone) są
  usuwane; najpierw zapis wybranej wersji w magazynie (reguły jak przy imporcie — `SyncDataError`), potem usunięcie
  gałęzi; stan: wersja zsynchronizowana, bez konfliktu. `ConflictChangedError`, gdy: wersja nie jest już jednym z
  liści, nie daje się odczytać (uszkodzona), albo sprawa zmieniła się lokalnie od ostatniej synchronizacji i nie jest
  wybraną wersją (świeża edycja nie ginie).

Testy: 7 nowych (silnik: łączenie identycznych, znaczniki usunięcia, zmiana na usuniętej gałęzi; magazyn: sprawy
startowe bez konfliktu, wybór starszej wersji na obu urządzeniach, odrzucenie przy świeżej edycji, uszkodzona wersja).
419/419 (3 przebiegi), 9/9 w Node; mutacje (bez łączenia, bez ochrony świeżej edycji, bez usuwania gałęzi) — czerwone.

## 6B.5: synchronizacja w aplikacji — projekt (decyzje użytkowniczki 28.11.2026)

**Decyzje:** (1) hasło konta urządzenia CouchDB trzymane **zaszyfrowane kluczem danych** (działa tylko po odblokowaniu,
nigdy w kopii — kopie biorą wyłącznie sprawy, kategorie, serie i pęk kluczy); (2) cykle: kilka sekund po zmianie,
co 5 minut przy otwartej aplikacji, przycisk „Synchronizuj teraz”, nic po zablokowaniu; (3) **CORS na CouchDB** tylko
dla adresów Teraz (`http://localhost:8173`, `https://localhost` w aplikacji Androida) — ustawia użytkowniczka według
instrukcji; (4) **INTERNET na Androidzie** wyłącznie z blokadą ruchu nieszyfrowanego (tylko HTTPS) i łącznością tylko
z adresem z ustawień.

**Do wiedzenia (zgłoszone):** CSP aplikacji (`default-src 'self'`) blokuje dziś każde połączenie poza własny adres —
dochodzi `connect-src 'self' https://*.ts.net` (tylko adresy sieci Tailscale). PouchDB ładowany dopiero po włączeniu
synchronizacji.

**Kroki:**
- **6B.5a — logika:** ustawienia w `meta` (`sync`: adres `https://<host>.ts.net/<baza>`, konto, hasło zaszyfrowane
  kluczem danych, przeszyfrowywane przy wymianie klucza / przyjęciu zmiany / dołączeniu; usuwane przy wyłączeniu
  szyfrowania); połączenie z serwerem z nagłówkiem `Authorization` (nigdy dane logowania w adresie), hasło
  odszyfrowywane przy każdym żądaniu (po blokadzie żądania są odrzucane); sterownik synchronizacji (harmonogram, stany:
  wyłączona / działa / offline / zła nazwa lub hasło / zmiana hasła na innym urządzeniu / inny klucz / wstrzymana).
- **6B.5b — interfejs:** panel „Synchronizacja” (włączenie, adres, konto, hasło z „okiem”), stan i ostatnia
  synchronizacja, „Synchronizuj teraz”, okienko nowego hasła po zmianie klucza, komunikaty; CSP.
- **6B.5c — Android i serwer:** uprawnienie INTERNET + `network_security_config` (bez ruchu nieszyfrowanego), wersja
  0.2.0; instrukcja CORS i kont urządzeń; odbiór ręczny na danych testowych (Dell + telefon), dopiero potem prawdziwe dane.

### 6B.5a — logika synchronizacji w aplikacji: ✅ kod 28.11.2026

**Sprawdzone na PouchDB 9 przed budową:** własny `fetch` dostaje nagłówki jako `Headers`; PouchDB domyślnie wysyła
ciasteczka (`credentials: include`) — wyłączone (`omit`), wystarcza nagłówek `Authorization`; `info()` przy złym
haśle **nie rzuca błędu** (zwraca obiekt z `error`) — sprawdzenie połączenia nie może na nim polegać; replikacja: zły
login → błąd `status: 401`, brak sieci → błąd bez statusu („NetworkError…”).

- `store.js`: `validateSyncUrl` (tylko `https://<host>.ts.net/<baza>`; bez danych logowania, portu, parametrów),
  `getSyncSettings` (bez hasła; `needsPassword`, gdy hasło zapisane innym kluczem), `setSyncSettings` (wymaga
  szyfrowania; hasło `encryptBlob` kluczem danych), `clearSyncSettings`, `openSyncRemote` (nagłówek Authorization,
  bez ciasteczek, wyłącznie zapisany adres i jego podścieżki, hasło odszyfrowywane przy każdym żądaniu, po blokadzie
  `LockedError`). Hasło przepakowywane w tej samej transakcji przy wymianie klucza, przyjęciu zmiany klucza i dołączeniu
  z kopii; usuwane przy wyłączeniu szyfrowania. Kopie go nie zawierają.
- `sync-controller.js`: harmonogram (zmiana → 3 s, co 5 min przy widocznej aplikacji, „teraz”, powrót na ekran),
  cykle po kolei, stany `off / syncing / ok / offline / auth / rotated / mismatch / paused / error`; przy `auth`,
  `rotated`, `mismatch`, `paused` bez ponawiania — czeka na działanie użytkowniczki; `acceptRotation(sekret)` i wznowienie.
- `tests/harness.js` zapisuje czas każdego testu (`ms`) — cały zestaw trwa ok. 50 s.

Testy (`tests/sync-app.test.js`, 8): adres, ustawienia (hasło zaszyfrowane na dysku, nie w kopii), wymagane
szyfrowanie, połączenie (nagłówek, bez ciasteczek, inny adres i adres z tym samym początkiem odrzucone, po blokadzie
nic), przepakowanie przy wymianie klucza i dołączeniu + usunięcie przy wyłączeniu, rodzaje błędów, sterownik
(opóźnienie, co 5 minut tylko gdy widoczna, stop), blokada w trakcie i zły login bez ponawiania. 427/427 (3 przebiegi),
9/9 w Node; mutacje (bez nagłówka, bez ograniczenia adresu, bez sprawdzenia blokady, bez przepakowania, ponawianie przy
złym loginie) — czerwone.

### 6B.5b — interfejs synchronizacji: ✅ kod 28.11.2026

- `app/src/sync-ui.js`: panel „Synchronizacja” w sekcji „Kopia zapasowa, bezpieczeństwo i synchronizacja”.
  Bez szyfrowania — tylko wyjaśnienie. Formularz: adres bazy, nazwa konta urządzenia, hasło konta (z „okiem”);
  błąd przy właściwym polu. Po zapisie: stan („Zsynchronizowano o …”, offline, zły login, inny klucz…), serwer, konto,
  liczba spraw z dwiema wersjami, niewysłanych zmian i ostrzeżeń; „Synchronizuj teraz”, „Zmień ustawienia”,
  „Wyłącz synchronizację” (dane zostają). Zmiana hasła na innym urządzeniu: formularz nowego hasła albo kodu
  („Przyjmij nowe hasło”). PouchDB wczytywany dopiero przy pierwszym starcie synchronizacji.
- `main.js`: magazyn z powiadamianiem o zmianach (cykl kilka sekund po zapisie), start po otwarciu i odblokowaniu,
  zatrzymanie przy blokadzie (panel czyszczony), cykl po powrocie aplikacji na ekran, odświeżenie widoku po zmianach
  z serwera, wznowienie po zmianie klucza na tym urządzeniu.
- `index.html`: panel, nowa nazwa sekcji, **CSP `connect-src 'self' https://*.ts.net`**.

Testy (`tests/sync-ui.test.js`, 7, prawdziwy magazyn i DOM, lokalna baza jako „serwer”): bez szyfrowania, zły adres,
zapis i połączenie (hasło nigdzie na ekranie), zmiany z innego urządzenia odświeżają widok + blokada czyści panel,
wyłączenie, zmiana hasła na innym urządzeniu (złe odrzucone, dobre przyjęte), opisy stanów. 434/434 (3 przebiegi),
9/9 w Node; mutacje (bez zatrzymania przy blokadzie, bez odświeżenia widoku) — czerwone. Wygląd sprawdzony
w przeglądarce na bazie testowej (port 8179).

### 6B.5c — Android i serwer: ✅ 28.11.2026 (odbiór ręczny — do zrobienia)

- **Teraz 0.2.0** (versionCode 4): uprawnienie INTERNET, `network_security_config.xml` (bez ruchu nieszyfrowanego,
  tylko systemowe urzędy certyfikacji), `usesCleartextTraffic="false"`; podpis bez zmian (`b10fb674…`, sprawdzony
  `apksigner`), `aapt2`: jedyne uprawnienie użytkowe to INTERNET. Budowanie: JDK 21 + `ANDROID_HOME` (brak
  `local.properties` w repozytorium — Android Studio go nie zostawiło).
- Instrukcja odbioru i konfiguracji serwera: test-reczny-synchronizacja.md — faza 1
  na danych testowych (dwie przeglądarki na Dellu, port 8181, baza `teraz-test`, osobne konta urządzeń, CORS tylko dla
  `http://localhost:8181`, **Tailscale wystawia wyłącznie ścieżkę bazy** — bez Fauxtona i `_users`); faza 2 (telefon,
  prawdziwe dane) — po decyzji użytkowniczki.

### Znalezione przy odbiorze 6B.5 (28.11.2026): odzyskanie kodem nie dociera do innych urządzeń

Przebieg (Edge, faza 1): po dołączeniu do klucza Firefoksa stare hasło Edge przestało działać (zgodnie z projektem),
użytkowniczka użyła „Nie pamiętam hasła” z kodem odzyskiwania i ustawiła nowe hasło. `recoverWithCode` przepakowuje
klucz danych nowym hasłem — **ten sam keyId, inna treść pęku**. Serwer i Firefox mają poprzedni pęk → `ensureKeyring`
uznaje to za podmianę przy tym samym keyId → `KeyMismatchError` z komunikatem „inny klucz… dołącz z kopii” (mylącym
w tej sytuacji). Nic nie zginęło ani nie wyszło. Obejście w odbiorze: ponowne dołączenie Edge z kopii Firefoksa.

**Propozycja (do decyzji użytkowniczki):** przepakowanie hasłem jako „zmiana pęku bez zmiany klucza”: urządzenie, które
odzyskało, oznacza pęk do publikacji i zastępuje go na serwerze; pozostałe widzą ten sam keyId z innym pękiem →
„Hasło zmieniono na innym urządzeniu” → po wpisaniu nowego hasła sprawdzają, że pęk otwiera **ten sam** klucz danych
(`sameKey`), i zapisują nowy pęk bez przeszyfrowania. Podmiana przez serwer nie przejdzie (obcy pęk nie otworzy się
do tego samego klucza danych). Do ustalenia: rozpoznanie, który pęk jest nowszy (licznik/znacznik czasu w pęku).

**Decyzja (28.11.2026): wariant 1 — ✅ kod tego samego dnia.**
- `recoverWithCode` podnosi `keyringRev` (numer wersji pęku tego samego klucza) i usuwa dowód przejścia (podpisywał
  poprzednią treść pęku). Dokument pęku na serwerze ma `keyringRev` i `keyringMac` — HMAC kluczem identyfikatorów
  (wyprowadzonym z klucza danych; serwer go nie ma) po `{keyId, keyring, keyringRev}` z osobnym prefiksem.
- `ensureKeyring`: podpisana starsza wersja naszego pęku → publikujemy swoją (cofnięcie przez serwer naprawiane);
  podpisana nowsza → `KeyringUpdatedError`; niepodpisana albo źle podpisana inna treść przy tym samym keyId →
  `KeyMismatchError` (jak dotąd).
- `store.acceptKeyringUpdate(update, sekret)`: ten sam keyId, wyższy numer, poprawny podpis, sekret otwiera pęk do
  **dokładnie** obecnego klucza danych (`sameKey`) → nowy pęk zapisany, **bez przeszyfrowania**. Sterownik i panel:
  ten sam stan i formularz co przy zmianie klucza („Hasło zmieniono na innym urządzeniu”).
- Testy (4): odzyskanie dociera do telefonu (stare hasło przestaje działać, synchronizacja dalej), podrobiona „nowsza
  wersja” bez podpisu, cofnięcie do starszej wersji, cała droga w panelu. 438/438 (3 przebiegi), 9/9 w Node; mutacje
  (bez sprawdzenia podpisu, bez podniesienia numeru, bez przekierowania w sterowniku) — czerwone. `sameKey`
  w `acceptKeyringUpdate` to zabezpieczenie dodatkowe — testem się go nie da zaczerwienić, bo podpisu bez klucza
  danych nie da się podrobić.

### Przegląd Codex `0343077..b5e4a2a` — 7 uwag, przyjęte przez użytkowniczkę i poprawione (28.11.2026)

Codex: obcego pęku nie da się wymusić, hasło konta serwera nie wycieka do kopii, adresu ani ciasteczek; przed
prawdziwymi danymi zamknąć 1–5.

1. **Zmiana/wyłączenie synchronizacji w innej karcie nie zatrzymywało tej karty.** `meta.sync.token` (nowy przy
   każdym zapisie); sesja sprawdza go pod Web Lock przed każdą operacją, połączenie — przed każdym żądaniem
   (`SyncSessionClosedError`).
2. **Przepakowanie hasła konta mogło nadpisać nowsze ustawienia** (przeplot z wymianą klucza). `setSyncSettings`
   i `clearSyncSettings` pod tą samą blokadą wszystkich kart co zmiana klucza (`KEY_CHANGES`).
3. **Aktualna koperta oznaczona przez serwer wycofanym kluczem szła do sprzątania.** Znany rekord + `k` wycofanego
   klucza = ingerencja (ostrzeżenie, ponowne wysłanie). `verifyRemote` wymaga żywego liścia (`allDocs` z konfliktami),
   nie samej obecności wersji w historii.
4. **Blokada ekranu czekała z ukryciem treści na zatrzymanie synchronizacji.** Panel czyszczony od razu, zatrzymanie
   w tle; sesje są już unieważnione przez `lockScreen`.
5. **Odzyskanie kodem na dwóch urządzeniach naraz → trwały KeyMismatch.** Przy równym `keyringRev` wygrywa wyższy
   podpis (`beatsKeyring`, ten sam porządek wszędzie); przegrane urządzenie prosi o hasło ustawione na drugim.
6. **Nieudane usunięcie duplikatu mogło zostać zapomniane.** Kolejka `recheck` ponawiana na początku odbioru.
7. **Codzienna kopia nie pobierała wersji z GitHuba.** Autostart: `git fetch origin main` (bez okienek logowania:
   `GCM_INTERACTIVE=never`, `GIT_TERMINAL_PROMPT=0`), potem przejście kopii; błędy w `%LOCALAPPDATA%\Teraz\serwer.log`,
   przy błędzie zostaje dotychczasowa wersja. Sprawdzone na żywo (kopia przeszła z 8aa474f na b5e4a2a).

**Model zagrożeń (dopisane):** przeglądarka może zapamiętać hasło konta serwera w swoim menedżerze haseł mimo
`autocomplete` (odbiór: Edge) — gwarancja „hasło konta wyłącznie zaszyfrowane kluczem Teraz” dotyczy aplikacji, nie
przeglądarki. Użytkowniczka nie zamierza zapisywać docelowego hasła w przeglądarce.

Testy (8 nowych, lista Codexa): wyłączenie/zmiana w drugiej karcie (sesja i połączenie), wyłączenie w trakcie wymiany
klucza, `k` wycofanego klucza na znanej kopercie, przodek usuniętej koperty w `verifyRemote`, dwa równoczesne
odzyskania, blokada z zawieszonym zatrzymaniem, nieudane usunięcie duplikatu, przerwanie przed `finishResolve`.
446/446 (3 przebiegi), 9/9 w Node; mutacje wszystkich 8 zabezpieczeń — czerwone.

### Przegląd Codex `b5e4a2a..e23a797` — 5 zamkniętych, 2 częściowo + 1 nowy; poprawione (28.11.2026)

1. **Wpis ustawień bez tokenu (ze starszej wersji)** — sesja zapamiętuje „wpis bez tokenu” inaczej niż „brak wpisu”;
   usunięcie takiego wpisu w innej karcie też ją kończy (połączenie już wcześniej nic nie wysyłało).
3. **Przegrana gałąź z `k` wycofanego klucza** — w dokumencie, którego zwycięska wersja jest naszym kluczem, taka
   gałąź nie może być prawdziwa (identyfikatory kopert zależą od klucza): **uszkodzona wersja konfliktu**
   (ostrzeżenie `uszkodzona-wersja`, widoczna w `listConflicts`), nigdy sprzątanie.
6. **Kilka zapisów stanu w jednym odbiorze → konflikt 409** — szerzej niż kolejka ponowień: `writeState` nie
   uaktualniał `_rev`. Teraz uaktualnia; kolejka zapisuje stan raz.
- Autostart: udany `fetch` sprawdzony na żywo; wariant bez sieci — do ręcznego sprawdzenia przy okazji (wpis
  „git fetch nieudany” w dzienniku, start z poprzedniej wersji).

Testy (3 nowe): wpis bez tokenu usunięty w drugiej karcie, przegrana gałąź z wycofanym `k`, dwa dokumenty w kolejce.
449/449 (3 przebiegi), 9/9 w Node; mutacje — czerwone (test kolejki odtworzył dokładnie konflikt 409).

### Przegląd Codex `e23a797..6c192e2` — (1), (6) zamknięte; (3) domknięte dla danych ze starszej wersji (28.11.2026)

Luka: oznaczenie „do sprzątania” zapisane przez `e23a797` przy znanym dokumencie z uszkodzoną gałęzią mogło przetrwać
aktualizację i `cleanupStale` usunąłby tę gałąź. Teraz `cleanupStale` nigdy nie rusza dokumentu znanego w
`state.entries` (zdejmuje oznaczenie, gałąź zostaje konfliktem), a `pull` zdejmuje zastane oznaczenie, gdy rozpozna
uszkodzoną gałąź. Dotyczyło wyłącznie baz testowych (Firefox/Edge, 8181). Test migracyjny (stan jak po `e23a797`):
gałąź zostaje, oznaczenie znika — przez sprzątanie i przez odbiór. 450/450 (3 przebiegi), 9/9 w Node; obie mutacje
czerwone.

### 6B.4b — ekran konfliktów: ✅ kod 28.11.2026 (decyzja użytkowniczki: przed fazą 2)

- `app/src/conflict-ui.js`: porównanie wersji — różniące się pola wyróżnione (tytuł, opis, termin, stan, usunięcie,
  kategoria, „Na teraz”; dla kategorii i serii ich pola), wspólne ukryte poza tytułem, „teraz widoczna”, czas zmiany,
  wersja uszkodzona (bez wyboru, znika po wyborze innej), usunięta całkiem; różnica tylko techniczna — wyjaśnienie;
  „Zostaw tę wersję”. Komunikaty: zmienione od pokazania (porównanie odświeżone), reguły danych.
- Lista: etykieta „2 wersje” przy sprawie. Szczegóły: ramka „Ta sprawa ma dwie wersje…” → „Porównaj wersje”.
  Panel „Synchronizacja”: „Sprawy z dwiema wersjami: N — Pokaż” → lista (także kategorie i serie) → „Porównaj”.
- Sterownik: `conflictList` w stanie, `conflictVersions`, `resolveConflict` (potem cykl — wybór dociera do innych
  urządzeń). Bez działającej synchronizacji porównanie niedostępne (komunikat).

Testy (4): porównanie (różnice, „teraz widoczna”, wybór), uszkodzona i usunięta, różnica techniczna + komunikaty,
cała droga w panelu (konflikt z drugiego urządzenia → lista → porównanie → wybór starszej → konflikt znika, aplikacja
dostaje listę). 454/454 (3 przebiegi), 9/9 w Node. Mutacje: bez wyróżnienia różnic, bez przekazania listy do aplikacji —
czerwone; natychmiastowe odświeżenie listy po wyborze przeżywa (cykl po wyborze i tak ją odświeża — zabezpieczenie na
brak połączenia). Etykieta na liście i ramka w szczegółach (`main.js`) — bez testu automatycznego, do odbioru ręcznego.
Wygląd sprawdzony w przeglądarce (szeroki ekran: wersje obok siebie; telefon: jedna pod drugą, bez przewijania w bok).

### Przegląd Codex `adf8022..3490bc0` (6B.4b) — 3 ważne + 1 drobna, przyjęte i poprawione (28.11.2026)

1. **Porównanie zostawało w DOM po blokadzie i mogło wrócić.** Blokada synchronicznie czyści ramkę w szczegółach
   (main.js) i wszystkie miejsca z porównaniem (`clearCompares` w `sync-ui.stop`); każde wczytanie ma numer generacji —
   wynik rozpoczęty przed blokadą niczego nie wstawia. Ramka szczegółów przeniesiona do `sync-ui.js` (`detailConflict`).
2. **Porównanie ukrywało różnice zmieniające zachowanie.** Seria: tryb, co ile, dni, data początkowa, pełna reguła,
   godzina, stan; kategoria: kolor; sprawa: dokładne miejsce w „Na teraz”, seria/wystąpienie; każde inne różniące się
   pole spoza listy — „Inne pole: …”. „Niczego nie zmieni” tylko, gdy projekcja znaczeniowa (bez znaczników czasu,
   wersji schematu i kolejności w „Wszystkie”) jest identyczna.
3. **Instrukcja fazy 2 bez warunków zatrzymania.** Dopisane (warunek wspólnego klucza, oczekiwane zera po P3, stop
   przy innym wyniku bez usuwania bazy, decyzje dopiero po synchronizacji obu urządzeń).
4. **Dostępność:** nazwy przycisków „Zostaw wersję N: …”, dopisek dla czytnika przy różniącym się polu, nagłówek
   porównania z fokusem po otwarciu, komunikat po zmianie wersji jako `role="alert"` z fokusem.

Testy (9 nowych): blokada przy otwartym porównaniu (treść znika z DOM), blokada w trakcie wczytywania, nieaktualny
przycisk (prawdziwa nowa wersja z drugiego urządzenia — nic nie usunięte, porównanie odświeżone, fokus), ramka
szczegółów, serie (tryb/data/godzina), kolor kategorii, pozycja „Na teraz”, pole spoza listy, wstrzyknięcie HTML
i długi opis, nazwy przycisków i nagłówek. 462/462 (3 przebiegi), 9/9 w Node. Mutacje — czerwone; dwie najpierw
przeżyły z powodu słabych testów (wczytywanie szło ścieżką błędu; `assertEqual` na elementach DOM porównuje przez JSON —
zawsze „równe”) — testy poprawione, mutacje czerwone.

### Przegląd Codex `3490bc0..0aeabf7` — 3 zamknięte, (2) częściowo; poprawione (28.11.2026)

Luka: obsłużone pole o różnych surowych wartościach, ale tym samym opisie (różne `seriesId` przy tym samym numerze
wystąpienia, różne `categoryId` o tej samej nazwie, `doneAt`/`deletedAt` w tej samej minucie) — różnica niewidoczna.
Teraz zasada ogólna: jeśli surowe wartości pola się różnią, a żaden czytelny wiersz tego nie pokazuje, porównanie
dopisuje „Dokładnie: <pole>” z dokładną wartością. Test trzech przypadków + brak dodatkowego wiersza, gdy różnica
już widoczna. 463/463 (3 przebiegi), 9/9 w Node; mutacja czerwona. Teraz 0.2.3 (Android) z tą poprawką.

### Przegląd Codex `0aeabf7..e3edaab` — pole złożone; poprawione (28.11.2026)

Luka: w polu z kilkoma kluczami („Seria” = `seriesId` + `occurrence`) różnica jednego klucza (inny numer wystąpienia)
„zasłaniała” drugi (inna seria). Teraz widoczność liczona dla każdego klucza osobno: klucz jest widoczny tylko wtedy,
gdy podstawienie SAMEJ jego wartości z innej wersji zmienia opis któregoś pola, które go obejmuje; inaczej
„Dokładnie: <klucz>”. Test: inna seria i inny numer naraz → „Dokładnie: seriesId” (bez zbędnego dla `occurrence`),
stan + czas wykonania w różnych godzinach → bez dodatkowego wiersza. 463/463 (3 przebiegi), 9/9 w Node; mutacja
(stara reguła) czerwona. Teraz 0.2.4.

### Przegląd Codex `e3edaab..dacf103` — trzy i więcej wersji; poprawione (28.11.2026)

Luka: `keyVisible` uznawał klucz za widoczny, gdy JAKAŚ para wersji go rozróżniała — przy trzech wersjach (Dom/C1,
Dom/C2, Praca/C3) para C1/C3 zasłaniała niewidoczną różnicę C1/C2. Teraz wymóg dla KAŻDEJ pary o różnych wartościach
(któreś obejmujące pole musi dać różny opis); inaczej „Dokładnie: <klucz>”. Testy: trzy wersje kategorii (dwie o tej
samej nazwie → dokładna wartość; trzy różne nazwy → bez dodatkowego wiersza), termin różniący się czymś niewidocznym
(`time: null` kontra brak) → „Dokładnie: due”, inna data → bez wiersza. 465/465 (3 przebiegi), 9/9 w Node; mutacja
(„wystarczy jedna para”) czerwona. Teraz 0.2.5.

### Przegląd Codex `dacf103..9d9a03d` — brak pola a `null`; poprawione (28.11.2026)

Luka: porównania używały `wartość ?? null`, więc brak pola i jawne `null` były tym samym. Teraz jedna reprezentacja
surowej wartości (`rawOf`: brak pola ≠ pole z `null`) w wykrywaniu różnic, w sprawdzaniu widoczności (podstawienie
usuwa klucz zamiast wpisywać `undefined`) i w wyświetlaniu („brak pola” / `null`). Test: pole nieznane i znane (brak
kontra `null`). 466/466 (3 przebiegi), 9/9 w Node; mutacja czerwona. Teraz 0.2.6.

### Pełny przegląd Codex `renderCompare` (9d9a03d..fa42162) — 2 ważne + 3 drobne; poprawione (28.11.2026)

Na prośbę o komplet (zamiast jednej luki na rundę) Codex wypisał wszystkie pozostałe drogi naraz:
1. **Tekst „null” kontra wersja usunięta** zrównany przez `String()` — teraz wersja usunięta ma osobny znacznik
   (`["usunięty"]`), wartości porównywane kanonicznie.
2. **`createdAt`, `schemaVersion`, `rank` nie są techniczne** (kolejność na liście, zgodność danych) — pokazywane jako
   „Utworzona”, „Wersja danych”, „Kolejność na liście”; techniczne zostały tylko `id` i `updatedAt` („tylko czasem zapisu”).
3. **Komunikat „takie same” przy wersji uszkodzonej** — nie pojawia się, gdy któraś wersja jest nieczytelna.
4. **Kolejność kluczy w obiektach** — porównania, „teraz widoczna” i projekcja znaczeniowa na kanonicznym JSON
   (klucze sortowane rekurencyjnie, tablice w kolejności).
5. **Unicode wyglądający tak samo** (é jednym znakiem kontra e + znak łączący) — różnica równa po NFC nie jest
   „widoczna”; dokładna wartość z kodami znaków (U+…).

Testy (5 nowych, lista Codexa) + 2 zaktualizowane. 471/471 (3 przebiegi), 9/9 w Node; mutacje wszystkich pięciu —
czerwone. Teraz 0.2.7.

### Przegląd Codex `fa42162..a04f17f` — 5 potwierdzonych; **zgoda na fazę 2** (28.11.2026)

Codex: pięć poprawek zamkniętych w obecnym modelu; można zaczynać fazę 2 na prawdziwych danych z zapisanymi warunkami
zatrzymania. Dwie drobne uwagi prezentacji: (1) „Reguła (pełna)” używała `JSON.stringify` — fałszywa różnica przy
przestawionych kluczach reguły → poprawione (`canon`), test (przestawione klucze bez różnicy; inna kolejność elementów
tablicy = różnica); (2) kody znaków tylko dla pól będących napisem — przyszłościowe (brak zagnieżdżonego tekstu
w modelu), zapisane w kodzie jako zadanie na później. 472/472 (3 przebiegi), 9/9 w Node; mutacja czerwona. Teraz 0.2.8.

## 6B.6 — serwer na HP (30.11–1.12.2026)

- **HP:** Ubuntu 26.04.1 LTS (`resolute`), x86_64, 78 GB wolne, 15 GB RAM. Nazwa w Tailscale zmieniona przed HTTPS:
  `<imię>-hp` → **`serwer`** (`sudo tailscale set --hostname=serwer`; nazwa systemu bez zmian — do certyfikatu
  i publicznego rejestru CT trafia tylko nazwa z Tailscale). SSH z Della przez Tailscale (odcisk ED25519
  `<odcisk klucza>`).
- **CouchDB 3.5.3** z repozytorium Apache (`apache.jfrog.io/artifactory/couchdb-deb`, `resolute main`; klucz podpisu
  `390E F70B B1EA 12B2 7739 6295 0EE6 2FB3 7A00 258D`, sprawdzony na Dellu i HP), `standalone`, nasłuch **tylko
  127.0.0.1** (5984, port dystrybucji Erlanga i `epmd` 4369 — sprawdzone `ss -ltnp`). Pułapki z Windows **nie wystąpiły**:
  bazy `_users` i `_replicator` utworzone przez instalator.
- Baza `teraz`, konta `teraz-dell` i `teraz-telefon` (nowe hasła; członkowie bazy, bez ról), CORS
  `http://localhost:8173,https://localhost` — przez API, hasła czytane `read -s`, administrator przez `curl -K`
  (hasło nie w argumentach procesu ani historii). **Pułapka:** `read -s` bez powtórzenia — hasło `teraz-dell` zapisało się
  z literówką; ustawione ponownie z powtórzeniem i od razu sprawdzone przez `_session`.
- `sudo tailscale serve --bg --set-path /teraz http://127.0.0.1:5984/teraz` → `https://serwer.tail0000.ts.net/teraz`.
  Z Della: `/teraz` 401, `/`, `/_utils/`, `/_users`, `/teraz/../_users` — 404; CORS tylko dla dwóch adresów.
- **Przełączenie (prawdziwe dane):** telefon, potem Dell — zmiana adresu i konta w ustawieniach, bez innych kroków;
  urządzenia same wysłały koperty i pęk. Stary serwer (Dell) 76 dokumentów / 0 usuniętych = HP 76 / 0.
- **Usypianie HP** (laptop): klapa na zasilaczu już ignorowana (`HandleLidSwitchExternalPower=ignore`);
  bezczynność na zasilaczu usypiała po 30 min (dziennik 29.11: 8:31, 19:23). Zmienione: konto użytkowniczki —
  `gsettings … sleep-inactive-ac-type 'nothing'`; ekran logowania — `/etc/gdm3/greeter.dconf-defaults`
  (`sleep-inactive-ac-type='nothing'`, kopia `.bak`; `gsettings` jako `gdm` nie działa — brak katalogu dconf; plik
  kompiluje `generate-config` przy starcie GDM → działa od następnego uruchomienia). Bateria bez zmian (usypia).
  Limitu ładowania baterii z Linuksa brak (`charge_control_end_threshold` nie istnieje) — ewentualnie w BIOS.
  **Do sprawdzenia:** po restarcie HP bez logowania > 20 min synchronizacja nadal działa.
- **1.12.2026 — HP przypadkiem usunięty z panelu Tailscale.** Dane i CouchDB nietknięte; synchronizacja „Brak
  połączenia” do naprawy. Z sieci domowej `ssh <konto>@<adres w sieci domowej>` → *Connection refused* (HP ma **Tailscale SSH**,
  `--ssh`), więc naprawa przy HP: `sudo tailscale up --qr --hostname=serwer --ssh --force-reauth` (bez
  `--force-reauth` HP uważał się za zalogowany i nie pokazywał kodu; samo `up --qr` odmawia bez wszystkich
  dotychczasowych parametrów). Nazwa ta sama, **nowy adres `100.x.y.z`** (był `.120`) — aplikacje łączą się po
  nazwie, bez zmian. Wyłączone wygasanie klucza HP (*Disable key expiry*).
- **Reguły dostępu Tailscale (1.12.2026)** zamiast domyślnego „wszyscy do wszystkiego”: `hosts` z adresami (nazw
  urządzeń reguły nie przyjmują — po ponownym dodaniu urządzenia poprawić adres); Dell i telefon → HP `tcp:443`;
  Dell → HP `tcp:22`; telefon → Dell `tcp:443` (stary serwer, usunąć razem z nim). Sekcja `ssh` domyślna (check,
  własne urządzenia). Testy w pliku: telefon bez SSH do HP i Della, HP bez połączeń wychodzących, 5984 niedostępny.
  Termius (SSH z telefonu) nieużywany — bez dostępu. Sprawdzone z Della: 443 → 401, 22 otwarty, 5984 zamknięty;
  filtr na Dellu (`tailscale debug netmap`) dopuszcza tylko `100.x.y.z` → `:443`.
- **Porty HP (1.12.2026, `ss -tln` przez Tailscale SSH):** nic nie słucha w sieci domowej — wszystko na `127.0.0.1`/`::1`
  (CouchDB 5984/4369, OpenSSH 22, CUPS 631, DNS 53) albo na `tailscale0` (443 serve, porty Tailscale). Z zewnątrz
  SSH tylko przez Tailscale SSH (tryb *check* — potwierdzenie w przeglądarce). Pozostałość: 443 na starym adresie
  `.120` (znika po restarcie). `ufw` — nie jest teraz potrzebny (siatka bezpieczeństwa na przyszłość, decyzja
  użytkowniczki: później). Restart HP 08:1x bez logowania — od razu po starcie serwer odpowiada (401).
- **Test usypiania zaliczony (1.12.2026):** po restarcie ok. 6 h bez logowania na HP — telefon synchronizuje się
  (aktualna godzina). Ustawienie ekranu logowania działa.
- **Zostaje:** po kilku
  dniach — usunięcie `/teraz` z Tailscale na Dellu i reguły telefon → Dell; sprzątanie znaczników usunięcia (`_purge`).
