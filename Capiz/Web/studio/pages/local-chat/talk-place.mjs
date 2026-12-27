// Capiz › Chat: the place where somebody reads. It moves only when the person moves it. Text that grows below, a line that comes in
// above, a slip that unfolds, a window that becomes narrower: what stands at the top stays there. A new question goes to the top, and
// the last turn is always tall enough for that (--lc-fill).

/** The conversation fades out at its top edge; what is put at the top stands just below that. */
const TOP = 14;
/** And at its lower edge, above the field. */
const BELOW = 26;
/** What can hold the place: the smallest part that is likely to be there again after a drawing. */
const HOLDS = '.hs-lc-said, .hs-lc-how, .hs-lc-answer > .hs-lc-prose > *, .hs-lc-answer li, .hs-lc-answer tr, .hs-lc-note, .hs-lc-sources, .hs-lc-acts';

/** el: what scrolls. column: what is in it; its turns are elements with the class hs-lc-turn. moved(): the place or the end changed. */
export function createPlace({ el, column, moved = () => {} }) {
  const turns = () => [...column.querySelectorAll('.hs-lc-turn')];
  const top = (node) => node.getBoundingClientRect().top - el.getBoundingClientRect().top;
  let held = null;                       // { node, turn, at }: what stands at the top, and how far from the edge
  let width = 0;
  let height = 0;
  let floor = 0;                         // the column stays at least this tall, so that something that closes moves nothing

  const inSight = (node) => { const box = node.getBoundingClientRect(); return box.height > 0 && box.bottom > el.getBoundingClientRect().top + TOP; };
  function hold() {
    const there = turns().filter(inSight);
    held = null;
    // Of the turn before, often only the empty room at its end is in sight. Nobody reads that.
    for (const turn of there) {
      const node = [...turn.querySelectorAll(HOLDS)].find(inSight);
      if (node) { held = { node, turn, at: top(node), turnAt: top(turn) }; return; }
    }
    if (there[0]) held = { node: there[0], turn: there[0], at: top(there[0]), turnAt: top(there[0]) };
  }
  function setFloor(value) {
    if (value === floor) return;
    floor = value;
    column.style.minHeight = value ? `${value}px` : '';
  }
  function scrollTo(to) {
    const want = Math.max(0, Math.round(to));
    if (want > el.scrollHeight - el.clientHeight) setFloor(want + el.clientHeight);
    if (Math.abs(el.scrollTop - want) >= 1) el.scrollTop = want;
  }
  function back() {
    if (!held) return;
    if (held.node.isConnected && held.node.getClientRects().length) scrollTo(el.scrollTop + top(held.node) - held.at);
    else if (held.turn.isConnected) scrollTo(el.scrollTop + top(held.turn) - held.turnAt);
  }
  /** The end of what is written, without the empty room below it. */
  const end = () => { const last = turns().at(-1)?.lastElementChild; return last ? last.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom : 0; };
  function fit() { [width, height] = [el.clientWidth, el.clientHeight]; el.style.setProperty('--lc-fill', `${Math.max(0, height - TOP - 22)}px`); }
  /**
   * After another size: the last turn gets its new height, and what was held comes back to its place. When the field below becomes shorter,
   * the browser has already scrolled up a little, and that must not count as the person's place. So this comes before every hold().
   */
  function catchUp() {
    if (!el.clientHeight || (el.clientWidth === width && el.clientHeight === height)) return;
    const other = el.clientWidth !== width;
    fit();
    if (other) resized();
    back();
  }

  let frame = 0;
  el.addEventListener('scroll', () => {
    // A window that has just changed its width scrolls by itself: that is not the person's place.
    if (el.clientWidth !== width || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      catchUp();
      if (floor && el.scrollTop + el.clientHeight < floor) setFloor(Math.round(el.scrollTop + el.clientHeight));
      hold();
      moved();
    });
  }, { passive: true });
  const sizes = new ResizeObserver(() => {
    if (!el.clientHeight) return;
    catchUp();
    hold();
    moved();
  });
  // Pictures and figures find their size a little after they were put in, also those further up. This runs before anything is painted. While
  // somebody scrolls, the scrolling decides.
  const later = new MutationObserver(() => { if (el.clientHeight && !frame) { back(); moved(); } });
  let resized = () => {};

  return {
    /** Runs `change` and keeps what is being read, or `node`, where it is. */
    keep(change, node = null) {
      catchUp();
      const at = node ? top(node) : 0;
      if (!node) hold();
      change();
      if (node) { if (node.isConnected) scrollTo(el.scrollTop + top(node) - at); } else back();
      hold();
      moved();
    },
    /** Moves up just enough that `node` can be read down to its end. `line` stays in sight. */
    show(node, line) {
      catchUp();
      const over = node.getBoundingClientRect().bottom + BELOW - el.getBoundingClientRect().bottom;
      const room = top(line) - TOP;
      if (over > 0 && room > 0) scrollTo(el.scrollTop + Math.min(over, room));
      hold();
      moved();
    },
    toTop(node) { catchUp(); scrollTo(el.scrollTop + top(node) - TOP); hold(); moved(); },
    /** So far down that the last line stands above the lower edge. */
    toEnd() { scrollTo(el.scrollTop + end() + 20); hold(); moved(); },
    /** How far the last line stands below the lower edge. */
    end,
    /** The turn at the top. */
    get turn() { return held?.turn ?? null; },
    /** The place in the open chat, to come back to it later. */
    save() { catchUp(); hold(); return held ? { id: held.turn.dataset.id, at: held.turnAt } : null; },
    restore(saved) {
      const turn = saved && turns().find((entry) => entry.dataset.id === saved.id);
      if (!turn) return false;
      scrollTo(el.scrollTop + top(turn) - saved.at);
      hold();
      moved();
      return true;
    },
    /** Another chat: nothing of the old one counts. */
    clear() { held = null; setFloor(0); el.scrollTop = 0; },
    start(onWidth) { resized = onWidth; fit(); sizes.observe(el); later.observe(column, { subtree: true, childList: true, attributeFilter: ['class', 'style'] }); },
    stop() { sizes.disconnect(); later.disconnect(); cancelAnimationFrame(frame); frame = 0; },
  };
}
