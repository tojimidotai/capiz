// What every kind of figure stands on (rich/draw.mjs): elements with a closed list of attributes, the width of words, lines, labels, and a block as
// its kind reads it. Without a browser: a document that only keeps what it is given, and the table of widths instead of a canvas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class Fake {
  constructor(space, tag) { Object.assign(this, { space, tag, attributes: {}, children: [] }); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...more) { this.children.push(...more); }
}
globalThis.document = { createElementNS: (space, tag) => new Fake(space, tag), createTextNode: (text) => ({ text }) };
const { NAMES, label, lines, measure, svg, wrap } = await import('../../../Capiz/Web/studio/pages/local-chat/rich/draw.mjs');

const texts = (source) => lines(source).rest.map((line) => line.text);

// ---------- svg ----------
test('an element has its attributes, its children and any words as letters', () => {
  const el = svg('g', { class: 'hs-lc-c-teal is-soft', transform: 'translate(3, -4.5) rotate(90)', opacity: 0.5 },
    svg('rect', { x: 0, y: -2.25, width: 80, height: 30, rx: 6, fill: 'none' }), [svg('path', { d: 'M0,0 L10.5 -3e2 Z', 'stroke-dasharray': '4 3' }), null], false, '', 'a <b> & "c"', 7);
  assert.equal(el.space, 'http://www.w3.org/2000/svg');
  assert.deepEqual(el.attributes, { class: 'hs-lc-c-teal is-soft', transform: 'translate(3, -4.5) rotate(90)', opacity: '0.5' });
  assert.deepEqual(el.children.map((child) => child.tag ?? child.text), ['rect', 'path', 'a <b> & "c"', '7']);
  assert.equal(el.children[0].attributes.y, '-2.25');
  assert.deepEqual(svg('text', { x: 0, dy: '1.2em', 'text-anchor': null, class: undefined, 'aria-hidden': false }).attributes, { x: '0', dy: '1.2em' }, 'nothing is no attribute');
  assert.equal(svg('svg', { role: 'img', 'aria-label': 'Order "7" <now>', viewBox: '0 0 300 80' }).attributes['aria-label'], 'Order "7" <now>');
  for (const name of NAMES) svg('g', { class: `hs-lc-c-${name}` });
});

test('events, style, addresses, references and everything unknown are refused', () => {
  const refused = (tag, attributes) => assert.throws(() => svg(tag, attributes), TypeError, JSON.stringify([tag, attributes]));
  for (const name of ['onclick', 'onload', 'ONLOAD', 'style', 'href', 'xlink:href', 'src', 'id', 'filter', 'mask', 'clip-path', 'marker-end', 'begin', 'attributeName', 'xmlns', 'srcdoc', 'data-x', 'constructor', '__proto__x', 'toString']) refused('g', { [name]: '1' });
  for (const tag of ['script', 'a', 'image', 'use', 'foreignObject', 'animate', 'set', 'style', 'iframe', 'marker', 'SCRIPT', '']) refused(tag, {});
  refused('rect', { fill: 'url(https://a.example/x)' });
  refused('rect', { fill: 'url(#x)' });
  refused('rect', { fill: 'red' });
  refused('path', { d: 'M0 0"/><script>' });
  refused('path', { d: `M${NaN} 0` });
  refused('g', { transform: 'translate(1px) url(x)' });
  refused('g', { class: 'hs-k-btn' });
  refused('g', { class: 'hs-lc-c-teal other' });
  refused('rect', { width: NaN });
  refused('rect', { width: Infinity });
  refused('rect', { width: 'calc(1px)' });
  refused('text', { 'text-anchor': 'url(x)' });
  // Not even an attribute without a value may have an unknown name: that would be a mistake of a kind that nobody sees.
  refused('g', { onclick: null });
});

