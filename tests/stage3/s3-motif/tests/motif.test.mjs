// F5 s3-motif (Stage 3 W1): orbit frame geometry, progress fractions, flag gating, the startup screen's frame build,
// background art (the retired Greek-key art is never returned), Logs "Source" wording, and static CSS rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const R = decodeURIComponent(new URL('../../../..', import.meta.url).pathname).replace(/\/$/, '');
const W = `${R}/Capiz/Web`;
const startup = await import(`${W}/lib/startup-screen.mjs`);
const onboarding = await import(`${W}/lib/onboarding-flow.mjs`);
const art = await import(`${W}/lib/background-art.mjs`);
const systemStrings = (await import(`${W}/studio/pages/system/strings.mjs`)).default;
const logs = await import(`${W}/studio/pages/system/logs.mjs`);
const {
  orbitFrameGeometry, orbitFramePointAt, orbitCornersLit, orbitFrameEnabled, loadOrbitFrameFlag, onOrbitFrameChange,
  ORBIT_FRAME_FLAG, createStartupScreen, startupScreenModel, createHeadTween, prefersReducedMotion,
} = startup;

// ---------- path measuring (independent of the module): M, L and circular A (< 180°) commands ----------
function pathLength(d) {
  const tokens = d.match(/[MLA]|-?\d+(?:\.\d+)?/g);
  let i = 0;
  let x = 0;
  let y = 0;
  let length = 0;
  const num = () => Number(tokens[i++]);
  const points = [];
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (cmd === 'M') { x = num(); y = num(); points.push([x, y]); continue; }
    if (cmd === 'L') { const nx = num(); const ny = num(); length += Math.hypot(nx - x, ny - y); x = nx; y = ny; points.push([x, y]); continue; }
    if (cmd === 'A') {
      const rx = num(); const ry = num(); num(); const large = num(); const sweep = num(); const nx = num(); const ny = num();
      assert.equal(rx, ry, 'circular arcs only');
      assert.equal(large, 0, 'small arcs only');
      assert.equal(sweep, 1, 'clockwise arcs only');
      const chord = Math.hypot(nx - x, ny - y);
      length += rx > 0 ? 2 * rx * Math.asin(Math.min(1, chord / (2 * rx))) : chord;
      x = nx; y = ny; points.push([x, y]);
      continue;
    }
    throw new Error(`unexpected token ${cmd}`);
  }
  return { length, points };
}

const SIZES = [
  [1280, 820, {}], [900, 700, {}], [1600, 1000, {}], [130, 170, {}], [40, 30, {}],
  [1280, 820, { inset: 6, radius: 14 }], [900, 700, { inset: 6, radius: 14 }], [300, 200, { radius: 500 }],
];

test('orbitFrameGeometry: path length equals the perimeter within 0.5 px', () => {
  for (const [w, h, opts] of SIZES) {
    const g = orbitFrameGeometry(w, h, opts);
    const { x0, y0, x1, y1 } = g.frame;
    const r = g.radius;
    const perimeter = 2 * (x1 - x0) + 2 * (y1 - y0) - 8 * r + 2 * Math.PI * r;
    assert.ok(Math.abs(g.total - perimeter) < 0.5, `${w}x${h} total ${g.total} vs perimeter ${perimeter}`);
    const measured = pathLength(g.d).length;
    assert.ok(Math.abs(measured - perimeter) < 0.5, `${w}x${h} measured ${measured} vs perimeter ${perimeter}`);
    assert.doesNotMatch(g.d, /NaN|Infinity/);
  }
});

test('orbitFrameGeometry: corners at the inset, radius clamped, minimum size', () => {
  const g = orbitFrameGeometry(1280, 820);
  assert.deepEqual(g.corners, [{ x: 12, y: 12 }, { x: 1268, y: 12 }, { x: 1268, y: 808 }, { x: 12, y: 808 }]);
  assert.equal(g.radius, 18);
  const o = orbitFrameGeometry(900, 700, { inset: 6, radius: 14 });
  assert.deepEqual(o.corners, [{ x: 6, y: 6 }, { x: 894, y: 6 }, { x: 894, y: 694 }, { x: 6, y: 694 }]);
  assert.equal(o.radius, 14);
  const big = orbitFrameGeometry(300, 200, { radius: 500 });
  assert.equal(big.radius, (200 - 24) / 2, 'radius never exceeds half the short side');
  const tiny = orbitFrameGeometry(10, 10);
  assert.equal(tiny.frame.x1 - tiny.frame.x0, 60);
  assert.equal(tiny.frame.y1 - tiny.frame.y0, 60);
  const junk = orbitFrameGeometry(Number.NaN, 'x', { inset: Number.NaN, radius: undefined });
  assert.doesNotMatch(junk.d, /NaN|Infinity|undefined/);
  assert.ok(Number.isFinite(junk.total) && junk.total > 0);
});

