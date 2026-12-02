# ADR 0001 — Architektura i technologia

- Status: **przyjęta na Etap 0**, do potwierdzenia przed Etapem „Android”
- Data: 2026-11-16

## Kontekst

Teraz ma działać na Ubuntu (w tym 26.04 LTS), Windows 11 i Androidzie (Redmi Note 13 Pro, HyperOS),
offline-first, bez konta i telemetrii, z możliwością prywatnej synchronizacji. Preferowany jest wspólny kod.

## Rozważane podejścia

### A. Czysta PWA (HTML/CSS/JS, IndexedDB)

| Kryterium | Ocena |
|---|---|
| Ergonomia | Dobra. Na Windows i Ubuntu instaluje się z Chrome, Chromium lub Edge. Firefox (domyślny w Ubuntu) **nie instaluje PWA** na Linuksie. |
| Lokalna baza | IndexedDB. Przeglądarka może usunąć dane przy braku miejsca, jeśli nie przyzna `persist()`. Dane giną przy „wyczyść dane witryny”. Są przypisane do **origin** (adresu), więc zmiana adresu aplikacji oznacza nową, pustą bazę. |
| Synchronizacja | Możliwa, gdy aplikacja jest otwarta. Background Sync jest zawodny, a na Androidzie przy agresywnym oszczędzaniu baterii praktycznie nie działa. |
| Powiadomienia | **Słabe.** Nie ma niezawodnego planowania powiadomień lokalnych (Notification Triggers porzucono). Web Push wymaga serwera i usług push producenta przeglądarki (na Androidzie Google FCM), co kłóci się z niezależnością. |
| Instalacja na telefonie | Wymaga hostowania aplikacji pod **HTTPS** pod stałym adresem. To trudne bez publicznego serwera. |
| Testowanie | Bardzo proste, bez narzędzi budowania. |
| Bezpieczeństwo | Mała powierzchnia ataku, sandbox przeglądarki, CSP. |
| Utrzymanie | Najniższe. |

### B. Wspólny kod webowy + cienkie powłoki natywne (Capacitor na Androidzie, opcjonalnie Tauri na desktopie)

| Kryterium | Ocena |
|---|---|
| Ergonomia | Ten sam interfejs co w A. Na Androidzie zwykła aplikacja (APK) z ikoną, bez hostowania. |
| Lokalna baza | IndexedDB w WebView albo SQLite przez wtyczkę, w prywatnym katalogu aplikacji. Przeglądarka nie usuwa tych danych. |
| Synchronizacja | Jak w A. Dodatkowo możliwe natywne zadania w tle (choć HyperOS i tak je ogranicza). |
| Powiadomienia | **Dobre.** Lokalne powiadomienia przez AlarmManager, bez Google i bez serwera. Na Androidzie 14+ dokładne alarmy wymagają zgody na „alarmy i przypomnienia”. Na HyperOS trzeba wyłączyć ograniczenia baterii dla aplikacji. |
| Testowanie | Logikę testujemy jak w A. Powłoki wymagają Android SDK lub Rust (dopiero w swoim etapie). |
| Bezpieczeństwo | Uprawnienia jawne w manifeście, minimalne: brak dostępu do sieci poza synchronizacją, brak kontaktów i lokalizacji. |
| Utrzymanie | Średnie: dochodzi aktualizowanie powłok. Kod aplikacji pozostaje jeden. |

### C. Flutter (Dart), SQLite (drift), natywnie na wszystkie platformy

| Kryterium | Ocena |
|---|---|
| Ergonomia | Bardzo dobra i natywna na każdej platformie. |
| Lokalna baza | SQLite, dojrzały i trwały. |
| Synchronizacja | Do zbudowania lub zintegrowania (np. PowerSync). Mniej gotowych rozwiązań offline-first niż w ekosystemie JS. |
| Powiadomienia | Dobre (flutter_local_notifications). |
| Testowanie | Dobre, ale wymaga pełnego SDK Fluttera i Androida od pierwszego dnia. |
| Bezpieczeństwo | Dobre. |
| Utrzymanie | Najwyższe na start: ciężki toolchain, osobny ekosystem, budowanie na każdą platformę. |

## Decyzja

**Wariant B wdrażany etapami, a Etap 0 to jego wspólny rdzeń w postaci czystej aplikacji webowej (wariant A).**

1. Cała logika i interfejs to standardowe moduły ES (bez frameworka i bez kroku budowania), więc ten sam kod trafi do każdej powłoki.
2. Na komputerach wystarczy zainstalowana PWA (Chrome, Chromium lub Edge). Tauri tylko wtedy, gdy PWA okaże się niewystarczająca.
3. Na Androidzie aplikacja Capacitor (APK instalowane ręcznie, bez Google Play). Powód: niezawodne lokalne powiadomienia, trwałe dane i brak potrzeby hostowania pod HTTPS.
4. Dostęp do danych wyłącznie przez `app/src/store.js`. Silnik (IndexedDB, SQLite, baza z replikacją) można wymienić bez ruszania interfejsu.

Uzasadnienie: najtańsze utrzymanie przy jednym kodzie. Kluczowe słabości czystej PWA (powiadomienia i trwałość na Androidzie) rozwiązuje cienka powłoka, którą dodamy dopiero wtedy, gdy będzie potrzebna. Nie przepisujemy wtedy aplikacji.

## Konsekwencje i ryzyka

- **Stały origin.** Dane IndexedDB są przypisane do adresu aplikacji. Zanim użytkowniczka zacznie wpisywać prawdziwe dane, adres na każdym urządzeniu musi być ustalony na stałe, a eksport i import musi już działać.
- **Ubuntu i Firefox.** Instalacja jako aplikacja wymaga Chromium lub Chrome (albo w przyszłości Tauri).
- **HyperOS.** Nawet natywne powiadomienia wymagają ręcznego wyłączenia oszczędzania baterii. Do opisania w instrukcji, gdy dojdziemy do powiadomień.
- **Brak TypeScriptu.** Typy opisujemy w JSDoc. TypeScript można dodać, jeśli kiedyś pojawi się krok budowania.
- Etap 0 nie ma jeszcze service workera, więc aplikacja otwiera się tylko przy działającym lokalnym serwerze.
