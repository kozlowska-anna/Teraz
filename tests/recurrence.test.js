// Zadania cykliczne — arytmetyka kalendarzowa (wymagana przed implementacją, sekcja H).
import { test, assert, assertEqual, assertRejects } from './harness.js';
import {
  occurrenceDate, firstOccurrenceAfter, nextAfterCompletion, validateRule, describeRule, daysInMonth, isoWeekday, REPEAT_PRESETS,
  MAX_INTERVAL,
} from '../app/src/recurrence.js';
import { addDays, MAX_OCCURRENCE } from '../app/src/model.js';

const rule = (preset, anchorDate) => ({ ...REPEAT_PRESETS[preset], anchorDate });
const series = (r, count) => Array.from({ length: count }, (_, n) => occurrenceDate(r, n));
const next = (r, due, doneDate, current = 0) => nextAfterCompletion(r, { due, doneDate, current });

// --- przykłady zatwierdzone w sekcji H ---------------------------------------

test('cykl: „co 3 miesiące” to miesiące kalendarzowe, nie 90 dni (przykład z sekcji H)', () => {
  assertEqual(series(rule('quarterly', '2026-01-15'), 4), ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
});

test('cykl: krótszy miesiąc → ostatni dzień, potem powrót do dnia harmonogramu (31 sty 2027)', () => {
  assertEqual(series(rule('monthly', '2027-01-31'), 5), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
});

test('cykl: „co rok od 29 lutego 2028” → 28 lut w latach zwykłych, 29 lut w 2032', () => {
  assertEqual(series(rule('yearly', '2028-02-29'), 5), ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
});

// --- przypadki wymagane w planie -------------------------------------------

test('cykl: dni 28–31 przy odstępach 1, 3, 6 i 12 miesięcy — zawsze min(dzień, długość miesiąca)', () => {
  for (const preset of ['monthly', 'quarterly', 'sixMonths', 'yearly']) {
    for (const day of [28, 29, 30, 31]) {
      const anchor = `2026-01-${day}`;
      const r = rule(preset, anchor);
      for (let n = 0; n < 48; n++) {
        const [y, m, d] = occurrenceDate(r, n).split('-').map(Number);
        assertEqual(d, Math.min(day, daysInMonth(y, m)), `${preset} od ${anchor}, n=${n}:`);
      }
    }
  }
});

test('cykl: lata przestępne, w tym 2000 (przestępny) i 2100 (zwykły)', () => {
  assertEqual(daysInMonth(2000, 2), 29);
  assertEqual(daysInMonth(2100, 2), 28);
  assertEqual(occurrenceDate(rule('yearly', '2096-02-29'), 4), '2100-02-28');
  assertEqual(occurrenceDate(rule('yearly', '2000-02-29'), 4), '2004-02-29');
  assertEqual(occurrenceDate(rule('monthly', '2099-12-31'), 2), '2100-02-28');
});

test('cykl: przejście przez koniec roku', () => {
  assertEqual(series(rule('monthly', '2026-11-30'), 4), ['2026-11-30', '2026-12-30', '2027-01-30', '2027-02-28']);
  assertEqual(series(rule('weekly', '2026-12-24'), 3), ['2026-12-24', '2026-12-31', '2027-01-07']);
  assertEqual(series(rule('sixMonths', '2026-08-31'), 3), ['2026-08-31', '2027-02-28', '2027-08-31']);
});

test('cykl: 100 wystąpień bez dryfu — zgodność z niezależnie liczonym wzorcem', () => {
  // Wzorzec: Date.UTC sam przenosi miesiące między latami; dzień przycinamy ręcznie.
  const reference = (anchor, interval, n) => {
    const [y, m, d] = anchor.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1 + interval * n, 1));
    const yy = first.getUTCFullYear();
    const mm = first.getUTCMonth() + 1;
    return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(d, daysInMonth(yy, mm))).padStart(2, '0')}`;
  };
  let checked = 0;
  for (let year = 2026; year <= 2030; year++) {
    for (let month = 1; month <= 12; month++) {
      for (const day of [1, 15, 28, 29, 30, 31]) {
        if (day > daysInMonth(year, month)) continue;
        const anchor = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        for (const interval of [1, 3, 6, 12]) {
          const r = { unit: 'month', interval, anchorDate: anchor };
          for (let n = 0; n <= 100; n += 1) {
            const got = occurrenceDate(r, n);
            if (got === null) break;
            assertEqual(got, reference(anchor, interval, n), `${anchor} co ${interval} mies., n=${n}:`);
            checked++;
          }
        }
      }
    }
  }
  assert(checked > 100_000, `sprawdzono ${checked} terminów`);
});

test('cykl: „co tydzień” — ten sam dzień tygodnia, także przez zmianę czasu (DST)', () => {
  const r = rule('weekly', '2026-03-23'); // poniedziałek; 29.03 zmiana na czas letni, 25.10 na zimowy
  const dates = series(r, 40);
  for (const d of dates) assertEqual(new Date(`${d}T12:00:00Z`).getUTCDay(), 1, `${d} to poniedziałek:`);
  assertEqual(dates[1], '2026-03-30');
  assertEqual(dates[31], '2026-10-26');
  assertEqual(occurrenceDate({ unit: 'week', interval: 2, anchorDate: '2026-11-20' }, 3), '2027-01-01');
});

test('cykl: zakres lat 2000–2100 — poza nim seria się kończy (null)', () => {
  assertEqual(occurrenceDate(rule('yearly', '2099-06-15'), 1), '2100-06-15');
  assertEqual(occurrenceDate(rule('yearly', '2099-06-15'), 2), null);
  assertEqual(occurrenceDate(rule('weekly', '2100-12-25'), 1), null);
  assertEqual(firstOccurrenceAfter(rule('yearly', '2099-06-15'), '2100-06-15'), null);
});

// --- następny termin po dacie (np. po spóźnionym wykonaniu) -----------------

test('cykl: pierwsze wystąpienie po dacie — przykład „15 marca wykonane 2 maja”', () => {
  const r = rule('monthly', '2026-01-15');
  assertEqual(firstOccurrenceAfter(r, '2026-05-02'), { n: 4, date: '2026-05-15' });
  assertEqual(firstOccurrenceAfter(r, '2026-05-15'), { n: 5, date: '2026-06-15' }, 'ściśle później:');
  assertEqual(firstOccurrenceAfter(r, '2025-12-01'), { n: 0, date: '2026-01-15' }, 'przed początkiem serii:');
});

test('cykl: pierwsze wystąpienie po dacie — zgodność z przeszukaniem po kolei', () => {
  const rules = [
    rule('weekly', '2026-02-27'), { unit: 'week', interval: 3, anchorDate: '2026-12-31' },
    { unit: 'day', interval: 10, anchorDate: '2026-01-31' },
    { unit: 'week', interval: 1, weekdays: [1, 3, 5], anchorDate: '2026-11-20' },
    { unit: 'week', interval: 2, weekdays: [2, 4], anchorDate: '2026-11-20' },
    { unit: 'week', interval: 3, weekdays: [7], anchorDate: '2026-12-29' },
    rule('monthly', '2027-01-31'), rule('quarterly', '2026-11-30'), rule('sixMonths', '2028-02-29'), rule('yearly', '2028-02-29'),
  ];
  for (const r of rules) {
    for (let k = -40; k < 900; k += 7) {
      const after = new Date(Date.parse(`${r.anchorDate}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
      let n = 0;
      while (occurrenceDate(r, n) <= after) n++;
      assertEqual(firstOccurrenceAfter(r, after), { n, date: occurrenceDate(r, n) }, `${JSON.stringify(r)} po ${after}:`);
    }
  }
});