// ---------- how wide words are ----------
test('widths are sensible in every script', () => {
  const w = (text, font) => measure(text, font).w;
  assert.ok(w('Look at the weather') > 90 && w('Look at the weather') < 150, `${w('Look at the weather')}`);
  assert.ok(w('iiii') < w('nnnn') && w('nnnn') < w('mmmm'));
  assert.equal(w('ab', { size: 26 }), 2 * w('ab', { size: 13 }));
  assert.ok(w('Price', { weight: 700 }) > w('Price', { weight: 400 }));
  assert.equal(w('天气预报'), 4 * 13);
  assert.equal(w('예약'), 2 * 13);
  // Arabic: letters count, the signs above them do not.
  assert.equal(w('مُحَمَّد'), w('محمد'));
  assert.ok(w('مرحبا بالعالم') > 50 && w('مرحبا بالعالم') < 100, `${w('مرحبا بالعالم')}`);
  // What is one sign on the screen has the width of one: a family, a flag, a hand with a colour, a heart with its second half.
  const face = w('😀');
  assert.ok(face > 13 && face < 20);
  for (const one of ['👨‍👩‍👧‍👦', '🇵🇹', '👍🏽', '❤️']) assert.equal(w(one), face, one);
  assert.equal(w('é'), w('e\u0301'));
  assert.equal(w('\u200B\u202E\u2066'), 0);
  assert.equal(w(''), 0);
  assert.equal(w('one\nand a longer one'), w('and a longer one'));
  assert.equal(measure('a\nb').h, 2 * measure('a').h);
  assert.ok(measure('a').h > 13 && measure('a').h < 20);
});

// ---------- wrap ----------
test('lines are never wider than asked, at most five, and nothing gets lost before the last one', () => {
  const text = 'Take the train from Rossio to Sintra, then bus 434 up to Pena Palace';
  for (const most of [60, 90, 140, 1000]) {
    const rows = wrap(text, most);
    assert.ok(rows.length <= 5 && rows.every((row) => measure(row).w <= most), JSON.stringify(rows));
    if (!rows.at(-1).endsWith('…')) assert.equal(rows.join(' '), text);
    else assert.ok(text.startsWith(rows.join(' ').slice(0, -1)), JSON.stringify(rows));
  }
  assert.deepEqual(wrap('one\ntwo', 200), ['one', 'two']);
  assert.deepEqual(wrap('one\n\n  two ', 200), ['one', 'two']);
  assert.deepEqual(wrap('1\n2\n3\n4\n5', 100), ['1', '2', '3', '4', '5']);
  assert.deepEqual(wrap('1\n2\n3\n4\n5\n6', 100), ['1', '2', '3', '4', '5…']);
  assert.deepEqual(wrap('', 100), []);
  assert.deepEqual(wrap(' \n ', 100), []);
});

test('Chinese breaks between signs, a long word inside itself, and a sign is never cut in two', () => {
  const chinese = wrap('明天早上先看一下天气预报再决定', 60);
  assert.ok(chinese.length > 1 && chinese.every((row) => measure(row).w <= 60));
  assert.equal(chinese.join(''), '明天早上先看一下天气预报再决定');
  assert.equal(wrap('Donaudampfschifffahrtsgesellschaft', 80).join(''), 'Donaudampfschifffahrtsgesellschaft');
  assert.deepEqual(wrap('👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦', 20), ['👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦', '👨‍👩‍👧‍👦']);
  assert.deepEqual(wrap('abc', 1), ['a', 'b', 'c'], 'no room at all still ends');
  assert.ok(wrap('مرحبا بالعالم الجميل', 60).every((row) => measure(row).w <= 60));
});

test('a text without end costs nothing', () => {
  const before = performance.now();
  for (const text of ['x'.repeat(1e6), 'x '.repeat(5e5), '\n'.repeat(1e6), '天'.repeat(1e6), '[('.repeat(5e5)]) assert.ok(wrap(text, 100).length <= 5);
  assert.ok(wrap('word '.repeat(1e5), 1e9).at(-1).endsWith('…'), 'it says that something is missing');
  assert.ok(performance.now() - before < 2000);
});

