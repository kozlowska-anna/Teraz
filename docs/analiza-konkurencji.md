# Analiza konkurencji (Etap 0)

Źródło: README i strony repozytoriów odczytane 2026-11-16. Daty wydań nie były widoczne.
Nie czytano jeszcze dokumentacji szczegółowej (np. `SPECS.md` w Cfait, `docs/sync.md` w OpenTodo, wiki Super Productivity).
Żadnego kodu ani interfejsu nie skopiowano.

| Projekt | Licencja | Technologia | Dane lokalne | Synchronizacja | Konflikty |
|---|---|---|---|---|---|
| OpenTodo | AGPL-3.0 | React PWA + serwer Go/SQLite | IndexedDB jako źródło prawdy, pełna kopia na urządzeniu | Własny serwer, dziennik operacji | LWW per pole z HLC i id urządzenia; notatki scalane znak po znaku |
| Cfait | GPL-3.0 | Wspólny rdzeń w Rust; TUI, GUI i natywny Android | Lokalnie, kolekcja „Local” | CalDAV | Opisane w SPECS.md (nieczytane) |
| OpenTodoList | GPL-3.0+ | C++/Qt 5 | Katalog zwykłych plików | WebDAV, Nextcloud, Dropbox albo dowolne narzędzie do synchronizacji plików | Brak informacji |
| Super Productivity | MIT | Angular + Electron + Capacitor (wg plików repo) | Wybór użytkownika | Własny SuperSync (E2E, do samodzielnego hostowania), Dropbox, WebDAV | Brak informacji w README |
| Tasks.org | GPL-3.0 | Kotlin, Android (wersja desktop w fazie alfa) | Brak informacji | CalDAV, DAVx⁵, EteSync, Google Tasks i inne | Brak informacji |

## Wnioski dla Teraz

1. **OpenTodo potwierdza wybrany kierunek**: PWA z IndexedDB jako źródłem prawdy i synchronizacją w tle.
   Pokazuje też koszt: własny protokół (log operacji, HLC) to tysiące commitów pracy.
2. **Super Productivity** używa tego samego układu, który rekomendujemy (wspólny kod webowy + Capacitor na Androidzie).
   To argument, że wariant B z ADR 0001 sprawdza się w praktyce.
3. **CalDAV** (Cfait, Tasks.org) to standard dający interoperacyjność, ale wymaga serwera CalDAV i mapowania na VTODO.
   Pozycja „Na teraz” i kolory kategorii nie mają tam naturalnego odpowiednika. Na razie odkładamy.
4. Wszystkie projekty deklarują brak telemetrii i brak obowiązkowego konta. To zgodne z zasadami Teraz.
5. Licencje AGPL i GPL oznaczają, że kopiowanie kodu wymagałoby objęcia Teraz tą samą licencją. Inspirujemy się wyłącznie koncepcjami.
