# Pomysły na później

> Backlog projektowy Teraz. To **nie jest zlecenie implementacji.** Dokument przechowuje koncepcje ustalone
> podczas projektowania, żeby nie zginęły, zanim przyjdzie ich kolej.
>
> Kolejność etapów, stan prac i decyzje dla najbliższych etapów opisuje **[plan.md](plan.md)**.
> Tu są moduły i pomysły wykraczające poza ten plan albo opisane w nim tylko jednym zdaniem.
>
> Ostatnia aktualizacja: 1.12.2026 (sekcja T: podświetlenie kafelków, przeciąganie, widok kalendarza).

Oznaczenia w każdej sekcji:

- ✅ **Zatwierdzone:** decyzja użytkowniczki, obowiązuje przy projektowaniu.
- 🧪 **Do eksperymentów:** pomysł wart sprawdzenia, ale nieprzesądzony.
- ❓ **Do rozstrzygnięcia:** pytanie, na które odpowiemy przy projekcie technicznym danego modułu.

Wspólna zasada dla wszystkich modułów: nie wszystko naraz, minimum wizualnego bałaganu, świadomy wybór
i pełna kontrola nad własnymi danymi.

---

## A. Moduł „Już”: pomiar czasu sesji

„Już” mierzy **rzeczywiście spędzony czas**. Nie planuje, nie ocenia i nie pilnuje.

### ✅ Zatwierdzone

- Użytkowniczka **sama wybiera**, co robi.
- **Sama uruchamia, zatrzymuje i kończy** sesję.
- Aplikacja **nie obserwuje** aktywności (szczegóły w części E).
- Działa **lokalnie, bez chmury**.
- Sesja ma: czas rozpoczęcia, czas zakończenia, rzeczywisty czas trwania i przypisany rodzaj zajęcia.
- Docelowo: **pauza, wznowienie, przegląd historii sesji**.
- Docelowo: **sumowanie czasu** według rodzaju zajęcia i zakresu dat.
- **Opis „co robiłam”** (decyzja z 20.11.2026): do każdej sesji można dopisać krótki opis wykonanej pracy.
  Opis jest opcjonalny, a sesja trafia do drzewka (sekcja C) razem z nim.
- **Podpowiadanie opisów** (decyzja z 20.11.2026): podczas wpisywania opisu pojawiają się **wcześniej użyte opisy**,
  pasujące do wpisanego początku (autouzupełnianie). Cel: ułatwić nadawanie **ujednoliconych opisów** dla tego samego zajęcia.
  Podpowiedź można wybrać myszą, palcem albo klawiaturą, ale nie trzeba: zawsze można wpisać nowy opis.
  Podpowiedzi pochodzą wyłącznie z lokalnych danych, bez sieci i bez żadnego „uczenia się” poza listą dotychczasowych opisów.
- **Opis można zmienić po zapisaniu sesji** (decyzja z 20.11.2026), więc przypadkowo wybrana podpowiedź nie jest problemem.
  Podpowiedzi są wyliczane z **aktualnych** opisów sesji, a nie przechowywane osobno. Poprawienie opisu, np. z literówką,
  sprawia, że błędna podpowiedź znika sama, bez osobnego usuwania. Zmiana opisu nie zmienia zapisanego czasu sesji.
- **Zapisywany jest rzeczywisty czas** (decyzja z 20.11.2026). Sesję zatrzymujesz, kiedy chcesz, i zapisuje się tyle,
  ile faktycznie trwała, np. 10, 25 albo 70 minut, **niezależnie od ustawionego sygnału** Zaraz (sekcja D).
- **Czas można poprawić** (decyzja z 20.11.2026). Pomiar to punkt wyjścia, a nie wyrok: nie zawsze pamięta się o kliknięciu
  na starcie, a o zapisie decyduje użytkowniczka. Można zmienić:
  - **początek trwającej sesji**, np. „zaczęłam 20 minut temu, zapomniałam kliknąć”,
  - **początek, koniec i czas trwania zapisanej sesji**.

  Sumy w drzewku przeliczają się po poprawce tak samo jak po reorganizacji gałęzi.
- **Sesje się nie nakładają** (decyzja z 20.11.2026). W danej chwili trwa najwyżej jedna sesja. Gdy robi się dwie rzeczy naraz,
  sesja dostaje ogólniejszy opis. Dzięki temu suma czasu w danym dniu nigdy nie przekracza rzeczywistego czasu.
  Wynikające z tego zachowania (decyzje z 20.11.2026):
  - **Start nowej sesji, gdy jakaś trwa = „przełączenie”:** bieżąca kończy się w tej samej chwili, a nowa od razu startuje.
    Krótki komunikat z „Cofnij”, bez blokady.
  - **Poprawka lub dodanie wstecz nachodzące na inną sesję** jest blokowane z czytelnym komunikatem wskazującym kolidującą
    sesję i jej godziny. Bez automatycznego przycinania innych sesji, żeby nic nie zmieniło się po cichu.

### ❓ Do rozstrzygnięcia

- Jak liczyć czas przy pauzach: czy sesja to jeden rekord z listą przerw, czy kilka odcinków?
- Co się dzieje, gdy sesja zostanie „zapomniana” (np. trwa 14 godzin)? Propozycja: łagodne pytanie przy następnym otwarciu
  („Sesja trwa od 14 godzin — kiedy skończyłaś?”) z możliwością od razu wpisać właściwy koniec, bez automatycznego ucinania.
- Poprawianie czasu (zasada zatwierdzona powyżej), szczegóły:
  - Czy zachowujemy oryginalny pomiar obok poprawionego? Propozycja: tak, dyskretnie (np. mała adnotacja „poprawione ręcznie”),
    żeby dało się cofnąć poprawkę i odróżnić pomiar od wpisu.
  - Czy można dodać **całą sesję wstecz**, gdy w ogóle nie została uruchomiona? Propozycja: tak, jako ten sam formularz co poprawka.
  - Walidacja: koniec musi być po początku, a sesje nie mogą się nakładać (zasada powyżej).
- Zmiana strefy czasowej i czasu letniego w trakcie sesji: czas trwania liczymy z chwil UTC, a pokazujemy lokalnie.
- **Podpowiadanie opisów:**
  - Kolejność podpowiedzi: ostatnio użyte czy najczęściej używane? Propozycja: najpierw opisy z tej samej gałęzi drzewka, potem ostatnio użyte.
  - Dopasowanie: od początku opisu czy także w środku? Bez rozróżniania wielkich liter. Czy „zolw” ma pasować do „żółw”?
  - Ile podpowiedzi pokazać naraz, żeby nie zasłaniały ekranu na telefonie? Propozycja: najwyżej 5.
  - Uwaga techniczna: wbudowana podpowiedź przeglądarki (`<datalist>`) zachowuje się różnie w Firefoksie i na Androidzie.
    Pewniejsza będzie własna, dostępna lista podpowiedzi (wzorzec WAI-ARIA „combobox”). Do sprawdzenia prototypem.

---

## B. Szybkie rozpoczęcie sesji

### ✅ Zatwierdzone

- Na ekranie głównym Już są **ostatnio używane rodzaje sesji**.
- Ostatnio używany rodzaj uruchamia się **jednym kliknięciem**.
- Kolejność wynika z **ostatniego rzeczywistego użycia**.
- Rzadsze rodzaje są w **dodatkowym menu**.
- W tym menu można **dodać nowy rodzaj** sesji.

### 🧪 Do eksperymentów

- **Przypinanie ulubionych** rodzajów niezależnie od kolejności ostatniego użycia.
- Liczba szybkich przycisków na ekranie głównym (np. 3–5), do sprawdzenia w praktyce na telefonie.

---

## C. Drzewko rodzajów sesji 🌳

To szczególnie ważna koncepcja. **Drzewko rośnie bez planu z góry**, wyłącznie w odpowiedzi na rzeczywiste potrzeby.

### ✅ Zatwierdzone: wzrost

- Na początek wystarczą **bardzo ogólne** rodzaje zajęć.
- Gdy jakieś zajęcie się powtarza, można je **doprecyzować** i utworzyć podgałęzie.
- Gałęzie rzadko używane **przestają naturalnie rosnąć**, ale **zostają w historii**.
- **Bez automatycznego** usuwania i tworzenia kategorii.
- Sesje mogą początkowo pozostawać **bez kategorii**.
- Każda sesja jest liczona **dokładnie raz**.
- **Czas rodzica** obejmuje jego własne sesje i czasy wszystkich podgałęzi.

### ✅ Zatwierdzone: reorganizacja wsteczna

- Przenoszenie gałęzi **razem z podgałęziami**.
- **Scalanie** dwóch gałęzi.
- Przypisywanie **dawnych sesji** do nowych gałęzi.
- Zmiana nazw i struktury **bez utraty historii**.
- Zachowanie **oryginalnych czasów** sesji.
- **Automatyczne przeliczanie sum** po reorganizacji.
- **Podgląd skutków** przed zatwierdzeniem scalania.
- Możliwość **cofnięcia** operacji.
- Ochrona przed **cyklami** w drzewie i przed **podwójnym naliczaniem** czasu.

### Wymagania do przyszłego projektu technicznego (nie implementujemy teraz)

- Model musi gwarantować drzewo: każdy węzeł ma najwyżej jednego rodzica, a przeniesienie węzła pod własnego potomka jest odrzucane.
- Sesja wskazuje **jeden** węzeł (albo żaden). Sumy są **wyliczane** z sesji, a nie przechowywane, więc reorganizacja nie może ich rozjechać.
- Scalanie i przenoszenie jako operacje z zapisem stanu „przed”, które umożliwiają cofnięcie i podgląd.
- Usunięcie gałęzi nie usuwa sesji. Wymaga decyzji, dokąd trafiają: do rodzica albo „bez kategorii”.
- Zgodność z przyszłą synchronizacją: dwie reorganizacje na dwóch urządzeniach mogą się wykluczać, a konflikt nie może utworzyć cyklu.

### ❓ Do rozstrzygnięcia

- Czy węzeł może mieć sesje „własne”, czy sesje trafiają tylko do liści? (Założenie powyżej: może mieć własne).
- Jak pokazać drzewo na małym ekranie bez bałaganu: rozwijana lista, ścieżka okruszków, czy wyszukiwanie?
- Jak długo przechowywać możliwość cofnięcia reorganizacji: do zamknięcia aplikacji czy dłużej?

