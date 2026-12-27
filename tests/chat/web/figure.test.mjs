// The frame of figures and pictures (rich/figure.mjs, rich/picture.mjs, rich/figure.css): which blocks are figures (pure), and in the real WebKit
// every kind in its frame, what nobody can draw, Enlarge, Code, sizes, addresses that are given back, and the seven colours in every theme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isFigure, wholeOf } from '../../../Capiz/Web/studio/pages/local-chat/rich/figure.mjs';
import { build, play, skip } from './tool.mjs';

test('blocks that are figures, and all others stay code', () => {
  const cases = [
    ['mermaid', 'flowchart TD\nA-->B', 'diagram'], ['Mermaid title="x"', 'nonsense', 'diagram'], ['mermaid', '', 'diagram'], ['mmd', 'pie\n"a": 1', 'diagram'], ['{mermaid}', 'x', 'diagram'], ['{.mermaid}', 'x', null],
    ['svg', '<svg viewBox="0 0 1 1"/>', 'drawing'], ['svg', 'still nothing', 'drawing'], ['mermaid', '<svg></svg>', 'drawing'], ['', '<svg xmlns="x">', 'drawing'], ['html', '  \n<svg width="1">', 'drawing'], ['XML', '<?xml version="1.0"?>\n<!-- a -->\n<!DOCTYPE svg PUBLIC "x">\n<SVG>', 'drawing'], ['image/svg+xml', '<svg/>', 'drawing'],
    ['html', '<div><svg></svg></div>', null], ['html', '<svgs>', null], ['js', '<svg></svg>', null], ['jsx', '<svg></svg>', null], ['html', '<sv', null], ['', '<!-- never closed <svg>', null], ['xml', '<?xml <svg', null],
    ['', 'flowchart TD\nA-->B', 'diagram'], ['', 'graph LR\nA-->B', 'diagram'], ['', '\n\n  sequenceDiagram\nA->>B: x', 'diagram'], ['', 'pie title Pets\n"a": 1', 'diagram'], ['', 'xychart-beta horizontal\nbar [1]', 'diagram'], ['', '---\ntitle: x\n---\nmindmap\n  a', 'diagram'], ['', 'stateDiagram-v2\n[*] --> A', 'diagram'],
    // A growing block is no figure before its first line is complete, and a text that only begins like one never is.
    ['', 'pie', null], ['', 'graph', null], ['', 'graph theory is\nnice', null], ['', 'pie is good\nfor you', null], ['', 'timeline of events\n1 a', null], ['text', 'pie\n"a": 1', null], ['python', 'mindmap\n', null], ['', 'mindmap.py\nx', null], [undefined, 'const a = 1;\n', null], ['', '', null],
  ];
  // The kind where "mermaid" belongs, as Qwen writes it.
  const chart = 'x-axis [a, b]\nbar [1, 2]';
  cases.push(['xychart-beta', chart, 'diagram'], ['XYChart-beta', '', 'diagram'], ['flowchart TD', 'A-->B', 'diagram'], ['graph LR', 'A-->B', 'diagram'], ['mermaid xychart-beta', chart, 'diagram'], ['pie title Pets', '"a": 1', 'diagram'], ['gantt', '', 'diagram'],
    ['graph', 'A-->B', null], ['graphql', 'type A', null], ['timeline.py', 'x', null], ['pie chart in words', 'x', null], ['a gantt', 'x', null], ['flowchart TD; rm', 'x', null], ['classDiagram', 'A <|-- B', null]);
  for (const [info, text, wanted] of [['xychart-beta', chart, `xychart-beta\n${chart}`], ['flowchart LR', 'A-->B', 'flowchart LR\nA-->B'], ['mermaid pie title Pets', '"a": 1', 'pie title Pets\n"a": 1'], ['timeline', 'title x\n2020 : a', 'timeline\ntitle x\n2020 : a'],
    ['flowchart', 'flowchart LR\nA-->B', 'flowchart LR\nA-->B'], ['xychart-beta', `\n  xychart-beta\n${chart}`, `\n  xychart-beta\n${chart}`], ['mermaid', 'pie\n"a": 1', 'pie\n"a": 1'], ['', 'pie\n"a": 1', 'pie\n"a": 1'], ['pie', '<svg></svg>', '<svg></svg>'], [undefined, 'x', 'x']]) assert.equal(wholeOf(info, text), wanted, JSON.stringify([info, text]));
  for (const [info, text, wanted] of cases) assert.equal(isFigure(info, text), wanted, JSON.stringify([info, text]));
  const from = performance.now();
  for (const text of ['<!--'.repeat(50000), '<?'.repeat(100000), '<!---->'.repeat(30000), ' '.repeat(200000), '\n'.repeat(200000), '%%{'.repeat(60000), `---\n${'a: b\n'.repeat(40000)}`]) for (const info of ['', 'html', 'mermaid']) isFigure(info, text);
  assert.ok(performance.now() - from < 300, `${performance.now() - from} ms for texts made to be slow`);
});

