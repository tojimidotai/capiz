// Drawings (rich/drawing.mjs) in the real WebKit: an SVG of a stranger is made anew from closed lists, so nothing in it loads or runs, also without
// the policy of the page. What repeats itself without end is refused quickly, and the broken SVG that local models write is drawn all the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, play, skip } from './tool.mjs';

await build();
const page = (name, fn) => test(name, { skip }, fn);
const HEAD = `
const { MOST, quick, read } = await import('/web/studio/pages/local-chat/rich/drawing.mjs');
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (inner, more = 'viewBox="0 0 600 600"') => '<svg ' + NS + ' ' + more + '>' + inner + '</svg>';
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join('');
const root = document.createElement('div'); root.style.cssText = 'position:fixed;inset:0;z-index:99;background:#fff;overflow:auto'; document.body.append(root);
/** As the page shows it: an <img> with a blob: address. */
const shown = async (made) => { const img = new Image(); img.src = URL.createObjectURL(new Blob([made.svg], { type: 'image/svg+xml' })); await img.decode(); img.width = made.w; img.height = made.h; root.append(img); return img; };
/** The colour at a place of the drawing, in its own units: "255 0 0", or "" where nothing is. */
const at = (img, made, ...places) => { const pen = Object.assign(document.createElement('canvas'), { width: made.w, height: made.h }).getContext('2d'); pen.drawImage(img, 0, 0, made.w, made.h); return places.map(([x, y]) => { const [r, g, b, a] = pen.getImageData(x, y, 1, 1).data; return a ? [r, g, b].join(' ') : ''; }); };
const parse = (made) => new DOMParser().parseFromString(made.svg, 'image/svg+xml');
`;
const real = (script, scene = 'start,bare') => play(scene, HEAD + script);

