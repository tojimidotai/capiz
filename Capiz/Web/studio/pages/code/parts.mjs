// Capiz › Code: the drawn parts all views share (look: page.css, section "Parts"). Every text is a text node.
// createParts({ kit, t }) → the functions below. An element is returned directly; { el, set } when it changes later.

import { describeCommand } from '../../../lib/text-safety.mjs';
import { diffRows } from './model.mjs';
import { createMotion } from './motion.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  return node;
};

export const ICONS = Object.freeze({
  'code:code': '<path d="M5 4.25 1.5 8 5 11.75M11 4.25 14.5 8 11 11.75M9.35 2.75l-2.7 10.5"/>',
  'code:undo': '<path d="M5.5 2.75 2.5 5.75l3 3"/><path d="M2.75 5.75h6.75a3.875 3.875 0 0 1 0 7.75H6"/>',
  'code:redo': '<path d="m10.5 2.75 3 3-3 3"/><path d="M13.25 5.75H6.5a3.875 3.875 0 0 0 0 7.75H10"/>',
  'code:copies': '<path d="M2.75 8a5.25 5.25 0 1 0 1.54-3.71"/><path d="M2.75 2.25V5H5.5"/><path d="M8 5.25V8l1.9 1.2"/>',
  'code:brain': '<path d="M8 3.6v8.9"/><path d="M8 4a1.9 1.9 0 0 0-3.65-.6A2.05 2.05 0 0 0 2.7 6.2a2.3 2.3 0 0 0-.2 3.6 2.2 2.2 0 0 0 2.05 2.85A1.85 1.85 0 0 0 8 12.4"/><path d="M8 4a1.9 1.9 0 0 1 3.65-.6 2.05 2.05 0 0 1 1.65 2.8 2.3 2.3 0 0 1 .2 3.6 2.2 2.2 0 0 1-2.05 2.85A1.85 1.85 0 0 1 8 12.4"/><path d="M5.2 6.9A1.9 1.9 0 0 0 5.1 9.4M10.8 6.9a1.9 1.9 0 0 1 .1 2.5"/>',
  'code:chip': '<rect x="4" y="4" width="8" height="8" rx="1.75"/><path d="M6.25 1.75V4M9.75 1.75V4M6.25 12v2.25M9.75 12v2.25M1.75 6.25H4M1.75 9.75H4M12 6.25h2.25M12 9.75h2.25"/>',
  'code:diff': '<rect x="2.25" y="1.75" width="11.5" height="12.5" rx="1.75"/><path d="M8 4.25v3.5M6.25 6h3.5M6.25 11h3.5"/>',
  'code:goal': '<circle cx="8" cy="8" r="5.75"/><circle cx="8" cy="8" r="2.75"/><circle cx="8" cy="8" r=".7" fill="currentColor" stroke="none"/>',
  'code:question': '<circle cx="8" cy="8" r="5.75"/><path d="M6.45 6.4a1.6 1.6 0 1 1 2.45 1.35c-.6.4-.9.7-.9 1.3"/><circle cx="8" cy="11" r=".85" fill="currentColor" stroke="none"/>',
  'code:hand': '<path d="M5.25 8.25V3.9a1 1 0 0 1 2 0v3.35M7.25 7V2.9a1 1 0 0 1 2 0V7M9.25 7.25V3.9a1 1 0 0 1 2 0v5.35c0 2.8-1.5 4.75-3.9 4.75-1.9 0-2.95-.9-3.8-2.5L2.2 9.2a1 1 0 0 1 1.7-1.05l1.35 1.6"/>',
  'code:mac': '<rect x="3" y="3.25" width="10" height="7.25" rx="1.25"/><path d="M1.5 12.75h13"/>',
  'code:phone': '<rect x="4.5" y="1.75" width="7" height="12.5" rx="1.75"/><path d="M7.25 12h1.5"/>',
  'code:checklist': '<path d="M8 4h6M8 8h6M8 12h6"/><path d="m1.75 4 1.15 1.15L5 2.85M1.75 8l1.15 1.15L5 6.85M1.75 12l1.15 1.15L5 10.85"/>',
  'code:panel': '<rect x="2" y="2.75" width="12" height="10.5" rx="1.75"/><path d="M10 2.75v10.5"/>',
  'code:folder-plus': '<path d="M2.25 4.25a1.5 1.5 0 0 1 1.5-1.5h2.5l1.5 1.75h4.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-8.5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M8 7v4M6 9h4"/>',
  'code:checked': '<circle cx="8" cy="8" r="5.75"/><path d="m5.4 8.2 1.8 1.8 3.5-3.75"/>',
  'code:point': '<path d="M2.25 5.5V3.75a1.5 1.5 0 0 1 1.5-1.5H5.5M10.5 2.25h1.75a1.5 1.5 0 0 1 1.5 1.5V5.5M13.75 10.5v1.75a1.5 1.5 0 0 1-1.5 1.5H10.5M5.5 13.75H3.75a1.5 1.5 0 0 1-1.5-1.5V10.5"/>',
});

