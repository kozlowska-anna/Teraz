# ADR 0004 — Bezpieczeństwo: hasło, PIN, blokada, szyfrowanie

- Status: **przyjęta 22.11.2026** (decyzje użytkowniczki niżej), przed wdrożeniem. Krok 0 (próba) zakończony.
- Data: 2026-11-22
- Dotyczy: [plan.md](../plan.md), sekcja 5; [ADR 0002](0002-model-danych.md); [format-kopii.md](../format-kopii.md)

## Decyzje użytkowniczki (22.11.2026)

1. **Hasło** szyfruje dane i jest podawane przy otwarciu aplikacji. **PIN** służy tylko do szybkiego odblokowania
   ekranu w trakcie pracy.
2. **Kod odzyskiwania**: jednorazowy, do wydrukowania lub zapisania poza komputerem.
3. Szyfrowanie jest **dobrowolne**, włączane w ustawieniach, z jasnym ostrzeżeniem przed włączeniem.
4. **Automatyczna blokada** po 5 minutach bez używania (czas do zmiany) oraz przycisk **„Zablokuj”**.
5. Wyłącznie **Web Crypto** wbudowane w przeglądarkę, bez nowych bibliotek. Argon2id rozważymy przy Androidzie.
6. Szyfrujemy **treść** (tytuł, opis, nazwy kategorii); **struktura zostaje jawna** (sekcja niżej).
7. Blokada przy przejściu do innej karty lub okna: **do włączenia w ustawieniach, domyślnie wyłączona**.
8. Po **8 godzinach** blokady (i po 5 błędnych PIN-ach, zamknięciu lub przeładowaniu karty) potrzebne jest hasło.

## Co chronimy i przed kim

| Zagrożenie | Chroni? | Jak |
|---|---|---|
| Ktoś kopiuje profil przeglądarki albo pliki bazy (kradzież laptopa, kopia dysku) | **tak**, jeśli hasło jest mocne | treść jest zaszyfrowana, klucz nie leży na dysku |
| Ktoś siada przy komputerze, gdy aplikacja jest otwarta, ale zablokowana | **tak** | blokada ekranu; po 5 błędnych PIN-ach klucz jest usuwany z pamięci i trzeba podać hasło |
| Ktoś siada przy **odblokowanej** aplikacji | nie | to samo co odblokowany telefon; pomaga krótki czas automatycznej blokady |
| Złośliwe rozszerzenie przeglądarki, XSS, złośliwe oprogramowanie na komputerze | nie | widzą to, co widzi strona. Ograniczamy XSS: ścisłe CSP (już jest), tylko `textContent` |
| Odgadnięcie PIN-u z kopii plików | nie dotyczy | PIN nie odszyfrowuje danych, tylko odsłania ekran w trakcie sesji |
| Zapomniane hasło | — | kod odzyskiwania; bez obu **dane są nie do odzyskania** (nie ma tylnych drzwi) |

## Klucze

- **Klucz danych (DEK)**: losowy AES-GCM 256 bit, tworzony raz przy włączeniu szyfrowania. Wyciągalny tylko
  w chwili opakowania (wymóg `wrapKey`); po odpakowaniu zawsze `extractable: false`. Szyfruje treść.
- **Klucz z hasła (KEK)**: PBKDF2-SHA-256, losowa sól 16 B, liczba iteracji dobrana tak, żeby wyprowadzenie trwało
  ok. 1 s w Firefoksie na komputerze użytkowniczki (zapisana przy kluczu, żeby dało się ją później podnieść).
  Przyjęte: **600 000** (próba, sekcja niżej).
- **Klucz z kodu odzyskiwania**: kod to 160 losowych bitów, 8 grup po 4 znaki base32 Crockforda (bez I, L, O, U;
  przy wpisywaniu O = 0, I/L = 1), np. `7KQ4-…`, więc wystarczy mu
  zwykłe HKDF; nie da się go zgadnąć.
