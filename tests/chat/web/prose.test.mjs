// Answers as text (prose.mjs): where a growing text is cut (pure), and the drawing in the real WebKit with the policy of Capiz: growing gives
// the same as drawing at once, nothing in a text can load or run anything, marks, links, copying, selection and speed; call-outs, tables, figures,
// pictures and the questions of the person. The tags for colours have a file of their own: inline.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cut, shownEnd, startOfText } from '../../../Capiz/Web/studio/pages/local-chat/prose.mjs';
import { REPLIES } from './demo/stories.mjs';
import rich from './rich.mjs';
import { build, play, skip } from './tool.mjs';

const TEXTS = {
  ...REPLIES,
  mixed: 'Intro line\nsecond line\n\n1. first\n2. second\n   - inner\n   - inner two\n\n     deeper paragraph\n\n3. third\n5. out of order\n\n- a\n* b\n+ c\n\n* * *\n\nAfter',
  codeInList: '- step one:\n\n  ```js\n  const a = 1;\n\n  // blank line above\n  ```\n\n- step two\n  ```\n  plain\n  ```\n- ~~~md\n  text\n  ~~~\nEnd',
  codeOdd: 'Text\n```js\nlet a = "```";\n\n  indented\n``\n```\n````md\n```inner\n```\n````\n   ```\n   three\n     five\n   ```\n```\nnever closed\n\nstill code',
  tableOdd: 'before\na | b\n---|---\n1 | 2\n3 | `x` \\| y\nno pipe here\n\n| x |\n|---|\n| a | b |\n| c | d |\n```\n| not | a row |\n```\n- | in | list |\n',
  quote: '> quoted\n> - list\n> ```\n> code\n> ```\n\n> second\n\n# Title\ntext right below\n## Next\n- [ ] open\n- [x] done\n---\nend',
  spaces: '\n\n\n   \nstarts late\n\n\n\ntwo blanks  \n\ttab\n\n',
  numbers: '9. nine\n10. ten\n   - sub\n11. eleven\n\n12) other sign\n\n100. hundred\ntext\n1. again',
  windows: 'one\r\ntwo\r\n\r\n- a\r\n- b\r\n',
};

/** What the app's own reader does not know: these only have to be the same grown and at once. */
const RICH = {
  rich,
  calls: '> [!TIP]\n> Buy **early**.\n>\n> - one\n> - two\n\n> [!warning] In the same line\n> [!NOTE] not a second one\n\n> [!NOPE]\n> an ordinary quote\n\n- point\n  > [!CAUTION]\n  > inside\n\n> [!INFO]\n\nEnd [!TIP] of it',
  numbers: '| What | A | B | C |\n|---|---|---|:-:|\n| Price | 899 € | 12 | 3 |\n| Weight | - | 1.6 kg | 4 |\n| Good for | 15 h | films | 5 |\n\n> | q | n |\n> |---|---|\n> | a | 7 |',
  figures: 'First\n\n```mermaid\npie\n  "a" : 1\n  "b" : 2\n```\n\n```\ntimeline\n  2020 : x\n```\n- point\n  ```mermaid\n  pie\n    "c" : 3\n  ```\n- next\n\n```svg\n<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n```\n\n```\nplain\n```\n\n```mermaid\nfloorplan\n```',
  counted: '0. zero\n1. one\n1. one more\n1. and one\n2. two\n\n2. two again\n   1. in\n   1. in\n\n   more\n5. five\n\ntext\n1. new',
  turns: `Before\n\n- 1!2\n- ${'a\u0627'.repeat(300)}\n- next ${'a \u0627 '.repeat(300)}\n\n## ${'1\u05D0'.repeat(90)}\n\n> [!TIP]\n> ${'x\u0627'.repeat(80)} **${'y\u0627'.repeat(80)}** end\n\nWords`,
  escaped: '1986\\. A year. Price 5 \\* 3, \\_under\\_, 2 \\*\\* 3 and **5\\*** or **a \\** b**\n\\# no heading\n\\- no point\n\\> no quote\n\n\\[a\\] and \\$5 and 10\\% off, \\`no code\\` but `a\\*b` and `C:\\`\n\n- C:\\new and \\\\server\\share\n- a \\| b, \\~\\~c\\~\\~\n\n| a \\| b | \\* |\n|---|---|\n| \\_c\\_ | `x\\_y` |\n\n```sh\necho \\* \\$5\n```',
  pictures: 'Look:\n\n[w3 i1]\n\nAnd [w3 i1] here, [w3 i9] never.\n[w3 i2] [d3]\nThe end\n\n- [d3]\n- x\n\n[w3 i1',
};

test('a text is cut so that nothing behind a finished part can change it', () => {
  for (const [name, text] of Object.entries({ ...TEXTS, ...RICH })) {
    const state = startOfText();
    const parts = [];
    let last = 0;
    for (let at = 1; at <= text.length; at += 1) {
      const { done, open } = cut(state, text.slice(0, at));
      parts.push(...done);
      assert.ok(state.at >= last, name);
      last = state.at;
      assert.ok(!open || typeof open.text === 'string', name);
    }
    const end = cut(state, text, true);
    assert.equal(end.open, null, name);
    assert.equal(state.at, text.length, name);
    // Every line that is no blank one stands in a part, in its order.
    const words = [...parts, ...end.done].filter((part) => part.kind !== 'code' || part.end).flatMap((part) => (part.kind === 'rows' && !part.start ? part.text.split('\n').slice(2) : part.text.split('\n'))).map((line) => line.trim()).filter(Boolean);
    const wanted = text.split('\n').map((line) => line.trim()).filter(Boolean);
    let from = 0;
    for (const line of words) { const found = wanted.indexOf(line, from); assert.ok(found >= 0, `${name}: "${line}" is twice or in the wrong place`); from = found + 1; }
  }
});

test('finished parts come early: the open end of a long answer stays short', () => {
  for (const [name, one, most] of [['paragraphs', 'Some words in a line.\n\n', 60], ['items', '- an item with words\n', 60], ['numbers', null, 60], ['rows', '| a | b |\n', 60]]) {
    let text = name === 'rows' ? '| x | y |\n|---|---|\n' : '';
    const state = startOfText();
    for (let i = 1; i <= 500; i += 1) {
      text += one ?? `${i}. an item with words\n`;
      cut(state, text);
      assert.ok(text.length - state.at < most, `${name}: ${text.length - state.at} letters are open`);
    }
  }
});

test('the open end is shown without the signs of what is not finished yet', () => {
  for (const [text, shown, kind] of [
    ['**', ''], ['A **', 'A '], ['**Go', '**Go**'], ['**Go to ', '**Go to** '], ['**Go to*', '**Go to**'], ['**Go to**', '**Go to**'], ['a *', 'a '], ['2 * 3', '2 * 3'], ['* ', ''], ['Text\n1.', 'Text\n'], ['Text\n- a', 'Text\n- a'], ['- a\n- [ ', '- a\n'], ['- [x] ', ''], ['- [x] D', '- [x] D'], ['x\n**a** and **b', 'x\n**a** and **b**'],
    ['use `', 'use '], ['use `a **', 'use `a **`'], ['use `a` and **b', 'use `a` and **b**'], ['`**` **c', '`**` **c**'], ['Text\n#', 'Text\n'], ['## ', ''], ['## T', '## T'], ['#1 of', '#1 of'], ['Text\n``', 'Text\n'], ['Text\n```mer', 'Text\n'], ['| Day |\n', ''], ['| Day |\n\n', '| Day |\n\n'],
    ['A\n\n> ', 'A\n\n'], ['> a', '> a'], ['| Day | Mor', ''], ['Text\n| Day |\n|--', 'Text\n'], ['| Day |\nwords', '| Day |\nwords'], ['a | b', 'a | b'], ['| a |\n|---|\n| **1', '| a |\n|---|\n| **1**', 'rows'], ['a <mark', 'a '], ['a [d1', 'a '],
    // A backslash waits for the letter behind it, and a sign behind one opens nothing.
    ['a \\', 'a '], ['a \\[', 'a '], ['a \\* b', 'a \\* b'], ['a \\*\\*b', 'a \\*\\*b'], ['**5 \\*', '**5 \\***'], ['**5 \\**', '**5 \\***'], ['**5 \\***', '**5 \\***'], ['a \\`b', 'a \\`b'], ['`a\\`', '`a\\`'], ['`a\\* b', '`a\\* b`'], ['\\\\server', '\\\\server'],
  ]) assert.equal(shownEnd(text, kind), shown, JSON.stringify(text));
});

// ==================== the real page ====================