---

## D. Moduł „Zaraz”: dobrowolne przypomnienie o czasie

Przykłady: *Zaraz wstanę.* · *Zaraz wrócę.* · *Jeszcze 10 minut.* · *Czas zrobić przerwę.*

### ✅ Zatwierdzone

- Użytkowniczka **dobrowolnie** uruchamia odliczanie.
- Wybór czasu, np. **30, 45 lub 60 minut**.
- **Sygnał to co innego niż zapis czasu** (decyzja z 20.11.2026). Odliczanie tylko **przypomina** o upływie
  ustawionego czasu, np. sygnałem dźwiękowym i powiadomieniem. Nie wpływa na zapisany czas sesji Już, który jest zawsze
  rzeczywisty (sekcja A). Dlatego krótkie czasy nie są potrzebne jako opcje *pomiaru*: sesję i tak można zatrzymać w dowolnej chwili.
- **„+10 minut” po sygnale** (decyzja z 20.11.2026): gdy odezwie się sygnał końca, można jednym przyciskiem przedłużyć
  o 10 minut i dostać kolejny sygnał za 10 minut. Sesja dalej trwa, a jej czas liczy się rzeczywiście.
- „+10 minut” można naciskać **wielokrotnie, bez limitu** (decyzja z 20.11.2026).
- Zignorowany sygnał pojawia się **tylko raz**, bez powtarzania i nękania (decyzja z 20.11.2026).
- Samo odliczanie bez sesji Już (np. „przerwa 15 minut”) **niczego nie zapisuje**: to wyłącznie przypomnienie (decyzja z 20.11.2026).
- Odliczanie może towarzyszyć sesji Już: zapis sesji, z rzeczywistym czasem i opisem „co robiłam”, trafia do drzewka (sekcja C).
- Timer **nie wymusza** przerwy i **nie kończy automatycznie** sesji Już.
- Można zapisać **krótką notatkę**: na czym skończyłam i od czego chcę wrócić.
- **Banery desktopowe** docelowo na Windowsie i Ubuntu, widoczne także podczas pracy poza oknem Teraz.

### Ograniczenia techniczne do uwzględnienia (nie implementujemy teraz)

- **Zwykła strona internetowa nie zapewni niezawodnych powiadomień przy zamkniętej przeglądarce.**
  Odliczanie w karcie przeglądarki może być spowalniane w tle, a po zamknięciu karty znika.
- Mechanizm działania w tle i uprawnienia systemowe trzeba zaprojektować osobno. Kandydaci do oceny:
  zainstalowana aplikacja (PWA) z ograniczeniami, cienka powłoka desktopowa (np. Tauri), a na Androidzie powłoka Capacitor
  z lokalnymi powiadomieniami ([ADR 0001](adr/0001-architektura.md)).
- Powiadomienia wymagają zgody systemu. Prosimy o nią dopiero przy pierwszym świadomym użyciu Zaraz, nigdy na zapas.
- **Sygnał dźwiękowy** ma własne ograniczenia: przeglądarki blokują dźwięk odtwarzany bez wcześniejszej interakcji ze stroną,
  karta w tle może opóźnić odliczanie, a tryb „Nie przeszkadzać” (Windows: Asystent skupienia) może wyciszyć powiadomienie.
  Zanim zbudujemy Zaraz, trzeba to sprawdzić małym prototypem na Windowsie, Ubuntu i Androidzie.

### ❓ Do rozstrzygnięcia

- Czy oprócz „+10 minut” potrzebne są inne przedłużenia?
- Czy Zaraz może być powiązany z przypomnieniem z „Na teraz”? (Powiązanie z sesją Już jest rozstrzygnięte powyżej.)
- Gdzie przechowywać notatki „od czego wrócić”: przy sesji, przy przypomnieniu, czy osobno?
- Jak wygląda przypomnienie, gdy użytkowniczka jest akurat w Teraz: baner w aplikacji zamiast powiadomienia systemowego?

---

## E. Prywatność Już i Zaraz

### ✅ Zatwierdzone

- **Bez monitorowania** klawiatury, myszy, okien, przeglądanych stron i agentów AI.
- **Bez automatycznego rozpoznawania** wykonywanych czynności.
- **Bez mikrofonu, kamery i lokalizacji.**
- **Bez wymuszania** ciągłej aktywności.
- **Lokalny zapis** danych i **świadome sterowanie** sesjami.
- Powiadomienia i przyszła synchronizacja wymagają **odrębnego przeglądu uprawnień i bezpieczeństwa**.

Dane o czasie pracy bywają wrażliwe, bo pokazują rytm dnia. Obejmują je te same zasady co przypomnienia:
kopie zapasowe, a docelowo szyfrowanie ([plan.md](plan.md), sekcje 3 i 5).

---

## F. Pozostałe pomysły i decyzje: odsyłacze do planu

Te ustalenia są już opisane w [plan.md](plan.md). Tu tylko lista kontrolna, żeby nic nie zginęło:

| Temat | Gdzie w planie | Stan |
|---|---|---|
| Mała lista „Na teraz” z ręcznie wybranymi priorytetami | 4.4 | ✅ zatwierdzone, etap 1B.5 |
| Ręczne ustawianie kolejności „Na teraz” | 4.4 | ✅ zatwierdzone |
| Miękka sugestia około pięciu pozycji | 4.4 | ✅ zatwierdzone |
| Osobny widok Historii ukończonych przypomnień | 4.5 | ✅ zatwierdzone, etap 1B.4 |
| Przywracanie z Historii | 4.5 | ✅ zatwierdzone |
| Eksport i import JSON | 3, [format-kopii.md](format-kopii.md) | ✅ zaimplementowane, czeka na odbiór ręczny |
| Szyfrowane kopie zapasowe | 3, 5 | ✅ zatwierdzone na przyszłość |
| PIN do odblokowania widoku | 5 | ✅ zatwierdzone na przyszłość (PIN ≠ szyfrowanie) |
| Rzeczywiste szyfrowanie bazy i zarządzanie kluczami | 5 | ✅ zatwierdzone na przyszłość, wymaga analizy zagrożeń |
| Windows, Ubuntu i Android | 6, [ADR 0001](adr/0001-architektura.md) | kierunek przyjęty |
| Synchronizacja dopiero po zaprojektowaniu bezpieczeństwa | 1, 6, [ADR 0003](adr/0003-synchronizacja-kierunek.md) | ✅ zatwierdzone |

### 🧪 Do eksperymentów (drobne)

- Strona startowa komputera pokazująca kilka pozycji z „Na teraz”, wyłącznie przez bezpieczny eksport wybranych danych
  tylko do odczytu, bez dostępu do całej bazy. Teraz wywodzi się z pomysłu na osobistą stronę startową,
  ale pozostaje samodzielną aplikacją.
- Lista „Na teraz” połączona z Zaraz: „jeszcze 25 minut nad tą sprawą”.

---

## G. Hasła i język aplikacji

Robocza kolekcja. To propozycje kreatywne. **Nie wszystkie są hasłami ostatecznymi.**

| Hasło | Uwagi |
|---|---|
| „Nie wszystko naraz. Masz to w Teraz.” | ✅ obecnie w aplikacji (pod logo) |
| „Nie teraz? To do Teraz!” | |
| „Co nie teraz, to w Teraz.” | ✅ używane w pustej liście |
| „Teraz. Bo Twój czas jest cenny.” | |
| „Teraz z funkcją Zaraz. Bo nie wszystko trzeba zrobić natychmiast.” | dopiero gdy powstanie Zaraz |
| „Nie wszystko naraz, gdy masz to w Teraz.” | ❓ przed publicznym użyciem ocenić brzmienie i możliwe niezamierzone skojarzenia językowe. Nie skreślamy go automatycznie. |
| „Teraz z funkcją Zaraz, pamięcią na Potem i pewnością, że Jestem.” | hasło robocze użytkowniczki (28.11.2026) dla funkcji „Jestem” (sekcja P); dopiero gdy powstaną Zaraz i Jestem. |
| „Teraz z funkcją Zaraz i pamięcią na Potem. 1 czas, n możliwości.” | propozycja użytkowniczki (28.11.2026), „jedno z wielu”. Dopiero gdy powstanie Zaraz (D). „Potem” nie jest jeszcze nazwą funkcji — dziś to pamięć na sprawy na później (lista Teraz, backlog z sekcji M). Druga część nawiązuje do symboliki T¹AⁿI (L): jedna rzecz teraz, n możliwości. |

Zasady języka aplikacji (ustalone na początku projektu):

- Spokojnie i przyjaźnie, bez infantylizmu.
- Humor dozwolony, ale **komunikaty operacyjne są jednoznaczne**, np. „Import zastąpi wszystkie obecne przypomnienia”, a nie żart.
- Zmiana planów to nie błąd: bez czerwieni i bez słów oceniających przy przełożonych sprawach.

---

## H. Zadania cykliczne 🔁

Koncepcja z 18.11.2026, inspirowana zadaniami powtarzalnymi, z których użytkowniczka korzystała w Asanie.
**Nie implementujemy teraz.** Proponowane miejsce: osobny etap **po** wdrożeniu oznaczania jako wykonane (1B.3)
i widoku Historii (1B.4), zob. [plan.md](plan.md). Przed implementacją potrzebny jest projekt modelu danych
i testy arytmetyki kalendarzowej.

### Przypomnienie jednorazowe a seria

| | Przypomnienie jednorazowe (dziś) | Seria cykliczna (koncepcja) |
|---|---|---|
| Co to jest | jedna sprawa z opcjonalnym terminem | **reguła** powtarzania + kolejne **wystąpienia** |
| Wykonanie | sprawa trafia do Historii i na tym koniec | bieżące wystąpienie trafia do Historii, **powstaje następne** |
| Historia | jeden zapis (`doneAt` = ostatnie ukończenie) | **każde wystąpienie osobnym zapisem**, czyli pełna historia wykonań serii |
| Przełożenie terminu | zmienia termin sprawy | zmienia termin **tego wystąpienia**; harmonogram serii zostaje (do potwierdzenia, zob. pytania) |

