# Projekt: Teraz na Androidzie (etap 6A)

- Status: **przyjęty kierunek 25.11.2026** — użytkowniczka zgodziła się na podział etapu 6 i start od próby (krok 0).
- Dotyczy: [ADR 0001](adr/0001-architektura.md) (powłoka Capacitor), [ADR 0003](adr/0003-synchronizacja-kierunek.md)
  (synchronizacja — etap 6B), [ADR 0004](adr/0004-bezpieczenstwo.md) (szyfrowanie), [plan.md](plan.md), etap 6.
- Telefon: Redmi Note 13 Pro, HyperOS. Komputer do budowania: Windows 11 (ten sam, na którym działa Teraz).

## Decyzje (25.11.2026)

1. **Etap 6 dzielimy na dwa:**
   - **6A — Android bez synchronizacji.** Teraz działa na telefonie samodzielnie. Dane między urządzeniami
     przenosi **zaszyfrowana kopia** (eksport na komputerze → import na telefonie; format 3 już działa).
   - **6B — synchronizacja** (ADR 0003) — osobno, później: serwer, szyfrowanie end-to-end, konflikty.
2. **Krok 0 to próba na prawdziwym telefonie, zanim zbudujemy cokolwiek wokół** (lekcja z CopyPasteBin:
   najpierw potwierdzić zachowanie platformy).
3. Powłoka: **Capacitor** (ADR 0001, wariant B): ten sam kod HTML/JS w WebView, APK instalowane ręcznie,
   bez Google Play.

## Jak to działa (dla porządku)

- **WebView** — przeglądarka (Chromium) wbudowana w aplikację; wyświetla `app/` tak jak Firefox na komputerze.
- **Capacitor** — cienka warstwa: pakuje pliki strony do APK, serwuje je pod bezpiecznym adresem
  (`https://localhost` wewnątrz aplikacji, więc Web Crypto działa) i daje dostęp do funkcji telefonu
  (pliki, udostępnianie, powiadomienia) przez wtyczki.
- **APK** — plik instalacyjny aplikacji Androida. Budujemy go na komputerze, instalujemy na telefonie kablem
  albo przenosząc plik.
- **Dane na telefonie** są osobne od danych na komputerze (inna baza w innym urządzeniu). Do czasu 6B łączy je
  tylko kopia zapasowa.

## Krok 0: próba na telefonie

Najmniejsza możliwa aplikacja Capacitor, która otwiera **stronę testów** (`tests/`) i osobną stronę próby.
Nie zmienia nic w `app/`.

| # | Co sprawdzamy | Dlaczego | Jak |
|---|---|---|---|
| 0.1 | Pełny zestaw testów (obecnie 332) w WebView telefonu | Czy logika, IndexedDB i Web Crypto działają tak samo | `tests/index.html` w APK |
| 0.2 | Czas PBKDF2 600 000 iteracji | Na komputerze ok. 0,9 s; na telefonie może być kilka razy dłużej przy każdym otwarciu | strona próby (jak `tests/probe-crypto.html`) |
| 0.3 | Trwałość IndexedDB: zamknięcie aplikacji, „wymuś zatrzymanie”, restart telefonu, czyszczenie pamięci HyperOS | Dane nie mogą znikać | zapis znacznika, odczyt po każdym kroku |
| 0.4 | Zapis pliku (eksport) i wybór pliku (import) | Pobieranie przez link `download` w WebView prawdopodobnie nie działa — trzeba będzie „Udostępnij / Zapisz” | przycisk zapisu i `<input type=file>` na stronie próby |
| 0.5 | Schowek (kopiowanie treści przypomnienia) | Codzienna funkcja | `navigator.clipboard.writeText` |
| 0.6 | Gest „wstecz” | Ma wracać z detali na listę, nie zamykać aplikacji | nawigacja na stronie próby |
| 0.7 | Klawiatura ekranowa | Czy nie zasłania pola i przycisków | pole tekstowe u dołu ekranu |

Wynik każdej pozycji zapisujemy w tym pliku (sekcja „Wyniki kroku 0”). Dopiero na tej podstawie projektujemy
kroki 6A.1+.

### Wstępny zarys dalszych kroków (do potwierdzenia po kroku 0)

- 6A.1 — powłoka dla `app/` (prawdziwa aplikacja), ikona, nazwa, wersja; uprawnienia minimalne (bez internetu,
  jeśli niepotrzebny).
