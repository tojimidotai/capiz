// Capiz › Chat: a sequence diagram: who tells whom what, one below the other.
//
// `read` makes people and events out of the lines and forgives what local models get wrong. Then the columns move apart until the words between
// two people fit, and the rows are drawn from top to bottom. The line below a person stops where words stand, so no words need a ground of their own.
import { high, label, LINE, svg, widest, words, wrap } from './draw.mjs';

export const kinds = ['sequenceDiagram'];

export const STRINGS = {
  sequenceName: 'Sequence diagram',
  sequenceLoop: 'Repeat',
  sequenceAlt: 'If',
  sequenceElse: 'Else',
  sequenceOpt: 'Optional',
  sequencePar: 'At the same time',
  sequenceAnd: 'And',
  sequenceCritical: 'Critical',
  sequenceOption: 'If',
  sequenceBreak: 'Stop',
  sequenceSays: '{from} to {to}: {text}',
  sequenceSaysNothing: '{from} to {to}',
  sequenceNote: 'Note: {text}',
  sequenceEnd: 'End of: {text}',
};

const MOST_BOXES = 150;
const MOST_LINES = 300;

// ---------- reading ----------
const PERSON = /^(?:create\s+)?(participant|actor|boundary|control|entity|database|collections|queue)\s+(?![-<=])(.+)$/i;
const ARROW = /<{0,2}(?:-{1,3}|={1,2}|[–—])>{1,2}|[→⟶⇒]|-{1,2}[xX)]|<{1,2}-{1,2}/g;
// The word of a block, unless somebody with that name sends something.
const NOBODY = '(?!\\s*(?:<<)?-{1,2}[>x)])';
const BLOCK = new RegExp(`^(loop|alt|opt|par_over|par|critical|break|rect|group|box)\\b${NOBODY}\\s*:?\\s*(.*)$`, 'i');
const NEXT = new RegExp(`^(else|and|option)\\b${NOBODY}\\s*:?\\s*(.*)$`, 'i');
const NOTE = new RegExp(`^note\\b${NOBODY}\\s*(?:(left|right|over)\\b)?\\s*(?:of\\b)?\\s*([^:：]*)(?:[:：]\\s*(.*))?$`, 'i');
const BUSY = new RegExp(`^(de)?activate\\s${NOBODY}\\s*(\\S.*)$`, 'i');
const END = /^end(?!\s*note)(?:\s+\w+)?$/i;
const SKIP = /^(?:style|class|classDef|links?|properties|details|destroy|acc(?:Title|Descr))\b/i;
const COLOUR = /^(?:(?:rgb|hsl)a?\([^)]*\)|#[0-9a-f]{3,8}\b|(?:transparent|(?:light|dark|medium|pale|deep|hot|sky|royal|steel)?\s?(?:aqua|azure|beige|blue|brown|coral|cyan|gold|gr[ae]y|green|ivory|khaki|lavender|lime|magenta|orange|pink|purple|red|salmon|teal|violet|white|yellow))\b)\s*/i;
const WORDS = { loop: 'sequenceLoop', alt: 'sequenceAlt', opt: 'sequenceOpt', par: 'sequencePar', par_over: 'sequencePar', critical: 'sequenceCritical', break: 'sequenceBreak', else: 'sequenceElse', and: 'sequenceAnd', option: 'sequenceOption' };
const PARTS = { else: ['alt', 'opt'], and: ['par', 'par_over'], option: ['critical'] };

/** What is behind "alt" and the others, without the brackets and the "if" that the figure writes itself. */
function condition(word, text) {
  const plain = label(text).replace(/^\[(.*)\]$/s, '$1');
  if (word === 'rect') return label(plain.replace(COLOUR, ''));
  return word === 'alt' || word === 'option' ? plain.replace(/^if\s+(?=\S)/i, '') : plain;
}

