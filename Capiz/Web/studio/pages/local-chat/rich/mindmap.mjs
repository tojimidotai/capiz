// Capiz › Chat: a mind map of a mermaid block. The thought in the middle, a colour for every branch, and only the first step in boxes: what is
// further out are words at the end of a line. In a narrow column all branches go to the right, and in a very narrow one the map becomes a list
// with the thought above it.
import { label, measure, NAMES, svg, wrap } from './draw.mjs';

export const kinds = ['mindmap'];
export const STRINGS = {
  mindmapName: 'Mind map',
  mindmapList: '{name}: {list}',
};

const MOST_BOXES = 150;
const MOST_LINES = 300;

// ---------- the reader ----------
const SHAPES = [['((', '))'], ['))', '(('], ['{{', '}}'], ['[', ']'], ['(', ')'], [')', '(']];
/** `root((Which laptop))` → "Which laptop". But "Costs (per year)" and "print(x)" are words with a bracket in them. */
function wordsOf(text) {
  const [, id, rest] = /^([^\s()[\]{}"]*)([()[{].*)$/s.exec(text) ?? [];
  for (const [open, shut] of rest ? SHAPES : []) {
    if (!rest.startsWith(open) || !rest.endsWith(shut) || rest.length <= open.length + shut.length) continue;
    const inner = rest.slice(open.length, -shut.length);
    if (!id || /^(?:root|[a-z]{1,3}\d*|\w*\d|\w*_\w*)$/i.test(id) || /^\p{Lu}|["\s]/u.test(inner)) return label(inner);
  }
  return label(text);
}

/** The block as a tree: { text, kids: [ … ] }, or null if it holds nothing or too much. */
export function read(block) {
  if (block.rest.length > MOST_LINES) return null;
  const first = /^\S+\s+(\S.*)$/.exec(block.head)?.[1];
  const rows = [...(first ? [{ indent: -1, text: first }] : []), ...block.rest];
  let root = null;
  let count = 0;
  let above = [];                                // the way down to the last thought
  for (const { indent, text } of rows) {
    if (/^(?:::|classDef\b|class\s|style\s|accTitle|accDescr|```)/.test(text)) continue;
    const bare = text.replace(/\s*:::\s*[\w\s-]+$/, '').replace(/\s*::icon\([^)]*\)\s*$/, '').replace(/^(?:[-*+•]|#+)\s+/, '');
    // A number stays: "1. Weltkrieg" and "2. Weltkrieg" are two things. The shape begins behind it.
    const [, no = '', words] = /^(\d+[.)]\s+)?(.*)$/s.exec(bare);
    const inner = wordsOf(words);
    const said = inner && no + inner;
    if (!said) continue;
    const one = { text: said, indent, kids: [] };
    count += 1;
    if (!root) { root = one; above = [one]; continue; }
    while (above.length > 1 && above.at(-1).indent >= indent) above.pop();
    above.at(-1).kids.push(one);
    above.push(one);
  }
  return !root || !root.kids.length || count > MOST_BOXES ? null : root;
}

// ---------- where everything stands ----------
const LOOKS = [{ size: 14, weight: 600, row: 19, x: 18, y: 11 }, { size: 13, weight: 600, row: 18, x: 13, y: 8 }, { size: 13, weight: 500, row: 17, x: 5, y: 3 }];
const lookOf = (depth) => LOOKS[Math.min(depth, 2)];
const STEP = [44, 34, 26];                       // from one depth to the next
const even = (value) => 2 * Math.ceil(value / 2);
const sum = (list) => list.reduce((all, value) => all + value, 0);

/** Every thought with its size: { rows, w, h, depth, branch, kids }. */
function sized(one, most, depth = 0, branch = -1) {
  const look = lookOf(depth);
  const rows = wrap(one.text, Math.max(60, most(depth)), look);
  const w = Math.max(...rows.map((row) => measure(row, look).w), 8);
  return { text: one.text, rows, depth, branch, look, w: even(w + 2 * look.x), h: even(rows.length * look.row + 2 * look.y), kids: one.kids.map((kid, i) => sized(kid, most, depth + 1, depth ? branch : i)) };
}

const space = (depth) => (depth ? depth > 1 ? 2 : 4 : 18);      // between two that hang at the same thought
function reach(one) {
  const kids = one.kids.map(reach);
  one.tall = Math.max(one.h, sum(kids) + space(one.depth) * Math.max(0, kids.length - 1));
  return one.tall;
}
/** Puts the thoughts of `kids` beside `from`, top to bottom in the height that starts at `y`. */
function spread(from, kids, side, y) {
  let top = y;
  for (const kid of kids) {
    kid.side = side;
    kid.x = side > 0 ? from.x + from.w + STEP[Math.min(from.depth, 2)] : from.x - STEP[Math.min(from.depth, 2)] - kid.w;
    const inner = sum(kid.kids.map((one) => one.tall)) + space(kid.depth) * Math.max(0, kid.kids.length - 1);
    spread(kid, kid.kids, side, top + (kid.tall - inner) / 2);
    const [first, last] = [kid.kids[0], kid.kids.at(-1)];
    // In the middle of what hangs at it, as far as its own height lets it.
    const middle = first ? (first.y + first.h / 2 + last.y + last.h / 2) / 2 : top + kid.tall / 2;
    kid.y = Math.max(top, Math.min(top + kid.tall - kid.h, middle - kid.h / 2));
    top += kid.tall + space(from.depth);
  }
}

/** Branches to both sides, or (`sides` 1) only to the right. */
function around(root, most, sides) {
  const top = sized(root, () => most);
  reach(top);
  const heights = top.kids.map((kid) => kid.tall + space(0));
  let right = heights.length;
  if (sides === 2 && heights.length > 1) {
    // The first ones to the right, as many as make both sides about the same height.
    let least = Infinity;
    for (let i = 1; i < heights.length; i += 1) { const more = Math.abs(sum(heights.slice(0, i)) - sum(heights.slice(i))); if (more < least) { least = more; right = i; } }
  }
  Object.assign(top, { x: 0, y: -top.h / 2 });
  for (const [kids, side] of [[top.kids.slice(0, right), 1], [top.kids.slice(right), -1]]) spread(top, kids, side, -(sum(kids.map((kid) => kid.tall)) + space(0) * Math.max(0, kids.length - 1)) / 2);
  return top;
}

const INDENT = 24;
/** The thought above, everything else below each other like a list. */
function listed(root, width) {
  const top = sized(root, (depth) => Math.min(depth ? 420 : 320, width - depth * INDENT - 2 * lookOf(depth).x));
  let y = 0;
  const put = (one, x) => { Object.assign(one, { x, y, side: 0 }); y += one.h + (one.depth ? 4 : 10); one.kids.forEach((kid, i) => { if (i && !one.depth) y += 8; put(kid, x + INDENT); }); };
  put(top, 0);
  return top;
}

const all = (one) => [one, ...one.kids.flatMap(all)];
/** The best plan for the room there is: { w, h, list: thoughts with x, y, w, h, side, depth, branch, kids }. */
export function place(root, width) {
  const boxed = (top) => {
    const list = all(top);
    const [left, up] = [Math.min(...list.map((one) => one.x)), Math.min(...list.map((one) => one.y))];
    for (const one of list) { one.x -= left; one.y -= up; }
    return { list, w: Math.max(...list.map((one) => one.x + one.w)), h: Math.max(...list.map((one) => one.y + one.h)) };
  };
  for (const [sides, most] of [[2, 170], [2, 120], [1, 170], [1, 130]]) {
    const plan = boxed(around(root, most, sides));
    // One side alone gets high; a list is easier to read then.
    if (plan.w <= width && (sides === 2 || plan.h <= 2 * width)) return plan;
  }
  return boxed(listed(root, Math.max(width, 200)));
}

// ---------- drawing ----------
const COLORS = NAMES.filter((name) => name !== 'gray');
const round = (value) => Math.round(value * 100) / 100;

/** The line from a thought to one that hangs at it. */
function branch(from, to) {
  const y = round(to.y + to.h / 2);
  if (!to.side) {
    const x = from.x + 11;
    return `M${x} ${round(from.y + from.h)}V${y - 7}Q${x} ${y} ${x + 7} ${y}H${to.x}`;
  }
  const [x1, x2] = to.side > 0 ? [from.x + from.w, to.x] : [from.x, to.x + to.w];
  const y1 = round(from.y + from.h / 2);
  const bow = (x2 - x1) * 0.55;
  return `M${round(x1)} ${y1}C${round(x1 + bow)} ${y1} ${round(x2 - bow)} ${y} ${round(x2)} ${y}`;
}

export function draw(block, { t, width }) {
  const root = read(block);
  if (!root) return null;
  const edge = 2;
  const { list, w, h } = place(root, width - 2 * edge);
  const colored = (at, ...inner) => svg('g', { class: `hs-lc-c-${at < 0 ? 'gray' : COLORS[at % COLORS.length]}` }, inner);
  const path = (from, kids) => svg('path', { d: kids.map((kid) => branch(from, kid)).join(''), class: 'hs-lc-fig-line' });
  // What hangs at the same thought is one path. Around the middle every branch has a colour of its own.
  const lines = list.filter((one) => one.kids.length).map((one) => (one.depth || !one.kids[0].side ? colored(one.branch, path(one, one.kids)) : one.kids.map((kid) => colored(kid.branch, path(one, [kid])))));
  const boxes = list.map((one) => {
    const { look, depth } = one;
    const start = one.side === 0 && depth > 0;
    const x = start ? one.x + look.x : one.side && depth > 1 ? (one.side > 0 ? one.x + look.x : one.x + one.w - look.x) : one.x + one.w / 2;
    const anchor = start || (depth > 1 && one.side > 0) ? 'start' : depth > 1 && one.side < 0 ? 'end' : 'middle';
    return colored(one.branch,
      depth < 2 && svg('rect', { x: round(one.x), y: round(one.y), width: one.w, height: one.h, rx: depth || !one.kids[0].side ? 9 : Math.min(20, one.h / 2), class: 'hs-lc-fig-box' }),
      one.rows.map((row, i) => svg('text', { x: round(x), y: round(one.y + look.y + (i + 0.5) * look.row + look.size * 0.355), 'font-size': look.size, 'font-weight': look.weight, 'text-anchor': anchor, class: 'hs-lc-fig-text' }, row)));
  });
  const size = [Math.ceil(w + 2 * edge), Math.ceil(h + 2 * edge)];
  const flat = (text) => text.replace(/\n/g, ' ');
  return {
    el: svg('svg', { viewBox: `0 0 ${size.join(' ')}` }, svg('g', { transform: `translate(${edge} ${edge})` }, lines, boxes)),
    w: size[0], h: size[1], name: block.title || t('mindmapName'),
    says: list.filter((one) => one.kids.length).map((one) => t('mindmapList', { name: flat(one.text), list: one.kids.map((kid) => flat(kid.text)).join(', ') })),
  };
}
