// Capiz › Code: the crew. Each helper has a tile with a small contour ring, and a thin line joins the ring to the main mark of the card:
// that is who works for whom, and on what. The line draws itself when a helper begins; a small dot runs home along it with every step,
// and a larger one brings the result. A line of somebody who failed or was stopped falls into dashes. One layer lies over the tiles and
// takes no clicks. Everything on it is a short run of its own (WAAPI), so nothing goes on when nothing happens.

import { EASE } from './motion.mjs';
import { crewSeats } from './talk-model.mjs';
import { createSoft } from './talk-soft.mjs';

const SEATS = 6;
const RING = 28;
const LANE = 5;                                                      // between two lines that run side by side
const ABOVE = 80;                                                    // so far the layer goes up, to the main mark (also in talk.css)
const LOOK = { working: ['live', '', 'talkHelperWorking'], done: ['done', 'check', 'talkHelperDone'], failed: ['rest', 'warning', 'talkHelperFailed'], stopped: ['rest', 'stop', 'talkHelperStopped'] };
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
};

/** hub: the main mark (parts.mark) of the card, head: the row in which it stands. */
export function createCrew(ctx, { hub, head }) {
  const { kit, h, t, fmt, parts, act, page } = ctx;
  const ink = svg('linearGradient', { id: 'hsCodeCrewInk', gradientUnits: 'userSpaceOnUse', x1: 40, y1: 0, x2: 420, y2: 60 });
  ink.append(svg('stop', { offset: 0, class: 'is-near' }), svg('stop', { offset: 1, class: 'is-far' }));
  const lines = svg('svg');
  lines.append(ink);
  const layer = h('div', { class: 'hs-code-talk-wires', attrs: { 'aria-hidden': 'true' } }, lines);
  const grid = h('div', { class: 'hs-code-talk-helpers', role: 'list', aria: { label: t('talkCrew') } });
  const more = kit.button({ label: '', kind: 'plain', size: 'small', className: 'hs-code-talk-quiet', onClick: () => { all = true; draw(helpers, session); } });
  const el = h('div', { class: 'hs-code-talk-crew' }, grid, more.el, layer);
  const tiles = new Map();                                           // id → tile
  let helpers = [];
  let session = null;
  let seats = [];
  let all = false;
  let known = false;                                                 // the crew was drawn before: who comes now is news

  const quiet = () => parts.still || document.hidden || !layer.getClientRects().length;

  // ---------- the lines ----------
  /**
   * Finds the way of every line: down from the main mark in the gutter, then into its row. The first tile of a row gets its line from the
   * left, the others from above, through the space between the rows. Nested like contour lines, so no line crosses another.
   */
  function route() {
    if (!grid.getClientRects().length || !layer.getClientRects().length) return;
    const mark = hub.el;
    const cx = head.offsetLeft + mark.offsetLeft + mark.offsetWidth / 2 - el.offsetLeft;
    const cy = head.offsetTop + mark.offsetTop + mark.offsetHeight / 2 - el.offsetTop + ABOVE;
    const reach = mark.offsetWidth / 2 + 1;
    const ends = seats.map((id) => tiles.get(id)).map((tile) => ({ tile, top: tile.el.offsetTop + ABOVE, left: tile.el.offsetLeft, x: tile.el.offsetLeft + tile.face.el.offsetLeft + RING / 2, y: tile.el.offsetTop + tile.face.el.offsetTop + RING / 2 + ABOVE }));
    ends.sort((a, b) => a.top - b.top || b.left - a.left);
    const gutter = Math.min(...ends.map((end) => end.left));
    const wide = Math.min((ends.length - 1) * LANE, gutter - 26);
    const right = Math.min(cx + wide / 2, gutter - 12);
    ends.forEach((end, i) => {
      const x = right - (ends.length > 1 ? (wide / (ends.length - 1)) * i : 0);
      const from = cy + Math.sqrt(Math.max(0, reach ** 2 - (x - cx) ** 2));
      const { x: tx, y: ty } = end;
      const bend = 10 + right - x;
      let d;
      if (end.left === gutter) {
        const r = Math.min(bend + 4, tx - RING / 2 - x, ty - from);
        d = `M${x} ${from}V${ty - r}Q${x} ${ty} ${x + r} ${ty}H${tx - RING / 2 - 1}`;
      } else {
        const before = ends.filter((other) => other.top === end.top && other.left < end.left).length;
        const y = end.top - 2 - before * LANE;
        const r = Math.min(bend, y - from);
        const drop = ty - RING / 2 - 1;
        const s = Math.min(9, drop - y);
        d = `M${x} ${from}V${y - r}Q${x} ${y} ${x + r} ${y}H${tx - s}Q${tx} ${y} ${tx} ${y + s}V${drop}`;
      }
      end.tile.line.setAttribute('d', d);
    });
  }
  const watch = new ResizeObserver(route);

  /** A dot runs along the line of a tile: home with a step or a result, or out to the helper with a word for it. */
  function run(tile, { out = false, tone = 'signal', arrive = () => {} } = {}) {
    if (quiet() || tile.running) return;
    const length = tile.line.getTotalLength();
    if (!length) return;
    const count = Math.max(10, Math.min(60, Math.round(length / 9)));
    const frames = Array.from({ length: count + 1 }, (_, i) => {
      const at = tile.line.getPointAtLength(length * (out ? i / count : 1 - i / count));
      return { transform: `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) scale(${i === 0 || i === count ? 0.3 : 1})`, opacity: i === 0 || i === count ? 0 : 1 };
    });
    const dot = h('i', { dataset: { tone } });
    layer.append(dot);
    tile.running = true;
    dot.animate(frames, { duration: 520 + Math.min(620, length), easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'backwards' }).finished.then(arrive, () => {}).then(() => { dot.remove(); tile.running = false; });
  }
  /** A helper begins: its line draws itself, then its tile is there. */
  function begin(tile, i) {
    if (quiet()) return;
    const length = tile.line.getTotalLength();
    const whole = `${length} ${length}`;
    tile.line.animate([{ strokeDasharray: whole, strokeDashoffset: length }, { strokeDasharray: whole, strokeDashoffset: 0 }], { duration: 420, delay: i * 60, easing: EASE, fill: 'backwards' });
    parts.rise(tile.el, i);
  }

  // ---------- a tile ----------
  function makeTile(id) {
    const face = parts.mark({ size: RING, mood: 'live' });
    const name = h('b');
    const task = h('span', { class: 'hs-code-talk-helper-task' });
    const doing = h('span', { class: 'hs-code-talk-helper-note' });
    const soft = createSoft(doing, { parts, hold: 1400, tip: true });
    const facts = h('small');
    const field = kit.textInput({ placeholder: t('talkHelperHint') });
    const send = kit.button({ label: t('talkHelperSend'), size: 'small', onClick: tell });
    const form = h('div', { class: 'hs-code-talk-helper-say' }, field.el, send.el);
    const ask = h('button', { class: 'hs-code-talk-icon', title: t('talkHelperTell'), aria: { label: t('talkHelperTell') } }, kit.icon('steer', { size: 14 }));
    const halt = h('button', { class: 'hs-code-talk-icon', title: t('talkHelperStop'), aria: { label: t('talkHelperStop') }, on: { click: stopHelper } }, kit.icon('stop', { size: 12 }));
    const talks = parts.disclose(ask, form, { onChange: (value) => { if (value) field.focus(); } });
    const tile = {
      face, soft, helper: null, running: false, line: svg('path', { fill: 'none' }),
      el: h('div', { class: 'hs-code-talk-helper', role: 'listitem' }, face.el, name, h('span', { class: 'hs-code-talk-helper-do' }, ask, halt), task, doing, facts, form),
    };
    async function tell() {
      const text = field.value.trim();
      if (!text) { field.focus(); return; }
      send.setBusy(true);
      try {
        const { sent } = await act.helperTell({ session, helper: id, text });
        if (sent) { field.set(''); talks.set(false); ask.focus({ preventScroll: true }); run(tile, { out: true, arrive: () => parts.pulse(face.el) }); page.say(t('talkHelperTold')); } else page.say(t('talkHelperGone'));
      } catch (error) { page.fail(error); }
      send.setBusy(false);
    }
    async function stopHelper() {
      halt.disabled = true;
      try { const { sent } = await act.helperStop({ session, helper: id }); if (!sent) page.say(t('talkHelperGone')); } catch (error) { page.fail(error); }
      halt.disabled = false;
    }
    field.el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void tell(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); talks.set(false); ask.focus({ preventScroll: true }); }
    });
    tile.tick = (time = Date.now()) => {
      const { state, steps, since } = tile.helper;
      const count = steps > 0 ? t('talkSteps', { count: steps }) : '';
      const text = (state === 'working' ? [count || t('talkHelperWorking'), since > 0 ? fmt.duration(Math.max(0, time - since) / 1000) : ''] : [t((LOOK[state] || LOOK.stopped)[2]), count]).filter(Boolean).join(' · ');
      if (facts.textContent !== text) facts.textContent = text;
    };
    /** Draws it; says what is news: 'done', 'step' or ''. */
    tile.draw = (helper) => {
      const before = tile.helper;
      tile.helper = helper;
      if (before?.state !== helper.state) {
        const [mood, glyph] = LOOK[helper.state] || LOOK.stopped;
        const works = helper.state === 'working';
        face.set({ mood, glyph });
        tile.el.dataset.state = tile.line.dataset.state = helper.state;
        ask.hidden = halt.hidden = !works;
        if (!works) talks.set(false);
      }
      name.textContent = kit.cleanText(helper.name, 120) || t('talkHelperNameless');
      name.title = name.textContent;
      task.textContent = kit.cleanText(helper.task, 200);
      task.title = task.textContent;
      task.hidden = !task.textContent;
      const words = kit.cleanText(helper.note, 160);
      doing.hidden = !words;
      if (words) soft.say(words);
      field.el.setAttribute('aria-label', t('talkHelperField', { name: name.textContent }));
      tile.tick();
      return !before ? '' : before.state === 'working' && helper.state === 'done' ? 'done' : helper.steps > (before.steps || 0) ? 'step' : '';
    };
    return tile;
  }

  // ---------- drawing ----------
  function draw(list, id) {
    helpers = list;
    session = id;
    const had = seats.join();
    seats = crewSeats(seats, helpers, all ? Infinity : SEATS);
    for (const [key, tile] of tiles) if (!seats.includes(key)) { tile.soft.stop(); tile.el.remove(); tile.line.remove(); tiles.delete(key); }
    const fresh = [];
    const news = [];
    seats.forEach((key, i) => {
      if (!tiles.has(key)) { const tile = makeTile(key); tiles.set(key, tile); lines.append(tile.line); fresh.push(tile); }
      const tile = tiles.get(key);
      news.push([tile, tile.draw(helpers.find((helper) => helper.id === key))]);
      if (grid.children[i] !== tile.el) grid.insertBefore(tile.el, grid.children[i] || null);
    });
    grid.dataset.count = String(seats.length);
    const left = helpers.length - seats.length;
    more.el.hidden = !left;
    if (left) more.setLabel(t('talkHelpersAll', { count: left }));
    if (had !== seats.join()) route();
    if (known) fresh.forEach(begin);
    for (const [tile, what] of news) {
      if (what === 'done') { tile.running = false; run(tile, { tone: 'ok', arrive: () => parts.pulse(hub.el, { tone: 'ok' }) }); } else if (what === 'step') run(tile);
    }
    known = true;
  }

  return {
    el, draw, route,
    tick(time) { for (const tile of tiles.values()) if (tile.helper.state === 'working') tile.tick(time); },
    /** The ring of a helper, for something that starts there; or null. */
    ring: (id) => tiles.get(id)?.face.el || null,
    /** Another request, or another conversation. */
    forget() {
      for (const tile of tiles.values()) { tile.soft.stop(); tile.el.remove(); tile.line.remove(); }
      tiles.clear(); seats = []; all = false; known = false;
    },
    start() { watch.observe(grid); watch.observe(head); },
    stop() {
      watch.disconnect();
      for (const tile of tiles.values()) tile.soft.stop();
      for (const move of layer.getAnimations({ subtree: true })) move.cancel();
    },
  };
}
