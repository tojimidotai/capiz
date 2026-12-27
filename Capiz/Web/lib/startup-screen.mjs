// Startup screen: a border that draws itself around the panel as the readiness
// progress bar, with the current check's count, state, name and detail in the
// middle. sidepanel.js owns when the screen shows; this module only paints it
// from deriveStartupView().
//
// Capiz (Stage 3, DESIGN-3 §10.4): in Capiz the border is Capiz's own
// orbit frame (a rounded track, a progress line with a small "moon" at its head,
// four corner rings and two faint orbit ellipses behind the logo), behind the
// flag hs.studio.flags.orbitFrame (on in dev builds unless stored false, off in
// release until the user signs off). The Greek key (Meander) border stays only
// for the non-Studio path and for the flag turned off.

import { startupDockTip } from './connection-test-result.mjs';
import { createLogoVeil } from './startup-logo-veil.mjs';
import { IS_CAPIZ } from './studio-native.mjs';
import { studioStore } from '../studio/store.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const GREEK = ['Α', 'Β', 'Γ', 'Δ', 'Ε', 'Ζ', 'Η', 'Θ', 'Ι', 'Κ', 'Λ', 'Μ', 'Ν', 'Ξ', 'Ο', 'Π'];

// One meander unit on a 10 x 8 grid; y = 8 is the continuous outer line.
const KEY_UNIT = Object.freeze([[0, 8], [0, 0], [8, 0], [8, 6], [4, 6], [4, 4], [6, 4], [6, 2], [2, 2], [2, 8], [10, 8]]);

// A line for each check while it has nothing more specific to say.
// Capiz: its own voice (orbits, signals, threads) instead of the
// extension's lines. Each English line is also a locale message
// (startup.line.*), so translateText() localizes it.
export const STARTUP_STEP_LINES = Object.freeze({
  settings: 'Aligning the orbits',
  gateway: 'Opening the channel',
  capabilities: 'Charting the toolkit',
  models: 'Waking the models',
  selectedModel: 'Tuning the voice',
  skills: 'Laying out the skills',
  profiles: 'Gathering the profiles',
  sessions: 'Recalling recent chats',
  sessionBinding: 'Threading the conversation',
});

const FAILED_STATUSES = new Set(['error', 'unreachable', 'unconfigured']);
const pad = (n) => String(n).padStart(2, '0');

/**
 * The Greek key path around a width x height box. Each edge holds a whole
 * number of units, stretched slightly to fit, so the corners always meet.
 */
export function meanderGeometry(width, height, { inset = 12, cell = 2.2, unitWidth = 22 } = {}) {
  const x0 = inset;
  const y0 = inset;
  const x1 = Math.max(x0 + 60, width - inset);
  const y1 = Math.max(y0 + 60, height - inset);
  const band = 8 * cell;
  const points = [];
  const cornerIndex = [];
  const edge = (length, map) => {
    const units = Math.max(1, Math.round(length / unitWidth));
    const w = length / units;
    for (let u = 0; u < units; u += 1) {
      KEY_UNIT.forEach(([ux, uy], i) => {
        if (u > 0 && i === 0) return;
        points.push(map(((ux + 10 * u) * w) / 10, (8 - uy) * cell));
      });
    }
  };
  points.push([x0, y0 + band]);
  cornerIndex.push(points.length);
  points.push([x0, y0]);
  edge(x1 - x0 - 2 * band, (u, v) => [x0 + band + u, y0 + v]);
  cornerIndex.push(points.length);
  points.push([x1, y0]);
  edge(y1 - y0 - 2 * band, (u, v) => [x1 - v, y0 + band + u]);
  cornerIndex.push(points.length);
  points.push([x1, y1]);
  edge(x1 - x0 - 2 * band, (u, v) => [x1 - band - u, y1 - v]);
  cornerIndex.push(points.length);
  points.push([x0, y1]);
  edge(y1 - y0 - 2 * band, (u, v) => [x0 + v, y1 - band - u]);

  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) {
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = lengths[lengths.length - 1];
  return {
    d: `M${points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}`,
    total,
    band,
    frame: { x0, y0, x1, y1 },
    corners: [[x0, y0], [x1 - band, y0], [x1 - band, y1 - band], [x0, y1 - band]],
    cornerFractions: cornerIndex.map((i) => lengths[i] / total),
  };
}