const WAVE = { live: 1, calm: 0.75, wait: 0.5, rest: 0.6, done: 0 };
const SPEED = { live: 1.9, calm: 0.6, wait: 0.12, rest: 0, done: 0 };

/** One closed contour line around the middle: a circle that three slow waves push in and out. */
function contour(radius, time, wave, seed) {
  const count = 26;
  const points = [];
  for (let k = 0; k < count; k += 1) {
    const a = (k / count) * Math.PI * 2;
    const r = radius * (1 + wave * (0.13 * Math.sin(2 * a + time * 0.55 + seed) + 0.075 * Math.sin(3 * a - time * 0.42 + seed * 1.7) + 0.03 * Math.sin(5 * a + time * 0.7 - seed)));
    points.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const mid = (p, q) => `${((p[0] + q[0]) / 2).toFixed(2)} ${((p[1] + q[1]) / 2).toFixed(2)}`;
  return `M${mid(points[count - 1], points[0])}${points.map((p, k) => `Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${mid(p, points[(k + 1) % count])}`).join('')}Z`;
}

export function createParts({ kit, t }) {
  const { h, icon } = kit;
  kit.registerIcons(ICONS);

  // ---------- The contour mark: Capiz's map lines, alive while it works, at rest when it is done ----------
  const marks = new Set();
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const still = () => calm?.matches || document.documentElement.classList.contains('hs-reduced-motion');
  let moving = false;
  let frame = 0;
  let last = 0;
  let count = 0;

  function drawMark(m, dt) {
    m.at += dt * SPEED[m.mood];
    m.wave = m.wave === null || still() ? WAVE[m.mood] : m.wave + (WAVE[m.mood] - m.wave) * Math.min(1, dt * 2.5);
    m.rings.forEach((ring, i) => ring.setAttribute('d', contour(m.rings.length === 4 ? 21 + i * 8.4 : 26 + i * 15, m.at - i * 0.5, m.wave, m.seed + i * 0.28)));
    m.core.setAttribute('d', contour(m.mood === 'done' ? 21 : m.rings.length === 4 ? 9.5 : 11, m.at * 1.2, m.wave * 0.9, m.seed));
  }
  const resting = (m) => SPEED[m.mood] === 0 && m.wave !== null && Math.abs(m.wave - WAVE[m.mood]) < 0.01;
  function tick(now) {
    frame = 0;
    if (!moving || still()) return;
    let any = false;
    const due = now - last > 30;                                  // about 30 pictures a second are plenty
    const dt = Math.min(0.1, (now - last) / 1000);
    for (const m of marks) {
      if (!m.el.isConnected) { if (m.was) marks.delete(m); continue; }
      m.was = true;
      if (resting(m)) continue;
      any = true;
      if (due) drawMark(m, dt);
    }
    if (due) last = now;
    if (any) frame = requestAnimationFrame(tick);
  }
  const wake = () => { if (moving && !frame && !still()) frame = requestAnimationFrame(tick); };

  /** mood: live (works) · calm · wait (asks you) · done · rest (stopped, gone back). size: 52 in cards, 30 in one line, 26 for helpers. */
  function mark({ size = 52, mood = 'live', glyph = '' } = {}) {
    const rings = Array.from({ length: size > 40 ? 4 : 2 }, (_, i, n = size > 40 ? 4 : 2) => svg('path', { class: 'ring', 'vector-effect': 'non-scaling-stroke', opacity: (1 - (i / n) * 0.72).toFixed(2) }));
    const core = svg('path', { class: 'core' });
    const drawing = svg('svg', { width: size, height: size, viewBox: '-50 -50 100 100', 'aria-hidden': 'true' });
    drawing.append(...rings, core);
    const el = h('span', { class: 'hs-code-mark', attrs: { 'aria-hidden': 'true' } });
    el.append(drawing);
    count += 1;
    const m = { el, rings, core, mood, seed: count * 2.4, at: count * 1.7, wave: null, was: false };
    const set = (next = {}) => {
      if (next.mood && next.mood !== m.mood) m.mood = next.mood;
      el.dataset.mood = m.mood;
      const name = next.glyph ?? (m.mood === 'done' ? 'check' : '');
      el.querySelector('.hs-k-icon')?.remove();
      if (name) el.append(icon(name, { size: size > 40 ? 20 : 12 }));
      if (!moving || still()) { m.wave = null; drawMark(m, 0); }
      marks.add(m);
      wake();
    };
    set({ glyph: glyph || undefined });
    return { el, set };
  }

  // ---------- The line of segments: one piece for each to-do. It never guesses inside a step ----------
  function line({ total = 1, done = 0, mood = 'live' } = {}) {
    const el = h('div', { class: 'hs-code-line', attrs: { 'aria-hidden': 'true' } }, h('i'));
    const set = (next = {}) => {
      if ('total' in next) total = next.total;
      if ('done' in next) done = next.done;
      if ('mood' in next) mood = next.mood;                       // live · wait · done · rest
      const n = Math.max(1, total);
      el.style.setProperty('--n', String(n));
      el.style.setProperty('--done', String(Math.min(n, Math.max(0, done))));
      el.dataset.mood = mood;
    };
    set();
    return { el, set };
  }

  // ---------- Small controls ----------
  /** A pill in a line of text or in the composer: icon, label, quiet extra, small chevron when it opens something. */
  function pick({ label = '', extra = '', glyph = '', strong = false, menu = false, title = '', pressed, onClick } = {}) {
    const name = h('span', { class: 'hs-code-pick-label' });
    const more = h('span', { class: 'hs-code-pick-extra' });
    const slot = h('span', { class: 'hs-code-pick-glyph' });
    const el = h('button', { class: ['hs-code-pick', strong && 'is-strong'], aria: { haspopup: menu ? 'dialog' : null, expanded: menu ? 'false' : null }, on: { click: (event) => onClick?.(event, el) } },
      slot, name, more, menu ? icon('chevron-down', { size: 9 }) : null);
    const set = (next = {}) => {
      if ('label' in next) label = next.label;
      if ('extra' in next) extra = next.extra;
      if ('glyph' in next) glyph = next.glyph;
      if ('title' in next) title = next.title;
      if ('pressed' in next) pressed = next.pressed;
      if ('expanded' in next) el.setAttribute('aria-expanded', String(Boolean(next.expanded)));
      if ('disabled' in next) el.disabled = Boolean(next.disabled);
      name.textContent = label; name.hidden = !label;
      more.textContent = extra; more.hidden = !extra;
      slot.replaceChildren(...(glyph ? [icon(glyph, { size: 13 })] : [])); slot.hidden = !glyph;
      if (title) { el.title = title; el.setAttribute('aria-label', title); } else { el.removeAttribute('title'); el.removeAttribute('aria-label'); }
      if (pressed !== undefined) el.setAttribute('aria-pressed', String(Boolean(pressed)));
    };
    set();
    return { el, set };
  }

  /** A round button with only an icon (the composer's left side). */
  const round = ({ glyph, label, onClick }) => h('button', { class: 'hs-code-round', title: label, aria: { label }, on: { click: onClick } }, icon(glyph, { size: 14 }));

  /** A ready-made request or an honest next thing to do. */
  const suggest = ({ label, glyph = '', title = '', onClick }) => h('button', { class: 'hs-code-suggest', title: title || undefined, on: { click: onClick } }, glyph ? icon(glyph, { size: 13 }) : null, h('span', { text: label }));

  /** A coloured dot with a word. tone: ok · accent · warn · danger · quiet. */
  function status({ text = '', tone = 'quiet', live = false } = {}) {
    const el = h('span', { class: 'hs-code-status' });
    const set = (next = {}) => {
      if ('text' in next) text = next.text;
      if ('tone' in next) tone = next.tone;
      if ('live' in next) live = next.live;
      el.className = `hs-code-status is-${tone}${live ? ' is-live' : ''}`;
      el.textContent = text;
    };
    set();
    return { el, set };
  }

  /** What the person said. queued: not sent on yet. */
  const bubble = (text, { queued = false } = {}) => h('p', { class: ['hs-code-bubble', queued && 'is-queued'], text });

  let panels = 0;
  /** Lets a button open and close a panel (aria-expanded, aria-controls). onOpen runs before it opens the first time. */
  function disclose(button, panel, { open = false, onOpen, onChange } = {}) {
    let first = true;
    panels += 1;
    panel.id ||= `hsCodeMore${panels}`;
    button.setAttribute('aria-controls', panel.id);
    const set = (next) => {
      open = Boolean(next);
      if (open && first) { first = false; onOpen?.(); }
      button.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
    };
    button.addEventListener('click', () => { set(!open); onChange?.(open); });
    set(open);
    return { set, toggle: () => set(!open), get open() { return open; } };
  }

  /** One line that opens: icon, text, quiet note at the end, small arrow. Give it to disclose(). */
  const fold = ({ glyph = 'check', text = '', note = '', className = '' } = {}) => h('button', { class: ['hs-code-fold', className] },
    glyph ? icon(glyph, { size: 14 }) : null, h('b', { text }), h('span', { class: 'hs-code-fold-note', text: note }), icon('chevron-right', { size: 10 }));

  // ---------- Lists inside a popover (kit.popover) ----------
  const menuHead = (text) => h('p', { class: 'hs-code-menu-head', text });
  const menuLine = () => h('div', { class: 'hs-code-menu-line', role: 'separator' });
  /** A row of a popover's list. checked (true or false) makes it one of a choice; hint is the quiet text at its end. */
  const menuRow = ({ glyph = '', title = '', sub = '', hint = '', checked, disabled = false, onClick } = {}) => h('button', {
    class: 'hs-code-menu-row', disabled, role: checked === undefined ? null : 'radio', aria: { checked: checked === undefined ? null : String(Boolean(checked)) }, on: { click: onClick },
  }, glyph ? icon(glyph, { size: 16 }) : null, h('span', { class: 'hs-code-menu-text' }, h('span', { text: title }), sub ? h('small', { text: sub }) : null), hint ? h('small', { class: 'hs-code-menu-hint', text: hint }) : null,
    checked ? icon('check', { size: 14 }) : null);

  // ---------- Commands, code, changes ----------
  /** A command in full. Hidden and look-alike characters are drawn as marks; `odd` counts them. */
  function command(text) {
    const told = describeCommand(text);
    const el = h('pre', { class: 'hs-code-code', tabIndex: 0, aria: { label: t('commandLabel') } });
    for (const part of told.segments) {
      if (part.chip) el.append(h('span', { class: 'hs-code-odd', text: part.text }));
      else if (part.mark || part.flag) el.append(h('mark', { class: 'hs-code-odd', text: part.text }));
      else el.append(part.text);
    }
    return { el, odd: told.hidden + told.lookalikes, told };
  }
  /** Plain text with fixed-width letters (output of a step, a file). */
  const plain = (text) => h('pre', { class: 'hs-code-code is-wrap', tabIndex: 0, text });
  /** Added and removed lines. The words "added" and "removed" are there for a screen reader, the signs for the eye. */
  function diff(text) {
    const el = h('div', { class: 'hs-code-diff', role: 'table', aria: { label: t('diffLabel') } });
    for (const row of diffRows(text)) {
      if (row.kind === 'gap') { el.append(h('div', { class: 'is-gap', role: 'row' }, h('i'), h('span', { role: 'cell', text: '…' }))); continue; }
      el.append(h('div', { class: row.kind ? `is-${row.kind}` : null, role: 'row' },
        h('i', { attrs: { 'aria-hidden': 'true' }, text: row.line ?? '' }),
        row.kind ? h('span', { class: 'hs-code-unseen', text: t(row.kind === 'add' ? 'diffAdded' : 'diffRemoved') }) : null,
        h('span', { role: 'cell', text: row.text || ' ' })));
    }
    return el;
  }

  // ---------- Waiting, nothing there, did not work: the same everywhere ----------
  const waiting = (text) => h('div', { class: 'hs-code-note', role: 'status' }, kit.spinner({ size: 14 }), h('p', { text }));
  const nothing = ({ glyph = 'info', text }) => h('div', { class: 'hs-code-note' }, icon(glyph, { size: 20 }), h('p', { text }));
  /** A failed request: the friendly text of its code and, with `again`, a button. */
  const failed = (told, again) => h('div', { class: 'hs-code-note is-failed', role: 'alert' }, icon('warning', { size: 20 }), h('p', { text: told.text }), again ? kit.button({ label: told.button || t('tryAgain'), size: 'small', onClick: again }) : null);

  return {
    ...createMotion({ h, still }),                                 // flow, pulse, rise, unveil, stamp, countUp
    mark, line, pick, round, suggest, status, bubble, disclose, fold, menuHead, menuLine, menuRow, command, plain, diff, waiting, nothing, failed,
    /** The page is on screen (or not): nothing moves behind a hidden page. */
    motion(on) { moving = on; cancelAnimationFrame(frame); frame = 0; if (on) { last = performance.now(); wake(); } },
    get still() { return still(); },
  };
}