/** `A->>+B: words` → { from, to, text, sign, dashed, head, both }, the names as they stand there. null if it is no message. */
function message(line, known) {
  const colon = /[:：]/.exec(line)?.index ?? line.length;
  const arrows = [...line.matchAll(ARROW)].filter((one) => one.index > 0 && one.index < colon);
  // "-x" and "-)" can stand inside a name ("api-xml"), the others can't.
  const arrow = arrows.find((one) => /[<>→⟶⇒]/.test(one[0])) ?? arrows.find((one) => known(line.slice(0, one.index))) ?? (colon < line.length ? arrows[0] : null);
  if (!arrow) return null;
  let from = line.slice(0, arrow.index).trim();
  let right = line.slice(arrow.index + arrow[0].length).trim();
  let text;
  // As in a flowchart: "A -->|words| B" and "A -- words --> B".
  const inside = /^\|([^|]*)\|\s*(.+)$/.exec(right);
  if (inside) [, text, right] = inside;
  const before = known(from) ? null : /^(.+?)\s--?\s+(.+)$/.exec(from);
  if (before) [, from, text] = before;
  const early = /^[+-]/.exec(right)?.[0] ?? '';
  let [, to, behind] = /^("[^"]*"|[^:：]*)(?:[:：]\s*(.*))?$/.exec(right.slice(early.length).trim()) ?? [null, right];
  const late = known(to) ? null : /^(.*\S)\s*([+-])$/.exec(to.trim());
  if (late) [, to] = late;
  if (behind === undefined && !known(to)) {
    // The colon is missing: "A->>B Order the book".
    const gap = [...to.matchAll(/\s+/g)].reverse().find((one) => known(to.slice(0, one.index)));
    if (gap) [to, behind] = [to.slice(0, gap.index), to.slice(gap.index)];
  }
  if (!label(from) || !label(to)) return null;
  if (/^<.*[^>]$/.test(arrow[0])) [from, to] = [to, from];
  return {
    from, to, text: label((behind ?? text ?? '').replace(/^\s*(?:no)?wrap:/i, '')), sign: early || late?.[2] || '',
    dashed: /--|[–—]/.test(arrow[0]), head: /x$/i.test(arrow[0]) ? 'cross' : arrow[0].endsWith(')') ? 'open' : 'full', both: /^<.*>$/.test(arrow[0]),
  };
}