- W magazynie `meta` leżą tylko **opakowane** kopie DEK (AES-KW): jedna kluczem z hasła, jedna kluczem z kodu
  odzyskiwania. ~~Zmiana hasła = ponowne opakowanie DEK, bez przeszyfrowywania danych.~~ **Zmiana od 25.11.2026
  (krok 4e):** zmiana hasła i nowy kod odzyskiwania **wymieniają DEK** — nowy klucz, nowe hasło (albo to samo przy
  samym nowym kodzie) i zawsze nowy kod; cała treść jest szyfrowana na nowo (stan `rekeying`). Powód: stara kopia
  zapasowa ze starym hasłem otwierałaby inaczej także wszystko nowsze. Kod musi być nowy, bo aplikacja nie zna
  starego. „Nie pamiętam hasła” (kod + nowe hasło) nadal tylko opakowuje DEK na nowo — zapomnienie to nie wyciek.
  Szczegóły: [projekt-zaszyfrowane-kopie.md](../projekt-zaszyfrowane-kopie.md), D3 i krok 4e.
- Odpakowany DEK istnieje tylko w pamięci karty. Zamknięcie lub przeładowanie karty = trzeba podać hasło.
  Każda karta odblokowuje się osobno.

## Co szyfrujemy, a co zostaje jawne (przyjęte 22.11.2026)

Ograniczenie techniczne: transakcja IndexedDB kończy się, gdy kod czeka na coś spoza bazy, a szyfrowanie w Web Crypto
jest asynchroniczne. Cała obecna logika (wykonanie serii, cofanie, wykrywanie zmian z innej karty) czyta i zapisuje
rekordy w **jednej** transakcji, więc w transakcji nie da się nic odszyfrować.

**Propozycja:** szyfrujemy **treść**, struktura zostaje jawna.

- Szyfrowane: **tytuł i opis** przypomnienia, **nazwy kategorii**. Jedno pole `enc = {iv, ct}` zamiast `title`/`notes`.
- Jawne: `id`, terminy, stan (otwarte/wykonane/usunięte), daty zmian, kolejność „Na teraz”, odnośnik do serii,
  **reguła powtarzania**.
- Co zdradzają jawne pola komuś z kopią plików: ile jest spraw, kiedy są terminy, co i jak często się powtarza,
  kiedy coś wykonano. **Nie** zdradzają, czego sprawy dotyczą.
- Zalety: logika magazynu prawie się nie zmienia (szyfrowanie przed transakcją, odszyfrowanie po), wyszukiwanie
  działa w pamięci jak dziś, migracja zmienia tylko dwa pola. Najmniejsze ryzyko utraty danych.
- Alternatywa: szyfrować całe rekordy. Wymaga przepisania magazynu na model „wszystko w pamięci + wersje”, z nowym
  wykrywaniem konfliktów między kartami. Znacznie więcej pracy i ryzyka; można do niej wrócić przy synchronizacji.

Nowe wystąpienie serii **kopiuje** zaszyfrowaną treść poprzednika bez zmian (ten sam `iv` i `ct` dla tej samej
treści jest bezpieczny; nowy `iv` dostaje dopiero zmieniona treść). Każde zaszyfrowanie nowej treści ma nowy,
losowy 96-bitowy `iv`. Dane dodatkowe (AAD) = **nazwa pola** (tytuł nie podmieni się w opis). Celowo **bez `id`
rekordu**: wtedy następca w serii musiałby dostać treść zaszyfrowaną na nowo wewnątrz transakcji, a tego nie da się
zrobić. Skutek: ktoś z prawem **zapisu** do plików bazy mógłby zamienić tytuły dwóch spraw. Taka osoba może też po
prostu wszystko usunąć, więc nie traktujemy tego jako osobnego zagrożenia; odczytu treści to nie umożliwia.

## PIN i blokada

- PIN (4–8 cyfr) ustawiany przy włączeniu szyfrowania. Na dysku leży tylko jego skrót (PBKDF2, osobna sól). Złamanie
  go z kopii plików nic nie daje, bo PIN nie otwiera danych.
- **Blokada ekranu** (po 5 min bezczynności, przycisk „Zablokuj”, przy ukryciu karty — jeśli włączone w ustawieniach): treść znika
  z widoku i z DOM, klucz zostaje w pamięci. Odblokowanie PIN-em.
