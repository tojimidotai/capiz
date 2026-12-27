// The few tags that a model may write into its text (rich/inline.mjs), and the signs with a backslash before them: what counts as one and which colour it means (pure), and in the real
// WebKit that nothing of a tag but a name of ours gets into the page, that a half tag is never seen, and that every colour can be read in every theme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addressOf, COLOURS, colourOf, eachEscape, hideTags, pieces, settledTag, showTags } from '../../../Capiz/Web/studio/pages/local-chat/rich/inline.mjs';
import { build, play, skip } from './tool.mjs';

const TAGGED = [
  'Plain <font color="red">red **bold <mark>both</font> marked** on</mark>, CO<sub>2</sub> and cm<sup>2</sup>, <u>under</u> <small>small [d1 p3]</small><br>next <br/>line',
  '',
  '- <span style="color:#1a7f37">one</span> and `<kbd>code</kbd> <mark>`',
  '- <kbd>⌘</kbd> <kbd>,</kbd> [a <mark>link</mark>](https://a.example/<mark>x</mark>)',
  '',
  '| <font color=blue>Head</font> | b |',
  '|---|---|',
  '| <span style="background-color: #fff3a3">cell</span> | <font color="green">**15 h**</font> |',
  '',
  '> [!TIP]',
  '> <font color="orange">never closed, 3 < 4',
  '',
  '```html',
  '<mark>stays</mark> <font color="red">',
  '```',
  'End <font',
].join('\n');

/** A row of numbers that looks like chance and is the same each time. */
const chance = (seed) => (n) => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n); };

test('any colour of CSS becomes the nearest of the nine, everything else none', () => {
  const wanted = {
    red: 'red crimson #c00 #d73a49 #ff0000 #dc2626 rgb(200,30,30) hsl(0,80%,45%) firebrick tomato #e5484dff', orange: 'orange darkorange #d9730d #ff8c00 rgb(188, 76, 0) hsl(30deg 90% 50%) #f97316 chocolate',
    yellow: 'yellow gold #ffd700 #eab308 #fff3a3 khaki rgb(255 230 0 / 50%)', green: 'green #1a7f37 #22c55e lime darkgreen hsl(120, 60%, 30%) seagreen #d4f7dc', teal: 'teal #008080 #14b8a6 turquoise cyan darkcyan',
    blue: 'blue #0969da #1e90ff navy royalblue #3b82f6 rgb(0 0 255) oklch(0.6 0.18 255) #dbeafe skyblue', purple: 'purple #8250df rebeccapurple #6b21a8 violet #a855f7 indigo', pink: 'pink #ec4899 deeppink hotpink magenta #ff69b4 #ffe4ee',
    gray: 'gray grey #888 #57606a silver black white rgb(100,100,105) dimgray hsl(0 0% 40%)',
  };
  for (const [name, words] of Object.entries(wanted)) for (const word of words.match(/[a-z]+\([^)]*\)|\S+/g)) assert.equal(colourOf(word), name, word);
  assert.equal(colourOf(' "Crimson" '), 'red');
  assert.equal(colourOf('red !important'), 'red');
  for (const none of ['', null, undefined, 'inherit', 'currentColor', 'transparent', 'url(https://a.example)', 'var(--x)', '&#114;ed', '#12', '#12345', '#gggggg', 'constructor', '__proto__', 'toString', 'rgb()', 'rgb(1,2)', 'expression(alert(1))', 'light-dark(red, blue)', '12px', '\\72 ed']) assert.equal(colourOf(none), null, String(none));
});

test('whatever stands for a colour, the answer is one of nine names or none', () => {
  const random = chance(7);
  const bits = ['rgb', 'hsl', 'oklch', 'lab', 'hwb', '(', ')', '#', ',', ' ', '%', '-', '1e9', '360', 'NaN', '.', 'deg', 'turn', 'rad', '/', 'ff', '0', '99999999999', 'red', '"', "'", ';', ':', '\n', '<', '\u202E'];
  for (let i = 0; i < 20000; i += 1) {
    const text = Array.from({ length: 1 + random(9) }, () => bits[random(bits.length)]).join('');
    const found = colourOf(text);
    assert.ok(found === null || COLOURS.includes(found), `${text} → ${found}`);
  }
  for (const h of [0, 90, 180, 270, 359.99, 360, 720, -30]) assert.ok(COLOURS.includes(colourOf(`oklch(0.6 0.2 ${h})`)), String(h));
});

