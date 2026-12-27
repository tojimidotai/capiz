// Gantt charts (rich/gantt.mjs) as local models write them, with their mistakes: when each task is, the scale, the line for today, and that the
// chart can be read. Nothing of it may depend on the zone in which the Mac is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, broken, check, drawn, quickest, real, wordsOf, written } from './kinds-check.mjs';
import { build, skip } from './tool.mjs';

const kind = await import('../../../Capiz/Web/studio/pages/local-chat/rich/gantt.mjs');
const NOW = new Date(2027, 2, 9, 12);
const draw = (source, options) => drawn(kind, source, { now: NOW, ...options });
/** The figure writes "Feb 1 – 3" with thin blanks. */
const plain = (lines) => lines.map((line) => line.replace(/[\u2009\u202F]/g, ' '));
const says = (source) => plain(draw(source).says);

/** name: [the block, what VoiceOver says about it] */
const SAMPLES = {
  leave: ['gantt\n    title Until you leave\n    dateFormat YYYY-MM-DD\n    axisFormat %d %b\n    section Book\n    Room            :done, room, 2027-02-01, 3d\n    Flight          :active, fly, after room, 5d\n    Pena Palace     :pena, 2027-03-20, 1d\n    section Pack\n    Laptop and cable :crit, 2027-04-20, 1d\n    You leave       :milestone, 2027-04-22, 0d',
    ['Book', 'Room: Feb 1 – 3, Done', 'Flight: Feb 4 – 8, Under way', 'Pena Palace: Mar 20', 'Pack', 'Laptop and cable: Apr 20, Critical', 'You leave: Apr 22']],
  // 1 March 2027 is a Monday. Five days without the weekend, and a week that has five days.
  weekends: ['gantt\n dateFormat YYYY-MM-DD\n excludes weekends, 2027-03-10\n Research :a1, 2027-03-01, 5d\n Drafts :a2, after a1, 4d\n Frontend :b1, after a2, 1w\n Test :c1, after a1 b1, 1d\n Go live :milestone, after c1, 0d',
    ['Research: Mar 1 – 5', 'Drafts: Mar 8 – 12', 'Frontend: Mar 15 – 19', 'Test: Mar 22', 'Go live: Mar 23']],
  hours: ['gantt\n title Saturday\n dateFormat HH:mm\n axisFormat %H:%M\n Breakfast : 08:30, 30m\n Train : 09:10, 40m\n Palace: the big one :crit, 10:30, 2h\n Lunch : 13:00, 13:45\n Late : 23:00, 01:00',
    ['Breakfast: 8:30 – 9:00 AM', 'Train: 9:10 – 9:50 AM', 'Palace: the big one: 10:30 AM – 12:30 PM, Critical', 'Lunch: 1:00 – 1:45 PM', 'Late: 11:00 PM – 1:00 AM']],
  // No date anywhere: it counts from the first day.
  undated: ['gantt\n title Learn to swim\n section First\n Float: 5d\n Breathe: 1 week\n section Then\n Crawl: 2 weeks\n Alone in the sea: milestone', ['First', 'Float: Day 1 to 5', 'Breathe: Day 6 to 12', 'Then', 'Crawl: Day 13 to 26', 'Alone in the sea: Day 27']],
  minutes: ['gantt\n Boil water: 10m\n Steep: 1.5h\n Drink: 5 min', ['Boil water: 0:00 – 0:10', 'Steep: 0:10 – 1:40', 'Drink: 1:40 – 1:45']],
  // Names with ":", words for lengths, "critical", a dot in the state, blanks in odd places, no dateFormat.
  loose: ['gantt\nPhase 1: Design :a1, 2027-01-04, 10 days\nPhase 2: Build: critical, a2, after a1, 2 weeks\nPhase 3: Test:a3,after a2,3days\n- Party : 2027-02-05',
    ['Phase 1: Design: Jan 4 – 13', 'Phase 2: Build: Jan 14 – 27, Critical', 'Phase 3: Test: Jan 28 – 30', 'Party: Feb 5']],
  // "3m" beside days are months, "1M" always; and a half one.
  months: ['gantt\n dateFormat YYYY-MM-DD\n Study :a, 2027-01-15, 3m\n Write :b, after a, 1M\n Print :c, after b, 1 month', ['Study: Jan 15 – Apr 14', 'Write: Apr 15 – May 14', 'Print: May 15 – Jun 14']],
  // Before 1970 a time is a number below zero. The year stands in the scale.
  old: ['gantt\n dateFormat YYYY-MM-DD\n Voyage :v, 1911-06-03, 1911-10-19\n Rest :after v, 10d\n Party :1911-10-30, 0d', ['Voyage: Jun 3 – Oct 19', 'Rest: Oct 19 – 28', 'Party: Oct 30']],
  // The end as a date, two dates in one, the end before the beginning.
  ends: ['gantt\n dateFormat YYYY-MM-DD\n A :2027-03-01, 2027-03-05\n B :2027-03-05 to 2027-03-08\n C :2027-03-08 – 2027-03-10\n D :2027-03-12, 2027-03-11\n E :2027-03-12, 2027-03-12', ['A: Mar 1 – 5', 'B: Mar 5 – 8', 'C: Mar 8 – 10', 'D: Mar 12', 'E: Mar 12']],
  // Other dates than dateFormat says, and days that do not exist.
  formats: ['gantt\n dateFormat DD.MM.YYYY\n A :01.03.2027, 2d\n B :2027-03-05, 2d\n C :7 Mar 2027, 1d\n D :2027/02/30, 1d\n E :2027-03-09T00:00:00Z, 1d', ['A: Mar 1 – 2', 'B: Mar 5 – 6', 'C: Mar 7', 'D: Feb 28', 'E: Mar 9']],
  // Named before it is there, after somebody who does not exist, two that wait for each other, and "until".
  order: ['gantt\n dateFormat YYYY-MM-DD\n Late :l, after e, 2d\n Early :e, 2027-03-01, 3d\n Lost :x, after nobody, 1d\n One :o, after t, 1d\n Two :t, after o, 1d\n Fill :f, 2027-03-10, until z\n End :z, 2027-03-20, 1d',
    ['Late: Mar 4 – 5', 'Early: Mar 1 – 3', 'Lost: Mar 4', 'One: Mar 6', 'Two: Mar 5', 'Fill: Mar 10 – 19', 'End: Mar 20']],
  times: ['gantt\n dateFormat YYYY-MM-DD HH:mm\n Talk :a, 2027-03-08 09:00, 90m\n Break :b, after a, 30m\n Night shift :crit, 2027-03-08 22:00, 8h', ['Talk: Mar 8, 9:00 – 10:30 AM', 'Break: Mar 8, 10:30 – 11:00 AM', 'Night shift: Mar 8, 10:00 PM – Mar 9, 6:00 AM, Critical']],
  inclusive: ['gantt\n dateFormat YYYY-MM-DD\n inclusiveEndDates\n A :a, 2027-03-01, 2027-03-05\n B :after a, 2d', ['A: Mar 1 – 5', 'B: Mar 6 – 7']],
  years: ['gantt\n title Energy\n dateFormat YYYY\n Coal :1990, 2038\n Wind :active, 2000, 2045\n Fusion :crit, 2040, 20y', ['Coal: 1990 – 2038', 'Wind: 2000 – 2045, Under way', 'Fusion: 2040 – 2059, Critical']],
  clutter: ['---\nconfig:\n  gantt:\n    barHeight: 20\n---\ngantt\n title: "Garden"\n dateFormat: YYYY-MM-DD\n tickInterval 1week\n todayMarker off\n weekday monday\n %% nothing\n section "Beds & <b>paths</b>"\n Dig<br/>deep :done, crit, a, 2027-03-08, 3d;\n click a href "https://a.example"\n Not a task at all\n Water : soon\n style a fill:#f00',
    ['Beds & paths', 'Dig deep: Mar 8 – 10, Done, Critical', 'Water: soon, Capiz can\'t read this date']],
  chinese: ['gantt\n title 装修计划\n dateFormat YYYY-MM-DD\n section 厨房\n 拆除旧厨房：done, a, 2027-03-01, 5d\n 安装新厨房和所有的电器以及灯具和水管 :b, after a, 10d', ['厨房', '拆除旧厨房: Mar 1 – 5, Done', '安装新厨房和所有的电器以及灯具和水管: Mar 6 – 15']],
  german: ['gantt\n dateFormat D. MMMM YYYY\n Berlin : 1. März 2027, 3d\n München : 4. Maerz 2027, 2d\n Wien : 2027-03-06, 2d\n Graz : 5. Okt. 2027, 1d\n Bern : 12. Dezember, 1d\n Linz : 3. Mai 2027 bis 5. Mai 2027', ['Berlin: Mar 1 – 3', 'München: Mar 4 – 5', 'Wien: Mar 6 – 7', 'Graz: Oct 5', 'Bern: Dec 12', 'Linz: May 3 – 5']],
  commaDates: ['gantt\n Rome : March 1, 2027, 3d\n Oslo : a1, Mar. 5th, 2027, March 7, 2027\n Lima : 9 March, 2027, 1d\n Cairo : after a1, 1d', ['Rome: Mar 1 – 3', 'Oslo: Mar 5 – 7', 'Lima: Mar 9', 'Cairo: Mar 7']],
  twoLengths: ['gantt\n dateFormat HH:mm\n Dough :dough, 17:00, 1h30m\n Bake :bake, after dough, 45m\n Rest :rest, after bake, 1h 5min\n Eat :after rest, 2 hours 15 minutes', ['Dough: 5:00 – 6:30 PM', 'Bake: 6:30 – 7:15 PM', 'Rest: 7:15 – 8:20 PM', 'Eat: 8:20 – 10:35 PM']],
  dayAndHours: ['gantt\n dateFormat YYYY-MM-DD HH:mm\n Trip : 2027-03-08 09:00, 1d 3h\n Walk : 30m', ['Trip: Mar 8, 9:00 AM – Mar 9, 12:00 PM', 'Walk: Mar 9, 12:00 – 12:30 PM']],
  // What can't be read is listed, without a bar, as long as nothing hangs on it.
  unread: ['gantt\n dateFormat YYYY-MM-DD\n section Plan\n Draft : 2027-03-01, 5d\n Build: the big one : crit, Week 2, 5d\n Test : Q1 2027\n Party : 2027-03-20, 1d\n Clean : 2d\n Tour : 2027-03-10, 1M2w\n section Later\n Holidays : TBD, and nobody knows whether it will ever come to that at all',
    ['Plan', 'Draft: Mar 1 – 5', 'Build: the big one: Week 2, 5d, Capiz can\'t read this date', 'Test: Q1 2027, Capiz can\'t read this date', 'Party: Mar 20', 'Clean: Mar 21 – 22', 'Tour: 2027-03-10, 1M2w, Capiz can\'t read this date', 'Later', 'Holidays: TBD, and nobody…, Capiz can\'t read this date']],
  many: [`gantt\n dateFormat YYYY-MM-DD\n${Array.from({ length: 60 }, (_, i) => ` Step ${i} with a name that needs its room :s${i}, ${i ? `after s${i - 1}` : '2026-11-20'}, ${1 + (i % 4)}d`).join('\n')}`, null],
};
const SOURCES = Object.fromEntries(Object.entries(SAMPLES).map(([name, [source]]) => [name, source]));

