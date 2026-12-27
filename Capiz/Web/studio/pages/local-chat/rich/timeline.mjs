// Capiz › Chat: a timeline: times in their order, each with one or more events. It lies from left to right when every time has room for its words,
// and stands upright when it has not.
import { high, label, LINE, svg, widest, words, wrap } from './draw.mjs';

export const kinds = ['timeline'];

export const STRINGS = {
  timelineName: 'Timeline',
};

// ---------- reading ----------
const MOST = 150;
const SKIP = /^(?:style|class|classDef|click|acc(?:Title|Descr))\b/i;
// Between two ":". One between digits belongs to a time (10:30), one before "//" to an address, one behind "fa" to an icon, and what stands in
// quotation marks stays whole.
const PART = /(?:"[^"]*"|\bfa[bdlrs]?:(?=fa-)|(?<=\d)[:：](?=\d)|[:：](?=\/\/)|[^:：])+/g;
const BULLET = /^[-*•+]\s+/;

/** [{ name: '' or the name of the section, times: [{ time, events: [text] }] }] */
function read({ rest }) {
  const sections = [{ name: '', times: [] }];
  let last = null;
  let before = null;
  for (const { n, indent, text: whole } of rest) {
    const text = whole.slice(0, 600).replace(/\s+/g, ' ');
    const same = n === before;
    before = n;
    if (SKIP.test(text)) continue;
    const section = /^section\b\s*[:：]?\s*(.*)$/i.exec(text);
    if (section) { sections.push({ name: label(section[1]), times: [] }); last = null; continue; }
    let parts = (text.match(PART) ?? []).map(label);
    // "1998 - Google" instead of "1998 : Google", but not "1914 - 1918".
    if (parts.length === 1 && !BULLET.test(text)) parts = (/^(.*\d.*?)\s+[-–—]+\s+(\D+)$/.exec(parts[0]) ?? [null, parts[0]]).slice(1);
    const goesOn = last && (/^[:：]/.test(text) || BULLET.test(text) || (parts.length === 1 && indent > last.indent));
    if (goesOn) last.events.push(...parts.map((part) => part.replace(BULLET, '')).filter(Boolean));
    else if (last && same && parts.length === 1) {
      // A ";" inside the words of an event.
      if (last.events.length) last.events.push(`${last.events.pop()}; ${parts[0]}`); else last.time += `; ${parts[0]}`;
    } else if (parts[0]) {
      last = { time: parts[0].replace(BULLET, ''), events: parts.slice(1).filter(Boolean), indent };
      sections.at(-1).times.push(last);
    }
  }
  return sections.filter((one) => one.times.length);
}

// ---------- drawing ----------
const TIME = { size: 13, weight: 650 };
const EVENT = { size: 12.5, weight: 450 };
const NAME = { size: 11.5, weight: 650 };
const COLOURS = ['violet', 'teal', 'blue', 'rose', 'green', 'amber'];
const COLUMN = [112, 210];              // how narrow and how wide the words of one time may be when it lies
const GAP = 12;                         // between two cards side by side
const BETWEEN = 8;                      // between the grounds of two sections
const DOT = 5;

/** The cards with the events of one time, below each other from `top` on: { els, h }. */
function cards(events, x, top, w) {
  let y = top;
  const els = events.map((text) => {
    const rows = wrap(text, w - 19, EVENT);
    const h = high(rows, EVENT) + 14;
    y += h + 6;
    return [svg('rect', { class: 'hs-lc-fig-box', x, y: y - h - 6, width: w, height: h, rx: 7 }), words(rows, x + 10, y - h + 1, EVENT)];
  });
  return { els, h: Math.max(0, y - top - 6) };
}