Wystąpienie to zwykłe przypomnienie, które ma tytuł, opis, termin, karteczkę, szczegóły i kopiowanie, plus powiązanie z serią.
Dzięki temu wszystko, co działa dla przypomnień, działa też dla wystąpień.

### ✅ Zatwierdzone

1. **Powtarzanie przede wszystkim według kalendarza:** co tydzień, co miesiąc, co 3 miesiące, co 6 miesięcy, co rok.
2. **Miesiące kalendarzowe, nie liczba dni.** „Co 3 miesiące” to nie „co 90 dni”:
   15 stycznia → 15 kwietnia → 15 lipca → 15 października.
3. **Krótsze miesiące.** Jeśli docelowy miesiąc nie ma danego dnia, termin wypada **ostatniego dnia tego miesiąca**,
   ale seria **pamięta oryginalny dzień harmonogramu**, więc kolejne terminy nie przesuwają się trwale.
   Przykład „co miesiąc od 31 stycznia 2027”:

   | Wystąpienie | Termin | Uwaga |
   |---|---|---|
   | 1 | 31 sty 2027 | dzień harmonogramu: 31 |
   | 2 | **28 lut 2027** | luty nie ma 31 dni, więc ostatni dzień miesiąca |
   | 3 | **31 mar 2027** | powrót do 31, a nie „28 marca” |
   | 4 | 30 kwi 2027 | |
   | 5 | 31 maj 2027 | |

   Tak samo „co rok od 29 lutego 2028”: 28 lut 2029, 28 lut 2030, 28 lut 2031, **29 lut 2032**.
4. **Jedno aktywne wystąpienie.** Oznaczenie jako wykonane:
   - przenosi bieżące wystąpienie do **Historii**,
   - zachowuje jego **rzeczywistą datę i godzinę ukończenia**,
   - tworzy **kolejne wystąpienie** według cyklu.
5. **Historia kolejnych wykonań:** każde ukończone wystąpienie zostaje **osobnym zapisem**. Nie tracimy informacji o wcześniejszych wykonaniach.
6. **Bez mnożenia zaległości.** Niewykonane wystąpienie **nie tworzy** automatycznie kolejnych zaległych kopii.
   Sposób wyznaczania następnego terminu po spóźnionym wykonaniu zaprojektujemy osobno (zob. pytania).
7. **„Na teraz” pod kontrolą użytkowniczki.** Nowe wystąpienia **nie trafiają automatycznie** do „Na teraz”,
   także wtedy, gdy poprzednie wystąpienie tam było.

### Wymagania do przyszłego projektu technicznego (nie implementujemy teraz)

- **Termin liczony od kotwicy, nie łańcuchowo.** N-te wystąpienie = data początkowa + N × odstęp, z przycięciem
  do długości miesiąca. Łańcuch „poprzedni termin + 1 miesiąc” gubi dzień harmonogramu
  (31 sty → 28 lut → **28 mar**), czyli dokładnie to, czego zasada 3 zabrania.
  Uwaga: istniejąca funkcja `addMonths` w `app/src/calendar.js` przycina dzień poprawnie dla **jednego** kroku.
  Do serii potrzebne jest liczenie od kotwicy, a nie wielokrotne wywołanie `addMonths`.
- **„Co tydzień”** to 7 dni kalendarzowych, czyli ten sam dzień tygodnia, liczony na samych datach, bez wpływu zmiany czasu (DST).
- **Wykonanie i utworzenie następnego wystąpienia w jednej transakcji** (wszystko albo nic), żeby nie powstały dwa
  następne wystąpienia, np. po podwójnym kliknięciu, ani żadne.
- **„Cofnij” wykonania** przywraca bieżące wystąpienie i usuwa świeżo utworzone następne, ale tylko jeśli nie było
  w międzyczasie zmieniane (ta sama zasada co przy obecnym „Cofnij”).
- **Synchronizacja (w przyszłości):** dwa urządzenia mogą offline wykonać to samo wystąpienie. Następne wystąpienie powinno
  mieć identyfikator wyznaczalny z serii i numeru wystąpienia, żeby obie kopie scaliły się w jedną zamiast dublować.
- **Kopie zapasowe:** seria i powiązania wystąpień muszą trafić do eksportu. To nowa wersja formatu kopii i schematu danych
  ([format-kopii.md](format-kopii.md)) oraz migracja bazy.
- **Model:** prawdopodobnie osobna kolekcja serii (reguła, kotwica, dzień harmonogramu, stan), a wystąpienia jako zwykłe
  przypomnienia z odnośnikiem do serii. Obecny model danych **zostaje bez zmian** do czasu projektu tego etapu.

**Testy arytmetyki kalendarzowej (minimum przed implementacją):**
- miesiące 28/29/30/31-dniowe przy odstępach 1, 3, 6 i 12 miesięcy, z kotwicą 28, 29, 30 i 31,
- 29 lutego w latach przestępnych i zwykłych (także rok 2100, który nie jest przestępny),
- przejście przez koniec roku,
- powrót do dnia harmonogramu po krótkim miesiącu,
- długie serie (np. 100 wystąpień) bez dryfu,
- „co tydzień” przez zmianę czasu letniego i zimowego,
- zakres lat obsługiwany przez aplikację (2000–2100).

### 🧪 Do rozważenia później

- Powtarzanie **liczone od ostatniego wykonania**, jako alternatywa dla harmonogramu kalendarzowego
  (np. „podlać kwiaty 7 dni po ostatnim podlaniu”).
- **Niestandardowe odstępy** (np. co 2 tygodnie, co 4 miesiące) i **wybór dni tygodnia** (np. pon., śr., pt.).
- **Wstrzymanie** lub **zakończenie** cyklu.
- **Zmiana reguły** powtarzania bez utraty historii.

### ❓ Do rozstrzygnięcia

- **Termin po spóźnionym wykonaniu** (zasada 6). Przykład: seria co miesiąc od 15., wystąpienie z 15 marca wykonane 2 maja.
  Kandydaci:
  1. następny termin z harmonogramu po dacie wykonania (15 maja),
  2. kolejny termin harmonogramu po poprzednim, nawet jeśli już minął (15 kwietnia),
  3. od daty wykonania (2 czerwca), co jest wariantem „od ostatniego wykonania”.
- **Przełożenie wystąpienia** (np. „Jutro”): czy zmienia tylko to wystąpienie (propozycja), czy cały harmonogram?
- **Edycja treści:** dotyczy tylko bieżącego wystąpienia, czy też przyszłych? Historia zachowuje treść z chwili wykonania.
- **Usunięcie:** „Usuń to wystąpienie” a „Zakończ powtarzanie”: dwie różne akcje z innym „Cofnij”.
- **Seria bez terminu** nie ma sensu, bo reguła wymaga daty początkowej. Godzina jest **opcjonalna** także w seriach
  (zob. sekcja I). Otwarte pozostaje tylko, czy godzina ustawiona w serii przechodzi na kolejne wystąpienia
  (propozycja: tak, jako część reguły).
- **Wygląd:** jak dyskretnie oznaczyć karteczkę wystąpienia cyklicznego (np. mały symbol 🔁 z etykietą dla czytników),
  bez bałaganu na liście.

### 🧪 Uwaga z użycia (użytkowniczka, 28.11.2026): „Wykonane” w edycji

> ✅ **Wdrożone 1.12.2026 (Teraz 0.2.9)** — opis działania i odbiór: test-reczny-wykonane-i-skrot-klucza.md.

- **Problem:** w edycji przypomnienia cyklicznego jest „Zakończ powtarzanie”, ale nie ma oznaczenia bieżącego
  wystąpienia jako wykonanego. Żeby zakończyć powtarzanie **i** odhaczyć zadanie, trzeba w edycji zakończyć
  powtarzanie, wyjść z edycji i dopiero na liście kliknąć kółko.
- **Propozycja (użytkowniczka):** w edycji przycisk „wykonane” — **kółko do odhaczenia, jak na liście** — obok
  „Zakończ powtarzanie”.
- Do ustalenia przy projekcie: kolejność, gdy oba naraz (zakończenie serii, potem wykonanie ostatniego wystąpienia,
  żeby nie powstało następne); czy przycisk także w edycji zwykłych przypomnień (spójność); co z niezapisanymi
  zmianami w polach edycji (zapisać razem z wykonaniem czy zapytać, jak przy wyjściu); jedno „Cofnij” dla obu działań.

---

## I. Terminy bez godziny i poranne powiadomienie 🌅

Decyzje z 18.11.2026. **Nie implementujemy teraz.**

### ✅ Zatwierdzone: terminy

- **Przypomnienie z samą datą jest pełnoprawnym przypomnieniem.** Godzina jest **opcjonalna**, także w zadaniach cyklicznych (sekcja H).
- Obecny model już to wspiera: termin to `{date, time}`, a `time` może być `null` ([ADR 0002](adr/0002-model-danych.md)).
  Nic nie trzeba zmieniać.

### ✅ Zatwierdzone: poranne powiadomienie

- **Jedno zbiorcze powiadomienie** dziennie, domyślnie o **6:00 czasu lokalnego**, zawierające sprawy z terminem **na dziś**.
- Godzina jest **konfigurowalna**, a powiadomienie można **wyłączyć**.
- **Bez pustych powiadomień:** jeśli na dziś nie ma spraw, nic nie wysyłamy.
- Powiadomienie **nie wymaga wpisywania godziny** przy każdym zadaniu. Działa dla przypomnień z samą datą.

### ✅ Zatwierdzone: rozdzielenie pojęć

- **Termin** (data i ewentualna godzina) to cecha przypomnienia: kiedy sprawa jest do zrobienia.
- **Harmonogram powiadomień** to osobne ustawienie: kiedy i czy aplikacja o czymś przypomina.
- To spójne z dotychczasowym założeniem z [ADR 0002](adr/0002-model-danych.md): powiadomienie nie jest polem przypomnienia.
  Godzina terminu sama z siebie **nie** tworzy powiadomienia.

### Przed implementacją (nie projektujemy jeszcze)

Mechanizmu działania w tle i powiadomień **nie projektujemy teraz**. Przed implementacją potrzebna jest analiza:

- **uprawnień** (zgoda systemu na powiadomienia, o którą prosimy dopiero przy włączeniu tej funkcji),
- **prywatności** (treść powiadomienia widoczna na zablokowanym ekranie i w centrum powiadomień),
- **zachowania Windowsa, Ubuntu i Androida**, zwłaszcza gdy **urządzenie było wyłączone o 6:00**,
  albo przeglądarka czy aplikacja nie działała.

