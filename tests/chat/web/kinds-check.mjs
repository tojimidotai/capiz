// What every drawn figure must keep, for the tests of sequence, timeline and gantt: words never lie on each other, no line and no edge goes through
// them, and nothing leaves the picture. `check` looks at a figure without a browser (with the table of widths), `real` at the same samples in the
// real WebKit, with the real font and figure.css.
import assert from 'node:assert/strict';
import { formatMessage } from '../../../Capiz/Web/lib/i18n.mjs';
import { play } from './tool.mjs';

class Fake {
  constructor(tag) { Object.assign(this, { tag, attributes: {}, children: [] }); }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...more) { this.children.push(...more); }
}
globalThis.document = { createElementNS: (space, tag) => new Fake(tag), createTextNode: (text) => ({ text }) };
const { lines, measure } = await import('../../../Capiz/Web/studio/pages/local-chat/rich/draw.mjs');

export const translator = (strings) => (key, params) => { assert.ok(Object.hasOwn(strings, key), `no text ${key}`); return formatMessage(strings[key], params); };
/** The figure of a text, as figure.mjs asks for it. */
export const drawn = (kind, source, options = {}) => kind.draw(lines(source), { t: translator(kind.STRINGS), width: 640, ...options });
export const all = (el) => [el, ...el.children.filter((child) => child.tag).flatMap(all)];
export const wordsOf = (el) => all(el).filter((one) => one.tag === 'text').map((one) => one.children.map((child) => child.text).join(''));
/** How long it takes in ms: the best of up to ten. Other work on this Mac does not count, and only what is slower than `most` each time is slow. */
export function quickest(work, most) {
  let best = Infinity;
  for (let i = 0; i < 10 && best >= most; i += 1) { const before = performance.now(); work(); best = Math.min(best, performance.now() - before); }
  return best;
}
/** Everything about a figure as one text, to compare two. */
export const written = (el) => (el.tag ? `<${el.tag} ${JSON.stringify(el.attributes)}>${el.children.map(written).join('')}` : el.text);

