// Capiz › Code: the page's side of the bridge (CODE-PLAN.md 7). It keeps the state that Capiz tells it. No DOM, no texts,
// nothing about how the page looks.
//
//   const engine = createEngine({ call: (command, payload) => HSNative.call(command, payload) });
//   const off = engine.subscribe((note) => { … });
//   await engine.start();                         // never rejects: state.phase is 'ready', or 'failed' with state.error
//   await engine.act.watch({ session });          // opens a session: state.open is filled when this resolves
//   await engine.act.send({ session, text, when: 'now' });
//
// act      every command of 7.2; "code.queue.remove" is act.queueRemove. Resolves the command's answer and rejects with an
//          Error whose message is a code of section 8. What an answer says is in `state` before the promise resolves.
//          act.items({ session, before, limit }) also puts the older items in front of state.open.items.
// state    phase 'waiting' | 'ready' | 'failed', error · omp, omlx, key, prefs, projects, sessions, asks (of all sessions),
//          preview, point · drafts { session: { text, images } } · open null | { id, loading, session, items, find(id), older, asks, live, aside }
//          Read only. Shapes as in 7.3; aside = { id, question, text, done, error? }. An item that changes becomes a new object
//          and keeps its place. open.loading: the session was chosen, its content is on the way (items are still empty).
// notes    { all: true } or { key, id?, add? }, always after the state has changed. Keys: the names in `state`, and for the
//          open session: session, items, text, out, live, aside, commands; restore (id = project), draft (id = session),
//          abilities (skills, connected tools, rules or running servers changed: whoever shows them asks again).
//          `items` without an id: look at the whole list.
// drafts   What Capiz wants in the composer: { text, images }, from omp, from a request that was set back, or a message that the agent never
//          read. takeDraft(session) gives it once.

export const COMMANDS = Object.freeze([
  'hello', 'watch', 'items', 'output', 'prefs.set', 'omp.download', 'omp.cancel', 'omp.look', 'key.set', 'key.clear',
  'omlx.find', 'omlx.load', 'omlx.open', 'project.add', 'project.remove', 'session.new', 'session.rename', 'session.delete', 'session.warm',
  'session.retry', 'send', 'stop', 'queue.remove', 'answer', 'mode.set', 'model.set', 'plan.set', 'goal.set', 'compact',
  'aside', 'aside.stop', 'helper.stop', 'helper.tell', 'commands', 'changes', 'diff', 'restore.list', 'restore.look',
  'restore.go', 'checks.run', 'preview.find', 'preview.open', 'preview.place', 'preview.set', 'preview.close', 'show', 'open', 'pick',
  'project.trust', 'abilities', 'skill.set', 'server.add', 'server.set', 'server.remove', 'rules', 'rules.set', 'services', 'services.stop',
  'find', 'git', 'git.begin', 'git.save', 'memory', 'memory.remove', 'picture',
]);
const actionName = (command) => command.replace(/\.([a-z])/g, (_, letter) => letter.toUpperCase());

/** After a missing batch everything is asked for again, but not more often than this. */
const AGAIN_MS = 1000;
/** Batches that may wait while `code.hello` is under way (a minute's worth). */
const EARLY_MAX = 1200;

const byId = (list, id) => list.find((entry) => entry.id === id);
const without = (list, gone) => { for (let i = list.length - 1; i >= 0; i -= 1) if (gone(list[i])) list.splice(i, 1); };
function put(list, value, { first = false } = {}) {
  const i = list.findIndex((entry) => entry.id === value.id);
  if (i >= 0) list[i] = value;
  else if (first) list.unshift(value);
  else list.push(value);
}

const restingLive = (phase = 'asleep') => ({ phase, since: 0, steps: 0, queue: [], todos: [], helpers: [], context: null, speed: null, plan: { on: false }, goal: null, loop: false, tidying: false, retry: null });