// ==================== the real page ====================

await build();
const page = (name, fn) => test(name, { skip }, fn);
const HEAD = `
await Promise.all(['page.css', 'talk.css', 'talk-prose.css', 'rich/figure.css'].map((file) => new Promise((done, failed) => { const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/web/studio/pages/local-chat/' + file, onload: done, onerror: failed }); document.head.append(link); })));
const NAMES = ['figure', 'picture', 'drawing', 'chart', 'pie', 'flow', 'mindmap', 'sequence', 'timeline', 'gantt'];
const all = Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, await import('/web/studio/pages/local-chat/rich/' + name + '.mjs')])));
const { createFigure, isFigure, waiting } = all.figure;
const { createPicture } = all.picture;
const { formatMessage } = await import('/web/lib/i18n.mjs');
const rich = (await import('/tests/rich.mjs')).default;
const texts = Object.assign({}, ...NAMES.map((name) => all[name].STRINGS ?? {}));
const t = (key, values = {}) => { if (!Object.hasOwn(texts, key)) console.error('no text', key); return formatMessage(texts[key] ?? key, values, 'en'); };
const copied = [];
const made = []; const back = [];
const [create, revoke] = [URL.createObjectURL, URL.revokeObjectURL];
URL.createObjectURL = (blob) => { const address = create.call(URL, blob); made.push(address); return address; };
URL.revokeObjectURL = (address) => { back.push(address); revoke.call(URL, address); };
const cover = document.createElement('div'); cover.className = 'hs-lc hs-ui'; cover.style.cssText = 'position:fixed;inset:0;z-index:99;display:block;overflow:auto;background:var(--hermes-app-bg)'; document.body.append(cover);
const root = document.createElement('div'); root.className = 'hs-lc-prose hs-k-md'; root.style.cssText = 'width:650px;margin:20px auto;font-size:15px'; cover.append(root);
const show = (source, kind = isFigure('mermaid', source)) => { const figure = createFigure({ t, copyText: async (text) => { copied.push(text); } }, { source, kind }); root.append(figure.el); return figure; };
const tools = (figure) => [...figure.el.querySelectorAll('.hs-lc-fig-top .hs-lc-fig-tool')];
const blocks = [...rich.matchAll(/\`\`\`(\\w+)\\n([\\s\\S]*?)\`\`\`/g)].map(([, info, text]) => [isFigure(info, text), text]).filter(([kind]) => kind);
const BAG = '<svg viewBox="0 0 400 300"><title>A bag</title><rect x="5" y="5" width="390" height="290" fill="none" stroke="#333"/><text x="9" y="50">Side pocket</text></svg>';
const FLOW = 'flowchart TD\\n  A[One] --> B[Two]\\n  B --> C[Three]';
`;
const real = (script, scene = 'start,bare', size) => play(scene, HEAD + script, size);

