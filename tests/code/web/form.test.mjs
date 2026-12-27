// form.mjs: the agent's forms, read into Capiz's own fields, and the checks before an answer is sent (CODE-PLAN.md 7.3).
// Node has no DOMParser, so a small reader below makes the few node properties that form.mjs uses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseForm, startValues, checkForm } from '../../../Capiz/Web/studio/pages/code/form.mjs';

const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'noscript']);
const CLOSES = { li: ['li'], option: ['option'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], p: ['p'], fieldset: ['p'], ul: ['p'], table: ['p'], div: ['p'], pre: ['p'] };
const decode = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|nbsp);/gi, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' })[name.toLowerCase()]
  ?? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))));
class Node {
  constructor(localName) { this.nodeType = 1; this.localName = localName; this.attrs = new Map(); this.childNodes = []; }
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  get textContent() { return this.childNodes.map((child) => (child.nodeType === 3 ? child.data : child.nodeType === 1 ? child.textContent : '')).join(''); }
}
function parse(html) {
  const body = new Node('body');
  const open = [body];
  const add = (node) => open.at(-1).childNodes.push(node);
  const token = /<!--([\s\S]*?)-->|<(\/?)([a-zA-Z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+|<)/g;
  for (let m = token.exec(html); m; m = token.exec(html)) {
    if (m[1] !== undefined) { add({ nodeType: 8, data: m[1] }); continue; }
    if (m[5] !== undefined) { add({ nodeType: 3, data: decode(m[5]) }); continue; }
    const name = m[3].toLowerCase();
    if (m[2]) {
      const i = open.findLastIndex((node) => node.localName === name);
      if (i > 0) open.length = i;
      continue;
    }
    if (CLOSES[name]?.includes(open.at(-1).localName)) open.pop();
    const node = new Node(name);
    for (const [, key, a, b, c] of m[4].matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) node.attrs.set(key.toLowerCase(), decode(a ?? b ?? c ?? ''));
    add(node);
    if (VOID.has(name)) continue;
    if (RAW.has(name)) {
      const end = html.toLowerCase().indexOf(`</${name}`, token.lastIndex);
      const text = html.slice(token.lastIndex, end < 0 ? undefined : end);
      if (text) node.childNodes.push({ nodeType: 3, data: name === 'textarea' || name === 'title' ? decode(text) : text });
      token.lastIndex = end < 0 ? html.length : html.indexOf('>', end) + 1;
      continue;
    }
    open.push(node);
  }
  return { body };
}
const read = (html, more = {}) => parseForm(html, { parse, ...more });
const byName = (form, name) => form.fields.find((field) => field.name === name);
/** Sets values by the field's name: a text, a list of labels, or { picks: [labels], other }. */
function fill(form, wanted) {
  const values = startValues(form);
  for (const [name, value] of Object.entries(wanted)) {
    const field = byName(form, name);
    if (!field.options) { values[field.id] = value; continue; }
    const { picks = [], other = null } = Array.isArray(value) ? { picks: value } : value;
    values[field.id] = { picks: picks.map((label) => field.options.findIndex((option) => option.label === label)), other };
  }
  return checkForm(form, values);
}
const why = (form, wanted) => Object.values(fill(form, wanted).errors).map((error) => (error.limit === undefined ? error.why : `${error.why} ${error.limit}`));

// The form that the real omp sent in P0's recording.
const frames = readFileSync(new URL('../fixtures/frames/form.jsonl', import.meta.url), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const SHOP = frames.find((frame) => frame.out?.method === 'form').out.html;
const ANSWER = frames.find((frame) => frame.in?.type === 'extension_ui_response').in.data;

test('the recorded form: labels, kinds, preselected values', () => {
  const form = read(SHOP);
  assert.deepEqual(form.fields.map((f) => [f.name, f.kind, f.label, f.required]), [
    ['colour', 'one', 'Which colour?', false], ['pages', 'many', 'Which pages?', false], ['title', 'text', 'Name of the shop', true],
    ['count', 'number', 'How many products?', false], ['currency', 'one', 'Currency', false], ['dark', 'tick', '', false],
  ]);
  assert.deepEqual(form.blocks.map((block) => block.field?.name ?? block.text), ['Two things decide how the shop looks.', 'colour', 'pages', 'title', 'count', 'currency', 'dark']);
  assert.deepEqual(byName(form, 'colour').options.map((o) => o.label), ['Blue', 'Green']);
  assert.deepEqual([byName(form, 'colour').other, byName(form, 'pages').other, byName(form, 'currency').other, byName(form, 'dark').other], [true, true, false, false]);
  assert.deepEqual([byName(form, 'currency').list, byName(form, 'title').hint, byName(form, 'title').maxLength, byName(form, 'count').max], [true, 'My shop', 40, 50]);
  assert.equal(byName(form, 'dark').question, 'Also a dark version');
  assert.deepEqual(Object.values(startValues(form)), [{ picks: [0], other: null }, { picks: [0], other: null }, '', '6', { picks: [0], other: null }, { picks: [], other: null }]);
});

test('the recorded form: the same answer that omp took', () => {
  const { data, errors } = fill(read(SHOP), { colour: ['Green'], pages: { picks: ['Home', 'Prices'], other: ' Opening hours ' }, title: 'Corner shop', count: '12' });
  assert.deepEqual(errors, {});
  assert.deepEqual(data, ANSWER);
});

test('answers have the kind that omp wants', () => {
  const form = read(`<form><label><input type="checkbox" name="a" value="1"> A</label><label><input type="checkbox" name="a" value="2"> B</label>
    <label><input type="checkbox" name="single" value="yes"> One</label><label>N <input type="number" name="n"></label>
    <label>Many <select name="m" multiple><option value="x">X</option><option value="y">Y</option></select></label><label>T <input name="t"></label></form>`);
  assert.deepEqual(fill(form, {}).data, { a: [], m: [] }, 'a group is always a list; an empty text, number or single box is left out');
  assert.deepEqual(fill(form, { a: ['B'], single: ['One'], n: '2.5', m: ['X', 'Y'], t: ' x ' }).data, { a: ['2'], single: 'yes', n: 2.5, m: ['x', 'y'], t: ' x ' });
});

test('hidden fields, buttons, files and fields without a name are not asked and not sent', () => {
  const form = read(`<form><input type="hidden" name="h" value="1"><input type="submit" name="s" value="Go"><button name="b">Send</button>
    <input type="file" name="f"><label>No name <input type="text"></label><label>Ok <input name="ok"></label></form>`);
  assert.deepEqual(form.fields.map((f) => f.name), ['ok']);
  assert.deepEqual(fill(form, { ok: 'x' }).data, { ok: 'x' });
  assert.ok(!JSON.stringify(form.blocks).includes('Send'));
});

test('every rule is checked before sending', () => {
  const form = read(`<form><label>A <input name="need" required></label><label>B <textarea name="long" minlength="3" maxlength="5"></textarea></label>
    <label>C <input type="number" name="num" min="1" max="50"></label><label>D <input type="email" name="mail"></label>
    <label>E <input type="url" name="web"></label><label>F <input name="zip" pattern="[0-9]{5}"></label>
    <fieldset><legend>G</legend><label><input type="radio" name="one" value="a" required> A</label><label><input type="radio" name="one" value="b"> B</label></fieldset>
    <fieldset><legend>H</legend><label><input type="checkbox" name="many" value="a" required> A</label><label><input type="checkbox" name="many" value="b"> B</label></fieldset>
    <label><input type="checkbox" name="agree" value="yes" required> I agree</label>
    <label>I <select name="pick" required><option value="">Please choose</option><option value="x">X</option></select></label></form>`);
  assert.deepEqual(why(form, {}), ['required', 'choose', 'choose', 'choose', 'choose']);
  assert.equal(fill(form, {}).data, null);
  const good = { need: 'x', one: ['A'], many: ['B'], agree: ['I agree'], pick: ['X'] };
  assert.deepEqual(why(form, good), []);
  const bad = (more) => why(form, { ...good, ...more });
  assert.deepEqual(bad({ need: ' \n ' }), ['required'], 'blanks count as empty');
  assert.deepEqual([bad({ long: 'ab' }), bad({ long: 'abcdef' }), bad({ long: 'abcd' })], [['short 3'], ['long 5'], []]);
  assert.deepEqual([bad({ num: '0' }), bad({ num: '51' }), bad({ num: 'many' }), bad({ num: '1e400' }), bad({ num: '7' })], [['min 1'], ['max 50'], ['number'], ['number'], []]);
  assert.deepEqual([bad({ mail: 'nobody' }), bad({ mail: ' a@b.example ' })], [['email'], []]);
  assert.deepEqual([bad({ web: 'example.com' }), bad({ web: 'https://example.com/a' })], [['url'], []]);
  assert.deepEqual([bad({ zip: '1234' }), bad({ zip: '123456' }), bad({ zip: '12345' })], [['pattern'], ['pattern'], []], 'the whole value has to fit');
  assert.deepEqual([bad({ one: { other: '  ' } }), bad({ one: { other: 'C' } })], [['other'], []]);
});

test('a pattern that is broken or could take for ever does no harm', () => {
  assert.deepEqual(why(read('<form><input name="x" pattern="[a-"></form>'), { x: 'anything' }), []);
  const start = performance.now();
  fill(read('<form><input name="x" pattern="(a+)+"></form>'), { x: `${'a'.repeat(60)}!` });
  assert.ok(performance.now() - start < 500);
});

test('"Other": one more text, not for lists, not beside the agent\'s own Other', () => {
  const radios = (names) => `<form><p>Which one?</p>${names.map((name) => `<label><input type="radio" name="r" value="${name.toLowerCase()}"> ${name}</label>`).join('')}</form>`;
  assert.equal(read(radios(['Red', 'Blue'])).fields[0].other, true);
  assert.equal(read(radios(['Red', 'Other colour'])).fields[0].other, false);
  assert.equal(read(radios(['Red', 'Mother of pearl'])).fields[0].other, true);
  assert.deepEqual(fill(read(radios(['Red', 'Blue'])), { r: { picks: ['Red'], other: 'Green' } }).data, { r: 'Green' }, 'Other wins over a button');
  assert.deepEqual(fill(read(radios(['Red', 'Blue'])), { r: { other: 'blue' } }).data, { r: 'blue' });
  const boxes = read('<form><p>Which?</p><label><input type="checkbox" name="c" value="a"> A</label><label><input type="checkbox" name="c" value="b" disabled> B</label></form>');
  assert.deepEqual(fill(boxes, { c: { picks: ['A'], other: 'a' } }).data, { c: ['a'] }, 'the same answer twice would be refused by omp');
  assert.deepEqual(why(boxes, { c: { other: 'b' } }), ['other'], 'so would an option that is switched off');
  assert.deepEqual(fill(boxes, { c: ['A', 'B'] }).data, { c: ['a'] });
});

test('options without values of their own are sent by their label', () => {
  const form = read(`<form><p>Which?</p><label><input type="radio" name="r"> Red</label><label><input type="radio" name="r"> Blue</label>
    <p>And?</p><label><input type="checkbox" name="c"> One</label><label><input type="checkbox" name="c"> Two</label><label><input type="checkbox" name="c" value="3"> Three</label></form>`);
  assert.deepEqual(fill(form, { r: ['Blue'], c: { picks: ['One', 'Two', 'Three'], other: 'Four' } }).data, { r: 'Blue', c: ['3', 'One, Two, Four'] }, 'omp takes one free answer for each group');
});

test('labels: around, by id, in a legend, before the group, after a bare button, or from the name', () => {
  const form = read(`<form><label for="i1">By id</label><input id="i1" name="a">
    <p>Long story.</p><p>Before the group</p><input type="radio" name="b" value="1"> First<br><input type="radio" name="b" value="2"> Second
    <input name="shop_name"><input name="c" aria-label="Spoken"><p>Text before</p><input name="d"></form>`);
  assert.deepEqual(form.fields.map((f) => f.label), ['By id', 'Before the group', 'shop name', 'Spoken', 'Text before']);
  assert.deepEqual(byName(form, 'b').options.map((o) => o.label), ['First', 'Second']);
  assert.deepEqual(form.blocks.filter((b) => b.kind !== 'field').map((b) => b.text), ['Long story.'], 'a text that became a label is not shown twice');
  const two = read('<form><fieldset><legend>Address</legend><label>Street <input name="s"></label><label>City <input name="c"></label></fieldset></form>');
  assert.deepEqual(two.blocks.map((b) => b.field?.label ?? `${b.kind}: ${b.text}`), ['head: Address', 'Street', 'City']);
  const story = `Because ${'very '.repeat(80)}long.`;
  const long = read(`<form><p>${story}</p><label><input type="radio" name="r" value="1"> A</label><label><input type="radio" name="r" value="2"> B</label></form>`);
  assert.deepEqual([long.blocks[0].text, long.fields[0].label, long.fields[0].question.length], [story, '', 200]);
});

test('two fields with one name are one question', () => {
  const form = read('<form><p>Which?</p><label><input type="radio" name="x" value="1"> A</label><label><input type="radio" name="x" value="2"> B</label><label>Other <input name="x"></label></form>');
  assert.deepEqual(form.fields.map((f) => [f.name, f.kind]), [['x', 'one']]);
});

test('what the agent explains stays readable: lists, code, tables, pictures as words', () => {
  const form = read(`<form><h2>Findings</h2><ul><li>One <b>bold</b></li><li>Two</li></ul><pre>
a = 1
  b = 2
</pre><table><tr><th>What</th><th>Price</th></tr><tr><td>SQLite</td><td>free</td></tr></table>
    <img src="https://example.com/spy.png" alt="The page"><img src="x.png"><svg aria-label="A chart"><title>t</title><text>9</text></svg><blink>Strange &lt;tag&gt;</blink><input name="x"></form>`);
  assert.deepEqual(form.blocks.map(({ kind, text, items, rows }) => [kind, text ?? items ?? rows ?? '']), [
    ['head', 'Findings'], ['list', ['One bold', 'Two']], ['code', 'a = 1\n  b = 2'], ['table', [['What', 'Price'], ['SQLite', 'free']]],
    ['picture', 'The page'], ['picture', 'A chart'], ['field', ''],
  ]);
  assert.equal(form.fields[0].label, 'Strange <tag>');
  assert.ok(!JSON.stringify(form).includes('example.com'), 'a picture is never loaded');
});

test('tables with controls', () => {
  const pick = read(`<form><table><tr><th></th><th>Name</th><th>Price</th></tr><tr><td><input type="radio" name="db" value="s"></td><td>SQLite</td><td>free</td></tr>
    <tr><td><input type="radio" name="db" value="p"></td><td>Postgres</td><td>5 a month</td></tr></table></form>`);
  assert.deepEqual(byName(pick, 'db').options.map((o) => o.label), ['SQLite · free', 'Postgres · 5 a month']);
  const grid = read(`<form><table><tr><th>Part</th><th>Good</th><th>Bad</th></tr><tr><td>Menu</td><td><input type="radio" name="menu" value="g"></td><td><input type="radio" name="menu" value="b"></td></tr>
    <tr><td>Text</td><td><input type="radio" name="text" value="g"></td><td><input type="radio" name="text" value="b"></td></tr></table></form>`);
  assert.deepEqual(grid.fields.map((f) => [f.label, ...f.options.map((o) => o.label)]), [['Menu', 'Good', 'Bad'], ['Text', 'Good', 'Bad']]);
  const cells = read('<form><table><tr><th>Item</th><th>Price</th></tr><tr><td>Tea</td><td><input type="number" name="tea" value="3"></td></tr></table></form>');
  assert.deepEqual([cells.fields[0].label, startValues(cells).f1], ['Tea · Price', '3']);
});

test('hostile HTML is only text, or no form at all', () => {
  const form = read(`<form><script>alert(1)</script><style>*{display:none}</style><!-- <input name="ghost"> --><iframe src="javascript:alert(1)"></iframe>
    <img src=x onerror="alert(1)" alt="&lt;img onerror=alert(1)&gt;"><p onclick="alert(1)">Hello &lt;script&gt;alert(1)&lt;/script&gt;</p>
    <a href="javascript:alert(1)">Click</a><label>Na\u202eme\u200b <input name="__proto__" value="x"></label><input name="constructor" value="y"></form>`);
  assert.deepEqual(form.blocks.filter((b) => b.kind !== 'field').map((b) => b.text), ['<img onerror=alert(1)>', 'Hello <script>alert(1)</script>', 'Click']);
  assert.equal(form.fields[0].label, 'Name', 'hidden and turning characters are taken out');
  const { data } = checkForm(form, startValues(form));
  assert.deepEqual(Object.entries(data), [['__proto__', 'x'], ['constructor', 'y']]);
  assert.equal(Object.getPrototypeOf(data), Object.prototype);
  assert.equal({}.x, undefined);
  for (const value of [null, undefined, 7, {}, 'x'.repeat(8_000_001)]) assert.equal(read(value), null);
  assert.equal(parseForm('<form></form>', { parse: () => { throw new Error('no'); } }), null);
  assert.equal(parseForm('<form></form>'), null, 'no DOMParser: no form, and no exception');
  assert.equal(read(`<form>${'<input name="x">'.replace('x', 'n'.repeat(201))}</form>`), null);
  assert.equal(read(`<form>${Array.from({ length: 201 }, (_, i) => `<input name="n${i}">`).join('')}</form>`), null, 'more answers than Capiz takes');
  assert.deepEqual(read('just words'), { blocks: [{ kind: 'text', text: 'just words' }], fields: [] });
});

test('every answer fits what Capiz takes (CodeTypes.swift, CodeField.form)', () => {
  const { data } = fill(read(SHOP), { title: 'x'.repeat(40) });
  for (const [name, value] of Object.entries(data)) {
    assert.ok(name.length >= 1 && name.length <= 200);
    assert.ok(typeof value === 'string' || Number.isFinite(value) || value.every((entry) => typeof entry === 'string'), name);
  }
  assert.deepEqual(why(read('<form><input name="x"></form>'), { x: 'x'.repeat(200_001) }), ['long 200000']);
});

test('yes/no cards: true, false or skipped', () => {
  const html = `<form><p>Which ones?</p><booldeck yes="Fix" no="Ignore"><card name="n_plus_one"><p>Slow list</p><p>Asks 200 times.</p></card>
    <card name="badge" yes="Mend"><img src="a.png" alt="Badge"><p>Old number</p></card><card><p>No name</p></card></booldeck></form>`;
  const form = read(html);
  assert.deepEqual(form.fields.map((f) => [f.kind, f.name, f.label, f.yes, f.no, f.blocks.map((b) => b.text)]), [
    ['card', 'n_plus_one', 'Slow list', 'Fix', 'Ignore', ['Asks 200 times.']], ['card', 'badge', 'Old number', 'Mend', 'Ignore', ['Badge']],
  ]);
  assert.deepEqual(checkForm(form, { ...startValues(form), f1: false }).data, { n_plus_one: false }, 'a skipped card is left out');
  assert.deepEqual(checkForm(form, { ...startValues(form), f1: true, f2: false }).data, { n_plus_one: true, badge: false });
  assert.deepEqual(checkForm(form, startValues(form)).data, {}, 'all of them skipped');
});