export function createEngine({ call, target = globalThis, now = () => Date.now(), setTimer = setTimeout }) {
  const state = {
    phase: 'waiting', error: null, omp: null, omlx: null, key: null, prefs: null, projects: [], sessions: [], asks: [],
    preview: { state: 'closed', size: 'mac', point: false }, point: null, drafts: {}, open: null,
  };
  const listeners = new Set();
  function note(entry) {
    for (const fn of [...listeners]) {
      try { fn(entry); } catch (error) { console.warn('Capiz Code: a listener failed', error); }
    }
  }
  const set = (key, value) => { state[key] = value; note({ key }); };

  // ---------- commands ----------
  async function send(command, payload = {}) {
    // A key without a value would count as an unknown key, and a key "op" would replace the command's name (7.1).
    const body = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
    if (Object.hasOwn(body, 'op')) throw new Error('bad_request');
    try { return await call(command, body); } catch (error) { throw new Error(String(error?.message ?? error)); }
  }

  // ---------- the open session ----------
  function makeOpen(id, snapshot = null) {
    const items = [...(snapshot?.items ?? [])];
    const at = new Map(items.map((item, index) => [item.id, index]));
    return {
      id,
      loading: !snapshot,
      items,
      older: Boolean(snapshot?.older),
      live: { ...restingLive(byId(state.sessions, id)?.phase), ...snapshot?.live },
      aside: null,
      get session() { return byId(state.sessions, id); },
      get asks() { return state.asks.filter((ask) => ask.session === id); },
      find: (itemId) => items[at.get(itemId)] ?? null,
      put(item) {
        if (at.has(item.id)) items[at.get(item.id)] = item;
        else { at.set(item.id, items.length); items.push(item); }
      },
      before(list) {
        items.unshift(...list.filter((item) => !at.has(item.id)));
        items.forEach((item, index) => at.set(item.id, index));
      },
    };
  }
  /** The open session if `id` is it. Everything that is only for the watched session goes through here. */
  const here = (id) => (state.open && state.open.id === id ? state.open : null);
  const setOpen = (open) => { state.open = open; note({ key: 'open' }); note({ key: 'items' }); };

  let watches = 0;
  /** Only the last call counts: when somebody clicks through sessions, late answers of earlier ones change nothing. */
  async function watch({ session }) {
    watches += 1;
    const mine = watches;
    const before = here(session);
    if (!before) setOpen(session ? makeOpen(session) : null);
    let snapshot;
    try { snapshot = await send('code.watch', { session }); } catch (error) {
      if (mine === watches) setOpen(null);
      throw error;
    }
    if (mine !== watches || !snapshot) return snapshot;
    // What came for this session while the answer was on its way is part of it: Capiz answers with the state of that moment.
    put(state.sessions, snapshot.session, { first: true });
    without(state.asks, (ask) => ask.session === session);
    state.asks.push(...snapshot.asks);
    const open = makeOpen(session, snapshot);
    open.aside = before?.aside ?? null;
    state.open = open;
    for (const key of ['open', 'session', 'items', 'live', 'asks', 'sessions']) note({ key });
    return snapshot;
  }

  // ---------- events (7.4) ----------
  function putSession(session) {
    put(state.sessions, session, { first: true });
    note({ key: 'sessions' });
    const open = here(session.id);
    if (!open) return;
    note({ key: 'session' });
    if (open.live.phase !== session.phase) { open.live = { ...open.live, phase: session.phase }; note({ key: 'live' }); }
  }
  function sessionGone(id) {
    without(state.sessions, (session) => session.id === id);
    without(state.asks, (ask) => ask.session === id);
    delete state.drafts[id];
    note({ key: 'sessions' });
    note({ key: 'asks' });
    if (here(id)) { watches += 1; setOpen(null); }
  }
  function projectGone(id) {
    without(state.projects, (project) => project.id === id);
    note({ key: 'projects' });
    for (const session of state.sessions.filter((entry) => entry.project === id)) sessionGone(session.id);
  }
  /** Checks by id in the result card of `request` (null: the newest one). */
  function putChecks(open, request, checks) {
    const item = open.items.findLast((entry) => entry.kind === 'result' && (request === null || entry.request === request));
    if (!item) return;
    const all = [...(item.checks ?? [])];
    for (const check of checks) put(all, check);
    open.put({ ...item, checks: all });
    note({ key: 'items', id: item.id });
  }

  const on = {
    omp: (e) => set('omp', e.omp),
    omlx: (e) => set('omlx', e.omlx),
    key: (e) => set('key', { saved: e.saved }),
    project(e) { put(state.projects, e.project, { first: true }); note({ key: 'projects' }); },
    projectGone: (e) => projectGone(e.id),
    session: (e) => putSession(e.session),
    sessionGone: (e) => sessionGone(e.id),
    ask(e) { put(state.asks, e.ask); note({ key: 'asks' }); },
    askGone(e) { without(state.asks, (ask) => ask.id === e.id && ask.session === e.session); note({ key: 'asks' }); },
    item(e) {
      const open = here(e.session);
      if (!open) return;
      // A change to an item that is older than what was loaded: it comes with `act.items`, at its own place.
      if (open.older && !open.find(e.item.id) && e.item.at < open.items[0]?.at) return;
      open.put(e.item);
      note({ key: 'items', id: e.item.id });
    },
    text(e) {
      const open = here(e.session);
      const item = open?.find(e.id);
      if (!item) return;
      open.put({ ...item, text: (item.text ?? '') + e.add });
      note({ key: 'text', id: e.id, add: e.add });
    },
    out(e) {
      const open = here(e.session);
      const item = open?.find(e.id);
      if (!item) return;
      open.put({ ...item, tail: e.tail });
      note({ key: 'out', id: e.id });
    },
    live(e) {
      const open = here(e.session);
      if (!open) return;
      open.live = { ...open.live, ...e.set };
      note({ key: 'live' });
    },
    check(e) { const open = here(e.session); if (open) putChecks(open, e.request, [e.check]); },
    commands(e) { if (here(e.session)) note({ key: 'commands' }); },
    aside(e) {
      const open = here(e.session);
      if (!open) return;
      // The question is known only here. Its id comes with the answer of the command, or with the first event.
      const known = open.aside && (open.aside.id === null || open.aside.id === e.id) ? open.aside : { question: '', text: '', done: false };
      open.aside = { ...known, id: e.id, text: known.text + (e.add ?? ''), done: known.done || Boolean(e.done), ...(e.error ? { error: e.error } : {}) };
      note({ key: 'aside' });
    },
    preview: (e) => set('preview', e.preview),
    point: (e) => set('point', e.point),
    restore: (e) => note({ key: 'restore', id: e.project }),
    abilities: () => note({ key: 'abilities' }),
    draft(e) { state.drafts[e.session] = { text: e.text, images: e.images || [] }; note({ key: 'draft', id: e.session }); },
  };

  // ---------- batches ----------
  let seq = null;                      // the number of the last batch; null while `code.hello` is not answered
  let greeting = null;                 // the running `code.hello`
  let early = [];
  let greeted = -Infinity;
  let again = false;

  /** Called by Capiz. It never throws, because Capiz sends the next batch only after this one was taken. */
  function push(batch) {
    if (seq === null) {
      if (greeting && early.length < EARLY_MAX) early.push(batch);
      return;
    }
    if (batch?.seq !== seq + 1) { missed(); return; }
    seq = batch.seq;
    for (const event of batch.events ?? []) {
      try { if (Object.hasOwn(on, event.t)) on[event.t](event); } catch (error) { console.warn(`Capiz Code: the event "${event?.t}" was not understood`, error); }
    }
  }
  /** A batch is missing: ask for everything again, after a hello that is still running. */
  function missed() {
    seq = null;
    if (greeting) { again = true; return; }
    const wait = greeted + AGAIN_MS - now();
    if (wait > 0) setTimer(start, wait); else void start();
  }

  async function greet() {
    seq = null;
    early = [];
    greeted = now();
    if (state.phase === 'failed') { state.phase = 'waiting'; state.error = null; note({ all: true }); }
    let hello;
    try {
      hello = await send('code.hello');
      for (const key of ['omp', 'omlx', 'key', 'prefs']) state[key] = hello[key];
      for (const key of ['projects', 'sessions', 'asks']) state[key] = [...hello[key]];
    } catch (error) {
      state.phase = 'failed';
      state.error = error.message;
      note({ all: true });
      return;
    }
    state.phase = 'ready';
    state.error = null;
    seq = hello.seq;
    note({ all: true });
    const waiting = early;
    early = [];
    for (const batch of waiting) if (batch?.seq > hello.seq) push(batch);
    // Its failure is not news: the session is gone, and then nothing is open any more.
    if (state.open) await watch({ session: state.open.id }).catch(() => {});
  }
  function start() {
    target.__hsCode = door;
    greeting ??= greet().finally(() => {
      greeting = null;
      if (again) { again = false; missed(); }
    });
    return greeting;
  }
  const door = { push };

  // ---------- what the answers say ----------
  const takeSession = (answer) => { if (answer) putSession(answer); };
  const answered = {
    items(answer, { session: id, before }) {
      const open = here(id);
      if (!open) return;
      if (open.items[0]?.id === before) open.older = answer.older;
      open.before(answer.items);
      note({ key: 'items' });
    },
    prefsSet: (answer) => set('prefs', answer),
    ompDownload: (answer) => set('omp', answer),
    ompCancel: (answer) => set('omp', answer),
    ompLook: (answer) => set('omp', answer),
    keySet: (answer) => set('key', answer),
    keyClear: (answer) => set('key', answer),
    omlxFind: (answer) => set('omlx', answer),
    omlxLoad: (answer) => set('omlx', answer),
    projectAdd(answer) { if (answer) on.project({ project: answer }); },
    projectTrust(answer) { on.project({ project: answer }); },
    projectRemove(answer, payload) { if (answer.removed) projectGone(payload.project); },
    sessionNew: takeSession,
    sessionRename: takeSession,
    sessionWarm: takeSession,
    sessionRetry: takeSession,
    sessionDelete(answer, payload) { if (answer.removed) sessionGone(payload.session); },
    modeSet: takeSession,
    modelSet: takeSession,
    planSet: takeSession,
    goalSet: takeSession,
    // The part that was pointed at went with this message.
    send(answer, payload) { if (payload.point) set('point', null); },
    checksRun(answer, payload) { const open = here(payload.session); if (open) putChecks(open, null, answer.checks); },
    previewOpen: (answer) => set('preview', answer),
    previewSet: (answer) => set('preview', answer),
    previewClose: () => set('preview', { state: 'closed', size: state.preview.size, point: false }),
    asideStop(answer, payload) {
      const open = here(payload.session);
      if (!open?.aside || open.aside.done) return;
      open.aside = { ...open.aside, done: true };
      note({ key: 'aside' });
    },
  };

  /** The question shows at once; Capiz knows it only by its id. */
  async function aside({ session: id, question }) {
    const before = here(id)?.aside ?? null;
    const asked = { id: null, question, text: '', done: false };
    const change = (value) => { here(id).aside = value; note({ key: 'aside' }); };
    if (here(id)) change(asked);
    try {
      const answer = await send('code.aside', { session: id, question });
      if (here(id)?.aside === asked) change({ ...asked, id: answer.id });
      return answer;
    } catch (error) {
      if (here(id)?.aside === asked) change(before);
      throw error;
    }
  }

  const act = Object.fromEntries(COMMANDS.map((command) => {
    const name = actionName(command);
    return [name, async (payload = {}) => {
      const answer = await send(`code.${command}`, payload);
      answered[name]?.(answer, payload);
      return answer;
    }];
  }));
  Object.assign(act, { watch, aside });
  Object.freeze(act);

  return {
    state,
    act,
    start,
    /** The same as `act`, by the command's own name ("code.queue.remove"). */
    call: async (command, payload) => {
      const name = COMMANDS.includes(command.replace(/^code\./, '')) ? actionName(command.replace(/^code\./, '')) : null;
      if (!name) throw new Error('bad_request');
      return act[name](payload);
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    takeDraft(id) {
      const draft = state.drafts[id] ?? null;
      delete state.drafts[id];
      return draft;
    },
    stop() {
      listeners.clear();
      if (target.__hsCode === door) delete target.__hsCode;
    },
  };
}