- **5 błędnych PIN-ów** albo blokada dłuższa niż 8 h: klucz jest usuwany z pamięci, potrzebne hasło.
- Bezczynność = brak klawiszy, kliknięć i dotyku w aplikacji. Licznik działa także przy ukrytej karcie (sprawdzamy
  upływ czasu przy powrocie, nie ufamy samemu zegarowi `setTimeout`).
- Bez szyfrowania blokady nie ma — sama blokada ekranu bez szyfrowania dawałaby fałszywe poczucie bezpieczeństwa.

## Kopie zapasowe

- Przy włączonym szyfrowaniu eksport jest **domyślnie zaszyfrowany**: plik zawiera opakowane kopie DEK (hasłem
  i kodem odzyskiwania) oraz zaszyfrowane dane. Nowy `formatVersion` 3; import formatów 1 i 2 nadal działa.
- Kopię otwiera hasło **z chwili eksportu** albo kod odzyskiwania z tamtej chwili. Po zmianie hasła stare kopie
  nadal wymagają starego hasła — interfejs mówi to przy zmianie hasła.
- Eksport jawny zostaje możliwy (np. przejście do innej aplikacji), z wyraźnym ostrzeżeniem.

## Włączenie i wyłączenie szyfrowania (migracja)

1. Obowiązkowa świeża kopia (jak przy migracji v1 → v2).
2. Ekran z ostrzeżeniem: utrata hasła i kodu = utrata danych; podanie hasła dwa razy; pokazanie kodu odzyskiwania
   i potwierdzenie, że jest zapisany (wpisanie jego fragmentu).
3. Zaszyfrowanie treści w paczkach; każdy rekord zapisany z `enc` i **sprawdzony odczytem** przed usunięciem
   jawnego `title`/`notes`. Przerwanie w trakcie (zamknięcie karty) zostawia rekordy częściowo jawne, ale spójne;
   kolejne otwarcie dokańcza.
4. Nowa wersja bazy (`DB_VERSION` 3) z polem `enc`; stara karta jest blokowana jak przy poprzedniej migracji.
5. Wyłączenie szyfrowania: hasło, potem odwrotna operacja.
- **Nie obiecujemy wymazania** starych jawnych danych z dysku: przeglądarka może je trzymać w plikach bazy, dopóki ich
  nie skompaktuje. Mówimy to wprost na ekranie włączania.

## Plan prac (każdy krok z testami, odbiorem i osobnym zapisem)

0. **Próba w Firefoksie** (przed budową, osobna baza): czas PBKDF2 dla kilku liczb iteracji; zapis i odczyt opakowanego
   klucza; AES-GCM z AAD; odszyfrowanie po przeładowaniu strony; przechowanie `CryptoKey` w pamięci przy ukrytej karcie.
1. ✅ Moduł `app/src/crypto.js` (klucze, opakowanie, szyfrowanie pól, kod odzyskiwania, PIN) + `tests/crypto.test.js`
   (20 testów: złe hasło i kod, uszkodzenie, podmiana pola, obcy klucz, zmiana hasła, nowy kod, NFC). Hasło: co najmniej
   10 znaków; PIN: 4–8 cyfr. 22.11.2026.
