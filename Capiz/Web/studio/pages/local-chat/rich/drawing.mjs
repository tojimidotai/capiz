// Capiz › Chat: a drawing that a model wrote as SVG, made harmless. The most dangerous text on the page: a web page or a document can make a model
// write it, and SVG can hold scripts, addresses and pieces that make each other grow without end.
//
// So nothing of the text is ever shown. It is read in a document without a window (nothing runs there and nothing is loaded), and a new one is
// made from it: only the elements and attributes on the lists below, and of each value only what its test gives back. No list has a script, an
// event, an animation, a picture, a page inside (`foreignObject`), a font or an address; "#name" is the only thing that anything can point at.
// The rules of a <style> are worked out here and written at each element, so the new document has no style sheet either. Then it is weighed with
// everything it repeats. What is left becomes an <img> with a blob: address (figure.mjs), where WebKit runs and loads nothing at all.
//
// It is also forgiving: what is broken XML is read once more like a web page, which closes what a model forgot to close. But a drawing that would
// lose words, or the colours that a rule gives its shapes, is not drawn: it would look finished and say something else.

/** The most that a drawing may have. `cost`: elements with everything that is drawn again through references, see `weigh`. */
export const MOST = Object.freeze({ letters: 200 * 1024, elements: 5000, cost: 20000, depth: 60, rules: 200, blur: 40, number: 1e6, words: 10000, font: 1000, corners: 8000, dashes: 4000, filters: 24 });
const SVG = 'http://www.w3.org/2000/svg';

export const STRINGS = {
  drawingName: 'Drawing',
};

// ---------- the lists ----------
const byName = (names) => new Map(names.trim().split(/\s+/).map((name) => [name.toLowerCase(), name]));
/** They hold others. `a` and `switch` count as a plain group. */
const HOLDS = byName('svg g defs symbol marker pattern clipPath mask linearGradient radialGradient filter feMerge feComponentTransfer text tspan textPath');
/** They hold nothing. A shape that stands in one of these was put there by a tag that nobody closed: it comes behind it. */
const PLAIN = byName('rect circle ellipse line polyline polygon path use stop title desc feGaussianBlur feOffset feMergeNode feDropShadow feFlood feComposite feBlend feColorMatrix feFuncR feFuncG feFuncB feFuncA');
const WORDS = new Set(['text', 'tspan', 'textPath', 'title', 'desc']);
const INSIDE_TEXT = new Set(['tspan', 'textPath', 'title', 'desc']);
const LINES = new Set(['path', 'line', 'polyline', 'polygon']);
const SHAPES = new Set([...LINES, 'rect', 'circle', 'ellipse', 'text', 'use']);
const KNOWN = new Set([...HOLDS.keys(), ...PLAIN.keys(), 'a', 'switch', 'style', 'script', 'foreignobject', 'image', 'animate', 'animatetransform', 'animatemotion', 'set', 'metadata']);

