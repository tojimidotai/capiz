// Capiz › Code: what the side panel draws with Capiz's own height lines (look: side.css): the edge around the preview, the picture
// in an empty preview while a page is being made, and the rings of the history. Only shapes, no texts and no data.

const SVG = 'http://www.w3.org/2000/svg';
export const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
};

/** A closed soft line through these points. */
function closed(dots) {
  const mid = (p, q) => `${((p[0] + q[0]) / 2).toFixed(1)} ${((p[1] + q[1]) / 2).toFixed(1)}`;
  return `M${mid(dots[dots.length - 1], dots[0])}${dots.map((p, k) => `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(p, dots[(k + 1) % dots.length])}`).join('')}Z`;
}

/** One height line of a map around a place. */
export function ring(at, radius, seed) {
  const count = 22;
  return closed(Array.from({ length: count }, (_, k) => {
    const a = (k / count) * Math.PI * 2;
    const r = radius * (1 + 0.07 * Math.sin(2 * a + seed) + 0.045 * Math.sin(3 * a - seed));
    return [at.x + r * Math.cos(a), at.y + r * Math.sin(a)];
  }));
}

/**
 * The edge of the preview. The page is a Mac view on top of everything here, so what moves runs beside it: two sweeps that go round
 * while the page is built, a line that closes when it is there, and a thin line that passes down while the agent looks at it.
 */
export function createEdge({ h }) {
  const drawing = svg('svg', { class: 'hs-code-side-edge', 'aria-hidden': 'true' });
  const line = (name) => svg('rect', { class: name, pathLength: 100 });
  // Each sweep is three strokes that begin at the same point: together they fade out behind it.
  drawing.append(line('calm'), ...['far', 'near'].flatMap((where) => ['tail', 'body', 'head'].map((part) => line(`sweep ${where} ${part}`))), line('close'));
  return [drawing, h('i', { class: 'hs-code-side-scan', attrs: { 'aria-hidden': 'true' } })];
}

// ---------- The empty preview ----------

const POINTS = 56;
/** Each height line (its radius) and the part of a page that it becomes: the page, its picture, two cards, its title. */
const FORMS = [
  { r: 62, x: 0, y: 0, w: 168, h: 118 },
  { r: 50, x: 0, y: -4, w: 140, h: 36 },
  { r: 38, x: -36, y: 36, w: 68, h: 28 },
  { r: 27, x: 36, y: 36, w: 68, h: 28 },
  { r: 16, x: -40, y: -39, w: 60, h: 9 },
];
const smooth = (k) => { const n = Math.min(1, Math.max(0, k)); return n * n * (3 - 2 * n); };
/** A corner needs many points, a side few: a "squared" circle has them just so. */
const squared = (v) => Math.sign(v) * Math.abs(v) ** 0.16;

/** Height lines that gather into the outline of a page: `whole` false, they only try to; true, they get there and stay. */
export function createSketch({ parts }) {
  const el = svg('svg', { class: 'hs-code-side-sketch', viewBox: '-100 -74 200 148', 'aria-hidden': 'true' });
  const lines = FORMS.map((_, i) => svg('path', { opacity: (1 - i * 0.1).toFixed(2) }));
  el.append(...lines);
  let whole = false;
  let on = false;
  let frame = 0;
  let last = 0;
  let time = 0;
  let near = 0;                        // 0: height lines, 1: a page

  function paint() {
    FORMS.forEach((form, i) => {
      const k = smooth(near * 1.5 - i * 0.12);
      const wave = 1 - k * 0.94;
      lines[i].setAttribute('d', closed(Array.from({ length: POINTS }, (_, n) => {
        const a = (n / POINTS) * Math.PI * 2;
        const r = form.r * (1 + wave * (0.11 * Math.sin(2 * a + time * 0.5 + i * 0.35) + 0.06 * Math.sin(3 * a - time * 0.36 + i * 0.5)));
        const page = [form.x + (form.w / 2) * squared(Math.cos(a)), form.y + (form.h / 2) * squared(Math.sin(a))];
        return [r * Math.cos(a) * (1 - k) + page[0] * k, r * Math.sin(a) * 0.92 * (1 - k) + page[1] * k];
      })));
      lines[i].style.fillOpacity = i ? (k * 0.1).toFixed(3) : '0';
    });
  }
  function tick(now) {
    frame = 0;
    if (!on) return;
    if (now - last > 30) {                                                // about 30 pictures a second are plenty
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time += dt;
      const goal = whole ? 1 : 0.13 * (1 - Math.cos(time * 0.55));
      near += (goal - near) * Math.min(1, dt * 0.45);
      paint();
    }
    frame = requestAnimationFrame(tick);
  }
  return {
    el,
    /** Draws and moves only while it is on. Without movement it is there at once, as far as it goes. */
    run(next, page) {
      whole = page;
      if (next && parts.still) { on = false; near = whole ? 1 : 0; paint(); return; }
      if (next === on) return;
      on = next;
      cancelAnimationFrame(frame);
      if (on) { last = performance.now(); paint(); frame = requestAnimationFrame(tick); }
    },
  };
}