2. ✅ Magazyn (`store.js`, 23.11.2026), `tests/encryption-store.test.js`:
   - na dysku: przypomnienie `{…, title: null, notes: null, enc: {title, notes}}`, kategoria `{…, name: null, enc: {name}}`;
     `validateReminder` przyjmuje obie postaci (długości treści sprawdzane na jawnej wersji przed szyfrowaniem);
   - szyfrowanie przed transakcją, odszyfrowanie wyników po niej (`openDeep`), w transakcji tylko porównania;
     edycja: porównanie z `base` na odszyfrowanej treści, a w transakcji — że zapisane `enc` jest nadal to samo;
   - wiersz `meta.encryption` = `{keyId, token, state: migrating|on|disabling, keyring}`; `token` jest nowy przy
     każdym zapisie wiersza (zmiana stanu, hasła, kodu). Każda transakcja zapisu porównuje `keyId`, `token` i `state`
     z tym, co zna karta — inna postać = `EncryptionChangedError`, nic nie zapisane. Dzięki temu karta kończąca
     włączanie nie zapisze niczego, gdy inna już wyłącza, a stary pęk kluczy nie nadpisze nowego hasła;
   - jeśli inna karta dokończyła tę samą pracę (ten sam klucz, ten sam kierunek), karta przejmuje jej wynik zamiast
     zgłaszać błąd; przy stałym dopływie zmian włączanie/wyłączanie ma górną granicę liczby paczek;
   - uszkodzony lub nieznany wiersz (np. nieznany stan, brak `keyId` albo `token`, zły pęk) **nigdy** nie oznacza
     „wyłączania”: wszystko poza `getEncryption` kończy się `EncryptionCorruptError`, baza zostaje bez zmian;
   - zablokowana baza: działa tylko `getEncryption`, `unlock`, `recoverWithCode` (reszta: `LockedError`);
   - włączanie w dwóch krokach: `prepareEncryption(hasło)` tworzy klucz i kod odzyskiwania **tylko w pamięci**
     (baza bez zmian), interfejs pokazuje kod i czeka na potwierdzenie, dopiero `confirmEncryption()` zapisuje
     klucz i szyfruje treść. Przerwanie szyfrowania nie może więc zostawić kodu, którego nikt nie widział;
   - włączanie/wyłączanie paczkami, rekord zmieniany tylko, jeśli od odczytu się nie zmienił; przy szyfrowaniu
     sprawdzenie odczytem przed zapisem; `updatedAt` bez zmian; przerwanie → dokończenie przy odblokowaniu;
   - **`DB_VERSION` 3** bez zmian w danych: odcina karty ze starszym kodem; 2 → 3 bez ekranu aktualizacji
     (`upgradeNeedsConsent`); format kopii zostaje 2 (`backupFormatForDb`);
   - przegląd Codex 23.11.2026: 4 uwagi + brakujące testy, wszystkie trafne i poprawione (token wiersza, kolejność
     kodu odzyskiwania, blokada jawnego eksportu, uszkodzony wiersz); testów 20, razem 264/264;
   - potwierdzenie Codex 23.11.2026: uwagi 1, 3, 4 zamknięte; dwie dalsze poprawki: (a) eksport i „kopia przed
     migracją” sprawdzają wiersz szyfrowania w TEJ SAMEJ transakcji co odczyt danych (stara jawna karta nie wyeksportuje
     danych tuż po rozpoczęciu szyfrowania w innej karcie); (b) zapis wiersza szyfrowania sprawdza wiersz, z którego
     zbudowano zmianę (`saveRow(expected, next)`), a nie bieżący stan karty — z dwóch równoległych operacji w jednej
     karcie (np. zmiana hasła i nowy kod) jedna wygrywa, druga niczego nie nadpisuje. Rozmiar paczki sprawdzany przed
     zmianą bazy. Testów 24, razem 268/268;
   - 3. potwierdzenie Codex 23.11.2026: obie poprawki prawidłowe, magazyn gotowy do podłączenia ekranów. Jedna uwaga:
     hak testowy migracji był osiągalny przez `confirmEncryption`/`unlock` i dostawał rekordy do zapisu — przeniesiony
     do `openStore({testHooks})`, wywoływany bez argumentów. Testów 25, razem 269/269.
   Do kroku 4: przy włączonym szyfrowaniu **eksport jest zablokowany** (`PlainExportBlockedError`) — jawny plik byłby
   wyciekiem; wróci jako kopia zaszyfrowana (format 3), a jawny eksport tylko z osobnym ostrzeżeniem. „Kopia przed
   migracją” (`readCurrentData`) odmawia pracy na zaszyfrowanej bazie (przy przyszłej migracji trzeba ją przerobić).
