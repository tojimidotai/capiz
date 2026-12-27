// P-routines: schedule maths (Web/studio/pages/routines/schedule.mjs). Builder ↔ expression round-trips for every
// builder kind, stored schedules → builder, validation, next runs (zones, DST, Vixie day rule), the humaniser.
// Run: node --test tests/stage2/routines/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const s = await import(new URL('studio/pages/routines/schedule.mjs', WEB).href);
const STRINGS = (await import(new URL('studio/pages/routines/strings.mjs', WEB).href)).default;
const { pageStrings } = await import(new URL('studio/i18n.mjs', WEB).href);
const t = pageStrings('routines', STRINGS);

const GB = 'en-GB';
const at = (iso) => Date.parse(iso);

test('every builder kind round-trips through its schedule string', () => {
  const cases = [
    [{ kind: 'once', date: '2027-01-15', time: '09:30' }, '2027-01-15T09:30'],
    [{ kind: 'hourly', minute: 15 }, '15 * * * *'],
    [{ kind: 'hourly', minute: 0 }, '0 * * * *'],
    [{ kind: 'daily', time: '08:00' }, '0 8 * * *'],
    [{ kind: 'weekdays', time: '07:45' }, '45 7 * * 1-5'],
    [{ kind: 'weekly', time: '19:00', days: [4, 1] }, '0 19 * * 1,4'],
    [{ kind: 'weekly', time: '10:05', days: [0, 6] }, '5 10 * * 0,6'],
    [{ kind: 'weekly', time: '06:00', days: [0] }, '0 6 * * 0'],
    [{ kind: 'monthly', time: '09:00', dom: 1 }, '0 9 1 * *'],
    [{ kind: 'monthly', time: '23:59', dom: 31 }, '59 23 31 * *'],
  ];
  for (const [builder, expected] of cases) {
    const text = s.builderToSchedule(builder);
    assert.equal(text, expected, `${builder.kind} → string`);
    const back = builder.kind === 'once'
      ? s.scheduleToBuilder({ kind: 'once', run_at: `${text}:00-05:00` })
      : s.scheduleToBuilder({ kind: 'cron', expr: text, display: text });
    assert.equal(back.kind, builder.kind, `${expected} → kind`);
    assert.equal(s.builderToSchedule(back), expected, `${expected} round trip`);
  }
});

test('custom schedules stay custom and round-trip as written', () => {
  for (const expr of ['0 */6 * * *', '0 9-17/2 * * 1-5', '30 8 1,15 * *', '0 9 * 6 *', '*/15 * * * *']) {
    const back = s.scheduleToBuilder({ kind: 'cron', expr });
    assert.equal(back.kind, 'custom', expr);
    assert.equal(s.builderToSchedule(back), expr);
  }
  const interval = s.scheduleToBuilder({ kind: 'interval', minutes: 120, display: 'every 120m' });
  assert.deepEqual([interval.kind, interval.custom], ['custom', 'every 2h']);
  assert.equal(s.scheduleToBuilder({ kind: 'interval', minutes: 2880 }).custom, 'every 2d');
  assert.equal(s.scheduleToBuilder({ kind: 'interval', minutes: 45 }).custom, 'every 45m');
});

test('stored schedules from Hermes map to the builder (names, Sunday as 7, one-shots keep their wall time)', () => {
  assert.deepEqual(pick(s.scheduleToBuilder({ kind: 'cron', expr: '0 17 * * 5', display: 'every friday at 5pm' })), { kind: 'weekly', time: '17:00', days: [5] });
  assert.deepEqual(pick(s.scheduleToBuilder({ kind: 'cron', expr: '0 9 * * mon,thu' })), { kind: 'weekly', time: '09:00', days: [1, 4] });
  assert.deepEqual(pick(s.scheduleToBuilder({ kind: 'cron', expr: '30 6 * * 7' })), { kind: 'weekly', time: '06:30', days: [0] });
  assert.deepEqual(pick(s.scheduleToBuilder({ kind: 'cron', expr: '0 8 * * *' })), { kind: 'daily', time: '08:00' });
  const once = s.scheduleToBuilder({ kind: 'once', run_at: '2026-12-27T06:00:00+01:00' });
  assert.deepEqual([once.kind, once.date, once.time], ['once', '2026-12-27', '06:00']);
});

