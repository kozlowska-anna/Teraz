// Logika przekładania terminów (Etap 1A) — czyste funkcje, bez bazy.
import { test, assert, assertEqual } from './harness.js';
import {
  nextDue, applyReschedule, applyUndo, sameDue, isSupportedDate, todayLocal, createReminder, validateReminder,
  RESCHEDULE,
} from '../app/src/model.js';
import { formatDate } from '../app/src/format.js';

const { TODAY, TOMORROW, IN_WEEK, PLUS_7, DATE, CLEAR } = RESCHEDULE;
const d = (date, time = null) => ({ date, time });

function throwsMessage(fn) {
  try { fn(); } catch (e) { return e.message; }
  return null;
}

test('jutro: zawsze względem dzisiaj, nie względem terminu', () => {
  const today = '2026-11-16';
  assertEqual(nextDue(null, TOMORROW, { today }), d('2026-11-17'));
  assertEqual(nextDue(d('2026-12-24'), TOMORROW, { today }), d('2026-11-17'), 'termin w przyszłości:');
  assertEqual(nextDue(d('2026-10-01'), TOMORROW, { today }), d('2026-11-17'), 'termin miniony:');
});

test('jutro: zmiana miesiąca, roku i dzień przestępny', () => {
  assertEqual(nextDue(null, TOMORROW, { today: '2026-11-30' }).date, '2026-12-01');
  assertEqual(nextDue(null, TOMORROW, { today: '2026-12-31' }).date, '2027-01-01');
  assertEqual(nextDue(null, TOMORROW, { today: '2028-02-28' }).date, '2028-02-29', 'rok przestępny:');
  assertEqual(nextDue(null, TOMORROW, { today: '2027-02-28' }).date, '2027-03-01', 'rok zwykły:');
  assertEqual(nextDue(null, TOMORROW, { today: '2026-04-30' }).date, '2026-05-01', 'miesiąc 30-dniowy:');
});

test('jutro: przy zmianie czasu (DST) wynik to kolejny dzień kalendarzowy', () => {
  // W Polsce: 2026-03-29 (na letni) i 2026-10-25 (na zimowy).
  assertEqual(nextDue(null, TOMORROW, { today: '2026-03-28' }).date, '2026-03-29');
  assertEqual(nextDue(null, TOMORROW, { today: '2026-03-29' }).date, '2026-03-30');
  assertEqual(nextDue(null, TOMORROW, { today: '2026-10-24' }).date, '2026-10-25');
  assertEqual(nextDue(null, TOMORROW, { today: '2026-10-25' }).date, '2026-10-26');
});