test('orbitFrameGeometry: starts at the top-left corner and runs clockwise', () => {
  const g = orbitFrameGeometry(1280, 820);
  const { points } = pathLength(g.d);
  const k = g.radius * (1 - Math.SQRT1_2);
  assert.ok(Math.abs(points[0][0] - (12 + k)) < 0.02 && Math.abs(points[0][1] - (12 + k)) < 0.02, `start ${points[0]}`);
  const last = points.at(-1);
  assert.ok(Math.hypot(last[0] - points[0][0], last[1] - points[0][1]) < 0.02, 'the loop closes on its start');
  // Shoelace on screen coordinates (y down): positive = clockwise on screen.
  let area = 0;
  for (let i = 0; i < points.length - 1; i += 1) area += points[i][0] * points[i + 1][1] - points[i + 1][0] * points[i][1];
  assert.ok(area > 0, 'clockwise');
  // The first move after the start heads along the top edge to the right.
  assert.ok(points[1][1] < points[0][1] + 0.01 && points[2][0] > points[1][0]);
  // Corner fractions: TL first at 0, then TR, BR, BL in order.
  assert.equal(g.cornerFractions[0], 0);
  for (let i = 1; i < 4; i += 1) assert.ok(g.cornerFractions[i] > g.cornerFractions[i - 1] && g.cornerFractions[i] < 1);
});

test('orbitFramePointAt: progress fractions land on the path, at the corner arcs and clamp', () => {
  const g = orbitFrameGeometry(1280, 820);
  const mid = g.radius * (Math.SQRT2 - 1); // distance from an inset corner to its arc's middle, along the diagonal
  g.cornerFractions.forEach((fraction, i) => {
    const p = orbitFramePointAt(g, fraction);
    const c = g.corners[i];
    assert.ok(Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - mid) < 0.05, `corner ${i}: ${JSON.stringify(p)}`);
  });
  const start = orbitFramePointAt(g, 0);
  const end = orbitFramePointAt(g, 1);
  assert.ok(Math.hypot(start.x - end.x, start.y - end.y) < 0.01);
  assert.deepEqual(orbitFramePointAt(g, -3), start);
  assert.deepEqual(orbitFramePointAt(g, Number.NaN), start);
  assert.deepEqual(orbitFramePointAt(g, 7), end);
  // Walking in small steps covers the whole perimeter (the head never jumps or doubles back).
  let walked = 0;
  let prev = start;
  for (let i = 1; i <= 4000; i += 1) {
    const p = orbitFramePointAt(g, i / 4000);
    walked += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  assert.ok(Math.abs(walked - g.total) < 0.5, `walked ${walked} vs ${g.total}`);
  // The loop starts at the top-left corner, so halfway round is the opposite (bottom-right) corner.
  assert.ok(Math.abs(g.cornerFractions[2] - 0.5) < 1e-9);
  const half = orbitFramePointAt(g, 0.5);
  assert.ok(Math.abs(Math.hypot(half.x - 1268, half.y - 808) - mid) < 0.05, JSON.stringify(half));
  // A quarter of the way round sits on the top edge (the frame is wider than tall).
  assert.ok(Math.abs(orbitFramePointAt(g, 0.2).y - 12) < 0.01);
  assert.deepEqual(orbitFramePointAt(null, 0.5), { x: 0, y: 0 });
});

