// Capiz › Code: one line of text that somebody else keeps changing: the sentence of the working card, what a helper does right now.
// A new text comes up softly, and never faster than the one before could be read.

import { EASE } from './motion.mjs';

/** hold: how long a text stays at least (ms). tip: the whole text also as its tooltip, for a line that can be cut. */
export function createSoft(el, { parts, hold = 900, tip = false }) {
  let text = '';
  let since = 0;
  let later = 0;
  function say(next, { quick = false } = {}) {
    clearTimeout(later);
    if (next === text) return;
    const wait = quick || !text ? 0 : hold - (performance.now() - since);
    if (wait > 0) { later = setTimeout(() => say(next, { quick: true }), wait); return; }
    const moves = text && !parts.still && el.isConnected;
    text = next;
    since = performance.now();
    el.textContent = text;
    if (tip) el.title = text;
    if (moves) el.animate([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE });
  }
  return {
    say,
    /** The page goes out of sight: the next look says it again. */
    stop() { clearTimeout(later); },
    /** Something else begins: its first text is simply there. */
    forget() { clearTimeout(later); text = ''; },
  };
}