page('every kind of the sample answer stands in its frame, with a name, its words for VoiceOver, and nothing outside', async () => {
  const { result, noise } = await real(`
    const out = [];
    for (const width of [650, 320]) {
      root.style.width = width + 'px'; root.replaceChildren();
      const figures = blocks.map(([kind, text]) => show(text, kind)); await wait(250);
      for (const figure of figures) {
        const { el } = figure; const box = el.getBoundingClientRect(); const stage = el.querySelector('.hs-lc-fig-stage'); const picture = stage?.querySelector('svg, img');
        out.push([width, el.classList.contains('is-code') ? 'code' : 'figure', el.getAttribute('aria-label'), el.querySelectorAll('.hs-lc-fig-stage + ul > li').length, tools(figure).length, !picture || picture.getBoundingClientRect().right <= box.right + 1 || getComputedStyle(stage).overflowX === 'auto', !picture || picture.getAttribute('aria-hidden')]);
        figure.stop();
      }
    }
    return { out, open: made.length - back.length };`);
  assert.equal(noise, '');
  assert.equal(result.open, 0, 'every address was given back');
  assert.equal(result.out.length, 20);
  assert.equal(result.out.filter(([, how]) => how === 'code').length, 2, 'only the floor plan is code');
  const figures = result.out.filter(([, how]) => how === 'figure');
  assert.deepEqual(figures.slice(0, 9).map(([, , name]) => name).sort(), ['Flowchart', 'Four days, 620 euros', 'Lisbon in five dates', 'Mind map', 'Sequence diagram', 'States', 'Two laptops in a bag', 'Until you leave', 'Warmest hour of the day in Lisbon']);
  for (const [width, , name, says, buttons, inside, hidden] of figures) assert.ok(says > 0 && buttons === 2 && inside && hidden === 'true', JSON.stringify([width, name, says, buttons, inside, hidden]));
});

page('what nobody can draw is its own text with one quiet line, and what is too slow becomes that too', async () => {
  const { result, noise } = await real(`
    const odd = ['classDiagram\\n A <|-- B', '', 'pie', 'floorplan\\n  <img src=x onerror=alert(1)>', 'x'.repeat(300000)].map((text) => show(text, 'diagram')).concat(['<svg>', 'nothing'].map((text) => show(text, 'drawing')));
    const heavy = show('<svg viewBox="0 0 600 600"><radialGradient id="g"><stop offset="0"/><stop offset="1" stop-color="red"/></radialGradient>' + '<rect width="600" height="600" fill="url(#g)"/>'.repeat(3300) + '</svg>', 'drawing');
    const before = heavy.el.classList.contains('is-code'); await wait(1200);
    return { all: [...odd, heavy].map(({ el }) => [el.classList.contains('is-code'), el.querySelector('.hs-lc-fig-cant')?.textContent, el.querySelectorAll('button').length, el.querySelectorAll('img').length]), before, words: odd[3].el.querySelector('code').textContent, open: made.length - back.length };`);
  assert.equal(noise, '');
  for (const one of result.all) assert.deepEqual(one, [true, "Capiz can't draw this one.", 1, 0]);
  assert.deepEqual([result.before, result.open], [false, 0]);
  assert.equal(result.words, 'floorplan\n  <img src=x onerror=alert(1)>');
});