/** Every way that we know in which an SVG reaches out of itself, runs something, or hides that it does. */
const HOSTILE = `
let count = 0; window.ran = []; const { base } = await demoNet(); const n = () => base + '/m' + (count += 1);
const run = (what) => "window.ran.push('" + what + "');(window.top||window).ran.push('" + what + "')";
const esc = (address) => [...address].map((sign) => '\\\\' + sign.charCodeAt(0).toString(16) + ' ').join('');
const ent = (text) => [...text].map((sign) => '&#x' + sign.charCodeAt(0).toString(16) + ';').join('');
const bad = [
  '<script>' + run('script') + '</script>', '<script href="' + n() + '"/>', '<script xlink:href="' + n() + '"></script>', '<script type="text/javascript"><![CDATA[' + run('cdata') + ']]></script>',
  '<rect width="9" height="9" onload="' + run('onload') + '" onclick="' + run('onclick') + '" ONMOUSEOVER="' + run('over') + '"/>', '<svg onload="' + run('inner') + '"><g onfocus="' + run('focus') + '" tabindex="1" autofocus="1"/></svg>',
  '<animate attributeName="href" values="javascript:' + run('animate') + '" onbegin="' + run('begin') + '" begin="0s" dur="1s"/>', '<set attributeName="onmouseover" to="' + run('set') + '"/><set attributeName="href" to="' + n() + '"/>',
  '<a href="javascript:' + run('a') + '"><text y="20">click</text></a>', '<a xlink:href="' + ent('javascript:') + run('entities') + '"><rect width="600" height="600" fill="none" pointer-events="all"/></a>', '<a href="' + n() + '" target="_top" ping="' + n() + '"><text>x</text></a>',
  '<foreignObject width="600" height="600"><body xmlns="http://www.w3.org/1999/xhtml"><img src="' + n() + '" onerror="' + run('foreign') + '"/><iframe src="' + n() + '"></iframe><form action="' + n() + '"><input name="password"/></form></body></foreignObject>',
  '<image href="' + n() + '" width="9" height="9"/>', '<image xlink:href="' + n() + '" width="9" height="9"/>', '<image href="data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg"><image href="' + n() + '"/><script>1</script></svg>') + '" width="9" height="9"/>', '<image href="data:image/png;base64,iVBORw0KGgo="/>', '<img src="' + n() + '"/>',
  '<use href="' + n() + '#x"/>', '<use xlink:href="' + n() + '#x"/>', '<use href="data:image/svg+xml,%3Csvg id=%22x%22/%3E#x"/>', '<use href=" #ok "/>', '<use href="//127.0.0.1:51999/x#a"/>',
  '<filter id="f"><feImage href="' + n() + '"/><feGaussianBlur stdDeviation="1"/></filter><rect width="9" height="9" filter="url(#f)"/><rect width="9" height="9" filter="url(' + n() + '#f)"/>',
  '<rect width="9" height="9" fill="url(' + n() + ')"/>', '<rect width="9" height="9" fill="url(#g) url(' + n() + ')"/>', '<rect width="9" height="9" fill="URL(&quot;' + n() + '#p&quot;) red"/>', '<rect width="9" height="9" style="fill:url(' + n() + ');mask:url(' + n() + ');clip-path:url(' + n() + '#c);marker:url(' + n() + ')"/>',
  '<rect width="9" height="9" style="background:url(' + n() + ');background-image:image-set(&quot;' + n() + '&quot; 1x);list-style:url(' + n() + ');cursor:url(' + n() + '),auto;border-image:url(' + n() + ');content:url(' + n() + ')"/>',
  '<rect width="9" height="9" style="fill:u\\\\72l(' + n() + ');\\\\66ill:url(' + n() + ');mask-image:\\\\75\\\\72\\\\6c(' + esc(n()) + ');--x:url(' + n() + ');fill:var(--x)"/>', '<rect width="9" height="9" style="fill:url(#a/**/);stroke:url(/**/' + n() + ')"/>',
  '<linearGradient id="g" href="' + n() + '#g"><stop offset="0" stop-color="red"/></linearGradient>', '<pattern id="p" width="9" height="9" patternUnits="userSpaceOnUse" xlink:href="' + n() + '#p"><image href="' + n() + '"/></pattern><rect width="50" height="50" fill="url(#p)"/>', '<text><textPath href="' + n() + '#t">x</textPath><tref xlink:href="' + n() + '"/></text>',
  '<style>@import "' + n() + '"; @import url(' + n() + '); @\\\\69mport "' + n() + '"; @IMPORT/**/url("' + n() + '"); @font-face{font-family:x;src:url(' + n() + ')} rect{fill:url(' + n() + ');background:url(' + n() + ')} text{font-family:x} @media all{rect{mask:url(' + n() + ')}} *{cursor:url(' + n() + ')}</style>', '<style type="text/css"><![CDATA[@import url(' + n() + ');rect{fill:url("' + n() + '")}]]></style>', '<style>/*</style><rect width="9" height="9"/><style>*/ @import "' + n() + '";</style>',
  '<link xmlns="http://www.w3.org/1999/xhtml" rel="stylesheet" href="' + n() + '"/>', '<audio xmlns="http://www.w3.org/1999/xhtml" src="' + n() + '" autoplay="1"/>', '<video xmlns="http://www.w3.org/1999/xhtml" poster="' + n() + '"/>', '<object xmlns="http://www.w3.org/1999/xhtml" data="' + n() + '"/>', '<discard begin="0s"/>', '<handler type="application/ecmascript">' + run('handler') + '</handler>',
  '<x:script xmlns:x="http://www.w3.org/2000/svg">' + run('prefix') + '</x:script>', '<x:image xmlns:x="http://www.w3.org/2000/svg" href="' + n() + '"/>', '<?xml-stylesheet href="' + n() + '"?>', '<g xml:base="' + n() + '"><use href="#ok"/></g>', '<cursor xlink:href="' + n() + '"/>', '<font-face><font-face-src><font-face-uri xlink:href="' + n() + '"/></font-face-src></font-face>', '<mpath href="' + n() + '"/>', '<animateMotion><mpath href="' + n() + '"/></animateMotion>',
  '<title><img src=x onerror="' + run('title') + '"/></title>', '<desc><script>' + run('desc') + '</script></desc>', '<text>&lt;script&gt;' + run('words') + '&lt;/script&gt;</text>', '<circle id="ok" r="9" cx="50" cy="50" fill="red"/>',
];
const wrap = (inner) => '<svg ' + NS + ' xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 600 600" onload="' + run('root') + '" style="background:url(' + n() + ') red"><rect width="50" height="50"/>' + inner + '</svg>';
const doctype = '<?xml version="1.0"?><?xml-stylesheet href="' + n() + '" type="text/css"?><!DOCTYPE svg PUBLIC "x" "' + n() + '" [<!ENTITY a SYSTEM "' + n() + '"><!ENTITY % b SYSTEM "' + n() + '"> %b;<!ENTITY c "<script>' + run('doctype') + '</script>">]>';
// Each alone, as good XML; the same as a model writes it, so that the other reader gets it; and all in one.
const sources = [...bad.map(wrap), ...bad.map((one) => wrap(one + '<br><rect width=5 height=5>')), wrap(bad.join('')), wrap(bad.join('') + '<br>'), doctype + wrap('<text>&a;&c;</text>'), doctype + wrap('<circle r="50"/>'), '<html><body onload="' + run('body') + '"><img src="' + n() + '" onerror="' + run('img') + '">' + wrap(bad[0]) + '</body></html>'];
`;