/** From left to right, or null when the columns would be too narrow. `pad`: how far the ground of a section reaches past its words. */
function lying(sections, width, pad) {
  const count = sections.reduce((sum, one) => sum + one.times.length, 0);
  const free = width - 2 - sections.length * 2 * pad - (sections.length - 1) * BETWEEN - (count - sections.length) * GAP;
  const w = Math.min(COLUMN[1], Math.floor(free / count));
  if (count < 2 || w < COLUMN[0]) return null;
  const long = (one) => one.times.length * (w + GAP) - GAP;
  const names = sections.map((one) => wrap(one.name, long(one), NAME).slice(0, 2));
  const times = sections.map((one) => one.times.map(({ time }) => wrap(time, w, TIME)));
  const top = 1 + (pad ? pad + Math.max(...names.map((rows) => high(rows, NAME))) + 8 : 0);
  const axis = top + Math.max(...times.flat().map((rows) => high(rows, TIME))) + 13;
  let bottom = axis + DOT;
  let x = 1 + pad;
  const drawn = sections.map((one, i) => {
    const from = x;
    x += long(one) + 2 * pad + BETWEEN;
    return { from, to: from + long(one), els: [words(names[i], from, 1 + pad, NAME, { name: 'quiet is-strong' }),
      svg('path', { class: 'hs-lc-fig-line is-thick', d: `M${from + DOT} ${axis} H${from + long(one)}`, 'stroke-linecap': 'round' }),
      one.times.map(({ events }, k) => {
        const at = from + k * (w + GAP);
        const { els, h } = cards(events, at, axis + 16, w);
        if (h) bottom = Math.max(bottom, axis + 16 + h);
        return [svg('circle', { class: 'hs-lc-fig-full', cx: at + DOT, cy: axis, r: DOT }), words(times[i][k], at, axis - 13 - high(times[i][k], TIME), TIME), els];
      })] };
  });
  const h = Math.ceil(bottom + pad + 1);
  return { w: Math.ceil(x - pad - BETWEEN + 1), h, parts: drawn.map(({ from, to, els }) => [pad && svg('rect', { class: 'hs-lc-fig-area', x: from - pad, y: 1, width: to - from + 2 * pad, height: h - 2, rx: 10 }), els]) };
}

/** From top to bottom: the times at the left, their events beside them. */
function upright(sections, width, pad) {
  const all = sections.flatMap((one) => one.times);
  const times = new Map(all.map((one) => [one, wrap(one.time, Math.min(120, width * 0.28), TIME)]));
  const left = 1 + pad + widest([...times.values()].flat(), TIME);
  const axis = left + 12 + DOT;
  const from = axis + DOT + 12;
  const most = Math.max(120, width - from - pad - 1);
  const w = Math.min(most, Math.max(80, widest(all.flatMap((one) => one.events.flatMap((text) => text.split('\n'))), EVENT) + 21));
  let y = 1;
  const parts = sections.map((one) => {
    const top = y;
    const name = wrap(one.name, from + w - 1 - pad, NAME);
    y += pad + (name.length ? high(name, NAME) + 8 : 0);
    const first = y + 7 + EVENT.size * LINE / 2;
    const els = one.times.map((entry) => {
      const { els: found, h } = cards(entry.events, from, y, w);
      const at = y + 7 + (EVENT.size * LINE) / 2;
      const rows = times.get(entry);
      const row = [svg('circle', { class: 'hs-lc-fig-full', cx: axis, cy: at, r: DOT }), words(rows, left, at - (TIME.size * LINE) / 2, TIME, { anchor: 'end' }), found];
      y += Math.max(h, high(rows, TIME) + 10) + 10;
      return row;
    });
    y += pad - 10;
    const ground = pad && svg('rect', { class: 'hs-lc-fig-area', x: 1, y: top, width: from + w + pad - 1, height: y - top, rx: 10 });
    const line = svg('path', { class: 'hs-lc-fig-line is-thick', d: `M${axis} ${first} V${y - pad}`, 'stroke-linecap': 'round' });
    y += BETWEEN;
    return [ground, words(name, 1 + pad, top + pad, NAME, { name: 'quiet is-strong' }), line, els];
  });
  return { w: Math.ceil(from + w + pad + 1), h: Math.ceil(y - BETWEEN + 1), parts };
}

export function draw(block, { t, width }) {
  if (block.rest.length > 2 * MOST) return null;
  const sections = read(block);
  const times = sections.flatMap((one) => one.times);
  if (!times.length || times.reduce((sum, one) => sum + 1 + one.events.length, 0) > MOST) return null;
  const pad = sections.some((one) => one.name) ? 10 : 0;
  const { w, h, parts } = lying(sections, width, pad) ?? upright(sections, width, pad);
  return {
    el: svg('svg', { viewBox: `0 0 ${w} ${h}` }, parts.map((part, i) => svg('g', { class: `hs-lc-c-${COLOURS[i % COLOURS.length]}` }, part))), w, h, name: block.title || t('timelineName'),
    says: sections.flatMap((one) => [one.name, ...one.times.map(({ time, events }) => (events.length ? `${time}: ${events.join('; ')}` : time))]).filter(Boolean).map((text) => text.replace(/\n/g, ' ')),
  };
}