page('Enlarge: over the page, with its own keys, Escape goes back to the button and nothing of it reaches the page', async () => {
  const { result, noise } = await real(`
    const seen = []; document.addEventListener('keydown', (event) => seen.push(event.key));
    const figure = show(FLOW); await wait(100);
    const [button] = tools(figure); button.focus(); await demoPress('Enter'); await wait(250);
    const box = document.querySelector('dialog'); const percent = () => parseInt(box.querySelector('.hs-lc-big-percent').textContent, 10); const width = () => box.querySelector('.hs-lc-big-in > *').getBoundingClientRect().width;
    seen.length = 0;
    const out = { modal: box.matches(':modal'), name: box.getAttribute('aria-label'), picture: box.querySelector('svg[role="img"]')?.getAttribute('aria-label'), fit: percent(), top: box.getBoundingClientRect().top, wide: width() };
    await demoPress('=', '='); out.larger = [percent(), width()]; const room = box.querySelector('.hs-lc-big-room'); await demoPress('='); out.scrolls = [room.scrollHeight - room.clientHeight, room.scrollTop]; await demoPress('-');
    await demoPress('-'); out.smaller = percent(); await demoPress('0'); out.again = percent();
    // Pinching, as WebKit tells it: it grows by what the fingers say.
    const pinch = (kind, scale) => { const event = new Event(kind, { bubbles: true, cancelable: true }); Object.assign(event, { scale, clientX: 400, clientY: 300 }); room.dispatchEvent(event); return event.defaultPrevented; };
    out.taken = pinch('gesturestart', 1) && pinch('gesturechange', 1.5); out.pinched = percent() / out.fit; pinch('gesturechange', 900); out.most = percent(); pinch('gesturechange', 0.0001); out.least = percent();
    await demoPress('Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab'); out.inside = box.contains(document.activeElement);
    room.focus(); await demoPress('Escape'); await wait(60);
    Object.assign(out, { gone: !document.querySelector('dialog'), focus: document.activeElement === button, seen });
    button.click(); figure.stop(); out.stopped = !document.querySelector('dialog');
    // A tall one is never shown smaller than on the page: it begins at its top.
    const tall = show('flowchart TD\\n' + Array.from({ length: 14 }, (_, i) => 'N' + i + ' --> N' + (i + 1)).join('\\n')); await wait(80); tools(tall)[0].click(); await wait(80);
    const place = document.querySelector('.hs-lc-big-room'); out.tall = [parseInt(document.querySelector('.hs-lc-big-percent').textContent, 10), place.scrollTop, place.scrollHeight > place.clientHeight]; document.querySelector('.hs-lc-big-percent').click(); out.whole = place.scrollHeight <= place.clientHeight + 1; tall.stop();
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual([result.modal, result.name, result.gone, result.focus, result.stopped, result.inside, result.taken], [true, 'Flowchart', true, true, true, true, true]);
  assert.ok(result.scrolls[0] > 40 && Math.abs(result.scrolls[1] - result.scrolls[0] / 2) < 4, `larger than the window it scrolls, and its middle stays in the middle: ${result.scrolls}`);
  assert.deepEqual([result.tall, result.whole], [[100, 0, true], true]);
  assert.match(result.picture, /^Flowchart\. .*One.*Two/);
  assert.deepEqual(result.seen, []);
  assert.ok(result.top >= 40, 'the window buttons of the Mac stay free');
  assert.ok(result.fit > 100 && result.fit <= 200, String(result.fit));
  assert.ok(result.larger[0] > result.fit * 1.5 && Math.abs(result.larger[1] / result.wide - result.larger[0] / result.fit) < 0.03, JSON.stringify(result));
  assert.ok(result.smaller < result.larger[0] && result.again === result.fit && Math.abs(result.pinched - 1.5) < 0.02 && result.most === 800 && result.least >= 5 && result.least <= 25, JSON.stringify(result));
});

page('Code shows the text of the block and back, copies it, and the page puts no second button on it', async () => {
  const { result, noise } = await real(`
    const { enhanceMarkdownCodeBlocks } = await import('/web/lib/markdown-code-copy.mjs').catch(() => ({}));
    const figure = show(BAG, 'drawing'); await wait(100);
    const [large, button] = tools(figure); const stage = figure.el.querySelector('.hs-lc-fig-stage'); const seen = (el) => el.getClientRects().length > 0;
    const out = { first: [seen(stage), button.getAttribute('aria-pressed')] };
    button.click(); enhanceMarkdownCodeBlocks?.(root);
    const code = figure.el.querySelector('.hs-lc-fig-code'); out.second = [seen(stage), seen(large), button.getAttribute('aria-pressed'), code.textContent === BAG]; out.buttons = code.parentNode.querySelectorAll('.hs-lc-fig-code button, .md-code button').length;
    out.look = [getComputedStyle(code.querySelector('code')).whiteSpace, getComputedStyle(code.querySelector('pre')).backgroundColor !== 'rgba(0, 0, 0, 0)'];
    code.querySelector('button').click(); await wait(30); out.said = code.querySelector('button').getAttribute('aria-label'); out.copied = copied[0] === BAG;
    button.click(); out.third = [seen(stage), seen(code), button.getAttribute('aria-pressed')];
    figure.stop();
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result, { first: [true, 'false'], second: [false, false, 'true', true], buttons: 1, look: ['pre', true], said: 'Copied', copied: true, third: [true, false, 'false'] });
});