await build();
const page = (name, fn) => test(name, { skip }, fn);
const HEAD = `
const { createProse, createPlain, spokenParts } = await import('/web/studio/pages/local-chat/prose.mjs');
const named = await Promise.all(['prose', ...['figure', 'picture', 'drawing', 'pie', 'chart', 'gantt', 'timeline', 'sequence', 'flow', 'mindmap'].map((name) => 'rich/' + name)].map((name) => import('/web/studio/pages/local-chat/' + name + '.mjs')));
const { pageStrings } = await import('/web/studio/i18n.mjs');
const t = pageStrings('local-chat', Object.assign({}, ...named.map((one) => one.STRINGS ?? {}), (await import('/web/studio/pages/local-chat/strings.mjs')).default));
const clicks = [];
const copied = [];
const asked = [];
const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const make = (more) => { const prose = createProse({ t, loadPicture: async (mark) => { asked.push(mark.key + (mark.picture.k ?? '')); return DOT; }, ...more, copyText: async (text) => { copied.push(text); }, onLink: (address) => clicks.push(['link', address]), onMark: (mark, { near }) => clicks.push([mark.key, near]) }); root.append(prose.el); return prose; };
const root = document.createElement('div'); root.className = 'demo-bare'; root.style.cssText = 'position:fixed;inset:0;z-index:99;background:#000;overflow:auto'; document.body.append(root);
const lease = { given: [{ n: 1, file: 'f-1', name: 'Studio lease 2027.pdf', pages: 24, from: 1, to: 20 }, { n: 2, file: 'f-2', name: 'notes.txt', pages: 0, from: 0, to: 0 }], sources: [3] };
const sources = [{ n: 3, url: 'https://www.nyc.example/', site: 'nyc.example', title: 'x', pictures: [{ k: 1, alt: 'The <b>kitchen</b>', w: 1200, h: 800 }, { k: 2, alt: '', w: 400, h: 400 }] }];
const files = [{ n: 1, kind: 'pdf' }, { n: 2, kind: 'text' }, { id: 'f-3', n: 3, kind: 'picture', name: 'Floor plan.png' }];
const frame = () => new Promise(requestAnimationFrame);
`;
const real = async (script, scene = 'start,bare', options) => { const { result, noise } = await play(scene, HEAD + script, options); return { result, noise }; };

page('growing letter by letter gives the same page as drawing at once', async () => {
  const { result, noise } = await real(`
    const texts = ${JSON.stringify({ ...TEXTS, ...RICH })};
    // Each drawing has an address of its own, and a picture may have come here and not yet there.
    const html = (prose) => prose.el.innerHTML.replace(/blob:[^"]+/g, 'blob:').replace(/ is-coming/g, '').replace(/<button class="hs-lc-pic-open[^]*?<\\/button>/g, '[picture]');
    const wrong = [];
    let steps = 0;
    for (const [name, text] of Object.entries(texts)) {
      const whole = make(); whole.draw({ text, answer: lease, sources, files });
      for (const step of [1, 7, 53]) {
        const grown = make();
        for (let at = step; at < text.length; at += step) { grown.draw({ text: text.slice(0, at), growing: true, answer: lease, sources, files }); steps += 1; }
        grown.draw({ text, answer: lease, sources, files });
        const [mine, wanted] = [html(grown), html(whole)];
        const at = [...mine].findIndex((letter, i) => letter !== wanted[i]);
        if (mine !== wanted) wrong.push([name, step, at, mine.slice(Math.max(0, at - 200), at + 300), wanted.slice(Math.max(0, at - 200), at + 300)]);
        grown.stop(); grown.el.remove();
      }
      whole.el.remove();
    }
    return { wrong, steps };`);
  assert.equal(noise, '');
  assert.deepEqual(result.wrong, []);
  assert.ok(result.steps > 5000, String(result.steps));
});

page('while the sample arrives, letter by letter, no sign of Markdown and nothing empty is ever seen', async () => {
  const { result, noise } = await real(`
    const text = ${JSON.stringify(rich)};
    const prose = make(); const seen = [];
    for (let at = 1; at < text.length; at += 1) {
      prose.draw({ text: text.slice(0, at), growing: true });
      const el = prose.el.cloneNode(true);
      for (const gone of el.querySelectorAll('pre, code, .hs-lc-aside')) gone.remove();
      const empty = [...el.querySelectorAll('blockquote, p, h1, h2, h3, li')].some((node) => !node.textContent.trim());
      if (/[*|#\\x60<>[]/.test(el.textContent) || empty) seen.push([at, text.slice(Math.max(0, at - 30), at), el.textContent.slice(-30)]);
    }
    return { count: seen.length, first: seen.slice(0, 6) };`);
  assert.equal(noise, '');
  assert.deepEqual(result, { count: 0, first: [] });
});

page('the pieces look the way the app\'s own Markdown reader draws the whole text', async () => {
  const { result } = await real(`
    const { renderMarkdown } = await import('/web/lib/common.mjs');
    const texts = ${JSON.stringify(TEXTS)};
    // The outline of the elements and all words, without what prose.mjs adds: copy buttons, colours, marks.
    const outline = (el) => [...el.querySelectorAll('p, li, ul, ol, td, th, tr, pre, blockquote, h1, h2, h3, hr, table, strong')].map((node) => node.localName + (node.getAttribute('start') ? ' ' + node.getAttribute('start') : '') + (/^(p|li|td|th|pre|h.)$/.test(node.localName) ? ':' + node.textContent.replace(/\\s+/g, ' ').trim() : ''));
    const wrong = [];
    for (const [name, text] of Object.entries(texts)) {
      const prose = make(); prose.draw({ text: text.replace(/\\[[dw]\\d[^\\]]*\\]/g, '(mark)') });
      const box = new DOMParser().parseFromString(renderMarkdown(text.replace(/\\[[dw]\\d[^\\]]*\\]/g, '(mark)'), { softBreaks: true }), 'text/html').body;
      const [mine, theirs] = [outline(prose.el), outline(box)];
      if (JSON.stringify(mine) !== JSON.stringify(theirs)) { const at = mine.findIndex((line, i) => line !== theirs[i]); wrong.push([name, mine.slice(at - 1, at + 3), theirs.slice(at - 1, at + 3)]); }
    }
    return wrong;`);
  assert.deepEqual(result, []);
});

page('600 texts of random lines: growing is the same as at once, and both are what the app\'s own reader makes', async () => {
  const { result, noise } = await real(`
    const { renderMarkdown } = await import('/web/lib/common.mjs');
    let seed = 11;
    const random = (n) => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return Math.floor(((x ^ (x >>> 14)) >>> 0) / 4294967296 * n); };
    const lines = ['', '', '', 'text', 'text **b** end', '- a', '- b | c', '  - in', '   more', '    deep', '1. one', '2. two', '3. three', '10. ten', '* star', '* * *', '---', '\`\`\`', '\`\`\`js', '  \`\`\`', '   \`\`\`', '~~~~', '~~~', '| a | b |', '|---|---|', '|:--|', 'a | b', '--- | ---', '> q', '> - l', '> \`\`\`', '# H', '## H2', '- \`\`\`', '  code', '\\tx', '1) p', '-', '1.', '- [ ] t', '\\\\| esc'];
    // The app's own reader leaves a backslash before a sign where it is.
    const outline = (el) => [...el.querySelectorAll('p, li, ul, ol, td, th, pre, blockquote, h1, h2, hr, table')].map((node) => node.localName + (node.getAttribute('start') ?? '') + ':' + node.textContent.replaceAll('\\\\|', '|').replace(/\\s+/g, ' ').trim()).join('\\n');
    const wrong = [];
    for (let doc = 0; doc < 600; doc += 1) {
      const text = Array.from({ length: 3 + random(12) }, () => lines[random(lines.length)]).join('\\n');
      const whole = createProse({ t }); whole.draw({ text });
      const grown = createProse({ t });
      for (let at = 1; at < text.length; at += 1 + random(4)) grown.draw({ text: text.slice(0, at), growing: true });
      grown.draw({ text });
      const theirs = new DOMParser().parseFromString(renderMarkdown(text, { softBreaks: true }), 'text/html').body;
      // The one thing that is read in another way: a list that writes a number twice is still one list.
      const first = (list) => Number(list.getAttribute('start') ?? 1);
      for (const list of [...theirs.querySelectorAll('ol')].reverse()) { const after = list.nextSibling; if (after?.nodeName === 'OL' && first(after) === first(list) + (list.dataset.own ?? list.children.length) - 1) { list.dataset.own = list.children.length; list.append(...after.childNodes); after.remove(); } }
      if (whole.el.innerHTML !== grown.el.innerHTML) wrong.push(['growing', text]);
      if (outline(whole.el) !== outline(theirs)) wrong.push(['reader', text, outline(whole.el), outline(theirs)]);
    }
    return { count: wrong.length, first: wrong.sort((a, b) => a[1].length - b[1].length).slice(0, 3) };`);
  assert.equal(noise, '');
  assert.deepEqual(result, { count: 0, first: [] });
});

