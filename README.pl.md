# T¹ Teraz

> Nie wszystko naraz. Masz to w Teraz.

*[English version](README.md)*

**Teraz** to prywatna aplikacja do przypomnień, terminów i codziennych priorytetów, działająca przede wszystkim
lokalnie. Działa offline, bez konta i bez telemetrii. Dane zostają na Twoim urządzeniu; opcjonalna synchronizacja
idzie przez serwer, który uruchamiasz sama albo sam i który widzi wyłącznie zaszyfrowane rekordy.

**Stan: wczesna wersja robocza (0.2.x), używana na co dzień przez autorkę.** Nie ma jeszcze opublikowanych
plików do instalacji — zobacz [Uruchomienie](#uruchomienie).

## Funkcje

- **Przypomnienia jak karteczki** — tytuł (albo sam tekst: pierwsza linia staje się tytułem), opcjonalny opis
  i opcjonalny termin z dostępnego kalendarza. Edycja, usuwanie, kopiowanie — zawsze z „Cofnij”.
- **„Na teraz”** — krótka, ręcznie wybrana lista priorytetów we własnej kolejności. Aplikacja niczego nie dodaje
  tam sama. Można ją wyłączyć w Ustawieniach.
- **„7 dni”** — zaległe, najbliższe 7 dni pogrupowane po dniach, potem sprawy bez terminu.
- **Zadania cykliczne** — stały harmonogram (co N dni, tygodni, miesięcy, wybrane dni tygodnia) albo „N od wykonania”;
  miesiące kalendarzowe, nie liczba dni; każde wykonanie osobno w Historii.
- **Historia** — wykonane sprawy z wyszukiwaniem i „Przywróć”.
- **Kopie zapasowe** — eksport i import (z podglądem, atomowo), jawne albo zaszyfrowane.
- **Bezpieczeństwo** — opcjonalne szyfrowanie bazy na urządzeniu (hasło, kod odzyskiwania), blokada PIN-em.
- **Synchronizacja (opcjonalna)** — między własnymi urządzeniami przez własny serwer CouchDB, dostępny tylko
  w prywatnej sieci (np. Tailscale). Każdy rekord jest szyfrowany na urządzeniu, zanim je opuści; konflikty nigdy
  nie są rozstrzygane po cichu — obie wersje zostają, a wybór należy do Ciebie.
- **Android** — ta sama aplikacja w Capacitorze (bez usług Google i bez kopii danych aplikacji w chmurze).

## Uruchomienie

Wymagania: nowoczesna przeglądarka; [Node.js](https://nodejs.org/) do lokalnego serwera.

```bash
node scripts/serve-local.mjs 8173
```

- Aplikacja: http://localhost:8173/app/
- Testy: http://localhost:8173/tests/ (tytuł strony pokazuje `PASS n/n`)

Serwer nasłuchuje wyłącznie na pętli zwrotnej (127.0.0.1 i ::1) i podaje tylko `app/` i `tests/`.
Na Windows jest też `scripts/serve.ps1`; `scripts/teraz-autostart.vbs` uruchamia serwer po zalogowaniu.

**Android:** `android-app/` to projekt Capacitora (`npm run sync`, potem wydanie z Gradle podpisane własnym
kluczem — ustawienia podpisu są czytane z pliku poza repozytorium).

**Serwer synchronizacji:** [docs/projekt-synchronizacja.md](docs/projekt-synchronizacja.md) — CouchDB tylko na
localhost, dostępny wyłącznie przez HTTPS w prywatnej sieci, osobne konto dla każdego urządzenia.

## Dokumentacja

- [docs/plan.md](docs/plan.md) — etapy i decyzje
- [docs/adr/](docs/adr/) — decyzje architektoniczne: architektura, model danych, kierunek synchronizacji, bezpieczeństwo
- [docs/format-kopii.md](docs/format-kopii.md) — format pliku kopii zapasowej
- `docs/projekt-*.md` — projekty techniczne (zadania cykliczne, zaszyfrowane kopie, Android, synchronizacja)
- [docs/pomysly-na-pozniej.md](docs/pomysly-na-pozniej.md) — pomysły na później

Instrukcje odbiorów ręcznych z czasu rozwoju są w prywatnym repozytorium deweloperskim.

## Zasady

- Bez zależności z zewnątrz, dopóki nie są naprawdę potrzebne (jedyna biblioteka w aplikacji to PouchDB,
  dołączona razem z licencją).
- Treści wstawiane wyłącznie przez `textContent`; restrykcyjne CSP; żadnych żądań sieciowych poza własnymi plikami
  aplikacji i — po włączeniu — własnym serwerem synchronizacji.
- Każdy etap przechodzi testy automatyczne i ręczny odbiór autorki, zanim zostanie uznany za gotowy.

## Jak powstaje

Projekt, decyzje i odbiór każdego etapu należą do autorki. Kod, testy i dokumentację tworzy we współpracy
z asystentem AI Claude (Anthropic) w Claude Code; większe zmiany dodatkowo przegląda Codex (OpenAI), a każdą uwagę
z przeglądu rozstrzyga autorka.

## Licencja

Copyright (C) 2026 Anna Kozłowska. Licencja **GPL-3.0-or-later** — zobacz [LICENSE](LICENSE) i [NOTICE](NOTICE).
