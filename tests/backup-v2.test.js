// Kopie zapasowe w formacie 2 (zadania cykliczne) i podnoszenie kopii z formatu 1.
// Od migracji v1 → v2 aplikacja zapisuje format 2 i przyjmuje formaty 1 i 2
// (docs/projekt-zadania-cykliczne.md, docs/format-kopii.md).
import { test, assert, assertEqual } from './harness.js';
import { createReminder } from '../app/src/model.js';
import { uuidv7 } from '../app/src/ids.js';
import {
  buildBackup, serializeBackup, parseBackup, checkBackupData, upgradeV1ToV2, upgradeDocument,
  REMINDER_KEYS_V2, BACKUP_FORMAT,
} from '../app/src/backup.js';

const now = new Date('2026-11-22T10:00:00.000Z');
const T = '2026-11-22T10:00:00.000Z';

function seriesRecord(rule, extra = {}) {
  return {
    id: uuidv7(), schemaVersion: 1,
    rule: { mode: rule.mode, unit: rule.unit, interval: rule.interval, anchorDate: rule.anchorDate, weekdays: rule.weekdays ?? null },
    time: null, status: 'active', createdAt: T, updatedAt: T, deletedAt: null, ...extra,
  };
}

/** Poprawny dokument formatu 2: dwie serie (stała z dniami tygodnia, „od wykonania”) i zwykłe przypomnienie. */
function v2Data() {
  const fixed = seriesRecord({ mode: 'fixed', unit: 'week', interval: 1, anchorDate: '2026-11-23', weekdays: [1, 3, 5] });
  const after = seriesRecord({ mode: 'afterDone', unit: 'month', interval: 3, anchorDate: '2026-11-22' }, { time: '08:30' });
  const v2 = (r, seriesId, occurrence) => ({ ...r, schemaVersion: 2, seriesId, occurrence });
  const reminders = [
    v2(createReminder({ title: 'Zwykłe' }, { now }), null, null),
    v2({ ...createReminder({ title: 'Ćwiczenia', due: '2026-11-23' }, { now }), status: 'done', doneAt: T }, fixed.id, 0),
    v2(createReminder({ title: 'Ćwiczenia', due: '2026-11-25' }, { now }), fixed.id, 1),
    v2(createReminder({ title: 'Filtr', due: { date: '2027-02-22', time: '08:30' } }, { now }), after.id, 0),
  ];
  return {
    format: BACKUP_FORMAT, formatVersion: 2, exportedAt: T, schemaVersion: 2,
    reminders, categories: [], series: [fixed, after],
  };
}

const v2Text = (mutate) => {
  const d = structuredClone(v2Data());
  if (mutate) mutate(d);
  return JSON.stringify(d);
};
const parseV2 = (text) => parseBackup(text);

/** Przypomnienie w modelu 1 (sprzed migracji): bez pól serii. */
function v1Reminder(r) {
  const { seriesId, occurrence, ...rest } = r;
  return { ...rest, schemaVersion: 1 };
}
const v1Text = (reminders) => serializeBackup(buildBackup({ reminders, categories: [] }, { now, formatVersion: 1, schemaVersion: 1 }));
function v2Errors(mutate) {
  const res = parseV2(v2Text(mutate));
  assert(!res.ok, 'plik powinien zostać odrzucony');
  return res.errors.join(' | ');
}

// --- po migracji: aplikacja przyjmuje format 2, a kopię formatu 1 podnosi do modelu 2 ----

test('kopia v2: aplikacja zapisuje format 2 i przyjmuje go domyślnie', () => {
  const res = parseBackup(v2Text());
  assert(res.ok, res.errors?.join(' | '));
  const r = createReminder({ title: 'Nowa kopia' }, { now });
  const json = JSON.parse(serializeBackup(buildBackup({ reminders: [r], categories: [], series: [] }, { now })));
  assertEqual([json.formatVersion, json.schemaVersion, json.series], [2, 2, []]);
});

test('kopia v2: plik formatu 1 — przypomnienia dostają seriesId i occurrence = null', () => {
  const r = v1Reminder({ ...createReminder({ title: 'Stare' }, { now }), focusRank: 'a0' });
  const res = parseBackup(v1Text([r]));
  assert(res.ok, res.errors?.join(' | '));
  const [up] = res.backup.reminders;
  assertEqual(Object.keys(up).sort(), [...REMINDER_KEYS_V2].sort());
  assertEqual(up, { ...r, schemaVersion: 2, seriesId: null, occurrence: null });
  assertEqual(res.backup.series, []);
  assertEqual(res.backup.summary, { total: 1, open: 1, done: 0, deleted: 0, categories: 0 });
});

test('kopia v2: podniesienie 1 → 2 nie zmienia danych wejściowych, a wynik przechodzi walidację formatu 2', () => {
  const r = v1Reminder(createReminder({ title: 'A', notes: 'opis', due: { date: '2026-12-01', time: '07:15' } }, { now }));
  const doc = { schemaVersion: 1, exportedAt: T, reminders: [r], categories: [], series: [] };
  const frozen = structuredClone(doc);
  const up = upgradeV1ToV2(doc);
  assertEqual(doc, frozen, 'wejście nietknięte:');
  assertEqual(upgradeDocument(doc, 2), up, 'łańcuch kroków daje to samo:');
  assertEqual(upgradeDocument(doc, 1), doc, 'bez podnoszenia:');
  const back = checkBackupData({ format: BACKUP_FORMAT, formatVersion: 2, ...up }, 2);
  assert(back.ok, back.errors?.join(' | '));
  assertEqual(back.doc.reminders, up.reminders);
});

