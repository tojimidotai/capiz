// Timelines (rich/timeline.mjs) as local models write them, with their mistakes: what is understood, how they lie or stand, and that they can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, broken, check, drawn, quickest, real, wordsOf } from './kinds-check.mjs';
import { build, skip } from './tool.mjs';

const kind = await import('../../../Capiz/Web/studio/pages/local-chat/rich/timeline.mjs');
const draw = (source, options) => drawn(kind, source, options);

/** name: [the block, what VoiceOver says about it] */
const SAMPLES = {
  lisbon: ['timeline\n    title Lisbon in five dates\n    section Old city\n        1147 : Afonso Henriques takes the city\n        1501 : Work on the monastery in Belém begins\n        1755 : Earthquake, fire and flood on November 1\n    section New city\n        1966 : The bridge over the Tagus opens\n        1974 : Carnation Revolution on April 25 : The bridge gets that name',
    ['Old city', '1147: Afonso Henriques takes the city', '1501: Work on the monastery in Belém begins', '1755: Earthquake, fire and flood on November 1', 'New city', '1966: The bridge over the Tagus opens', '1974: Carnation Revolution on April 25; The bridge gets that name']],
  // Events on lines of their own that begin with ":", no blank before the ":", a <br>.
  web: ['timeline\n title History of the web\n 1991: First website\n      : First browser\n 1995 : JavaScript : Java<br/>applets\n 2004:Facebook', ['1991: First website; First browser', '1995: JavaScript; Java applets', '2004: Facebook']],
  // Hours have a ":" too.
  day: ['timeline\n title: A day in Rome\n section Morning\n  08:30 : Coffee at the bar; standing\n  10:00 - 12:30 : Colosseum : Forum\n section: Afternoon\n  13:00: Lunch at 13:15\n  15:00 : Rest\n  17:00 : Walk to the Pantheon and get an ice cream that is far too big for one person\n section Evening\n  20:00 : Dinner',
    ['Morning', '08:30: Coffee at the bar; standing', '10:00 - 12:30: Colosseum; Forum', 'Afternoon', '13:00: Lunch at 13:15', '15:00: Rest', '17:00: Walk to the Pantheon and get an ice cream that is far too big for one person', 'Evening', '20:00: Dinner']],
  // A dash instead of the ":", but a span of years stays one time.
  dashes: ['timeline\n1998 - Google begins\n1914 - 1918\n2001 – Wikipedia\n1939 - 1945 : Second World War', ['1998: Google begins', '1914 - 1918', '2001: Wikipedia', '1939 - 1945: Second World War']],
  // As a list, or with the events only moved to the right.
  bullets: ['timeline\n  2002\n    - LinkedIn\n    * Friendster\n  2004\n    Facebook\n    Flickr\n  2006', ['2002: LinkedIn; Friendster', '2004: Facebook; Flickr', '2006']],
  quoted: ['timeline LR\n title "Plan: 2027"\n "Q1: start" : "Hire two people; one of them for sales"\n "Q2" : "See https://a.example/plan"\n Q3', ['Q1: start: Hire two people; one of them for sales', 'Q2: See https://a.example/plan', 'Q3']],
  // Everything in one line, or with a ";" at each end.
  short: ['timeline; title Bread; 08:00 : Dough; 10:00 : Fold; 12:00 : Bake', ['08:00: Dough', '10:00: Fold', '12:00: Bake']],
  semicolons: ['timeline;\n1969 : Moon;\n1989 : Wall;', ['1969: Moon', '1989: Wall']],
  clutter: ['%%{init: {"theme":"base"}}%%\ntimeline\n%% a comment\nstyle x fill:#f00\nclassDef y fill:#0f0\nsection\n2020 : **Bold** &amp; `code`\nsection Empty\nsection Last\n2021 : fa:fa-car Drive', ['2020: Bold & code', 'Last', '2021: Drive']],
  words: ['timeline\nsection The long nineteenth century and what came of it for the people in the valley\nBefore the French Revolution (until 1789) : Nothing much : Donaudampfschifffahrtsgesellschaftskapitänsmütze\nAfterwards : A very long event that goes on and on, because somebody had a lot to say about it and nobody told them to stop, so that in the end it takes more than the five lines that a card can have in a narrow column of a chat',
    ['The long nineteenth century and what came of it for the people in the valley', 'Before the French Revolution (until 1789): Nothing much; Donaudampfschifffahrtsgesellschaftskapitänsmütze', 'Afterwards: A very long event that goes on and on, because somebody had a lot to say about it and nobody told them to stop, so that in the end it takes more than the five lines that a card can have in a narrow column of a chat']],
  chinese: ['timeline\n title 中国历史\n section 古代\n 公元前221年：秦始皇统一中国\n 618年 : 唐朝建立\n section 现代\n 1949年：中华人民共和国成立', ['古代', '公元前221年: 秦始皇统一中国', '618年: 唐朝建立', '现代', '1949年: 中华人民共和国成立']],
  arabic: ['timeline\n 622 : الهجرة\n 762 : بناء بغداد 😀', ['622: الهجرة', '762: بناء بغداد 😀']],
  one: ['timeline\n 1905 : Four papers : A theory', ['1905: Four papers; A theory']],
  many: [`timeline\n${Array.from({ length: 40 }, (_, i) => `${1980 + i} : Event ${i}`).join('\n')}`, Array.from({ length: 40 }, (_, i) => `${1980 + i}: Event ${i}`)],
};
const SOURCES = Object.fromEntries(Object.entries(SAMPLES).map(([name, [source]]) => [name, source]));