Ograniczenia zwykłej strony internetowej i kandydaci na mechanizm są opisani w sekcji D (Zaraz). Oba moduły
powinny korzystać z jednego, wspólnie zaprojektowanego mechanizmu powiadomień.

### ❓ Do rozstrzygnięcia

- Co, gdy urządzenie było wyłączone o 6:00: powiadomienie przy pierwszym uruchomieniu tego dnia (np. do południa), czy pominięcie?
- Czy powiadomienie obejmuje też sprawy **zaległe**? Zgodnie z duchem Teraz bez naliczania i bez alarmów, propozycja: łagodna wzmianka „oraz 3 wcześniejsze”.
- Ile szczegółów na zablokowanym ekranie: tytuły czy tylko liczba spraw („Na dziś: 4 sprawy”)?
- Czy sprawy z „Na teraz” mają być w powiadomieniu wyróżnione?
- Kilka urządzeń: czy każde wysyła własne powiadomienie, czy wybieramy jedno?

---

## J. Ustawienia: funkcje włączane według potrzeby ⚙️

Decyzje z 20.11.2026.

> ✅ **Pierwsza wersja wdrożona 1.12.2026 (Teraz 0.2.14)** jako wstęp do Tablicy T¹AⁿI (sekcja M). Trybik w prawym
> górnym rogu → ekran „Ustawienia” (adres `#/ustawienia`, „← Lista”, Escape i „Wstecz” na Androidzie wracają).
> Sekcja „Funkcje”: przełącznik **„Na teraz”** (domyślnie włączony; wyłączony chowa zakładkę i pinezki, także
> w edycji; wybór i kolejność zostają). Zapis w `meta` (`app-settings`), jawnie, tylko na tym urządzeniu, bez
> synchronizacji. **Decyzje użytkowniczki 1.12.2026:** panel „Kopia zapasowa, bezpieczeństwo i synchronizacja”
> przeniesiony spod listy do ustawień; ustawienia **na razie bez kopii zapasowej** (zmiana decyzji z 20.11 —
> wrócimy, gdy będzie tam coś, czego szkoda stracić; dziś jeden przełącznik). Przy blokadzie ekranu trybik znika,
> a ustawienia się nie otwierają.

Już i Zaraz to rodzaj łagodnej techniki pracy w odstępach czasu, bez narzuconego rytmu i bez oceniania.
Użytkowniczka korzysta z nich **okresowo**, nie stale.

### ✅ Zatwierdzone

- **Ikona ustawień (trybik)** prowadzi do prostego ekranu, na którym można **włączać i wyłączać funkcje**,
  z których się aktualnie korzysta albo nie.
- **Moduły opcjonalne:** wyłączona funkcja **nie zajmuje miejsca** na ekranie, **nie wysyła powiadomień** i niczego
  nie przypomina. Przypomnienia działają w pełni bez Już i Zaraz.
- **Wyłączenie nie usuwa danych.** Historia sesji, drzewko i opisy czekają na ponowne włączenie, choćby po miesiącach.
- **Bez nazwy „Pomodoro”** w aplikacji i dokumentacji dla użytkowników. „Pomodoro Technique” to zastrzeżony znak towarowy,
  a Teraz ma własne nazwy: **Już** (pomiar) i **Zaraz** (sygnał).

### Kandydaci na przełączniki (do ustalenia przy projekcie)

| Funkcja | Uwagi |
|---|---|
| Już (pomiar czasu sesji) | moduł opcjonalny |
| Zaraz (sygnał, „+10 minut”) | moduł opcjonalny; ma sens także bez Już (samo przypomnienie) |
| Poranne powiadomienie (sekcja I) | już zatwierdzone jako wyłączalne, z ustawianą godziną |
| „Na teraz” | ✅ wyłączalne, **domyślnie włączone** (istniejąca funkcja, używana). Po wyłączeniu: bez przełącznika widoków i bez pinezek, widoczna lista „Wszystkie”. Wybór i kolejność (`focusRank`) **zostają w danych** i wracają po ponownym włączeniu. |

### ✅ Zatwierdzone: szczegóły (20.11.2026)

- **Domyślny stan:** **nowe** moduły (Już, Zaraz) są **wyłączone**, dopóki użytkowniczka ich nie włączy
  (zgodnie z „nie wszystko naraz”). Funkcje już istniejące i używane, jak „Na teraz”, są domyślnie włączone.
- **Wyłączenie w trakcie:** jeśli trwa sesja Już albo odliczanie Zaraz, najpierw pojawia się pytanie, czy zakończyć i zapisać sesję.
  Nic nie znika bez ostrzeżenia.
- **Miejsce zapisu ustawień:** w lokalnej bazie (magazyn `meta`, który już istnieje i jest pusty), a nie w pamięci przeglądarki.
  Dzięki temu ustawienia trafią do kopii zapasowej, co wymaga nowej wersji formatu kopii ([format-kopii.md](format-kopii.md)).
- **Kilka urządzeń:** ustawienia są **osobne** na każdym urządzeniu, bo na telefonie można chcieć innych funkcji niż na komputerze.
  Przy synchronizacji ustawienia nie są wymieniane między urządzeniami.
- **„Na teraz” jest wyłączalne, ale domyślnie włączone** (decyzja z 20.11.2026). Szczegóły w tabeli kandydatów powyżej.

---

## K. Pisanie treści zamiast nadawania tytułu ✍️

Kandydat z 20.11.2026, inspirowany aplikacją ColorNote. **✅ Zaimplementowane 22.11.2026** po zgłoszeniu użytkowniczki
(długa wklejona notatka trafiła cała do tytułu i została ucięta). Kod: `splitEntry`, `titleFromLine`, `isTitleTruncated` w `model.js`,
pole dodawania w `main.js`, testy w `tests/entry.test.js`. **Do sprawdzenia przy odbiorze:** Shift+Enter na Redmi Note 13 Pro.
Przycisk „+ opis” zostaje: jego tekst jest dopisywany na końcu opisu.

### 🧪 Pomysł

- Tworzenie przypomnienia to **pisanie treści**: jedno pole, w którym Enter robi nową linię.
- **Pierwsza linia staje się tytułem**, a pozostałe linie opisem. Tytułu nie trzeba nadawać osobno.
- Tytuł można potem zmienić w edycji, jak dziś.
- Model danych **bez zmian** (`title`, `notes`). Kopiowanie (tytuł, nowa linia, opis) daje dokładnie wpisany tekst.

Stan obecny dla porównania: pole „O czym pamiętać?” już jest treścią krótkiego przypomnienia. Różnica dotyczy tylko
dłuższego tekstu, który dziś trzeba rozdzielić na tytuł i „+ opis”.

### ✅ Zatwierdzone (20.11.2026)

- **Tytuł ustalany raz, przy dodaniu:** pierwsza linia staje się tytułem w chwili zapisu. Potem tytuł zmienia się wyłącznie
  w edycji, a zmiana opisu go nie przestawia. To prostsze niż śledzenie pierwszej linii jak w ColorNote.
- **Enter dodaje, Shift+Enter robi nową linię.** Szybkie dodawanie krótkiego przypomnienia zostaje takie jak dziś.
  Użytkowniczka używa Shift+Enter także na telefonie.
  - Uwaga do sprawdzenia prototypem: niektóre klawiatury ekranowe na Androidzie nie przekazują stronie Shift+Enter albo wysyłają
    sam Enter. Zanim to zbudujemy, sprawdzimy zachowanie na Redmi Note 13 Pro (Firefox/Chrome i używana klawiatura).

- **Bardzo długa pierwsza linia jest ucinana w tytule** (decyzja z 20.11.2026).
- **Gdy tytuł jest ucięty, cały wpisany tekst trafia do opisu, łącznie z pełną pierwszą linią** (decyzja z 20.11.2026).
  Nic nie ginie, a zdanie nie rozdziela się między tytuł i opis.
- **Gdzie uciąć** (decyzja z 20.11.2026): około **80 znaków**, na granicy słowa (bez przecinania wyrazu), z wielokropkiem „…”.
- **Kopiowanie przy uciętym tytule** (decyzja z 20.11.2026): kopiowany jest **sam opis**, który zawiera cały tekst,
  więc początek się nie powtórzy. Przy tytule nieuciętym kopiowanie bez zmian: tytuł, nowa linia, opis.
  - Uwaga do projektu: aplikacja musi rozpoznać, że tytuł był ucięty. Najprościej sprawdzić, czy tytuł kończy się „…”,
    a opis zaczyna się od tytułu bez wielokropka. Rozpoznawanie po treści nie wymaga nowego pola w modelu danych.
    Po ręcznej zmianie tytułu w edycji kopiowanie wraca do zwykłej zasady (tytuł, nowa linia, opis).

Sekcja K nie ma już otwartych pytań. Przed implementacją zostaje tylko prototyp Shift+Enter na telefonie (uwaga wyżej).

---

## L. Nazwa T¹AⁿI 😎

> ✅ **Decyzja użytkowniczki (21.11.2026):**
> - **Aplikacja zostaje „Teraz”** z logo **T¹**: nazwa, kod, ikona i identyfikatory bez zmian.
> - **T¹AⁿI** to nazwa **zaawansowanej, wspólnej listy z asystentami AI** (koncepcja z rozmowy 21.11.2026,
>   w omówieniu i bez wdrożenia, sekcja M). Doprecyzowanie 28.11.2026: pełna nazwa przestrzeni to **Tablica T¹AⁿI**.
>   Zapis **bez spacji** (decyzja użytkowniczki, 28.11.2026: bez spacji nazwa jest wystarczająco tajemnicza);
>   „T¹ Teraz” zostaje ze spacją.
>
> Poniżej pierwotne uzasadnienie symboliki, zgłoszone przez użytkowniczkę jako rozwinięcie nazwy T¹ Teraz.

### Zapis i znaczenie symboli (według użytkowniczki)

| Symbol | Znaczenie |
|---|---|
| **T** | czas (*time*), teraźniejszość |
| **¹** | jeden: pierwszy priorytet, to, co najważniejsze w danym momencie |
| **A** | Ania: człowiek, który podejmuje decyzje |
| **ⁿ** | zmienna liczba pomysłów, zadań i możliwości, potencjalnie rosnąca bez ustalonej granicy |
| **I** | inteligencja: ludzka i sztuczna |