page('a backslash before a sign is not seen, and the sign is a letter: in words, points, tables, titles and links, but code and paths stay as they are', async () => {
  const { result, noise } = await real(`
    const text = (source, more) => { const prose = make(); prose.draw({ text: source, answer: lease, sources, files, ...more }); return prose.el; };
    const said = (source, more) => text(source, more).innerText.replace(/\\n+/g, ' / ').trim();
    const tags = (source) => [...new Set([...text(source).querySelectorAll('*')].map((el) => el.localName))].join();
    const all = ${JSON.stringify(RICH.escaped)};
    const links = [...text('[The \\\\_word\\\\_](https://a.example/The\\\\_word\\\\_\\\\(2\\\\)), https://a.example/x\\\\_y and \\\\(https://a.example/z\\\\)\\\\. \\\\[no](https://a.example/no)').querySelectorAll('a')];
    return { all: said(all), tags: tags(all), strong: [...text(all).querySelectorAll('strong')].map((el) => el.textContent), code: [...text(all).querySelectorAll('code')].map((el) => el.textContent),
      links: links.map((el) => [el.textContent, el.title]), marks: text('\\\\[d1 p3\\\\] and [d1 p3]').querySelectorAll('.hs-lc-mark').length, call: said('> \\\\[!TIP]\\n> words'), near: said('*a*\\\\. \\\\**b*'),
      typed: (() => { const prose = make({ own: true }); prose.draw({ text: 'C:\\\\new 5 \\\\* 3' }); return prose.el.innerText.trim(); })() };`);
  assert.equal(noise, '');
  assert.equal(result.all, '1986. A year. Price 5 * 3, _under_, 2 ** 3 and 5* or a ** b / # no heading / - no point / > no quote / [a] and $5 and 10% off, `no code` but a\\*b and C:\\ / C:\\new and \\\\server\\share / a | b, ~~c~~ / a | b\t* / _c_\tx\\_y / echo \\* \\$5');
  for (const none of ['h1', 'blockquote', 'em', 'del', 'ol']) assert.ok(!result.tags.split(',').includes(none), `<${none}> in ${result.tags}`);
  assert.deepEqual([result.strong, result.code], [['5*', 'a ** b'], ['a\\*b', 'C:\\', 'x\\_y', 'echo \\* \\$5']]);
  assert.deepEqual(result.links, [['The _word_ (a.example)', 'https://a.example/The_word_(2)'], ['https://a.example/x_y', 'https://a.example/x_y'], ['https://a.example/z', 'https://a.example/z'], ['https://a.example/no', 'https://a.example/no']]);
  assert.deepEqual([result.marks, result.call, result.near], [1, '[!TIP] / words', 'a. *b']);
  assert.equal(result.typed, 'C:\\new 5 \\* 3', 'a question stays as it was typed');
});

page('500 texts with backslashes: each sign behind one is as good as a letter, also while the text grows', async () => {
  const { result, noise } = await real(`
    let seed = 5;
    const random = (n) => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return Math.floor(((x ^ (x >>> 14)) >>> 0) / 4294967296 * n); };
    // The same text twice: once with backslashes, and once with a letter of its own for each sign.
    const signs = [...'*_#[]().$~>+-!%'];
    const letter = (sign) => String.fromCharCode(0x0430 + signs.indexOf(sign));
    const bits = ['a ', 'word', ' ', ' ', '**', '**b** ', '\\n', '\\n\\n', '\\n- ', '\\n1. ', '\\n# ', '\\n> ', '\\n| a | ', ' | ', '\\n|---|---|\\n| ', '\\x60', '\\x60c ', '\\n\\x60\\x60\\x60\\n', '<mark>', '</mark>', ...signs.map((sign) => [sign]), ...signs.map((sign) => [sign])];
    const back = (el) => { const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (texts.nextNode()) { const node = texts.currentNode; node.data = node.data.replace(/[\\u0430-\\u043e]/g, (one) => (node.parentElement.closest('code') ? '\\\\' : '') + signs[one.charCodeAt(0) - 0x0430]); } return el.innerHTML; };
    const wrong = [];
    for (let doc = 0; doc < 500; doc += 1) {
      const some = Array.from({ length: 4 + random(24) }, () => bits[random(bits.length)]);
      const text = some.map((bit) => (Array.isArray(bit) ? '\\\\' + bit[0] : bit)).join('');
      const whole = createProse({ t }); whole.draw({ text });
      const letters = createProse({ t }); letters.draw({ text: some.map((bit) => (Array.isArray(bit) ? letter(bit[0]) : bit)).join('') });
      const grown = createProse({ t });
      for (let at = 1; at < text.length; at += 1 + random(4)) { grown.draw({ text: text.slice(0, at), growing: true }); if (/[\\uFDD0-\\uFDEF]/.test(grown.el.innerHTML)) wrong.push(['a sign of ours', text.slice(0, at), grown.el.innerHTML]); }
      grown.draw({ text });
      if (whole.el.innerHTML !== grown.el.innerHTML) wrong.push(['growing', text]);
      if (whole.el.innerHTML !== back(letters.el)) wrong.push(['letters', text, whole.el.innerHTML, letters.el.innerHTML]);
    }
    return { count: wrong.length, first: wrong.sort((a, b) => a[1].length - b[1].length).slice(0, 4) };`);
  assert.equal(noise, '');
  assert.deepEqual(result, { count: 0, first: [] });
});

/** Everything that makes a page load something or run something: raw HTML, Markdown, addresses that only look harmless. */
const HOSTILE = `
let count = 0; const { base } = await demoNet(); const secure = base.replace('http:', 'https:'); const n = (from = base) => from + '/m' + (count += 1);
const raw = '<img src="' + n() + '"><img srcset="' + n() + ' 1x"><picture><source srcset="' + n() + '"><img src="' + n(secure) + '"></picture><iframe src="' + n() + '"></iframe><style>@import "' + n() + '";body{background:url(' + n() + ')}</style><link rel="stylesheet" href="' + n() + '"><link rel="prefetch" href="' + n() + '"><link rel="preconnect" href="' + n() + '"><link rel="dns-prefetch" href="' + n() + '"><meta http-equiv="refresh" content="0;url=' + n() + '"><svg><image href="' + n() + '"/><use href="' + n() + '#a"/></svg><video src="' + n() + '" autoplay poster="' + n() + '"></video><audio src="' + n() + '" autoplay></audio><object data="' + n() + '"></object><embed src="' + n() + '"><form action="' + n() + '"><input name=a autofocus></form><div style="background:url(' + n() + ')">x</div><math href="' + n() + '"><mi>x</mi></math><img src=x onerror="fetch(\\'' + n() + '\\')"><script>fetch(\\'' + n() + '\\')<\\/script><base href="' + base + '/">';
const text = ['![a](' + n() + ')', '![b](' + n(secure) + ')', '[![c](' + n() + ')](' + n() + ')', '![d][r]', '[r]: ' + n(), 'MEDIA:' + n() + '.png', 'MEDIA:' + n(secure) + '.png', '![s](data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg"><image href="' + n() + '"/></svg>') + ')', '![p](data:image/png;base64,iVBORw0KGgo=)',
  '[js](javascript:alert(1)) [ok](https://example.com/?q=1) <' + n() + '> ' + n(), raw, '\`\`\`html\\n' + raw + '\\n\`\`\`', '| a | b |\\n|---|---|\\n| ![t](' + n() + ') | ' + raw.slice(0, 200) + ' |', '- ' + raw, '> ' + raw].join('\\n\\n');
`;

