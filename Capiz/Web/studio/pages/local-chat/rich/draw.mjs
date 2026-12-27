// Capiz › Chat: the tools that every kind of figure uses (flowchart, mind map, sequence, timeline, gantt, pie, chart).
//
// A figure is made from a model's words, and those can be anybody's: a web page or a document can make it write what it wants. So a kind never
// puts a word into an attribute, and `svg` takes only what is on its lists. There are no addresses, no references ("url(#…)"), no `id`, no `style`
// and no colours: a kind draws its own arrowheads as paths and names classes (`hs-lc-…`, `is-…`), and figure.css gives them the colours of the theme.
//
// `svg` throws when it is given something else, also a number that is none (NaN). For a kind that is simply "I can't draw this": figure.mjs
// catches it and shows the block as code.

/** The colours of figures: the classes `hs-lc-c-<name>` in figure.css. */
export const NAMES = Object.freeze(['violet', 'teal', 'amber', 'blue', 'rose', 'green', 'gray']);

// ---------- elements ----------
const SVG = 'http://www.w3.org/2000/svg';
const TAGS = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'line', 'path', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc']);
const number = (value) => (typeof value === 'number' ? Number.isFinite(value) : /^-?\d+(\.\d+)?(em|px|%)?$/.test(value));
const numbers = (value) => /^[\d\s,.eE+-]+$/.test(value) && !/^\s*$/.test(value);
const word = (...words) => (value) => words.includes(value);
const RULES = {
  class: (value) => /^(?:(?:hs-lc-|is-)[a-z0-9-]+(?: |$))+$/.test(value),
  d: (value) => /^[MmLlHhVvCcSsQqTtAaZz\d\s,.eE+-]+$/.test(value),
  transform: (value) => /^(?:(?:translate|scale|rotate)\([\d\s,.eE+-]+\)\s*)+$/.test(value),
  points: numbers, viewBox: numbers, 'stroke-dasharray': numbers,
  'text-anchor': word('start', 'middle', 'end'), 'dominant-baseline': word('auto', 'middle', 'central', 'hanging', 'alphabetic'),
  'stroke-linecap': word('butt', 'round', 'square'), 'stroke-linejoin': word('miter', 'round', 'bevel'), 'vector-effect': word('non-scaling-stroke'),
  fill: word('none', 'currentColor'), stroke: word('none', 'currentColor'), preserveAspectRatio: word('none', 'xMidYMid meet', 'xMinYMin meet'),
  role: word('img', 'group', 'list', 'listitem', 'presentation'), focusable: word('false'), 'aria-hidden': word('true', 'false', true, false), 'aria-label': (value) => typeof value === 'string',
  direction: word('ltr', 'rtl'),
};
for (const name of ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy', 'width', 'height', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'font-size', 'font-weight', 'textLength']) RULES[name] = number;

/**
 * One element: `svg('g', { class: 'hs-lc-c-teal' }, svg('rect', { x: 0, y: 0, width: 80, height: 30, rx: 6 }), svg('text', {}, 'Any words'))`.
 * Attributes that are null, undefined or false are left out. A text becomes letters, whatever stands in it; empty children are passed over, lists opened.
 */
export function svg(tag, attributes = {}, ...children) {
  if (!TAGS.has(tag)) throw new TypeError(`no element ${tag} in a figure`);
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (!Object.hasOwn(RULES, name)) throw new TypeError(`no attribute ${name} in a figure`);
    if (value === null || value === undefined || value === false) continue;
    const text = String(value);
    if (!RULES[name](typeof value === 'number' ? value : text)) throw new TypeError(`not a value for ${name}: ${text.slice(0, 80)}`);
    el.setAttribute(name, text);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    el.append(typeof child === 'object' ? child : document.createTextNode(String(child)));
  }
  return el;
}

// ---------- how wide words are ----------
const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const signs = (text) => Array.from(segments.segment(text), (part) => part.segment);
export const LINE = 1.35;               // the height of a line, times the size of its letters

