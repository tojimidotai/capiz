// Capiz › Chat: bars and lines (mermaid's `xychart-beta`), drawn from what a model wrote. Forgiving: names without quotation marks, lists over
// several lines or without brackets, "->" for "-->", units and thousands signs in numbers. What is no number is a gap, never a zero.
//
// Bars begin at zero, so that a bar twice as long means twice as much. When the names below the bars don't fit, the bars lie down.
import { getLocale } from '../../../../lib/i18n.mjs';
import { NAMES, label, measure, svg, widest, wrap } from './draw.mjs';

export const kinds = ['xychart-beta', 'xychart'];

export const STRINGS = {
  chartName: 'Chart',
  chartSeries: 'Series {n}',
};

// ---------- numbers ----------
const FACTORS = new Map(Object.entries({ k: 1e3, K: 1e3, M: 1e6, B: 1e9, bn: 1e9, thousand: 1e3, million: 1e6, billion: 1e9, tsd: 1e3, mio: 1e6, mrd: 1e9 }));
// The sign, up to three others ("€"), the digits, and the letters behind them: up to four without a blank between ("12kg"). "7:30", "10-15" and "2h30" are no number.
const NUMBER = /([-−–]?)\s*[^\d\s.,\p{L}-]{0,3}\s*(?<![\p{L}\d]|\d\s?[:/–-]\s?)((?:\d[\d.,_'’\u00A0\u202F]*|\.\d+)(?:e[+-]?\d{1,3})?)(?!\s?[:/–-]\s?\d)(?:(\p{L}{1,4})(?![\p{L}\d])|(?![\p{L}\d])(?:\s?(\p{L}+))?)/u;
/** `unit`: the letters behind the number that are no factor. `point`: "1.200", which can be 1.2 or twelve hundred. */
function amount(text) {
  const found = NUMBER.exec(String(text));
  if (!found) return { value: NaN, unit: '', factor: 1, point: false };
  const [, minus, written, close, behind] = found;
  const letters = close ?? behind ?? '';
  const factor = FACTORS.get(letters) ?? FACTORS.get(letters.toLowerCase().replace(/(?<=ion)s$/, '')) ?? 1;
  let digits = written.replace(/[_'’\u00A0\u202F]/g, '').replace(/[.,]+$/, '');
  const comma = digits.lastIndexOf(',');
  const point = digits.lastIndexOf('.');
  const either = factor === 1 && /^\d{1,3}\.\d{3}$/.test(digits);
  if (comma >= 0 && point >= 0) digits = comma > point ? digits.replaceAll('.', '').replace(',', '.') : digits.replaceAll(',', '');
  else if (/^\d{1,3}(?:,\d{3})+$/.test(digits)) digits = digits.replaceAll(',', '');
  else if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(digits)) digits = digits.replaceAll('.', '');
  else digits = digits.replace(',', '.');
  return { value: Number(digits) * factor * (minus ? -1 : 1), unit: factor === 1 ? (letters.length > 2 ? letters.toLowerCase() : letters) : '', factor, point: either };
}
/** The number in "1,200", "1.234,5", "€ 45", "45 %", "4.5k", "12kg", "−3" or "1_000". NaN if there is none. */
export const numberOf = (text) => amount(text).value;
/** "hour" and "hours" are the same unit. */
const alike = (a, b) => a === b || (Math.min(a.length, b.length) > 1 && Math.abs(a.length - b.length) < 3 && (a.startsWith(b) || b.startsWith(a)));
/**
 * All numbers of one figure as { value, factor }, NaN where a text holds none. null: they can't stand in one figure, and the code says more. One has digits
 * that are no number for us, or they are written in different units (500 MB and 1.5 GB).
 */
export function amounts(texts) {
  const all = texts.map((text) => amount(String(text).replace(/(?<![\d.,])\d{1,3}(?: \d{3})+(?![\d.,]*\d)/, (digits) => digits.replaceAll(' ', ''))));
  if (all.some((one, i) => Number.isNaN(one.value) && /\d/.test(texts[i]))) return null;
  const units = all.map((one) => one.unit).filter(Boolean);
  if (units.some((unit) => !alike(unit, units[0]))) return null;
  // "1.200" beside 400 and 250 is twelve hundred.
  const others = all.filter((one) => !one.point && Number.isFinite(one.value));
  if (others.length && others.every(({ value }) => !value || (Number.isInteger(value) && Math.abs(value) >= 100))) for (const one of all) if (one.point) one.value = Math.round(one.value * 1000);
  return all;
}
const formats = new Map();                // making one takes longer than using it a hundred times
function format(options) {
  const key = `${getLocale()} ${JSON.stringify(options)}`;
  if (!formats.has(key)) { try { formats.set(key, new Intl.NumberFormat(getLocale(), options)); } catch { formats.set(key, new Intl.NumberFormat('en', options)); } }
  return formats.get(key);
}
/** A number as a person writes it. `short`: 12K instead of 12,000. `year`: 2026 and not 2,026. */
export function say(value, { short = false, digits = 2, year = false } = {}) {
  return format(Math.abs(value) >= 1e15 || (value && Math.abs(value) < 1e-4) ? { notation: 'scientific', maximumFractionDigits: digits }
    : short && Math.abs(value) >= 1e4 ? { notation: 'compact', maximumFractionDigits: 1 } : { maximumFractionDigits: Math.abs(value) < 1 ? digits + 2 : digits, useGrouping: !year }).format(value);
}
const exact = (value) => say(value, { digits: 8 });
/** How to say some numbers that stand side by side: as short as it goes, but no two different ones may read the same. */
function sayAll(values, ways = [{ short: true }, {}, { digits: 3 }, { digits: 4 }, { digits: 5 }, { digits: 6 }]) {
  const all = [...new Set(values.filter(Number.isFinite))];
  const how = ways.find((way) => new Set(all.map((value) => say(value, way))).size === all.length) ?? { digits: 8 };
  return (value) => (Number.isFinite(value) ? say(value, how) : '');
}
/** 0.52 → "52%", in some languages "52 %". */
export const percent = (part) => format({ style: 'percent', maximumFractionDigits: 0 }).format(part);

/** Steps that a person would choose (1, 2, 2.5 or 5 times a power of ten), about `count` of them, from below `low` to above `high`. */
export function steps(low, high, count = 5) {
  if (!(high > low)) { const room = Math.abs(high) || 1; [low, high] = high > 0 ? [0, high] : high < 0 ? [low, 0] : [0, room]; }
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((times) => times * power >= rough * 0.999) * power;
  if (!Number.isFinite(step) || !(step > 0)) return null;
  const from = Math.floor(low / step + 1e-9);
  const to = Math.ceil(high / step - 1e-9);
  return Array.from({ length: Math.min(to - from, 20) + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}

// ---------- reading the block ----------
const ROW = /^(x[- ]?axis|y[- ]?axis|bars?|lines?|area)\b\s*:?\s*(.*)$/i;
const ARROW = String.raw`\s*(?:-{1,3}>|=>|→|\.{2,3}|\bto\b|\s[-–]\s)\s*`;
const VALUE = String.raw`[-−]?[$€£]?\d[\d.,_]*(?:e[+-]?\d+)?\s?[%KkM]?`;
const RANGE = new RegExp(`^(.*?)\\s*(${VALUE})${ARROW}(${VALUE})$`, 'i');
const count = (text, sign) => text.split(sign).length - 1;

/** The rows, with a list that goes over several lines in one. A bracket that is never closed ends where the next row begins. */
function* rows(block) {
  let open = '';
  for (const { text } of block.rest) {
    if (open && ROW.test(text)) { yield open; open = ''; }
    open = open ? `${open} ${text}` : text;
    if (count(open, '[') > count(open, ']')) continue;
    yield open;
    open = '';
  }
  if (open) yield open;
}
/**
 * What stands between commas, with commas in quotation marks left alone. Without any comma: between blanks. A mark is one only at the beginning of a
 * piece, and one that ends it only at its end: "MacBook 13"" has an inch sign in it.
 */
function pieces(list) {
  const cells = list.split(/([,;])/);
  const ends = [];                       // for each cell: the next one that ends with a quotation mark
  for (let i = cells.length - 1; i >= 0; i -= 2) ends[i] = /"\s*$/.test(cells[i]) ? i : ends[i + 2] ?? -1;
  const out = [];
  for (let i = 0; i < cells.length; i += 2) {
    const opens = /^\s*"/.test(cells[i]);
    const last = opens && !/^\s*"\s*$/.test(cells[i]) ? ends[i] : opens ? ends[i + 2] ?? -1 : i;
    out.push(cells.slice(i, last < 0 ? i + 1 : last + 1).join('').trim());
    if (last > i) i = last;
  }
  const found = out.filter(Boolean);
  if (found.length !== 1) return found;
  return found[0].startsWith('"') ? found[0].split(/(?<=")\s+(?=")/) : found[0].startsWith("'") ? found : found[0].split(/\s+/);
}
/** The values of a row. The names below say how many there are, so "[4,000, 5,000]" and "[1,2, 2,5]" are two each. null: nobody can tell. */
function valuesOf(list, names) {
  const items = pieces(list);
  const loose = list.split(/[,;]\s+/);
  if (!names) return loose.length > 1 && loose.every((one) => /^[^\d,]*\d+,\d+[^\d,]*$/.test(one)) ? (loose.every((one) => /\d,\d{3}(?!\d)/.test(one)) ? loose : null) : items;
  if (items.length <= names) return items;
  const ways = [list.match(/[-−]?\d{1,3}(?:,\d{3})+|[-−]?\d[\d.]*/g), loose, items.length === names * 2 ? list.match(/[-−]?\d+,\d+/g) : null];
  return ways.find((way) => way?.length === names) ?? (/\d,\d/.test(list) && /,\s/.test(list) ? null : items);
}
/** "Name [a, b]" → the name and what is in the brackets, or `list: null`. The brackets in a quoted name are not the list. */
function split(rest) {
  const quoted = /^"[^"]*"|^'[^']*'/.exec(rest)?.[0] ?? '';
  const at = rest.indexOf('[', quoted.length);
  if (at < 0) return { name: rest, quoted, list: null };
  const end = rest.lastIndexOf(']');
  return { name: rest.slice(0, at), quoted, list: rest.slice(at + 1, end > at ? end : undefined) };
}
function axis(rest) {
  const { name, list } = split(rest);
  if (list !== null) return { name: label(name.replace(/:\s*$/, '')), items: pieces(list).map((item) => label(item).replace(/\n/g, ' ')), unsure: pieces(list).some((item) => /^[^"].*"$/.test(item)) };
  const range = RANGE.exec(name.trim());
  if (!range) return { name: label(name) };
  const [a, b] = [numberOf(range[2]), numberOf(range[3])];
  return a === b || Number.isNaN(a + b) ? { name: label(range[1]) } : { name: label(range[1]), low: Math.min(a, b), high: Math.max(a, b) };
}
function read(block) {
  const chart = { x: {}, y: {}, series: [] };
  for (const row of rows(block)) {
    const found = ROW.exec(row);
    if (!found) continue;
    const what = found[1][0].toLowerCase();
    if (what === 'x') { chart.x = axis(found[2]); continue; }
    if (what === 'y') { chart.y = axis(found[2]); continue; }
    let { name, quoted, list } = split(found[2]);
    if (list === null) { list = name.slice(quoted.length); name = quoted; const words = /^(.*?[^\d\s,.$€£%−-])[\s:]+(?=[-−$€£]?\d)/.exec(list); if (!quoted && words) { [name] = words; list = list.slice(words[0].length); } }
    chart.series.push({ bar: what === 'b', name: label(name.replace(/:\s*$/, '')).replace(/\n/g, ' '), list });
  }
  const names = chart.x.items ?? [];
  const lists = chart.series.map((one) => valuesOf(one.list, names.length));
  const all = lists.every(Boolean) && amounts(lists.flat());
  if (!all) return null;
  for (const [i, one] of chart.series.entries()) one.values = all.splice(0, lists[i].length).map(({ value }) => value);
  chart.series = chart.series.filter((one) => one.values.some(Number.isFinite));
  const size = Math.max(names.length, ...chart.series.map((one) => one.values.length));
  // A name with an inch sign before a comma was cut in two there, and all behind it would get the number of its neighbour.
  if (chart.x.unsure && chart.series.length && names.length > size - 1 && chart.series.every((one) => one.values.length < names.length)) return null;
  const { low, high } = chart.x;
  const year = low >= 1000 && high < 3000;
  const places = Array.from({ length: size }, (_, i) => (low === undefined ? i + 1 : low + (i * (high - low)) / Math.max(1, size - 1)));
  const place = sayAll(places, [1, 2, 3, 4, 6].map((digits) => ({ digits, year })));
  chart.names = places.map((one, i) => names[i] ?? (low === undefined ? String(one) : place(one)));
  // Names that nobody misses when every second one is left out.
  chart.counted = !names.length || names.every((name) => /^\D{0,4}\d[\d.,:/-]*\D{0,3}$/.test(name));
  return chart.series.length && chart.series.length <= NAMES.length && size <= 500 && size * chart.series.filter((one) => one.bar).length <= 150 ? chart : null;
}

// ---------- drawing ----------
const SMALL = { size: 11.5, weight: 500 };
const STRONG = { size: 11.5, weight: 600 };
const text = (x, y, words, more = {}, font = SMALL) => svg('text', { x, y, 'font-size': font.size, 'font-weight': font.weight, class: 'hs-lc-fig-quiet', ...more }, words);
const round = (value) => Math.round(value * 10) / 10;
const GAP = 2;                            // px between bars that stand side by side

/** A bar from the zero line to its value: round at the end that says how much, square where it begins. */
function bar(x, y, w, h, side) {
  const r = Math.min(4, w / 2, h / 2);
  const d = { up: `M${x},${y + h} V${y + r} q0,${-r} ${r},${-r} H${x + w - r} q${r},0 ${r},${r} V${y + h} Z`,
    down: `M${x},${y} V${y + h - r} q0,${r} ${r},${r} H${x + w - r} q${r},0 ${r},${-r} V${y} Z`,
    right: `M${x},${y} H${x + w - r} q${r},0 ${r},${r} V${y + h - r} q0,${r} ${-r},${r} H${x} Z`,
    left: `M${x + w},${y} H${x + r} q${-r},0 ${-r},${r} V${y + h - r} q0,${r} ${r},${r} H${x + w} Z` }[side];
  return svg('path', { d, class: 'hs-lc-fig-full' });
}

/** The names of the series with their colours, in as many rows as they need. */
function legend(series, width) {
  const out = [];
  let x = 0;
  let y = 0;
  for (const one of series) {
    const words = wrap(one.name, width - 24, SMALL)[0] ?? '';
    const w = 16 + measure(words, SMALL).w;
    if (x && x + w > width) { x = 0; y += 19; }
    out.push(svg('g', { class: one.colour }, one.bar ? svg('rect', { x, y: y + 3, width: 10, height: 10, rx: 3, class: 'hs-lc-fig-full' })
      : svg('path', { d: `M${x},${y + 8} h11`, class: 'hs-lc-fig-line is-thick' })), text(x + 16, y + 12, words));
    x += w + 18;
  }
  return { els: out, h: y + 19 };
}

/** Where the scale begins and ends. */
function scale(chart) {
  const values = chart.series.flatMap((one) => one.values.filter(Number.isFinite));
  let low = Math.min(...values);
  let high = Math.max(...values);
  const bars = chart.series.some((one) => one.bar);
  if (chart.y.low !== undefined) { low = Math.min(low, chart.y.low); high = Math.max(high, chart.y.high); }
  // Zero belongs to bars. It is left out only where all of them would look the same: years, heights of people.
  const near = low > 0 && low > high * (bars ? 0.6 : 0.4) && (!bars || chart.y.low > 0);
  if (!near) { low = Math.min(low, 0); high = Math.max(high, 0); }
  return steps(low, high);
}

/** Names below the bars: in lines, else every second or third one, else null (they don't fit). */
function below(chart, band) {
  const most = Math.max(...chart.names.map((name) => widest(name.split(/\s+/), SMALL)));
  if (most <= band - 6) {
    const all = chart.names.map((name) => wrap(name, band - 6, SMALL));
    if (all.every((one) => one.length <= 3)) return { rows: all, every: 1, h: Math.max(...all.map((one) => one.length)) * 15 };
  }
  if (!chart.counted && chart.names.length <= 24) return null;
  const every = Math.ceil((Math.min(widest(chart.names, SMALL), 90) + 12) / band);
  return { rows: chart.names.map((name) => wrap(name, 90, SMALL).slice(0, 1)), every, h: 15 };
}

export function draw(block, { t, width }) {
  const chart = read(block);
  const ticks = chart && scale(chart);
  if (!ticks) return null;
  const { series, names } = chart;
  series.forEach((one, i) => { one.colour = `hs-lc-c-${NAMES[i]}`; });
  chart.say = sayAll(series.flatMap((one) => one.values));
  const named = series.length > 1 && series.some((one) => one.name);
  if (named) series.forEach((one, i) => { one.name ||= t('chartSeries', { n: i + 1 }); });
  const flat = /\bhorizontal\b/i.test(block.head);
  const made = (flat ? null : standing(chart, ticks, width, named)) ?? lying(chart, ticks, width, named);
  return {
    ...made,
    name: block.title || t('chartName'),
    says: names.map((name, i) => `${name}: ${series.filter((one) => Number.isFinite(one.values[i])).map((one) => (series.length > 1 && one.name ? `${one.name} ${exact(one.values[i])}` : exact(one.values[i]))).join(', ')}`).filter((line) => !/: $/.test(line)),
  };
}
const frame = (w, h, ...children) => ({ el: svg('svg', { viewBox: `0 0 ${round(w)} ${round(h)}`, width: round(w), height: round(h) }, ...children), w: round(w), h: round(h) });
/** What a pointer reads at one place: the name and every number there. */
const tip = (chart, i) => svg('title', {}, `${chart.names[i]}\n${chart.series.filter((one) => Number.isFinite(one.values[i])).map((one) => (one.name ? `${one.name}: ` : '') + exact(one.values[i])).join('\n')}`);

function standing(chart, ticks, width, named) {
  const { series, names } = chart;
  const bars = series.filter((one) => one.bar);
  const lines = series.filter((one) => !one.bar);
  const tickWords = ticks.map(sayAll(ticks));
  // With a number at each bar nobody needs a scale beside them. Unless the bars don't begin at zero: then the scale has to say so.
  const labels = bars.map((one) => one.values.map(chart.say));
  const widthOf = (bandW) => Math.min(bars.length > 1 ? 26 : 40, (bandW * (bandW < 14 ? 0.86 : 0.7) - GAP * (bars.length - 1)) / Math.max(1, bars.length));
  const roomy = (bandW) => bars.length > 0 && !lines.length && ticks[0] <= 0 && widest(labels.flat(), STRONG) <= (bars.length > 1 ? widthOf(bandW) + GAP : bandW - 4);
  const values = roomy(Math.min(92, (width - 6) / names.length));
  const left = values ? 0 : Math.ceil(widest(tickWords, SMALL)) + 10;
  const w = Math.min(width, Math.max(left + names.length * 92, 300));
  const plotW = w - left - (values ? 0 : 6);
  const band = plotW / names.length;
  let foot = below(chart, band);
  const sink = values && series.some((one) => one.values.some((value) => value < 0)) ? 18 : 0; // room for a number below the lowest bar
  if (!foot && !lines.length) return null;                                        // lying bars have room for long names
  const turned = !foot;
  // As long as they may be, and at the left edge as long as they can be.
  const cut = (name, most) => (measure(name, SMALL).w <= most ? name : `${wrap(name, most - 10, SMALL)[0].replace(/…$/, '')}…`);
  const short = turned ? names.map((name, i) => cut(name.replace(/\n/g, ' '), Math.min(108, (left + band * (i + 0.5)) / 0.77))) : null;
  if (turned) foot = { every: Math.ceil(15 / band), h: Math.ceil(widest(short, SMALL) * 0.64) + 12 };
  const key = named ? legend(series, w) : { els: [], h: 0 };
  const top = key.h + (chart.y.name ? 20 : 0) + (named || chart.y.name ? 10 : 14);
  const plotH = Math.min(220, Math.max(150, w * 0.42));
  const all = bars.flatMap((one) => one.values.filter(Number.isFinite));
  const low = values ? Math.min(0, chart.y.low ?? 0, ...all) : ticks[0];
  const high = values ? Math.max(low < 0 ? 0 : low + 1e-300, chart.y.high ?? 0, ...all) : ticks.at(-1);
  const y = (value) => round(top + plotH - ((value - low) / (high - low)) * plotH);
  const x = (i) => left + band * (i + 0.5);
  const zero = y(Math.max(low, Math.min(high, 0)));

  const each = widthOf(band);
  const back = svg('g', {}, ticks.map((tick, i) => [
    tick === 0 || values ? null : svg('path', { d: `M${left},${y(tick)} H${w}`, class: 'hs-lc-fig-grid' }),
    values ? null : text(left - 8, y(tick) + 4, tickWords[i], { 'text-anchor': 'end' })]));
  const marks = bars.map((one, k) => svg('g', { class: `${one.colour}${lines.length ? ' is-soft' : ''}` }, one.values.map((value, i) => {
    if (!Number.isFinite(value)) return null;
    const at = round(x(i) - (each * bars.length + GAP * (bars.length - 1)) / 2 + k * (each + GAP));
    const to = y(value);
    return [Math.abs(to - zero) < 0.5 ? null : bar(at, Math.min(to, zero), round(each), round(Math.abs(to - zero)), value >= 0 ? 'up' : 'down'),
      values ? text(round(at + each / 2), value >= 0 ? to - 6 : to + 15, labels[k][i], { 'text-anchor': 'middle', class: 'hs-lc-fig-text' }, STRONG) : null];
  })));
  const curves = lines.map((one) => curve(one, x, y, { zero, wash: series.length === 1 && low <= 0 && high >= 0, dots: names.length <= 31, numbers: series.length === 1 && band, say: chart.say }));
  const ground = top + plotH + sink;
  const feet = names.map((name, i) => (i % foot.every ? null : turned
    ? text(round(x(i) + 4), ground + 16, short[i], { 'text-anchor': 'end', transform: `rotate(-40 ${round(x(i) + 4)} ${ground + 16})` })
    : foot.rows[i].map((row, k) => text(round(x(i)), ground + 18 + k * 15, row, { 'text-anchor': 'middle' }))));
  let h = ground + 8 + foot.h;
  const under = chart.x.name ? text(round(left + plotW / 2), (h += 20) - 2, wrap(chart.x.name, plotW, SMALL)[0], { 'text-anchor': 'middle' }) : null;
  return frame(w, h + 4, key.els, chart.y.name ? text(0, key.h + 14, wrap(chart.y.name, w, SMALL)[0]) : null, back, marks,
    svg('path', { d: `M${left},${zero} H${w}`, class: 'hs-lc-fig-axis' }), curves, feet, under,
    names.map((_, i) => svg('g', {}, tip(chart, i), svg('rect', { x: round(left + band * i), y: top, width: round(band), height: plotH, class: 'hs-lc-fig-hit' }))));
}

/** A line from point to point. A gap in the numbers is a gap in the line. */
function curve(one, x, y, { zero, wash, dots, numbers, flat, say: inWords }) {
  const runs = [];
  let run = null;
  one.values.forEach((value, i) => { if (!Number.isFinite(value)) { run = null; return; } if (!run) runs.push(run = []); run.push(flat ? [y(value), round(x(i))] : [round(x(i)), y(value)]); });
  const path = (points) => `M${points.map((point) => point.join(',')).join(' L')}`;
  // Numbers at the points: above a hill, below a valley, so that the line does not run through them.
  const words = numbers && one.values.length <= 14 ? one.values.map(inWords) : null;
  const room = words && widest(words, STRONG) <= numbers - 8;
  return svg('g', { class: one.colour },
    wash ? runs.filter((points) => points.length > 1).map((points) => svg('path', { d: `${path(points)} L${points.at(-1)[0]},${zero} L${points[0][0]},${zero} Z`, class: 'hs-lc-fig-wash' })) : null,
    runs.map((points) => svg('path', { d: path(points), class: 'hs-lc-fig-line is-thick' })),
    runs.flat().map((point, i, all) => (dots || all.length < 3 || runs.some((points) => points.length === 1 && points[0] === point) ? svg('circle', { cx: point[0], cy: point[1], r: 4, class: 'hs-lc-fig-full hs-lc-fig-dot' }) : null)),
    room ? one.values.map((value, i) => {
      if (!Number.isFinite(value)) return null;
      const beside = [one.values[i - 1], one.values[i + 1]].filter(Number.isFinite);
      const under = beside.length && value < beside.reduce((sum, other) => sum + other, 0) / beside.length && y(value) < zero - 22;
      return text(round(x(i)), y(value) + (under ? 20 : -10), words[i], { 'text-anchor': 'middle', class: 'hs-lc-fig-text' }, STRONG);
    }) : null);
}

function lying(chart, ticks, width, named) {
  const { series, names } = chart;
  const bars = series.filter((one) => one.bar);
  const lines = series.filter((one) => !one.bar);
  const w = Math.min(width, 640);
  const rowsOf = names.map((name) => wrap(name, w * 0.34, { ...SMALL, size: 12.5 }).slice(0, 3));
  const left = Math.ceil(widest(rowsOf.flat(), { ...SMALL, size: 12.5 })) + 12;
  const words = series.map((one) => one.values.map(chart.say));
  const values = !lines.length;
  const room = values ? Math.ceil(widest(words.flat(), STRONG)) + 10 : 10;
  const low = ticks[0];
  const high = ticks.at(-1);
  const from = left + (low < 0 && values ? room : 0);
  const plotW = w - from - room;
  const x = (value) => round(from + ((value - low) / (high - low)) * plotW);
  const zero = x(Math.max(low, Math.min(high, 0)));
  const key = named ? legend(series, w) : { els: [], h: 0 };
  const each = bars.length > 1 ? 13 : 18;
  const heights = rowsOf.map((one) => Math.max(one.length * 16 + 8, bars.length * (each + 2) + 12));
  let y = key.h + (named ? 8 : 2) + (chart.x.name ? 20 : 0);
  const top = y;
  const middles = [];
  const parts = names.map((name, i) => {
    const middle = round(y + heights[i] / 2);
    middles.push(middle);
    y += heights[i];
    return svg('g', {}, tip(chart, i), svg('rect', { x: 0, y: middle - heights[i] / 2, width: w, height: heights[i], rx: 5, class: 'hs-lc-fig-hit' }),
      rowsOf[i].map((row, k) => text(left - 12, middle + 4.5 + (k - (rowsOf[i].length - 1) / 2) * 16, row, { 'text-anchor': 'end', 'font-size': 12.5, class: 'hs-lc-fig-text' })),
      bars.map((one, k) => {
        const value = one.values[i];
        if (!Number.isFinite(value)) return null;
        const at = round(middle - (bars.length * (each + 2) - 2) / 2 + k * (each + 2));
        const to = x(value);
        return svg('g', { class: `${one.colour}${lines.length ? ' is-soft' : ''}` }, Math.abs(to - zero) < 0.5 ? null : bar(Math.min(to, zero), at, round(Math.abs(to - zero)), each, value >= 0 ? 'right' : 'left'),
          values ? text(value >= 0 ? to + 7 : to - 7, round(at + each / 2 + 4), words[series.indexOf(one)][i], { 'text-anchor': value >= 0 ? 'start' : 'end', class: 'hs-lc-fig-text' }, STRONG) : null);
      }));
  });
  const bottom = y;
  const tickWords = ticks.map(sayAll(ticks));
  const grid = values ? null : ticks.map((tick, i) => [svg('path', { d: `M${x(tick)},${top} V${bottom}`, class: 'hs-lc-fig-grid' }), text(x(tick), bottom + 16, tickWords[i], { 'text-anchor': 'middle' })]);
  const curves = lines.map((one) => curve(one, (i) => middles[i], x, { dots: names.length <= 31, flat: true }));
  let h = bottom + (values ? 0 : 20);
  const under = chart.y.name ? text(round(from + plotW / 2), (h += 20) - 4, wrap(chart.y.name, w - left, SMALL)[0], { 'text-anchor': 'middle' }) : null;
  return frame(w, h + 2, key.els, chart.x.name ? text(left - 12, top - 8, wrap(chart.x.name, w, SMALL)[0], { 'text-anchor': 'end' }) : null, grid, parts,
    svg('path', { d: `M${zero},${top} V${bottom}`, class: 'hs-lc-fig-axis' }), curves, under);
}