Uwaga matematyczna: **n** nie oznacza dosłownie nieskończoności (to symbol ∞), tylko dowolnie dużą liczbę możliwości.

**Idea:** „Jeden czas. N możliwości. Wspólna inteligencja.”

**Kontrast T¹ i AⁿI:** z jednej strony wiele pomysłów, projektów i rzeczy, którymi można się zająć, z drugiej
ograniczony czas i uwaga człowieka. Aplikacja pomaga wybrać z tych możliwości to, co warto zrobić teraz.

**Drugie dno:** bez indeksów zostaje **TAI**, czyli Teraz, Ania i Inteligencja.

**Spójność:** nazwa nawiązuje do projektu blogowego **Blogasek AⁿI**, w którym AnI symbolizuje relację
i wymianę myśli między Anią a AI.

### Uwagi z omówienia (Claude, 21.11.2026)

- Kontrast **¹ i ⁿ** oddaje główną zasadę aplikacji, „Nie wszystko naraz”: ⁿ to „wszystko”, ¹ to „teraz”.
- Polskie skojarzenia: „Teraz Ani” czyta się jak dopełniacz („teraz należące do Ani”), a „ani” to też partykuła
  przecząca („ani jedno, ani drugie”). Do oceny brzmienia, podobnie jak przy hasłach w sekcji G.
- Napięcie z zasadą prywatności: główna lista Teraz działa lokalnie i bez AI. Nazwa z „AI” może sugerować, że aplikacja
  wysyła dane do AI albo ma ją wbudowaną. Rozstrzygnięte decyzją wyżej: aplikacja i główna lista to **T¹ Teraz**,
  a **T¹AⁿI** to wspólna lista z asystentami AI. Nazwa opisuje więc granicę: jedna rzecz teraz, n możliwości z AI.
- ❓ Kwestie praktyczne przed ewentualnym wdrożeniem:
  - indeksy górne trudno wpisać z klawiatury,
  - nazwę trzeba wyszukiwać też jako „Teraz AnI” i „TAI”,
  - czytnik ekranu przeczyta „A n I”, więc potrzebna jest etykieta dostępności,
  - znaki ¹ (U+00B9) i ⁿ (U+207F) pochodzą z różnych bloków Unicode i w części czcionek stoją na innej wysokości;
    w logo lepiej rysować je w SVG, jak obecne T¹,
  - „A = Ania” jest osobiste: dobre dla aplikacji prywatnej, a przy publicznym wydaniu warto zdecydować,
    jak tę literę rozumieją inni.

---

## M. Tablica T¹AⁿI: wspólna przestrzeń z asystentami AI 🤝

> 🧪 **Koncepcja w omówieniu** (21.11.2026), zgłoszona przez użytkowniczkę. **Bez decyzji i bez wdrożenia.**
> Sposób rozwiązania jest otwarty. Nazwa: sekcja L.
>
> ✅ **Nazwa (decyzja użytkowniczki, 28.11.2026):** wspólna przestrzeń notatek użytkowniczki i AI w Teraz nazywa się
> **Tablica T¹AⁿI**. Wcześniej nie było ustalone, że to tablica (w opisie występowała jako „wspólna lista”).
> ❓ Do rozstrzygnięcia przy projektowaniu: czy „tablica” oznacza też układ (kolumny, np. Backlog / Propozycje /
> Odrzucone), czy tylko nazwę przestrzeni, w której mogą być listy.

### Założenia (według użytkowniczki)

- Główna lista Teraz pozostaje pod kontrolą użytkowniczki.
- Asystenci AI (m.in. Claude, ChatGPT, Codex) mają **jedną wspólną** listę roboczą, a nie osobną listę dla każdego.
  Mogą na niej dodawać zadania, szeregować je, grupować, zmieniać priorytety i proponować kolejność realizacji.
- **Backlog:** miejsce na pomysły i zadania, którymi nie trzeba zajmować się teraz, ale które nie mogą zginąć.
- AI przygotowuje propozycję, a użytkowniczka **jednym kliknięciem** przenosi całą zaakceptowaną listę albo wybrane pozycje do Teraz.
- Każda pozycja zachowuje **źródło**: rozmowa z ChatGPT, z Claude'em, z Codexem albo własna notatka.
- **Najważniejsza zasada:** AI ma swobodę na swojej liście, ale **nie może samodzielnie przestawiać, usuwać ani modyfikować**
  głównych zadań. Ostateczna decyzja, co trafia do Teraz, zawsze należy do użytkowniczki.
- Wymagania: najmniejsze uprawnienia, historia operacji, cofanie zmian, ochrona przed prompt injection.
- Cel: prostota. AI pomaga ogarniać rosnącą liczbę pomysłów i zadań.
- ✅ **Funkcja włączana w ustawieniach** (decyzja 21.11.2026): domyślnie wyłączona, zgodnie z sekcją J.
  Bez włączenia aplikacja nie pokazuje niczego związanego z T¹AⁿI.

### ✅ Usuwanie (decyzja 21.11.2026)

- **Główna lista Teraz:** AI **nigdy** niczego nie usuwa ani nie zmienia. To stała zasada, **nie ustawienie**:
  przełącznik „AI może usuwać moje zadania” byłby furtką (przypadkowe kliknięcie, zmanipulowany asystent).
- **Lista T¹AⁿI:** AI nie kasuje pozycji, tylko przenosi je do sekcji **„Odrzucone”** z krótkim powodem.
  Przywrócenie = przeniesienie z powrotem. Reguła zapisana na początku pliku warsztatu. Gdyby asystent ją zignorował,
  poprzednia wersja zostaje w historii git.
- Ustawienia Teraz sterują tylko aplikacją, nie tym, co asystent robi z plikiem warsztatu.
- 🧪 **Opcja na później, gdyby reguła okazała się za słaba:** AI zapisuje zmiany na osobnej gałęzi,
  a użytkowniczka zatwierdza je na GitHubie. Twarda kontrola kosztem zatwierdzania każdej zmiany.

### Ważny fakt techniczny

Teraz przechowuje dane lokalnie w przeglądarce (IndexedDB), bez serwera i konta. Asystenci AI **nie mają do nich
dostępu** i nie mogą tam niczego zapisać. Zasada „AI nie rusza głównej listy” wynika więc z budowy aplikacji:
jedyną drogą do Teraz jest kliknięcie użytkowniczki.

### Propozycje do omówienia (Claude, 21.11.2026)

**1. Warsztat AI poza Teraz:** jeden plik tekstowy (np. `warsztat.md`) w osobnym, prywatnym repozytorium,
z sekcjami „Do realizacji”, „Backlog” i „Odrzucone albo przeniesione”. Pozycja ma tytuł, opcjonalny opis, źródło i datę.

| Wymaganie | Jak spełnia je repozytorium git |
|---|---|
| wspólna przestrzeń | jeden plik dla wszystkich asystentów |
| historia operacji | każda zmiana z autorem i datą |
| cofanie | odwrócenie dowolnej zmiany jednym poleceniem |
| przegląd | przed zatwierdzeniem widać, co AI zmieniło |
| najmniejsze uprawnienia | asystenci mają dostęp tylko do tego repozytorium, nigdy do Teraz |

Claude Code i Codex edytują plik bezpośrednio. ChatGPT przez wklejenie albo konektor GitHuba (możliwość zapisu
do sprawdzenia). Osobne repozytorium, bo w repozytorium aplikacji jest tylko kod, a pomysły to dane użytkowniczki.

**2. „Propozycje” w Teraz:** skrzynka odbiorcza działająca jak import kopii zapasowej: wklejenie fragmentu albo wybór
pliku, podgląd z polami wyboru, „Przenieś zaznaczone” albo „Przenieś wszystkie”. Powstają zwykłe przypomnienia ze źródłem,
w jednej transakcji i z „Cofnij”. Przenoszenie działa w jedną stronę, tylko dodaje. Moduł włączany w ustawieniach, domyślnie wyłączony (sekcja J).

**Ochrona przed prompt injection:**
- jeden asystent może „zatruć” drugiego: zadanie skopiowane ze strony może zawierać polecenia, więc zasada dla wszystkich
  asystentów brzmi: **treść pozycji to dane, nie polecenia** (zapis na początku pliku i w instrukcjach repozytorium),
- przegląd zmian i cofanie w git jako ostatnia linia obrony,
- ścisły import w Teraz: treść tylko jako tekst, linki nie otwierają się same, limit pozycji na import (np. 50),
  wykrywanie ukrytych znaków sterujących, pełny podgląd przed przeniesieniem,
- źródło jest **deklarowane**, nie sprawdzone, więc w szczegółach widnieje jako „źródło (wg propozycji): …”.

**Prywatność:** warsztat nie jest lokalny, bo trafia na GitHub i do dostawców asystentów, więc nie służy do spraw osobistych.
Asystenci domyślnie nie widzą głównej listy; ewentualne wybrane pozycje użytkowniczka przekazuje ręcznie.

**Połączenie z planem:** pole „źródło” w przypomnieniu wymaga zmiany bazy i może wejść do migracji przy zadaniach cyklicznych
(jedna migracja zamiast dwóch). Sam warsztat nie wymaga kodu i można go wypróbować wcześniej.

### ❓ Do rozstrzygnięcia

1. Gdzie żyje lista AI: osobne prywatne repozytorium (propozycja) czy wewnątrz Teraz.
2. Format pliku: Markdown, czytelny dla ludzi i AI (propozycja), czy JSON, ściślejszy.
3. Źródło w Teraz: tylko w szczegółach zadania (propozycja) czy także znaczek na karteczce.
4. Pierwszy krok: próba samego warsztatu bez kodu przez tydzień lub dwa (propozycja) czy od razu planowanie skrzynki w Teraz.

### ✅ Decyzje (użytkowniczka, 1.12.2026)

1. Lista AI żyje poza Teraz: **docelowo osobne prywatne repozytorium**, na początek **lokalny folder z gitem**
   lokalny folder (plik `warsztat.md`, instrukcje dla asystentów w `AGENTS.md` i `CLAUDE.md`).
   **Od 2.12.2026 prywatne repozytorium** (lokalna kopia w tym samym folderze), żeby Codex
   miał dostęp. Układ warsztatu według propozycji ChatGPT: stan wszystkich projektów, „Czeka na Ciebie”, wykonawca.