test('what local models write is understood, with their mistakes', () => {
  for (const [name, [source, wanted]] of Object.entries(SAMPLES)) if (wanted) assert.deepEqual(says(source), wanted, name);
  assert.equal(says(SOURCES.many).length, 60);
  assert.equal(draw(SOURCES.leave).name, 'Until you leave');
  assert.equal(draw(SOURCES.clutter).name, 'Garden');
  assert.equal(draw(SOURCES.loose).name, 'Schedule');
});

test('no words lie on others or on a line, and nothing leaves the picture, at every width', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of [320, 432, 640, 860, 1200]) { const figure = draw(source, { width }); check(figure, `${name} at ${width}`); assert.ok(figure.w <= width); }
});

const bars = (figure) => all(figure.el).filter((one) => one.tag === 'rect' && Number(one.attributes.height) > 11).map((one) => ({ x: Number(one.attributes.x), w: Number(one.attributes.width) }));
test('bars are as long as their time', () => {
  const [a, b, c] = bars(draw('gantt\n dateFormat YYYY-MM-DD\n A :a, 2027-03-01, 10d\n B :after a, 20d\n C :2027-03-06, 5d', { width: 800 }));
  assert.ok(Math.abs(b.w - 2 * a.w) < 0.01 && Math.abs(c.w - a.w / 2) < 0.01 && Math.abs(b.x - a.x - a.w) < 0.01 && Math.abs(c.x - a.x - a.w / 2) < 0.01, JSON.stringify([a, b, c]));
  assert.ok(bars(draw('gantt\n dateFormat YYYY-MM-DD\n A :2020-01-01, 1d\n B :2027-01-01, 1d')).every(({ w }) => w >= 5), 'one day of seven years can still be seen');
});