test('dzisiaj: data lokalna tuż przed i tuż po północy', () => {
  assertEqual(todayLocal(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
  assertEqual(todayLocal(new Date(2027, 0, 1, 0, 0, 0)), '2027-01-01');
  assertEqual(nextDue(null, TOMORROW, { today: todayLocal(new Date(2026, 11, 31, 23, 59)) }).date, '2027-01-01');
});

test('+7 dni: względem aktualnego terminu, przez granice miesięcy i lat', () => {
  const today = '2026-11-16';
  assertEqual(nextDue(d('2026-11-20'), PLUS_7, { today }).date, '2026-11-27');
  assertEqual(nextDue(d('2026-11-28'), PLUS_7, { today }).date, '2026-12-05', 'listopad → grudzień:');
  assertEqual(nextDue(d('2026-12-28'), PLUS_7, { today }).date, '2027-01-04', 'grudzień → styczeń:');
  assertEqual(nextDue(d('2028-02-25'), PLUS_7, { today }).date, '2028-03-03', 'przez 29 lutego:');
  assertEqual(nextDue(d('2027-02-25'), PLUS_7, { today }).date, '2027-03-04', 'bez 29 lutego:');
});

test('+7 dni: bez terminu liczy od dziś; miniony termin przesuwa od niego', () => {
  assertEqual(nextDue(null, PLUS_7, { today: '2026-12-30' }).date, '2027-01-06');
  assertEqual(nextDue(d('2026-11-01'), PLUS_7, { today: '2026-11-16' }).date, '2026-11-08',
    'zgodnie z wymaganiem: względem aktualnego terminu');
});

test('przełożenie zachowuje godzinę terminu', () => {
  const today = '2026-11-16';
  assertEqual(nextDue(d('2026-11-20', '09:30'), TOMORROW, { today }), d('2026-11-17', '09:30'));
  assertEqual(nextDue(d('2026-11-20', '09:30'), PLUS_7, { today }), d('2026-11-27', '09:30'));
  assertEqual(nextDue(d('2026-11-20', '09:30'), DATE, { today, date: '2027-01-02' }), d('2027-01-02', '09:30'));
});

test('dowolna data: przyjmuje poprawne, odrzuca błędne i spoza zakresu', () => {
  assertEqual(nextDue(null, DATE, { date: '2029-02-28' }), d('2029-02-28'));
  for (const bad of ['', null, undefined, '2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10',
    '0002-11-20', '1999-12-31', '2101-01-01', '20261120', '2026-1-5', 'jutro']) {
    assert(throwsMessage(() => nextDue(null, DATE, { date: bad })) !== null, `powinno odrzucić: ${bad}`);
  }
  assert(isSupportedDate('2000-01-01') && isSupportedDate('2100-12-31'), 'granice zakresu włącznie');
});

test('usunięcie terminu: zostaje przypomnienie, znika tylko termin', () => {
  const r = createReminder({ title: 'Oddać książkę', due: d('2026-11-20', '10:00') });
  const next = applyReschedule(r, CLEAR);
  assertEqual(next.due, null);
  assertEqual(next.title, 'Oddać książkę');
  assertEqual(next.id, r.id);
  assertEqual(next.status, 'open');
  assertEqual(validateReminder(next), []);
});

test('applyReschedule: bez zmiany zwraca ten sam obiekt; nie mutuje oryginału', () => {
  const r = createReminder({ title: 'x', due: '2026-11-17' });
  const snapshot = JSON.stringify(r);
  assert(applyReschedule(r, TOMORROW, { today: '2026-11-16' }) === r, 'już na jutro → ten sam obiekt');
  assert(applyReschedule(createReminder({ title: 'y' }), CLEAR).due === null);
  const moved = applyReschedule(r, PLUS_7, { today: '2026-11-16' });
  assert(moved !== r);
  assertEqual(moved.due.date, '2026-11-24');
  assertEqual(JSON.stringify(r), snapshot, 'oryginał nietknięty:');
});

test('nieznany sposób przełożenia jest odrzucany', () => {
  assert(/Nieznany/.test(throwsMessage(() => nextDue(null, 'pojutrze'))));
});

test('sameDue: porównanie terminów', () => {
  assert(sameDue(null, null));
  assert(sameDue(d('2026-11-17'), d('2026-11-17')));
  assert(!sameDue(d('2026-11-17'), d('2026-11-17', '08:00')));
  assert(!sameDue(null, d('2026-11-17')));
});

test('formatDate: data bez określeń względnych, rok gdy inny', () => {
  assert(/17/.test(formatDate('2026-11-17', '2026-11-16')));
  assert(!/2026/.test(formatDate('2026-11-17', '2026-11-16')), 'bieżący rok bez roku');
  assert(/2027/.test(formatDate('2027-01-04', '2026-11-16')), 'inny rok z rokiem');
});

// --- Poprawki po teście ręcznym 1A: „Dziś”, „Za tydzień”, „Cofnij” ---------

test('dziś: zawsze bieżąca data lokalna, niezależnie od poprzedniego terminu', () => {
  const today = '2026-11-17';
  assertEqual(nextDue(null, TODAY, { today }), d('2026-11-17'), 'bez terminu:');
  assertEqual(nextDue(d('2026-11-05'), TODAY, { today }), d('2026-11-17'), 'termin miniony:');
  assertEqual(nextDue(d('2027-03-01'), TODAY, { today }), d('2026-11-17'), 'termin przyszły:');
  assertEqual(nextDue(d('2026-11-20', '18:00'), TODAY, { today }), d('2026-11-17', '18:00'), 'zachowuje godzinę:');
  assertEqual(nextDue(null, TODAY, { today: todayLocal(new Date(2027, 0, 1, 0, 5)) }).date, '2027-01-01');
});

test('dziś: gdy termin już jest dziś — brak zmiany (ten sam obiekt)', () => {
  const r = createReminder({ title: 'x', due: '2026-11-17' });
  assert(applyReschedule(r, TODAY, { today: '2026-11-17' }) === r);
});

test('za tydzień: dziś + 7, niezależnie od starego terminu (przykład z testu ręcznego)', () => {
  const today = '2026-11-17';
  assertEqual(nextDue(d('2026-11-05'), IN_WEEK, { today }), d('2026-11-24'), 'termin 5 lis → 24 lis:');
  assertEqual(nextDue(null, IN_WEEK, { today }), d('2026-11-24'), 'bez terminu:');
  assertEqual(nextDue(d('2027-06-01', '08:00'), IN_WEEK, { today }), d('2026-11-24', '08:00'), 'przyszły, z godziną:');
});

test('za tydzień: zmiana miesiąca, roku, luty', () => {
  assertEqual(nextDue(null, IN_WEEK, { today: '2026-11-28' }).date, '2026-12-05');
  assertEqual(nextDue(null, IN_WEEK, { today: '2026-12-29' }).date, '2027-01-05');
  assertEqual(nextDue(null, IN_WEEK, { today: '2028-02-25' }).date, '2028-03-03', 'przez 29 lutego:');
  assertEqual(nextDue(null, IN_WEEK, { today: '2027-02-25' }).date, '2027-03-04', 'rok zwykły:');
});

test('+7 dni pozostaje bez zmian: liczy od dotychczasowego terminu', () => {
  const today = '2026-11-17';
  assertEqual(nextDue(d('2026-11-05'), PLUS_7, { today }).date, '2026-11-12', '5 lis + 7 (nadal miniony):');
  assertEqual(nextDue(d('2026-11-05'), IN_WEEK, { today }).date, '2026-11-24', 'a „Za tydzień” → 24 lis');
  assertEqual(nextDue(null, PLUS_7, { today }).date, nextDue(null, IN_WEEK, { today }).date,
    'bez terminu oba dają dziś + 7 (udokumentowane)');
});

test('cofnij: przywraca poprzedni termin, gdy nic się nie zmieniło w międzyczasie', () => {
  const r0 = createReminder({ title: 'x', due: '2026-11-05' });
  for (const action of [TODAY, TOMORROW, IN_WEEK, PLUS_7, CLEAR]) {
    const r1 = applyReschedule(r0, action, { today: '2026-11-17' });
    const back = applyUndo(r1, r1.due, r0.due);
    assertEqual(back.due, r0.due, `cofnięcie ${action}:`);
  }
  const r1 = applyReschedule(r0, DATE, { date: '2027-01-02' });
  assertEqual(applyUndo(r1, r1.due, r0.due).due, r0.due, 'cofnięcie daty z kalendarza:');
  const undated = createReminder({ title: 'y' });
  const dated = applyReschedule(undated, IN_WEEK, { today: '2026-11-17' });
  assertEqual(applyUndo(dated, dated.due, null).due, null, 'cofnięcie do „bez terminu”:');
});

test('cofnij: nie nadpisuje terminu zmienionego w międzyczasie', () => {
  const r0 = createReminder({ title: 'x', due: '2026-11-05' });
  const r1 = applyReschedule(r0, IN_WEEK, { today: '2026-11-17' });   // 24 lis
  const r2 = applyReschedule(r1, TOMORROW, { today: '2026-11-17' });  // ktoś zmienił na 18 lis
  assert(applyUndo(r2, r1.due, r0.due) === r2, 'zwraca ten sam obiekt — nic nie cofa');
});