3. Ekrany i blokada. Decyzje 23.11.2026: ustawienia jako sekcja „Bezpieczeństwo” w panelu „Dane”; kod odzyskiwania
   tylko na ekranie i do wydruku (bez schowka i pliku); potwierdzenie kodu przez wpisanie dwóch losowych grup; czas
   automatycznej blokady 1, 5 (domyślnie), 15 albo 30 min, bez „nigdy”. Części:
   - 3a. ✅ Magazyn (23.11.2026), `tests/lock-store.test.js` (11 testów, razem 280/280):
     - wiersz `meta.lock` = `{keyId, pin: {salt, iterations, hash} | null, autoLockMinutes, lockOnHide}`, osobno od
       wiersza szyfrowania (zmiana PIN-u czy czasu nie unieważnia innych kart; zapis nadal sprawdza znacznik
       szyfrowania). Wiersz innego klucza albo uszkodzony = brak PIN-u (odblokowanie tylko hasłem, nigdy słabiej);
     - PIN podawany przy `prepareEncryption(hasło, {pin})`, sprawdzany przed tworzeniem klucza i zapisywany w tej samej
       transakcji co klucz; zmiana PIN-u (`setPin`) wymaga hasła; wyłączenie szyfrowania usuwa wiersz blokady;
     - `lockScreen()` / `unlockScreen(pin)`: przy zablokowanym ekranie klucz zostaje w pamięci, ale magazyn odmawia
       wszystkiego poza odblokowaniem (`ScreenLockedError`); 5 błędnych PIN-ów albo ponad 8 h blokady usuwa klucz
       (potrzebne hasło); próby PIN-u idą po kolei, więc równoległe nie omijają limitu; hasło odblokowuje też ekran;
     - liczenie bezczynności i ukrycia karty należy do interfejsu (3d), magazyn dostaje tylko `lockScreen`.
   - 3b. ✅ Włączanie (23.11.2026, `app/src/security-ui.js`; panel „Kopia zapasowa i bezpieczeństwo”):
     ostrzeżenie → obowiązkowa świeża kopia w tym przebiegu → hasło i PIN (dwa razy, błędy przy polach) →
     kod odzyskiwania na ekranie i „Drukuj” (drukuje się sam kod; po wydruku element jest czyszczony) → wpisanie
     dwóch losowych grup (O = 0, I/L = 1, bez wielkości liter) → szyfrowanie z paskiem postępu (`onProgress` w
     magazynie: same liczby, błąd paska nie przerywa pracy) → podsumowanie z przypomnieniem o starych kopiach.
     Do potwierdzenia grup baza się nie zmienia; „Anuluj” usuwa klucz i kod z pamięci. Przy włączonym szyfrowaniu
     przycisk eksportu jest wyłączony z wyjaśnieniem. Sprawdzone w przeglądarce wbudowanej (baza testowa),
     281/281 testów. Odbiór ręczny razem z 3c (bez ekranu hasła przeładowanie zaszyfrowanej bazy nie działa).
   - 3c. ✅ Ekran hasła przy otwarciu (23.11.2026, `askPassword` w `security-ui.js`): zanim pojawi się
     jakakolwiek treść, lista i szczegóły są ukryte; złe hasło — komunikat przy polu; „Nie pamiętam hasła” — kod
     odzyskiwania i nowe hasło (kod działa dalej); przerwane włączanie/wyłączanie dokańcza się z paskiem postępu;
     uszkodzone dane szyfrowania — komunikat, aplikacja nie startuje i niczego nie zmienia. Pola z hasłem znikają
     z DOM po odblokowaniu. Sprawdzone w przeglądarce wbudowanej. Odbiór 3b+3c: `docs/test-reczny-szyfrowanie.md`
     (osobny port 8174 = osobna baza testowa).
   - ✅ **Odbiór 3b+3c 23.11.2026 w Firefoksie** (port 8174, dane testowe): części 0–6 w porządku. Uwaga z odbioru:
     przy „Nie pamiętam hasła” można ustawić to samo hasło co dotychczas — zostaje tak (nic nie psuje); przy zwykłej
     zmianie hasła w ustawieniach (3e) to samo hasło będzie odrzucane.
   - 3d. ✅ Blokada w interfejsie (23.11.2026, `main.js` — `lockApp`, `askPin` w `security-ui.js`): przycisk
     „Zablokuj” w nagłówku (tylko przy włączonym i odblokowanym szyfrowaniu); bezczynność = brak klawiszy, kliknięć,
     dotyku i kółka myszy, liczona z różnicy czasu co 10 s i przy powrocie do karty; przy ukryciu karty i przejściu
     do innego okna — gdy włączone w ustawieniach. Przy blokadzie treść znika z ekranu i z DOM (listy, szczegóły,
     etykiety przycisków z tytułem, komunikat); niezapisany tekst (dodawanie, edycja, wyszukiwanie w Historii)
     czeka w pamięci i wraca po odblokowaniu; komunikaty są wstrzymane. Ekran PIN-u: liczba pozostałych prób,
     „Użyj hasła”; po 5 błędach albo 8 h — ekran hasła z powodem. Sprawdzone w przeglądarce wbudowanej (także
     wąski ekran i brak treści w DOM po blokadzie), 281/281. Wstępny odbiór 23.11.2026 w Firefoksie (port 8174):
     „Zablokuj”, odblokowanie poprawnym PIN-em, 5 błędnych PIN-ów → hasło — działa. Bezczynność i blokada przy
     ukryciu — w odbiorze razem z 3e (ustawienia).
   - 3e. ✅ Ustawienia (23.11.2026, sekcja „Bezpieczeństwo”): czas blokady (1/5/15/30 min) i blokada przy ukryciu
     zapisują się od razu i działają bez przeładowania; zmiana hasła (wymaga obecnego; to samo hasło odrzucane także
     w magazynie, po normalizacji NFC); zmiana PIN-u (wymaga hasła); nowy kod odzyskiwania w dwóch krokach
     (`prepareRecoveryCode` → pokazanie, wydruk, wpisanie dwóch grup → `confirmRecoveryCode`; stary kod działa do
     zapisu, a zmiana hasła w międzyczasie przerywa zapis); wyłączenie szyfrowania (hasło, ostrzeżenie, pasek postępu).
     Sprawdzone w przeglądarce wbudowanej, 284/284. Odbiór 3d+3e (razem z 4c i 4e): ✅ 25.11.2026 w Firefoksie, części 7–17 `docs/test-reczny-szyfrowanie.md`.