- 6A.2 — eksport i import kopii przez mechanizm Androida (zależnie od wyniku 0.4).
- 6A.3 — dopasowanie interfejsu do telefonu (dotyk, szerokość, klawiatura, „wstecz”).
- 6A.4 — (osobna decyzja) powiadomienia lokalne o terminach; na HyperOS wymagają zgody na alarmy
  i wyłączenia oszczędzania baterii dla aplikacji.
- Decyzja z wyniku 0.2: liczba iteracji na telefonie / Android Keystore (plan, sekcja 5).

## Narzędzia (instalacja na komputerze)

| Narzędzie | Po co | Uwagi |
|---|---|---|
| **Node.js LTS** (z npm) | Capacitor to narzędzie z ekosystemu Node; tylko do budowania, nie trafia do aplikacji | Teraz nadal nie ma kroku budowania dla wersji desktopowej |
| **Android Studio** | Android SDK, kompilacja APK, ewentualnie emulator | ok. 10–15 GB; zawiera własną Javę (JDK) |

Na komputerze jest stara Java 8 w `PATH` — przy budowaniu wskażemy Javę z Android Studio (`JAVA_HOME`), żeby
Gradle nie wziął starej.

Katalog powłoki: osobny folder w repozytorium (np. `android-shell/` dla próby), z własnym `package.json`; zależności
(`node_modules`) i pliki budowania nie trafiają do repozytorium.

## Telefon

- **Instalacja przez kabel:** opcje programisty (7× „Wersja systemu operacyjnego” w „O telefonie”), potem
  „Debugowanie USB” i na HyperOS zwykle też „Instaluj przez USB” — ta opcja bywa wymaga zalogowania do konta Xiaomi.
- **Bez kabla/konta:** zbudowany APK przenosimy na telefon (np. kablem jako plik, przez chmurę) i instalujemy
  z menedżera plików po zgodzie na „instalację z nieznanych źródeł” dla tej jednej aplikacji.

## Wyniki kroku 0 (25.11.2026)

Aplikacja próbna: `android-probe/` (Capacitor 8.6.2, `app.teraz.probe`), APK debug 4,2 MB, przeniesione na telefon
plikiem (bez kabla). Telefon: Redmi Note 13 Pro (23117RA68G), **HyperOS 3.0.307.0** (WNFMIXM.C10), **Android 16**
(BP2A.250605.031.A3, poprawki zabezpieczeń 2026-09-01), WebView **Chrome 159**, 8 rdzeni, 8 GB. 26.11.2026 telefon dostał
aktualizację do **HyperOS 3.0.308.0** (Android 16 ten sam build, poprawki zabezpieczeń 2026-11-01); po niej: wszystkie testy
przechodzą, znaczniki z 25.11 przetrwały aktualizację systemu, PBKDF2 158 ms (bez zmian), WebView nadal Chrome 159.
Wyniki zgłoszone przez użytkowniczkę ze strony próby (`android-probe/web/probe.html`).

| # | Wynik | Wniosek |
|---|---|---|
| 0.1 | **Wszystkie testy Teraz przechodzą** w WebView telefonu (332/332) | Logika, IndexedDB i Web Crypto działają bez zmian |
| 0.2 | PBKDF2: **156 ms** (600 tys.), 163 ms (ponownie, bez pamięci podręcznej), 355 ms (1 mln) | Telefon ok. 6× szybszy niż Firefox na komputerze (0,9 s). 600 tys. zostaje; brak powodu do zmian |
| 0.3 | Znaczniki przetrwały ponowne otwarcie, **restart telefonu** i **czyszczenie pamięci podręcznej** HyperOS; `persisted: false`, limit 10 GB | Dane w prywatnym katalogu aplikacji są trwałe |
| 0.4 | Link pobierania (`<a download>`) — **nic się nie zapisuje**; `navigator.share` — **niedostępne**; wybór pliku (`<input type=file>`) — **działa** | Import kopii działa bez zmian; **eksport wymaga mechanizmu Androida** (wtyczka) |
| 0.5 | Schowek: zapis i wklejenie działają | Bez zmian |
| 0.6 | Przycisk/gest „wstecz” **zamyka aplikację** zamiast cofać w historii strony | Potrzebna obsługa przycisku „wstecz” (wtyczka `@capacitor/app`) |
| 0.7 | Pole i przycisk przy dolnej krawędzi osiągalne z klawiaturą | Bez zmian na start; do obejrzenia w prawdziwym interfejsie |
| — | Bezpieczny kontekst `https://localhost`, `crypto.subtle` dostępne | Szyfrowanie Teraz działa w powłoce |