2. Format: **Markdown**.
3. Źródło w Teraz: **tylko w szczegółach zadania** (przy skrzynce „Propozycje”).
4. Pierwszy krok: **próba samego warsztatu bez kodu** przez tydzień lub dwa (od 1.12.2026).

**Aktualizacja faktu technicznego (Claude, 1.12.2026):** od etapu 6B Teraz ma serwer synchronizacji, ale trafiają
na niego tylko dane zaszyfrowane kluczem użytkowniczki. Asystent z dostępem do serwera nie odczyta ani nie zapisze
spraw, więc zasada „jedyną drogą do Teraz jest kliknięcie użytkowniczki” nadal wynika z budowy aplikacji.

---

## N. Paleta „Impresja”: pastele z obrazów Moneta 🎨

> ✅ **Jasny motyw wdrożony** (22.11.2026, decyzja użytkowniczki): tło, tekst, akcent, logo, ikona i pozycja nr 1
> w „Na teraz” mają kolory z tej palety (`app/styles.css`, `app/icon.svg`). Kolory kategorii czekają na interfejs kategorii.
> **Ciemny motyw odłożony:** na razie zostają dawne kolory.

### Idea

Punkt wyjścia: „Impresja, wschód słońca” (Monet, 1872). Prawie całe płótno to rozmyte błękity i turkusy,
a na nich **jeden** pomarańczowy punkt: słońce. To obraz zasady Teraz i nazwy T¹AⁿI (sekcja L):
z wielu rzeczy (ⁿ) wyróżniona jedna (¹). Stąd zasada palety: **jeden mocny kolor, reszta pastelowa i spokojna.**

### Kolory

Wartości pobrane z plików reprodukcji (mediana pasteli danej barwy w obrazie). Jedna żółć jest rozjaśniona ręcznie.

| Kolor | Hex | Źródło |
|---|---|---|
| róż | `#e5b0c2` | „Nenufary” (różowe kwiaty) |
| brzoskwinia | `#eab199` | „Impresja, wschód słońca” (niebo) |
| ciepła złota | `#f2e09a` | „Żółte irysy”, płatki `#e3cf73` rozjaśnione |
| zieleń | `#bad5b1` | „Zachód słońca nad Sekwaną w Lavacourt, efekt zimowy” |
| turkus | `#96d1d2` | „Nenufary” (liście) |
| błękit | `#99abd5` | „Ogród artysty w Vétheuil” (niebo) |
| fiolet | `#ab9db7` | żaglówka o zachodzie słońca (tytuł do potwierdzenia) |
| **słońce** | `#f8644c` | „Impresja, wschód słońca”: **jedyny mocny kolor** |

Tekst na pastelach: granat łodzi z „Impresji” `#1e252d`.

### Zasady użycia

- **Słońce tylko dla „Na teraz”**, np. znacznik pozycji nr 1. Nigdy na terminy, błędy ani przełożone sprawy:
  pomarańczowa czerwień łatwo czyta się jak ostrzeżenie, a zmiana planów to nie błąd (sekcja G).
- **Pastele to tła, kategorie i znaczniki, nigdy tekst.** Na białym tle mają kontrast tylko 1,4–2,3.
- Kategoria ma zawsze **nazwę obok koloru**, nie sam kolor (czytelność w słońcu, daltonizm).
- Kandydat na sześć kolorów kategorii zaplanowanych w ADR 0002 (`sage`, `sky`, `sand`, `rose`, `lilac`, `slate`):
  baza zapisuje nazwę koloru, nie hex, więc paleta nie wymaga zmiany modelu danych.

### Kontrast (WCAG, minimum 4,5:1 dla tekstu)

| Para | Kontrast |
|---|---|
| granat `#1e252d` na każdym z 8 kolorów | 6,1 (fiolet) – 11,7 (złota) ✅ |
| słońce `#f8644c` na jasnym tle | 2,8: tylko kształty, nie tekst |
| słońce `#f8644c` na ciemnym tle `#141b22` | 5,7 ✅ |

### Uwagi

- Reprodukcje tego samego obrazu różnią się kolorami (skan, muzeum, obróbka). Przy wdrożeniu warto ustalić jedno źródło
  reprodukcji albo traktować powyższe wartości jako ostateczne.
- Jeden z rozważanych obrazów nie był dziełem Moneta (współczesny, w jego stylu) i został pominięty na prośbę użytkowniczki.
- Akcent interfejsu: głęboki błękit `#3b6f93` z „Impresji” zastąpił zieleń `#2f5d50`. Logo i ikona: granat łodzi
  z jedynką w kolorze słońca. Tło `#f2f5f6` (chłodna mgła) zastąpiło ciepły papier `#f6f4ef`.
- Do zrobienia później: wersja palety dla ciemnego motywu.

---

## O. Odnośniki i podstawowe formatowanie przy wklejaniu 🔗

Zgłoszenie użytkowniczki z 26.11.2026, z rzeczywistego użycia: raport skopiowany z ChatGPT z odnośnikami do repozytoriów
GitHub traci adresy ukryte pod nazwami projektów. **Na razie tylko rozpoznanie i propozycja — bez implementacji.**

### Wymagania (według użytkowniczki)

- Zachować **klikalne linki**, **nagłówki**, **listy** i podstawowe formatowanie (pogrubienie, kursywa, kod).
- Bezpieczna konwersja wklejanego HTML do **Markdown**.
- Zgodność: Windows, Ubuntu, Android oraz przyszła synchronizacja CouchDB.
- **Bez** automatycznego pobierania stron, wykonywania skryptów, zewnętrznych podglądów i rozszerzania uprawnień aplikacji.

### Stan dziś (rozpoznane w kodzie)

- Pola dodawania i edycji to zwykłe `textarea`: przy wklejaniu przeglądarka bierze ze schowka **tylko `text/plain`**.
  Schowek zwykle zawiera też `text/html` (z adresami w `<a href>`), ale ta wersja jest pomijana — stąd znikające linki.
- Opis jest wyświetlany przez `textContent` (karteczka, szczegóły): nic nie jest interpretowane. To bezpieczne
  i musi takie zostać w każdym wariancie.
- Przycisk „Kopiuj” w ChatGPT najpewniej kopiuje **Markdown** (adresy są wtedy w tekście jako `[nazwa](adres)`, tylko
  nieklikalne), a zaznaczenie i Ctrl+C w przeglądarce — HTML + tekst. Do potwierdzenia próbą (niżej).

### 🧪 Propozycja

1. **Zapis: Markdown w zwykłym polu `notes`.** To dalej napis, więc model danych, walidacja, szyfrowanie (ADR 0004),
   kopie (formaty 2 i 3) i przyszła synchronizacja **bez zmian**. Adresy są szyfrowane razem z resztą opisu.
   Limit opisu 20 000 znaków zostaje (adresy wydłużają tekst — komunikat jak dziś).
2. **Wklejanie:** obsługa zdarzenia `paste` w polach dodawania i edycji. Gdy schowek ma `text/html` → bezpieczna
   konwersja do Markdown i wstawienie w miejscu kursora (z zachowaniem cofania Ctrl+Z, jeśli przeglądarka pozwoli).
   Bez HTML → zachowanie jak dziś. Ctrl+Shift+V (wklej jako zwykły tekst) dalej omija konwersję.
3. **Konwersja HTML → Markdown, bezpiecznie:**
   - `DOMParser` tworzy dokument **bezczynny** — skrypty się nie wykonują, obrazy i style nie są pobierane
     (dodatkowo blokuje to obecne CSP `default-src 'self'`). Wklejony HTML **nigdy** nie trafia do strony.
   - Przejście po drzewie z **listą dozwolonych** elementów: `a`, `h1`–`h6`, `p`, `br`, `ul`/`ol`/`li`, `strong`/`b`,
     `em`/`i`, `code`, `pre`, `blockquote`. Wszystko inne → sam tekst (np. obraz → jego tekst alternatywny, tabela → wiersze tekstu).
   - Z atrybutów tylko `href`, i tylko schematy `https:`, `http:`, `mailto:`. Inne (`javascript:`, `data:`, `file:`…) →
     sam tekst linku, bez adresu.
4. **Wyświetlanie:** własny, mały interpreter podzbioru Markdown budujący elementy przez `createElement`/`textContent`
   (nigdy `innerHTML`). Link: tylko dozwolone schematy, `rel="noopener noreferrer"`, otwarcie w przeglądarce systemowej.
   Przy linku widać **domenę** (ochrona przed podszyciem: tekst „github.com/…” z adresem prowadzącym gdzie indziej).
   Bez podglądów stron, bez pobierania favikon.
5. **Edycja bez zmian:** pole edycji pokazuje Markdown jako zwykły tekst. Edytor „jak w Wordzie” (`contenteditable`)
   odrzucony: większe ryzyko wstrzyknięcia kodu i dużo złożoności.
6. **Platformy:** Firefox i Chromium na Windows i Ubuntu — `clipboardData.getData('text/html')` jest dostępne przy
   wklejaniu. Android (WebView w powłoce Capacitor): do sprawdzenia, co dają aplikacje (np. ChatGPT na Androidzie może
   kopiować sam tekst). Kliknięcie linku na Androidzie: powłoka przekazuje adres przeglądarce systemowej — Teraz nadal
   **nie potrzebuje** uprawnienia do internetu (sieć robi przeglądarka). Do potwierdzenia próbą.

### Ryzyka i odpowiedzi

- **Stare opisy:** znaki `#`, `-`, `*`, `_` na początku linii w dotychczasowych opisach zaczęłyby nagle działać jak
  formatowanie. Warianty: (a) wyświetlać tylko wąski podzbiór (linki, nagłówki `# `, listy `- `/`1. `, pogrubienie)
  i przed wdrożeniem przejrzeć, jak zmienią się prawdziwe opisy; (b) znacznik formatu przy opisie (zmiana modelu danych
  i kopii); (c) Markdown tylko dla opisów wklejonych po wdrożeniu (też wymaga znacznika). Wstępna propozycja: (a).