4. Zaszyfrowane kopie (format 3). Projekt przyjęty 25.11.2026: [projekt-zaszyfrowane-kopie.md](../projekt-zaszyfrowane-kopie.md)
   (cały dokument szyfrowany jako jedna całość, import do bazy jawnej i zaszyfrowanej, jawny eksport z hasłem,
   kroki 4a–4e). Zmiana względem sekcji „Klucze”: **zmiana hasła wymieni klucz danych** (krok 4e), bo stara kopia
   ze starym hasłem otwierałaby inaczej także nowsze kopie.
5. ✅ Przegląd Codex (3a–4e, z potwierdzeniem), odbiór ręczny na danych testowych (25.11.2026), potem **włączenie na
   prawdziwych danych — 25.11.2026** (port 8173; kopia zaszyfrowana sprawdzona, jawne kopie usunięte z komputera).

## Próba (krok 0)

Strona [tests/probe-crypto.html](../../tests/probe-crypto.html), osobna baza `teraz-proba-szyfrowania`.

| Przeglądarka | PBKDF2 600 tys. | 1 mln | 2 mln | Odczyt po przeładowaniu, złe hasło, podmiana, uszkodzenie |
|---|---|---|---|---|
| Chromium (podgląd w aplikacji Claude), 22.11.2026 | 441 ms | 804 ms | 1931 ms | wszystko zgodnie z oczekiwaniem |
| Firefox 160 (komputer użytkowniczki), 22.11.2026 | 925 ms | 1546 ms | 3027 ms | wszystko zgodnie z oczekiwaniem |

Wnioski:
- **600 000 iteracji** (ok. 0,9 s w Firefoksie; zgodne z obecnymi zaleceniami dla PBKDF2-SHA-256). Liczba iteracji
  jest zapisana przy kluczu, więc można ją później podnieść przy zmianie hasła.
- **Firefox zapamiętuje wynik PBKDF2** dla tego samego hasła, soli i liczby iteracji (ponowne wyprowadzenie: 0–1 ms,
  także po przeładowaniu strony; z nową solą znowu ok. 880 ms). Ochrona danych na dysku się nie zmienia (pamięć nie
  trafia do plików, złe hasło jest odrzucane). Materiał klucza może jednak zostać w pamięci przeglądarki po blokadzie,
  aż do jej zamknięcia — to mieści się w zagrożeniu „złośliwe oprogramowanie na komputerze”, przed którym nie
  chronimy. Skutek dla wygody: pierwsze odblokowanie po uruchomieniu Firefoksa ok. 0,9 s, kolejne natychmiast.
- Krok 0 zakończony.