// ---------- label ----------
test('a label is its words, without what is only writing', () => {
  for (const [from, to] of [
    ['"Rain, or wind (over 50 km/h)?"', 'Rain, or wind (over 50 km/h)?'],
    ['Rain, or wind (over 50 km/h)?', 'Rain, or wind (over 50 km/h)?'],
    ['"a [b] {c}, d; e"', 'a [b] {c}, d; e'],
    ["'single'", 'single'], ['“curly”', 'curly'], ['„deutsch“', 'deutsch'], ['«français»', 'français'], ['"`**Markdown** text`"', 'Markdown text'],
    ['"never closed', 'never closed'], ['never opened"', 'never opened'], ['say "yes" now', 'say "yes" now'], ['"say \\"yes\\""', 'say "yes"'], ["don't", "don't"], ['"', ''],
    ['one<br/>two<br>three<BR />four\\nfive', 'one\ntwo\nthree\nfour\nfive'],
    ['5 &lt; 6 &amp; 7 &gt; 6', '5 < 6 & 7 > 6'], ['#quot;yes#quot; #35;1 &#8364; &#x20AC;', '"yes" #1 € €'], ['&unknown; #fff;', '&unknown; #fff;'],
    ['&lt;script&gt;alert(1)&lt;/script&gt;', '<script>alert(1)</script>'], ['&amp;lt;', '&lt;'],
    ['**bold** and *leaning* and __this__ and _that_ and ~~gone~~ and `code`', 'bold and leaning and this and that and gone and code'],
    ['snake_case_name, 2 * 3 * 4, a*b*c', 'snake_case_name, 2 * 3 * 4, a*b*c'],
    ['[the site](https://a.example/x)', 'the site'],
    ['<b>Bold</b> <span style="color:red">red</span> <font color="red">x</font>', 'Bold red x'], ['a < b and c > d', 'a < b and c > d'],
    ['fa:fa-car Drive', 'Drive'], ['Drive fab:fa-github', 'Drive'], ['fa:fa-car', ''],
    ['  many   blanks\t here ', 'many blanks here'], ['', ''], [undefined, ''], [null, ''], [42, '42'],
    ['مرحبا "بك"', 'مرحبا "بك"'], ['👨‍👩‍👧 家庭', '👨‍👩‍👧 家庭'],
    ['a\u202Eb\u0000c\u200Bd&#8238;e', 'abcde'], ['half \uD83D sign', 'half \uFFFD sign'],
  ]) assert.equal(label(from), to, JSON.stringify(from));
});