page('a figure is drawn again when its place or the size of the letters changes a lot, not at every pixel', async () => {
  const { result, noise } = await real(`
    const many = 'xychart-beta\\nx-axis [Jan, Feb, Mar, Apr, May, Jun, Jul, Aug, Sep, Oct]\\nbar [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]\\nline [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]';
    const figure = show(many); await wait(120);
    const now = () => figure.el.querySelector('.hs-lc-fig-stage > svg'); const wide = () => now().getBoundingClientRect().width; const letter = () => { const text = now().querySelector('text'); return parseFloat(text.getAttribute('font-size')) * wide() / now().viewBox.baseVal.width; };
    const out = { first: [wide(), letter()] };
    let el = now(); for (let i = 0; i < 6; i += 1) { root.style.width = 650 - i * 8 + 'px'; await wait(30); } out.same = now() === el; out.fits = wide() <= figure.el.clientWidth;
    root.style.width = '400px'; await wait(60); out.narrow = [now() !== el, wide(), letter()];
    el = now(); root.style.fontSize = '20px'; await wait(20); root.style.width = '640px'; await wait(60); out.large = [now() !== el, wide(), letter()];
    root.style.fontSize = '12px'; root.style.width = '641px'; await wait(60); out.small = letter();
    // A drawing by somebody else keeps its shape and only gets smaller.
    const bag = show(BAG, 'drawing'); await wait(120); const img = bag.el.querySelector('img'); const ratio = () => { const box = img.getBoundingClientRect(); return [Math.round(box.width), Math.round(box.width / box.height * 100)]; };
    out.bag = ratio(); root.style.width = '300px'; await wait(80); out.bagNarrow = ratio(); out.bagSame = bag.el.querySelector('img') === img;
    // What is far too wide scrolls in its own frame.
    const long = show('flowchart LR\\n' + Array.from({ length: 14 }, (_, i) => 'N' + i + '[Station number ' + i + '] --> N' + (i + 1)).join('\\n')); await wait(100); out.page = document.scrollingElement.scrollWidth <= innerWidth && cover.scrollWidth <= cover.clientWidth;
    out.waiting = (() => { const el = waiting({ t }); root.append(el); return [el.offsetHeight, el.textContent]; })();
    figure.stop(); bag.stop(); long.stop();
    return out;`);
  assert.equal(noise, '');
  assert.ok(result.first[0] > 560 && result.first[0] <= 622 && Math.abs(result.first[1] - 11.5) < 0.3, JSON.stringify(result.first));
  assert.ok(result.same && result.fits, 'a few pixels redraw nothing');
  assert.ok(result.narrow[0] && result.narrow[1] <= 372 && Math.abs(result.narrow[2] - 11.5) < 0.3, JSON.stringify(result.narrow));
  assert.ok(result.large[0] && result.large[1] <= 612 && Math.abs(result.large[2] - 11.5 * 20 / 15) < 0.4, JSON.stringify(result.large));
  assert.ok(Math.abs(result.small - 11.5 * 12 / 15) < 0.3, String(result.small));
  assert.deepEqual([result.bag, result.bagNarrow[1], result.bagSame, result.page, result.waiting], [[400, 133], 133, true, true, [180, 'Drawing…']]);
  assert.ok(result.bagNarrow[0] < 270);
});

