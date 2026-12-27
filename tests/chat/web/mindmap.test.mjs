// Mind maps (rich/mindmap.mjs): blocks as local models write them are read as the tree that was meant, and in every width no thought lies on
// another one, every line goes from a thought to the one that hangs at it, and nothing leaves the picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, broken, drawn, quickest, real, wordsOf, written } from './kinds-check.mjs';
import { build, skip } from './tool.mjs';
import * as mindmap from '../../../Capiz/Web/studio/pages/local-chat/rich/mindmap.mjs';
import { lines, measure, NAMES } from '../../../Capiz/Web/studio/pages/local-chat/rich/draw.mjs';

/** name: [the block, the tree that is meant: "thought(what hangs at it, …)"]. */
const SAMPLES = {
  laptop: [`mindmap
  root((Which laptop?))
    Work
      Writing and mail
      Large spreadsheets
      Video calls
    Travel
      Under 1.4 kg
      Battery for a day
    Money
      At most 1,200 €
      Used is fine
    Later
      Can memory be added?
      Repairs`, 'Which laptop?(Work(Writing and mail,Large spreadsheets,Video calls),Travel(Under 1.4 kg,Battery for a day),Money(At most 1,200 €,Used is fine),Later(Can memory be added?,Repairs))'],
  shapes: [`mindmap
  root)Garden(
    a[Vegetables]
      b(Tomatoes)
      c((Beans))
    d))Pests((
      e{{Snails}}
      f["Aphids (green)"]`, 'Garden(Vegetables(Tomatoes,Beans),Pests(Snails,Aphids (green)))'],
  brackets: [`mindmap
  root((Budget))
    Costs (per year)
      Rent (1,100 € a month)
      print(x)
    Income (after tax)
      Salary [net]`, 'Budget(Costs (per year)(Rent (1,100 € a month),print(x)),Income (after tax)(Salary [net]))'],
  bullets: [`mindmap
  - Project launch
    - Marketing
      - Website
      * Posters
    - Product
      1. Test
      2. Fix`, 'Project launch(Marketing(Website,Posters),Product(1. Test,2. Fix))'],
  numbers: [`mindmap
  root((20. Jahrhundert))
    1. Weltkrieg
      1914 bis 1918
    2. Weltkrieg
    3. Oktober 1990
    1. [Research]
    2. ("Build")
    3) ((Ship))
    - 4. Rest`, '20. Jahrhundert(1. Weltkrieg(1914 bis 1918),2. Weltkrieg,3. Oktober 1990,1. Research,2. Build,3) Ship,4. Rest)'],
  headAndFirst: [`mindmap root((Holidays))
  Sea
    Portugal
  Mountains`, 'Holidays(Sea(Portugal),Mountains)'],
  flat: [`mindmap
Dinner
Soup
Bread
Salad`, 'Dinner(Soup,Bread,Salad)'],
  severalRoots: [`mindmap
  Health
    Sleep
  Sport
    Running
  Food`, 'Health(Sleep,Sport(Running),Food)'],
  tabs: ['mindmap\n\troot((Move))\n\t\tBoxes\n\t\t\tKitchen\n\t\tVan\n        Friends', 'Move(Boxes(Kitchen),Van,Friends)'],
  uneven: [`mindmap
    Book
       Characters
            Ann
          Ben
       Places
         Lisbon`, 'Book(Characters(Ann,Ben),Places(Lisbon))'],
  dressed: [`mindmap
  root((mindmap))
    Origins
      Long history
      ::icon(fa fa-book)
      Popular:::urgent large
    Tools ::icon(fas fa-wrench)
      Pen and paper
    classDef urgent fill:red`, 'mindmap(Origins(Long history,Popular),Tools(Pen and paper))'],
  quotes: [`mindmap
  root("\`**Ideas** for the party\`")
    "Music, loud"
    'Food'
      "Ann's cake
    Line<br/>break`, 'Ideas for the party(Music, loud,Food(Ann\'s cake),Line break)'],
  comments: [`mindmap
  %% first draft
  root((Talk))
    Beginning %% short
    \`\`\`
    End`, 'Talk(Beginning,End)'],
  hostile: [`mindmap
  root((<img src=x onerror=alert(1)>))
    <script>alert(2)</script>
      [click](javascript:alert(3))
    constructor
      __proto__`, null],
  scripts: [`mindmap
  root((旅行计划))
    交通
      火车
    السكن
      فندق
    Φαγητό
    👨‍👩‍👧 Familie`, '旅行计划(交通(火车),السكن(فندق),Φαγητό,👨‍👩‍👧 Familie)'],
  long: [`mindmap
  root((A thought in the middle that is much longer than the thought in the middle of a map should ever be))
    A first branch that explains itself in a whole sentence instead of a word
      And below it another sentence, because the model likes to write
    Donaudampfschifffahrtsgesellschaftskapitänsmütze
      Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetz`, null],
  one: [`mindmap
  Reasons
    Price`, 'Reasons(Price)'],
  deep: [`mindmap
  Company
    Sales
      North
        Hamburg
          Ann
            Monday
    Service`, 'Company(Sales(North(Hamburg(Ann(Monday)))),Service)'],
  project: [`mindmap
  root((New website))
    Content
      Texts
        Home
        About us
        Prices
      Pictures
        Team
        Workshop
    Design
      Colours
      Fonts
      Logo
        Large
        Small
    Technology
      Hosting
      Domain
      Backups
        Every night
    People
      Ann writes
      Ben draws
      Cleo builds
    Dates
      Draft in May
      Test in June
      Online in July`, null],
};
const SOURCES = Object.fromEntries(Object.entries(SAMPLES).map(([name, [source]]) => [name, source]));
const WIDTHS = [300, 460, 680, 1000];
const read = (source) => mindmap.read(lines(source));
const draw = (source, width = 680) => drawn(mindmap, source, { width });
const tree = ({ text, kids }) => text.replace(/\n/g, ' ') + (kids.length ? `(${kids.map(tree).join(',')})` : '');
const count = ({ kids }) => 1 + kids.reduce((sum, kid) => sum + count(kid), 0);

