// Capiz › Code: where the conversation stands. It follows its end while the agent writes, until the person scrolls away. A question
// that does not fit into the window is held at its title: what is asked comes first, the end of the card would hide it.

const AT_END = 48;
/** The conversation fades out at its top edge; a title stands just below that. */
const TOP = 14;

/**
 * createScroll({ el, column, active, question, below }) → the `scroll` of VIEWS.md, with home(), look(), redraw(), toRest() and stop() for the frame.
 *   active(): a conversation is on screen. question(): the card of the question on show, or null.
 *   below(on): the card goes on below the visible part (its buttons are there), or no longer does.
 */
export function createScroll({ el, column, active, question, below }) {
  let following = true;
  let keeping = false;
  let moved = -Infinity;               // when the person last did something that can scroll

  const end = () => Math.max(0, el.scrollHeight - el.clientHeight);
  /** Where a conversation that follows stands: at its end, or above it so that the title of the open question is in sight. */
  function home() {
    const card = question();
    if (!card?.isConnected) return end();
    const top = card.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    return Math.max(0, Math.min(end(), Math.floor(top - TOP)));
  }
  const inSight = (card) => {
    const [a, b] = [card.getBoundingClientRect(), el.getBoundingClientRect()];
    return a.height > 0 && a.bottom > b.top && a.top < b.bottom;
  };
  let more = false;
  /** Is the end of the question, with its buttons, further down? */
  function look() {
    const card = question();
    const now = Boolean(card?.isConnected) && active() && card.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 20;
    if (now !== more) { more = now; below(now); }
  }
  function settle() {
    following = true;
    const to = home();
    if (Math.abs(el.scrollTop - to) >= 1) el.scrollTop = to;
  }

  for (const type of ['wheel', 'keydown', 'pointerdown']) el.addEventListener(type, () => { moved = performance.now(); }, { passive: true });
  // The keyboard goes to something that is not in sight: the scrolling that follows is the person's.
  el.addEventListener('focusin', (event) => {
    const [a, b] = [event.target.getBoundingClientRect(), el.getBoundingClientRect()];
    if (a.top < b.top || a.bottom > b.bottom) moved = performance.now();
  });
  el.addEventListener('scroll', () => {
    if (keeping || !active() || !el.clientHeight) return;
    const to = home();
    const left = to - el.scrollTop;
    // A line that was away for a moment moves the end a little without anybody scrolling.
    if (following && left && Math.abs(left) < AT_END && performance.now() - moved > 300) settle();
    // Below the title of a long question the person reads on or looks for the buttons: that is not the end.
    else following = to < end() - 1 ? Math.abs(left) < 2 : left < AT_END;
    look();
  }, { passive: true });

  const follow = () => { if (!active()) return; if (following) settle(); look(); };
  // More text in the column, or less room for it because the composer below grew.
  const grown = new ResizeObserver(follow);
  grown.observe(column);
  grown.observe(el);

  return {
    el,
    get atEnd() { return following; },
    /** Something changed its height: stay where a conversation that follows belongs. Does nothing when the person scrolled away. */
    follow,
    /** To where a conversation begins to be followed: its end, or its open question. */
    home() { settle(); look(); },
    look,
    /** Really to the end, also below a long question (what was just sent stands there). */
    toEnd() { el.scrollTop = end(); following = home() >= end() - 1; },
    /** Runs `change` (older items come in at the top, a request opens) and keeps what the person reads where it is. */
    keep(change, anchor = null) {
      keeping = true;
      const before = anchor ? anchor.getBoundingClientRect().top : el.scrollHeight - el.scrollTop;
      change();
      el.scrollTop += anchor ? anchor.getBoundingClientRect().top - before : el.scrollHeight - el.scrollTop - before;
      keeping = false;
    },
    /** Call it before the views change anything (a redraw may move the scroll position), and what it returns after that. */
    redraw() {
      const was = question();
      const stay = following;
      const near = stay || Boolean(was?.isConnected && inSight(was));
      // An answered question goes away: whoever was reading it goes on with what comes next.
      return () => { if (question() === was ? stay : near) settle(); look(); };
    },
    /** To the end of the question: its last lines and its buttons. */
    toRest() {
      const card = question();
      if (!card) return;
      moved = performance.now();
      el.scrollTop += card.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom + TOP;
      following = home() >= end() - 1;
      look();
    },
    stop() { grown.disconnect(); },
  };
}