test('what local models write is understood, with their mistakes', () => {
  for (const [name, [source, wanted]] of Object.entries(SAMPLES)) assert.deepEqual(draw(source).says, wanted, name);
  assert.equal(draw(SOURCES.lisbon).name, 'Lisbon in five dates');
  assert.equal(draw(SOURCES.short).name, 'Bread');
  assert.equal(draw(SOURCES.arabic).name, 'Timeline');
});

test('no words lie on others or on a line, and nothing leaves the picture, at every width', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of [300, 432, 640, 860, 1200]) { const figure = draw(source, { width }); check(figure, `${name} at ${width}`); assert.ok(figure.w <= width, `${name} at ${width} needs ${figure.w}`); }
});

/** The dots of the times, in their order. */
const dots = (figure) => all(figure.el).filter((one) => one.tag === 'circle').map((one) => [Number(one.attributes.cx), Number(one.attributes.cy)]);
test('it lies where there is room and stands upright where there is not', () => {
  const apart = (list) => list.slice(1).map((value, i) => value - list[i]);
  const lying = dots(draw(SOURCES.lisbon, { width: 860 }));
  assert.equal(new Set(lying.map(([, y]) => y)).size, 1);
  assert.ok(apart(lying.map(([x]) => x)).every((gap) => gap > 100), JSON.stringify(lying));
  for (const [name, width] of [['lisbon', 432], ['many', 1200], ['one', 860]]) {
    const upright = dots(draw(SOURCES[name], { width }));
    assert.equal(new Set(upright.map(([x]) => x)).size, 1, name);
    assert.ok(apart(upright.map(([, y]) => y)).every((gap) => gap > 20), name);
  }
});

test('the sections keep apart, each in a colour of its own', () => {
  for (const width of [432, 860]) {
    const figure = draw(SOURCES.lisbon, { width });
    const groups = figure.el.children.map((one) => one.attributes.class);
    assert.deepEqual(groups, ['hs-lc-c-violet', 'hs-lc-c-teal']);
    const grounds = all(figure.el).filter((one) => one.attributes.class === 'hs-lc-fig-area').map(({ attributes: { x, y, width: w, height: h } }) => [x, y, w, h].map(Number));
    assert.equal(grounds.length, 2);
    const [[x1, y1, w1, h1], [x2, y2]] = grounds;
    assert.ok(x2 > x1 + w1 || y2 > y1 + h1, `${width}`);
  }
  assert.equal(all(draw(SOURCES.web).el).some((one) => one.attributes.class === 'hs-lc-fig-area'), false, 'without sections there is no ground');
});

test('nothing useful or too much gives no figure', () => {
  for (const source of ['timeline', 'timeline\n title Only a title', 'timeline\nsection One\nsection Two', `timeline\n${'2000 : x : y\n'.repeat(60)}`, `timeline\n${'2000 : x\n'.repeat(5000)}`]) assert.equal(draw(source), null, source.slice(0, 60));
});

test('a stranger\'s words are only words', () => {
  const { el } = draw('timeline\nsection <img src=x onerror=alert(1)>\n2000 : <script>alert(1)</script> : url(https://a.example) </text>');
  assert.ok(wordsOf(el).join(' ').includes('<script>'));
  assert.ok(all(el).every((one) => Object.values(one.attributes).every((value) => !/script|example|alert/.test(value))));
});

test('half and broken blocks give a figure that can be read, or none', () => {
  let some = 0;
  for (const source of broken(Object.values(SOURCES), 800)) {
    for (const width of [400, 800]) {
      let figure;
      try { figure = draw(source, { width }); } catch (error) { throw new Error(`${error.message} in\n${source}`, { cause: error }); }
      if (figure) { check(figure, source); some += 1; }
    }
  }
  assert.ok(some > 1400, `${some}`);
});

test('it is quick, also with something hostile', () => {
  const time = (source) => { const before = performance.now(); draw(source); return performance.now() - before; };
  time(SOURCES.lisbon);
  for (const [name, source] of Object.entries(SOURCES)) assert.ok(quickest(() => draw(source), 50) < 50, name);
  for (const piece of [':', '"', '1:', '1 - ', ' ', '- ', ';', '1 : x\n', 'section a\n', ':::\n']) {
    const ms = time(`timeline\n${piece.repeat(Math.floor(200_000 / piece.length))}`);
    assert.ok(ms < 1000, `${JSON.stringify(piece)}: ${ms} ms`);
  }
});

await build();
test('in the real WebKit, with the real font', { skip }, async () => {
  const { wrong, slowest } = await real('timeline', SOURCES, [432, 640, 860]);
  assert.deepEqual(wrong, []);
  assert.ok(slowest < 50, `${slowest} ms`);
});
