# ADR 0003 — Synchronizacja: kierunek (propozycja, NIE decyzja)

- Status: **propozycja do analizy**. Nic nie jest wdrożone, żaden serwer nie działa.
- Data: 2026-11-16

## Wymagania

Każde urządzenie ma pełną lokalną kopię danych. Synchronizacja jest przyrostowa i ponawiana po rozłączeniu.
Edycje z kilku urządzeń nie mogą **nigdy po cichu znikać**, a usunięcia muszą się dać przywrócić.
Bez obowiązkowych chmur i bez wystawiania usług do internetu. Synchronizacja nie zastępuje kopii zapasowych.

## Kandydaci

| Opcja | Plusy | Minusy |
|---|---|---|
| **1. CouchDB na HP + PouchDB w aplikacji** | Dojrzała replikacja multi-master, przyrostowa i wznawialna. Konflikty są **zachowywane** jako alternatywne rewizje: wybierany jest deterministyczny zwycięzca, a przegrane wersje można pokazać i scalić. Nie piszemy własnego protokołu. | Usługa (Erlang) na HP. Trzeba skonfigurować uwierzytelnianie i TLS. PouchDB dokłada ok. 45 KB. Trzeba zmienić wnętrze `store.js`. |
| 2. Własny dziennik operacji + LWW per pole z zegarem HLC (podejście OpenTodo) | Prosty serwer, pełna kontrola. | To własny protokół, czyli dokładnie to, czego prompt każe unikać. Dużo przypadków brzegowych do przetestowania. |
| 3. CRDT (Automerge, Yjs) + serwer synchronizacji | Automatyczne scalanie. | Przerost formy przy prostych rekordach. Trudniejsze kopie zapasowe i podgląd danych. |
| 4. Synchronizacja plików (Syncthing) | Brak serwera. | Aplikacja webowa nie ma dostępu do plików. Oficjalny Syncthing na Androida został wycofany w 2024 r. |

Wstępna preferencja: **opcja 1**. Decyzję podejmiemy po krótkim prototypie w osobnym etapie.

## HP jako punkt synchronizacji: uwagi

- Gdy HP jest wyłączony, telefon dalej działa lokalnie i zsynchronizuje się, gdy HP wróci. Tego właśnie chcemy.
- Synchronizacja poza domem wymaga prywatnej sieci (np. Tailscale lub WireGuard), a nie otwierania portów do internetu. To osobna decyzja.
- Do synchronizacji wystarczy osobne konto z dostępem do jednej bazy (zasada najmniejszych uprawnień), a nie konto administratora CouchDB.
- Kopie zapasowe: okresowy eksport JSON, niezależny od replikacji. Replikacja wiernie powiela także błędy i usunięcia.

## Udostępnianie wybranych danych (np. dla strony startowej)

W przyszłości osobny, tylko do odczytu, eksport kilku pozycji „Na teraz”, a nie dostęp do całej bazy.

## Notatki do etapu 6B (25.11.2026)

Życzenie użytkowniczki: **prywatny serwer na jednym z jej laptopów** jako punkt synchronizacji (zgodne z opcją 1).
Ustalenia z rozmowy, do decyzji przy próbie serwera:

- CouchDB działa jako **usługa systemowa** na obu systemach (Ubuntu: systemd, Windows: usługa Windows) — w tle,
  startuje z komputerem, bez zalogowania; zużycie zasobów małe.
- Ograniczenie wspólne: serwer działa tylko, gdy laptop **nie śpi**. Na zasilaczu można ustawić, że zamknięcie klapy
  nie usypia. Wyłączony serwer niczego nie psuje — urządzenia czekają ze zmianami.
- Kandydaci:
  - **HP z Ubuntu — komputer główny.** Serwer działa, gdy użytkowniczka pracuje; prosto, bez dodatkowego sprzętu.
  - **Dell z Windows — komputer drugi.** Sens tylko, jeśli może stać stale włączony na zasilaczu (wtedy synchronizacja
    działa też, gdy HP jest wyłączony lub poza domem). Windows Update bywa przyczyną krótkich przerw (restarty).
  - Na przyszłość: mały komputer zawsze włączony (np. Raspberry Pi / mini PC), jeśli dostępność zacznie przeszkadzać.
- Otwarte pytania: który laptop bywa częściej włączony; synchronizacja tylko w domu czy też poza nim (wtedy prywatna
  sieć, np. Tailscale / WireGuard, bez otwierania portów).
- Bez zmian: serwer widzi tylko szyfrogramy (end-to-end, ADR 0004); konflikty rozwiązują urządzenia; synchronizacja
  nie zastępuje zaszyfrowanych kopii zapasowych.
- **Decyzja użytkowniczki (25.11.2026): serwer na HP z Ubuntu** (komputer główny). Szczegóły (instalacja, uśpienie,
  dostęp poza domem) — przy próbie serwera w etapie 6B.
- **Zmiana kolejności (26.11.2026, decyzja użytkowniczki):** próba serwera najpierw na **Dellu z Windows** (prościej,
  ten komputer), docelowo nadal HP z Ubuntu. Plan i sprawy do rozstrzygnięcia: [projekt-synchronizacja.md](../projekt-synchronizacja.md).