test('what a tag does, and what stays as letters', () => {
  const one = (text) => { const { tags } = hideTags(text); return tags.map(({ name, end, effects }) => (end ? `/${name}` : `${name} ${effects.map(({ look, tag }) => look ?? tag).join('+')}`)).join(', '); };
  assert.equal(one('<FONT Color=RED size=7 face="x">a</Font >'), 'font hs-lc-ink is-red, /font');
  assert.equal(one("<span class=x style='font-size:90px; COLOR : #00f ;background:gold'>"), 'span hs-lc-ink is-blue+hs-lc-ground is-yellow');
  assert.equal(one('<mark style="background:#d4f7dc">'), 'mark hs-lc-ground is-green');
  assert.equal(one('<span style="position:fixed;inset:0;background:url(https://a.example/x)">'), 'span ');
  assert.equal(one('<span style="background-color:red;background-color:blue">'), 'span hs-lc-ground is-blue');
  assert.equal(one('<br><br/><br />'), 'br , br , br ');
  for (const text of ['<b>', '<script>', '<img src=x>', '<fontx color=red>', '<mark\n>', '< mark>', '<mark', '<font color="a|b">', '<font color="`">', '<font <mark', `<font ${'x'.repeat(400)}>`, '<svg>', '<a href=x>', '<br-x>', '&lt;mark&gt;', '<\u0456 >']) assert.equal(one(text), '', text);
});

test('in code everything comes back letter for letter, and nobody can write a sign into a text', () => {
  const same = (text) => { const { text: hidden, tags } = hideTags(text); assert.equal(showTags(hidden, tags), text.replace(/[\uFDD0-\uFDEF]/g, '\uFFFD')); return { hidden, tags }; };
  assert.ok(!/<\/?(?:font|mark|span|sub|kbd)/i.test(same(TAGGED).hidden.replace(/<font$/, '')));
  same('a \uFEFF b \uE000 \uF8FF <mark>\uFEFF</mark>\uFEFF');
  // A sign that somebody has written stands for nothing, whatever number it has.
  const { hidden, tags } = same('\uFEFF\uFDD0\uFDE0\uFEFF<mark>x</mark>\uFDD1\uFDE0');
  assert.equal([...pieces(hidden, tags)].map((piece) => (typeof piece === 'string' ? piece : piece.raw)).join(''), '\uFEFF\uFFFD\uFFFD\uFEFF<mark>x</mark>\uFFFD\uFFFD');
  const random = chance(3);
  const bits = ['<', '>', '/', 'mark', '<mark>', '</mark>', '<br>', '<font color=red>', '"', ' ', '\uFDD0', '\uFDE0', '\uFDE1', '\uFEFF', '\n', '|', '`', 'x', '\\', '\\*', '(', '['];
  for (let i = 0; i < 5000; i += 1) same(Array.from({ length: 1 + random(14) }, () => bits[random(bits.length)]).join(''));
});