/** The words of the scale: the small ones above the first task. */
const scale = (source, options) => { const { el } = draw(source, options); const texts = all(el).filter((one) => one.tag === 'text'); const y = Number(texts[0].attributes.y); return plain(texts.filter((one) => Number(one.attributes.y) === y).map((one) => one.children[0].text)); };
test('the scale has sensible steps, from minutes to centuries', () => {
  const chart = (first, ...more) => `gantt\n dateFormat YYYY-MM-DD HH:mm\n A :${first}\n${more.map((one) => ` B :${one}\n`).join('')}`;
  assert.deepEqual(scale(chart('2027-03-08 09:00, 1h'), { width: 700 }), ['9:00 AM', '9:10 AM', '9:20 AM', '9:30 AM', '9:40 AM', '9:50 AM', '10:00 AM']);
  assert.deepEqual(scale(chart('2027-03-08 00:00, 39h'), { width: 700 }).slice(0, 5), ['Mar 8', '6:00 AM', '12:00 PM', '6:00 PM', 'Mar 9']);
  assert.deepEqual(scale('gantt\n A :2027-03-01, 5d', { width: 600 }), ['Mar 1', 'Mar 2', 'Mar 3', 'Mar 4', 'Mar 5', 'Mar 6']);
  assert.deepEqual(scale('gantt\n A :2027-03-03, 40d', { width: 640 }), ['Mar 8', 'Mar 15', 'Mar 22', 'Mar 29', 'Apr 5', 'Apr 12'], 'weeks begin on Monday');
  assert.deepEqual(scale('gantt\n A :2026-10-15, 9M', { width: 640 }), ['Nov 2026', 'Jan 2027', 'Mar', 'May', 'Jul'], 'a year is named where it begins');
  assert.deepEqual(scale('gantt\n A :1900-01-01, 200y', { width: 640 }), ['1900', '1920', '1940', '1960', '1980', '2000', '2020', '2040', '2060', '2080', '2100']);
  assert.equal(scale(SOURCES.old, { width: 640 })[0], 'Jul 1911');
  assert.deepEqual(scale(SOURCES.undated, { width: 640 }), ['Week 1', 'Week 2', 'Week 3', 'Week 4']);
  for (const [name, source] of Object.entries(SOURCES)) for (const width of [320, 640, 900]) { const found = scale(source, { width }); assert.ok(found.length >= 2 && found.length <= 20, `${name} at ${width}: ${found}`); }
});