// ---------------------------------------------------------------------------
// Orbit frame (Capiz). Pure geometry first, then the flag.

const DEG = Math.PI / 180;
const finiteOr = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * The orbit frame around a width x height box: a rounded rectangle at `inset`
 * from the edges with corner `radius`, as one path that starts at the top-left
 * corner (the middle of its arc) and runs clockwise back to it.
 * Returns { d, total, corners:[{x,y}×4] (the inset corners: TL, TR, BR, BL),
 * cornerFractions (where the path passes each corner, 0 for TL), frame, radius,
 * segments } — `segments` is what orbitFramePointAt walks.
 */
export function orbitFrameGeometry(width, height, { inset = 12, radius = 18 } = {}) {
  const pad = Math.max(0, finiteOr(inset, 12));
  const x0 = pad;
  const y0 = pad;
  const x1 = Math.max(x0 + 60, finiteOr(width, 0) - pad);
  const y1 = Math.max(y0 + 60, finiteOr(height, 0) - pad);
  const r = Math.max(0, Math.min(finiteOr(radius, 18), (x1 - x0) / 2, (y1 - y0) / 2));
  const across = x1 - x0 - 2 * r;
  const down = y1 - y0 - 2 * r;
  const arc = (cx, cy, from, to) => ({ type: 'arc', cx, cy, r, from: from * DEG, to: to * DEG, length: r * (to - from) * DEG });
  const line = (ax, ay, bx, by) => ({ type: 'line', ax, ay, bx, by, length: Math.hypot(bx - ax, by - ay) });
  // Clockwise on screen (y grows downwards) = increasing angle.
  const segments = [
    arc(x0 + r, y0 + r, 225, 270),
    line(x0 + r, y0, x1 - r, y0),
    arc(x1 - r, y0 + r, 270, 360),
    line(x1, y0 + r, x1, y1 - r),
    arc(x1 - r, y1 - r, 0, 90),
    line(x1 - r, y1, x0 + r, y1),
    arc(x0 + r, y1 - r, 90, 180),
    line(x0, y1 - r, x0, y0 + r),
    arc(x0 + r, y0 + r, 180, 225),
  ];
  const total = segments.reduce((sum, s) => sum + s.length, 0);
  const at = (s, angle) => [s.cx + s.r * Math.cos(angle), s.cy + s.r * Math.sin(angle)];
  const f = (n) => (Math.round(n * 100) / 100).toString();
  const [sx, sy] = at(segments[0], segments[0].from);
  let d = `M${f(sx)},${f(sy)}`;
  for (const s of segments) {
    if (s.type === 'line') {
      d += `L${f(s.bx)},${f(s.by)}`;
    } else {
      const [ex, ey] = at(s, s.to);
      d += `A${f(r)},${f(r)} 0 0 1 ${f(ex)},${f(ey)}`;
    }
  }
  // Where the path passes the middle of each corner arc.
  const eighth = (Math.PI * r) / 4;
  const quarter = 2 * eighth;
  const cornerLengths = [0, eighth + across + eighth, eighth + across + quarter + down + eighth,
    eighth + across + quarter + down + quarter + across + eighth];
  return {
    d,
    total,
    radius: r,
    frame: { x0, y0, x1, y1 },
    corners: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }],
    cornerFractions: cornerLengths.map((length) => (total > 0 ? length / total : 0)),
    segments,
  };
}

/** The point at `fraction` (0…1, clamped; NaN → 0) along an orbit frame path. */
export function orbitFramePointAt(geometry, fraction) {
  const segments = geometry?.segments || [];
  if (!segments.length) return { x: 0, y: 0 };
  const k = Math.max(0, Math.min(1, finiteOr(fraction, 0)));
  let left = k * finiteOr(geometry.total, 0);
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i];
    if (left <= s.length || i === segments.length - 1) {
      const t = s.length > 0 ? Math.max(0, Math.min(1, left / s.length)) : 1;
      if (s.type === 'line') return { x: s.ax + (s.bx - s.ax) * t, y: s.ay + (s.by - s.ay) * t };
      const angle = s.from + (s.to - s.from) * t;
      return { x: s.cx + s.r * Math.cos(angle), y: s.cy + s.r * Math.sin(angle) };
    }
    left -= s.length;
  }
  return { x: 0, y: 0 };
}