/** The text without its backslashes, and [ ] around each sign that is none. */
const bare = (text) => eachEscape(text, (sign) => `[${sign}]`);
test('a backslash before a sign goes, but not at the end of code, in a formula or in a path of Windows', () => {
  for (const sign of '*_#[]().$~`>+-!%') assert.equal(bare(`a \\${sign} b`), `a [${sign}] b`, sign);
  for (const [text, wanted] of Object.entries({
    // In code the backslash comes back when the elements are made.
    '1986\\. A year. Price 5 \\* 3, \\_under\\_': '1986[.] A year. Price 5 [*] 3, [_]under[_]',
    '\\# no heading, \\[a\\] and \\$5 and 10\\% off': '[#] no heading, [[]a[]] and [$]5 and 10[%] off',
    'use `a\\*b` or \\`a\\*b\\`': 'use `a[*]b` or [`]a[*]b[`]',
    '`C:\\` and \\* and `\\`': '`C:\\` and [*] and `\\`',
    'one ` alone \\* here': 'one ` alone [*] here',
  })) assert.equal(bare(text), wanted);
  for (const same of ['C:\\new', 'C:\\_work\\*.txt', 'in C:\\Program Files\\_x\\.cache now', '\\\\server\\share', '\\\\server\\_x\\.y', '\\\\.\\pipe\\x', '"D:\\#data\\-a"', 'a \\n b', '\\', 'a\\\\*b', '\\| x', '\\(\\frac{a}{b} \\% c\\)', '\\[ E = mc^2 \\]', '\\[\nx_{1} \\_ 2\n\\]', '$$ a \\_ b $$', '$\\alpha\\_1$']) assert.equal(bare(same), same, same);
  // Amounts are no formula, and neither are words in brackets.
  assert.equal(bare('$5 \\* 3 = $15'), '$5 [*] 3 = $15');
  assert.equal(bare('\\(see \\*here\\*\\) \\[a \\- b\\]'), '[(]see [*]here[*][)] [[]a [-] b[]]');
  for (const [name, text] of Object.entries({ backslashes: '\\'.repeat(60000), stars: '\\*'.repeat(30000), code: '`a '.repeat(20001), open: '\\('.repeat(30000), square: '\\[a '.repeat(20000), dollars: '$ \\a'.repeat(15000), money: `$${' \\a'.repeat(20000)}`, path: `C:\\${'a b '.repeat(20000)}`, paths: 'C:\\a '.repeat(15000), address: `https://a.example/${'.'.repeat(60000)}x`, addresses: 'https://\\.'.repeat(8000), blanks: `\\(${' \n'.repeat(30000)}` })) {
    const from = performance.now(); bare(text); const ms = performance.now() - from;
    assert.ok(ms < 100, `${name}: ${Math.round(ms)} ms`);
  }
});
test('a sign that is none comes back as a letter, in code with its backslash, and in an address as part of it', () => {
  const text = 'a \\* b \\_c\\_ \\[d1 p3\\]';
  const { text: hidden, tags } = hideTags(text);
  assert.ok(!/[*_[\]\\]/.test(hidden), hidden);
  assert.equal(showTags(hidden, tags), text);
  assert.equal([...pieces(hidden, tags)].join(''), 'a * b _c_ [d1 p3]');
  assert.ok(![...pieces(hidden, tags)].some((piece) => piece.includes('[d1 p3]')), 'and no mark either');
  // The reader makes an address with URL, and that writes every other letter as bytes.
  const address = (raw) => addressOf(new URL(hideTags(raw).text.replace(/\uFEFF/g, '')).href);
  assert.equal(address('https://a.example/wiki/The\\_word\\_\\(2\\)?q=\\[x\\]'), 'https://a.example/wiki/The_word_(2)?q=[x]');
});

test('a tag that is still being written is held back, everything else is not', () => {
  for (const [text, end] of [['a <', 2], ['a <m', 2], ['a </', 2], ['a </fo', 2], ['a <font', 2], ['a <font color="r', 2], ['a <SPAN Style=', 2], ['a <br/', 2], ['a <mark>', 8], ['a <b>', 5], ['a <xy', 5], ['a < b', 5], ['a <font|', 8], ['a <font\nx', 9], ['3 <4', 4], ['', 0], [`a <font ${'x'.repeat(300)}`, 308]]) assert.equal(settledTag(text), end, JSON.stringify(text));
});

// ==================== the real page ====================

await build();
const page = (name, fn) => test(name, { skip }, fn);
const HEAD = `
const { createProse } = await import('/web/studio/pages/local-chat/prose.mjs');
const named = await Promise.all(['prose', ...['figure', 'picture', 'drawing', 'pie', 'chart', 'gantt', 'timeline', 'sequence', 'flow', 'mindmap'].map((name) => 'rich/' + name)].map((name) => import('/web/studio/pages/local-chat/' + name + '.mjs')));
const { pageStrings } = await import('/web/studio/i18n.mjs');
const t = pageStrings('local-chat', Object.assign({}, ...named.map((one) => one.STRINGS ?? {}), (await import('/web/studio/pages/local-chat/strings.mjs')).default));
const root = document.createElement('div'); root.style.cssText = 'position:fixed;inset:0;z-index:99;overflow:auto'; document.body.append(root);
const lease = { given: [{ n: 1, file: 'f-1', name: 'Studio lease 2027.pdf', pages: 24, from: 1, to: 20 }], sources: [] };
const files = [{ kind: 'pdf' }];
const make = () => { const prose = createProse({ t, copyText: async () => {} }); root.append(prose.el); return prose; };
const drawn = (text, growing = false) => { const prose = make(); prose.draw({ text, growing, answer: lease, sources: [], files }); return prose.el; };
`;
const real = (script, scene = 'start,bare', options) => play(scene, HEAD + script, options);