test('the line for today is there only when today is inside, and nobody has switched it off', () => {
  const has = (source, now) => wordsOf(draw(source, { now }).el).includes('Today');
  const source = 'gantt\n dateFormat YYYY-MM-DD\n A :2027-03-01, 10d';
  assert.deepEqual([[2027, 1, 28, 23, 59], [2027, 2, 1, 0, 0], [2027, 2, 10, 23, 59], [2027, 2, 11, 0, 0]].map((at) => has(source, new Date(...at))), [false, true, true, false]);
  assert.equal(has(`${source}\n todayMarker off`, NOW), false);
  assert.equal(has(SOURCES.undated, new Date(1970, 0, 3)), false);
  assert.equal(has(SOURCES.hours, new Date(1970, 0, 1, 10)), false);
});

test('the chart is the same in every zone, also in the night when the clocks change', () => {
  const zone = process.env.TZ;
  const chart = 'gantt\n dateFormat YYYY-MM-DD\n A :a, 2027-03-26, 5d\n B :b, after a, 1M\n C :2027-10-30, 3d\n D :milestone, 2027-11-07, 0d';
  const seen = new Set();
  try {
    for (const name of ['UTC', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'Europe/Berlin']) {
      process.env.TZ = name;
      const now = new Date(2027, 2, 28, 2, 30);
      // 2:30 does not exist in Berlin on that day.
      if (now.getHours() !== 2) now.setHours(2);
      seen.add([chart, SOURCES.weekends, SOURCES.times, SOURCES.years].map((source) => written(draw(source, { now: new Date(2027, 2, 27, 2, 30) }).el) + says(source)).join());
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  assert.equal(seen.size, 1);
});

test('what is done, under way and critical looks different, and is explained', () => {
  const shapes = (source) => all(draw(source).el).filter((one) => /^hs-lc-c-/.test(one.attributes.class ?? '') && one.children.some((child) => child.tag === 'rect' && Number(child.attributes.height) > 11)).map((one) => `${one.attributes.class.slice(8)} ${one.children[0].attributes.class.slice(10)}`);
  assert.deepEqual(shapes('gantt\n A :done, 2027-03-01, 5d\n B :active, 5d\n C :crit, 5d\n D :5d'), ['gray box', 'violet full', 'rose box', 'violet box']);
  assert.deepEqual(shapes('gantt\n A :2027-03-01, 5d\n section S\n B :5d'), ['violet full', 'teal full'], 'without states all are full');
  const words = wordsOf(draw(SOURCES.leave).el);
  for (const word of ['Done', 'Under way', 'Critical', 'Planned']) assert.ok(words.includes(word), word);
  assert.ok(!wordsOf(draw(SOURCES.weekends).el).includes('Planned'));
});

test('nothing useful, too much, or impossible numbers give no figure', () => {
  const none = (source) => { let figure = null; try { figure = draw(source); } catch (error) { assert.ok(error instanceof TypeError || error instanceof RangeError, String(error)); } assert.equal(figure, null, source.slice(0, 80)); };
  for (const source of ['gantt', 'gantt\n title Only\n dateFormat YYYY-MM-DD', 'gantt\n section A\n Something\n Else : what is this', 'gantt\n A :2027-01-01, 999999y',
    // Something hangs on a task that can't be read: its place would be a wrong one.
    'gantt\n A :2027-01-01, 2d\n B :15. Foo 2027, 7d\n C :5d', 'gantt\n B :soon\n C :5d', 'gantt\n A :2027-01-01, 2d\n B :b, next week\n D :2027-03-01, 1d\n C :after b, 5d', 'gantt\n A :2027-01-01, until b\n D :2027-03-01, 1d\n B :b, next week',
    'gantt\n dateFormat HH:mm\n A :2027-01-01 08:00, 1h\n B :later on\n C :10:00, 1h', `gantt\n${' A :1d\n'.repeat(151)}`, `gantt\n${' section x\n'.repeat(3000)}`]) none(source);
});

test('a stranger\'s words are only words', () => {
  const { el } = draw('gantt\n dateFormat (((.*)*)*)YYYY\n axisFormat <script>\n section <img src=x onerror=alert(1)>\n <script>alert(1)</script> {n} :2027-03-01, 5d');
  assert.ok(wordsOf(el).join(' ').includes('{n}'));
  assert.ok(all(el).every((one) => Object.values(one.attributes).every((value) => !/script|example|alert/.test(value))));
});

test('half and broken blocks give a chart that can be read, or none', () => {
  let some = 0;
  for (const source of broken(Object.values(SOURCES).filter((text) => text !== SOURCES.many), 1000)) {
    for (const width of [400, 700]) {
      let figure;
      try { figure = draw(source, { width }); } catch (error) { throw new Error(`${error.message} in\n${source}`, { cause: error }); }
      if (figure) { check(figure, source); some += 1; }
    }
  }
  assert.ok(some > 1700, `${some}`);
});

test('it is quick, also with something hostile', () => {
  const time = (source) => { const before = performance.now(); try { draw(source); } catch { /* shown as code */ } return performance.now() - before; };
  time(SOURCES.leave);
  for (const [name, source] of Object.entries(SOURCES)) assert.ok(quickest(() => draw(source), 50) < 50, name);
  const rows = (row) => `gantt\n${`${row}\n`.repeat(340)}`;
  for (const [name, source] of Object.entries({
    colons: rows(':'.repeat(580)), commas: rows(`a:${'1d,'.repeat(190)}`), blanks: rows(`a:${' '.repeat(500)}x`), dashes: rows(`a:${' - '.repeat(190)}`), after: rows(`a:after ${'b '.repeat(280)}`),
    letters: `gantt\n dateFormat ${'MMM'.repeat(200)}\n${`a:${'jan'.repeat(150)}\n`.repeat(300)}`, away: 'gantt\n excludes weekends, monday, tuesday, wednesday, thursday\n A:2027-03-01, 5000d', all: 'gantt\n excludes weekends, monday, tuesday, wednesday, thursday, friday\n A:2027-03-01, 5d', one: `gantt\n${'a:1d;'.repeat(40_000)}`,
    chain: `gantt\n${Array.from({ length: 150 }, (_, i) => `a:t${i}, after t${i + 1}, 1d`).join('\n')}`,
  })) { const ms = time(source); assert.ok(ms < 1500, `${name}: ${ms} ms`); }
});

await build();
test('in the real WebKit, with the real font', { skip }, async () => {
  const { wrong, slowest } = await real('gantt', SOURCES, [432, 640, 860]);
  assert.deepEqual(wrong, []);
  assert.ok(slowest < 50, `${slowest} ms`);
});