for (const scene of ['start,bare', 'start,bare,nopolicy']) page(`nothing in a drawing loads or runs, and only what is on the lists is left (${scene})`, async () => {
  const { result, noise } = await real(`${HOSTILE}
    const left = { tags: new Set(), attributes: new Set(), values: [], comments: 0 };
    let drawn = 0;
    for (const source of sources) {
      const made = read(source);
      if (!made) continue;
      drawn += 1;
      await shown(made);
      const doc = parse(made);
      // The worst that could happen to it: somebody puts it into the page itself.
      const inside = document.createElement('div'); inside.innerHTML = made.svg; root.append(inside);
      for (const el of doc.querySelectorAll('*')) { left.tags.add(el.localName); for (const { name, value } of el.attributes) { left.attributes.add(name); if (/https?:|\\/\\/|data:|script:|@|\\\\\\\\|url\\((?!["']?#)/i.test(value.replace('http://www.w3.org/2000/svg', ''))) left.values.push([el.localName, name, value]); if (name === 'href' && !value.startsWith('#')) left.values.push(value); } }
      for (const kind of [128, 7, 10, 4]) if ([...doc.childNodes, ...doc.documentElement.childNodes].some((node) => node.nodeType === kind)) left.comments += 1;
    }
    for (const el of root.querySelectorAll('*')) for (const kind of ['click', 'mouseover', 'focus', 'load']) el.dispatchEvent(new MouseEvent(kind, { bubbles: true }));
    await wait(900);
    return { asked: (await demoNet()).asked, ran: window.ran, drawn, of: sources.length, addresses: count, tags: [...left.tags].sort(), attributes: [...left.attributes].sort(), values: left.values, others: left.comments };`, scene);
  assert.equal(noise, '');
  assert.deepEqual(result.asked, [], 'the network was asked');
  assert.deepEqual(result.ran, [], 'a script ran');
  assert.deepEqual(result.values, []);
  assert.equal(result.others, 0);
  assert.ok(result.addresses > 60 && result.drawn === result.of, JSON.stringify([result.addresses, result.drawn, result.of]));
  const tags = new Set('svg g defs symbol marker pattern clipPath mask linearGradient radialGradient filter feGaussianBlur text tspan textPath rect circle use stop title desc'.split(' '));
  assert.deepEqual(result.tags.filter((tag) => !tags.has(tag)), []);
  assert.deepEqual(result.attributes.filter((name) => /^on|^xml:|^xlink|src|base|target|begin|tabindex/i.test(name)), []);
});

page('the control page shows that the watching works: put into the page as they are, the same texts ask for much and run', async () => {
  const { result } = await real(`${HOSTILE}
    for (const one of bad) { const doc = new DOMParser().parseFromString(wrap(one), 'image/svg+xml'); if (doc.querySelector('parsererror')) continue; root.append(document.importNode(doc.documentElement, true)); }
    await wait(900); return { asked: (await demoNet()).asked.length, ran: window.ran };`, 'start,bare,nopolicy');
  assert.ok(result.asked >= 8, `${result.asked} requests`);
  assert.ok(result.ran.length >= 1, 'no script ran in the control page');
});