page('tags become elements of ours: a name out of a short list and nothing else of what was written', async () => {
  const { result, noise } = await real(`
    const html = (text) => drawn(text).innerHTML.replace(/ dir="auto"/g, '');
    return {
      plain: html('A <font color="red">red</font>, CO<sub>2</sub>, 540 cm<sup>2</sup>, <kbd>⌘</kbd> <u>u</u> <small>s</small><br>next'),
      crossed: html('<font color="red">a **b</font> c** d'),
      inside: html('<mark>a <mark>b</mark> c</mark> <font color="red">d<font color="blue">e</font>f</font>'),
      empty: html('x<mark></mark><font color="red"> </font><sub></sub>y'),
      open: html('<font color="green">never closed\\n\\nthe next one'),
      stray: html('a</font></mark></b> z'),
      bare: html('the tag <font> and </font>, <span>x</span>'),
      hostile: html('<font color="red" onclick="alert(1)" style="position:fixed" id="x" class="hs-lc-pop">a</font> <span style="color:red;background:url(https://a.example/x)" onmouseover=alert(1)>b</span> <mark style="background:url(javascript:alert(1))">c</mark>'),
      entity: html('&lt;mark&gt;a&lt;/mark&gt; <font color="&#114;ed">b</font>'),
      code: [...drawn('\`<mark>x</mark>\` and\\n\\n- point\\n\\n  \`\`\`html\\n  <font color="red">y</font>\\n  \`\`\`').querySelectorAll('code')].map((el) => el.textContent),
      link: [...drawn('[a <mark>b</mark>](https://a.example/<mark>x) and <font color="red">[c</font> d](https://b.example/)').querySelectorAll('a, .hs-lc-ink')].map((el) => el.title || el.textContent),
      bold: html('**<font color="red">a</font>** and <mark>**b**</mark>*c* and _<u>d</u>_'),
      cell: [...drawn('| a | <font color="red">b |\\n|---|---|\\n| c | d<br>e |').querySelectorAll('th, td')].map((el) => el.innerHTML),
      letters: drawn('\\uF8FF \\uE0A0 \\uE000 \\uFDD0\\uFDE0 \\uFEFF\\uFDD0\\uFDE0\\uFEFF<mark>x</mark>').textContent,
    };`);
  assert.equal(noise, '');
  const ink = (name, words) => `<span class="hs-lc-ink is-${name}">${words}</span>`;
  const mark = (words, name = 'yellow') => `<mark class="hs-lc-ground is-${name}">${words}</mark>`;
  assert.equal(result.plain, `<p>A ${ink('red', 'red')}, CO<sub>2</sub>, 540 cm<sup>2</sup>, <kbd>⌘</kbd> <u>u</u> <small>s</small><br>next</p>`);
  assert.equal(result.crossed, `<p>${ink('red', 'a <strong>b</strong>')}<strong> c</strong> d</p>`);
  assert.equal(result.inside, `<p>${mark('a ')}${mark('b')}${mark(' c')} ${ink('red', 'd')}${ink('blue', 'e')}${ink('red', 'f')}</p>`);
  assert.equal(result.empty, `<p>x${ink('red', ' ')}y</p>`);
  assert.equal(result.open, `<p>${ink('green', 'never closed')}</p><p>the next one</p>`);
  assert.equal(result.stray, '<p>a&lt;/b&gt; z</p>');
  assert.equal(result.bare, '<p>the tag &lt;font&gt; and &lt;/font&gt;, &lt;span&gt;x&lt;/span&gt;</p>');
  assert.equal(result.hostile, `<p>${ink('red', 'a')} ${ink('red', 'b')} ${mark('c')}</p>`);
  assert.equal(result.entity, '<p>&amp;lt;mark&amp;gt;a&amp;lt;/mark&amp;gt; b</p>', 'an entity is shown as it was written, it never becomes a tag');
  assert.deepEqual(result.code, ['<mark>x</mark>', '<font color="red">y</font>']);
  // An address ends before a tag, and the hover shows what will open. The words of a link are never cut in two.
  assert.deepEqual(result.link, ['https://a.example/', 'c d (b.example)', 'https://b.example/']);
  assert.equal(result.bold, `<p><strong>${ink('red', 'a')}</strong> and ${mark('<strong>b</strong>')}<em>c</em> and <em><u>d</u></em></p>`);
  assert.deepEqual(result.cell, ['a', ink('red', 'b'), 'c', 'd<br>e']);
  assert.equal(result.letters, '\uF8FF \uE0A0 \uFFFD \uFFFD\uFFFD \uFEFF\uFFFD\uFFFD\uFEFFx');
});