// Once as in Capiz and once without the policy of the page: then only these files stand in the way.
for (const scene of ['start,bare', 'start,bare,nopolicy']) page(`a hostile diagram, drawing or picture asks the network for nothing and runs nothing (${scene})`, async () => {
  const { result, noise } = await real(`
    window.ran = 0; const { base } = await demoNet(); const tag = '<img src=' + base + '/a onerror=window.ran++><script>window.ran++<\\/script>';
    const heads = ['flowchart TD\\nclick A "' + base + '/click"\\nclick A href "javascript:window.ran++"\\nstyle A fill:url(' + base + '/s)\\nclassDef x fill:url(' + base + '/c)\\nA["' + tag + '"]:::x -->|' + tag + '| B["![x](' + base + '/m)"]', 'mindmap\\n  root((' + tag + '))\\n    ' + tag, 'sequenceDiagram\\nparticipant A as ' + tag + '\\nlink A: x @ ' + base + '/l\\nA->>B: ' + tag, 'timeline\\ntitle ' + tag + '\\n2020 : ' + tag,
      'gantt\\ntitle ' + tag + '\\ndateFormat YYYY-MM-DD\\nsection ' + tag + '\\n' + 'Work : a1, 2026-01-01, 3d\\nclick a1 href "' + base + '/g"', 'pie title ' + tag + '\\n"' + tag.replaceAll('"', '') + '" : 5', 'xychart-beta\\ntitle "' + tag.replaceAll('"', '') + '"\\nx-axis ["' + tag.replaceAll('"', '') + '", b]\\nbar [1, 2]', "%%{init: {'themeCSS': '@import url(" + base + "/i)', 'securityLevel': 'loose'}}%%\\nflowchart TD\\nA --> B"];
    const figures = heads.map((text) => show(text, 'diagram')); figures.push(show('<svg viewBox="0 0 9 9"><image href="' + base + '/i"/><script>window.ran++<\\/script><rect width="9" height="9" onload="window.ran++"/></svg>', 'drawing'));
    for (const address of [base + '/p.png', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><image href="' + base + '/x"/></svg>', 'data:text/html,x', 'javascript:window.ran++', undefined]) root.append(createPicture({ t, load: async () => address }, { mark: {}, caption: tag, site: null }).el);
    await wait(300);
    for (const figure of figures) for (const button of tools(figure)) { button.click(); await wait(20); document.querySelector('dialog')?.querySelector('.hs-lc-fig-tool:last-child').click(); }
    for (const el of root.querySelectorAll('*')) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await wait(500);
    const inside = [...root.querySelectorAll('.hs-lc-fig-stage *, .hs-lc-pic *')];
    return { asked: (await demoNet()).asked, ran: window.ran, tags: [...new Set(inside.map((el) => el.localName))].filter((name) => /script|image|use|foreign|iframe|^a$/i.test(name)), attributes: [...new Set(inside.flatMap((el) => el.getAttributeNames()))].filter((name) => /^on|href|style$/.test(name) && name !== 'style'), images: [...root.querySelectorAll('img')].map((el) => el.src.slice(0, 5)), drawn: figures.filter(({ el }) => !el.classList.contains('is-code')).length };`, scene);
  assert.equal(noise, '');
  assert.deepEqual([result.asked, result.ran, result.tags, result.attributes], [[], 0, [], []]);
  assert.deepEqual(result.images, ['blob:'], 'the only picture is the drawing that was made anew');
  assert.ok(result.drawn >= 7, `${result.drawn} were drawn`);
});