// Without a canvas (tests in Node): how wide a sign is, times the size, in a font like the one of macOS.
const NARROW = [[/[ijlI.,:;'’|!]/u, 0.27], [/[ftr()[\]{}/\\\-"“”*]/u, 0.38], [/[mwMW@%—]/u, 0.88], [/\s/u, 0.28], [/\d/u, 0.62]];
function wideness(sign) {
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F/u.test(sign) && !/^[\d#*©®™]$/u.test(sign)) return 1.45;
  const letter = sign.replace(/[\p{M}\p{Cf}\p{Cc}]/gu, '');
  if (!letter) return 0;
  if (/[\u1100-\u11FF\u2E80-\uA4CF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFF}]/u.test(letter)) return 1;
  // Joined letters are drawn closer together than they stand alone.
  if (/\p{Script=Arabic}/u.test(letter)) return 0.48;
  const known = NARROW.find(([pattern]) => pattern.test(letter));
  if (known) return known[1];
  return /\p{Lu}/u.test(letter) ? 0.68 : /\p{L}/u.test(letter) ? 0.56 : 0.62;
}

let pen;                                // undefined: not looked for yet. null: there is none
let family = { name: '', at: -Infinity };
function canvas(size, weight) {
  if (pen === undefined) pen = globalThis.document?.createElement?.('canvas')?.getContext?.('2d') ?? null;
  if (!pen) return null;
  // The theme can change the font. Asked now and then only: it makes WebKit set the whole page.
  if (performance.now() - family.at > 1000) family = { name: getComputedStyle(document.querySelector('.hs-lc-prose') ?? document.body).fontFamily, at: performance.now() };
  pen.font = `${weight} ${size}px sans-serif`;
  pen.font = `${weight} ${size}px ${family.name}`;
  return pen;
}

const LONG = 1000;                      // letters
/** The room that words take in the page's font, in px. With "\n" in it: of all the lines together. */
export function measure(text, { size = 13, weight = 500 } = {}) {
  const rows = String(text).split('\n');
  const on = canvas(size, weight);
  const whole = (row) => (on ? on.measureText(row).width : signs(row).reduce((sum, sign) => sum + wideness(sign), 0) * size * (weight >= 600 ? 1.04 : 1));
  // Nothing is ever as wide as that. For letters that keep switching their direction (turns.mjs) WebKit needs seconds, so the rest is only guessed.
  const width = (row) => (row.length > LONG ? (whole(row.slice(0, LONG)) * row.length) / LONG : whole(row));
  return { w: Math.max(...rows.map(width)), h: rows.length * size * LINE };
}

// ---------- lines ----------
const MOST_LINES = 5;
const WIDE = /[\u2E80-\uA4CF\uF900-\uFAFF\uFF01-\uFF60\u{20000}-\u{3FFFF}]/u;
/** The pieces between which a line may break. In Chinese and Japanese that is after every sign. */
function pieces(row) {
  return row.split(/(?<=[\s\-/·])/u).flatMap((part) => (WIDE.test(part) ? signs(part) : [part])).filter(Boolean);
}

/** `text` in lines of at most `most` px, at most five; if more was there, the last one ends with "…". "\n" begins a new line. No words: no lines. */
export function wrap(text, most, font) {
  const fits = (row) => measure(row, font).w <= most;
  // Five lines never show more than this, and a stranger's word can be without end.
  const all = String(text).toWellFormed();
  const source = all.slice(0, 2000).toWellFormed();
  const out = [];
  let row = '';
  const next = () => { if (row.trim()) out.push(row.trim()); row = ''; };
  for (const part of source.split('\n')) {
    for (const piece of pieces(part)) {
      if (out.length > MOST_LINES) break;
      if (fits((row + piece).trimEnd())) { row += piece; continue; }
      next();
      if (fits(piece.trimEnd())) { row = piece; continue; }
      // One word that is wider than a line. A single sign always gets its place.
      for (const sign of signs(piece)) {
        if (row && !fits(row + sign)) next();
        if (out.length > MOST_LINES) break;
        row += sign;
      }
    }
    next();
  }
  if (out.length <= MOST_LINES && source.length === all.length) return out;
  const last = signs(out[MOST_LINES - 1] ?? out.at(-1) ?? '');
  while (last.length && !fits(`${last.join('').trimEnd()}…`)) last.pop();
  return [...out.slice(0, Math.min(out.length, MOST_LINES) - 1), `${last.join('').trimEnd()}…`];
}

/** How wide and how high these lines are together. */
export const widest = (rows, font) => Math.max(0, ...rows.map((row) => measure(row, font).w));
export const high = (rows, font) => rows.length * font.size * LINE;
/** Lines below each other from `top` on, as elements. */
export function words(rows, x, top, { size, weight }, { anchor = 'start', name = 'text' } = {}) {
  return rows.map((row, i) => svg('text', { class: `hs-lc-fig-${name}`, x, y: top + size * (LINE * (i + 0.5) + 0.35), 'text-anchor': anchor, 'font-size': size, 'font-weight': weight }, row));
}

// ---------- words ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', semi: ';', colon: ':', hellip: '…', euro: '€', pound: '£', deg: '°', times: '×', divide: '÷', plusmn: '±', le: '≤', ge: '≥', rarr: '→', larr: '←', harr: '↔', check: '✓' };
/** `&quot;`, and as mermaid writes them: `#quot;`, `#35;`. */
const ENTITY = /[&#](#?x[0-9a-f]{1,6}|#?\d{1,7}|[a-z]{2,6});/gi;
function decoded(whole, name) {
  const code = /^#?x/i.test(name) ? parseInt(name.replace(/^#?x/i, ''), 16) : /^#?\d/.test(name) ? Number(name.replace('#', '')) : NaN;
  if (Number.isNaN(code)) return Object.hasOwn(ENTITIES, name.toLowerCase()) ? ENTITIES[name.toLowerCase()] : whole;
  return code >= 32 && code <= 0x10FFFF ? String.fromCodePoint(code).toWellFormed() : '';
}
const FORMAT = /<\/?(?:a|b|big|center|code|del|div|em|font|i|kbd|li|mark|p|s|small|span|strong|sub|sup|u|ul)(?:\s[^<>]*)?\/?>/gi;
const ICON = /(?:^|(?<=\s))(?:fa[bdlrs]?:fa-[\w-]+|(?:mdi|logos|carbon):[\w-]+)(?=\s|$)/g;
// Takes no place, or turns the order of what stands there around. The joiners of emoji and some scripts stay. As `ChatText.line` in Swift.
const HIDDEN = /[\p{Cf}\p{Cc}\p{Co}\u2800]/gu;
const QUOTES = [['"`', '`"'], ['"', '"'], ["'", "'"], ['“', '”'], ['„', '“'], ['«', '»'], ['`', '`']];

/**
 * The words of a label without what is only writing: quotation marks around it (also a single one that the model forgot to close), entities,
 * markdown signs, tags and icons. `<br/>` and a written "\n" become a real "\n", which `wrap` and `measure` understand. The result is a text for
 * `svg('text', …)` or `textContent`, nothing in it is safe as HTML.
 */
export function label(text) {
  let out = String(text ?? '').toWellFormed().trim();
  const pair = QUOTES.find(([open, close]) => out.length > open.length + close.length - 1 && out.startsWith(open) && out.endsWith(close));
  if (pair) out = out.slice(pair[0].length, out.length - pair[1].length);
  else if (/^"[^"]*$|^[^"]*"$/.test(out)) out = out.replace('"', '');
  out = out.replace(/<br\s*\/?>|\\n/gi, '\n').replace(FORMAT, '').replace(/\\"/g, '"').replace(ICON, '')
    .replace(/!?\[([^[\]]*)\]\([^()\s]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, '$2').replace(/`([^`\n]+)`/g, '$1')
    .replace(/(?<![\p{L}\p{N}*_])([*_])(?=[^\s*_])([^\n*_]*[^\s*_])\1(?![\p{L}\p{N}*_])/gu, '$2');
  // Last, and once: what an entity says is a sign that was meant as one.
  return out.replace(ENTITY, decoded).split('\n').map((row) => row.replace(/\s+/g, ' ').replace(HIDDEN, (sign) => (sign === '\u200C' || sign === '\u200D' ? sign : '')).trim()).join('\n').trim();
}

// ---------- the block ----------
/** `%%{init: …}%%` can go over several lines. Its line breaks stay, so that the numbers of the lines are right. */
function withoutInit(source) {
  let out = '';
  let at = 0;
  for (;;) {
    const from = source.indexOf('%%{', at);
    const to = from < 0 ? -1 : source.indexOf('}%%', from);
    if (to < 0) return out + source.slice(at);
    out += source.slice(at, from) + source.slice(from, to).replace(/[^\n]+/g, '');
    at = to + 3;
  }
}

const STYLES = /^\s*(?:style|classDef|linkStyle)\b/;
/** Where a line ends inside itself: at each ";" that stands in no quotation marks, in no brackets and at the end of no entity. */
function ends(line) {
  const find = (brackets) => {
    const found = [];
    let depth = 0;
    let from = 0;
    for (let i = 0; i < line.length; i += 1) {
      const c = line[i];
      if (c === '"') { const close = line.indexOf('"', i + 1); if (close > 0) i = close; continue; }
      if (brackets && '([{'.includes(c)) depth += 1;
      if (brackets && ')]}'.includes(c)) depth -= 1;
      if (c === '%' && line[i + 1] === '%' && (i === 0 || /\s/.test(line[i - 1]))) { found.push({ from, to: i }); return { found, whole: depth === 0 }; }
      if (c !== ';' || depth > 0) continue;
      // "#333;" is a colour there and a letter elsewhere.
      if (!STYLES.test(line.slice(from, i)) && /[&#](?:#?x[0-9a-f]{1,6}|#?\d{1,7}|[a-z]{2,6})$/i.test(line.slice(Math.max(from, i - 9), i))) continue;
      found.push({ from, to: i });
      from = i + 1;
    }
    found.push({ from, to: line.length });
    return { found, whole: depth === 0 };
  };
  if (!line.includes(';') && !line.includes('%%')) return [{ from: 0, to: line.length }];
  const { found, whole } = find(true);
  return whole ? found : find(false).found;             // a ")" of a smiley is no bracket
}

// Only there a line "title …" is the title. In a flowchart it can be a box, in a mind map a thought.
const TITLED = /^(?:pie|gantt|timeline|xychart|sequenceDiagram)/i;

/**
 * A block as its kind reads it, without comments, `%%{init}%%` and front matter:
 *   head    the first line, whole ("flowchart TD"); its first word says which kind it is. "" if there is nothing
 *   rest    the others that are not empty: { n: the number of the line in `source`, from 1 · indent: in columns, a tab counts to the next 4 · text }
 *   title   of the front matter, or of a line "title …" (then it is not in `rest`), or behind "title" in the head of a pie. "" without one
 */
export function lines(source) {
  const rows = withoutInit(String(source ?? '').toWellFormed()).split(/\r\n?|\n/);
  let title = '';
  let first = rows.findIndex((row) => row.trim());
  if (first >= 0 && rows[first].trim() === '---') {
    const last = rows.findIndex((row, i) => i > first && row.trim() === '---');
    if (last > 0) {
      title = label(/^\s*title\s*:\s*(.+)$/.exec(rows.slice(first + 1, last).find((row) => /^\s*title\s*:/.test(row)) ?? '')?.[1]);
      first = last + 1;
    }
  }
  const all = [];
  for (let n = Math.max(first, 0); n < rows.length; n += 1) {
    const row = rows[n];
    let indent = 0;
    for (const c of row) { if (c === ' ') indent += 1; else if (c === '\t') indent += 4 - (indent % 4); else break; }
    for (const { from, to } of ends(row)) { const text = row.slice(from, to).trim(); if (text) all.push({ n: n + 1, indent, text }); }
  }
  // Some models write the word of the block once more.
  if (all[0]?.text === 'mermaid') all.shift();
  let head = all.shift()?.text ?? '';
  if (TITLED.test(head)) {
    const behind = /\stitle\s+(.+)$/i.exec(head);
    if (behind) { title ||= label(behind[1]); head = head.slice(0, behind.index); }
    const at = all.findIndex((line) => /^title(?:\s*:\s*|\s+)\S/i.test(line.text));
    if (at >= 0) title = label(all.splice(at, 1)[0].text.replace(/^title(?:\s*:\s*|\s+)/i, '')) || title;
  }
  return { head, rest: all, title: title.replace(/\n/g, ' ') };
}