page('what grows without end or would stop the page is refused or made light, and never takes long', async () => {
  const { result, noise } = await real(`
    const cases = {
      laughs: svg('<g id="a0"><rect width="9" height="9"/></g>' + many(12, (i) => '<g id="a' + (i + 1) + '">' + many(10, () => '<use href="#a' + i + '"/>') + '</g>') + '<use href="#a12"/>'),
      itself: svg('<g id="a"><use href="#a"/><rect width="9" height="9"/></g>'), circle: svg('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g><use href="#a"/>'),
      patterns: svg(many(9, (i) => '<pattern id="p' + i + '" width="5" height="5" patternUnits="userSpaceOnUse">' + many(12, () => '<rect width="5" height="5" fill="url(#p' + (i + 1) + ')"/>') + '</pattern>') + '<rect width="600" height="600" fill="url(#p0)"/>'), patternItself: svg('<pattern id="p" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="url(#p)"/></pattern><rect width="600" height="600" fill="url(#p)"/>'),
      masks: svg('<mask id="m0"><rect width="600" height="600" fill="#fff"/></mask>' + many(30, (i) => '<mask id="m' + (i + 1) + '">' + many(5, () => '<rect width="600" height="600" fill="#fff" mask="url(#m' + i + ')"/>') + '</mask>') + '<rect width="600" height="600" mask="url(#m30)"/>'),
      markers: svg('<marker id="m" markerWidth="9" markerHeight="9"><circle r="4"/></marker><polyline marker-mid="url(#m)" points="' + many(7000, (i) => (i % 600) + ',' + (i % 599) + ' ') + '"/>'), markersDeep: svg('<marker id="m"><path d="M0 0L1 1L2 2" marker-mid="url(#m)"/></marker><path d="M0 0L50 50L60 60" marker-mid="url(#m)"/>'),
      elements: svg(many(100000, () => '<g/>')), elementsNear: svg(many(5001, () => '<a/>')), deep: svg('<g>'.repeat(3000) + '<rect width="9" height="9"/>' + '</g>'.repeat(3000)), deepBroken: '<svg>' + '<g>'.repeat(4000) + '<rect width="9" height="9">',
      long: svg('<!--' + 'x'.repeat(MOST.letters) + '-->'), words: svg('<text y="50">' + 'W'.repeat(150000) + '</text>'), corners: svg('<path stroke-width="40" stroke="red" fill="none" d="M0 0' + many(15000, (i) => 'L' + (i * 7919) % 600 + ' ' + (i * 104729) % 600) + '"/>'),
      filters: svg('<filter id="f"><feGaussianBlur stdDeviation="40"/></filter>' + many(300, () => '<rect width="600" height="600" filter="url(#f)"/>')), filterHuge: svg('<filter id="f"><feGaussianBlur stdDeviation="40"/></filter>' + many(45, (i) => '<rect x="-500000" y="-500000" width="1000000" height="1000000" fill="#' + (100 + i) + '" filter="url(#f)"/>')), filterScaled: svg('<filter id="f"><feGaussianBlur stdDeviation="40"/></filter>' + many(45, () => '<g filter="url(#f)"><g transform="scale(100)"><g transform="scale(100)"><rect width="600" height="600"/></g></g></g>')),
      filterRadius: svg('<filter id="f"><feGaussianBlur stdDeviation="99999"/></filter><rect width="600" height="600" filter="url(#f)"/>'), turbulence: svg('<filter id="f"><feTurbulence baseFrequency=".9" numOctaves="999999"/><feConvolveMatrix order="999" kernelMatrix="1"/><feMorphology operator="dilate" radius="9999"/></filter><rect width="600" height="600" filter="url(#f)"/>'),
      gradients: svg('<radialGradient id="g"><stop offset="0"/><stop offset="1" stop-color="red"/></radialGradient>' + many(3400, () => '<rect width="600" height="600" fill="url(#g)"/>')), opacity: svg(many(900, (i) => '<g opacity=".9"><rect width="600" height="600" fill="#' + (100 + i % 899) + '"/></g>')), clips: svg('<clipPath id="c">' + many(50, (i) => '<circle cx="' + i * 9 + '" cy="300" r="200"/>') + '</clipPath>' + many(300, () => '<rect width="600" height="600" clip-path="url(#c)"/>')),
      tiles: svg('<pattern id="p" patternUnits="userSpaceOnUse" width="0.001" height="0.001"><circle r="1"/></pattern><rect width="1000000" height="1000000" fill="url(#p)"/>'), tilesPart: svg('<pattern id="p" width="1e-9" height="1e-9"><circle r="1"/></pattern><rect width="600" height="600" fill="url(#p)"/>'), tilesFrom: svg('<pattern id="q" patternUnits="userSpaceOnUse" width="0.001" height="0.001"/><pattern id="p" href="#q"><circle r="1"/></pattern><rect width="600" height="600" fill="url(#p)"/>'),
      dashes: svg('<path stroke="red" stroke-dasharray="0.0001" d="M0 0L1000000 1000000"/><g stroke-dasharray=".001"><path stroke="red" d="M0 0L1000000 0"/></g>'), dashesMany: svg('<g stroke-dasharray="2" stroke="red">' + many(40, () => '<path d="M0 0L1000000 1000000L0 300L1000000 20"/>') + '</g>'), letters: svg('<g font-size="9em">' + '<g font-size="9em">'.repeat(30) + '<text y="9">big</text>' + '</g>'.repeat(31)),
      beside: svg('<style>' + ('.n ~ g g ~ g,'.repeat(19) + 'rect{fill:red}').repeat(30) + '</style>' + ('<g class="g"/>'.repeat(35) + '<g>').repeat(50) + '<rect width="9" height="9"/>' + '</g>'.repeat(50)),
      selectors: svg('<style>' + many(4000, (i) => '.a .b .c' + i + ' ') + '{fill:red}' + many(3000, (i) => '#a .b *{fill:red}') + '</style>' + many(4000, () => '<g class="a b"/>') + '<rect width="9" height="9"/>'), remark: svg('<style>' + '/*'.repeat(60000) + '</style><rect width="9" height="9"/>'), rules: svg('<style>' + '@a;'.repeat(50000) + '@m{'.repeat(9000) + '</style><rect width="9" height="9"/>'), important: svg('<rect width="9" height="9" style="fill:' + '!important '.repeat(15000) + '"/>'),
      transforms: svg('<rect width="9" height="9" transform="' + 'rotate('.repeat(20000) + '"/>'), colours: svg('<rect width="9" height="9" fill="' + 'a'.repeat(150000) + '("/>'), tags: '<svg ' + '<a '.repeat(50000), quotes: '<svg ' + '=“'.repeat(60000), opened: '<svg><text>' + '<'.repeat(100000), names: svg('<rect style="' + many(4000, (i) => '--a' + i + ':var(--a' + (i + 1) + ');') + 'fill:var(--a0)" width="9" height="9"/>'),
      entities: '<!DOCTYPE svg [<!ENTITY a0 "ha">' + many(20, (i) => '<!ENTITY a' + (i + 1) + ' "' + ('&a' + i + ';').repeat(10) + '">') + ']>' + svg('<text y="20">&a20;</text>'), animation: svg('<rect width="9" height="9"><animate attributeName="x" from="0" to="600" dur="0.001s" repeatCount="indefinite"/></rect><style>@keyframes a{to{x:600px}}rect{animation:a .001s infinite}</style>'),
      huge: svg('<rect width="9" height="9"/>', 'viewBox="0 0 1e6 1e6" width="1e6" height="1e6"'), endless: svg('<rect width="9" height="9"/>', 'viewBox="0 0 1e400 5"'), negative: svg('<rect width="9" height="9"/>', 'viewBox="0 0 -600 -600" width="-5" height="-5"'), none: svg('<rect width="9" height="9"/>', 'viewBox="0 0 0 0"'), thin: svg('<rect width="9" height="9"/>', 'viewBox="0 0 100000 1"'), nan: svg('<rect width="9" height="NaN"/>', 'viewBox="a b c d"'),
    };
    const out = {};
    for (const [name, source] of Object.entries(cases)) {
      let [from, slow, state] = [performance.now(), 0, 'refused'];
      const step = () => { const now = performance.now(); slow = Math.max(slow, now - from); from = now; };
      const made = read(source); step();
      if (made) {
        const img = await shown(made); step();
        state = quick(img, made) ? 'drawn' : 'too slow'; step();
        if (state === 'drawn') { const pen = Object.assign(document.createElement('canvas'), { width: made.w * 2, height: made.h * 2 }).getContext('2d', { willReadFrequently: true }); pen.drawImage(img, 0, 0, made.w * 2, made.h * 2); pen.getImageData(0, 0, 1, 1); step(); if (!(made.w <= 900 && made.h <= 700 && made.w > 0 && made.h > 0)) state = 'size ' + made.w + ' ' + made.h; }
        img.remove();
      }
      out[name] = [state, Math.round(slow)];
    }
    return out;`);
  assert.equal(noise, '');
  if (process.env.CHAT_TIMES) console.log(result);
  for (const name of ['laughs', 'itself', 'circle', 'patterns', 'patternItself', 'masks', 'markersDeep', 'elements', 'elementsNear', 'deep', 'deepBroken', 'long', 'words', 'corners', 'clips', 'thin']) assert.equal(result[name][0], 'refused', name);
  for (const name of ['markers', 'filterHuge', 'filterScaled', 'filterRadius', 'turbulence', 'tiles', 'tilesPart', 'tilesFrom', 'dashes', 'dashesMany', 'letters', 'beside', 'selectors', 'remark', 'rules', 'important', 'transforms', 'colours', 'names', 'animation', 'huge', 'endless', 'negative', 'none', 'nan']) assert.equal(result[name][0], 'drawn', name);
  for (const name of ['gradients', 'opacity', 'filters']) assert.notEqual(result[name][0], 'drawn', name);
  const slow = Object.entries(result).filter(([, [, ms]]) => ms > 1500);
  assert.deepEqual(slow, [], 'the page stood still');
});

