// Capiz › Chat: a pie from what a model wrote (mermaid's `pie`). A ring with its sum in the middle when the numbers are to be seen
// (`showData`) or a donut was asked for, else a full disc. Names, numbers and shares stand beside it in columns, so nobody has to guess a colour.
import { amounts, percent, say } from './chart.mjs';
import { NAMES, label, measure, svg, wrap } from './draw.mjs';

export const kinds = ['pie', 'donut', 'doughnut'];

export const STRINGS = {
  pieName: 'Pie chart',
  pieOther: 'Other',
  pieTotal: 'Total',
};

const NAME = { size: 13, weight: 500 };
const SMALL = { size: 11.5, weight: 500 };
const STRONG = { size: 13, weight: 600 };
const round = (value) => Math.round(value * 100) / 100;

const UNCLEAR = { name: '', written: '' };
const CLOSED = { '"': '"', "'": "'", '`': '`', '“': '”' };
/**
 * A name in marks. It goes on to the last mark before a colon: "13" MacBook" : 30. Without such a colon it ends at the first one, and if there is another
 * mark or a colon behind that, nobody knows where it ends.
 */
function quoted(row) {
  const close = CLOSED[row[0]];
  if (!close) return null;
  const last = [...row.matchAll(/["'`”](?=\s*[:=])/g)].findLast((mark) => mark.index && mark[0] === close)?.index;
  const end = last ?? row.indexOf(close, 1);
  const written = row.slice(end + 1).replace(/^\s*[:=,-]*\s*/, '');
  if (end < 1 || !/\d/.test(written)) return null;
  if (!last && (written.includes(close) || /[:=]/.test(written))) return UNCLEAR;
  const name = row.slice(1, end);
  // An inch sign at the end is no mark that was forgotten.
  return { name: name.includes('"') ? `"${name}"` : name, written };
}
/** The name and what stands behind it, null if the row is none of a part. "Dogs" : 386 · Dogs: 45% · Dogs = 40 · - "A: B" 3 · Dogs (45 %) */
function part(line) {
  const row = line.replace(/^[-*•]\s+(?=\D)/, '').replace(/[,;]$/, '');
  const marked = quoted(row);
  if (marked === UNCLEAR) return UNCLEAR;
  const found = marked ? [null, marked.name, marked.written]
    : /^(.*\S)\s*[:=]\s*([^:=]*\d[^:=]*)$/.exec(row) ?? /^(.*\S)\s*\(([^()]*\d[^()]*)\)$/.exec(row) ?? /^(.*\D)\s+([-−]?[$€£]?\s?\d[\d.,_]*\s?(?:%|\p{L}{1,3})?)$/u.exec(row);
  if (found && !/\d:\d\d(?:\s?\p{L}{1,3})?$/u.test(row)) return { name: label(found[1]).replace(/\n/g, ' '), written: label(found[2]).replace(/\n/g, ' ') };
  // A name with something behind it that is no number: a part all the same, only not one that we can measure.
  return /^[^:=]*[^\s:=]\s*[:=]\s*\S/.test(row) && !/^acc(?:Title|Descr)\b/i.test(row) ? UNCLEAR : null;
}

export function draw(block, { t, width }) {
  const rows = block.rest.filter((row) => !/^showData$/i.test(row.text));
  const data = /\bshowData\b/i.test(block.head) || rows.length < block.rest.length;
  const found = rows.map((row) => part(row.text)).filter(Boolean);
  // Without one of them the shares of all others would be wrong. So the code is shown.
  const numbered = found.every((one) => one.written) && amounts(found.map((one) => one.written));
  if (!numbered) return null;
  let parts = found.map((one, i) => ({ ...one, ...numbered[i] })).filter((one) => one.name && one.value > 0 && Number.isFinite(one.value));
  for (const one of parts) one.written = /^[\d.,_\s]+$/.test(one.written) ? say(one.value, { digits: 8 }) : one.written.slice(0, 16);
  const total = parts.reduce((sum, one) => sum + one.value, 0);
  if (!parts.length || parts.length > 150 || !(total < 1e300)) return null;
  // "45%" is a share already: it is said as it was written, also when all of them make 90 or 110.
  const shares = parts.every((one) => one.written.endsWith('%'));
  const share = (value) => (value < total / 100 ? `<${percent(0.01)}` : percent(value / total));
  for (const one of parts) one.share = shares ? one.written.replace(/\s+%$/, '%') : share(one.value);
  // What stands at every number ("€", " h") stands at their sums too. But not the "k" of "2k": the sum of 2k and 3k is no "5,000k".
  const around = (value) => /^([^\d]*)[\d.,_\s]*\d(\D*)$/.exec(value)?.slice(1) ?? ['', ''];
  const [before, behind] = parts.map((one) => (one.factor === 1 ? around(one.written) : ['', ''])).reduce((so, one) => (so.join(0) === one.join(0) ? so : ['', '']));
  const summed = (value, how) => `${before}${say(value, how)}${behind}`;
  const all = parts;

  // More than seven colours nobody can tell apart, and very thin slices nobody can see: the small ones become one, and stand there as text.
  const tiny = parts.filter((one) => one.value < total * 0.015);
  let small = tiny.length > 1 ? tiny : [];
  if (parts.length - small.length + (small.length ? 1 : 0) > NAMES.length) small = [...parts].sort((a, b) => b.value - a.value).slice(NAMES.length - 1);
  if (small.length) {
    const sum = small.reduce((so, one) => so + one.value, 0);
    parts = [...parts.filter((one) => !small.includes(one)), { name: t('pieOther'), value: sum, written: summed(sum), share: shares ? `${say(sum, { digits: 1 })}%` : share(sum), small }];
  }
  parts.forEach((one, i) => { one.colour = `hs-lc-c-${one.small ? 'gray' : NAMES[i]}`; });

  const numbers = data && !shares;
  const ring = numbers || /\b(?:donut|doughnut)\b/i.test(block.head);

  // ---------- the names ----------
  const valueW = numbers ? Math.max(...parts.map((one) => measure(one.written, NAME).w)) + 18 : 0;
  const shareW = Math.max(...parts.map((one) => measure(one.share, STRONG).w)) + 18;
  // Beside the pie, unless the names would have to be squeezed there.
  const roomy = Math.min(width, 640) - 188 - 34 - 20 - valueW - shareW;
  const beside = roomy >= Math.min(170, Math.max(...parts.map((one) => measure(one.name, NAME).w), small.length ? 120 : 0));
  const size = beside ? 188 : Math.min(196, width);
  const gap = beside ? 34 : 0;
  const most = beside ? roomy : width - 20 - valueW - shareW;
  const listed = (one) => wrap(one.small.map((other) => `${other.name} ${other.share}`).join(', '), most, SMALL);
  for (const one of parts) { one.rows = wrap(one.name, most, NAME).slice(0, 3); one.under = one.small ? listed(one) : []; }
  const nameW = Math.max(...parts.map((one) => Math.max(...one.rows.map((row) => measure(row, NAME).w), ...one.under.map((row) => measure(row, SMALL).w))));
  const keyW = 20 + nameW + valueW + shareW;
  const heights = parts.map((one) => one.rows.length * 17 + one.under.length * 15 + 9);
  const keyH = heights.reduce((sum, h) => sum + h, 0) - 9;
  const w = beside ? size + gap + keyW : Math.max(size, keyW);
  const h = beside ? Math.max(size, keyH) : size + 20 + keyH;
  const left = beside ? size + gap : (w - keyW) / 2;
  let y = beside ? (h - keyH) / 2 : size + 20;
  const key = parts.map((one, i) => {
    const at = y + 13;
    y += heights[i];
    const words = (x, line, text, font, more = {}) => svg('text', { x: round(x), y: round(line), 'font-size': font.size, 'font-weight': font.weight, class: 'hs-lc-fig-text', ...more }, text);
    return [svg('g', { class: one.colour }, svg('rect', { x: round(left), y: round(at - 10), width: 11, height: 11, rx: 3.5, class: 'hs-lc-fig-full' })),
      one.rows.map((row, k) => words(left + 20, at + k * 17, row, NAME)),
      one.under.map((row, k) => words(left + 20, at + one.rows.length * 17 + k * 15 - 1, row, SMALL, { class: 'hs-lc-fig-quiet' })),
      numbers ? words(left + 20 + nameW + valueW, at, one.written, NAME, { 'text-anchor': 'end', class: 'hs-lc-fig-quiet' }) : null,
      words(left + keyW, at, one.share, STRONG, { 'text-anchor': 'end' })];
  });

  // ---------- the slices ----------
  const middle = [beside ? size / 2 : w / 2, beside ? h / 2 : size / 2];
  const outer = size / 2 - 1;
  const inner = ring ? outer * 0.63 : 0;
  const at = (radius, turn) => `${round(middle[0] + radius * Math.sin(turn * 2 * Math.PI))},${round(middle[1] - radius * Math.cos(turn * 2 * Math.PI))}`;
  let turn = 0;
  const slices = parts.map((one) => {
    const [from, to] = [turn, turn += one.value / total];
    const big = to - from > 0.5 ? 1 : 0;
    // A slice that is everything has no two ends: two halves instead.
    const arc = (radius, a, b, way) => (to - from > 0.9999 ? `A${radius},${radius} 0 0 ${way} ${at(radius, (a + b) / 2)} A${radius},${radius} 0 0 ${way} ${at(radius, b)}` : `A${radius},${radius} 0 ${big} ${way} ${at(radius, b)}`);
    const d = ring ? `M${at(outer, from)} ${arc(outer, from, to, 1)} L${at(inner, to)} ${arc(inner, to, from, 0)} Z` : `M${to - from > 0.9999 ? at(outer, from) : `${round(middle[0])},${round(middle[1])} L${at(outer, from)}`} ${arc(outer, from, to, 1)} Z`;
    return svg('g', { class: one.colour }, svg('title', {}, `${one.name}: ${numbers ? `${one.written}, ` : ''}${one.share}`), svg('path', { d, class: `hs-lc-fig-full${parts.length > 1 ? ' hs-lc-fig-slice' : ''}` }));
  });
  const sum = summed(total, { short: total >= 1e6 });
  const centre = ring && numbers ? [
    svg('text', { x: round(middle[0]), y: round(middle[1] + 5), 'text-anchor': 'middle', 'font-size': 24, 'font-weight': 600, class: 'hs-lc-fig-text' }, sum),
    svg('text', { x: round(middle[0]), y: round(middle[1] + 23), 'text-anchor': 'middle', 'font-size': SMALL.size, 'font-weight': SMALL.weight, class: 'hs-lc-fig-quiet' }, t('pieTotal'))] : null;

  return {
    el: svg('svg', { viewBox: `0 0 ${round(w)} ${round(h)}`, width: round(w), height: round(h) }, slices, centre, key),
    w: round(w), h: round(h),
    name: block.title || t('pieName'),
    says: all.map((one) => `${one.name}: ${numbers ? `${one.written}, ` : ''}${one.share}`),
  };
}