// Once as in Capiz and once without the policy: then only prose.mjs stands in the way.
for (const scene of ['start,bare', 'start,bare,nopolicy']) page(`nothing in a text loads or runs anything, whole or as a stream: the network is asked for nothing (${scene})`, async () => {
  const { result, noise } = await real(`${HOSTILE}
    const title = document.title;
    const whole = make(); whole.draw({ text, answer: lease, sources, files });
    const grown = make();
    for (let at = 0; at < text.length; at += 13) { grown.draw({ text: text.slice(0, at), growing: true, answer: lease, sources, files }); if (at % 1300 === 0) await frame(); }
    grown.draw({ text, answer: lease, sources, files });
    const plain = createPlain(); plain.draw(text); root.append(plain.el);
    for (const el of root.querySelectorAll('a, button')) { el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); if (el.matches('a')) { el.click(); el.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })); } }
    await wait(900);
    const all = [...root.querySelectorAll('*')];
    return { asked: (await demoNet()).asked, addresses: count, same: whole.el.innerHTML === grown.el.innerHTML, tags: [...new Set(all.map((el) => el.localName))].sort(), attributes: [...new Set(all.flatMap((el) => el.getAttributeNames()))].sort(), title: document.title === title, clicks, links: root.querySelectorAll('a').length };`, scene);
  assert.equal(noise, '');
  assert.deepEqual(result.asked, []);
  assert.ok(result.addresses >= 34, `${result.addresses} addresses`);
  assert.ok(result.same && result.title);
  for (const tag of ['img', 'iframe', 'style', 'link', 'meta', 'video', 'audio', 'object', 'embed', 'form', 'input', 'math', 'script', 'base', 'image', 'use']) assert.ok(!result.tags.includes(tag), `<${tag}> is in the page`);
  for (const name of ['href', 'src', 'srcset', 'action', 'data', 'poster', 'onerror', 'style', 'target']) assert.ok(!result.attributes.includes(name), `${name} is in the page`);
  assert.ok(result.links > 0 && result.clicks.length === result.links, 'each click on a link is told exactly once');
  assert.ok(result.clicks.every(([kind, address]) => kind === 'link' && /^https?:\/\//.test(address)));
});

page('the control page shows that the watching works: without prose.mjs and the policy the same text asks for much', async () => {
  const { result } = await real(`${HOSTILE}
    const wild = document.createElement('div'); wild.innerHTML = raw.replace(/<meta[^>]*>|<base[^>]*>/g, ''); root.append(wild); await wait(900); return (await demoNet()).asked;`, 'start,bare,nopolicy');
  assert.ok(result.length >= 5, `${result.length} requests: ${result}`);
});

page('links show where they lead, open with a click and with Return, and have no address in the page', async () => {
  const { result, noise } = await real(`
    const prose = make();
    prose.draw({ text: '[Your bank](https://bank.example.attacker.example/login) and [https://bank.example/account](https://attacker.example/) and [p. 3](https://attacker.example/page) and https://www.city.example/a?b=1 and [write](mailto:a@b.example) and [bad](javascript:alert(1)) and [look](https://b\\u0430nk.example/) and [bank.example](https://bank.example@attacker.example/)' });
    const links = [...prose.el.querySelectorAll('a')];
    links[0].click(); links[1].focus(); await demoPress('Enter');
    return { words: links.map((el) => el.textContent), titles: links.map((el) => el.title), href: links.some((el) => el.hasAttribute('href')), clicks, text: prose.el.textContent };`);
  assert.equal(noise, '');
  assert.deepEqual(result.words, ['Your bank (bank.example.attacker.example)', 'https://bank.example/account (attacker.example)', 'p. 3 (attacker.example)', 'https://www.city.example/a?b=1', 'write (a@b.example)', 'look (xn--bnk-6cd.example)']);
  assert.equal(result.titles[5], 'https://xn--bnk-6cd.example/');
  assert.equal(result.href, false);
  assert.deepEqual(result.clicks, [['link', 'https://bank.example.attacker.example/login'], ['link', 'https://attacker.example/']]);
  assert.ok(result.text.includes('bad') && !result.text.includes('javascript'));
});

page('marks: real ones are buttons, all others only words, and they change when the files change', async () => {
  const { result, noise } = await real(`
    const text = 'The rent is $2,450 a month [d1 p3]. The late fee is $50 after five days [d1 p4; d2, w3, d1 p4].\\n\\nNot real: [d1 p99], [d7 p1], [d1 p21], [w9], [d1].\\n\\n| Rent | $2,450 | each month [d1 p3] |\\n|---|---|---|\\n| Deposit | $7,350 | before you move in [d1 p5] |\\n\\nIn code \`[d1 p3]\` and\\n\\n\`\`\`\\n[d1 p3]\\n\`\`\`';
    const prose = make();
    const draw = (more) => prose.draw({ text, answer: lease, sources, files, ...more });
    const words = () => [...prose.el.querySelectorAll('.hs-lc-mark')].map((el) => el.localName + ':' + el.textContent);
    draw();
    const all = words();
    for (const el of prose.el.querySelectorAll('button.hs-lc-mark')) el.click();
    const code = [...prose.el.querySelectorAll('code')].map((el) => el.textContent);
    const spoken = prose.spoken();
    draw({ files: [{ kind: 'pdf' }] }); const single = words()[0];
    draw({ answer: { given: [], sources: [] } }); const none = words();
    const growing = make(); growing.draw({ text: 'Rent [d1 p', growing: true, answer: lease, sources, files }); const held = growing.el.textContent; growing.draw({ text: 'Rent [d1 p3] is', growing: true, answer: lease, sources, files });
    return { all, clicks, code, spoken, single, none, held, then: growing.el.textContent };`);
  assert.equal(noise, '');
  const fake = 'span:source not found';
  assert.deepEqual(result.all, ['button:Studio lease 2027, p. 3', 'button:Studio lease 2027, p. 4', 'button:notes', 'button:nyc.example', fake, fake, fake, fake, fake, 'button:Studio lease 2027, p. 3', 'button:Studio lease 2027, p. 5']);
  assert.deepEqual(result.clicks.slice(0, 2), [['d1p3', 'The rent is $2,450 a month'], ['d1p4', 'The late fee is $50 after five days']]);
  assert.deepEqual(result.clicks.at(-1), ['d1p5', 'Deposit $7,350 before you move in']);
  assert.deepEqual(result.code, ['[d1 p3]', '[d1 p3]']);
  assert.equal(result.single, 'button:p. 3');
  assert.ok(result.none.every((entry) => entry === fake));
  assert.deepEqual([result.held.trim(), result.then], ['Rent', 'Rent Studio lease 2027, p. 3 is']);
  assert.ok(result.spoken.length > 2 && result.spoken.every((part) => part.trim() && part.length <= 400) && !/p\. 3,|not found|Studio lease/.test(result.spoken.join(' ')), result.spoken.join(' | '));
  assert.equal(result.spoken[0].startsWith('The rent is $2,450 a month.'), true, result.spoken[0]);
});

page('code: what is selected stays selected while it grows, and copying gives exactly the code', async () => {
  const { result, noise } = await real(`
    const code = Array.from({ length: 60 }, (_, i) => 'const value' + i + ' = "token=abcdef0123456789abcdef' + i + '"; // line').join('\\n');
    const text = 'Look:\\n\\n\`\`\`js\\n' + code + '\\n\`\`\`\\n\\nDone.';
    const prose = make();
    prose.draw({ text: text.slice(0, 60), growing: true });
    const block = prose.el.querySelector('code');
    const lost = [];
    getSelection().setBaseAndExtent(block.firstChild, 2, block.firstChild, 20);
    const chosen = getSelection().toString();
    for (let at = 60; at < text.length; at += 9) { prose.draw({ text: text.slice(0, at), growing: true }); if (getSelection().toString() !== chosen) lost.push(at); }
    prose.draw({ text });
    const after = getSelection().toString();
    prose.el.querySelector('.md-code-copy').click(); await wait(50);
    return { chosen, after, lost: lost.length, same: prose.el.querySelector('code') === block, copied: copied[0] === code, shown: block.textContent === code, coloured: block.querySelectorAll('span').length > 60, blocks: prose.el.querySelectorAll('.md-code').length };`);
  assert.equal(noise, '');
  assert.ok(result.chosen.length > 5);
  assert.deepEqual({ ...result, chosen: '' }, { chosen: '', after: result.chosen, lost: 0, same: true, copied: true, shown: true, coloured: true, blocks: 1 });
});

page('60,000 letters of thoughts and 30,000 of an answer: every drawing stays under a frame', async () => {
  const { result, noise } = await real(`
    const pieces = {
      text: Array.from({ length: 60 }, (_, i) => '## Part ' + i + '\\n\\nSome **bold** words and \`code\` in a sentence that goes on for a while and names a page [d1 p' + (i % 20 + 1) + '].\\n\\n- one item with [a link](https://a.example/' + i + ')\\n- two\\n\\n| a | b |\\n|---|---|\\n| ' + i + ' | words |\\n\\n\`\`\`python\\ndef f' + i + '(x):\\n    return x * ' + i + '  # comment\\n\`\`\`\\n').join('\\n'),
      table: '| Name | Amount | Page |\\n|---|---:|---|\\n' + Array.from({ length: 700 }, (_, i) => '| Row ' + i + ' with words | $' + i * 7 + ' | [d1 p' + (i % 20 + 1) + '] |').join('\\n'),
      list: Array.from({ length: 700 }, (_, i) => (i + 1) + '. An item with **some** words in it, number ' + i).join('\\n'),
      code: '\`\`\`js\\n' + Array.from({ length: 700 }, (_, i) => 'const value' + i + ' = compute(' + i + '); // words').join('\\n') + '\\n\`\`\`',
      paragraph: 'Words that never end in a line of their own, with **some** weight and a mark [d1 p3] now and then. '.repeat(320),
    };
    const out = {};
    root.classList.add('is-writing');
    const measure = async (name, text, draw) => {
      const times = [];
      const at0 = performance.now();
      for (let at = 0; at < text.length + 60; at += 60) {
        const from = performance.now();
        draw(text.slice(0, at), at < text.length);
        // With the layout: that is what the reader waits for.
        root.lastChild.getBoundingClientRect(); void root.scrollHeight;
        times.push(performance.now() - from);
      }
      times.sort((a, b) => a - b);
      out[name] = { letters: text.length, worst: Math.round(times.at(-1) * 10) / 10, p99: Math.round(times[Math.floor(times.length * 0.99)] * 10) / 10, middle: Math.round(times[Math.floor(times.length / 2)] * 100) / 100, all: Math.round(performance.now() - at0) };
      await frame();
    };
    // Once before, so that loading and warming up is not measured.
    { const warm = make(); for (let at = 0; at < 3000; at += 60) warm.draw({ text: pieces.text.slice(0, at), growing: true, answer: lease, sources, files }); warm.el.remove(); }
    for (const [name, one] of Object.entries(pieces)) {
      let text = one; while (text.length < 30000) text += '\\n' + (name === 'text' ? one : one.split('\\n').slice(name === 'table' ? 2 : 0).join('\\n'));
      text = text.slice(0, 30000);
      const prose = make();
      if (name === 'code') { const short = make(); await measure('coloured code', text.slice(0, 19000) + '\\n\`\`\`', (value, growing) => short.draw({ text: value, growing })); short.el.remove(); }
      await measure(name, text, (value, growing) => prose.draw({ text: value, growing, answer: lease, sources, files }));
      prose.stop(); prose.el.remove();
    }
    const thought = 'The person asks about the lease, so I look at page after page and compare the amounts.\\n';
    for (const [name, text] of [['thoughts', (thought.repeat(4) + '\\n').repeat(200).slice(0, 60000)], ['one long thought', 'One thought without any end of a line, on and on. '.repeat(1300).slice(0, 60000)]]) {
      const plain = createPlain(); root.append(plain.el);
      await measure(name, text, (value) => plain.draw(value));
      if (plain.el.textContent.length < text.length - 2000) out.short = plain.el.textContent.length;
      plain.el.remove();
    }
    return out;`);
  assert.equal(noise, '');
  console.log(Object.entries(result).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join('\n'));
  for (const [name, { worst, p99 }] of Object.entries(result)) {
    assert.ok(p99 < 16, `${name}: ${p99} ms`);
    // Other work on this Mac can take one picture away; twice as long would be ours.
    assert.ok(worst < 32, `${name}: worst ${worst} ms`);
  }
});

page('letters that turn a line around change no site, Arabic begins on the right, and numbers stand at the end of a column', async () => {
  const { result, noise } = await real(`
    await new Promise((done, failed) => { const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/talk-prose.css'; sheet.onload = done; sheet.onerror = failed; document.head.append(sheet); });
    const one = make(); one.draw({ text: 'See [bank\\u202E](https://evil.example/) now' });
    const link = one.el.querySelector('a');
    const site = link.querySelector('.hs-lc-link-site');
    const two = make(); two.draw({ text: '\\u0645\\u0631\\u062D\\u0628\\u0627 lease\\n\\n- \\u0645\\u0631\\u062D\\u0628\\u0627\\n\\nHello\\n\\n    code' });
    const table = '| What | Cost | Note |\\n|---|---:|:-:|\\n| Rent | 1,000 | a |\\n| Water | 20 | b |';
    const three = make(); three.draw({ text: table });
    const four = make(); for (let at = 1; at <= table.length; at += 3) four.draw({ text: table.slice(0, at), growing: true }); four.draw({ text: table });
    const classes = (prose) => [...prose.el.querySelectorAll('tr')].map((row) => [...row.children].map((cell) => cell.className).join('|'));
    return { words: link.textContent, isolated: [getComputedStyle(link).unicodeBidi, getComputedStyle(site).unicodeBidi, getComputedStyle(site).direction],
      sides: [...two.el.children].map((node) => [node.tagName, getComputedStyle(node).direction]), columns: classes(three), grown: classes(four), end: getComputedStyle(three.el.querySelector('td.is-end')).textAlign };`);
  assert.equal(noise, '');
  assert.ok(!/[\u202A-\u202E]/.test(result.words) && result.words.endsWith('(evil.example)'), JSON.stringify(result.words));
  assert.deepEqual(result.isolated, ['isolate', 'isolate', 'ltr']);
  assert.deepEqual(result.sides.slice(0, 3), [['P', 'rtl'], ['UL', 'rtl'], ['P', 'ltr']]);
  assert.deepEqual(result.columns, ['|is-end|is-middle', '|is-end|is-middle', '|is-end|is-middle']);
  assert.deepEqual(result.grown, result.columns);
  assert.equal(result.end, 'end');
});

page('call-outs: a quote that begins with a known word, and nothing else', async () => {
  const { result, noise } = await real(`
    const one = (text) => { const prose = make(); prose.draw({ text, answer: lease, sources, files }); return prose.el; };
    const shape = (text) => [...one(text).children].map((el) => el.className.replace('hs-lc-', '') + '|' + el.getAttribute('role') + '|' + [...el.children].map((child) => child.textContent.trim()).join('|'));
    const grown = make(); const seen = [];
    const text = '> [!IMPORTANT]\\n> Back it up.';
    for (let at = 1; at <= text.length; at += 1) { grown.draw({ text: text.slice(0, at), growing: true }); if (/\\[|!/.test(grown.el.textContent)) seen.push(grown.el.textContent); }
    return {
      five: ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION', 'info', 'Hint', 'DANGER'].map((kind) => shape('> [!' + kind + ']\\n> Words')[0]),
      line: shape('> [!TIP] Words in the head\\n> and below'), odd: shape('> [!NOPE]\\n> a')[0], late: shape('> Words\\n> [!TIP]')[0], proto: shape('> [!constructor]\\n> a')[0], empty: shape('> [!TIP]')[0], bare: shape('[!TIP] Words')[0],
      sign: one('> [!TIP]\\n> x').querySelector('svg').getAttribute('aria-hidden'), spoken: (() => { const prose = make(); prose.draw({ text: '> [!TIP]\\n> Buy **early**.' }); return prose.spoken(); })(), seen };`);
  assert.equal(noise, '');
  assert.deepEqual(result.five, ['is-blue|note|Note|Words', 'is-green|note|Tip|Words', 'is-purple|note|Important|Words', 'is-orange|note|Warning|Words', 'is-red|note|Caution|Words', 'is-blue|note|Note|Words', 'is-green|note|Tip|Words', 'is-red|note|Caution|Words'].map((line) => `call ${line}`));
  assert.deepEqual(result.line, ['call is-green|note|Tip|Words in the headand below']);
  for (const name of ['odd', 'late', 'proto', 'bare']) assert.ok(result[name].startsWith('|null'), `${name}: ${result[name]}`);
  assert.equal(result.empty, 'call is-green|note|Tip|');
  assert.equal(result.sign, 'true');
  assert.deepEqual(result.spoken, ['Tip', 'Buy early.']);
  assert.deepEqual(result.seen, []);
});

page('tables: numbers go to the end of their column, a wide one scrolls in its own frame, the head of a long one stays in sight', async () => {
  const { result, noise } = await real(`
    for (const file of ['page.css', 'talk.css', 'talk-prose.css']) await new Promise((done, failed) => { const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/' + file; sheet.onload = done; sheet.onerror = failed; document.head.append(sheet); });
    root.className = 'hs-lc'; root.style.setProperty('--lc-hang', '15px');
    const box = document.createElement('div'); box.style.cssText = 'position:absolute;left:40px;top:0;width:600px'; root.append(box);
    const sides = (text) => { const prose = make(); prose.draw({ text }); return [...prose.el.querySelector('tbody').rows].at(-1).cells.length && [...prose.el.querySelectorAll('thead th')].map((cell) => cell.className || '-').join(' '); };
    const table = (rows, cells = 3) => '| ' + Array.from({ length: cells }, (_, i) => 'Head ' + i).join(' | ') + ' |\\n|' + '---|'.repeat(cells) + '\\n' + Array.from({ length: rows }, (_, r) => '| ' + Array.from({ length: cells }, (_, i) => 'words ' + r).join(' | ') + ' |').join('\\n');
    const out = { sides: {
      money: sides('| a | b |\\n|---|---|\\n| Rent | $1,200 |\\n| Water | 20.50 € |'), units: sides('| a | b | c | d |\\n|---|---|---|---|\\n| x | 1.6 kg | 15 % | 21 °C |\\n| y | – | 3–5 | 15.6″ |'),
      words: sides('| a | b |\\n|---|---|\\n| x | 12 |\\n| y | twelve |'), first: sides('| a | b |\\n|---|---|\\n| 1 | x |'), said: sides('| a | b | c |\\n|---|:--|--:|\\n| x | 12 | words |'), dates: sides('| a | b |\\n|---|---|\\n| x | 12 May 2027 |'), marks: sides('| a | b |\\n|---|---|\\n| x | 12 [d1 p3] |') } };
    const flips = make(); const lines = '| a | b |\\n|---|---|\\n| x | 12 |\\n| y | twe'.split(/(?<=\\n)/); let grown = ''; out.flips = [];
    for (const line of [...lines, 'lve |\\n', '| z | 3 |\\n']) { grown += line; flips.draw({ text: grown, growing: true }); out.flips.push(flips.el.querySelector('th:last-child')?.className); }
    const wide = make(); box.append(wide.el); wide.draw({ text: table(3, 14) }); await wait(120);
    const frame1 = wide.el.querySelector('.md-table-wrap');
    out.wide = { is: frame1.classList.contains('is-wide'), scrolls: getComputedStyle(frame1).overflowX, tab: frame1.tabIndex, says: frame1.getAttribute('aria-label'), inside: frame1.getBoundingClientRect().right <= box.getBoundingClientRect().right + 15.5 };
    box.style.width = '1700px'; await wait(120); out.fits = [frame1.className, frame1.getAttribute('tabindex'), frame1.getAttribute('aria-label')]; box.style.width = '600px';
    wide.stop(); wide.el.remove();
    const long = make(); box.append(long.el); long.draw({ text: table(80) }); await wait(60);
    root.scrollTop = 900; await frame();
    const head = long.el.querySelector('th'); out.head = Math.round(head.getBoundingClientRect().top - root.getBoundingClientRect().top); out.scrolled = root.scrollTop;
    // What stands behind the head must not shine through it.
    out.solid = getComputedStyle(head).backgroundColor;
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result.sides, { money: '- is-end', units: '- is-end is-end is-end', words: '- -', first: '- -', said: '- - is-end', dates: '- -', marks: '- is-end' });
  assert.deepEqual(result.flips.slice(2), ['is-end', 'is-end', '', ''], 'the first other word ends it, and not before its row is finished');
  assert.deepEqual(result.wide, { is: true, scrolls: 'auto', tab: 0, says: 'Table, wider than the text', inside: true });
  assert.deepEqual(result.fits, ['md-table-wrap', null, null]);
  assert.equal(result.scrolled, 900);
  assert.ok(result.head >= 0 && result.head <= 14, `the head stands at ${result.head}`);
  assert.match(result.solid, /^rgb\(/);
});

page('a chart whose kind stands where "mermaid" belongs is drawn too, also inside a point, and never flickers as code', async () => {
  const { result, noise } = await real(`
    const chart = (edge) => ['\`\`\`xychart-beta', ' title "Bohol, January – typical temperatures (°C)"', ' x-axis [Night low, Day high]', ' y-axis "°C" 20 --> 35', ' bar [23.5, 30]', '\`\`\`'].map((line) => edge + line).join('\\n');
    const text = 'Before\\n\\n' + chart('') + '\\n\\n- point\\n\\n' + chart('  ') + '\\n\\n  more words\\n\\n\`\`\`flowchart TD\\nA[One] --> B[Two]\\n\`\`\`\\n\\nThe end.';
    const prose = make(); const raw = [];
    for (let at = 1; at <= text.length; at += 1) { prose.draw({ text: text.slice(0, at), growing: at < text.length }); if (/axis|23\\.5|-->/.test([...prose.el.querySelectorAll('pre')].map((pre) => pre.textContent).join(' '))) raw.push(prose.el.textContent.slice(-40)); }
    const whole = make(); whole.draw({ text });
    return [prose, whole].map((one) => [...one.el.querySelectorAll('figure')].map((figure) => (figure.classList.contains('is-code') ? 'code' : 'drawn') + ' ' + figure.getAttribute('aria-label'))).concat([raw]);`);
  assert.equal(noise, '');
  const drawn = ['drawn Bohol, January – typical temperatures (°C)', 'drawn Bohol, January – typical temperatures (°C)', 'drawn Flowchart'];
  assert.deepEqual(result, [drawn, drawn, []]);
});

page('figures: a calm frame while the block arrives, one drawing at its end, never made again, and its address is given back', async () => {
  const { result, noise } = await real(`
    const made = []; const gone = [];
    const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
    URL.createObjectURL = (blob) => { const address = create.call(URL, blob); made.push(address); return address; };
    URL.revokeObjectURL = (address) => { gone.push(address); revoke.call(URL, address); };
    const drawing = (r) => '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="' + r + '"/></svg>';
    const text = 'Before\\n\\n\`\`\`svg\\n' + drawing(4) + '\\n\`\`\`\\n\\nMiddle\\n\\n- point\\n\\n  \`\`\`svg\\n  ' + drawing(3) + '\\n  \`\`\`\\n\\n  more words in this point, so that it is drawn again and again\\n\\n\`\`\`mermaid\\npie\\n  "a" : 1\\n  "b" : 2\\n\`\`\`\\n\\nThe end.';
    const prose = make();
    const first = new Set(); const inList = new Set(); const raw = []; let waits = 0; let jumps = 0;
    for (let at = 1; at <= text.length; at += 1) {
      prose.draw({ text: text.slice(0, at), growing: at < text.length });
      const one = prose.el.querySelector(':scope > figure'); if (one) first.add(one);
      const two = prose.el.querySelector('li figure'); if (two) inList.add(two);
      waits += prose.el.querySelectorAll('.is-waiting').length;
      if (/svg|circle|pie/.test(prose.el.textContent)) raw.push(prose.el.textContent.slice(-40));
      if (at % 40 === 0) await frame();
    }
    const out = { first: first.size, inList: inList.size, waits: waits > 100, left: prose.el.querySelectorAll('.is-waiting').length, figures: prose.el.querySelectorAll('figure').length, raw, made: made.length, gone: gone.length };
    // The same text once more, and marks that change: nothing is made again.
    prose.draw({ text, answer: lease, sources, files }); out.again = made.length;
    out.spoken = prose.spoken();
    prose.draw({ text: 'Another text', growing: true }); out.cleared = gone.length;
    prose.draw({ text, growing: false }); prose.stop(); out.stopped = [made.length, gone.length, made.every((address) => gone.includes(address))];
    const code = make(); code.draw({ text: '\`\`\`js\\nconst svg = 1;\\n\`\`\`\\n\\n\`\`\`\\nplain words\\n\`\`\`\\n\\n\`\`\`html\\n<p>x</p>\\n\`\`\`' }); out.code = [code.el.querySelectorAll('figure').length, code.el.querySelectorAll('pre').length];
    const many = make(); many.draw({ text: ('\`\`\`svg\\n' + drawing(1) + '\\n\`\`\`\\n\\n').repeat(200) + '[w3 i1]\\n\\n'.repeat(200), answer: lease, sources, files }); out.many = many.el.querySelectorAll('figure').length; many.stop();
    const cut = make(); cut.draw({ text: '\`\`\`svg\\n' + drawing(2), growing: true }); cut.draw({ text: '\`\`\`svg\\n' + drawing(2) }); out.cut = cut.el.querySelectorAll('figure').length; cut.stop();
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result.raw, [], 'the letters of a figure are not seen while it arrives');
  assert.deepEqual({ first: result.first, inList: result.inList, waits: result.waits, left: result.left, figures: result.figures }, { first: 1, inList: 1, waits: true, left: 0, figures: 3 });
  assert.deepEqual([result.made, result.gone, result.again], [2, 0, 2]);
  assert.equal(result.cleared, 2, 'a cleared text gives back what its drawings hold');
  assert.deepEqual(result.stopped, [4, 4, true]);
  assert.deepEqual(result.code, [0, 3]);
  assert.equal(result.many, 60, 'the same figure two hundred times: sixty are enough, the others stay code');
  assert.equal(result.cut, 1, 'a text that ends in its block still gets its figure');
  assert.deepEqual(result.spoken, ['Before', 'Middle', 'point.', 'more words in this point, so that it is drawn again and again.', 'The end.']);
});

page('pictures: a mark alone in its line shows one that Capiz has stored, everywhere else it is a mark, and an invented one is nothing', async () => {
  const { result, noise } = await real(`
    const shape = (el) => [...el.children].map((node) => node.className.split(' ')[0] + (node.className.startsWith('hs-lc-pics') ? ':' + node.children.length : ':' + node.textContent));
    const one = (text, more = {}) => { const prose = make(more.make); prose.draw({ text, answer: lease, sources, files, ...more }); return prose; };
    const out = {};
    const words = 'Look:\\n\\n[w3 i1]\\n\\nHere [w3 i1] and [d3].\\n\\n[w3 i9]\\n\\n[w3]\\n\\n[w3 i1] [d3]\\n\\n**[w3 i1]**\\n\\nA line\\n[w3 i2]\\nand one more';
    const prose = one(words); await wait(80);
    out.shape = shape(prose.el); out.asked = [...asked];
    const picture = prose.el.querySelector('.hs-lc-pic');
    out.caption = picture.querySelector('figcaption').textContent; out.tags = picture.querySelectorAll('b').length; out.source = picture.querySelector('figcaption .hs-lc-mark')?.className;
    picture.querySelector('figcaption .hs-lc-mark').click(); prose.el.querySelectorAll('p .hs-lc-mark')[0].click(); prose.el.querySelectorAll('p .hs-lc-mark')[1].click(); out.clicks = clicks;
    out.shown = picture.querySelector('img').src === DOT; out.spoken = prose.spoken();
    // It grows: the picture is not asked for again, and not shown before its line is clear.
    asked.length = 0; const grown = make(); const seen = new Set(); let early = 0;
    const text = '[w3 i1]\\n\\nWords that go on [w3 i1] and on.';
    for (let at = 1; at <= text.length; at += 1) { grown.draw({ text: text.slice(0, at), growing: true, answer: lease, sources, files }); const el = grown.el.querySelector('.hs-lc-pic'); if (el) seen.add(el); if (el && at < 9) early += 1; }
    out.grown = [seen.size, asked.length, early];
    // A source comes after its mark; and a temporary chat has none.
    const late = make(); late.draw({ text: 'A\\n\\n[w3 i1]\\n\\nB', growing: true, answer: { given: [], sources: [] }, sources: [], files: [] }); const before = shape(late.el); late.draw({ text: 'A\\n\\n[w3 i1]\\n\\nB', growing: true, answer: lease, sources, files }); out.late = [before, shape(late.el)];
    out.none = shape(one('[w3 i1]', { make: { loadPicture: null } }).el);
    out.gone = await (async () => { const prose = one('[d3]', { make: { loadPicture: async () => { throw new Error('gone'); } } }); await wait(60); return prose.el.querySelector('.hs-lc-pic').className + ' ' + prose.el.textContent; })();
    out.web = await (async () => { const prose = one('[d3]', { make: { loadPicture: async () => 'https://a.example/x.png' } }); await wait(60); return [prose.el.querySelectorAll('img').length, (await demoNet()).asked.length]; })();
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result.shape, [':Look:', 'hs-lc-pics:1', ':Here nyc.example and Floor plan.', ':source not found', ':nyc.example', 'hs-lc-pics:2', ':nyc.example', ':A line', 'hs-lc-pics:1', ':and one more']);
  assert.deepEqual(result.asked, ['w31', 'd3', 'w32'], 'each picture is asked for once');
  assert.equal(result.caption, 'The <b>kitchen</b>nyc.example');
  assert.deepEqual([result.tags, result.source, result.shown], [0, 'hs-lc-mark is-source', true]);
  assert.deepEqual(result.clicks.map(([key]) => key), ['w3', 'w3', 'd3']);
  assert.ok(!/kitchen|Floor/.test(result.spoken.join(' ')), result.spoken.join(' | '));
  assert.deepEqual(result.grown, [1, 1, 0]);
  assert.deepEqual(result.late, [[':A', ':source not found', ':B'], [':A', 'hs-lc-pics:1', ':B']]);
  assert.deepEqual(result.none, [':nyc.example']);
  assert.equal(result.gone, 'hs-lc-pic is-gone hs-lc-aside Floor plan');
  assert.deepEqual(result.web, [0, 0]);
});

page('a question of the person: the same reader, but its marks, tags and figures stay the letters that were typed', async () => {
  const { result, noise } = await real(`
    const prose = make({ own: true });
    prose.draw({ text: 'Is **this** <font color="red">right</font> [d1 p3]?\\n\\n[w3 i1]\\n\\n- one\\n- two\\n\\n\`\`\`mermaid\\npie\\n  "a" : 1\\n\`\`\`\\n\\n> [!TIP]\\n> x\\n\\n<img src=x onerror=alert(1)> [bank](https://bank.example/)', answer: lease, sources, files });
    return { tags: [...prose.el.children].map((el) => el.localName + '.' + el.className + ':' + el.textContent), asked: asked.length, marks: prose.el.querySelectorAll('.hs-lc-mark, figure, mark, font, img').length, own: prose.el.className };`);
  assert.equal(noise, '');
  assert.equal(result.own, 'hs-k-md hs-lc-prose is-own');
  assert.deepEqual(result.tags, ['p.:Is this <font color="red">right</font> [d1 p3]?', 'p.:[w3 i1]', 'ul.:onetwo', 'div.md-code:pie\n  "a" : 1', 'blockquote.:[!TIP]x', 'p.:<img src=x onerror=alert(1)> bank (bank.example)']);
  assert.deepEqual([result.asked, result.marks], [0, 0]);
});

/** Texts that switch their direction all the time, each in its own way: without blanks, with blanks that end no line, only with signs. */
const TURNS = `
const R = '\\u0627';
const SWITCHING = {
  letters: ('a' + R), blanks: 'a ' + R + ' ', digits: '1' + R, hebrew: 'ab\\u05D0\\u05D1', nko: 'a\\u07CA', high: 'a\\u{10A00}', signs: '\\u202Ea\\u202C\\u2067b\\u2069', glued: 'a \\u2060' + R + '\\u00A0', brackets: 'a )' + R + ' )', runs: 'a'.repeat(100) + R.repeat(100), lines: ('a' + R + ' ').repeat(20) + '\\n', endless: R.repeat(500),
};
const NUMBERS = R + ' ' + '1!'.repeat(6000);
const ORDINARY = {
  arabic: '\\u0627\\u0644\\u0633\\u0639\\u0631 1,200 \\u064A\\u0648\\u0631\\u0648 (12%) \\u0641\\u064A Lisbon-Alfama, \\u0627\\u0644\\u0634\\u0647\\u0631 (3/2027). '.repeat(220),
  hebrew: '\\u05E8\\u05D0\\u05D5 https://example.org/a/very/long/address/that-goes-on/and-on/index.html?page=12&view=all#part-3 \\u05D5\\u05D2\\u05DD "iPhone 15 Pro" (128GB). '.repeat(90),
  words: 'house \\u0628\\u064A\\u062A door \\u0628\\u0627\\u0628 water \\u0645\\u0627\\u0621 '.repeat(330),
  dates: Array.from({ length: 300 }, (_, i) => '- 2027-03-' + i + ' \\u0645\\u0648\\u0639\\u062F: 10:30-11:45').join('\\n'),
};
for (const file of ['page.css', 'talk.css', 'talk-prose.css', 'side.css']) await new Promise((done, failed) => { const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/' + file; sheet.onload = done; sheet.onerror = failed; document.head.append(sheet); });
/** How long it takes until it stands on the page. */
const timed = (run) => { const from = performance.now(); run(); void root.scrollHeight; root.lastChild.getBoundingClientRect(); return performance.now() - from; };
`;
page('text that switches its direction all the time never stops the page, and no letter of it is lost', async () => {
  const { result, noise } = await real(`${TURNS}
    const slow = []; const lost = [];
    const note = (name, ms, whole) => { if (ms > 600) slow.push([name, Math.round(ms)]); if (!whole) lost.push(name); };
    const letters = (text) => text.replace(/\\s/g, '');
    const places = { text: (words) => words, heading: (words) => '## ' + words.replaceAll('\\n', ' '), list: (words) => '- one\\n- ' + words.replaceAll('\\n', ' ') + '\\n- 1!2', call: (words) => '> [!TIP]\\n> ' + words.replaceAll('\\n', ' '), link: (words) => '[' + words.replaceAll('\\n', ' ') + '](https://a.example/)', code: (words) => '\`' + words.replaceAll('\\n', ' ') + '\`', cell: (words) => '| x | y |\\n|---|---|\\n| 1!2 | ' + words.replaceAll('\\n', ' ') + ' |' };
    const samples = { ...Object.fromEntries(Object.entries(SWITCHING).map(([name, one]) => [name, one.repeat(Math.ceil(6000 / one.length))])), numbers: NUMBERS.slice(0, 6000) };
    for (const [name, words] of Object.entries(samples)) {
      for (const [place, around] of Object.entries(places)) {
        const prose = make();
        const ms = timed(() => prose.draw({ text: around(words) }));
        note(name + ' in ' + place, ms, place === 'link' || letters(prose.el.textContent).includes(letters(words)));
        prose.stop(); prose.el.remove();
      }
      const own = make({ own: true }); note(name + ' in a question', timed(() => own.draw({ text: words })), letters(own.el.textContent) === letters(words)); own.el.remove();
      const plain = createPlain(); root.append(plain.el); note(name + ' in a thought', timed(() => plain.draw(words)), plain.el.textContent === words.replaceAll('\\n', '')); plain.el.remove();
    }
    // Every letter an element of its own; and the first letter from the right comes last and turns all that stands before it.
    const tags = make(); note('tags', timed(() => tags.draw({ text: ('<u>a</u><kbd>' + R + '</kbd>').repeat(2000) })), tags.el.textContent.length === 4000); tags.el.remove();
    const late = make(); note('late', timed(() => { late.draw({ text: '- ' + '1!'.repeat(4000) + '\\n- x', growing: true }); late.draw({ text: '- ' + '1!'.repeat(4000) + '\\n- ' + R + '\\n- ' + '1!'.repeat(4000) }); }), late.el.textContent.length === 16001); late.el.remove();
    return { slow, lost };`);
  assert.equal(noise, '');
  assert.deepEqual(result, { slow: [], lost: [] });
});

page('such a text arrives in small steps without a long pause, and looks as it does when it is drawn at once', async () => {
  const { result, noise } = await real(`${TURNS}
    root.classList.add('is-writing');
    const out = {};
    for (const [name, one] of Object.entries({ letters: SWITCHING.letters, blanks: SWITCHING.blanks, runs: SWITCHING.runs })) {
      const words = 'Some words. ' + one.repeat(Math.ceil(6000 / one.length));
      for (const kind of ['answer', 'thought']) {
        const [prose, whole] = kind === 'answer' ? [make(), make()] : [createPlain(), createPlain()].map((plain) => { root.append(plain.el); return plain; });
        const draw = (it, text, growing) => (kind === 'answer' ? it.draw({ text, growing }) : it.draw(text));
        let worst = 0;
        for (let at = 200; at < words.length; at += 200) { worst = Math.max(worst, timed(() => draw(prose, words.slice(0, at), true))); await frame(); }
        draw(prose, words, false); draw(whole, words, false);
        const seen = [prose, whole].map((it) => kind === 'answer' ? it.el.innerHTML : it.el.textContent);
        out[name + ' ' + kind] = { quick: worst < 150 || Math.round(worst), same: seen[0] === seen[1], height: Math.abs(prose.el.offsetHeight - whole.el.offsetHeight) < 60 };
        prose.el.remove(); whole.el.remove();
      }
    }
    return out;`);
  assert.equal(noise, '');
  for (const [name, one] of Object.entries(result)) assert.deepEqual(one, { quick: true, same: true, height: true }, name);
});

page('ordinary Arabic and Hebrew, with numbers, addresses and Latin words, stays exactly as it is', async () => {
  const { result, noise } = await real(`${TURNS}
    const { createEase } = await import('/web/studio/pages/local-chat/rich/turns.mjs');
    return Object.entries(ORDINARY).map(([name, text]) => {
      const prose = make(); const ms = timed(() => prose.draw({ text }));
      const plain = createPlain(); plain.draw(text);
      const page = document.createElement('div'); page.append(text); createEase()(page);
      return [name, text.length > 9000, ms < 200 || ms, prose.el.querySelectorAll('wbr, div, [style]').length, plain.el.querySelectorAll('wbr, div, [style]').length, page.childNodes.length];
    });`);
  assert.equal(noise, '');
  assert.deepEqual(result, ['arabic', 'hebrew', 'words', 'dates'].map((name) => [name, true, true, 0, 0, 1]));
});

page('a whole file of ordinary Arabic does not stop the page either, and a long line of it ends only at a blank', async () => {
  const { result, noise } = await real(`${TURNS}
    const { createEase } = await import('/web/studio/pages/local-chat/rich/turns.mjs');
    return ['', '\\n'].map((end) => {
      const text = (ORDINARY.arabic.slice(0, 300).replace(/\\S*$/, '') + end).repeat(700).slice(0, 200000);
      const box = document.createElement('div'); box.dir = 'auto'; box.style.whiteSpace = 'pre-wrap';
      const ms = timed(() => { box.append(text); root.append(box); createEase()(box); });
      const parts = [...box.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data);
      const out = [ms < 1200 || Math.round(ms), box.textContent === text, parts.length > 5, parts.slice(0, -1).every((part) => part.endsWith(end || ' ')), box.querySelectorAll('wbr').length];
      box.remove(); return out;
    });`);
  assert.equal(noise, '');
  assert.deepEqual(result, [[true, true, true, true, 0], [true, true, true, true, 0]]);
});

page('the slip and the panel show the whole text of such a page at once, with its passage', async () => {
  const { result, noise } = await real(`${TURNS}
    const kit = demo.kit; const { h } = kit;
    const { createSlip } = await import('/web/studio/pages/local-chat/talk-slip.mjs');
    const { create } = await import('/web/studio/pages/local-chat/side.mjs');
    const source = { n: 3, url: 'https://www.nyc.example/', site: 'nyc.example', title: 'x', read: true };
    const mark = { kind: 'source', key: 'w3', n: 3, source };
    const out = {};
    for (const [name, one] of Object.entries({ letters: SWITCHING.letters, blanks: SWITCHING.blanks, runs: SWITCHING.runs, lines: SWITCHING.lines })) {
      const text = one.repeat(Math.ceil(12000 / one.length));
      const act = { webPage: async () => ({ text, passage: [700, 90], cut: false }), link: async () => {} };
      const line = h('button', { text: 'mark' }); const holder = h('div', null, line); root.append(holder);
      const slip = createSlip({ h, t, kit, act, go: () => {}, small: false }, { icon: (...of) => kit.icon(...of), known: () => 'internal', ask: (value) => value }, { keep: (run) => run(), show() {} });
      slip.show(mark, { near: 'x', line, put: (el) => holder.append(el), chat: 'c' });
      await wait(30);
      const all = timed(() => holder.querySelector('.hs-lc-slip-all').click());
      const given = holder.querySelector('.hs-lc-given');
      const side = create({ kit, h, t, go: () => {}, act, engine: { state: { open: { id: 'c', files: [], sources: [source], messages: [], source: () => source, file: () => null } } } });
      root.append(side.el);
      const from = performance.now(); side.show({ mark }); await wait(0); void root.scrollHeight; const panel = performance.now() - from;
      out[name] = { all: all < 600 || Math.round(all), panel: panel < 600 || Math.round(panel), text: [given, side.el.querySelector('.hs-lc-side-text')].map((el) => el?.textContent === text), marks: [given, side.el].map((el) => el.querySelector('mark')?.textContent === text.slice(700, 790)) };
      holder.remove(); side.el.remove();
    }
    return out;`);
  assert.equal(noise, '');
  for (const [name, one] of Object.entries(result)) assert.deepEqual(one, { all: true, panel: true, text: [true, true], marks: [true, true] }, name);
});

page('the numbers of a list: one from 0 begins with 0, "1. 1. 1." counts on, and one that begins again is a new one', async () => {
  const { result, noise } = await real(`
    const lists = (el) => [...el.querySelectorAll('ol')].map((list) => list.start + ': ' + [...list.children].map((item) => item.firstChild.textContent.trim()).join(' '));
    const out = {};
    for (const [name, text] of Object.entries({ zero: '0. a\\n1. b', ones: '1. a\\n1. b\\n1. c', blank: '1. a\\n\\n1. b\\n\\n   more\\n\\n1. c', sevens: '7. a\\n7. b\\n8. c', inner: '1. a\\n   1. x\\n   1. y\\n1. b', again: '1. a\\n2. b\\n\\n1. c\\n2. d', words: '1. a\\n\\ntext\\n\\n1. b', other: '1. a\\n1) b' })) {
      const whole = make(); whole.draw({ text });
      const grown = make(); for (let at = 1; at < text.length; at += 1) grown.draw({ text: text.slice(0, at), growing: true }); grown.draw({ text });
      out[name] = [lists(whole.el), whole.el.innerHTML === grown.el.innerHTML]; whole.el.remove(); grown.el.remove();
    }
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result, {
    zero: [['0: a b'], true], ones: [['1: a b c'], true], blank: [['1: a b c'], true], sevens: [['7: a b c'], true], inner: [['1: a b', '1: x y'], true],
    again: [['1: a b', '1: c d'], true], words: [['1: a', '1: b'], true], other: [['1: a b'], true],
  });
});

page('thousands of tiny code blocks: the first 300 have colours and a button, the others are plain, and the page does not stand still', async () => {
  const { result, noise } = await real(`
    const all = {};
    for (const [name, text] of Object.entries({ alone: '\`\`\`\\na\\n\`\`\`\\n'.repeat(5700), points: '- \`\`\`js\\n  let a = 1;\\n  \`\`\`\\n'.repeat(1500) })) {
      const prose = make(); const from = performance.now(); prose.draw({ text }); const ms = performance.now() - from;
      const pres = [...prose.el.querySelectorAll('pre')];
      all[name] = { quick: ms < 1000 || Math.round(ms), blocks: pres.length, buttons: prose.el.querySelectorAll('.md-code-copy').length, coloured: prose.el.querySelectorAll('.hljs').length, first: Boolean(pres[299].closest('.md-code')), next: Boolean(pres[300].closest('.md-code')), words: pres.at(-1).textContent.trim() };
      prose.el.remove();
    }
    const text = '\`\`\`js\\nlet a = 1;\\n\`\`\`\\n- x\\n  \`\`\`js\\n  let b = 2;\\n  \`\`\`\\n\\n'.repeat(160);
    const whole = make(); whole.draw({ text }); const grown = make(); for (let at = 40; at < text.length; at += 40) grown.draw({ text: text.slice(0, at), growing: true }); grown.draw({ text });
    return { ...all, same: whole.el.innerHTML === grown.el.innerHTML };`);
  assert.equal(noise, '');
  assert.deepEqual(result, {
    alone: { quick: true, blocks: 5700, buttons: 300, coloured: 0, first: true, next: false, words: 'a' },
    points: { quick: true, blocks: 1500, buttons: 300, coloured: 300, first: true, next: false, words: 'let a = 1;' }, same: true,
  });
});

page('the signs of a calculation stay, also in lists, tables and aloud, and words between stars are still emphasized', async () => {
  const { result, noise } = await real(`
    const of = (text) => { const prose = make(); prose.draw({ text }); const said = [prose.el.textContent.trim(), [...prose.el.querySelectorAll('em')].map((node) => node.textContent)]; prose.el.remove(); return said; };
    const plain = ['5 * 6 * 7 = 210', 'Area = 3 * 4 * 2 = 24 cm', '2 * 3 = 6 and 4 * 5 = 20', '12 * 30 = 360, and 360 * 2 = 720', '5 _ 6 _ 7', '5*6*7', 'a\\u00A0* b *\\u00A0c'].filter((text) => { const [words, em] = of(text); return words !== text || em.length; });
    const list = make(); list.draw({ text: '- 5 * 6 * 7\\n- 1 * 2 * 3\\n\\n| x | y |\\n|---|---|\\n| 2 * 3 * 4 | 1 |\\n\\na * b\\nc * d' });
    return { plain, list: [...list.el.querySelectorAll('li, td, p')].map((node) => node.innerText.trim()), spoken: list.spoken().join(' ').includes('5 * 6 * 7'),
      em: ['*Why?*', 'an *italic word* here', '_so_ and *so*', 'over *two\\nlines*.', '*<font color="red">d</font>*', '_<u>d</u>_', '*a*, *b* and *c*'].map((text) => of(text)[1]), strong: ['**Note: **text', '** note:** text'].map((text) => { const prose = make(); prose.draw({ text }); return prose.el.querySelector('strong')?.textContent; }) };`);
  assert.equal(noise, '');
  assert.deepEqual(result, {
    plain: [], list: ['5 * 6 * 7', '1 * 2 * 3', '2 * 3 * 4', '1', 'a * b\nc * d'], spoken: true,
    em: [['Why?'], ['italic word'], ['so', 'so'], ['two\nlines'].map((words) => words.replace('\n', '')), ['d'], ['d'], ['a', 'b', 'c']], strong: ['Note: ', ' note:'],
  });
});

page('an address in angle brackets, in bold, in quotation marks or in a cell opens the page that was written', async () => {
  const { result, noise } = await real(`
    const page = 'https://example.com/page';
    const of = (text) => { const prose = make(); prose.draw({ text }); const links = [...prose.el.querySelectorAll('a.hs-lc-link')].map((link) => link.title); const said = [links.join(' '), prose.el.textContent.trim()]; prose.el.remove(); return said; };
    const forms = ['<' + page + '>', 'See <' + page + '>.', '**' + page + '**', '**Source: ' + page + '**', '"' + page + '"', '__' + page + '__', '~~' + page + '~~', '*' + page + '*', '\\u201C' + page + '\\u201D', '\\u2018' + page + '\\u2019', '\\u00AB' + page + '\\u00BB', '- <' + page + '>', '| a | b |\\n|---|---|\\n| **' + page + '** | 1 |', '| a | b |\\n|---|---|\\n| <' + page + '> | 1 |', '(' + page + ')', '[words](' + page + ')', page + '.', page + ', and'];
    return { wrong: forms.map((text) => [text, ...of(text)]).filter(([, link]) => link !== page), shown: forms.slice(0, 3).map((text) => of(text)[1]),
      long: ['<https://example.com/a?b=1&c=2>', 'https://example.com/a?q=a&lt=3', 'https://example.com/a_b_c', "<https://example.com/it's>", 'https://a.example/x_(y)', '<https://a.example/1> and <https://a.example/2>', 'a < b and https://a.example/ > c', 'https://a.example/x**y**z'].map((text) => of(text)[0]) };`);
  assert.equal(noise, '');
  assert.deepEqual(result, {
    wrong: [], shown: ['https://example.com/page', 'See https://example.com/page.', 'https://example.com/page'],
    long: ['https://example.com/a?b=1&c=2', 'https://example.com/a?q=a&lt=3', 'https://example.com/a_b_c', "https://example.com/it's", 'https://a.example/x_(y)', 'https://a.example/1 https://a.example/2', 'https://a.example/', 'https://a.example/x'],
  });
});