/** Which corner rings are lit at a progress fraction (a ring lights once the line has passed it). */
export function orbitCornersLit(geometry, fraction) {
  const k = finiteOr(fraction, 0);
  return (geometry?.cornerFractions || []).map((at) => k > 0 && k >= at - 0.0005);
}

// The flag lives in Capiz storage ('hs.studio.flags.orbitFrame', read through
// studio/store.mjs). Only a stored boolean counts; anything else means the
// default: on.
export const ORBIT_FRAME_FLAG = 'flags.orbitFrame';
const ORBIT_FRAME_STORAGE_KEY = `hs.studio.${ORBIT_FRAME_FLAG}`;
const orbitFlag = { stored: undefined, ready: null, listeners: new Set() };

export function orbitFrameEnabled({
  studio = IS_CAPIZ,
  stored = orbitFlag.stored,
} = {}) {
  if (studio !== true) return false;
  return typeof stored === 'boolean' ? stored : true;
}

/**
 * Reads the stored flag once (later calls share the promise, which resolves with the value of that first read) and
 * follows changes to it; call orbitFrameEnabled() for the current value.
 */
export function loadOrbitFrameFlag({ store = studioStore, storage = globalThis.chrome?.storage } = {}) {
  if (orbitFlag.ready) return orbitFlag.ready;
  try {
    storage?.onChanged?.addListener?.((changes, area) => {
      if (area && area !== 'local') return;
      if (!changes || !Object.prototype.hasOwnProperty.call(changes, ORBIT_FRAME_STORAGE_KEY)) return;
      const next = changes[ORBIT_FRAME_STORAGE_KEY]?.newValue;
      orbitFlag.stored = typeof next === 'boolean' ? next : undefined;
      for (const fn of [...orbitFlag.listeners]) { try { fn(orbitFrameEnabled()); } catch { /* a listener never breaks another */ } }
    });
  } catch {
    // No change events: the flag is read once per launch.
  }
  orbitFlag.ready = Promise.resolve()
    .then(() => store.get(ORBIT_FRAME_FLAG))
    .then((value) => { orbitFlag.stored = typeof value === 'boolean' ? value : undefined; }, () => {})
    .then(() => orbitFrameEnabled());
  return orbitFlag.ready;
}

// Capiz reads the flag as the module loads, so the first paint usually knows it.
if (IS_CAPIZ) void loadOrbitFrameFlag().catch(() => {});

/** Called with the new on/off state when the stored flag changes; returns an unsubscribe function. */
export function onOrbitFrameChange(fn) {
  if (typeof fn !== 'function') return () => {};
  orbitFlag.listeners.add(fn);
  return () => orbitFlag.listeners.delete(fn);
}