- **Podszywanie się linkiem:** widoczna domena przy linku; tylko dozwolone schematy.
- **Prywatność kliknięcia:** `noreferrer`; Teraz niczego nie pobiera samo z siebie.
- **Synchronizacja (6B):** opis to tekst — konflikty i scalanie jak dla każdej innej zmiany opisu.

### Próba przed budową (lekcja z CopyPasteBin)

Mała strona próbna: pole wklejania, które pokazuje, **co naprawdę jest w schowku** (`text/plain`, `text/html`)
i wynik konwersji. Źródła: ChatGPT w przeglądarce (zaznaczenie + Ctrl+C oraz przycisk „Kopiuj”), ChatGPT na Androidzie,
GitHub, Google Docs, Word. Platformy: Windows (Firefox, Chromium), Ubuntu (Firefox), Android (WebView w „Teraz próba”).
Wyniki zapisujemy tutaj, dopiero potem projekt.

### ❓ Do rozstrzygnięcia

1. Własny konwerter (ok. 150 linii, bez zależności) czy sprawdzona biblioteka (np. Turndown) dołączona do repozytorium.
2. Stare opisy: wariant (a), (b) czy (c).
3. Przycisk „Kopiuj” w Teraz: sam Markdown jak dziś, czy dodatkowo HTML (wtedy wklejenie do maila lub Worda da linki).
4. Klikalne linki na karteczkach na liście, czy tylko w szczegółach (karteczki mają już przyciski — ryzyko przypadkowych dotknięć).
5. Czy wyszukiwanie w Historii obejmuje adresy, czy tylko widoczny tekst linków.
6. Pierwsza linia z linkiem przy dodawaniu (sekcja K): tytuł jako sam tekst bez adresu, adres zostaje w opisie?

---

## P. „Jestem”: dobrowolne potwierdzanie, że wszystko w porządku 🫶

> **FUTURE / PLANNED / NOT STARTED** — zgłoszenie użytkowniczki z 28.11.2026. Priorytet: przyszły rozwój, **bez
> terminu**. Zapisane, żeby pomysł nie zginął; **żadnej implementacji, zależności ani konfiguracji usług** do osobnej
> decyzji. Hasło robocze: „Teraz z funkcją Zaraz, pamięcią na Potem i pewnością, że Jestem.” (sekcja G).

### Koncepcja (według użytkowniczki)

Dobrowolny, prywatny mechanizm bezpieczeństwa dla osób żyjących samodzielnie, niezależnie od wieku. Użytkownik co jakiś
czas potwierdza, że wszystko jest w porządku. Jeśli przez ustalony czas tego nie zrobi, Teraz najpierw mu przypomina,
a po dodatkowym czasie oczekiwania powiadamia wcześniej wskazaną osobę zaufaną.

1. **Potwierdzenie:** jeden prosty przycisk „Jestem” / „Wszystko OK”.
2. **Termin:** konfigurowalny, np. 7 dni od ostatniego potwierdzenia.
3. **Przypomnienie** dla użytkownika przed powiadomieniem bliskich.
4. **Okres dodatkowy:** np. 24–48 godzin na odpowiedź po przypomnieniu.
5. **Powiadomienie:** e-mail do wskazanej osoby zaufanej.
6. **Przerwa:** czasowe zawieszenie (np. urlop).
7. **Prywatność:** bez śledzenia lokalizacji, aktywności, rozmów i zawartości urządzenia — jedyny sygnał to świadome
   potwierdzenie.
8. **Offline-first** jak całe Teraz — z zastrzeżeniem, że samo wysłanie powiadomienia wymaga działającej sieci.
9. **SPINKA:** w przyszłości rozważyć prywatną infrastrukturę serwerową (harmonogram i wysyłka). SPINKI jeszcze nie ma —
   będzie definiowana z czasem; „Jestem” jest pierwszym konkretnym zastosowaniem do rozważenia.

### Eskalacja trzyetapowa (uzupełnienie użytkowniczki, 28.11.2026)

Zastępuje ogólne „przypomnienie, potem bliscy” z punktów 3–5 — wszystkie czasy konfigurowalne:

1. **Pierwsze przypomnienie do użytkowniczki (e-mail):** po okresie bez potwierdzenia, np. **7 dni**.
2. **Drugie przypomnienie do użytkowniczki (e-mail):** jeśli nadal brak potwierdzenia — po kolejnych **24 godzinach**.
3. **Wiadomość do wcześniej wskazanej osoby z rodziny:** po dodatkowym okresie oczekiwania, np. **24–48 godzin**.

Potwierdzenie „Jestem” na dowolnym etapie kończy eskalację (bez dalszych wiadomości).

**Wiadomość do rodziny** może zawierać **indywidualne instrukcje użytkowniczki**, przygotowane wcześniej: do kogo
zadzwonić, z kim się skontaktować i co zrobić, jeśli nie da się sprawdzić sytuacji. Wiadomość mówi wprost, że **brak
potwierdzenia nie oznacza automatycznie zagrożenia** — tylko że potwierdzenie nie nadeszło w ustalonym czasie.

### Wymagania bezpieczeństwa i niezawodności (według użytkowniczki)

- **Domyślnie wyłączone**; włączenie wyłącznie świadomą zgodą (jak inne moduły, sekcja J).
- **Minimalizacja danych:** tylko to, co niezbędne (czas ostatniego potwierdzenia, ustawienia terminów, adres osoby
  zaufanej).
- **Najmniejsze uprawnienia** komponentu wysyłającego e-maile (może tylko wysłać ustaloną wiadomość ustalonemu
  odbiorcy — nic czytać, nic więcej wysyłać).
- **Bezpieczne przechowywanie danych dostępowych** (np. do serwera poczty) — nigdy w repozytorium ani w kopiach jawnych.
- **Prywatność wiadomości:** e-maile zawierają tylko to, co niezbędne (bez treści spraw z Teraz); instrukcje dla rodziny
  i adresy — wyłącznie to, co użytkowniczka sama wpisała.
- **Bez wielokrotnych alarmów:** każdy z trzech etapów wysyłany co najwyżej raz na jedną przerwę w potwierdzeniach
  (idempotencja), także po restarcie serwera i przy kilku urządzeniach.
- **Ochrona przed fałszywymi alarmami:** dwa przypomnienia najpierw, okres dodatkowy, potwierdzenie z dowolnego
  urządzenia przerywa eskalację na każdym etapie.
- **Zawieszenie funkcji** (np. urlop): w czasie przerwy żadnych przypomnień ani wiadomości do rodziny.
- **Awaria serwera SPINKA:** wyłączony serwer = ani przypomnień, ani wiadomości do rodziny (ochrona po cichu
  nie działa) — do rozstrzygnięcia, jak użytkowniczka (i ewentualnie rodzina) dowie się, że mechanizm nie działa.
- **Jasny przekaz:** brak odpowiedzi **nie oznacza** potwierdzenia zagrożenia — treść wiadomości do osoby zaufanej
  mówi tylko, że potwierdzenie nie nadeszło, i prosi o kontakt.
- **Możliwość przetestowania** powiadomienia (wiadomość wyraźnie oznaczona jako próbna).
- **Awarie:** serwer wyłączony, brak internetu, błąd synchronizacji, urządzenia użytkownika wyłączone — każda sytuacja
  opisana: co się dzieje, kto i kiedy się dowie.
- **Niezależność od modeli AI:** krytyczny mechanizm (harmonogram, decyzja o wysłaniu, wysyłka) działa bez AI.

### Granice funkcji

- To **nie jest system ratunkowy** i nie gwarantuje wykrycia zagrożenia.
- **Bez automatycznego zawiadamiania służb.**
- **Bez monitorowania zachowania** użytkownika i **bez nowych integracji** — każda wymaga osobnej decyzji.

### ❓ Otwarte pytania architektoniczne (do projektu technicznego)

> **Nierozstrzygane teraz** (decyzja użytkowniczki, 28.11.2026): to planowana funkcja; odpowiedzi przyjdą przy
> projektowaniu „Jestem” i definiowaniu SPINKI. Lista służy tylko temu, żeby niczego nie pominąć.

1. **Gdzie działa zegar.** Gdy telefon jest wyłączony albo zgubiony, nie może sam wysłać alarmu — harmonogram musi
   działać poza urządzeniami użytkownika (serwer zawsze włączony; dziś serwer synchronizacji to Dell, który bywa
   wyłączony → **ciche niepowiadomienie**, a nie fałszywy alarm). Kandydat: serwer na HP (6B.6) / SPINKA.
2. **Prywatność a szyfrowanie end-to-end.** Synchronizacja daje serwerowi wyłącznie zaszyfrowane koperty (D2). Tu serwer
   musi znać co najmniej termin i adres osoby zaufanej, żeby sam wysłać wiadomość — osobny, minimalny komponent poza
   danymi Teraz? Co dokładnie może wiedzieć (adres, termin, treść)?
3. **Potwierdzenie offline.** Potwierdzenie bez internetu nie dotrze na serwer — przypomnienie musi to mówić, a termin
   powinien uwzględniać czas na odzyskanie łączności (ryzyko fałszywego alarmu).
4. **Przypomnienia na telefonie** wymagają powiadomień systemowych i budzików Androida (nowe uprawnienia — osobna decyzja;
   dziś aplikacja ma tylko INTERNET).
5. **Wysyłka e-maila:** własny serwer poczty, konto u dostawcy, czy usługa — i gdzie leżą dane dostępowe.
6. **Zgoda osoby zaufanej:** czy wie i zgadza się zostać kontaktem (np. wiadomość z prośbą o potwierdzenie)? Dane osoby
   trzeciej (adres) — minimalne przechowywanie, możliwość usunięcia.
7. **Kilka urządzeń:** potwierdzenie z dowolnego urządzenia liczy się wszędzie (synchronizacja albo bezpośrednio serwer).
8. **Przerwa:** do kiedy, czy przypomina o końcu przerwy, czy przerwa „zapomniana” wyłącza ochronę bez wiedzy użytkownika.
9. **Test i dziennik:** jak sprawdzić, że cały łańcuch działa (serwer, poczta), bez niepokojenia osoby zaufanej.
10. **Awaria SPINKI:** jak wykryć, że serwer nie działa (np. niezależny sygnał „serwer żyje”, informacja w aplikacji),
    zanim minie termin — i czy po powrocie serwera nadrabiać zaległe etapy, czy zaczynać od nowa.