function pick(b) {
  const out = { kind: b.kind };
  if (['daily', 'weekdays', 'weekly', 'monthly', 'once'].includes(b.kind)) out.time = b.time;
  if (b.kind === 'weekly') out.days = b.days;
  return out;
}

test('validation names the field and the problem', () => {
  const now = at('2026-12-20T12:00:00Z');
  assert.deepEqual(s.validateBuilder({ kind: 'daily', time: '25:00' }), { field: 'time', code: 'time' });
  assert.deepEqual(s.validateBuilder({ kind: 'once', time: '09:00', date: '2026-02-30' }, { now, zone: 'UTC' }), { field: 'date', code: 'date' });
  assert.deepEqual(s.validateBuilder({ kind: 'once', time: '09:00', date: '2026-12-20' }, { now, zone: 'UTC' }), { field: 'date', code: 'past' });
  assert.equal(s.validateBuilder({ kind: 'once', time: '13:00', date: '2026-12-20' }, { now, zone: 'UTC' }), null);
  assert.deepEqual(s.validateBuilder({ kind: 'weekly', time: '09:00', days: [] }), { field: 'days', code: 'days' });
  assert.deepEqual(s.validateBuilder({ kind: 'monthly', time: '09:00', dom: 32 }), { field: 'dom', code: 'dom' });
  assert.deepEqual(s.validateBuilder({ kind: 'hourly', minute: 60 }), { field: 'minute', code: 'minute' });
  assert.deepEqual(s.validateBuilder({ kind: 'custom', custom: '  ' }), { field: 'custom', code: 'empty' });
  assert.equal(s.builderToSchedule({ kind: 'weekly', time: '09:00', days: [] }), '');
});

test('cron next runs: daily in a zone, Vixie OR rule, names, steps', () => {
  const from = at('2026-12-20T07:30:00Z');
  assert.deepEqual(s.nextCronRuns('0 8 * * *', { from, count: 3, zone: 'UTC' }).map(iso),
    ['2026-12-20T08:00:00.000Z', '2026-12-21T08:00:00.000Z', '2026-12-22T08:00:00.000Z']);
  // Europe/Berlin is UTC+1 in December.
  assert.deepEqual(s.nextCronRuns('0 6 * * 0', { from, count: 2, zone: 'Europe/Berlin' }).map(iso),
    ['2026-12-27T05:00:00.000Z', '2027-01-03T05:00:00.000Z']);
  // 13th of the month OR a Friday (both fields set).
  const vixie = s.nextCronRuns('0 9 13 * 5', { from: at('2027-01-01T10:00:00Z'), count: 3, zone: 'UTC' }).map(iso);
  assert.deepEqual(vixie, ['2027-01-08T09:00:00.000Z', '2027-01-13T09:00:00.000Z', '2027-01-15T09:00:00.000Z']);
  assert.deepEqual(s.nextCronRuns('0 9 * * mon-wed', { from: at('2026-12-20T00:00:00Z'), count: 3, zone: 'UTC' }).map(iso),
    ['2026-12-21T09:00:00.000Z', '2026-12-22T09:00:00.000Z', '2026-12-23T09:00:00.000Z']);
  assert.deepEqual(s.nextCronRuns('*/20 * * * *', { from: at('2026-12-20T10:05:00Z'), count: 3, zone: 'UTC' }).map(iso),
    ['2026-12-20T10:20:00.000Z', '2026-12-20T10:40:00.000Z', '2026-12-20T11:00:00.000Z']);
  // strictly after `from`
  assert.equal(iso(s.nextCronRuns('0 8 * * *', { from: at('2026-12-20T08:00:00Z'), count: 1, zone: 'UTC' })[0]), '2026-12-21T08:00:00.000Z');
  assert.deepEqual(s.nextCronRuns('0 9 31 2 *', { from, count: 1, zone: 'UTC' }), []);
  assert.deepEqual(s.nextCronRuns('not a cron', { from }), []);
});

