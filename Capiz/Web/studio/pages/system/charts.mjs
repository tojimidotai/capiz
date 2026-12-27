// Capiz › System › Usage: the daily chart (DESIGN §4.21). Inline SVG drawn by the page, no library.
// The geometry (nice axis, stacked bars, label thinning) is pure and node-tested; svgChart() turns it into SVG
// nodes with a document passed in, so the tests never need a DOM.

/** A "nice" axis maximum ≥ value: 1, 2, 2.5, 5 or 10 × a power of ten (0 → 1). */
export function niceMax(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(v));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= v - 1e-12) return step * power;
  }
  return 10 * power;
}

/** Evenly spaced tick values from 0 to max (count intervals). */
export function ticks(max, count = 4) {
  const top = Number(max) > 0 ? Number(max) : 1;
  const steps = Math.max(1, Math.round(count));
  return Array.from({ length: steps + 1 }, (_, i) => +(top * (i / steps)).toPrecision(12));
}

/** Which day labels to print: at most `maxLabels`, always the first and the last. */
export function labelIndexes(length, maxLabels = 8) {
  const total = Math.max(0, Math.round(length));
  if (!total) return [];
  if (total <= maxLabels) return Array.from({ length: total }, (_, i) => i);
  const step = Math.ceil((total - 1) / (maxLabels - 1));
  const out = [];
  for (let i = 0; i < total; i += step) out.push(i);
  if (out[out.length - 1] !== total - 1) {
    if (total - 1 - out[out.length - 1] < step / 2) out.pop();
    out.push(total - 1);
  }
  return out;
}

/**
 * Bar geometry for the daily chart.
 * slots: fillDays() output. mode 'tokens' stacks input (bottom) and output (top); 'cost' draws estimated cost.
 * Returns { width, height, plot: {x, y, w, h}, max, ticks: [{ value, y }], bars: [{ index, day, x, w, total,
 *   segments: [{ kind, value, y, h }] }], labels: [{ index, day, x }] }. Zero days get no segments (an empty slot
 * keeps its place). A non-zero value is at least 1.5 px tall so a tiny day still shows.
 */
export function barGeometry(slots, { width = 640, height = 200, mode = 'tokens', padLeft = 44, padRight = 8, padTop = 10, padBottom = 22, gap = 0.28, maxLabels = 8 } = {}) {
  const list = Array.isArray(slots) ? slots : [];
  const plot = { x: padLeft, y: padTop, w: Math.max(10, width - padLeft - padRight), h: Math.max(10, height - padTop - padBottom) };
  const valueOf = (slot) => (mode === 'cost' ? [['cost', num(slot?.cost)]] : [['input', num(slot?.input)], ['output', num(slot?.output)]]);
  const totals = list.map((slot) => valueOf(slot).reduce((sum, [, v]) => sum + v, 0));
  const max = niceMax(Math.max(0, ...totals));
  const slotW = list.length ? plot.w / list.length : plot.w;
  const barW = Math.max(1, slotW * (1 - gap));
  const scale = (v) => (v / max) * plot.h;
  const bars = list.map((slot, index) => {
    const x = plot.x + index * slotW + (slotW - barW) / 2;
    let base = plot.y + plot.h;
    const segments = [];
    for (const [kind, value] of valueOf(slot)) {
      if (value <= 0) continue;
      const h = Math.max(1.5, scale(value));
      base -= h;
      segments.push({ kind, value, y: round(base), h: round(h) });
    }
    return { index, day: slot?.day || '', x: round(x), w: round(barW), total: totals[index], segments };
  });
  const tickList = ticks(max, 4).map((value) => ({ value, y: round(plot.y + plot.h - scale(value)) }));
  const labels = labelIndexes(list.length, maxLabels).map((index) => ({ index, day: list[index]?.day || '', x: round(plot.x + index * slotW + slotW / 2) }));
  return { width, height, plot, max, ticks: tickList, bars, labels, mode };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Build the chart SVG from a geometry. doc: the document; formatValue(v) for axis labels; formatDay(day) for x
 * labels; describe(bar) → accessible text for a bar (also the hover card). onFocusBar(bar, rect|null) is called on
 * hover/focus so the page can show its tooltip card.
 */
export function svgChart(doc, geometry, { formatValue = String, formatDay = String, describe = () => '', onFocusBar = null, label = '' } = {}) {
  const el = (tag, attrs = {}, ...children) => {
    const node = doc.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== null && value !== undefined) node.setAttribute(key, String(value));
    for (const child of children) if (child) node.append(child);
    return node;
  };
  const { width, height, plot } = geometry;
  const svg = el('svg', { class: 'hs-sys-chart-svg', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'group', 'aria-label': label || null });
  const grid = el('g', { class: 'hs-sys-chart-grid', 'aria-hidden': 'true' });
  for (const tick of geometry.ticks) {
    grid.append(el('line', { x1: plot.x, x2: plot.x + plot.w, y1: tick.y, y2: tick.y, class: tick.value === 0 ? 'is-base' : null }));
  }
  svg.append(grid);
  const bars = el('g', { class: 'hs-sys-chart-bars' });
  // One tab stop for the whole chart (w4check: 90 days were 90 tab stops); arrows, Home and End move between days.
  const last = geometry.bars.length - 1;
  geometry.bars.forEach((bar, position) => {
    const text = describe(bar);
    const group = el('g', { class: ['hs-sys-bar', bar.segments.length ? '' : 'is-zero'].join(' ').trim(), tabindex: position === last ? '0' : '-1', role: 'img', 'aria-label': text, 'data-index': bar.index });
    // A full-height hit area so thin bars are easy to hover.
    group.append(el('rect', { class: 'hs-sys-bar-hit', x: bar.x - 1, y: plot.y, width: bar.w + 2, height: plot.h, rx: 3 }));
    bar.segments.forEach((segment, i) => {
      const top = i === bar.segments.length - 1;
      const radius = Math.min(4, bar.w / 2, segment.h);
      if (top && radius > 0.5) {
        // Rounded top (4 px), square bottom.
        const x = bar.x; const y = segment.y; const w = bar.w; const h = segment.h; const r = radius;
        group.append(el('path', { class: `hs-sys-seg is-${segment.kind}`, d: `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z` }));
      } else {
        group.append(el('rect', { class: `hs-sys-seg is-${segment.kind}`, x: bar.x, y: segment.y, width: bar.w, height: segment.h }));
      }
    });
    if (typeof onFocusBar === 'function') {
      const enter = () => onFocusBar(bar, group);
      const leave = () => onFocusBar(null, null);
      group.addEventListener('mouseenter', enter);
      group.addEventListener('focus', enter);
      group.addEventListener('mouseleave', leave);
      group.addEventListener('blur', leave);
    }
    bars.append(group);
  });
  bars.addEventListener('keydown', (event) => {
    const list = [...bars.children];
    const from = list.indexOf(event.target);
    if (from < 0) return;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: list.length - 1 }[event.key];
    if (to === undefined || to < 0 || to >= list.length) return;
    event.preventDefault();
    for (const node of list) node.setAttribute('tabindex', node === list[to] ? '0' : '-1');
    list[to].focus();
  });
  svg.append(bars);
  return {
    svg,
    yLabels: geometry.ticks.map((tick) => ({ text: formatValue(tick.value), top: (tick.y / height) * 100 })),
    xLabels: geometry.labels.map((item) => ({ text: formatDay(item.day), left: (item.x / width) * 100 })),
  };
}
