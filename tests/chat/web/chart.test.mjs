// Pies and charts as local models write them (rich/pie.mjs, rich/chart.mjs): what is read from odd blocks, the numbers, the steps of a scale, and
// where things stand. Without a browser, with a document that only keeps what it is given; how they look is for the eye (figure.test.mjs draws them
// in the real page).
import test from 'node:test';
import assert from 'node:assert/strict';

class Fake {
  constructor(tag) { Object.assign(this, { tag, attributes: {}, children: [] }); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...more) { this.children.push(...more); }
}
globalThis.document = { createElementNS: (_, tag) => new Fake(tag), createTextNode: (text) => ({ text }) };
const { lines, measure } = await import('../../../Capiz/Web/studio/pages/local-chat/rich/draw.mjs');
const chart = await import('../../../Capiz/Web/studio/pages/local-chat/rich/chart.mjs');
const pie = await import('../../../Capiz/Web/studio/pages/local-chat/rich/pie.mjs');
const { numberOf, say, steps } = chart;

const texts = { ...chart.STRINGS, ...pie.STRINGS };
const t = (key, params = {}) => { assert.ok(key in texts, key); return texts[key].replace(/\{(\w+)\}/g, (_, name) => params[name]); };
const kindOf = (source) => [chart, pie].find((kind) => kind.kinds.includes(lines(source).head.split(/\s/)[0].toLowerCase()));
const drawn = (source, width = 600) => kindOf(source).draw(lines(source), { t, width });
const says = (source, width) => drawn(source, width)?.says ?? null;
const every = (el, test_) => (el.children ? [...(test_(el) ? [el] : []), ...el.children.flatMap((child) => every(child, test_))] : []);
const words = (made) => every(made.el, (el) => el.tag === 'text').map((el) => el.children.map((child) => child.text).join(''));
const marks = (made) => every(made.el, (el) => /hs-lc-fig-full/.test(el.attributes.class));

test('a number is found in what a model writes for one', () => {
  for (const [text, value] of [['45', 45], ['45%', 45], ['45 %', 45], ['1,200', 1200], ['1,200.5', 1200.5], ['1.234,5', 1234.5], ['1.234.567', 1234567], ['12,5', 12.5], ['€ 45', 45], ['$1,000', 1000], ['-3', -3], ['−3.5', -3.5], ['-€3', -3], ['4.5k', 4500], ['2M', 2e6], ['1.2e3', 1200], ['1_000', 1000],
    ['1 200', 1], ['.5', 0.5], ['45 kg', 45], ['"7"', 7], ['~8', 8], ['none', NaN], ['', NaN], ['n/a', NaN], ['null', NaN], ['A4', NaN],
    ['12kg', 12], ['120GB', 120], ['3.5Mio', 3.5e6], ['1.2 million', 1.2e6], ['4.5 M', 4.5e6], ['1.2bn', 1.2e9], ['5min', 5], ['2h30', NaN], ['1h30m', NaN], ['7:30', NaN], ['10-15', NaN], ['1/2', NaN], ['12345abcde', NaN]]) assert.equal(numberOf(text), value, text);
});