// --- dwa tryby: stały termin i „od wykonania” (decyzja 20.11.2026) ------------

test('cykl: tryb stały — 15. każdego miesiąca (przykład z pytania 1)', () => {
  const r = { mode: 'fixed', ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' };
  assertEqual(next(r, '2026-03-15', '2026-05-02').date, '2026-05-15', 'spóźnione:');
  assertEqual(next(r, '2026-03-15', '2026-03-10').date, '2026-04-15', 'wcześniej:');
  assertEqual(next(r, '2026-03-15', '2026-03-15').date, '2026-04-15', 'w terminie:');
  assertEqual(next(r, '2026-03-15', '2026-05-02').rule, r, 'reguła bez zmian:');
});

test('cykl: tryb „od wykonania” — odstęp liczony od dnia wykonania', () => {
  const r = { mode: 'afterDone', ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' };
  const late = next(r, '2026-03-15', '2026-05-02');
  assertEqual(late.date, '2026-06-02', 'spóźnione:');
  assertEqual(late.rule.anchorDate, '2026-05-02', 'nowa data początkowa:');
  assertEqual(next(r, '2026-03-15', '2026-03-10').date, '2026-04-10', 'wcześniej:');
  assertEqual(next(r, null, '2027-01-31').date, '2027-02-28', 'krótszy miesiąc:');
  const days = { mode: 'afterDone', unit: 'day', interval: 10, anchorDate: '2026-11-20' };
  assertEqual(next(days, '2026-11-20', '2026-11-25').date, '2026-12-05', 'co 10 dni:');
  const year = { mode: 'afterDone', ...REPEAT_PRESETS.yearly, anchorDate: '2026-01-01' };
  assertEqual(next(year, '2026-01-01', '2026-02-10').date, '2027-02-10', 'co rok:');
});

test('cykl: dni — przez koniec miesiąca, roku i 29 lutego', () => {
  const r = { mode: 'fixed', unit: 'day', interval: 3, anchorDate: '2028-02-26' };
  assertEqual(series(r, 4), ['2028-02-26', '2028-02-29', '2028-03-03', '2028-03-06']);
  assertEqual(occurrenceDate({ unit: 'day', interval: 1, anchorDate: '2026-12-31' }, 1), '2027-01-01');
  assertEqual(firstOccurrenceAfter(r, '2028-03-01'), { n: 2, date: '2028-03-03' });
  const end = { mode: 'afterDone', unit: 'day', interval: 1, anchorDate: '2100-12-30' };
  assertEqual(next(end, null, '2100-12-31'), null, 'poza zakresem:');
});

// --- wybrane dni tygodnia (decyzja 20.11.2026) -----------------------------------

test('cykl: wybrane dni tygodnia — pon., śr., pt. od piątku 20.11.2026', () => {
  assertEqual(isoWeekday('2026-11-20'), 5);
  const r = { mode: 'fixed', unit: 'week', interval: 1, weekdays: [1, 3, 5], anchorDate: '2026-11-20' };
  assertEqual(series(r, 6), ['2026-11-20', '2026-11-23', '2026-11-25', '2026-11-27', '2026-11-30', '2026-12-02']);
  // co 2 tygodnie wt. i czw.: w tygodniu kotwicy oba dni już minęły
  const r2 = { unit: 'week', interval: 2, weekdays: [2, 4], anchorDate: '2026-11-20' };
  assertEqual(series(r2, 4), ['2026-12-01', '2026-12-03', '2026-12-15', '2026-12-17']);
});

test('cykl: wybrane dni tygodnia — zgodność z przeszukaniem dzień po dniu (300 wystąpień)', () => {
  const cases = [
    { unit: 'week', interval: 1, weekdays: [1, 3, 5], anchorDate: '2026-11-20' },
    { unit: 'week', interval: 1, weekdays: [6, 7], anchorDate: '2027-02-28' },
    { unit: 'week', interval: 2, weekdays: [1, 2, 3, 4, 5], anchorDate: '2028-02-26' },
    { unit: 'week', interval: 3, weekdays: [4], anchorDate: '2026-12-31' },
    { unit: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5, 6, 7], anchorDate: '2026-03-29' },
  ];
  for (const r of cases) {
    const wd = isoWeekday(r.anchorDate);
    const monday = Date.parse(`${r.anchorDate}T00:00:00Z`) - (wd - 1) * 86_400_000;
    const expected = [];
    for (let t = Date.parse(`${r.anchorDate}T00:00:00Z`); expected.length < 300; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      const week = Math.floor((t - monday) / (7 * 86_400_000));
      if (week % r.interval === 0 && r.weekdays.includes(isoWeekday(d))) expected.push(d);
    }
    assertEqual(series(r, 300), expected, `${JSON.stringify(r)}:`);
  }
});

test('cykl: wybrane dni tygodnia — następny termin po wykonaniu (tryb stały)', () => {
  const r = { mode: 'fixed', unit: 'week', interval: 1, weekdays: [1, 3, 5], anchorDate: '2026-11-20' };
  assertEqual(next(r, '2026-11-23', '2026-11-23').date, '2026-11-25', 'pon. w terminie → śr.:');
  assertEqual(next(r, '2026-11-23', '2026-11-26').date, '2026-11-27', 'pon. wykonane w czw. → pt.:');
  assertEqual(next(r, '2026-11-23', '2026-11-22').date, '2026-11-25', 'wcześniej → po terminie:');
  assertEqual(next(r, '2026-11-23', '2026-12-10').date, '2026-12-11', 'bez mnożenia zaległości:');
});

// --- przegląd Codex (22.11.2026): tożsamość wystąpień i walidacja ----------------

test('cykl: „od wykonania” — trzy wykonania po kolei dają rosnące numery wystąpień (uwaga 1)', () => {
  let r = { mode: 'afterDone', ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' };
  let current = 0;
  let due = '2026-01-15';
  const seen = [];
  for (const doneDate of ['2026-01-20', '2026-03-01', '2026-03-05']) {
    const n = nextAfterCompletion(r, { due, doneDate, current });
    seen.push([n.occurrence, n.date]);
    ({ rule: r, occurrence: current, date: due } = n);
  }
  assertEqual(seen, [[1, '2026-02-20'], [2, '2026-04-01'], [3, '2026-04-05']]);
});

test('cykl: tryb stały — numer wystąpienia to bieżący + 1, nawet gdy terminy są pominięte', () => {
  const r = { mode: 'fixed', ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' };
  // wystąpienie nr 2 (15 mar) wykonane 2 maja: kwiecień pominięty, ale tożsamość to 3, nie 4
  assertEqual(nextAfterCompletion(r, { due: '2026-03-15', doneDate: '2026-05-02', current: 2 }),
    { rule: r, occurrence: 3, date: '2026-05-15' });
});

test('cykl: nieprawidłowe dane wykonania dają błąd, nie „naprawiony” termin (uwaga 9)', async () => {
  const ok = { mode: 'afterDone', ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' };
  const cases = [
    [ok, { due: null, doneDate: '2026-02-30', current: 0 }, /data wykonania/],
    [ok, { due: '2026-13-01', doneDate: '2026-02-03', current: 0 }, /termin/],
    [ok, { due: null, doneDate: '2026-02-03', current: -1 }, /numer/],
    [ok, { due: null, doneDate: '2026-02-03', current: 1.5 }, /numer/],
    [ok, { due: null, doneDate: '2026-02-03', current: Number.MAX_SAFE_INTEGER + 1 }, /numer/],
    [ok, { due: null, doneDate: '2026-02-03', current: MAX_OCCURRENCE }, /numer/],
    [{ ...REPEAT_PRESETS.monthly, anchorDate: '2026-01-15' }, { due: null, doneDate: '2026-02-03', current: 0 }, /tryb/],
    [{ ...ok, interval: 0 }, { due: null, doneDate: '2026-02-03', current: 0 }, /reguła/],
    [{ ...ok, weekdays: [1] }, { due: null, doneDate: '2026-02-03', current: 0 }, /reguła/],
  ];
  for (const [r, at, pattern] of cases) {
    await assertRejects(() => nextAfterCompletion(r, at), pattern, JSON.stringify(at));
  }
});

test('cykl: weekdays: null znaczy „bez wybranych dni” (trwały format reguły)', () => {
  const r = { mode: 'fixed', unit: 'week', interval: 1, weekdays: null, anchorDate: '2026-11-20' };
  assertEqual(validateRule(r), []);
  assertEqual(series(r, 2), ['2026-11-20', '2026-11-27']);
});

// --- testy właściwości w całym zakresie 2000–2100 (uwaga 10) ---------------------

const propertyRules = [
  { unit: 'day', interval: 1, anchorDate: '2000-01-01' },
  { unit: 'day', interval: MAX_INTERVAL.day, anchorDate: '2000-01-01' },
  { unit: 'week', interval: 1, anchorDate: '2000-01-01' },
  { unit: 'week', interval: MAX_INTERVAL.week, anchorDate: '2000-02-29' },
  { unit: 'month', interval: 1, anchorDate: '2000-01-31' },
  { unit: 'month', interval: MAX_INTERVAL.month, anchorDate: '2000-02-29' },
  { unit: 'month', interval: 12, anchorDate: '2000-02-29' },
  { unit: 'week', interval: 1, weekdays: [1, 3, 5], anchorDate: '2000-01-01' },  // sobota: wybrane dni po niej
  { unit: 'week', interval: 2, weekdays: [6], anchorDate: '2000-01-03' },        // poniedziałek: wybrany dzień po
  { unit: 'week', interval: 1, weekdays: [1], anchorDate: '2000-01-05' },        // środa: wybrany dzień przed
  { unit: 'week', interval: 3, weekdays: [2, 7], anchorDate: '2000-01-05' },     // środa: dni po obu stronach
  { unit: 'month', interval: 1, anchorDate: '2100-11-30' },
  { unit: 'week', interval: 1, weekdays: [1, 7], anchorDate: '2100-12-20' },
];

test('cykl: dzień przed, w dniu i dzień po każdym terminie — w całym zakresie 2000–2100', () => {
  let checked = 0;
  for (const r of propertyRules) {
    let prev = null;
    for (let n = 0; ; n++) {
      const d = occurrenceDate(r, n);
      if (d === null) break;
      if (prev !== null) assert(d > prev, `${JSON.stringify(r)} n=${n}: termin nie rośnie`);
      const before = addDays(d, -1);
      if (before >= r.anchorDate) assertEqual(firstOccurrenceAfter(r, before), { n, date: d }, `${JSON.stringify(r)} dzień przed ${d}:`);
      const after = firstOccurrenceAfter(r, d);
      assertEqual(after, occurrenceDate(r, n + 1) === null ? null : { n: n + 1, date: occurrenceDate(r, n + 1) }, `${JSON.stringify(r)} w dniu ${d}:`);
      prev = d;
      checked++;
    }
  }
  assert(checked > 50_000, `sprawdzono ${checked} terminów`);
});

test('cykl: koniec zakresu — każda jednostka kończy się null, bez pętli', () => {
  const ends = [
    { unit: 'day', interval: 1, anchorDate: '2100-12-31' },
    { unit: 'week', interval: 1, anchorDate: '2100-12-31' },
    { unit: 'week', interval: 1, weekdays: [1, 2], anchorDate: '2100-12-31' }, // piątek: wybrane dni już tylko w 2101
    { unit: 'month', interval: 1, anchorDate: '2100-12-31' },
  ];
  for (const r of ends) {
    assertEqual(firstOccurrenceAfter(r, '2100-12-31'), null, `${JSON.stringify(r)}:`);
  }
  assertEqual(occurrenceDate(ends[2], 0), null, 'pierwszy wybrany dzień po 2100:');
});

// --- reguła i opis ------------------------------------------------------------

test('cykl: walidacja reguły', () => {
  assertEqual(validateRule(rule('monthly', '2026-11-20')), []);
  assert(validateRule({ unit: 'year', interval: 1, anchorDate: '2026-11-20' }).length > 0, 'nieznana jednostka');
  assert(validateRule({ mode: 'czasem', unit: 'day', interval: 1, anchorDate: '2026-11-20' }).length > 0, 'nieznany tryb');
  assertEqual(validateRule({ mode: 'afterDone', unit: 'day', interval: 730, anchorDate: '2026-11-20' }), []);
  assert(validateRule({ unit: 'day', interval: 731, anchorDate: '2026-11-20' }).length > 0, 'za duży odstęp dni');
  const wk = (weekdays, extra = {}) => validateRule({ unit: 'week', interval: 1, anchorDate: '2026-11-20', weekdays, ...extra });
  assertEqual(wk([1, 3, 5]), []);
  for (const bad of [[], [0], [8], [3, 1], [1, 1], [1.5], 'pon', [1, 2, 3, 4, 5, 6, 7, 7]]) {
    assert(wk(bad).length > 0, `dni ${JSON.stringify(bad)}`);
  }
  assert(wk([1], { unit: 'month' }).length > 0, 'dni tygodnia przy miesiącach');
  assert(wk([1], { mode: 'afterDone' }).length > 0, 'dni tygodnia w trybie od wykonania');
  for (const interval of [0, -1, 1.5, '2', 121]) {
    assert(validateRule({ unit: 'month', interval, anchorDate: '2026-11-20' }).length > 0, `odstęp ${interval}`);
  }
  assert(validateRule({ unit: 'week', interval: 1, anchorDate: '2026-02-30' }).length > 0, 'zła data');
  assert(validateRule(null).length > 0);
});

test('cykl: opis po polsku', () => {
  const d = (unit, interval) => describeRule({ unit, interval });
  assertEqual([d('day', 1), d('day', 2), d('day', 5), d('day', 22)], ['codziennie', 'co 2 dni', 'co 5 dni', 'co 22 dni']);
  const w = (interval, weekdays) => describeRule({ unit: 'week', interval, weekdays });
  assertEqual(
    [w(1, [1, 3, 5]), w(1, [1, 2, 3, 4, 5]), w(1, [6, 7]), w(1, [7]), w(1, [1, 2, 3, 4, 5, 6, 7]), w(2, [2, 4])],
    ['w pon., śr., pt.', 'w dni robocze', 'w weekendy', 'w niedz.', 'codziennie', 'co 2 tygodnie: wt., czw.'],
  );
  assertEqual([d('week', 1), d('week', 2), d('week', 5), d('week', 22)], ['co tydzień', 'co 2 tygodnie', 'co 5 tygodni', 'co 22 tygodnie']);
  assertEqual([d('month', 1), d('month', 3), d('month', 5), d('month', 6)], ['co miesiąc', 'co 3 miesiące', 'co 5 miesięcy', 'co 6 miesięcy']);
  assertEqual([d('month', 12), d('month', 24), d('month', 60)], ['co rok', 'co 2 lata', 'co 5 lat']);
});

test('opis: stały termin mówi, którego dnia; „od wykonania” bez dnia', () => {
  const f = (unit, interval, anchorDate, weekdays = null) => describeRule({ mode: 'fixed', unit, interval, anchorDate, weekdays });
  assertEqual(f('month', 1, '2026-03-15'), 'co miesiąc, 15. dnia miesiąca');
  assertEqual(f('month', 3, '2026-01-31'), 'co 3 miesiące, 31. dnia miesiąca (w krótszych miesiącach — ostatniego)');
  assertEqual(f('month', 12, '2026-03-15'), 'co rok, 15 marca');
  assertEqual(f('month', 12, '2028-02-29'), 'co rok, 29 lutego (w zwykłym roku 28 lutego)');
  assertEqual(f('week', 1, '2026-11-25'), 'co tydzień, w środę');
  assertEqual(f('week', 2, '2026-11-29'), 'co 2 tygodnie, w niedzielę');
  assertEqual(f('week', 1, '2026-11-23', [1, 3, 5]), describeRule({ unit: 'week', interval: 1, weekdays: [1, 3, 5] }),
    'wybrane dni tygodnia — opis bez zmian (dni już są w opisie):');
  assertEqual(f('day', 3, '2026-11-23'), 'co 3 dni');
  assertEqual(describeRule({ mode: 'afterDone', unit: 'month', interval: 1, anchorDate: '2026-03-15', weekdays: null }), 'co miesiąc');
});
