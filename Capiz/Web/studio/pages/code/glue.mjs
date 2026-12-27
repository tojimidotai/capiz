// Capiz › Code: the seam between engine.mjs (bridge client, no DOM) and the page. Views never import engine.mjs; they get
// `state`, `change` and `act` as VIEWS.md describes them. If the engine's own shape ever moves, only this file follows.

/** What changed since the last drawing. `has('live', 'items')` is true when one of them did, or when everything has to be drawn. */
export class Change {
  constructor() { this.all = false; this.keys = new Set(); this.items = new Set(); this.texts = new Map(); }
  has(...keys) { return this.all || keys.some((key) => this.keys.has(key)); }
  get empty() { return !this.all && !this.keys.size; }
  /** One event of the engine: { all } or { key, id?, add? }. */
  take(note) {
    if (!note || note.all || !note.key) { this.all = true; return this; }
    this.keys.add(note.key);
    if (note.id && (note.key === 'items' || note.key === 'text' || note.key === 'out')) this.items.add(note.id);
    if (note.id && note.key === 'text' && typeof note.add === 'string') this.texts.set(note.id, (this.texts.get(note.id) || '') + note.add);
    return this;
  }
}

const EMPTY = Object.freeze([]);

/**
 * Ties an engine to the page: { state, act, note, flush, start, stop }. `draw(change)` runs at most once per picture. While
 * `paused()` says that the page is hidden nothing is drawn and nothing is kept, only that all of it has to be drawn later:
 * the page says so with note({ all: true }) and flush() when it comes back. `heard(entry)` gets every note, also then.
 */
export function connect(engine, { draw, heard = () => {}, paused = () => false, setTimer = (fn) => (globalThis.requestAnimationFrame ? requestAnimationFrame(fn) : setTimeout(fn, 16)) }) {
  let change = new Change();
  let queued = false;
  const flush = () => {
    queued = false;
    if (change.empty || paused()) return;
    const now = change;
    change = new Change();
    draw(now);
  };
  const note = (entry) => {
    if (paused()) change = new Change().take({ all: true });
    else {
      change.take(entry);
      if (!queued) { queued = true; setTimer(flush); }
    }
    heard(entry);
  };
  const raw = engine.state;
  const state = {
    get phase() { return raw.phase; },
    get error() { return raw.error || null; },
    get omp() { return raw.omp || { state: 'none', tested: '' }; },
    get omlx() { return raw.omlx || { state: 'unknown', models: EMPTY }; },
    get key() { return raw.key || { saved: false }; },
    get prefs() { return raw.prefs || {}; },
    get projects() { return raw.projects; },
    get sessions() { return raw.sessions; },
    get asks() { return raw.asks; },
    get open() { return raw.open; },
    get preview() { return raw.preview; },
    get point() { return raw.point; },
    /** Text that Capiz wants in the composer of this conversation (from omp, or the request that was set back). Given once. */
    takeDraft: (id) => engine.takeDraft(id),
  };
  const off = engine.subscribe(note);
  return { state, act: engine.act, note, flush, start: () => engine.start(), stop: () => { off(); engine.stop(); } };
}