test('hostile labels end quickly', () => {
  const before = performance.now();
  for (const piece of ['*', '_', '**a', '<b ', '[a](', '"', '&#', '`', '<br', '~~', '* a', 'fa:fa-', '![']) label(piece.repeat(20_000));
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

// ---------- lines ----------
test('a block without comments, init and front matter, with the numbers of its lines', () => {
  assert.deepEqual(lines('---\ntitle: "The way there"\nconfig:\n  theme: dark\n---\n\n%%{init: {\n  "theme": "forest"\n}}%%\nflowchart TD\n  %% a comment\n  A --> B %% behind it\n\n\tB --> C\n'), {
    head: 'flowchart TD', title: 'The way there',
    rest: [{ n: 12, indent: 2, text: 'A --> B' }, { n: 14, indent: 4, text: 'B --> C' }],
  });
  assert.deepEqual(texts('graph LR\r\nA-->B\rB-->C'), ['A-->B', 'B-->C']);
  for (const nothing of ['', '\n \n', '%% only a comment', undefined, null]) assert.deepEqual(lines(nothing), { head: '', rest: [], title: '' });
  assert.equal(lines('mermaid\nflowchart TD\nA-->B').head, 'flowchart TD');
  assert.deepEqual(texts('flowchart TD\nA["100 %% sure"] --> B'), ['A["100 %% sure"] --> B']);
  assert.deepEqual(texts('mindmap\n  a\n    b\n\tc').length, 3);
  assert.deepEqual(lines('mindmap\n  a\n    b\n  \tc').rest.map((line) => line.indent), [2, 4, 4]);
});

test('";" ends a line, but not in quotation marks, in brackets or behind an entity', () => {
  assert.deepEqual(lines('graph TD; A-->B; B-->C;'), { head: 'graph TD', title: '', rest: [{ n: 1, indent: 0, text: 'A-->B' }, { n: 1, indent: 0, text: 'B-->C' }] });
  assert.deepEqual(texts('graph TD\nA["one; two"] --> B; B --> C["x;y"];'), ['A["one; two"] --> B', 'B --> C["x;y"]']);
  assert.deepEqual(texts('graph TD\nA[one; two] --> B(c; d); B --> C'), ['A[one; two] --> B(c; d)', 'B --> C']);
  assert.deepEqual(texts('graph TD\nA[5 &lt; 6] --> B\nA -->|a &amp; b| C; C --> D\nX --> Y#35;1'), ['A[5 &lt; 6] --> B', 'A -->|a &amp; b| C', 'C --> D', 'X --> Y#35;1']);
  assert.deepEqual(texts('graph TD\nstyle A fill:#fff; A --> B\nclassDef x fill:#eee,stroke:#333;'), ['style A fill:#fff', 'A --> B', 'classDef x fill:#eee,stroke:#333']);
  assert.deepEqual(texts('sequenceDiagram\nA->>B: thanks :) ; B->>A: bye'), ['A->>B: thanks :)', 'B->>A: bye'], 'a smiley is no bracket');
  assert.deepEqual(texts('graph TD\nA["never closed --> B; B --> C'), ['A["never closed --> B', 'B --> C']);
});

test('the title is found where a kind has one, and is a box or a thought elsewhere', () => {
  assert.deepEqual(lines('pie title Four days, 620 euros\n"Room": 320'), { head: 'pie', title: 'Four days, 620 euros', rest: [{ n: 2, indent: 0, text: '"Room": 320' }] });
  assert.equal(lines('pie showData title "Costs"\n"a": 1').head, 'pie showData');
  assert.equal(lines('pie showData title "Costs"\n"a": 1').title, 'Costs');
  assert.deepEqual([lines('gantt\n  title Until you leave\n  dateFormat YYYY-MM-DD').title, texts('gantt\n  title Until you leave\n  dateFormat YYYY-MM-DD')], ['Until you leave', ['dateFormat YYYY-MM-DD']]);
  assert.equal(lines('xychart-beta\n title "Warmest<br/>hour"').title, 'Warmest hour');
  assert.equal(lines('timeline\n title: Lisbon').title, 'Lisbon');
  assert.deepEqual([lines('flowchart TD\ntitle --> B').title, texts('flowchart TD\ntitle --> B'), texts('mindmap\n  root\n    title page')], ['', ['title --> B'], ['root', 'title page']]);
  assert.equal(lines('---\ntitle: From above\n---\nflowchart TD\nA-->B').title, 'From above');
});

test('hostile blocks end quickly', () => {
  const before = performance.now();
  for (const piece of ['%%{', '%%{}%%', ';', '"', '(', '#a', '---\n', '\n', 'a;"', '%% ', ' ', '&', 'title ']) lines(`flowchart TD\n${piece.repeat(Math.floor(200_000 / piece.length))}`);
  assert.ok(performance.now() - before < 3000, `${performance.now() - before} ms`);
});

test('every figure of the sample answer is read: its kind, and no line that is only writing', () => {
  const rich = readFileSync(new URL('../kit/sample/rich.md', import.meta.url), 'utf8');
  const blocks = [...rich.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((match) => lines(match[1]));
  assert.deepEqual(blocks.map((block) => block.head.split(' ')[0]), ['flowchart', 'pie', 'xychart-beta', 'gantt', 'timeline', 'mindmap', 'stateDiagram-v2', 'sequenceDiagram', 'floorplan']);
  assert.deepEqual(blocks.map((block) => block.title), ['', 'Four days, 620 euros', 'Warmest hour of the day in Lisbon', 'Until you leave', 'Lisbon in five dates', '', '', '', '']);
  assert.ok(blocks.every((block) => block.rest.every((line) => line.text && !line.text.startsWith('%%') && !line.text.endsWith(';'))));
});