const numbers = (attributes, ...names) => names.map((name) => Number(attributes[name] ?? 0));
/** The points of a path: [[x, y] or null where a new line begins]. Of curves the ends and what they lean on. */
function pointsOf(d) {
  const out = [];
  let [x, y] = [0, 0];
  for (const [, sign, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const values = (rest.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    const small = sign === sign.toLowerCase();
    if (/m/i.test(sign)) out.push(null);
    if (/z/i.test(sign)) continue;
    if (/[hv]/i.test(sign)) { for (const value of values) { if (/h/i.test(sign)) x = small ? x + value : value; else y = small ? y + value : value; out.push([x, y]); } continue; }
    const size = { m: 2, l: 2, q: 4, a: 7 }[sign.toLowerCase()];
    assert.ok(size && values.length % size === 0, `a path that this test can't read: ${d}`);
    for (let i = 0; i < values.length; i += size) {
      const pairs = /a/i.test(sign) ? [values.slice(i + 5, i + 7)] : Array.from({ length: size / 2 }, (_, k) => values.slice(i + 2 * k, i + 2 * k + 2));
      const from = [x, y];
      for (const [a, b] of pairs) { [x, y] = small ? [from[0] + a, from[1] + b] : [a, b]; out.push([x, y]); }
    }
  }
  return out;
}
const around = (points) => ({ x1: Math.min(...points.map(([x]) => x)), x2: Math.max(...points.map(([x]) => x)), y1: Math.min(...points.map(([, y]) => y)), y2: Math.max(...points.map(([, y]) => y)) });

function boxOf({ tag, attributes, children }) {
  if (tag === 'rect') { const [x, y, w, h] = numbers(attributes, 'x', 'y', 'width', 'height'); assert.ok(w > 0 && h > 0, `a rect of ${w} x ${h}`); return { x1: x, x2: x + w, y1: y, y2: y + h }; }
  if (tag === 'circle') { const [x, y, r] = numbers(attributes, 'cx', 'cy', 'r'); return { x1: x - r, x2: x + r, y1: y - r, y2: y + r }; }
  if (tag === 'path') return around(pointsOf(attributes.d).filter(Boolean));
  const [x, y, size, weight] = numbers(attributes, 'x', 'y', 'font-size', 'font-weight');
  const text = children.map((child) => child.text).join('');
  const { w } = measure(text, { size, weight });
  const from = x - w * { start: 0, middle: 0.5, end: 1 }[attributes['text-anchor'] ?? 'start'];
  return { text, on: attributes.class.includes('hs-lc-fig-on'), x1: from, x2: from + w, y1: y - size * 0.76, y2: y + size * 0.2 };
}
const meet = (a, b, more = 0) => a.x1 < b.x2 - more && b.x1 < a.x2 - more && a.y1 < b.y2 - more && b.y1 < a.y2 - more;
const holds = (a, b) => a.x1 <= b.x1 + 0.6 && a.x2 >= b.x2 - 0.6 && a.y1 <= b.y1 + 0.6 && a.y2 >= b.y2 - 0.6;

/** Fails when a figure does not keep what stands at the top of this file. */
export function check(figure, what) {
  const { el, w, h, name, says } = figure;
  assert.equal(el.attributes.viewBox, `0 0 ${w} ${h}`, what);
  assert.ok(Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0, `${what}: ${w} x ${h}`);
  assert.ok(name && says.length && says.every((line) => line && !line.includes('\n')), `${what}: nothing is said`);
  const parts = all(el).filter((one) => ['rect', 'circle', 'path', 'text'].includes(one.tag) && one.attributes.d !== '').map((one) => ({ one, box: boxOf(one) }));
  for (const { one, box } of parts) assert.ok(box.x1 >= -0.01 && box.y1 >= -0.01 && box.x2 <= w + 0.01 && box.y2 <= h + 0.01, `${what}: ${one.tag} ${box.text ?? ''} leaves the picture: ${JSON.stringify(box)} of ${w} x ${h}`);
  const texts = parts.filter(({ one }) => one.tag === 'text').map(({ box }) => box);
  texts.forEach((a, i) => { for (const b of texts.slice(i + 1)) assert.ok(!meet(a, b), `${what}: "${a.text}" lies on "${b.text}"`); });
  for (const { one, box } of parts) {
    if (one.tag === 'rect') for (const text of texts) assert.ok(!meet(box, text, 0.5) || holds(box, text), `${what}: an edge goes through "${text.text}"`);
    if (one.tag === 'path') {
      const points = pointsOf(one.attributes.d);
      points.forEach((point, i) => {
        const before = points[i - 1];
        // The number of a message lies on a dot of its own, which covers the line.
        if (point && before) for (const text of texts) assert.ok(text.on || !meet(around([before, point]), text, -0.01), `${what}: a line goes through "${text.text}"`);
      });
    }
  }
}

/** The samples with letters lost, doubled and swapped, whole lines too: a figure or null must come out, never an error. */
export function* broken(samples, count) {
  let seed = 7;
  const random = (n) => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return Math.floor((((x ^ (x >>> 14)) >>> 0) / 4294967296) * n); };
  const signs = [':', ';', ',', '-', '>', '"', '(', ')', '\n', ' ', '+', 'x', '0', 'end', '\n  ', '%%', '…'];
  for (let i = 0; i < count; i += 1) {
    const text = samples[random(samples.length)];
    const rows = text.split('\n');
    for (let k = random(4); k >= 0; k -= 1) {
      const at = 1 + random(rows.length - 1);
      const row = rows[at] ?? '';
      const cut = random(row.length + 1);
      rows.splice(at, 1, ...[[], [row, row], [row.slice(0, cut) + row.slice(cut + 1 + random(4))], [row.slice(0, cut) + signs[random(signs.length)] + row.slice(cut)], [row.slice(0, cut)]][random(5)]);
    }
    yield rows.join('\n');
  }
}

/** The samples in the real WebKit: { wrong: [what is wrong], slowest: ms }. The words are measured as they are drawn. */
export async function real(file, samples, widths) {
  const { result, noise } = await play('start,bare', `
    const { lines } = await import('/web/studio/pages/local-chat/rich/draw.mjs');
    const kind = await import('/web/studio/pages/local-chat/rich/${file}.mjs');
    const { formatMessage } = await import('/web/lib/i18n.mjs');
    const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/rich/figure.css';
    await new Promise((done) => { sheet.onload = done; document.head.append(sheet); });
    const place = document.createElement('figure'); place.className = 'hs-lc-fig'; place.style.cssText = 'position:fixed;inset:0;overflow:auto'; document.body.append(place);
    const wrong = []; let slowest = 0;
    for (const [name, source] of Object.entries(${JSON.stringify(samples)})) for (const width of ${JSON.stringify(widths)}) {
      const before = performance.now();
      const out = kind.draw(lines(source), { t: (key, params) => formatMessage(kind.STRINGS[key], params), width });
      slowest = Math.max(slowest, performance.now() - before);
      out.el.style.width = out.w + 'px'; out.el.style.height = out.h + 'px';
      place.replaceChildren(out.el);
      const texts = [...out.el.querySelectorAll('text')].map((el) => { const { x, y, width: w, height: h } = el.getBBox(); return { text: el.textContent, x1: x, x2: x + w, y1: y + h * 0.18, y2: y + h * 0.82 }; });
      const at = name + ' at ' + width + ': ';
      texts.forEach((a, i) => {
        if (a.x1 < -1.5 || a.y1 < -1 || a.x2 > out.w + 1.5 || a.y2 > out.h + 1) wrong.push(at + '"' + a.text + '" leaves the picture');
        for (const b of texts.slice(i + 1)) if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) wrong.push(at + '"' + a.text + '" lies on "' + b.text + '"');
      });
    }
    return { wrong, slowest };`);
  assert.equal(noise, '');
  return result;
}