page('a growing text, cut at every letter: no piece of a tag is ever seen, and the end is the same as when drawn at once', async () => {
  const { result, noise } = await real(`
    const text = ${JSON.stringify(TAGGED)};
    const seen = [];
    const words = (el) => { const copy = el.cloneNode(true); for (const code of copy.querySelectorAll('code')) code.remove(); return copy.textContent; };
    for (const step of [1, 2, 5]) {
      const grown = make();
      for (let at = 1; at < text.length; at += step) {
        grown.draw({ text: text.slice(0, at), growing: true, answer: lease, sources: [], files });
        const now = words(grown.el);
        // "3 < 4" is the only one of these signs that belongs into the text; "[" can begin a mark or a call-out.
        if (/[<>]|[[!]$|\\[!/.test(now.replace('3 < 4', '').replace(/3 <?$/, '')) || /[\\uFDD0-\\uFDEF]/.test(grown.el.textContent)) seen.push([at, now.slice(-60)]);
      }
      grown.draw({ text, answer: lease, sources: [], files });
      if (grown.el.innerHTML !== drawn(text).innerHTML) seen.push(['end', step, grown.el.innerHTML]);
    }
    return { seen: seen.slice(0, 5), end: drawn(text).querySelector('p:last-child').textContent };`);
  assert.equal(noise, '');
  assert.deepEqual(result.seen, []);
  // A text that ends with half a tag has ended: then these letters are all there is.
  assert.equal(result.end, 'End <font');
});

page('tags without end: ten thousand inside each other, ten thousand crossed ones, half ones', async () => {
  const { result, noise } = await real(`
    const depth = (el) => { let most = 0; for (const node of el.querySelectorAll('*')) { let n = 0; for (let at = node; at !== el; at = at.parentElement) n += 1; most = Math.max(most, n); } return most; };
    const out = {};
    const tags = ['<font color="red">', '<mark>', '<small>', '<sub>', '<u>', '<kbd>', '<span style="color:blue;background:pink">'];
    for (const [name, text] of Object.entries({
      same: '<mark>a '.repeat(10000),
      mixed: Array.from({ length: 10000 }, (_, i) => tags[i % 7] + 'b ').join(''),
      closed: '<font color="red">'.repeat(10000) + 'x' + '</font>'.repeat(10000),
      crossed: Array.from({ length: 5000 }, () => '<mark>a<u>b</mark>c</u>').join(''),
      ends: '</mark></font>'.repeat(10000) + 'x',
      half: '<font color='.repeat(10000),
      bold: '**<mark>a** b</mark> '.repeat(3000),
      nothing: '<mark></mark>'.repeat(10000) + 'x',
      quotes: '> '.repeat(400) + 'x',
    })) {
      const from = performance.now();
      const el = drawn(text);
      out[name] = { depth: depth(el), nodes: el.querySelectorAll('*').length, time: Math.round(performance.now() - from), words: el.textContent.length };
      el.remove();
    }
    // The open end is looked at with every letter that comes, so nothing in it may take longer than its length.
    for (const [name, text] of Object.entries({ blanks: '> ' + ' '.repeat(40000) + 'x', bold: '**a' + ' '.repeat(40000) + 'x', marks: '[d1'.repeat(15000), rows: '|'.repeat(40000), ticks: '\\x60'.repeat(40001), stars: '*'.repeat(40001), numbers: '| a | b |\\n|---|---|\\n| x | ' + '1 '.repeat(20000) + '! |' })) {
      const from = performance.now(); const el = drawn(text, true); out['open ' + name] = { depth: 0, nodes: 0, time: Math.round(performance.now() - from) }; el.remove();
    }
    return out;`);
  assert.equal(noise, '');
  for (const [name, one] of Object.entries(result)) {
    if (name === 'quotes') continue;
    assert.ok(one.depth <= 9, `${name}: ${one.depth} elements deep`);
    assert.ok(one.time < 2000, `${name}: ${one.time} ms`);
    assert.ok(one.nodes <= 75000, `${name}: ${one.nodes} elements`);
  }
  assert.equal(result.closed.words, 1);
  assert.equal(result.nothing.nodes, 1);
  assert.equal(result.half.words, 12 * 10000);
});