test('cron next runs across a DST change keep the wall-clock time', () => {
  // Berlin moves to summer time on 2027-03-28: 09:00 local is 08:00Z before and 07:00Z after.
  const runs = s.nextCronRuns('0 9 * * *', { from: at('2027-03-26T12:00:00Z'), count: 3, zone: 'Europe/Berlin' }).map(iso);
  assert.deepEqual(runs, ['2027-03-27T08:00:00.000Z', '2027-03-28T07:00:00.000Z', '2027-03-29T07:00:00.000Z']);
  // A time skipped by the change (02:30) moves forward instead of disappearing.
  const skipped = s.nextCronRuns('30 2 28 3 *', { from: at('2027-03-01T00:00:00Z'), count: 1, zone: 'Europe/Berlin' });
  assert.equal(skipped.length, 1);
  assert.equal(new Date(skipped[0]).getUTCDate(), 28);
});

test('intervals continue from the last run; one-shots only while ahead', () => {
  const from = at('2026-12-20T12:00:00Z');
  assert.deepEqual(s.nextRuns({ kind: 'interval', minutes: 120 }, { from, count: 2, lastRunAt: at('2026-12-20T11:00:00Z') }).map(iso),
    ['2026-12-20T13:00:00.000Z', '2026-12-20T15:00:00.000Z']);
  assert.deepEqual(s.nextRuns({ kind: 'interval', minutes: 30 }, { from, count: 1 }).map(iso), ['2026-12-20T12:30:00.000Z']);
  assert.deepEqual(s.nextRuns({ kind: 'once', run_at: '2026-12-24T09:00:00+00:00' }, { from }).map(iso), ['2026-12-24T09:00:00.000Z']);
  assert.deepEqual(s.nextRuns({ kind: 'once', run_at: '2026-12-24T09:00' }, { from, zone: 'Europe/Berlin' }).map(iso), ['2026-12-24T08:00:00.000Z']);
  assert.deepEqual(s.nextRuns({ kind: 'once', run_at: '2026-12-19T09:00:00+00:00' }, { from }), []);
});

test('the Custom field understands cron, intervals and delays; natural phrases are left to Hermes', () => {
  assert.deepEqual(s.parseCustom('0 8 * * 1-5'), { kind: 'cron', expr: '0 8 * * 1-5' });
  assert.deepEqual(s.parseCustom('every 2h'), { kind: 'interval', minutes: 120 });
  assert.deepEqual(s.parseCustom('30m'), { kind: 'interval', minutes: 30 });
  assert.deepEqual(s.parseCustom('hour'), { kind: 'interval', minutes: 60 });
  assert.deepEqual(s.parseCustom('in 45m'), { kind: 'delay', minutes: 45 });
  assert.equal(s.parseCustom('every monday 9am'), null);
  assert.equal(s.parseCustom('0 25 * * *'), null);
  const preview = s.previewBuilder({ kind: 'custom', custom: 'weekdays at 9am' });
  assert.deepEqual(preview, { runs: [], known: false });
  const known = s.previewBuilder({ kind: 'custom', custom: 'every 2h' }, { from: at('2026-12-20T12:00:00Z'), count: 2 });
  assert.equal(known.known, true);
  assert.deepEqual(known.runs.map(iso), ['2026-12-20T14:00:00.000Z', '2026-12-20T16:00:00.000Z']);
});