/** Everything that is wrong with where the thoughts stand. */
function faults({ list, w, h }) {
  const wrong = [];
  list.forEach((a, i) => {
    if (!(a.x >= -0.01 && a.y >= -0.01 && a.x + a.w <= w + 0.01 && a.y + a.h <= h + 0.01)) wrong.push(`"${a.text}" leaves the picture`);
    for (const b of list.slice(i + 1)) if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) wrong.push(`"${a.text}" lies on "${b.text}"`);
    for (const kid of a.kids) if (kid.side > 0 ? kid.x < a.x + a.w + 20 : kid.side < 0 ? kid.x + kid.w > a.x - 20 : kid.y < a.y + a.h || kid.x <= a.x) wrong.push(`"${kid.text}" does not stand behind "${a.text}"`);
  });
  return wrong;
}
/** Any tree of `n` thoughts, the same one for the same seed. */
function anyTree(seed, n) {
  let state = (seed * 2654435761) % 4294967296 || 1;
  const random = (most) => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state % most; };
  const words = ['Price', 'Time', 'a longer thought', 'Who does it?', 'something that needs more than one line to be said', 'x'];
  const thoughts = [{ text: 'Root', kids: [] }];
  while (thoughts.length < n) { const one = { text: words[random(words.length)], kids: [] }; thoughts[random(random(2) ? thoughts.length : Math.min(6, thoughts.length))].kids.push(one); thoughts.push(one); }
  return thoughts[0];
}

test('every block is read as the tree that was meant', () => {
  for (const [name, [source, meant]] of Object.entries(SAMPLES)) if (meant) assert.equal(tree(read(source)), meant, name);
  assert.equal(count(read(SOURCES.project)), 28);
});

test('nothing useful or too much gives no figure', () => {
  const rows = (n) => `mindmap\n Root\n${'  Thought\n'.repeat(n - 1)}`;
  assert.equal(count(read(rows(150))), 150);
  assert.equal(read(rows(151)), null);
  assert.equal(read(`mindmap\n Root\n  One\n${'  ::icon(fa)\n'.repeat(299)}`), null);
  for (const source of ['mindmap', 'mindmap\n  Alone', 'mindmap\n  ::icon(fa fa-x)', 'mindmap\n%% nothing']) assert.equal(draw(source), null, source);
});

test('in every width no thought lies on another one and nothing leaves the picture', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of WIDTHS) {
    const plan = mindmap.place(read(source), width);
    assert.deepEqual(faults(plan), [], `${name} at ${width}`);
    if (name !== 'deep') assert.ok(plan.w <= width, `${name} at ${width}: ${plan.w}`);
  }
  for (let seed = 1; seed <= 60; seed += 1) for (const width of WIDTHS) assert.deepEqual(faults(mindmap.place(anyTree(seed, 2 + ((seed * 37) % 149)), width)), [], `${seed} at ${width}`);
});

test('with room the branches go to both sides, in a narrow column down', () => {
  const sides = (width) => new Set(mindmap.place(read(SOURCES.project), width).list.map((one) => one.side).filter((side) => side !== undefined));
  assert.deepEqual([...sides(900)].sort(), [-1, 1]);
  assert.deepEqual([...sides(300)], [0]);
  // The two sides are about as high as each other.
  const { list, h } = mindmap.place(read(SOURCES.project), 900);
  for (const side of [-1, 1]) { const mine = list.filter((one) => one.side === side); assert.ok(Math.max(...mine.map((one) => one.y + one.h)) - Math.min(...mine.map((one) => one.y)) > 0.7 * h); }
});