/** Reduced motion: the system setting or Capiz's own override (html.hs-reduced-motion). */
export function prefersReducedMotion(doc) {
  try {
    if (doc?.documentElement?.classList?.contains('hs-reduced-motion')) return true;
    return Boolean(doc?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

/**
 * Moves a progress head (a fraction 0…1) on a time-based ease-out tween, so a
 * skipped frame never strands it behind the line the CSS transition draws.
 * place(fraction) puts it on screen; to(fraction, instant) starts a move.
 */
export function createHeadTween({ view, place, duration = 900 } = {}) {
  let from = 0;
  let target = 0;
  let start = 0;
  let frame = 0;
  let settle = 0;
  const at = (t) => {
    const k = duration > 0 ? Math.max(0, Math.min(1, (t - start) / duration)) : 1;
    return from + (target - from) * (1 - (1 - k) ** 3);
  };
  return {
    to(fraction, instant = false) {
      view?.cancelAnimationFrame?.(frame);
      view?.clearTimeout?.(settle);
      if (instant || !view?.requestAnimationFrame || !view?.performance) {
        from = target = fraction;
        place(fraction);
        return;
      }
      const now = view.performance.now();
      from = at(now);
      target = fraction;
      start = now;
      const step = (t) => {
        place(at(t));
        if (t - start < duration) frame = view.requestAnimationFrame(step);
      };
      frame = view.requestAnimationFrame(step);
      settle = view.setTimeout(() => place(target), duration + 120);
    },
    get target() { return target; },
  };
}

/** What the screen says for a readiness view: count, state, label, detail and progress. */
export function startupScreenModel(view, translate = (text) => text) {
  const steps = Array.isArray(view?.steps) ? view.steps : [];
  const total = Math.max(steps.length, 1);
  const failedIndex = steps.findIndex((step) => FAILED_STATUSES.has(step.status));
  const activeIndex = steps.findIndex((step) => step.status === 'active' || step.status === 'pending');
  const tone = view?.ready
    ? 'ready'
    : view?.phase === 'setup-needed'
      ? 'setup'
      : view?.errored || view?.phase === 'error'
        ? 'error'
        : 'loading';
  // A failed or unconfigured check is where the screen stops, so it names that one.
  const focus = (tone === 'error' || tone === 'setup') && failedIndex >= 0
    ? failedIndex
    : activeIndex >= 0 ? activeIndex : total - 1;
  const step = steps[focus] || {};
  const completed = Math.max(0, Math.min(100, Number(view?.progress) || 0)) / 100;

  let label = translate(step.label || view?.title || '');
  let detail = translate(view?.detail || '');
  if (tone === 'ready' || tone === 'setup') label = translate(view?.title || label);
  if (tone === 'error' && failedIndex >= 0) {
    const reason = step.status === 'unreachable' ? 'unreachable' : step.status === 'unconfigured' ? 'not set up' : 'failed';
    label = `${translate(step.label || '')} ${translate(reason)}`.trim();
  }
  // The real reason beats the generic line: the status card it points to is
  // still behind this screen.
  if ((tone === 'error' || tone === 'setup') && step.detail) detail = translate(step.detail);
  if (tone === 'loading' && !step.detail) {
    detail = translate(STARTUP_STEP_LINES[step.key] || view?.detail || '');
  }

  const state = { loading: 'Connecting', setup: 'Not connected', error: 'Needs attention', ready: 'Ready' }[tone];
  return {
    tone,
    count: tone === 'ready' ? `${pad(total)} / ${pad(total)}` : `${GREEK[focus] || ''} · ${pad(focus + 1)} / ${pad(total)}`,
    state: translate(state),
    label,
    detail,
    progress: tone === 'ready' ? 1 : Math.min(1, completed + (tone === 'loading' ? 0.45 / total : 0)),
  };
}

// WCAG relative luminance contrast between two rgb()/rgba() colours.
export function contrastRatio(a, b) {
  const luminance = (color) => {
    const [r, g, bl] = (String(color).match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function svgEl(tag, attrs, parent) {
  const el = parent.ownerDocument.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  parent.append(el);
  return el;
}

// The Hermes desktop app's default GlyphSpinner (unicode-animations "braille"),
// so a check in progress reads the same here as it does there.
export const STARTUP_SPINNER = Object.freeze({
  frames: Object.freeze(['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']),
  interval: 80,
});
export const STARTUP_SPINNER_STILL = '⠿';

/**
 * Drives the glyph in front of the state label through a CSS custom property,
 * so swapping the label's text never touches it. sync(true) starts it,
 * sync(false) clears the timer and the glyph; reduced motion gets a still one.
 */
export function createStateSpinner(target, {
  setInterval: every = globalThis.setInterval?.bind(globalThis),
  clearInterval: cancel = globalThis.clearInterval?.bind(globalThis),
  reducedMotion = () => false,
} = {}) {
  let timer = null;
  let frame = 0;
  const show = (glyph) => target?.style?.setProperty('--startup-glyph', `"${glyph}"`);
  const stop = () => {
    if (timer !== null) cancel?.(timer);
    timer = null;
    frame = 0;
    target?.style?.removeProperty('--startup-glyph');
  };
  return {
    sync(active) {
      if (!active || !target) {
        stop();
        return;
      }
      if (reducedMotion()) {
        if (timer !== null) cancel?.(timer);
        timer = null;
        show(STARTUP_SPINNER_STILL);
        return;
      }
      if (timer !== null || !every) return;
      show(STARTUP_SPINNER.frames[frame]);
      timer = every(() => {
        frame = (frame + 1) % STARTUP_SPINNER.frames.length;
        show(STARTUP_SPINNER.frames[frame]);
      }, STARTUP_SPINNER.interval);
    },
    stop,
    get running() { return timer !== null; },
  };
}

// True when a button shows its own name: text that is neither an icon, hidden
// from view (sr-only) nor hidden from assistive tech.
export function hasVisibleLabel(button) {
  for (const node of button?.childNodes || []) {
    if (node.nodeType === 3) {
      if (node.textContent.trim()) return true;
      continue;
    }
    if (node.nodeType !== 1) continue;
    if (String(node.tagName).toLowerCase() === 'svg') continue;
    if (node.classList?.contains('sr-only') || node.getAttribute?.('aria-hidden') === 'true') continue;
    if (node.textContent.trim()) return true;
  }
  return false;
}

// Swap text with a short fade so each check reads as a new line, not a flicker.
function swapText(el, text) {
  if (!el || el.textContent === text) return;
  el.textContent = text;
  el.classList.remove('startup-swap');
  void el.offsetWidth;
  el.classList.add('startup-swap');
}

/**
 * Paints the startup screen. `parts` are the elements in sidepanel.html; the
 * returned render(view) is safe to call on every readiness change.
 * `frame` ('orbit' | 'meander') pins the border; left out, Capiz
 * follows the orbitFrame flag and any other host draws the Meander.
 */
export function createStartupScreen({ root, meander, count, state, label, detail, stepList, actions, translate = (t) => t, frame: frameStyle } = {}) {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  // The border and the name backdrop are decoration, so they are built here
  // rather than sitting in the page markup next to the real icons.
  const back = doc.createElementNS(SVG_NS, 'svg');
  back.setAttribute('class', 'startup-backtype');
  back.setAttribute('viewBox', '0 0 340 150');
  back.setAttribute('preserveAspectRatio', 'xMidYMax meet');
  back.setAttribute('aria-hidden', 'true');
  svgEl('text', { x: 170, y: 262, 'text-anchor': 'middle', textLength: 344, lengthAdjust: 'spacingAndGlyphs' }, back).textContent = 'CAPIZ';
  root.prepend(back);
  const veil = createLogoVeil(root.querySelector('.startup-brand-icon'));
  const reducedMotion = () => prefersReducedMotion(doc);
  const spinner = createStateSpinner(state, {
    setInterval: view?.setInterval?.bind(view),
    clearInterval: view?.clearInterval?.bind(view),
    reducedMotion,
  });
  const pinned = frameStyle === 'orbit' || frameStyle === 'meander' ? frameStyle : '';
  let mode = pinned || (orbitFrameEnabled() ? 'orbit' : 'meander');
  if (!meander) {
    meander = doc.createElementNS(SVG_NS, 'svg');
    meander.setAttribute('class', 'startup-meander');
    meander.setAttribute('aria-hidden', 'true');
    root.prepend(meander);
  }
  const border = meander;
  let geometry = null;
  let size = '';
  let progress = 0;
  let parts = null;
  let ellipses = null;

  const placeHead = (fraction) => {
    if (!parts || !geometry) return;
    const point = mode === 'orbit'
      ? orbitFramePointAt(geometry, fraction)
      : parts.line.getPointAtLength(geometry.total * fraction);
    parts.head.setAttribute('cx', point.x.toFixed(1));
    parts.head.setAttribute('cy', point.y.toFixed(1));
  };
  // The line itself eases by CSS; the head follows on a time-based tween.
  const head = createHeadTween({ view, place: placeHead, duration: 900 });

  // The two faint orbits sit in the logo's own grid cell, so they stay centred
  // behind it at any window size. Static: they never animate.
  const syncEllipses = () => {
    if (mode !== 'orbit') {
      ellipses?.remove();
      ellipses = null;
      return;
    }
    const lockup = root.querySelector('.startup-brand-lockup');
    if (ellipses || !lockup) return;
    ellipses = doc.createElementNS(SVG_NS, 'svg');
    ellipses.setAttribute('class', 'startup-orbit-ellipses');
    ellipses.setAttribute('viewBox', '-160 -130 320 260');
    ellipses.setAttribute('aria-hidden', 'true');
    svgEl('ellipse', { class: 'startup-orbit-ellipse', cx: 0, cy: 8, rx: 150, ry: 44, transform: 'rotate(-10)' }, ellipses);
    svgEl('ellipse', { class: 'startup-orbit-ellipse', cx: 0, cy: 8, rx: 126, ry: 68, transform: 'rotate(14)' }, ellipses);
    lockup.prepend(ellipses);
  };

  const buildMeander = (width, height) => {
    geometry = meanderGeometry(width, height);
    border.setAttribute('class', 'startup-meander');
    const { x0, y0, x1, y1 } = geometry.frame;
    const band = geometry.band;
    svgEl('rect', { class: 'startup-meander-rule', x: x0 - 4, y: y0 - 4, width: x1 - x0 + 8, height: y1 - y0 + 8 }, border);
    svgEl('rect', { class: 'startup-meander-rule', x: x0 + band + 4, y: y0 + band + 4, width: x1 - x0 - 2 * band - 8, height: y1 - y0 - 2 * band - 8 }, border);
    svgEl('path', { class: 'startup-meander-ghost', d: geometry.d }, border);
    const line = svgEl('path', { class: 'startup-meander-line', d: geometry.d }, border);
    line.style.strokeDasharray = `${geometry.total.toFixed(1)} ${geometry.total.toFixed(1)}`;
    const corners = geometry.corners.map(([x, y]) => {
      const g = svgEl('g', { class: 'startup-meander-corner' }, border);
      svgEl('rect', { x: x + 4, y: y + 4, width: band - 8, height: band - 8 }, g);
      svgEl('rect', { x: x + band / 2 - 1.5, y: y + band / 2 - 1.5, width: 3, height: 3 }, g);
      return g;
    });
    const dot = svgEl('circle', { class: 'startup-meander-head', r: 2.6, cx: x0, cy: y0 + band }, border);
    parts = { line, corners, head: dot, lit: (fraction) => geometry.cornerFractions.map((at) => fraction > 0 && fraction >= at - 0.0005) };
  };

  // Capiz: the orbit frame (DESIGN-3 §10.4). The rule is the whole
  // track; the line is the progress; the moon rides at its head; the rings at
  // the four inset corners light as the line passes them.
  const buildOrbit = (width, height) => {
    geometry = orbitFrameGeometry(width, height);
    border.setAttribute('class', 'startup-orbit-frame');
    svgEl('path', { class: 'startup-orbit-rule', d: geometry.d }, border);
    const line = svgEl('path', { class: 'startup-orbit-line', d: geometry.d }, border);
    line.style.strokeDasharray = `${geometry.total.toFixed(1)} ${geometry.total.toFixed(1)}`;
    const corners = geometry.corners.map(({ x, y }) => svgEl('circle', { class: 'startup-orbit-corner', cx: x, cy: y, r: 3 }, border));
    const start = orbitFramePointAt(geometry, 0);
    const moon = svgEl('circle', { class: 'startup-orbit-moon', cx: start.x, cy: start.y, r: 2.5 }, border);
    parts = { line, corners, head: moon, lit: (fraction) => orbitCornersLit(geometry, fraction) };
  };

  const build = () => {
    const width = Math.round(root.clientWidth);
    const height = Math.round(root.clientHeight);
    if (!border || width < 120 || height < 160) return false;
    const key = `${mode}|${width}x${height}`;
    if (key === size && parts) return true;
    size = key;
    border.setAttribute('viewBox', `0 0 ${width} ${height}`);
    border.textContent = '';
    root.classList.toggle('has-orbit-frame', mode === 'orbit');
    syncEllipses();
    if (mode === 'orbit') buildOrbit(width, height);
    else buildMeander(width, height);
    paint(progress, true);
    return true;
  };

  // Reduced motion: the line jumps to its place and the head sits at the
  // progress point (the CSS drops the transitions as well).
  const paint = (fraction, instant = false) => {
    if (!parts || !geometry) return;
    parts.line.style.strokeDashoffset = (geometry.total * (1 - fraction)).toFixed(1);
    const lit = parts.lit(fraction);
    parts.corners.forEach((el, i) => el.classList.toggle('is-lit', Boolean(lit[i])));
    head.to(fraction, instant || reducedMotion());
  };

  // The flag can flip after the first paint (storage answers asynchronously,
  // or someone turns it off): redraw the border in the other style.
  const setMode = (next) => {
    if (pinned || (next !== 'orbit' && next !== 'meander') || next === mode) return;
    mode = next;
    parts = null;
    size = '';
    if (!root.hidden) build();
    else syncEllipses();
  };
  if (!pinned && IS_CAPIZ) {
    // Re-read on resolution: the shared promise carries the value from the first read, a change may have come since.
    void loadOrbitFrameFlag().then(() => setMode(orbitFrameEnabled() ? 'orbit' : 'meander'), () => {});
    onOrbitFrameChange((on) => setMode(on ? 'orbit' : 'meander'));
  }

  const ResizeObserverCtor = root.ownerDocument.defaultView?.ResizeObserver;
  if (typeof ResizeObserverCtor === 'function') {
    new ResizeObserverCtor(() => { if (!root.hidden) build(); }).observe(root);
  }

  // Icon-only dock buttons show their name in a tooltip; park the native title
  // while the screen is up so the two tooltips never stack. A button that
  // already shows its label gets neither, so the name never reads twice.
  const syncTooltips = (visible) => {
    for (const button of actions?.querySelectorAll?.('button') || []) {
      if (visible) {
        if (button.title) {
          button.dataset.startupTitle = button.title;
          button.removeAttribute('title');
        }
        if (hasVisibleLabel(button)) {
          delete button.dataset.tip;
          continue;
        }
        const tip = startupDockTip(button, button.dataset.startupTitle || button.getAttribute('aria-label') || button.textContent.trim());
        if (tip) button.dataset.tip = tip;
      } else if (button.dataset.startupTitle) {
        button.title = button.dataset.startupTitle;
        delete button.dataset.startupTitle;
      }
    }
  };

  // Themes (and imported custom themes) whose accent is a pale tint would draw
  // a near-invisible key; fall back to the text colour when contrast is low.
  const probe = doc.createElement('i');
  probe.hidden = true;
  root.append(probe);
  let paletteKey = '';
  const tuneContrast = () => {
    const css = doc.defaultView?.getComputedStyle?.bind(doc.defaultView);
    if (!css) return;
    const html = doc.documentElement;
    const key = `${html.dataset.hermesTheme}|${html.dataset.hermesMode}|${html.getAttribute('style') || ''}`;
    if (key === paletteKey) return;
    paletteKey = key;
    root.style.removeProperty('--startup-line');
    root.style.removeProperty('--startup-line-rgb');
    root.style.removeProperty('--startup-frame-error');
    const colorOf = (value) => { probe.style.color = value; return css(probe).color; };
    const line = colorOf('var(--startup-line)');
    const field = colorOf('var(--startup-bg)');
    const ratio = contrastRatio(line, field);
    if (ratio < 3) {
      root.style.setProperty('--startup-line', 'var(--startup-fg)');
      root.style.setProperty('--startup-line-rgb', 'var(--startup-fg-rgb)');
    }
    root.classList.toggle('startup-quiet-accent', ratio < 4.5);
    // The orbit frame's error line holds 3:1 too (a pale danger tint in a custom theme falls back to the text colour).
    if (contrastRatio(colorOf('var(--startup-error)'), field) < 3) root.style.setProperty('--startup-frame-error', 'var(--startup-fg)');
  };

  return {
    /** 'orbit' or 'meander': the border style on screen. */
    get frame() { return mode; },
    render(view) {
      if (view?.visible) tuneContrast();
      const model = startupScreenModel(view, translate);
      root.classList.toggle('is-error', model.tone === 'error');
      root.classList.toggle('is-setup', model.tone === 'setup');
      root.classList.toggle('is-ready', model.tone === 'ready');
      // Only a check still running animates; settled states hold still.
      const loading = Boolean(view?.visible) && model.tone === 'loading';
      root.classList.toggle('is-loading', loading);
      spinner.sync(loading);
      swapText(count, model.count);
      swapText(state, model.state);
      swapText(label, model.label);
      swapText(detail, model.detail);
      if (label) label.title = model.label;
      progress = model.progress;
      if (!root.hidden && build()) paint(progress);
      syncTooltips(Boolean(view?.visible));
      if (!view?.visible) veil.rest();
      if (stepList) {
        stepList.textContent = '';
        for (const step of view?.steps || []) {
          const item = root.ownerDocument.createElement('li');
          item.className = `startup-step startup-step-${step.status}`;
          item.dataset.status = step.status;
          item.textContent = `${translate(step.label)}: ${translate(step.detail || step.status)}`;
          stepList.append(item);
        }
      }
      return model;
    },
  };
}