test('the humaniser puts common schedules in words and leaves the rest as written', () => {
  const words = (schedule) => s.describeSchedule(schedule, { t, locale: GB, now: at('2026-12-20T12:00:00Z'), zone: 'UTC' });
  const cron = (expr) => words({ kind: 'cron', expr });
  assert.deepEqual(cron('0 8 * * *'), { text: 'Every day at 08:00', mono: false });
  assert.deepEqual(cron('0 8 * * 1-5'), { text: 'Weekdays at 08:00', mono: false });
  assert.deepEqual(cron('30 10 * * 0,6'), { text: 'Weekends at 10:30', mono: false });
  assert.deepEqual(cron('0 19 * * 2'), { text: 'Every Tuesday at 19:00', mono: false });
  assert.deepEqual(cron('0 19 * * 4,1'), { text: 'Every Monday and Thursday at 19:00', mono: false });
  assert.deepEqual(cron('0 6 * * 0'), { text: 'Every Sunday at 06:00', mono: false });
  assert.deepEqual(cron('15 * * * *'), { text: 'Every hour at :15', mono: false });
  assert.deepEqual(cron('0 * * * *'), { text: 'Every hour', mono: false });
  assert.deepEqual(cron('0 */6 * * *'), { text: 'Every 6 hours', mono: false });
  assert.deepEqual(cron('*/15 * * * *'), { text: 'Every 15 minutes', mono: false });
  assert.deepEqual(cron('0 9 1 * *'), { text: 'Monthly on day 1 at 09:00', mono: false });
  assert.deepEqual(cron('0 9-17/2 * * 1-5'), { text: '0 9-17/2 * * 1-5', mono: true });
  assert.deepEqual(cron('0 9 1 */3 *'), { text: '0 9 1 */3 *', mono: true });
  assert.deepEqual(words({ kind: 'interval', minutes: 120 }), { text: 'Every 2 hours', mono: false });
  assert.deepEqual(words({ kind: 'interval', minutes: 2880 }), { text: 'Every 2 days', mono: false });
  assert.deepEqual(words({ kind: 'interval', minutes: 1 }), { text: 'Every minute', mono: false });
  assert.deepEqual(words({ kind: 'once', run_at: '2026-12-24T09:00:00-05:00' }), { text: 'Once on 24 Dec at 09:00', mono: false });
  assert.deepEqual(words({ kind: 'once', run_at: '2027-01-03T18:30:00+01:00' }), { text: 'Once on 3 Jan 2027 at 18:30', mono: false });
  // US English uses its own clock.
  assert.equal(s.describeSchedule({ kind: 'cron', expr: '0 19 * * *' }, { t, locale: 'en-US' }).text, 'Every day at 7:00 PM');
});

test('describeBuilder follows the editor as the user picks', () => {
  assert.equal(s.describeBuilder({ kind: 'weekly', time: '08:00', days: [1, 3, 5] }, { t, locale: GB }).text, 'Every Monday, Wednesday and Friday at 08:00');
  assert.equal(s.describeBuilder({ kind: 'weekly', time: '08:00', days: [] }, { t, locale: GB }), null);
  assert.equal(s.describeBuilder({ kind: 'custom', custom: 'every 30m' }, { t, locale: GB }).text, 'Every 30 minutes');
});

test('zone helpers', () => {
  assert.equal(s.isValidZone('Europe/Berlin'), true);
  assert.equal(s.isValidZone('Mars/Olympus'), false);
  assert.equal(s.isValidZone(''), false);
  assert.equal(s.dateInZone(at('2026-12-20T23:30:00Z'), 'Asia/Tokyo'), '2026-12-21');
  assert.equal(s.dateInZone(at('2026-12-20T23:30:00Z'), 'UTC', 1), '2026-12-21');
  assert.equal(iso(s.wallToMs(2026, 12, 24, 9, 0, 'America/New_York')), '2026-12-24T14:00:00.000Z');
});

function iso(ms) { return new Date(ms).toISOString(); }