page('every colour, small letters, markers and call-outs can be read: at least 4.5 : 1 in every theme, light and dark', async () => {
  const { result, noise } = await real(`
    for (const file of ['page.css', 'talk.css', 'talk-prose.css', 'rich/figure.css']) await new Promise((done, failed) => { const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/' + file; sheet.onload = done; sheet.onerror = failed; document.head.append(sheet); });
    const { contrast, installContrastTuner, over } = await import('/web/studio/contrast.mjs');
    const { APPEARANCE_THEMES } = await import('/web/lib/appearance-themes.mjs');
    const { COLOURS } = await import('/web/studio/pages/local-chat/rich/inline.mjs');
    const html = document.documentElement;
    // In the page, where the tokens of the theme are; the tuner of the app is part of what a person sees.
    const host = document.querySelector('.hs-lc') ?? document.querySelector('.hs-page');
    const tuner = installContrastTuner({ host: () => document.querySelector('#hsPageHost') });
    const inks = COLOURS.map((name) => '<font color="' + name + '">' + name + '</font> <mark style="background:' + name + '">on ' + name + '</mark>').join(' ');
    const words = inks + ' <small>small</small> <kbd>K</kbd> <mark>marked <font color="yellow">twice</font></mark>';
    const prose = createProse({ t });
    host.append(prose.el);
    prose.draw({ text: words + '\\n\\n#### Quiet\\n\\n> quote\\n\\n| Head |\\n|---|\\n| cell |\\n\\n- [x] done\\n\\n' + ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'].map((kind) => '> [!' + kind + ']\\n> ' + words).join('\\n\\n') });
    const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const read = (colour) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const out = { least: 99, low: [], measured: 0, themes: 0 };
    // Themes that a person could have made. A dark one without a second palette calls itself light (customThemeEffectiveMode).
    const { themeCssVariables } = await import('/web/lib/custom-themes.mjs');
    const own = (canvas, ink, paper = canvas) => ({ canvas, paper, ink, muted: ink, primary: ink, primaryDeep: canvas, onPrimary: canvas, accent: ink, onAccent: canvas, line: ink, input: paper, danger: ink, onDanger: canvas, shellForeground: ink });
    const themes = [...APPEARANCE_THEMES.flatMap(({ value }) => [[value, 'dark'], [value, 'light']]),
      ...[own('#101418', '#e8eef2'), own('#ffffff', '#1b1b1b'), own('#f4ecd8', '#3b2f1e'), own('#2b2b3a', '#f2e9ff')].map((palette, i) => ['custom:0000000' + i, 'light', palette])];
    for (const [value, mode, palette] of themes) {
      for (const [name, colour] of Object.entries(palette ? themeCssVariables(palette) : {})) html.style.setProperty(name, colour);
      Object.assign(html.dataset, { hermesTheme: value, hermesMode: mode, hermesEffectiveMode: mode });
      html.style.colorScheme = mode;
      tuner.run(); await frames(2);
      out.themes += 1;
      const ground = read(getComputedStyle(prose.el).getPropertyValue('--hermes-app-bg'));
      if (ground[3] < 1) throw new Error('the ground of ' + value + ' is see-through');
      for (const el of prose.el.querySelectorAll('.hs-lc-ink, .hs-lc-ground, small, kbd, h4, blockquote, th, td, li, .hs-lc-call-head, .hs-lc-call-body')) {
        const layers = [];
        for (let at = el; at !== prose.el.parentElement; at = at.parentElement) {
          const style = getComputedStyle(at);
          // The band of a table's head is a picture of one colour over its ground.
          if (style.backgroundImage !== 'none') layers.push(read(style.getPropertyValue('--lc-band')));
          layers.push(read(style.backgroundColor));
        }
        const under = layers.reduceRight((below, layer) => over(layer, below), ground);
        const found = contrast(over(read(getComputedStyle(el).color), under), under);
        out.measured += 1;
        out.least = Math.min(out.least, found);
        if (found < 4.5) out.low.push([value, mode, el.closest('.hs-lc-call')?.className ?? '', el.localName + '.' + el.className, Math.round(found * 100) / 100]);
      }
    }
    return out;`.replace('const out = {', 'const frames = async (n) => { for (let i = 0; i < n; i += 1) await new Promise(requestAnimationFrame); }; const out = {'));
  assert.equal(noise, '');
  assert.deepEqual(result.low.slice(0, 40), [], `${result.low.length} of ${result.measured} are too weak, the weakest has ${result.least.toFixed(2)}`);
  assert.ok(result.themes >= 30 && result.measured > 3500, `${result.themes} themes, ${result.measured} places`);
});