// ---------- values: each test gives back what may be written, or null ----------
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const small = (value) => Math.abs(value) <= MOST.number;
const numbersIn = (value) => (value?.match(NUMBER) ?? []).map(Number);
const length = (value) => {
  const found = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d{1,3})?)(px|em|rem|ex|ch|pt|pc|cm|mm|in|deg|%)?$/i.exec(value.trim());
  return found && small(Number(found[1])) ? found[0] : null;
};
/** Several numbers: up to the first thing that is none, as SVG itself does it. */
const lengths = (value) => {
  const out = [];
  for (const each of value.trim().split(/[\s,]+/)) { const good = length(each); if (good === null) break; out.push(good); }
  return out.length ? out.join(' ') : null;
};
const numbers = (value) => { const found = numbersIn(value); return found.length && found.every(small) ? found.join(' ') : null; };
const path = (value) => { const good = /^[MLHVCSQTAZ\d\s,.e+-]*/i.exec(value.trim())[0]; return /^M/i.test(good) && numbersIn(good).every(small) ? good : null; };
const viewBox = (value) => { const box = numbersIn(value); return box.length === 4 && box.every(small) && box[2] > 0 && box[3] > 0 ? box.join(' ') : null; };
const words = (value) => (/^[a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*){0,3}$/i.test(value.trim()) ? value.trim() : null);
const weight = (value) => (/^\d{1,4}$/.test(value.trim()) ? value.trim() : words(value));
const oneOf = (...allowed) => (value) => allowed.find((word) => word.toLowerCase() === value.trim().toLowerCase()) ?? null;
const name = (value) => (/^[\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,99}$/u.test(value.trim()) ? value.trim() : null);
const fonts = (value) => (/^[\p{L}\p{N}\s,'"_-]{1,200}$/u.test(value) ? value.trim() : null);
const COLOUR = /^(?:[a-z]{3,22}|#[0-9a-f]{3,8}|(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\([\d\s.,%/+a-z-]{1,80}\))$/i;
const colour = (value) => (COLOUR.test(value.trim()) ? value.trim() : null);
const POINTS_AT = /^url\(\s*(["']?)#([\p{L}\p{N}_][\p{L}\p{N}_.:-]{0,99})\1\s*\)/u;
/** "url(#name)" and nothing else that begins with "url". */
const target = (value) => { const found = POINTS_AT.exec(value.trim()); return found && found[0].length === value.trim().length ? `url(#${found[2]})` : null; };
const paint = (value) => {
  const found = POINTS_AT.exec(value.trim());
  if (!found) return colour(value);
  const other = colour(value.trim().slice(found[0].length));
  return `url(#${found[2]})${other ? ` ${other}` : ''}`;
};
const TURNS = byName('translate translateX translateY scale rotate skewX skewY matrix');
const transform = (value) => {
  const out = [];
  for (const [, how, inner] of value.matchAll(/([a-z]+)\s*\(([^()]*)\)/gi)) {
    const kind = TURNS.get(how.toLowerCase());
    // A turn or a move as a style sheet writes it. A percentage is of something that an attribute doesn't know.
    const all = /%|rad|turn|em/i.test(inner) ? null : numbers(inner.replace(/px|deg/gi, ' '));
    if (!kind || !all) return null;
    out.push(kind === 'translateX' ? `translate(${all} 0)` : kind === 'translateY' ? `translate(0 ${all})` : `${kind}(${all})`);
  }
  return out.length && out.length <= 20 ? out.join(' ') : null;
};
const units = oneOf('userSpaceOnUse', 'objectBoundingBox', 'strokeWidth');

/** What says how something looks: as an attribute, in `style` and in the rules of a <style>. */
const LOOK = {
  fill: paint, stroke: paint, color: colour, 'stop-color': colour, 'flood-color': colour, opacity: length, 'fill-opacity': length, 'stroke-opacity': length, 'stop-opacity': length, 'flood-opacity': length,
  'stroke-width': length, 'stroke-dashoffset': length, 'stroke-miterlimit': length, 'stroke-dasharray': (value) => (value.trim() === 'none' ? 'none' : lengths(value)), 'stroke-linecap': words, 'stroke-linejoin': words,
  'fill-rule': words, 'clip-rule': words, 'font-size': length, 'font-family': fonts, 'font-weight': weight, 'font-style': words, 'font-variant': words, 'letter-spacing': length, 'word-spacing': length,
  'baseline-shift': (value) => length(value) ?? words(value), 'text-anchor': words, 'dominant-baseline': words, 'alignment-baseline': words, 'text-decoration': words, 'text-transform': words, 'writing-mode': words, direction: words,
  display: words, visibility: words, overflow: words, 'paint-order': words, 'text-rendering': words, 'shape-rendering': words, 'color-interpolation-filters': words,
  'clip-path': target, mask: target, filter: target, 'marker-start': target, 'marker-mid': target, 'marker-end': target,
};
/** Only in a style: an attribute with this name does nothing. */
const ONLY_STYLE = { 'transform-origin': (value) => lengths(value) ?? words(value), 'transform-box': words };
/** In a style they mean the same as the attribute, and become it. */
const PLACE = { transform, x: length, y: length, cx: length, cy: length, r: length, rx: length, ry: length, width: length, height: length };
const ATTRIBUTES = new Map(Object.entries({
  ...LOOK, ...PLACE, id: name, viewBox, d: path, points: numbers, x: lengths, y: lengths, dx: lengths, dy: lengths, rotate: lengths,
  x1: length, y1: length, x2: length, y2: length, fx: length, fy: length, fr: length, offset: length,
  preserveAspectRatio: words, gradientUnits: units, gradientTransform: transform, spreadMethod: words, patternUnits: units, patternContentUnits: units, patternTransform: transform,
  clipPathUnits: units, maskUnits: units, maskContentUnits: units, filterUnits: units, markerUnits: units, markerWidth: length, markerHeight: length, refX: length, refY: length,
  orient: (value) => oneOf('auto', 'auto-start-reverse')(value) ?? length(value), pathLength: length, textLength: length, lengthAdjust: words, startOffset: length,
  stdDeviation: numbers, in: name, in2: name, result: name, mode: words, operator: words, type: words, values: numbers, tableValues: numbers,
  k1: length, k2: length, k3: length, k4: length, slope: length, intercept: length, amplitude: length, exponent: length,
}).map(([key, test]) => [key.toLowerCase(), { key, test }]));
/** Only these may be long. The tests of the others would take their time with 200,000 letters. */
const LONG = new Set(['d', 'points', 'x', 'y', 'dx', 'dy', 'rotate']);
const POINTERS = new Set(['use', 'textPath', 'linearGradient', 'radialGradient', 'pattern']);

// ---------- reading ----------
/** What HTML would take as the end of the drawing, for example <b> or <br> in a label, goes; its words stay. */
const mended = (text) => text.replace(/=\s*[“”„]([^“”„"<>]*)[“”]/g, '="$1"')
  .replace(/<\/?([a-z][\w:-]*)(?=[\s/>])[^<>]*>/gi, (tag, called) => (KNOWN.has(called.toLowerCase().replace(/^svg:/, '')) ? tag.replace(/^(<\/?)svg:/i, '$1') : ' '));

function parsed(source) {
  // eslint-disable-next-line no-control-regex
  const text = source.toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  const from = text.search(/<(?:svg:)?svg(?=[\s/>])/i);
  if (from < 0) return null;
  // What stands before it (DOCTYPE with its entities, style sheets of the document) is never read.
  const end = text.toLowerCase().lastIndexOf('</svg>');
  const body = end > from ? text.slice(from, end + 6) : text.slice(from);
  const good = new DOMParser().parseFromString(body, 'image/svg+xml');
  if (!good.getElementsByTagName('parsererror').length && good.documentElement?.localName === 'svg') return good.documentElement;
  return new DOMParser().parseFromString(mended(body), 'text/html').querySelector('svg');
}

// ---------- style sheets ----------
/** Declarations as [name, value, important]; names that are on no list are left out. `own`: values that the drawing gave a name ("--main"). */
function declared(text, own) {
  const out = [];
  for (const row of text.split(';')) {
    const at = row.indexOf(':');
    if (at < 1 || row.length > 2000) continue;
    const key = row.slice(0, at).trim().toLowerCase();
    const strong = /!important\s*$/i.test(row);
    const value = row.slice(at + 1).replace(/!important\s*$/i, '').trim();
    if (/^animation(?:-name)?$/.test(key)) { if (value !== 'none') out.push(['animation', value, false]); }
    // Once, and what stands behind a name is one colour or one number: names can't be made to grow.
    else if (key.startsWith('--')) { if (colour(value) ?? length(value)) own.set(key, value); }
    else if (/^background(?:-color)?$/.test(key)) out.push(['background', value, strong]);
    else if (key === 'font') {
      // "italic 600 14px/1.4 Inter, sans-serif" in its parts.
      const all = /^([a-z0-9 -]{0,60}?)([\d.]+(?:px|em|rem|pt|%))(?:\s?\/\s?[\d.]+[a-z%]{0,3})?\s(.+)$/i.exec(value);
      if (all) out.push(['font-size', all[2], strong], ['font-family', all[3], strong], ['font-weight', /\b(?:bold|[1-9]00)\b/i.exec(all[1])?.[0] ?? 'normal', strong], ['font-style', /\b(?:italic|oblique)\b/i.exec(all[1])?.[0] ?? 'normal', strong]);
    }
    else if (Object.hasOwn(LOOK, key) || Object.hasOwn(ONLY_STYLE, key) || Object.hasOwn(PLACE, key)) out.push([key, value, strong]);
  }
  return out;
}
const named = (value, own) => (value.includes('var(') ? value.replace(/var\(\s{0,9}(--[\w-]{1,60})\s{0,9}(?:,\s{0,9}([^(),]{1,60}|[a-z]{1,9}\([^()]{1,60}\)))?\s{0,9}\)/g, (_, key, other) => own.get(key) ?? other ?? '') : value);

function withoutRemarks(text) {
  let out = '';
  for (let at = 0; ;) {
    const from = text.indexOf('/*', at);
    const to = from < 0 ? -1 : text.indexOf('*/', from + 2);
    if (to < 0) return out + text.slice(at, from < 0 ? undefined : from);
    out += `${text.slice(at, from)} `;
    at = to + 2;
  }
}
/** In a selector: `[x="60"]`, and where an element stands among those beside it. */
const HAS = /\[\s*[\w-]{1,30}\s*(?:[~^$*|]?=\s*(?:"[^"\]]{0,60}"|'[^'\]]{0,60}'|[\w.-]{1,60})\s*)?\]/g;
const STANDS = /:(?:(?:first|last|only)-(?:child|of-type)|nth-(?:last-)?(?:child|of-type)\(\s*(?:odd|even|[\dn\s+-]{1,12})\s*\))/gi;
/**
 * The rules of all <style> elements. Selectors of names, classes, ids and the two above only; every rule with an "@" is passed over whole.
 * `lost`: the ends of selectors that we don't follow and that give a colour to something.
 */
function rulesOf(root, own, lost) {
  const rules = [];
  // Counting those beside it takes as many steps as there are elements, for each of them.
  let steps = 0;
  const many = root.getElementsByTagName('*').length ** 2;
  const sheets = [...root.getElementsByTagName('*')].filter((el) => el.localName.toLowerCase() === 'style').map((el) => el.textContent).join('\n');
  let text = withoutRemarks(sheets).replace(/<!--|-->/g, ' ');
  for (let i = 0; i < MOST.rules; i += 1) {
    const open = text.indexOf('{');
    if (open < 0) break;
    const head = text.slice(0, open);
    const semi = head.lastIndexOf(';');                                          // "@import …;" or "@charset …;" before it
    const selectors = head.slice(semi + 1).trim();
    let close = text.indexOf('}', open);
    if (selectors.startsWith('@')) {
      // Its own rules go with it.
      for (let inner = text.indexOf('{', open + 1), depth = 1; depth > 0 && close >= 0;) {
        if (inner >= 0 && inner < close) { depth += 1; inner = text.indexOf('{', inner + 1); } else if ((depth -= 1) > 0) close = text.indexOf('}', close + 1);
      }
      if (close < 0) break;
    } else {
      const body = declared(text.slice(open + 1, close < 0 ? undefined : close), own);
      for (const written of selectors.split(',', 20)) {
        const selector = written.trim().replace(/^:root$/, 'svg');
        // No "~" and "+": looking through all that stands beside each element takes seconds in a large drawing.
        const count = (sign) => (selector.match(sign) ?? []).length;
        const bare = selector.slice(0, 121).replace(HAS, '').replace(STANDS, '');
        if (count(STANDS)) steps += many;
        if (!/^[\w.#*>\s-]{0,120}$/.test(bare) || !selector || selector.split(/[\s>]+/).length > 4 || steps > 3e7) {
          // Nobody points at a picture, so what ":hover" says is not missed.
          if (lost.size < MOST.rules && !/:(?::|hover|focus|active|visited|target)/i.test(selector) && body.some(([key]) => key === 'fill')) lost.add(/^[\w.#*-]+/.exec(selector.split(/[\s>+~]+/).at(-1))?.[0] ?? '*');
          continue;
        }
        rules.push({ selector, body, rank: count(/#/g) * 10000 + (count(/\./g) + count(HAS) + count(STANDS)) * 100 + count(/(?:^|[\s>])[a-z]/gi) });
      }
      if (close < 0) break;
    }
    text = text.slice(close + 1);
  }
  return rules.sort((a, b) => a.rank - b.rank).slice(0, MOST.rules);
}

// ---------- making it anew ----------
/** It can't be drawn: it is too much for a page, or something of it would be missing. */
class TooMuch extends Error {}
const UNKNOWN = { shape: '#d5d9e2', words: '#6b7280' };                          // a colour that we can't read. Black would look as if it was meant

function copy(root) {
  const own = new Map();
  const lost = new Set();
  const rules = rulesOf(root, own, lost);
  const doc = document.implementation.createDocument(SVG, 'svg');
  const pointing = new Map();             // new element → [{ key, id }]: what it points at
  const letters = new Map();              // new element → the size of its letters in px
  let ground = '';

  const applies = (el, { selector }) => { try { return el.matches(selector); } catch { return false; } };
  /** How an element looks after the rules and its own `style`, in the order in which they win. */
  function look(from) {
    const all = [...rules.filter((rule) => applies(from, rule)).flatMap((rule) => rule.body), ...declared(from.getAttribute('style') ?? '', own)];
    const out = new Map();
    for (const strong of [false, true]) for (const [key, value, is] of all) if (is === strong) out.set(key, value);
    if (from === root) ground = colour(/#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^()]*\)|^[a-z]+$/i.exec(named(out.get('background') ?? '', own))?.[0] ?? '') ?? '';
    // It would have moved into sight: a still picture shows it where it arrives.
    if (out.has('animation')) for (const key of ['opacity', 'stroke-dashoffset', 'visibility', 'transform']) out.delete(key);
    return out;
  }
  /** In px, whatever it was: sizes that go by the size around them could grow without end from one element to the next. */
  function sizeOf(value, around) {
    const [, number, unit = 'px'] = /^([\d.]+)([a-z%]*)$/i.exec(value) ?? [];
    const px = Number(number) * ({ em: around, '%': around / 100, rem: 16, ex: around / 2, ch: around / 2, pt: 4 / 3 }[unit.toLowerCase()] ?? 1);
    return Number.isFinite(px) ? Math.min(MOST.font, px) : around;
  }
  function dress(from, to, kind, around = 16) {
    const at = [];
    const point = (key, value) => { const id = POINTS_AT.exec(value)?.[2]; if (id) at.push({ key, id }); };
    const style = new Map();
    const places = new Map();
    const unread = new Set();
    for (const [key, value] of look(from)) {
      const good = (PLACE[key] ?? LOOK[key] ?? ONLY_STYLE[key])?.(named(value, own));
      if (good) (Object.hasOwn(PLACE, key) ? places : style).set(key, good);
      else if (key === 'fill' || key === 'stroke') unread.add(key);
    }
    // No line for the ends of all lines of a group: only the line itself says that it has some.
    const skipped = (key) => key.startsWith('marker-') && !LINES.has(kind);
    for (const { name: called, localName, value } of from.attributes) {
      const key = (localName ?? called).toLowerCase().replace(/^xlink:/, '');
      if (key === 'href') {
        const id = POINTERS.has(kind) && value.trim().startsWith('#') ? name(value.trim().slice(1)) : null;
        if (id) { to.setAttribute('href', `#${id}`); at.push({ key, id }); }
        continue;
      }
      const known = called.includes(':') ? null : ATTRIBUTES.get(key);
      const good = known && !skipped(key) && (value.length <= 2000 || LONG.has(key)) ? known.test(named(value, own)) : null;
      if (good === null && (key === 'fill' || key === 'stroke') && value.trim()) unread.add(key);
      if (good === null) continue;
      to.setAttribute(known.key, good);
      if (!style.has(known.key)) point(known.key, good);
    }
    for (const [key, value] of places) to.setAttribute(key, value);
    for (const [key, value] of style) {
      if (skipped(key)) continue;
      // Without a unit it is no size in a style sheet, but everybody can see what was meant.
      to.style.setProperty(key, /^(?:font-size|letter-spacing|word-spacing)$/.test(key) && /\d$/.test(value) ? `${value}px` : value);
      point(key, value);
    }
    for (const key of unread) if (!lookOf(to, key)) to.setAttribute(key, key === 'fill' && kind !== 'text' ? UNKNOWN.shape : UNKNOWN.words);
    // The end of an animation that stays there.
    for (const child of from.children) {
      const called = child.localName.toLowerCase();
      const what = child.getAttribute('attributeName') ?? child.getAttribute('attributename') ?? '';
      if (!(called === 'set' || (called === 'animate' && child.getAttribute('fill') === 'freeze')) || !/^(?:opacity|width|height|x|y|r|cx|cy|stroke-dashoffset)$/.test(what)) continue;
      const good = length(child.getAttribute('to') ?? child.getAttribute('values')?.split(';').at(-1) ?? '');
      if (good) to.setAttribute(what, good);
    }
    const written = to.style.getPropertyValue('font-size') || to.getAttribute('font-size');
    const size = written ? sizeOf(written, around) : around;
    if (written) { to.style.removeProperty('font-size'); to.setAttribute('font-size', String(size)); }
    letters.set(to, size);
    pointing.set(to, at);
  }
  /** Whether it, or a group around it, says how it is filled. */
  const coloured = (el) => { for (let up = el; up?.nodeType === 1; up = up.parentNode) if (lookOf(up, 'fill')) return true; return false; };
  /** The words of a page inside the drawing. In a <switch> the same words stand once more as text, for those who don't show such a page. */
  const missed = (page) => !(page.parentNode.localName.toLowerCase() === 'switch' && [...page.parentNode.children].some((el) => el.localName === 'text'))
    && Boolean(page.textContent.trim()) && [...page.childNodes, ...page.querySelectorAll('*')].some((el) => !/^(?:style|script|title)$/i.test(el.localName ?? '') && [el, ...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim()));
  function add(from, into, depth) {
    if (depth > MOST.depth) throw new TooMuch('depth');
    const parent = into.localName;
    for (const node of from.childNodes) {
      if (node.nodeType === 3 || node.nodeType === 4) { if (WORDS.has(parent)) into.append(doc.createTextNode(node.data)); continue; }
      if (node.nodeType !== 1) continue;
      const called = node.localName.toLowerCase();
      if (called === 'foreignobject' && missed(node)) throw new TooMuch('words');
      if (called === 'style') { add(node, into, depth + 1); continue; }            // its rules are read already; shapes in it: it was never closed
      const kind = called === 'a' || called === 'switch' ? (WORDS.has(parent) ? 'tspan' : 'g') : HOLDS.get(called) ?? PLAIN.get(called);
      if (!kind) continue;
      // Where only words can stand, or nothing at all, the next shape comes behind it.
      let place = into;
      const holds = (el) => (WORDS.has(el.localName) ? INSIDE_TEXT.has(kind) : !PLAIN.has(el.localName.toLowerCase()) || kind === 'title' || kind === 'desc');
      while (!holds(place)) place = place.parentNode;
      const made = doc.createElementNS(SVG, kind);
      dress(node, made, kind, letters.get(place));
      place.append(made);
      if (lost.size && SHAPES.has(kind) && !coloured(made) && [...lost].some((selector) => applies(node, { selector }))) throw new TooMuch('colours');
      add(node, made, depth + 1);
    }
  }
  const top = doc.documentElement;
  dress(root, top, 'svg');
  add(root, top, 1);
  if (ground) {
    const sheet = doc.createElementNS(SVG, 'rect');
    for (const [key, value] of [['x', '-50%'], ['y', '-50%'], ['width', '200%'], ['height', '200%'], ['fill', ground], ['stroke', 'none']]) sheet.setAttribute(key, value);
    top.prepend(sheet);
    pointing.set(sheet, []);
  }
  // A ground of its own that reaches to every edge: then it needs no sheet around it.
  const whole = (el, key) => { const value = el.getAttribute(key) ?? ''; const [, , w, h] = numbersIn(top.getAttribute('viewBox')); return value === '100%' || (parseFloat(value) || 0) >= ((key === 'width' ? w : h) ?? Infinity); };
  const below = [...top.children].find((el) => SHAPES.has(el.localName));
  return { top, pointing, full: Boolean(ground) || (below?.localName === 'rect' && whole(below, 'width') && whole(below, 'height') && lookOf(below, 'fill') !== 'none') };
}

// ---------- weighing ----------
/** What costs more than a shape: it is drawn into a picture of its own first. */
const EXTRA = { filter: 400, mask: 60, pattern: 40, clipPath: 40 };
const GRADIENT = /Gradient$/;
/** What can stand behind each kind of reference. */
const FITS = {
  href: (el) => !/^(?:fe|filter$)/.test(el.localName), 'clip-path': (el) => el.localName === 'clipPath', mask: (el) => el.localName === 'mask', filter: (el) => el.localName === 'filter' && mild(el),
  marker: (el) => el.localName === 'marker', paint: (el) => GRADIENT.test(el.localName) || (el.localName === 'pattern' && visible(el)),
};
const fits = (key) => FITS[key.startsWith('marker-') ? 'marker' : key === 'fill' || key === 'stroke' ? 'paint' : key];
function mild(filter) {
  const all = [...filter.children];
  const size = ['x', 'y', 'width', 'height'].map((key) => filter.getAttribute(key)).filter(Boolean);
  return all.length > 0 && all.length <= 12 && all.flatMap((step) => numbersIn(step.getAttribute('stdDeviation'))).every((blur) => blur <= MOST.blur)
    && (filter.getAttribute('filterUnits') === 'userSpaceOnUse' || size.every((value) => Math.abs(parseFloat(value)) <= (value.endsWith('%') ? 400 : 4)));
}
/** A tile that is too small to be seen comes a million times. One that takes its size from another is not followed. */
function visible(pattern) {
  const least = pattern.getAttribute('patternUnits') === 'userSpaceOnUse' ? 1 : 0.01;
  return ['width', 'height'].every((key) => { const value = pattern.getAttribute(key) ?? ''; return !value.endsWith('%') && parseFloat(value) >= least; }) && !/scale|matrix|skew/.test(pattern.getAttribute('patternTransform') ?? '');
}
const lookOf = (el, key) => el.style.getPropertyValue(key) || el.getAttribute(key) || '';
const MEASURES = ['d', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry'];
/** `far`: no number of a shape is larger. `long`: its edge is not longer. `corners`: how many it has. Without its turns, and more rather than less. */
function measured(el) {
  let [far, long] = [0, 0];
  for (const key of MEASURES) for (const value of numbersIn(el.getAttribute(key))) { far = Math.max(far, Math.abs(value)); long += Math.abs(value) * 4; }
  if (el.localName === 'text') far += (parseFloat(el.getAttribute('font-size')) || 16) * el.textContent.length;
  return { far, long, corners: numbersIn(el.getAttribute('d') ?? el.getAttribute('points')).length / 2 + 2 };
}
/** How many times larger an element shows what is in it. */
function growth(el, view) {
  let times = 1;
  for (const [, kind, inner] of (el.getAttribute('transform') ?? '').matchAll(/(scale|matrix)\(([^)]*)\)/g)) times *= Math.max(...numbersIn(inner).slice(0, kind === 'scale' ? 2 : 4).map(Math.abs));
  const box = numbersIn(el.getAttribute('viewBox'));
  return box.length === 4 && el.parentNode?.nodeType === 1 ? times * Math.max(1, view / Math.min(box[2], box[3])) : times;
}

/**
 * Takes out what points at nothing or at something too heavy. Throws when all of it together is more than a page can carry, else says
 * what it weighs. `view`: its longer side. */
function weigh({ top, pointing }, view) {
  const ids = new Map();
  for (const el of pointing.keys()) if (el.id && !ids.has(el.id)) ids.set(el.id, el);
  for (const [el, all] of pointing) {
    pointing.set(el, all.filter(({ key, id }) => {
      const to = ids.get(id);
      if (to && fits(key)(to)) return true;
      // A shape without its pattern stays to be seen.
      const other = key === 'fill' || key === 'stroke' ? /\)\s+(\S.*)$/.exec(lookOf(el, key))?.[1] ?? (key === 'fill' ? UNKNOWN.shape : UNKNOWN.words) : '';
      el.style.removeProperty(key);
      if (other) el.setAttribute(key, other); else el.removeAttribute(key);
      return false;
    }));
  }
  const known = new Map();
  const open = new Set();
  let filters = 0;
  function cost(el) {
    if (known.has(el)) return known.get(el);
    if (open.has(el)) throw new TooMuch('circle');
    open.add(el);
    let sum = 1 + (EXTRA[el.localName] ?? 0) + (el.localName === 'text' ? el.textContent.length / 5 : 0);
    let deep = 0;
    let { far, long, corners } = measured(el);
    if (corners > MOST.corners) throw new TooMuch('corners');
    const holds = (inner) => { sum += inner.sum; far = Math.max(far, inner.far); long += inner.long; deep = Math.max(deep, inner.deep); };
    for (const child of el.children) holds(cost(child));
    const inside = sum;
    const all = pointing.get(el);
    for (const { key, id } of all) {
      const other = cost(ids.get(id));
      if (key === 'href') { holds(other); continue; }
      // A shadow of something much larger than the drawing takes seconds, and so do many. Without them the drawing is still the same.
      if (key === 'filter' && (far > view * 4 || (filters += 1) > MOST.filters)) { el.removeAttribute(key); el.style.removeProperty(key); continue; }
      // The colour of a group goes to everything in it, the end of a line to every corner.
      sum += other.sum * (key.startsWith('marker') ? corners : key === 'fill' || key === 'stroke' ? inside : 1);
      deep = Math.max(deep, other.deep);
    }
    if (parseFloat(lookOf(el, 'opacity') || 1) < 1) sum += 20;
    // Every dash is drawn, also where nobody sees it. Dashes that come too often are a line without dashes to the eye.
    const dashes = numbersIn(lookOf(el, 'stroke-dasharray'));
    if (dashes.length) {
      const many = long / dashes.reduce((so, value) => so + Math.max(0, value), 0);
      if (many < MOST.dashes) sum += many; else { el.removeAttribute('stroke-dasharray'); el.style.setProperty('stroke-dasharray', 'none'); }
    }
    open.delete(el);
    const times = growth(el, view);
    const out = { sum, deep: deep + 1, far: far * times, long: long * times };
    if (out.deep > MOST.depth || out.sum > MOST.cost) throw new TooMuch('cost');
    known.set(el, out);
    return out;
  }
  if (top.textContent.length > MOST.words) throw new TooMuch('words');
  return cost(top).sum;
}

// ---------- size and words ----------
/** How far the shapes reach, for a drawing that says nothing about its size. Turns and moves are not looked at. */
function extent(top) {
  let [w, h] = [0, 0];
  const at = (el, key) => parseFloat(el.getAttribute(key)) || 0;
  for (const el of top.querySelectorAll('*')) {
    w = Math.max(w, at(el, 'x') + at(el, 'width'), at(el, 'cx') + (at(el, 'r') || at(el, 'rx')), at(el, 'x1'), at(el, 'x2'));
    h = Math.max(h, at(el, 'y') + at(el, 'height'), at(el, 'cy') + (at(el, 'r') || at(el, 'ry')), at(el, 'y1'), at(el, 'y2'));
    numbersIn(el.getAttribute('points')).forEach((value, i) => { if (i % 2) h = Math.max(h, value); else w = Math.max(w, value); });
  }
  return w && h ? [w + 10, h + 10] : [300, 150];
}
/** Gives the drawing its place, and says how large it wants to be: as it says itself, but no icon of 24 px and no poster. */
function sized(top) {
  const px = (key) => (/^[\d.]+(?:px)?$/.test(top.getAttribute(key) ?? '') ? parseFloat(top.getAttribute(key)) : 0);
  let box = numbersIn(top.getAttribute('viewBox'));
  if (box.length !== 4) box = [0, 0, ...(px('width') && px('height') ? [px('width'), px('height')] : extent(top))];
  const [, , w, h] = box;
  if (!(w > 0 && h > 0) || w / h > 25 || h / w > 25) return null;
  const width = Math.max(px('width') || w, 200 * Math.min(1, w / h));
  const k = Math.min(1, 900 / width, (700 * w) / (width * h));
  for (const key of ['x', 'y', 'transform', 'preserveAspectRatio']) top.removeAttribute(key);
  for (const [key, value] of [['viewBox', box.join(' ')], ['width', w], ['height', h]]) top.setAttribute(key, String(value));
  if (!lookOf(top, 'font-family') && !lookOf(top, 'font')) top.setAttribute('font-family', '-apple-system, system-ui, sans-serif');
  return { w: Math.round(width * k), h: Math.round((width * k * h) / w) };
}
const plain = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 200).toWellFormed();

/**
 * The drawing in `source`, made anew: { svg, w, h, name, says, full, weight } or null. `svg` is a text for a Blob of the type image/svg+xml, `w` and `h` the
 * size it wants in px, `name` its title ("" without one), `says` the words in it, `full`: it paints its own ground, `weight`: for `quick`.
 */
export function read(source) {
  if (source.length > MOST.letters) return null;
  const root = parsed(source);
  if (!root || root.getElementsByTagName('*').length > MOST.elements) return null;
  try {
    const made = copy(root);
    const { top } = made;
    const size = [...made.pointing.keys()].some((el) => SHAPES.has(el.localName)) ? sized(top) : null;
    if (!size) return null;
    const weight = weigh(made, Math.max(...numbersIn(top.getAttribute('viewBox')).slice(2)));
    const first = (tag) => [...top.children].find((el) => el.localName === tag)?.textContent ?? '';
    const says = [first('desc'), ...[...top.querySelectorAll('text')].map((el) => [...el.childNodes].map((node) => node.textContent).join(' '))].map(plain).filter(Boolean);
    return { svg: new XMLSerializer().serializeToString(top), ...size, name: plain(first('title')), says: [...new Set(says)], full: made.full, weight };
  } catch (error) {
    if (error instanceof TooMuch) return null;
    throw error;
  }
}

const TRY = 160;                          // px: a drawing is painted this small first
const SLOW = 12;                          // milliseconds that this may take. On the page it has about seventy times as many points
const ENOUGH = 2000;                      // milliseconds for all that were too slow, as long as the page is open
let wasted = 0;
/**
 * Whether WebKit paints `img` quickly enough. Weighing knows how many shapes there are but not how much they cover, and a thousand gradients over
 * each other would stop the whole page. So it is tried out, small. A Mac that is busy with a model gets a few more goes.
 * Trying takes time too: after many that were too slow, only light ones are tried.
 */
export function quick(img, { w, h, weight }) {
  if (wasted > ENOUGH && weight > 800) return false;
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const paint = (most) => {
    const k = most / Math.max(w, h);
    canvas.width = Math.ceil(w * k);
    canvas.height = Math.ceil(h * k);
    const from = performance.now();
    pen.drawImage(img, 0, 0, canvas.width, canvas.height);
    pen.getImageData(0, 0, 1, 1);                                                // now it has to be done
    return performance.now() - from;
  };
  const from = performance.now();
  let time = paint(8);                                                           // the first time it also loads its letters
  if (time <= SLOW * 20) for (let i = 0; i < 5; i += 1) {
    time = paint(TRY);
    if (time <= SLOW) return true;
    if (time > SLOW * 8) break;
  }
  wasted += performance.now() - from;
  return false;
}