test('orbitCornersLit: rings light in order as the line passes them', () => {
  const g = orbitFrameGeometry(1280, 820);
  assert.deepEqual(orbitCornersLit(g, 0), [false, false, false, false]);
  assert.deepEqual(orbitCornersLit(g, 0.01), [true, false, false, false]);
  assert.deepEqual(orbitCornersLit(g, g.cornerFractions[1]), [true, true, false, false]);
  assert.deepEqual(orbitCornersLit(g, g.cornerFractions[2] - 0.01), [true, true, false, false]);
  assert.deepEqual(orbitCornersLit(g, g.cornerFractions[3]), [true, true, true, true]);
  assert.deepEqual(orbitCornersLit(g, 1), [true, true, true, true]);
  assert.deepEqual(orbitCornersLit(g, Number.NaN), [false, false, false, false]);
});

test('progress fractions: first-run setup border and the startup model', () => {
  const { onboardingFrameFraction, ONBOARDING_STEPS } = onboarding;
  assert.equal(onboardingFrameFraction({ welcoming: true }), 0.04);
  assert.equal(onboardingFrameFraction({ exiting: true, welcoming: true }), 1);
  const n = ONBOARDING_STEPS.length;
  let prev = 0.04;
  for (let i = 0; i < n; i += 1) {
    const f = onboardingFrameFraction({ stepIndex: i, stepCount: n });
    assert.equal(f, (i + 1) / (n + 1));
    assert.ok(f > prev && f < 1);
    prev = f;
  }
  assert.equal(onboardingFrameFraction({ stepIndex: 99, stepCount: n }), n / (n + 1), 'clamped to the last step');
  assert.equal(onboardingFrameFraction({ stepIndex: -4, stepCount: 0 }), 0.5, 'junk input stays inside the loop');
  const steps = [{ key: 'settings', status: 'done' }, { key: 'gateway', status: 'active', label: 'Gateway' }, { key: 'models', status: 'pending' }];
  const loading = startupScreenModel({ steps, progress: 33, visible: true });
  assert.equal(loading.tone, 'loading');
  assert.ok(Math.abs(loading.progress - (0.33 + 0.45 / 3)) < 1e-9);
  assert.equal(startupScreenModel({ steps, progress: 33, ready: true }).progress, 1);
  const failed = startupScreenModel({ steps: [{ key: 'gateway', status: 'unreachable', label: 'Gateway' }], progress: 10, errored: true });
  assert.equal(failed.tone, 'error');
  assert.equal(failed.progress, 0.1);
});

test('orbitFrame flag: Capiz only; stored boolean wins; default on in every build', () => {
  assert.equal(orbitFrameEnabled({ studio: false, stored: true, dev: true }), false, 'never outside Capiz');
  assert.equal(orbitFrameEnabled({ studio: true, stored: undefined, dev: true }), true);
  assert.equal(orbitFrameEnabled({ studio: true, stored: undefined }), true);
  assert.equal(orbitFrameEnabled({ studio: true, stored: false, dev: true }), false, 'turning it off brings the Meander back');
  assert.equal(orbitFrameEnabled({ studio: true, stored: true, dev: false }), true, 'release after sign-off');
  for (const junk of ['true', 1, 'yes', null, {}, []]) {
    assert.equal(orbitFrameEnabled({ studio: true, stored: junk }), true, `junk ${JSON.stringify(junk)} falls back to the default`);
  }
  assert.equal(orbitFrameEnabled({ studio: 'yes', stored: true, dev: true }), false, 'only a real Capiz host');
  assert.equal(ORBIT_FRAME_FLAG, 'flags.orbitFrame');
  // Default parameters in node: not Capiz.
  assert.equal(orbitFrameEnabled(), false);
});

test('orbitFrame flag: read through studioStore once, then follows storage changes', async () => {
  const asked = [];
  const listeners = [];
  const store = { async get(key) { asked.push(key); return false; } };
  const storage = { onChanged: { addListener: (fn) => listeners.push(fn) } };
  const first = loadOrbitFrameFlag({ store, storage });
  const again = loadOrbitFrameFlag({ store, storage });
  assert.equal(first, again, 'one read per launch');
  assert.equal(await first, false, 'node is never Capiz');
  assert.deepEqual(asked, ['flags.orbitFrame']);
  assert.equal(listeners.length, 1);
  assert.equal(orbitFrameEnabled({ studio: true, dev: true }), false, 'the stored false wins over the dev default');
  const seen = [];
  const off = onOrbitFrameChange((on) => seen.push(on));
  listeners[0]({ 'hs.studio.flags.orbitFrame': { newValue: true } }, 'local');
  assert.equal(orbitFrameEnabled({ studio: true, dev: false }), true);
  listeners[0]({ 'hs.studio.flags.orbitFrame': { newValue: 'nope' } }, 'local');
  assert.equal(orbitFrameEnabled({ studio: true, dev: false }), true, 'a non-boolean falls back to the default');
  listeners[0]({ 'hs.studio.flags.orbitFrame': { newValue: true } }, 'sync');
  assert.equal(orbitFrameEnabled({ studio: true, dev: false }), true, 'back at the default');
  listeners[0]({ 'hs.studio.other': { newValue: true } }, 'local');
  assert.equal(seen.length, 2, 'notified for the two local flag changes only');
  off();
  listeners[0]({ 'hs.studio.flags.orbitFrame': { newValue: false } }, 'local');
  assert.equal(seen.length, 2, 'unsubscribed');
});