test('a line goes from every thought to each that hangs at it', () => {
  for (const width of WIDTHS) {
    const { list } = mindmap.place(read(SOURCES.project), width - 4);
    const near = (a, b) => Math.abs(a - b) < 0.6;
    const ends = all(draw(SOURCES.project, width).el).filter((one) => one.tag === 'path').flatMap((one) => one.attributes.d.split('M').slice(1)).map((d) => {
      const numbers = d.match(/-?[\d.]+/g).map(Number);
      return { from: numbers.slice(0, 2), to: d.includes('H') ? [numbers.at(-1), numbers.at(-2)] : numbers.slice(-2) };
    });
    let found = 0;
    for (const one of list) for (const kid of one.kids) {
      const at = [kid.side < 0 ? kid.x + kid.w : kid.x, kid.y + kid.h / 2];
      const begins = ([x, y]) => x > one.x - 0.6 && x < one.x + one.w + 0.6 && y > one.y - 0.6 && y < one.y + one.h + 0.6;
      assert.equal(ends.filter(({ from, to }) => begins(from) && near(to[0], at[0]) && near(to[1], at[1])).length, 1, `${one.text} to ${kid.text} at ${width}`);
      found += 1;
    }
    assert.equal(ends.length, found);
  }
});

test('every branch has a colour of its own, and all that hangs at it has the same', () => {
  const classes = all(draw(SOURCES.laptop).el).map((one) => one.attributes.class ?? '').flatMap((name) => /hs-lc-c-(\w+)/.exec(name)?.[1] ?? []);
  assert.deepEqual(new Set(classes), new Set(['gray', ...NAMES.slice(0, 4)]));
});

test('the words in a box have room around them', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of WIDTHS) for (const group of all(draw(source, width).el).filter((one) => one.children[0]?.tag === 'rect')) {
    const [{ attributes: box }, ...rows] = group.children;
    for (const row of rows) {
      const { w } = measure(row.children[0].text, { size: Number(row.attributes['font-size']), weight: Number(row.attributes['font-weight']) });
      assert.ok(Number(box.width) >= w + 20, `${name} at ${width}: ${row.children[0].text}`);
    }
  }
});

test('it has a name and says in sentences what it shows', () => {
  const { name, says } = draw(SOURCES.laptop);
  assert.equal(name, 'Mind map');
  assert.deepEqual(says.slice(0, 2), ['Which laptop?: Work, Travel, Money, Later', 'Work: Writing and mail, Large spreadsheets, Video calls']);
  assert.equal(draw(`---\ntitle: Before I buy\n---\n${SOURCES.laptop}`).name, 'Before I buy');
});

test('a stranger\'s words are only words', () => {
  for (const width of WIDTHS) {
    const { el } = draw(SOURCES.hostile, width);
    assert.ok(wordsOf(el).join(' ').includes('<script>'));
    for (const one of all(el)) for (const [key, value] of Object.entries(one.attributes)) assert.ok(!/script|alert|url|constructor|proto|:/.test(value), `${key}="${value}"`);
  }
  assert.equal(written(draw(SOURCES.hostile).el), written(draw(SOURCES.hostile).el));
});

test('half and broken blocks give a figure that can be read, or none', () => {
  let some = 0;
  for (const source of broken(Object.values(SOURCES), 800)) {
    try { const root = read(source); if (!root) continue; assert.deepEqual(faults(mindmap.place(root, 460)), []); assert.ok(draw(source, 460)); some += 1; } catch (error) { throw new Error(`${error.message} in\n${source}`, { cause: error }); }
  }
  assert.ok(some > 700, `${some}`);
});

test('it is quick, also with something hostile', () => {
  for (let seed = 1; seed <= 5; seed += 1) { const ms = quickest(() => mindmap.place(anyTree(seed, 150), 460), 100); assert.ok(ms < 100, `${ms} ms`); }
  for (const piece of ['(', ')', '((', '[', '"', ' ', ':::', ':::a ', '::icon(', '- ', 'a(b', '{{', '**', '&lt;', '\u200d', 'a ']) for (const long of [600, 4000, 190000]) {
    const row = `  ${piece.repeat(Math.ceil(long / piece.length))}`;
    const block = lines(`mindmap\n Root\n${`${row}\n`.repeat(Math.min(140, Math.floor(195000 / row.length)))}`);
    const before = performance.now();
    drawn({ ...mindmap, draw: (_, options) => mindmap.draw(block, options) }, '');
    assert.ok(performance.now() - before < 1500, `${JSON.stringify(piece)} ${long}: ${performance.now() - before} ms`);
  }
});

await build();
test('in the real WebKit, with the real font', { skip }, async () => {
  const { wrong, slowest } = await real('mindmap', SOURCES, [300, 460, 680]);
  assert.deepEqual(wrong, []);
  assert.ok(slowest < 100, `${slowest} ms`);
});