page('a picture has its place before it comes, opens large, and leaves only its words when it does not come', async () => {
  const { result, noise } = await real(`
    const photo = (w, h) => { const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }); canvas.getContext('2d').fillRect(0, 0, w, h); return canvas.toDataURL('image/png'); };
    let come; const site = Object.assign(document.createElement('span'), { textContent: 'site' });
    const one = createPicture({ t, load: () => new Promise((done) => { come = () => done(photo(1200, 800)); }) }, { mark: { picture: { w: 1200, h: 800 } }, caption: 'A <b>hill</b>', site }); root.append(one.el);
    const button = () => one.el.querySelector('button'); const size = (el) => [Math.round(el.getBoundingClientRect().width), Math.round(el.getBoundingClientRect().height)];
    const out = { before: size(one.el), asleep: button().disabled }; come(); await wait(250); out.after = size(one.el); out.words = one.el.querySelector('figcaption').textContent; out.name = button().getAttribute('aria-label'); out.alt = one.el.querySelector('img').alt;
    button().focus(); button().click(); await wait(250); const box = document.querySelector('dialog'); out.large = [box.getAttribute('aria-label'), size(box.querySelector('img')), box.querySelector('.hs-lc-big-percent').textContent]; box.dispatchEvent(new MouseEvent('click')); out.back = !document.querySelector('dialog') && document.activeElement === button();
    const gone = [['Entrance', site.cloneNode(true)], ['', null]].map(([caption, from]) => { const picture = createPicture({ t, load: async () => { throw new Error('no'); } }, { mark: { picture: { w: 9, h: 9 } }, caption, site: from }); root.append(picture.el); return picture.el; });
    const broken = createPicture({ t, load: async () => 'data:image/png;base64,AAAA' }, { mark: { picture: { w: 1, h: 100000 } }, caption: 'Broken', site: null }); root.append(broken.el); const tall = broken.el.offsetHeight;
    await wait(200); out.gone = [...gone, broken.el].map((el) => [el.textContent, el.querySelectorAll('button, img').length]); out.tall = tall < 520;
    return out;`);
  assert.equal(noise, '');
  assert.deepEqual(result.before, result.after);
  assert.equal(result.before[0], 560);
  assert.deepEqual([result.asleep, result.words, result.name, result.alt, result.back, result.tall], [true, 'A <b>hill</b>site', 'Enlarge: A <b>hill</b>', 'A <b>hill</b>', true, true]);
  assert.equal(result.large[0], 'A <b>hill</b>');
  assert.ok(result.large[1][0] > 700 && Math.abs(result.large[1][0] / result.large[1][1] - 1.5) < 0.01 && parseInt(result.large[2], 10) < 100, JSON.stringify(result.large));
  assert.deepEqual(result.gone, [['Entrancesite', 0], ['Picture not shown', 0], ['Broken', 0]]);
});