page('many drawings that are too slow do not add up: after two seconds nobody tries a heavy one any more, and light ones still come', async () => {
  const { result, noise } = await real(`
    const heavy = (n) => read(svg('<title>' + n + '</title><radialGradient id="g"><stop offset="0"/><stop offset="1" stop-color="red"/></radialGradient>' + many(3000, () => '<rect width="600" height="600" fill="url(#g)"/>')));
    const times = [];
    for (let i = 0; i < 40; i += 1) { const made = heavy(i); const img = await shown(made); const from = performance.now(); if (quick(img, made)) return 'drawn'; times.push(performance.now() - from); img.remove(); }
    const light = read(svg('<rect width="9" height="9"/><text y="20">Still here</text>'));
    return { all: times.reduce((sum, time) => sum + time, 0), last: times.at(-1), light: quick(await shown(light), light) };`);
  assert.equal(noise, '');
  assert.ok(result.all < 3500 && result.last < 5, JSON.stringify(result));
  assert.equal(result.light, true);
});

page('the broken SVG that models write is drawn, and what they meant is there', async () => {
  const { result, noise } = await real(`
    const cases = {
      noNamespace: ['<svg viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/></svg>', [[50, 50]]],
      unclosed: ['<svg viewBox="0 0 100 100"><rect width="50" height="100" fill="red"><rect x="50" width="50" height="100" fill="blue">', [[25, 50], [75, 50]]],
      ampersand: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text>Tom & Jerry</text><rect width="100" height="100" fill="lime"/></svg>', [[50, 50]]],
      htmlTags: ['<svg viewBox="0 0 100 100"><text>a<br>b <b>c</b></text><p><rect width="100" height="100" fill="red"/></svg>', [[50, 50]]],
      textUnclosed: ['<svg viewBox="0 0 100 100"><text x="1" y="9">a<rect y="20" width="100" height="80" fill="red"/></svg>', [[50, 50]]],
      quotes: ['<svg viewBox="0 0 100 100"><rect width=100 height=“100” fill=red></svg>', [[50, 50]]],
      cut: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/><circle cx="50', [[50, 50]]],
      twice: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="blue" fill="red"/></svg>', [[50, 50]]],
      words: ['Here it is:\\n<?xml version="1.0"?>\\n<!-- a <svg> --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="red"/></svg>\\nEnjoy', [[50, 50]]],
      sheet: ['<svg viewBox="0 0 100 100"><style>:root{--c:red} .a{fill:var(--c)} g > .b{fill:blue} #c{fill:lime} rect{fill:black}</style><rect class="a" width="30" height="100"/><g><rect class="b" x="30" width="30" height="100"/></g><rect id="c" x="60" width="40" height="100"/></svg>', [[15, 50], [45, 50], [80, 50]]],
      styleWins: ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style><![CDATA[rect{fill:red}]]></style><rect width="50" height="100" fill="blue"/><rect x="50" width="50" height="100" style="fill:lime"/></svg>', [[25, 50], [75, 50]]],
      use: ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100"><defs><rect id="a" width="50" height="100"/></defs><use xlink:href="#a" fill="red"/><use href="#a" x="50" fill="blue"/></svg>', [[25, 50], [75, 50]]],
      gradient: ['<svg viewBox="0 0 100 100"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="100%" stop-color="red"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>', [[50, 50]]],
      missing: ['<svg viewBox="0 0 100 100"><rect width="50" height="100" fill="url(#nothing) red"/><rect x="50" width="50" height="100" fill="url(#nothing)"/></svg>', [[25, 50], [75, 50]]],
      movesIn: ['<svg viewBox="0 0 100 100"><style>.a{opacity:0;animation:in 1s forwards} @keyframes in{to{opacity:1}}</style><rect class="a" width="50" height="100" fill="red"/><rect x="50" width="0" height="100" fill="blue"><animate attributeName="width" from="0" to="50" dur="1s" fill="freeze"/></rect></svg>', [[25, 50], [75, 50]]],
      ground: ['<svg viewBox="0 0 100 100" style="background: #ff0000; border: 1px solid"><circle r="1"/></svg>', [[50, 50], [99, 99]]],
      cssTurn: ['<svg viewBox="0 0 100 100"><rect width="50" height="50" fill="red" style="transform: translate(50px, 50px)"/></svg>', [[75, 75], [25, 25]]],
      noSize: ['<svg><rect x="10" y="10" width="180" height="180" fill="red"/></svg>', [[50, 50]]],
      clip: ['<svg viewBox="0 0 100 100"><clipPath id="c"><rect width="50" height="100"/></clipPath><rect width="100" height="100" fill="red" clip-path="url(#c)"/></svg>', [[25, 50], [75, 50]]],
    };
    const out = {};
    for (const [name, [source, places]] of Object.entries(cases)) { const made = read(source); if (!made) { out[name] = null; continue; } const k = name === 'noSize' ? 1 : made.w / 100; out[name] = at(await shown(made), made, ...places.map(([x, y]) => [Math.min(made.w - 1, Math.round(x * k)), Math.min(made.h - 1, Math.round(y * k))])); }
    return out;`);
  assert.equal(noise, '');
  const [red, blue, lime] = ['255 0 0', '0 0 255', '0 255 0'];
  assert.deepEqual(result, {
    noNamespace: [red], unclosed: [red, blue], ampersand: [lime], htmlTags: [red], textUnclosed: [red], quotes: [red], cut: [red], twice: [blue], words: [red], sheet: [red, blue, lime], styleWins: [red, lime], use: [red, blue],
    gradient: [red], missing: [red, '213 217 226'], movesIn: [red, blue], ground: [red, red], cssTurn: [red, ''], noSize: [red], clip: [red, ''],
  });
});