test('kopia v2: dane nowsze niż model aplikacji są odrzucane, nie „obcinane”', () => {
  const res = parseBackup(v2Text(), { maxFormat: 2, targetSchema: 1 });
  assert(!res.ok);
  assert(/nowsze/.test(res.errors.join(' ')), res.errors.join(' '));
});

// --- format 2: poprawny plik ----------------------------------------------------

test('kopia v2: poprawny plik z seriami — wszystkie pola zachowane, podsumowanie z liczbą serii', () => {
  const data = v2Data();
  const res = parseV2(JSON.stringify(data));
  assert(res.ok, res.errors?.join(' | '));
  assertEqual(res.backup.reminders, data.reminders);
  assertEqual(res.backup.series, data.series);
  assertEqual(res.backup.summary, { total: 4, open: 3, done: 1, deleted: 0, categories: 0, series: 2 });
});

// --- format 2: odrzucanie -------------------------------------------------------

test('kopia v2: reguła musi mieć wszystkie pola, w tym tryb i dni tygodnia (bez wartości domyślnych)', () => {
  assert(/reguła: brakuje pól: mode/.test(v2Errors((d) => { delete d.series[0].rule.mode; })));
  assert(/reguła: brakuje pól: weekdays/.test(v2Errors((d) => { delete d.series[1].rule.weekdays; })));
  assert(/reguła: nieznane pola: extra/.test(v2Errors((d) => { d.series[0].rule.extra = 1; })));
  assert(/nieznany tryb/.test(v2Errors((d) => { d.series[0].rule.mode = 'czasem'; })));
  assert(/reguła:.*Dni tygodnia/.test(v2Errors((d) => { d.series[1].rule.weekdays = [1]; })), 'dni tygodnia przy miesiącach');
  assert(/reguła:.*Odstęp/.test(v2Errors((d) => { d.series[1].rule.interval = 0; })));
  assert(/reguła:.*data początkowa/.test(v2Errors((d) => { d.series[1].rule.anchorDate = '2026-02-30'; })));
  assert(/listą albo null/.test(v2Errors((d) => { d.series[0].rule.weekdays = 'pon'; })));
});

test('kopia v2: pola serii — godzina, status, wersja, identyfikator, daty', () => {
  const cases = [
    [(d) => { d.series[0].time = '25:00'; }, /godzina/],
    [(d) => { d.series[0].status = 'paused'; }, /status serii/],
    [(d) => { d.series[0].schemaVersion = 2; }, /wersja rekordu/],
    [(d) => { d.series[0].id = 'abc'; }, /identyfikator/],
    [(d) => { d.series[0].updatedAt = 'wczoraj'; }, /daty/],
    [(d) => { d.series[0].rule = null; }, /„rule”/],
    [(d) => { d.series.push({ ...d.series[0] }); }, /Seria.*powtórzony/],
  ];
  for (const [mutate, pattern] of cases) {
    const msg = v2Errors(mutate);
    assert(pattern.test(msg), `oczekiwano ${pattern}: ${msg}`);
  }
});

test('kopia v2: wystąpienia — odwołania, numery i jedno otwarte wystąpienie na serię', () => {
  const cases = [
    [(d) => { d.reminders[2].seriesId = uuidv7(); }, /nieistniejącą serię/],
    [(d) => { d.reminders[0].occurrence = 0; }, /numer wystąpienia bez serii/],
    [(d) => { d.reminders[2].occurrence = null; }, /niepoprawny numer wystąpienia/],
    [(d) => { d.reminders[2].occurrence = -1; }, /niepoprawny numer wystąpienia/],
    [(d) => { d.reminders[2].occurrence = 1.5; }, /niepoprawny numer wystąpienia/],
    [(d) => { d.reminders[2].seriesId = 'abc'; }, /identyfikator serii/],
    [(d) => { d.reminders[2].occurrence = 0; }, /powtórzony numer wystąpienia 0/],
    [(d) => { d.reminders[1].status = 'open'; d.reminders[1].doneAt = null; }, /więcej niż jedno otwarte/],
    [(d) => { d.reminders[0].schemaVersion = 1; }, /wersja rekordu/],
    [(d) => { delete d.reminders[0].seriesId; }, /brakuje pól: seriesId/],
    [(d) => { delete d.series; }, /brakuje pól: series/],
    [(d) => { d.series = {}; }, /„series” musi być listą/],
  ];
  for (const [mutate, pattern] of cases) {
    const msg = v2Errors(mutate);
    assert(pattern.test(msg), `oczekiwano ${pattern}: ${msg}`);
  }
});

test('kopia v2: usunięte otwarte wystąpienie nie liczy się do limitu jednego otwartego', () => {
  const res = parseV2(v2Text((d) => {
    d.reminders[1].status = 'open';
    d.reminders[1].doneAt = null;
    d.reminders[1].deletedAt = T;
  }));
  assert(res.ok, res.errors?.join(' | '));
});

test('kopia v2: format 1 nie może zawierać pól serii', () => {
  const r = { ...v1Reminder(createReminder({ title: 'X' }, { now })), seriesId: null, occurrence: null };
  const res = parseBackup(v1Text([r]));
  assert(!res.ok);
  assert(/nieznane pola: seriesId, occurrence/.test(res.errors.join(' ')), res.errors.join(' '));
});