test('steps are ones that a person would choose, a few of them, around all numbers', () => {
  assert.deepEqual(steps(0, 28), [0, 10, 20, 30]);
  assert.deepEqual(steps(0, 100), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(steps(-8.5, 31), [-10, 0, 10, 20, 30, 40]);
  assert.deepEqual(steps(0, 0.0037), [0, 0.001, 0.002, 0.003, 0.004]);
  for (const [low, high] of [[0, 1], [0, 7], [180, 200], [-1e9, 3], [0, 1.0000001], [1e-9, 2e-9], [-5, -5], [0, 0], [7, 7], [0, 1e300], [1990, 2025]]) {
    const all = steps(low, high);
    assert.ok(all.length >= 2 && all.length <= 12, `${low} to ${high}: ${all}`);
    assert.ok(all[0] <= Math.min(low, high) + 1e-9 && all.at(-1) >= Math.max(low, high) * (1 - 1e-9) - 1e-9, `${low} to ${high}: ${all}`);
    const gap = (all[1] - all[0]) / 10 ** Math.floor(Math.log10(all[1] - all[0]) + 1e-9);
    assert.ok([1, 2, 2.5, 5].some((one) => Math.abs(one - gap) < 1e-6), `${low} to ${high}: ${gap}`);
  }
});

const PIES = {
  asInTheBook: ['pie title Pets\n    "Dogs" : 386\n    "Cats" : 85', ['Dogs: 82%', 'Cats: 18%']],
  showData: ['pie showData title Pets\n"Dogs" : 386\n"Cats" : 85.9', ['Dogs: 386, 82%', 'Cats: 85.9, 18%']],
  showDataBelow: ['pie\n  showData\n  title Pets\n  "Dogs" : 3\n  "Cats" : 1', ['Dogs: 3, 75%', 'Cats: 1, 25%']],
  titleInQuotes: ['pie\ntitle "My pets"\n"Dogs": 3\n"Cats": 1', ['Dogs: 75%', 'Cats: 25%']],
  noQuotes: ['pie\n  Dogs : 3\n  Cats and birds: 1', ['Dogs: 75%', 'Cats and birds: 25%']],
  percent: ['pie\n"Dogs" : 45%\n"Cats" : 55 %', ['Dogs: 45%', 'Cats: 55%']],
  percentOverHundred: ['pie\nDogs: 70%\nCats: 40%', ['Dogs: 70%', 'Cats: 40%']],
  colonInName: ['pie\n"Dogs: big ones" : 3\n"Cats: 9 lives" : 1', ['Dogs: big ones: 75%', 'Cats: 9 lives: 25%']],
  euros: ['pie showData\n"Rent" : €1,200\n"Food" : €400', ['Rent: €1,200, 75%', 'Food: €400, 25%']],
  units: ['pie showData\nSleep : 8 h\nWork : 8 h', ['Sleep: 8 h, 50%', 'Work: 8 h, 50%']],
  list: ['pie\n- Dogs: 3\n- Cats: 1', ['Dogs: 75%', 'Cats: 25%']],
  commas: ['pie\n"Dogs" : 3,\n"Cats" : 1;', ['Dogs: 75%', 'Cats: 25%']],
  noColon: ['pie\n"Dogs" 3\n"Cats" 1', ['Dogs: 75%', 'Cats: 25%']],
  equals: ['pie\nDogs = 3\nCats = 1', ['Dogs: 75%', 'Cats: 25%']],
  brackets: ['pie\nDogs (3)\nCats (1)', ['Dogs: 75%', 'Cats: 25%']],
  curlyQuotes: ['pie\n“Dogs” : 3\n“Cats” : 1', ['Dogs: 75%', 'Cats: 25%']],
  withZero: ['pie\n"Dogs" : 3\n"Fish" : 0\n"Birds" : -2\n"Cats" : 1', ['Dogs: 75%', 'Cats: 25%']],
  nonsenseBetween: ['pie\n"Dogs" : 3\n%% a remark\nand so on\n"Cats" : 1', ['Dogs: 75%', 'Cats: 25%']],
  donut: ['donut title Pets\n"Dogs" : 3\n"Cats" : 1', ['Dogs: 75%', 'Cats: 25%']],
  frontmatter: ['---\ntitle: Pets\n---\npie\n"Dogs" : 3\n"Cats" : 1', ['Dogs: 75%', 'Cats: 25%']],
  unitsAttached: ['pie showData\n"Email" : 2h\n"Meetings" : 3h\n"Coding" : 3', ['Email: 2h, 25%', 'Meetings: 3h, 38%', 'Coding: 3, 38%']],
  storage: ['pie\n"Photos" : 120GB\n"Apps" : 60 GB\n"System" : 20 GB', ['Photos: 60%', 'Apps: 30%', 'System: 10%']],
  plural: ['pie\nSleep : 8 hours\nSport : 1 hour\nCooking : 1 Hour', ['Sleep: 80%', 'Sport: 10%', 'Cooking: 10%']],
  millions: ['pie\n"A" : 1.5 Mio\n"B" : 500k\n"C" : 2M', ['A: 38%', 'B: 13%', 'C: 50%']],
  germanThousand: ['pie showData\n"Miete" : 1.200\n"Essen" : 400\n"Auto" : 250', ['Miete: 1,200, 65%', 'Essen: 400, 22%', 'Auto: 250, 14%']],
  germanThousandEuro: ['pie\n"Miete" : 1.200 €\n"Essen" : 400 €\n"Auto" : 250 €', ['Miete: 65%', 'Essen: 22%', 'Auto: 14%']],
  manyDigits: ['pie showData\n"a" : 1.0012\n"b" : 1.0013', ['a: 1.0012, 50%', 'b: 1.0013, 50%']],
  tiny: ['pie\n"Dogs" : 9999\n"Cats" : 1', ['Dogs: 100%', 'Cats: <1%']],
  inches: ['pie showData\n"13" MacBook (2026)" : 30\n"Others" : 70', ['13" MacBook (2026): 30, 30%', 'Others: 70, 70%']],
  inchesInAll: ['pie showData\n"27" monitor 144 Hz" : 45\n"24" monitor" : 55', ['27" monitor 144 Hz: 45, 45%', '24" monitor: 55, 55%']],
  inchesAtTheEnd: ['pie\n"TV 55"": 3\n"55" TV" : 1', ['TV 55": 75%', '55" TV: 25%']],
  apostrophes: ["pie\n'Men's shoes 2026' : 30\n'Others' : 70", ["Men's shoes 2026: 30%", 'Others: 70%']],
  valueInQuotes: ['pie\n"Dogs" : "3"\n"Cats" : "1"', ['Dogs: 75%', 'Cats: 25%']],
  valueInInches: ['pie showData\n"Wide" : 30"\n"High" : 10"', ['Wide: 30, 75%', 'High: 10, 25%']],
};
test(`${Object.keys(PIES).length} pies as models write them`, () => {
  for (const [name, [source, wanted]] of Object.entries(PIES)) assert.deepEqual(says(source), wanted, name);
  assert.equal(drawn(PIES.asInTheBook[0]).name, 'Pets');
  assert.equal(drawn(PIES.titleInQuotes[0]).name, 'My pets');
  assert.equal(drawn(PIES.showDataBelow[0]).name, 'Pets');
  assert.equal(drawn(PIES.noQuotes[0]).name, 'Pie chart');
  // A part that can't be read is no part to leave out: all shares would be wrong.
  for (const unsure of ['"A" : 2h30\n"B" : 3\n"C" : 3', '"A" : 500 MB\n"B" : 1.5 GB\n"C" : 2 GB', '"A" : 30 min\n"B" : 2 h', '"A" : 3\n"B" : 7:30', 'Sleep : 7:30\nWork : 8', '"A" : 3\n"Rest" : the rest', 'Rest: ?\nA: 3', '"A" : 3\n"B" : 10-15',
    // Nobody knows where such a name ends.
    '"13" MacBook 2026" 30\n"Others" 70', '"13" MacBook : 30\n"Others" : 70']) assert.equal(drawn(`pie\n${unsure}`), null, unsure);
  assert.deepEqual(says('pie\naccTitle: Pets at home\n"Dogs" : 3\n"Cats" : 1'), ['Dogs: 75%', 'Cats: 25%']);
  for (const nothing of ['pie', 'pie title x', 'pie\n"a" : 0', 'pie\nno numbers here', `pie\n${Array.from({ length: 151 }, (_, i) => `"p${i}" : 1`).join('\n')}`]) assert.equal(drawn(nothing), null, nothing.slice(0, 40));
});

test('a pie never has more than seven colours, and the small parts stay there to be read', () => {
  const many = drawn(`pie\n${Array.from({ length: 12 }, (_, i) => `"Part ${i + 1}" : ${20 - i}`).join('\n')}`);
  assert.equal(marks(many).filter((el) => el.tag === 'path').length, 7);
  assert.equal(many.says.length, 12, 'VoiceOver hears all of them');
  const text = words(many).join(' ');
  for (const name of ['Other', 'Part 7', 'Part 12']) assert.ok(text.includes(name), name);
  const thin = drawn('pie\n"A" : 500\n"B" : 480\n"C" : 5\n"D" : 6');
  assert.equal(marks(thin).filter((el) => el.tag === 'path').length, 3);
  assert.equal(marks(drawn('pie\n"All" : 5')).filter((el) => el.tag === 'path').length, 1, 'one part is a whole disc');
  assert.ok(!words(drawn('pie\n"All" : 5')).includes('Total'));
  assert.ok(words(drawn('pie showData\n"A" : 5\n"B" : 7')).includes('12'), 'the sum stands in the middle');
  assert.ok(words(drawn(PIES.euros[0])).includes('€1,600') && words(drawn(PIES.units[0])).includes('16 h'));
  assert.ok(words(drawn('pie showData\n"A" : €5\n"B" : 7 h')).includes('12'));
});

const CHARTS = {
  asInTheBook: ['xychart-beta\n title "Sales"\n x-axis [jan, feb, mar]\n y-axis "Revenue" 0 --> 100\n bar [50, 60.5, 75]\n line [50, 60.5, 75]', ['jan: 50, 50', 'feb: 60.5, 60.5', 'mar: 75, 75']],
  noBeta: ['xychart\nx-axis [a, b]\nbar [1, 2]', ['a: 1', 'b: 2']],
  quotedNames: ['xychart-beta\nx-axis ["Q1, early", "Q2"]\nbar [1, 2]', ['Q1, early: 1', 'Q2: 2']],
  severalNamed: ['xychart-beta\nx-axis [a, b]\nbar "2025" [1, 2]\nbar "2026" [3, 4]', ['a: 2025 1, 2026 3', 'b: 2025 2, 2026 4']],
  namesWithoutQuotes: ['xychart-beta\nx-axis [a, b]\nline Rain fall [1, 2]\nline Sun: [3, 4]', ['a: Rain fall 1, Sun 3', 'b: Rain fall 2, Sun 4']],
  noNames: ['xychart-beta\nbar [5, 6]', ['1: 5', '2: 6']],
  range: ['xychart-beta\nx-axis "Hours" 0 --> 10\nline [1, 2, 3]', ['0: 1', '5: 2', '10: 3']],
  shortArrow: ['xychart-beta\nx-axis 2020 -> 2022\ny-axis Euros 0 to 50\nline [1, 2, 3]', ['2020: 1', '2021: 2', '2022: 3']],
  overLines: ['xychart-beta\nx-axis [\n  a,\n  b\n]\nbar [\n  1,\n  2\n]', ['a: 1', 'b: 2']],
  neverClosed: ['xychart-beta\nx-axis [a, b\nbar [1, 2', ['a: 1', 'b: 2']],
  noBrackets: ['xychart-beta\nx-axis a, b\nbar 1, 2', ['1: 1', '2: 2']],
  colons: ['xychart-beta\nx-axis: [a, b]\nbar: [1, 2]', ['a: 1', 'b: 2']],
  thousands: ['xychart-beta\nx-axis [a, b, c]\nbar [1,200, 2,500, 3,000]', ['a: 1,200', 'b: 2,500', 'c: 3,000']],
  percentages: ['xychart-beta\nx-axis [a, b]\nbar [10%, 25 %]', ['a: 10', 'b: 25']],
  gaps: ['xychart-beta\nx-axis [a, b, c]\nline [1, null, 3]', ['a: 1', 'c: 3']],
  quotedNumbers: ['xychart-beta\nx-axis [a, b]\nbar ["1", "2"]', ['a: 1', 'b: 2']],
  negative: ['xychart-beta\nx-axis [a, b]\nbar [-4, 6]', ['a: -4', 'b: 6']],
  fewerNames: ['xychart-beta\nx-axis [a]\nbar [1, 2]', ['a: 1', '2: 2']],
  moreNames: ['xychart-beta\nx-axis [a, b, c]\nbar [1, 2]', ['a: 1', 'b: 2']],
  horizontal: ['xychart-beta horizontal\nx-axis [a, b]\nbar [1, 2]', ['a: 1', 'b: 2']],
  inches: ['xychart-beta\nx-axis ["MacBook 13"", "Dell 14"", "HP 15""]\nbar [3100, 2500, 2700]', ['MacBook 13": 3,100', 'Dell 14": 2,500', 'HP 15": 2,700']],
  oneInch: ['xychart-beta\nx-axis ["iPad 11"", "Galaxy Tab", "Surface"]\nbar [1, 2, 3]', ['iPad 11": 1', 'Galaxy Tab: 2', 'Surface: 3']],
  inchWithStroke: ['xychart-beta\nx-axis ["MacBook Air 13\\" M3", "Dell 14\\" (2025)", "HP"]\nbar [3100, 2500, 2700]', ['MacBook Air 13" M3: 3,100', 'Dell 14" (2025): 2,500', 'HP: 2,700']],
  inchInside: ['xychart-beta\nx-axis ["13" MacBook", "Smith, John", "a; b"]\nbar [1, 2, 3]', ['13" MacBook: 1', 'Smith, John: 2', 'a; b: 3']],
  inchWithoutQuotes: ['xychart-beta\nx-axis [MacBook 13", Dell 14", HP]\nbar [1, 2, 3]', ['MacBook 13: 1', 'Dell 14: 2', 'HP: 3']],
  quotesWithoutCommas: ['xychart-beta\nx-axis ["a b" "c"]\nbar [1 2]', ['a b: 1', 'c: 2']],
  neverEnds: ['xychart-beta\nx-axis ["a, b, \'c\']\nbar [1, 2, 3]', ['a: 1', 'b: 2', 'c: 3']],
  units: ['xychart-beta\nx-axis [A, B, C]\nbar [12kg, 15kg, 9]', ['A: 12', 'B: 15', 'C: 9']],
  germanThousand: ['xychart-beta\nx-axis [A, B, C]\nbar [1.200, 400, 250]', ['A: 1,200', 'B: 400', 'C: 250']],
  smallDecimals: ['xychart-beta\nx-axis [A, B, C]\nbar [1.125, 40, 2.5]', ['A: 1.125', 'B: 40', 'C: 2.5']],
  commaDecimals: ['xychart-beta\nx-axis [Q1, Q2, Q3, Q4]\nbar [1,2, 2,5, 3,1, 4,0]', ['Q1: 1.2', 'Q2: 2.5', 'Q3: 3.1', 'Q4: 4']],
  commaDecimalsTight: ['xychart-beta\nx-axis [Q1, Q2, Q3]\nbar [1,2,2,5,3,1]', ['Q1: 1.2', 'Q2: 2.5', 'Q3: 3.1']],
  someDecimals: ['xychart-beta\nx-axis [Q1, Q2, Q3]\nbar [1,5, 2, 3,5]', ['Q1: 1.5', 'Q2: 2', 'Q3: 3.5']],
  exact: ['xychart-beta\nx-axis [Mon, Tue]\nline [1.0812, 1.0823]', ['Mon: 1.0812', 'Tue: 1.0823']],
  plural: ['xychart-beta\nx axis [a, b]\nbars [1, 2]\nLine [2, 1]', ['a: 1, 2', 'b: 2, 1']],
  theme: ["%%{init: {'theme': 'dark'}}%%\nxychart-beta\nx-axis [a, b]\nbar [1, 2]", ['a: 1', 'b: 2']],
};
test(`${Object.keys(CHARTS).length} charts as models write them`, () => {
  for (const [name, [source, wanted]] of Object.entries(CHARTS)) assert.deepEqual(says(source), wanted, name);
  assert.equal(drawn(CHARTS.asInTheBook[0]).name, 'Sales');
  assert.equal(drawn(CHARTS.noBeta[0]).name, 'Chart');
  const large = Array.from({ length: 501 }, (_, i) => i).join(', ');
  // What can't be read stays code: another number than the one that was meant is worse than no chart.
  const three = (list) => `xychart-beta\nx-axis [A, B, C]\nbar [${list}]`;
  for (const unsure of [three('7:30, 8:15, 6:45'), three('500MB, 1.5GB, 2GB'), three('30 min, 2 h, 3 h'), three('2h30, 3, 4'), three('10-15, 20-25, 30'), three('1,5, 2,5, 3, 4,5'), `xychart-beta\nx-axis ["MacBook 13", M3", "Dell"]\nbar [1, 2]`]) assert.equal(drawn(unsure), null, unsure);
  for (const nothing of ['xychart-beta', 'xychart-beta\nbar []', 'xychart-beta\nx-axis [a, b]', 'xychart-beta\nbar [a, b]', `xychart-beta\nline [${large}]`, `xychart-beta\nbar [${large.slice(0, 800)}]`, `xychart-beta\n${'line [1, 2]\n'.repeat(8)}`]) assert.equal(drawn(nothing), null, nothing.slice(0, 40));
});

/** The y of the top and of the bottom of a bar, from its path. */
const span = (el) => { const all = [...el.attributes.d.matchAll(/(?:M[-\d.]+,|V)(-?[\d.]+)/g)].map((found) => Number(found[1])); const r = Number(/q0,-?([\d.]+)/.exec(el.attributes.d)[1]); return [Math.min(...all) - (/^M[-\d.]+,[-\d.]+ V[-\d.]+ q0,-/.test(el.attributes.d) ? r : 0), Math.max(...all) + (/q0,\d/.test(el.attributes.d) ? r : 0)]; };
test('a bar twice as long means twice as much, and bars below zero hang from the same line', () => {
  const [one, two, down] = marks(drawn('xychart-beta\nx-axis [a, b, c]\nbar [10, 20, -10]')).map(span);
  assert.equal(one[1], two[1], 'they stand on one line');
  assert.equal(down[0], one[1], 'and the one below zero hangs from it');
  assert.ok(Math.abs((two[1] - two[0]) / (one[1] - one[0]) - 2) < 0.02 && Math.abs((down[1] - down[0]) - (one[1] - one[0])) < 0.3, JSON.stringify([one, two, down]));
  // Zero stays also when all bars are nearly the same.
  const near = marks(drawn('xychart-beta\nx-axis [a, b]\nbar [100, 104]')).map(span).map(([from, to]) => to - from);
  assert.ok(near[0] / near[1] > 0.95, String(near));
  // Unless the block asks for it. Then the scale is there to say so.
  const asked = words(drawn('xychart-beta\nx-axis [a, b]\ny-axis 95 --> 105\nbar [100, 104]'));
  assert.ok(asked.includes('100') && !asked.includes('0'), String(asked));
});

test('nothing stands outside of the picture, and it is never wider than its place', () => {
  const long = 'xychart-beta\nx-axis ["By train and then on foot", "By car, alone", "Bicycle all year", "Bus", "From home", "Somebody drives them", "Motorcycle"]\nbar [42, 31, 12, 9, 6, 3, -2]';
  const sources = [...Object.values(CHARTS).map(([source]) => source), ...Object.values(PIES).map(([source]) => source), long, long.replace('bar', 'line'), `${long}\nbar "x" [1, 2, 3, 4, 5, 6, 7]`, `xychart-beta\nx-axis [Lisbon, Madrid, Paris, Rome, Vienna, Berlin, Athens, Copenhagen, Stockholm]\nbar [1, 2, 3, 4, 5, 6, 7, 8, 9]\nline [1, 2, 3, 4, 5, 6, 7, 8, 9]`,
    `pie showData\n${Array.from({ length: 9 }, (_, i) => `"A rather long name of a part of this pie, number ${i}" : ${i * 1000 + 1}`).join('\n')}`, 'xychart-beta\nline [5]', 'xychart-beta\nbar [0, 0]', 'xychart-beta\nbar [1e300, 1e-300]', 'xychart-beta\nbar [-1e15, 1e15, 3]', `xychart-beta\nline [${Array.from({ length: 500 }, (_, i) => i ** 2).join(', ')}]`, `xychart-beta\nbar [${Array.from({ length: 150 }, (_, i) => i).join(', ')}]`];
  for (const source of sources) for (const width of [230, 340, 430, 620, 1200]) {
    const made = drawn(source, width);
    assert.ok(made && made.w <= width + 0.5 && made.h > 20 && made.h < 1500, `${source.slice(0, 60)} at ${width}: ${made?.w} × ${made?.h}`);
    for (const el of every(made.el, (one) => ['text', 'rect', 'circle'].includes(one.tag))) {
      const [x, y] = [Number(el.attributes.x ?? el.attributes.cx), Number(el.attributes.y ?? el.attributes.cy)];
      assert.ok(x >= -1 && x <= made.w + 1 && y >= -1 && y <= made.h + 1, `${source.slice(0, 60)} at ${width}: ${el.tag} at ${x}, ${y} in ${made.w} × ${made.h}`);
      if (el.tag !== 'text') continue;
      // Its words too, and names on a slope.
      const { w } = measure(el.children[0].text, { size: Number(el.attributes['font-size']), weight: Number(el.attributes['font-weight']) });
      const flat = el.attributes.transform ? Math.cos((40 * Math.PI) / 180) : 1;
      const from = x - w * flat * ({ end: 1, middle: 0.5 }[el.attributes['text-anchor']] ?? 0);
      assert.ok(from >= -4 && from + w * flat <= made.w + 4, `${source.slice(0, 60)} at ${width}: "${el.children[0].text}" from ${from} to ${from + w * flat} in ${made.w}`);
    }
  }
});

test('lying bars when long names have no room below, numbers at the bars when they have room', () => {
  const names = Array.from({ length: 12 }, (_, i) => `"Department number ${i + 1}"`).join(', ');
  const values = Array.from({ length: 12 }, (_, i) => i + 11).join(', ');
  const lies = (source, width) => every(drawn(source, width).el, (el) => el.tag === 'rect' && /hit/.test(el.attributes.class))[0].attributes.rx !== undefined;
  assert.ok(lies(`xychart-beta\nx-axis [${names}]\nbar [${values}]`, 600));
  assert.ok(!lies('xychart-beta\nx-axis [a, b]\nbar [1, 2]', 600));
  assert.ok(words(drawn('xychart-beta\nx-axis [a, b]\nbar [899, 1749]')).includes('1,749'));
  const crowd = words(drawn(`xychart-beta\nbar [${Array.from({ length: 60 }, (_, i) => i + 1000).join(', ')}]`, 400));
  assert.ok(!crowd.includes('1,059') && crowd.includes('0'), 'without room there is a scale instead');
});

test('two different numbers never read the same: at the scale, at the points and in the list, in as few digits as that takes', () => {
  const of = (list, more = '', width = 600) => { const made = drawn(`xychart-beta\nx-axis [Mon, Tue, Wed, Thu]\n${more}line [${list}]`, width); return { words: words(made), says: made.says.map((line) => line.slice(5)) }; };
  const rates = of('1.0812, 1.0823, 1.0831');
  assert.deepEqual(rates.says, ['1.0812', '1.0823', '1.0831']);
  for (const word of ['1.081', '1.0815', '1.082', '1.083']) assert.ok(rates.words.includes(word), `${word} in ${rates.words}`);
  const prices = of('67234, 67290, 67310, 67355');
  for (const word of ['67,234', '67,290', '67,310', '67,355', '67,250', '67,300']) assert.ok(prices.words.includes(word), `${word} in ${prices.words}`);
  // A wide range stays short, and so does a price.
  assert.ok(['8.3M', '3.8M', '2.7M'].every((word) => of('8336817, 3820914, 2716000').words.includes(word)));
  assert.deepEqual(of('8336817, 3820914').says, ['8,336,817', '3,820,914']);
  assert.ok(of('182.31, 184.5, 183').words.includes('182.31'));
  const bars = words(drawn('xychart-beta\nx-axis [2021, 2022, 2023]\nbar [8336817, 8335897, 8258035]'));
  for (const word of ['8,336,817', '8,335,897', '8,258,035']) assert.ok(bars.includes(word), `${word} in ${bars}`);
  const lying = words(drawn(`xychart-beta horizontal\nx-axis [a, b, c]\nbar [1000000, 1000100, 1000200]`));
  assert.ok(['1,000,000', '1,000,100', '1,000,200'].every((word) => lying.includes(word)), String(lying));
  for (const list of ['1.0812, 1.0823, 1.0831', '67234, 67290, 67310, 67355', '1000000, 1000100, 1000200', '0.00012, 0.00013', '1e-9, 1.1e-9, 1.12e-9', '1e15, 1.0001e15', '5, 5, 5', '0.1, 0.2, 0.30000000000000004']) for (const how of ['line', 'bar']) for (const width of [300, 600]) {
    const made = drawn(`xychart-beta\ny-axis 1 --> 2\n${how} [${list}]`, width);
    const ticks = every(made.el, (el) => el.tag === 'text' && el.attributes['text-anchor'] === 'end').map((el) => el.children[0].text);
    assert.equal(new Set(ticks).size, ticks.length, `${how} [${list}]: ${ticks}`);
    const numbers = list.split(', ').map(Number);
    assert.equal(new Set(made.says.map((line) => line.replace(/^\d+: /, ''))).size, new Set(numbers).size, `${list}: ${made.says}`);
  }
  // The names of a scale of numbers too.
  assert.deepEqual(says('xychart-beta\nx-axis 1 --> 1.2\nline [1, 2, 3, 4, 5]'), ['1: 1', '1.05: 2', '1.1: 3', '1.15: 4', '1.2: 5']);
});

test('a list that never ends its quotation marks, or has thousands of them, is read at once', () => {
  for (const list of ['"a'.repeat(20000), ',"a'.repeat(20000), '"a",'.repeat(20000), ',"'.repeat(20000), '" '.repeat(20000), '1,'.repeat(20000), "'".repeat(40000), '9'.repeat(60000), '9.'.repeat(30000), '9 '.repeat(30000), '-'.repeat(60000), '\u00A0'.repeat(60000)]) {
    for (const source of [`xychart-beta\nx-axis [${list}]\nbar [1, 2]`, `xychart-beta\nx-axis [a, b]\nbar [${list}]`, `pie\n"a" : ${list}\n${list}`]) { const from = performance.now(); drawn(source); assert.ok(performance.now() - from < 400, `${source.slice(0, 50)}: ${Math.round(performance.now() - from)} ms`); }
  }
  const from = performance.now();
  drawn(`xychart-beta\n${`line [${Array.from({ length: 500 }, (_, i) => 1e6 + i / 1000).join(', ')}]\n`.repeat(7)}`);
  assert.ok(performance.now() - from < 400, `${Math.round(performance.now() - from)} ms`);
});
