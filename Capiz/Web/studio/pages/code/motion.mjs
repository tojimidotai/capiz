// Capiz › Code: small movements that all views share (look: page.css, section "Motion"). Work is drawn with Capiz's own lines, and a
// result travels to the place where it stays. Each one runs once, moves nothing else on the page, and does nothing at all with
// reduced motion or behind a hidden page: then the new state is simply there. `parts` hands these functions on.

export const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';
const UNDERWAY = 8;                                                  // more dots at once would be confetti

/** still(): nothing may move. */
export function createMotion({ h, still }) {
  let underway = 0;
  const quiet = (...all) => still() || document.hidden || all.some((el) => !el?.isConnected || !el.getClientRects().length);
  const run = (el, frames, options) => el.animate(frames, { easing: EASE, ...options });

  /** A soft ring around an element: something has arrived here. */
  function pulse(el, { tone = 'signal' } = {}) {
    if (quiet(el)) return;
    const box = el.getBoundingClientRect();
    const layer = el.closest('.hs-code');
    if (!layer) return;
    const at = layer.getBoundingClientRect();
    const ring = h('i', { class: 'hs-code-pulse', dataset: { tone }, attrs: { 'aria-hidden': 'true' } });
    Object.assign(ring.style, { left: `${box.left - at.left}px`, top: `${box.top - at.top}px`, width: `${box.width}px`, height: `${box.height}px`, borderRadius: getComputedStyle(el).borderRadius });
    layer.append(ring);
    run(ring, [{ opacity: 0.9, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.18)' }], { duration: 520 }).finished.catch(() => {}).then(() => ring.remove());
  }

  /** A dot runs from one element to another in a flat arc; then `arrive()` and a ring around the goal. `arrive` is called in any case. */
  function flow(from, to, { tone = 'signal', arrive = () => {}, delay = 0 } = {}) {
    if (quiet(from, to) || underway >= UNDERWAY) { arrive(); return; }
    const layer = from.closest('.hs-code');
    if (!layer || !layer.contains(to)) { arrive(); return; }
    const at = layer.getBoundingClientRect();
    const middle = (el) => { const box = el.getBoundingClientRect(); return [box.left - at.left + box.width / 2, box.top - at.top + box.height / 2]; };
    const [x1, y1] = middle(from);
    const [x2, y2] = middle(to);
    const lift = Math.min(56, Math.hypot(x2 - x1, y2 - y1) * 0.16);
    const dot = h('i', { class: 'hs-code-flow', dataset: { tone }, attrs: { 'aria-hidden': 'true' } });
    layer.append(dot);
    underway += 1;
    const spot = (k) => { const m = 1 - k; return `translate(${(m * m * x1 + 2 * m * k * ((x1 + x2) / 2) + k * k * x2).toFixed(1)}px, ${(m * m * y1 + 2 * m * k * ((y1 + y2) / 2 - lift) + k * k * y2).toFixed(1)}px)`; };
    const frames = Array.from({ length: 13 }, (_, i) => ({ transform: `${spot(i / 12)} scale(${i === 0 || i === 12 ? 0.4 : 1})`, opacity: i === 0 ? 0 : 1 }));
    dot.animate(frames, { duration: 420 + Math.min(280, Math.hypot(x2 - x1, y2 - y1) * 0.4), delay, easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'backwards' }).finished.catch(() => {}).then(() => {
      dot.remove();
      underway -= 1;
      arrive();
      pulse(to, { tone });
    });
  }

  /** Something new comes up softly; `i` staggers a group. */
  function rise(el, i = 0) {
    if (quiet(el)) return;
    run(el, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: Math.min(i, 8) * 60, fill: 'backwards' });
  }

  /** An element is uncovered from left to right. */
  function unveil(el) {
    if (quiet(el)) return;
    run(el, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 320 });
  }

  /** Pressed in once, like a stamp. */
  function stamp(el) {
    if (quiet(el)) return;
    run(el, [{ transform: 'scale(1.35)', opacity: 0 }, { transform: 'scale(0.94)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 360 });
  }

  /** A number counts up to its new value. `write(n)` puts it there. */
  const counting = new WeakMap();
  function count(el, from, to, write) {
    cancelAnimationFrame(counting.get(el));
    if (quiet(el) || !(to > from) || to - from > 500) { write(to); return; }
    const began = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - began) / 380);
      write(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1 && el.isConnected && !document.hidden) counting.set(el, requestAnimationFrame(step)); else write(to);
    };
    counting.set(el, requestAnimationFrame(step));
  }

  return { flow, pulse, rise, unveil, stamp, countUp: count };
}