11. **Instrukcje dla rodziny:** gdzie przechowywane (to dane wrażliwe), kto może je zmienić, jak wyglądają w wiadomości.


## Q. Zapasowy serwer synchronizacji 🔁

Pytanie użytkowniczki z 30.11.2026, przy przenoszeniu serwera na HP (6B.6): czy można mieć oba serwery (HP i Dell),
żeby synchronizacja szła przez jeden albo drugi. **Na razie nie** — decyzja: HP jako jedyny serwer, Dell zostaje
poligonem; wrócić do tematu, jeśli HP okaże się zawodny.

Możliwe warianty:
1. **Ręczne przełączenie** (działa już dziś): zmiana adresu w ustawieniach synchronizacji. Urządzenie samo wyśle swoje
   koperty na nowy serwer; bez nowego kodu.
2. **Replikacja serwer–serwer** (`_replicator` w CouchDB, nie klaster — „cookie” niepotrzebne): HP i Dell kopiują
   zmiany między sobą; przełączenie adresu bez ponownego wysyłania. Serwery przenoszą tylko zaszyfrowane koperty.
   Koszt: drugi serwer do aktualizacji i zabezpieczania, osobne konto do replikacji, znaczniki usunięcia na obu.
3. **Automatyczne przełączanie w aplikacji:** lista adresów zamiast jednego; gdy pierwszy nie odpowiada — następny.
   Zmiana kodu (ustawienia, sprawdzanie adresów, stan w panelu) — osobny etap z testami i przeglądem Codex.

## R. Obserwacja: „Synchronizuj teraz” nic nie robi po długiej przerwie 👀

**Zgłoszenie użytkowniczki (1.12.2026, telefon, wersja sprzed 0.2.9):** po dłuższym nieużywaniu aplikacja pokazuje
brak synchronizacji, „Synchronizuj teraz” nic nie zmienia; po zamknięciu i otwarciu (prośba o hasło, nie PIN)
synchronizacja działa. Możliwe, że jednorazowe — **obserwujemy** (decyzja użytkowniczki).

**Co się wyjaśnia:** hasło po ponownym uruchomieniu jest zamierzone (klucz nie przetrwa zamknięcia aplikacji; PIN
zdejmuje tylko blokadę ekranu w trakcie pracy, a po ponad 8 h blokady i tak potrzebne jest hasło).

**Trop (Claude, z kodu):** `sync-controller.js` — gdy cykl trwa (`running`), `syncNow()` zwraca ten sam cykl
zamiast zaczynać nowy, a zapytania do serwera nie mają limitu czasu. Połączenie zerwane po cichu przy uśpieniu
telefonu może zostawić cykl „wiszący” na zawsze — przycisk czeka na niego; pomaga dopiero restart aplikacji.

**Przy następnym razie:** przed zamknięciem aplikacji sprawdzić w panelu synchronizacji stan („Synchronizuję…”,
„Brak połączenia”, błąd) i godzinę ostatniej synchronizacji. Wieczne „Synchronizuję…” potwierdzi trop.

**Możliwa poprawka:** limit czasu cyklu (np. 60 s) — po nim zamknięcie połączenia i nowe; po długim ukryciu
aplikacji nowa sesja zamiast starej; komunikat „Serwer nie odpowiada — spróbuję ponownie”. Test z „serwerem”,
który nigdy nie odpowiada.

## S. Pasek szczegółów: symbole zamiast napisów 🔣

> **Zrobione w 0.2.12 (1.12.2026).** Decyzja użytkowniczki po rozmowie: zasada „pasek działa na sprawę na ekranie,
> powtarzanie zmienia się w edycji”. „← Lista” z napisem; „Edytuj”, „Usuń”, „Kopiuj” jako ikony (ołówek, kosz,
> karteczki; `aria-label` i `title`). Kosz zawsze ten sam — przy wystąpieniu powtarzania usuwa to wystąpienie,
> komunikat: „Usunięto to wystąpienie: … Powtarzanie trwa. Następne: …” (z „Cofnij”). Rozważany kosz z pętelką
> odrzucony jako dwuznaczny („tylko to” albo „całe powtarzanie”). „Zakończ powtarzanie” tylko w edycji. Pasek
> w jednym wierszu (375 px).

**Z odbioru 0.2.11 (1.12.2026, telefon):** w szczegółach wystąpienia powtarzania pięć przycisków („← Lista”,
„Edytuj”, „Usuń to wystąpienie”, „Zakończ powtarzanie”, „Kopiuj”) po poprawce już nie poszerza strony, ale układa się
w **trzy wiersze**. Pomysł użytkowniczki: kiedyś zamienić je na symbole.

**Do ustalenia przy realizacji:** które przyciski dostają symbol (np. ołówek, kosz, „stop” powtarzania), a które
zostają napisem; czytelne etykiety dla czytnika ekranu i podpowiedzi przy dotknięciu; czy „Zakończ powtarzanie”
nie powinno raczej żyć tylko w edycji (jest tam od 0.2.9 razem z „Wykonane”).
**Wstępnie (użytkowniczka, 1.12.2026):** „Zakończ powtarzanie” tylko w edycji — „możliwe że wystarczy”. Do zrobienia
razem z symbolami, żeby ocenić cały pasek naraz.

---

## T. Wygląd listy: podświetlenie kafelków, przeciąganie, widok kalendarza 💡

> Pomysły użytkowniczki z 1.12.2026, do tematu kolorów (sekcja N). **Nie jest to zlecenie.**

### 🧪 Do obejrzenia: kolor jak podświetlenie LED od dołu

- Kolor wpisu (np. kategorii) ma być **dyskretny**: zamiast kolorowego tła cały kafelek jest jakby podświetlony
  od dołu, jak listwa LED. Daje to poświatę w kolorze przy dolnej krawędzi, a środek zostaje spokojny.
- Użytkowniczka nie wie, czy to będzie dobrze wyglądać, więc **najpierw trzeba to obejrzeć**: kilka wariantów obok
  siebie (siła i wysokość poświaty) na telefonie, w słońcu, i z paletą „Impresja” (sekcja N).
- **Alternatywa do porównania (użytkowniczka, 1.12.2026): kolorowa ramka** kafelka zamiast podświetlenia.
  Przy oglądaniu warto zestawić oba warianty obok siebie.
- Zasada z sekcji N nadal obowiązuje: kategoria ma nazwę obok koloru, a nie sam kolor.

### ✅ Życzenie: przeciąganie kafelków palcem

- Zmiana kolejności przez przeciągnięcie kafelka palcem. To samo życzenie zapisano przy odbiorze „Na teraz”
  ([plan.md](plan.md), 4.4, uwagi z 20.11.2026), razem z warunkiem: najpierw mały prototyp na telefonie (dotyk
  i przewijanie listy podczas przeciągania), a strzałki zostają dla klawiatury i czytnika ekranu.

### 🧪 Na przyszłość: widok kalendarza z kropkami

- Obok widoku list (np. „Wszystkie”, „Na teraz”) **widok kalendarza**: miesiąc, w którym dzień z wpisami ma kropkę.
- Do ustalenia przy projekcie: co pokazuje dotknięcie dnia (lista spraw z tego dnia?), czy liczą się też przyszłe
  wystąpienia powtarzania (dziś istnieje tylko jedno aktywne wystąpienie serii), oraz czy kropka może mieć kolor
  kategorii. Kalendarz do wyboru daty (`calendar.js`) można by tu wykorzystać ponownie.

---

## U. Publiczna wersja Teraz na GitHubie 🌍

> Ustalone 1.12.2026: przygotowanie zaczynamy następnego dnia. Obecne repozytorium zostaje prywatne.

- **Propozycja (Claude):** osobne publiczne repozytorium z jednego, oczyszczonego stanu, bez historii. Prywatne
  repozytorium zostaje z pełną historią i notatkami.
- **Do usunięcia albo zastąpienia przykładami:** nazwa sieci Tailscale, nazwy urządzeń, adresy 100.x i 192.168.x,
  nazwa użytkownika na HP, opis reguł ACL.
- **Przed publikacją:** skan sekretów w całej historii (np. gitleaks — pobranie narzędzia za zgodą użytkowniczki).
  Szybki przegląd 1.12.2026 nie znalazł haseł ani kluczy podpisu; adresy e-mail w commitach są adresami zastępczymi
  GitHuba.

### ❓ Do rozstrzygnięcia (użytkowniczka)

- Co jest publiczne: sam kod, kod z dokumentacją techniczną, czy też notatki z pomysłami i odbiorami.
- Licencja (bez pliku LICENSE kod można oglądać, ale nie wolno go używać ani zmieniać).
- Przełączenie widoczności i utworzenie repozytorium robi użytkowniczka.

### ✅ Decyzje (użytkowniczka, 2.12.2026)

- Licencja **GPL-3.0-or-later** (jak CopyPasteBin). README po angielsku i po polsku.
- Publiczne: kod, testy, projekt Androida, README, ADR, projekty techniczne, format kopii i **pomysły na później**.
  Bez instrukcji odbiorów ręcznych (`test-reczny-*`, `odbior-reczny-zbiorczy.md`), bez prób (`android-probe/`,
  `sync-probe/`) i bez `.claude/`.
- **Nowe repozytorium bez historii** pod nazwą `kozlowska-anna/Teraz`; prywatne przemianowane przez użytkowniczkę
  na **`Teraz-dev`** (adresy w kopiach lokalnych poprawione 2.12.2026).
- APK na GitHubie — na razie nie.
- Skan gitleaks 8.30.1 (pobrany za zgodą, suma SHA-256 sprawdzona): historia prywatnego repozytorium (159 commitów)
  i kopia publiczna — bez znalezisk.

**Jak powstaje kopia:** `python scripts/eksport-publiczny.py` składa z ostatniego commita oczyszczoną kopię
w `%USERPROFILE%\Teraz-publiczny` (zastępuje nazwy urządzeń, sieci, adresy i konta; sprawdza zakazane wzorce
i przerywa przy znalezisku). Pliki tylko dla wersji publicznej: katalog `publiczne/`. Kolejne publikacje: ten sam
skrypt, potem commit w kopii publicznej. Pierwsza kopia: testy 482/482 i 9/9 (serwer) na kopii.