page('words, lines and the seven colours can be told from their ground in every theme, dark and light', async () => {
  const { result, noise } = await real(`
    const { parseColor, over, contrast, installContrastTuner } = await import('/web/studio/contrast.mjs');
    const { svg, NAMES: colours } = await import('/web/studio/pages/local-chat/rich/draw.mjs');
    const tuner = installContrastTuner({ host: () => cover });
    const figure = show(FLOW); await wait(80); const stage = figure.el.querySelector('.hs-lc-fig-stage');
    const parts = { box: 'fill', area: 'fill', full: 'fill', line: 'stroke', head: 'fill', text: 'fill', on: 'fill', quiet: 'fill' };
    stage.append(svg('svg', {}, colours.map((name) => svg('g', { class: 'hs-lc-c-' + name }, Object.keys(parts).map((part) => svg('path', { class: 'hs-lc-fig-' + part }))))));
    const html = document.documentElement; const bad = []; let looks = 0;
    const themes = (await (await fetch('/web/sidepanel-themes.css')).text()).matchAll(/data-hermes-theme="([\\w-]+)"/g); const names = [...new Set(['studio', ...[...themes].map((found) => found[1])])];
    for (const theme of names) for (const mode of ['dark', 'light']) {
      Object.assign(html.dataset, { hermesTheme: theme, hermesMode: mode, hermesEffectiveMode: mode }); tuner.run({ force: true }); await wait(20); looks += 1;
      const ground = parseColor(getComputedStyle(figure.el).backgroundColor);
      if (ground[3] < 1) bad.push([theme, mode, 'the ground can be seen through']);
      const name = figure.el.querySelector('.hs-lc-fig-name'); const wait_ = contrast(parseColor(getComputedStyle(name).color), ground); if (wait_ < 4.5) bad.push([theme, mode, 'title', wait_]);
      for (const group of stage.querySelectorAll('svg:last-child > g')) {
        const c = Object.fromEntries(Object.entries(parts).map(([part, what]) => [part, over(parseColor(getComputedStyle(group.querySelector('.hs-lc-fig-' + part))[what]), ground)]));
        for (const [what, value, least] of [['words in a box', contrast(c.text, c.box), 4.5], ['words in an area', contrast(c.text, c.area), 4.5], ['words on the ground', contrast(c.text, ground), 7], ['quiet words', contrast(c.quiet, ground), 4.5], ['quiet words in an area', contrast(c.quiet, c.area), 4.5], ['words on full colour', contrast(c.on, c.full), 4.5], ['a line', contrast(c.line, ground), 2.95], ['a line in an area', contrast(c.line, c.area), 2.7], ['a slice', contrast(c.full, ground), 2.95]]) if (!(value >= least)) bad.push([theme, mode, group.getAttribute('class'), what, Number(value.toFixed(2))]);
      }
    }
    figure.stop();
    return { bad, looks };`);
  assert.equal(noise, '');
  assert.ok(result.looks >= 24, String(result.looks));
  assert.deepEqual(result.bad, []);
});

page('names without end that keep switching their direction never stop the page', async () => {
  const { result, noise } = await real(`
    const slow = []; let drawn = 0;
    for (const one of ['a\\u0627', 'a \\u0627 ', '1\\u05D0', 'a'.repeat(30) + '\\u0627'.repeat(30)]) {
      const w = one.repeat(Math.ceil(12000 / one.length));
      const kinds = { flow: 'flowchart TD\\n A["' + w.slice(0, 1800) + '"] --> B', flowTitle: '---\\ntitle: ' + w + '\\n---\\nflowchart TD\\n A --> B', pie: 'pie showData title ' + w + '\\n"' + w + '" : 3\\n"b" : 4', chart: 'xychart-beta\\ntitle ' + w + '\\nx-axis "' + w + '" ["' + w + '", b]\\ny-axis "' + w + '"\\nbar [1, 2]', plan: 'gantt\\n section ' + w.slice(0, 500) + '\\n ' + w.slice(0, 500) + ' : 2027-01-01, 3d\\n x : ' + w,
        timeline: 'timeline\\n title ' + w + '\\n 2020 : ' + w, sequence: 'sequenceDiagram\\n A->>B: ' + w + '\\n Note over A: ' + w, mindmap: 'mindmap\\n root\\n  ' + w + '\\n  b', drawing: '<svg viewBox="0 0 600 600"><title>' + w + '</title><text y="20">' + w.slice(0, 3000) + '</text><rect width="9" height="9"/></svg>' };
      for (const [name, source] of Object.entries(kinds)) {
        const from = performance.now(); const figure = show(source); void cover.scrollHeight; root.lastChild.getBoundingClientRect(); const ms = performance.now() - from;
        if (ms > 400) slow.push([name, one.slice(0, 4), Math.round(ms)]);
        drawn += Number(!figure.el.classList.contains('is-code')); figure.stop(); figure.el.remove();
      }
    }
    return { slow, drawn };`);
  assert.equal(noise, '');
  assert.deepEqual(result.slow, []);
  assert.ok(result.drawn >= 28, String(result.drawn));
});