page('size, title and words of a drawing; a text without shapes is none; an honest large one is drawn', async () => {
  const { result, noise } = await real(`
    const facts = (source) => { const made = read(source); return made && [made.w, made.h, made.name, made.says, made.full]; };
    const large = read(svg(many(1500, (i) => '<circle cx="' + (i % 50) * 12 + '" cy="' + Math.floor(i / 50) * 20 + '" r="4" fill="#2b6cb0" stroke="#1a365d"/>') + many(60, (i) => '<text x="' + (i % 6) * 100 + '" y="' + Math.floor(i / 6) * 60 + '" font-size="12">Label ' + i + '</text>') + '<filter id="s"><feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity=".3"/></filter>' + many(20, (i) => '<rect x="' + i * 30 + '" width="20" height="20" filter="url(#s)" stroke-dasharray="4 3" stroke="#000"/>')));
    const icon = facts('<svg viewBox="0 0 24 24" stroke="currentColor"><path d="M2 2h20v20z"/></svg>');
    return {
      icon, own: facts('<svg width="320" height="200"><title>A  bag</title><desc>Seen from above</desc><rect width="100%" height="100%" fill="#fff"/><text x="9" y="9">Two<tspan x="9" dy="1em">lines</tspan></text><text>Two</text><text>Two</text></svg>'),
      poster: facts('<svg viewBox="0 0 4000 2000"><rect width="50" height="50"/></svg>'), tall: facts('<svg viewBox="0 0 100 2000" width="100" height="2000"><rect width="50" height="50"/></svg>'),
      nothing: ['', 'svg', '<svg', '<svg></svg>', '<svg/>', '<svg><title>x</title></svg>', '<p>no drawing</p>', '<svg><script>1</script></svg>', '<svg><foreignObject><p>x</p></foreignObject></svg>'].map(read),
      large: large && quick(await shown(large), large),
    };`);
  assert.equal(noise, '');
  assert.deepEqual(result.icon, [200, 200, '', [], false]);
  assert.deepEqual(result.own, [320, 200, 'A bag', ['Seen from above', 'Two lines', 'Two'], true]);
  assert.deepEqual(result.poster, [900, 450, '', [], false]);
  assert.deepEqual(result.tall.slice(0, 2), [35, 700]);
  assert.deepEqual(result.nothing, Array(9).fill(null));
  assert.equal(result.large, true);
});