Budowanie: Android Studio dostarcza Javę 25, a Gradle 8.14 (szablon Capacitora 8) obsługuje najwyżej 24 —
budujemy z **JDK 21 (Eclipse Temurin)** wskazanym przez `JAVA_HOME` tylko na czas budowania. Pierwsze budowanie
8 min (pobieranie zależności).

## Plan 6A po kroku 0 (propozycja)

Znaleziska, o które nikt nie pytał, a które trzeba załatwić **przed** prawdziwymi danymi na telefonie:

- **Klucz podpisu.** Android instaluje aktualizację tylko z tym samym podpisem. Klucz „debug” jest inny na każdym
  komputerze — APK zbudowane później na HP nie zaktualizowałoby aplikacji z Windows; zostałoby odinstalowanie,
  czyli **utrata danych na telefonie**. Potrzebny własny klucz (keystore) z hasłem w menedżerze haseł i kopią poza komputerem.
- **Kopia aplikacji w chmurze Google.** Szablon ma `android:allowBackup="true"` — Android może wysyłać dane
  aplikacji do kopii Google. Treść jest zaszyfrowana, ale zgodnie z zasadą „bez obowiązkowych chmur” ustawiamy `false`.
- **Uprawnienie INTERNET.** Szablon je dodaje; w 6A aplikacja nie potrzebuje sieci (pliki są w APK). Usuwamy
  i sprawdzamy, że działa bez niego (6B doda je z powrotem dla synchronizacji).
  **Aktualizacja 28.11.2026 (Teraz 0.2.0, etap 6B.5c):** INTERNET wraca — wyłącznie dla synchronizacji, za zgodą
  użytkowniczki; ruch nieszyfrowany zablokowany (`network_security_config.xml`, `usesCleartextTraffic="false"`,
  tylko systemowe urzędy certyfikacji). Adresy ogranicza aplikacja: CSP `https://*.ts.net` i walidacja adresu.

Kroki:

- **6A.1–6A.3 ✅ odebrane 26.11.2026 na telefonie** (Teraz 0.1.1, test-reczny-android-0.1.0.md).
- **6A.1 — powłoka dla `app/`**: `app.teraz`, nazwa „Teraz”, ikona, wersja; własny klucz podpisu; `allowBackup=false`;
  bez INTERNET. Odbiór: instalacja, działanie offline, testy na telefonie.
- **6A.2 — eksport kopii na telefonie** — ✅ kod 25.11.2026 (do odbioru na telefonie): `app/src/platform.js`, zapis wtyczką `@capacitor/filesystem` do **Dokumenty/Teraz**, bez nadpisywania kopii z tego samego dnia („(2)”, „(3)”…), komunikat podaje miejsce; na komputerze bez zmian (pobieranie). Import bez zmian. Wtyczka nie dodaje uprawnień.
  Odbiór: kopia zaszyfrowana z komputera → telefon i z powrotem.
- **6A.3 — „wstecz” i dotyk** — ✅ „wstecz” w kodzie 25.11.2026 (`handleBack` w `main.js`, wtyczka `@capacitor/app`): blokada → schowanie aplikacji; szczegóły/edycja → jak Escape; pasek terminu/kalendarz → zamknięcie; panel kopii → zwinięcie; lista → schowanie aplikacji. Do zrobienia: przegląd
  interfejsu na telefonie.
- **6A.4 — przeniesienie prawdziwych danych** — ✅ 26.11.2026: użytkowniczka zaimportowała zaszyfrowaną kopię z komputera
  i włączyła szyfrowanie na telefonie (własne hasło, PIN, kod odzyskiwania). Do czasu 6B dane na obu urządzeniach
  są niezależne; ponowne przeniesienie kopią ZASTĘPUJE wszystkie dane na urządzeniu docelowym.
- Później, osobno: powiadomienia o terminach (zgoda na alarmy, bateria w HyperOS), 6B — synchronizacja (HP, ADR 0003).