// ---------- a very small DOM, enough for createStartupScreen ----------
class FakeClassList {
  constructor(el) { this.el = el; }
  get set() { return new Set(String(this.el.attrs.class || '').split(/\s+/).filter(Boolean)); }
  contains(name) { return this.set.has(name); }
  add(...names) { const s = this.set; names.forEach((n) => s.add(n)); this.el.attrs.class = [...s].join(' '); }
  remove(...names) { const s = this.set; names.forEach((n) => s.delete(n)); this.el.attrs.class = [...s].join(' '); }
  toggle(name, force) { const on = force === undefined ? !this.contains(name) : Boolean(force); if (on) this.add(name); else this.remove(name); return on; }
}
class FakeEl {
  constructor(doc, tag, ns = '') {
    this.ownerDocument = doc; this.tagName = tag; this.namespaceURI = ns; this.attrs = {}; this.children = []; this.parent = null;
    this.classList = new FakeClassList(this); this.dataset = {}; this.hidden = false; this._text = '';
    const props = {};
    this.style = { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; }, getPropertyValue: (k) => props[k] || '', props };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...nodes) { for (const n of nodes) { n.parent?.removeChild(n); n.parent = this; this.children.push(n); } }
  prepend(...nodes) { for (const n of nodes.reverse()) { n.parent?.removeChild(n); n.parent = this; this.children.unshift(n); } }
  removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parent = null; }
  remove() { this.parent?.removeChild(this); }
  get childNodes() { return this.children; }
  set textContent(v) { this.children.forEach((c) => { c.parent = null; }); this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  get offsetWidth() { return 0; }
  get title() { return this.attrs.title || ''; }
  set title(v) { this.attrs.title = String(v); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    return this.all().filter((el) => (cls ? el.classList.contains(cls) : el.tagName === sel));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
function fakeScreen({ width = 1280, height = 820, reduced = false } = {}) {
  const doc = {
    // setInterval stubs: the state spinner would otherwise fall back to node's real timer and keep the run alive.
    defaultView: { matchMedia: () => ({ matches: reduced }), setInterval: () => 1, clearInterval() {} },
    documentElement: null,
    createElementNS: (ns, tag) => new FakeEl(doc, tag, ns),
    createElement: (tag) => new FakeEl(doc, tag),
  };
  doc.documentElement = new FakeEl(doc, 'html');
  const root = new FakeEl(doc, 'section');
  root.clientWidth = width; root.clientHeight = height;
  const stage = new FakeEl(doc, 'div'); stage.setAttribute('class', 'startup-stage');
  const lockup = new FakeEl(doc, 'div'); lockup.setAttribute('class', 'startup-brand-lockup');
  const icon = new FakeEl(doc, 'span'); icon.setAttribute('class', 'startup-brand-icon');
  lockup.append(icon); stage.append(lockup); root.append(stage);
  const parts = Object.fromEntries(['count', 'state', 'label', 'detail'].map((k) => [k, new FakeEl(doc, 'p')]));
  const actions = new FakeEl(doc, 'div');
  return { doc, root, lockup, icon, actions, ...parts };
}
const view = (extra = {}) => ({ visible: true, steps: [{ key: 'settings', status: 'done', label: 'Settings' }, { key: 'gateway', status: 'active', label: 'Gateway' }], progress: 50, ...extra });

test('startup screen (orbit): rule, line, four corner rings, moon and two ellipses behind the logo', () => {
  const s = fakeScreen();
  const screen = createStartupScreen({ ...s, frame: 'orbit' });
  assert.equal(screen.frame, 'orbit');
  screen.render(view());
  const frame = s.root.querySelector('.startup-orbit-frame');
  assert.ok(frame, 'orbit frame svg');
  assert.equal(frame.getAttribute('aria-hidden'), 'true');
  assert.equal(frame.getAttribute('viewBox'), '0 0 1280 820');
  assert.equal(frame.querySelectorAll('.startup-orbit-rule').length, 1);
  assert.equal(frame.querySelectorAll('.startup-orbit-line').length, 1);
  assert.equal(frame.querySelectorAll('.startup-orbit-corner').length, 4);
  assert.equal(frame.querySelectorAll('.startup-orbit-moon').length, 1);
  assert.equal(s.root.querySelector('.startup-meander'), null, 'no Meander in orbit mode');
  assert.equal(s.root.querySelector('.startup-meander-line'), null);
  assert.ok(s.root.classList.contains('has-orbit-frame'));
  const ellipses = s.lockup.querySelector('.startup-orbit-ellipses');
  assert.ok(ellipses, 'ellipses in the logo cell');
  assert.equal(s.lockup.children[0], ellipses, 'drawn before (behind) the logo');
  assert.equal(ellipses.getAttribute('aria-hidden'), 'true');
  assert.equal(ellipses.querySelectorAll('.startup-orbit-ellipse').length, 2);
  // Progress: dash offset follows the model; the moon sits on the head (no rAF here → placed at once).
  const line = frame.querySelector('.startup-orbit-line');
  const g = orbitFrameGeometry(1280, 820);
  const model = startupScreenModel(view());
  assert.equal(Number(line.style.strokeDashoffset), Number((g.total * (1 - model.progress)).toFixed(1)));
  const moon = frame.querySelector('.startup-orbit-moon');
  const p = orbitFramePointAt(g, model.progress);
  assert.equal(moon.getAttribute('cx'), p.x.toFixed(1));
  assert.equal(moon.getAttribute('cy'), p.y.toFixed(1));
  const lit = frame.querySelectorAll('.startup-orbit-corner').map((c) => c.classList.contains('is-lit'));
  assert.deepEqual(lit, orbitCornersLit(g, model.progress));
  // Error, then ready: classes drive the CSS (error line/moon colour, moon fades on ready).
  screen.render(view({ errored: true, steps: [{ key: 'gateway', status: 'unreachable', label: 'Gateway', detail: 'Hermes is not running' }] }));
  assert.ok(s.root.classList.contains('is-error'));
  assert.equal(s.label.textContent, 'Gateway unreachable', 'the error copy is still written');
  assert.equal(s.detail.textContent, 'Hermes is not running');
  screen.render(view({ ready: true }));
  assert.ok(s.root.classList.contains('is-ready') && !s.root.classList.contains('is-error'));
  assert.equal(Number(line.style.strokeDashoffset), 0, 'ready = the whole loop');
  // Every frame element is decoration: built with textContent-free SVG nodes only.
  for (const el of frame.all()) assert.ok(['path', 'circle'].includes(el.tagName), el.tagName);
});

test('startup screen (meander pinned): the old border, no orbit parts', () => {
  const s = fakeScreen();
  const screen = createStartupScreen({ ...s, frame: 'meander' });
  assert.equal(screen.frame, 'meander');
  try {
    screen.render(view());
  } catch (error) {
    // getPointAtLength is a real-DOM API; the structure is built before it is called.
    assert.match(String(error), /getPointAtLength/);
  }
  assert.ok(s.root.querySelector('.startup-meander'));
  assert.equal(s.root.querySelector('.startup-orbit-frame'), null);
  assert.equal(s.lockup.querySelector('.startup-orbit-ellipses'), null);
  assert.ok(!s.root.classList.contains('has-orbit-frame'));
});

test('startup screen: no frame pinned outside Capiz = the Meander (browser build path)', () => {
  const s = fakeScreen();
  const screen = createStartupScreen({ ...s });
  assert.equal(screen.frame, 'meander');
});

test('reduced motion: system setting or Capiz override; head placed at once', () => {
  const s = fakeScreen();
  assert.equal(prefersReducedMotion(s.doc), false);
  s.doc.documentElement.classList.add('hs-reduced-motion');
  assert.equal(prefersReducedMotion(s.doc), true);
  assert.equal(prefersReducedMotion(fakeScreen({ reduced: true }).doc), true);
  assert.equal(prefersReducedMotion(null), false);
  // The tween with a real-looking view still places instantly when asked.
  const placed = [];
  let frames = 0;
  const viewStub = { requestAnimationFrame: () => { frames += 1; return frames; }, cancelAnimationFrame() {}, setTimeout: () => 0, clearTimeout() {}, performance: { now: () => 0 } };
  const tween = createHeadTween({ view: viewStub, place: (f) => placed.push(f), duration: 900 });
  tween.to(0.4, true);
  assert.deepEqual(placed, [0.4]);
  assert.equal(frames, 0, 'no animation frame for an instant move');
  tween.to(0.8);
  assert.equal(frames, 1, 'an animated move schedules frames');
  assert.equal(tween.target, 0.8);
});

// ---------- background art ----------
const RETIRED = 'assets/img/background-art/02-meander-lattice.svg';

test('background art: the retired Greek-key art is never picked or drawn, also from a legacy stored value', () => {
  assert.ok(!art.BACKGROUND_ART.includes(RETIRED));
  assert.ok(!art.MAIN_BACKGROUND_ART.includes(RETIRED));
  assert.ok(!art.ONBOARDING_BACKGROUND_ART.includes(RETIRED));
  assert.equal(art.backgroundArtCssValue(RETIRED), '');
  assert.equal(art.backgroundArtCssValue('02-meander-lattice.svg'), '');
  assert.deepEqual(art.recentBackgroundArt(RETIRED), [], 'legacy single-string value dropped');
  assert.deepEqual(art.recentBackgroundArt([RETIRED, art.ORIGINAL_BACKGROUND_ART]), [art.ORIGINAL_BACKGROUND_ART]);
  for (let i = 0; i <= 200; i += 1) {
    const r = i / 200;
    assert.notEqual(art.pickBackgroundArt(r, RETIRED), RETIRED);
    assert.notEqual(art.pickBackgroundArt(r, [RETIRED]), RETIRED);
    assert.notEqual(art.pickBackgroundArt(r, '', { pool: [RETIRED] }), RETIRED, 'a pool of only the retired file falls back');
    assert.notEqual(art.pickBackgroundArt(r, '', { pool: [RETIRED], weights: { [RETIRED]: 1e9 } }), RETIRED);
    assert.notEqual(art.pickOnboardingBackgroundArt(r, RETIRED), RETIRED);
    assert.ok(art.BACKGROUND_ART.includes(art.pickBackgroundArt(r, RETIRED)));
  }
  assert.ok(!/meander/i.test(art.backgroundArtCssValue(art.pickBackgroundArt(0.5))));
});

test('background art: rotation applies only listed art even when storage holds the retired value', async () => {
  const sets = [];
  const root = { style: { setProperty: (k, v) => sets.push([k, v]) }, dataset: {} };
  const storage = { async get() { return { [art.BACKGROUND_ART_STORAGE_KEY]: [RETIRED, RETIRED] }; }, async set() {} };
  for (const random of [0, 0.3, 0.99]) {
    const rotation = art.createBackgroundArtRotation({ root, storage, random: () => random, locks: null });
    const picked = await rotation.ready;
    assert.ok(art.BACKGROUND_ART.includes(picked) && picked !== RETIRED);
  }
  assert.ok(sets.every(([, v]) => !/meander/i.test(v)));
});

test('background art: the retired file is gone from the bundle and every listed file exists', () => {
  assert.equal(existsSync(`${W}/${RETIRED}`), false);
  for (const entry of art.BACKGROUND_ART) assert.ok(existsSync(`${W}/${entry}`), entry);
});

// ---------- Logs wording (DESIGN-3 §10.3) ----------
test('Logs strings: "Source" wording, keys unchanged', () => {
  assert.equal(systemStrings.componentLabel, 'Source');
  assert.equal(systemStrings.componentPrefix, 'Source:');
  assert.equal(systemStrings.compAll, 'All');
  assert.equal(systemStrings.showAllParts, 'Show all sources');
  assert.match(systemStrings.componentUnavailableTitle, /source/);
  assert.match(systemStrings.componentUnavailableMessage, /source/);
  for (const key of ['componentLabel', 'componentPrefix', 'compAll', 'showAllParts', 'componentUnavailableTitle', 'componentUnavailableMessage']) {
    assert.doesNotMatch(systemStrings[key], /\bparts?\b/i, key);
  }
  // The "<Label>: All" rule: prefix + the All item reads "Source: All".
  assert.equal(`${systemStrings.componentPrefix} ${systemStrings.compAll}`, 'Source: All');
  assert.equal(systemStrings.levelAll, 'All', 'matches the Level filter');
});

test('Logs: the retired "Part" text from an unmerged en.mjs is replaced; anything else passes through', () => {
  const stale = { componentLabel: 'Part', componentPrefix: 'Part:', compAll: 'All parts', showAllParts: 'Show all parts', fileLabel: 'File' };
  const t = logs.sourceWording((name) => stale[name] ?? `studio.system.${name}`);
  assert.equal(t('componentLabel'), 'Source');
  assert.equal(t('componentPrefix'), 'Source:');
  assert.equal(t('compAll'), 'All');
  assert.equal(t('showAllParts'), 'Show all sources');
  assert.equal(t('fileLabel'), 'File');
  const translated = logs.sourceWording((name) => ({ componentLabel: 'Quelle' })[name] || name);
  assert.equal(translated('componentLabel'), 'Quelle', 'a real translation is kept');
  const merged = logs.sourceWording((name) => systemStrings[name]);
  assert.equal(merged('compAll'), 'All');
  const params = [];
  logs.sourceWording((name, p) => { params.push(p); return name; })('captionLines', { count: 3 });
  assert.deepEqual(params, [{ count: 3 }], 'params pass through');
});

test('Logs: Reveal stays disabled under the read-only test (recheck3-4 kept)', () => {
  const src = readFileSync(`${W}/studio/pages/system/logs.mjs`, 'utf8');
  assert.match(src, /revealReadOnly\(\)\) revealButton\.setDisabled\(true, kit\.readOnlyReason\(\)\)/);
});

// ---------- static rows (also in static-rows.sh) ----------
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test('S14: 02-meander-lattice referenced nowhere in Web/', () => {
  const hits = walk(W).filter((p) => /\.(mjs|js|css|html|json|md|svg|txt)$/.test(p))
    .filter((p) => readFileSync(p, 'utf8').includes('02-meander-lattice'));
  assert.deepEqual(hits, []);
});

test('CSS: orbit frame never takes clicks; no relative colour syntax (S13); reduced motion covers it', () => {
  const css = readFileSync(`${W}/sidepanel.css`, 'utf8');
  const block = (sel) => {
    const i = css.indexOf(`${sel} {`);
    assert.ok(i >= 0, sel);
    return css.slice(i, css.indexOf('}', i));
  };
  assert.match(block('.startup-orbit-frame'), /pointer-events:\s*none/);
  assert.match(block('.startup-orbit-ellipses'), /pointer-events:\s*none/);
  const orbitCss = css.split('\n').filter((line) => line.includes('orbit')).join('\n');
  assert.doesNotMatch(orbitCss, /oklch\(from|color\(from/);
  assert.match(css, /html\.hs-reduced-motion :is\(\.startup-orbit-line, \.startup-orbit-moon, \.startup-orbit-corner\) \{ transition: none; \}/);
  assert.match(css, /\.startup-orbit-line,\s*\n\s*\.startup-orbit-moon,\s*\n\s*\.startup-orbit-corner \{ transition: none; \}/);
  assert.match(css, /\.startup-screen\.is-error \.startup-orbit-line \{ stroke: var\(--startup-frame-error, var\(--startup-error\)\); \}/);
  assert.match(css, /\.startup-screen\.is-ready \.startup-orbit-moon \{ opacity: 0; \}/);
  assert.match(css, /html\[data-hermes-mode="light"\] \.startup-orbit-moon \{ filter: none; \}/);
  // The onboarding keeps its frame under the content in both styles.
  assert.match(css, /\.onboarding > :not\(\.onboarding-frame\):not\(\.sr-only\)/);
});

test('no remote fetch in the startup path', () => {
  for (const file of ['lib/startup-screen.mjs', 'lib/onboarding-flow.mjs', 'lib/background-art.mjs']) {
    const src = readFileSync(`${W}/${file}`, 'utf8');
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org\/2000\/svg)/, file);
  }
});