/** The people in the order of the columns, and what happens: messages, notes, blocks, and from when to when somebody is busy. */
function read({ head, rest }) {
  const lines = [{ n: 0, text: head.replace(/^\S+\s*/, '') }, ...rest].map(({ n, text }) => ({ n, text: text.slice(0, 600).replace(/\s+/g, ' ') })).filter((line) => line.text);
  const people = [];
  const byName = new Map();
  const key = (name) => label(name).toLowerCase();
  const known = (name) => byName.has(key(name));
  const person = (name) => {
    if (!known(name)) { const one = { name: label(name), actor: false, group: null }; byName.set(key(name), one); people.push(one); }
    return byName.get(key(name));
  };

  // First who has which short name: that can stand below the messages, or be the wrong way round (participant "Web shop" as W).
  const used = new Set(lines.flatMap(({ text }) => { const one = PERSON.test(text) ? null : message(text, () => false); return one ? [key(one.from), key(one.to)] : []; }));
  const told = new Map();
  for (const { text } of lines) {
    const [, kind, all] = PERSON.exec(text) ?? [];
    if (!kind) continue;
    const plain = all.replace(/@\{.*\}/, '').trim();
    let [, id, name] = /^(.+?)\s+as\s+(.+)$/i.exec(plain) ?? /^([^\s"[({]+)\s*[[({]+(.+?)[\])}]+$/.exec(plain) ?? [null, plain, plain];
    if (!used.has(key(id)) && used.has(key(name))) [id, name] = [name, id];
    if (label(id) && label(name)) told.set(text, { id, name: label(name), actor: /^actor$/i.test(kind) });
  }
  const ids = new Set([...told.values()].map(({ id }) => key(id)));

  const groups = [];
  const events = [];
  const open = [];
  const close = () => { if (open.pop() === 'box') group = null; else events.push({ kind: 'close' }); };
  let group = null;
  let count = null;
  let step = 1;
  let last = null;
  for (let i = 0; i < lines.length; i += 1) {
    const { n, text } = lines[i];
    let found;
    if (told.has(text)) {
      const { id, name, actor } = told.get(text);
      const one = person(id);
      Object.assign(one, { name, actor, group: one.group ?? group });
      // Some call them by the long name later.
      if (!known(name) && !ids.has(key(name))) byName.set(key(name), one);
    } else if ((found = /^autonumber\b\s*(off|\d{1,6})?\s*(\d{1,6})?/i.exec(text))) {
      count = /off/i.test(found[1]) ? null : Number(found[1] ?? 1);
      step = Number(found[2] ?? 1);
    } else if ((found = BUSY.exec(text))) {
      events.push({ kind: found[1] ? 'off' : 'on', who: person(found[2]) });
    } else if (END.test(text)) {
      if (open.length) close();
    } else if ((found = BLOCK.exec(text))) {
      const word = found[1].toLowerCase();
      open.push(word);
      if (word === 'box') { group = groups.length; groups.push(label(found[2].replace(COLOUR, ''))); }
      else events.push({ kind: 'open', word: WORDS[word], text: condition(word, found[2]) });
    } else if ((found = NEXT.exec(text)) && open.some((word) => word !== 'box')) {
      const word = found[1].toLowerCase();
      // An "end" of a block inside was forgotten.
      const at = open.findLastIndex((one) => PARTS[word].includes(one));
      while (at >= 0 && open.length > at + 1) close();
      events.push({ kind: 'next', word: WORDS[word], text: condition(word, found[2]) });
    } else if ((found = NOTE.exec(text))) {
      const [, side = 'over', whom] = found;
      let [, , , said] = found;
      if (said === undefined) {
        // Over several lines, up to "end note".
        const end = lines.findIndex((line, at) => at > i && /^end\s*note$/i.test(line.text));
        if (end < 0) continue;
        said = lines.slice(i + 1, end).map((line) => line.text).join('\n');
        i = end;
      }
      const near = whom.split(',').filter(label).map(person);
      if (!near.length) near.push(...people);
      if (near.length && label(said)) events.push(last = { kind: 'note', side: side.toLowerCase(), near, text: label(said), n });
    } else if ((found = message(text, known))) {
      events.push(last = { ...found, kind: 'message', from: person(found.from), to: person(found.to), n, count });
      if (count !== null) count += step;
    } else if (last?.n === n && !SKIP.test(text)) {
      last.text = `${last.text}; ${label(text)}`;         // a ";" inside the words
    }
  }
  while (open.length) close();

  // The people of a box stand side by side, where the first of them is.
  const place = new Map(people.map((one, i) => [one, one.group === null ? i : people.findIndex((other) => other.group === one.group)]));
  people.sort((a, b) => place.get(a) - place.get(b));
  people.forEach((one, i) => { one.at = i; });
  return { people, groups, events };
}

// ---------- drawing ----------
const HEAD = { size: 13, weight: 600 };
const TEXT = { size: 13, weight: 450 };
const NOTE_TEXT = { size: 12, weight: 450 };
const TAG = { size: 11.5, weight: 650 };
const COUNT = { size: 10, weight: 700 };
const PEOPLE = ['violet', 'teal', 'blue', 'rose', 'green', 'gray'];       // amber is for notes
const PAD = 12;                         // between words and what stands beside them
const LOOP = 26;                        // how far a message to oneself goes out
const EDGE = 26;                        // how far a note over several people, and a block, reaches past their lines
const BAR = 8;                          // the width of a bar that says "busy"
const TALL = 560;                       // from here on the people stand below as well
// How wide the lines of a message and of a name may be, and how close two people may stand: the first three with which all fits the room. Less
// than the last can't be read any more, so a figure with many people becomes wider and scrolls.
const FITS = [[300, 130, 190], [300, 130, 150], [250, 130, 140], [210, 130, 124], [180, 120, 112], [152, 104, 100], [128, 88, 88], [104, 76, 76]];
const SPARE = [1.15, 1.07, 1];          // lines may be so many times wider when that saves one

/** Like `wrap`, but a word is only broken when it is very long. `spare`: so many times wider when that saves a line. */
function fold(text, most, font, spare) {
  const least = Math.max(most, Math.min(150, widest(text.split(/[\s-]+/), font) + 1));
  const [rows, wider] = [wrap(text, least, font), wrap(text, least * spare, font)];
  return wider.length < rows.length ? wider : rows;
}

/** What a message or a note needs between its people (`inner`) and beside them (`left`, `right`). lo and hi are its first and its last column. */
function needs(event, most, spare) {
  if (event.kind === 'note') {
    const columns = event.near.map((one) => one.at);
    const [lo, hi] = [Math.min(...columns), Math.max(...columns)];
    const w = widest(fold(event.text, Math.min(most, 220), NOTE_TEXT, spare), NOTE_TEXT) + 20;
    if (event.side === 'left') return { lo, hi: lo, inner: 0, left: w + PAD, right: -PAD, w };
    if (event.side === 'right') return { lo: hi, hi, inner: 0, left: -PAD, right: w + PAD, w };
    return lo === hi ? { lo, hi, inner: 0, left: w / 2, right: w / 2, w } : { lo, hi, inner: w - 2 * EDGE, left: EDGE, right: EDGE, w };
  }
  const [lo, hi] = [event.from.at, event.to.at].sort((a, b) => a - b);
  const w = widest(fold(event.text, most, TEXT, spare), TEXT);
  if (lo === hi) return { lo, hi, inner: 0, left: 14, right: BAR + LOOP + 8 + w, w };
  return { lo, hi, inner: w + 2 * PAD + (event.count === null ? 0 : 8), left: 14, right: 14, w };
}

/**
 * Everything from left to right. Moves the people so far apart that all words between them fit, and tells each message, note and block how far
 * it reaches ([from, to] in `span`).
 */
function across(people, events, [most, name, least], spare) {
  for (const one of people) {
    one.rows = fold(one.name, name, HEAD, spare);
    one.w = Math.max(64, widest(one.rows, HEAD) + 24 + (one.actor ? 18 : 0));
  }
  const wishes = people.slice(1).map((one, i) => ({ lo: i, hi: i + 1, d: Math.max(least, (one.w + people[i].w) / 2 + (one.group === people[i].group ? 18 : 40)) }));
  let depth = 0;
  for (const event of events) {
    if (event.kind === 'open') depth += 1;
    else if (event.kind === 'close') depth -= 1;
    else if (event.kind === 'message' || event.kind === 'note') {
      event.need = needs(event, most, spare);
      const { lo, hi, inner, left, right } = event.need;
      const room = PAD * (1 + depth);
      wishes.push({ lo, hi, d: inner });
      if (lo > 0) wishes.push({ lo: lo - 1, hi: lo, d: left + room });
      if (hi < people.length - 1) wishes.push({ lo: hi, hi: hi + 1, d: right + room });
    }
  }
  const gaps = people.map(() => 0);
  for (const { lo, hi, d } of wishes.sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo))) {
    const missing = d - gaps.slice(lo + 1, hi + 1).reduce((sum, gap) => sum + gap, 0);
    for (let i = lo + 1; missing > 0 && i <= hi; i += 1) gaps[i] += missing / (hi - lo);
  }
  let x = 0;
  for (const one of people) { x += gaps[one.at]; one.x = x; }

  const all = [Infinity, -Infinity];
  const open = [];
  const reach = (from, to) => { for (const span of [all, ...open.map((event) => event.span)]) { span[0] = Math.min(span[0], from); span[1] = Math.max(span[1], to); } };
  for (const one of people) { const half = one.w / 2 + (one.group === null ? 0 : 10); reach(one.x - half, one.x + half); }
  for (const event of events) {
    if (event.kind === 'open') { event.span = [Infinity, -Infinity]; open.push(event); }
    else if (event.kind === 'close') {
      const { span, tag, text } = open.pop();
      if (span[0] > span[1]) continue;
      span[0] -= PAD;
      span[1] = Math.max(span[1] + PAD, span[0] + Math.min(220, widest([tag], TAG) + widest([text], TEXT) + 30));
      reach(...span);
    } else if (event.need) {
      event.span = [people[event.need.lo].x - event.need.left, people[event.need.hi].x + event.need.right];
      reach(...event.span);
    }
  }
  // The leftmost thing begins at 1.
  for (const one of people) one.x += 1 - all[0];
  for (const { span } of events) if (span) { span[0] += 1 - all[0]; span[1] += 1 - all[0]; }
  return Math.ceil(all[1] - all[0]) + 2;
}