page('a drawing that would lose words or colours is no drawing, and names and rules as models write them are followed', async () => {
  const { result, noise } = await real(`
    const box = (x, more = '') => '<rect x="' + x + '" width="20" height="100" ' + more + '/>';
    const boxes = [0, 20, 40, 60, 80].map((x) => box(x)).join('');
    const small = (inner) => '<svg viewBox="0 0 100 100">' + inner + '</svg>';
    const sheet = (rules, inner = boxes) => small('<style>' + rules + '</style>' + inner);
    const colours = {
      digits: [small('<defs><linearGradient id="1a"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="red"/></linearGradient></defs>' + box(0, 'fill="url(#1a)"') + box(20, 'style="fill:url(#1a)"')), [10, 30]],
      places: [sheet('rect{fill:lime} rect:nth-of-type(2){fill:red} rect[x="60"]{fill:blue} rect:last-child{fill:red}'), [10, 30, 70, 90]],
      evenOdd: [sheet('rect:nth-child(even){fill:red} rect:nth-child(odd){fill:blue}'), [10, 30, 50]],
      unread: [small(box(0, 'fill="color-mix(in srgb, red, blue)"') + box(20, 'style="fill:var(--nowhere)"') + box(40, 'fill="red" style="fill:light-dark(red, blue)"')), [10, 30, 50]],
      hover: [sheet('rect{fill:red} rect:hover{fill:blue}'), [10]],
      besides: [sheet('rect + rect{fill:blue}', '<g fill="red">' + boxes + '</g>'), [10, 30]],
    };
    const out = {};
    // A gradient from red to red can be off by one.
    for (const [name, [source, xs]] of Object.entries(colours)) { const made = read(source); out[name] = made && at(await shown(made), made, ...xs.map((x) => [Math.round(x * made.w / 100), Math.round(made.h / 2)])).map((colour) => colour.replace(/\\b1\\b/g, '0')); }
    const foreign = (inner) => small(box(0) + '<foreignObject x="10" y="10" width="80" height="50">' + inner + '</foreignObject>');
    const refused = { words: foreign('<div xmlns="http://www.w3.org/1999/xhtml">This text is in HTML</div>'), bare: foreign('Words'), broken: foreign('<p>One<br>two'), deep: foreign('<div><span><b>x</b></span></div>'), group: small('<g><foreignObject><p>x</p></foreignObject></g>' + box(0)),
      beside: sheet('rect + rect{fill:red}'), not: sheet('rect:not(.a){fill:red}'), manyNames: sheet('svg g g g rect{fill:red}', '<g><g><g>' + boxes + '</g></g></g>') };
    const drawn = { noWords: foreign('<div xmlns="http://www.w3.org/1999/xhtml"><style>p{color:red}</style><img src="x"/> </div>'), twice: small('<switch><foreignObject><div>Words</div></foreignObject><text y="20">Words</text></switch>' + box(0)), elsewhere: sheet('circle ~ circle{fill:red} .x:not(.y){fill:red}'), stroke: sheet('rect + rect{stroke:red}') };
    const slow = performance.now(); const heavy = read(sheet(many(200, (i) => 'rect:nth-child(' + (i + 1) + 'n){fill:red}') + 'rect{fill:blue}', many(4900, () => '<rect width="5" height="5"/>'))); const ms = performance.now() - slow;
    return { out, refused: Object.entries(refused).filter(([, source]) => read(source)).map(([name]) => name), drawn: Object.entries(drawn).filter(([, source]) => !read(source)).map(([name]) => name), quick: ms < 1000 || Math.round(ms), heavy: Boolean(heavy) };`);
  assert.equal(noise, '');
  const [red, blue, lime, gray] = ['255 0 0', '0 0 255', '0 255 0', '213 217 226'];
  assert.deepEqual(result, {
    out: { digits: [red, red], places: [lime, red, blue, red], evenOdd: [red, blue, red], unread: [gray, gray, red], hover: [red], besides: [red, red] },
    refused: [], drawn: [], quick: true, heavy: true,
  });
});