/** The tip of an arrow at x, y that points to the right (dir 1) or to the left (-1). */
function tip(kind, x, y, dir) {
  if (kind === 'cross') { const at = x - dir * 7; return svg('path', { class: 'hs-lc-fig-line', d: `M${at - 4.5} ${y - 4.5} l9 9 M${at + 4.5} ${y - 4.5} l-9 9`, 'stroke-linecap': 'round' }); }
  if (kind === 'open') return svg('path', { class: 'hs-lc-fig-line', d: `M${x - dir * 6} ${y - 4.5} L${x} ${y} L${x - dir * 6} ${y + 4.5}`, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  return svg('path', { class: 'hs-lc-fig-head', d: `M${x} ${y} L${x - dir * 8} ${y - 4.5} L${x - dir * 8} ${y + 4.5} Z` });
}

/** The box with the name of somebody, `top` is its upper edge. A person has a small head and shoulders before the name. */
function headOf(one, top, h) {
  const { rows, w } = one;
  const middle = one.x + (one.actor ? 9 : 0);
  const at = middle - widest(rows, HEAD) / 2 - 13;
  const y = top + h / 2;
  return svg('g', { class: one.colour }, svg('rect', { class: 'hs-lc-fig-box', x: one.x - w / 2, y: top, width: w, height: h, rx: 8 }),
    one.actor && [svg('circle', { class: 'hs-lc-fig-full', cx: at, cy: y - 3.6, r: 3 }), svg('path', { class: 'hs-lc-fig-full', d: `M${at - 5.5} ${y + 6.5} a5.5 5.2 0 0 1 11 0 Z` })],
    words(rows, middle, y - high(rows, HEAD) / 2, HEAD, { anchor: 'middle' }));
}

/** The number of a message, on the line of the one who sends it. */
function badge(count, x, y) {
  const w = Math.max(16, widest([String(count)], COUNT) + 8);
  return [svg('rect', { class: 'hs-lc-fig-full', x: x - w / 2, y: y - 8, width: w, height: 16, rx: 8 }), words([count], x, y - (COUNT.size * LINE) / 2, COUNT, { anchor: 'middle', name: 'on' })];
}

/** What is left of the line of somebody (or of a bar on it) between two heights, without the places where words stand. */
function pieces(one, from, to) {
  const out = [];
  let at = from;
  for (const [upper, lower] of one.holes.toSorted((a, b) => a[0] - b[0])) {
    if (upper >= to) break;
    if (upper > at) out.push([at, upper]);
    at = Math.max(at, lower);
  }
  if (to > at) out.push([at, to]);
  return out;
}

export function draw(block, { t, width }) {
  if (block.rest.length > 5 * MOST_LINES) return null;
  const { people, groups, events } = read(block);
  const notes = events.filter((event) => event.kind === 'note').length;
  const messages = events.filter((event) => event.kind === 'message').length;
  if (!notes && !messages) return null;
  if (people.length + notes > MOST_BOXES || messages > MOST_LINES) return null;

  people.forEach((one, i) => {
    one.colour = `hs-lc-c-${PEOPLE[i % PEOPLE.length]}`;
    one.busy = [];                      // where the bars began that are not closed yet
    one.holes = [];                     // [from, to]: here words stand on the line
  });
  for (const event of events) if (event.kind === 'open' || event.kind === 'next') event.tag = event.word ? t(event.word) : '';
  let w;
  for (const [fit, spare] of FITS.flatMap((one) => SPARE.map((spare) => [one, spare]))) { w = across(people, events, fit, spare); if (w <= width) break; }

  const boxed = people.some((one) => one.group !== null);
  const headsHigh = Math.max(...people.map((one) => high(one.rows, HEAD))) + 16;
  const top = boxed ? (groups.some(Boolean) ? 28 : 10) : 1;
  const [areas, bars, front, says, open] = [[], [], [], [], []];
  let y = top + headsHigh + (boxed ? 18 : 8);     // the first free row
  let line = y;                         // the row of the last message
  const hole = (from, to, upper, lower) => { for (const one of people) if (one.x > from - 4 && one.x < to + 4) one.holes.push([upper, lower]); };
  const begin = (one) => one.busy.push(line);
  const finish = (one, at) => { const level = one.busy.length - 1; const from = one.busy.pop(); bars.push({ one, level, from, to: Math.max(at, from + BAR) }); };
  /** How far the bars of somebody reach to the right (1) or to the left (-1) of the line. */
  const beside = (one, dir) => (one.busy.length ? BAR / 2 + (dir > 0 ? (one.busy.length - 1) * 4 : 0) : 0);
  /** The word of a block and its condition ("If  You keep it"), at its left edge. */
  const headline = ({ tag, text }, [from, to]) => {
    const start = from + 10 + (tag ? widest([tag], TAG) + 8 : 0);
    const rows = wrap(text, Math.max(60, to - start - 10), TEXT);
    if (tag || rows.length) {
      const h = Math.max(high(rows, TEXT), TEXT.size * LINE);
      front.push(words(tag ? [tag] : [], from + 10, y + 6 + (TEXT.size - TAG.size) * LINE / 2, TAG, { name: 'quiet is-strong' }), words(rows, start, y + 6, TEXT));
      hole(from + 10, rows.length ? start + widest(rows, TEXT) : start - 8, y + 4, y + 8 + h);
      y += h + 6;
      says.push([tag, text].filter(Boolean).join(' '));
    }
    y += 4;
  };
  const steps = {
    on: ({ who }) => begin(who),
    off: ({ who }) => { if (who.busy.length) finish(who, line); },
    open(event) {
      const seen = event.span[0] < event.span[1];           // else nothing is in it
      open.push(seen ? { event, at: areas.push(null) - 1, y: y + 4 } : null);
      if (seen) { y += 4; headline(event, event.span); }
    },
    next(event) {
      const { span } = open.at(-1)?.event ?? {};
      if (!span) return;
      y += 6;
      front.push(svg('path', { class: 'hs-lc-fig-grid', 'stroke-dasharray': '4 4', d: `M${span[0]} ${y} H${span[1]}` }));
      headline(event, span);
    },
    close() {
      const inner = open.pop();
      if (!inner) return;
      const { span: [from, to], tag, text } = inner.event;
      y += 6;
      areas[inner.at] = svg('rect', { class: 'hs-lc-fig-area', x: from, y: inner.y, width: to - from, height: y - inner.y, rx: 8 });
      y += 6;
      if (tag || text) says.push(t('sequenceEnd', { text: [tag, text].filter(Boolean).join(' ') }));
    },
    note({ text, span: [from, to] }) {
      const rows = wrap(text, to - from - 19, NOTE_TEXT);
      const h = high(rows, NOTE_TEXT) + 12;
      y += 6;
      front.push(svg('g', { class: 'hs-lc-c-amber' }, svg('rect', { class: 'hs-lc-fig-box', x: from, y, width: to - from, height: h, rx: 6 }), words(rows, (from + to) / 2, y + 6, NOTE_TEXT, { anchor: 'middle' })));
      hole(from, to, y, y + h);
      y += h + 6;
      line = y;
      says.push(t('sequenceNote', { text }));
    },
    message(event) {
      const { from, to, sign, count } = event;
      const alone = from === to;
      const dir = to.at < from.at ? -1 : 1;
      const rows = wrap(event.text, Math.max(event.need.w + 1, Math.abs(to.x - from.x) - 2 * PAD - 8), TEXT);
      const [long, h] = [widest(rows, TEXT), high(rows, TEXT)];
      const upper = alone ? y + 10 : y + (rows.length ? h + 9 : 14);
      const start = from.x + dir * beside(from, dir);
      const out = from.x + BAR + LOOP;
      line = alone ? upper + Math.max(18, h - 4) : upper;
      const [x, over] = alone ? [out + 8, (upper + line - h) / 2] : [(from.x + to.x - long) / 2 + (count === null ? 0 : dir * 4), y + 4];
      front.push(words(rows, alone ? x : x + long / 2, over, TEXT, { anchor: alone ? 'start' : 'middle' }));
      hole(x, x + long, over, over + h);
      if (sign === '+') begin(to);
      const into = alone ? -1 : dir;                         // the way the tip points
      const end = to.x - into * (beside(to, -into) + 1);
      const last = end - into * { full: 6, open: 0, cross: 7 }[event.head];
      front.push(svg('g', { class: from.colour },
        svg('path', { class: `hs-lc-fig-line${event.dashed ? ' is-dashed' : ''}`, d: alone ? `M${start} ${upper} H${out - 6} q6 0 6 6 V${line - 6} q0 6 -6 6 H${last}` : `M${start + (event.both ? dir * 6 : 0)} ${line} H${last}` }),
        tip(event.head, end, line, into), event.both && !alone && tip(event.head, start + dir, line, -dir),
        count !== null && badge(count, from.x, upper)));
      if (sign === '-') finish(from, line);
      y = line + 8;
      says.push(`${count === null ? '' : `${count}. `}${t(event.text ? 'sequenceSays' : 'sequenceSaysNothing', { from: from.name, to: to.name, text: event.text })}`);
    },
  };
  for (const event of events) steps[event.kind](event);

  const end = y + (boxed ? 18 : 8);
  for (const one of people) while (one.busy.length) finish(one, end - 4);
  const tall = end > TALL;
  const h = Math.ceil(end + (tall ? headsHigh : 0) + (tall && boxed ? 11 : 1));
  // The people of a box have one ground together, only behind their names: its edge would cross the words of messages further down.
  const boxes = groups.map((name, i) => {
    const inside = people.filter((one) => one.group === i);
    if (!inside.length) return null;
    const [from, to] = [Math.min(...inside.map((one) => one.x - one.w / 2)) - 10, Math.max(...inside.map((one) => one.x + one.w / 2)) + 10];
    const ground = (y1, y2) => svg('rect', { class: 'hs-lc-fig-area', x: from, y: y1, width: to - from, height: y2 - y1, rx: 12 });
    return [ground(1, top + headsHigh + 10), tall && ground(end - 10, h - 1), words(wrap(name, to - from - 16, TAG).slice(0, 1), (from + to) / 2, 8, TAG, { anchor: 'middle', name: 'quiet is-strong' })];
  });
  const lifelines = people.map((one) => svg('g', { class: one.colour },
    svg('path', { class: 'hs-lc-fig-line is-dashed', 'stroke-opacity': 0.5, d: pieces(one, top + headsHigh, end).map(([from, to]) => `M${one.x} ${from} V${to}`).join(' ') }),
    bars.filter((bar) => bar.one === one).sort((a, b) => a.level - b.level).flatMap(({ level, from, to }) => pieces(one, from, to).map(([a, b]) => svg('rect', { class: 'hs-lc-fig-box', x: one.x - BAR / 2 + level * 4, y: a, width: BAR, height: b - a, rx: 2 })))));
  const heads = people.map((one) => [headOf(one, top, headsHigh), tall && headOf(one, end, headsHigh)]);
  return { el: svg('svg', { viewBox: `0 0 ${w} ${h}` }, boxes, areas, lifelines, front, heads), w, h, name: block.title || t('sequenceName'), says: says.map((line) => line.replace(/\n/g, ' ')) };
}
