// A stand-in for Capiz itself, for the tests of the "Code" page and for its demo: it sits where HSNative.call and
// window.__hsCode sit, so the real engine.mjs runs on top of it. It needs no file and no Node, so a page can load it too.
//
//   const bridge = createMockBridge();                     // a small shop project; or a scene of demo/samples.mjs, same shape
//   const engine = createEngine({ call: bridge.call });    // in a test with more than one engine: also { target: bridge.target }
//   await engine.start();
//   bridge.emit([{ t: 'point', point }]);                  // any events of CODE-PLAN.md 7.4, as one batch
//   await bridge.quiet();                                  // until everything that was set going has been told
//
// It keeps the truth like Capiz does: events change it, and code.hello and code.watch give it out again. Like Capiz it refuses
// every payload with a wrong key or value (bad_request) and tells `item`, `text`, … only of the watched session.
// Sending a message plays a whole request: saving, thinking, a step, an answer, checks, result. A word in the message adds more:
//   command · edit · plan · form · choose · many · confirm · name · secret · long     a question of that kind; it goes on after the answer
//   helpers · background · goal · error · crash · slowly (one beat every 400 ms)
// options: { slow: true } no command but hello and watch is answered · { fail: code } they are refused · { wait: ms } for each answer
// bridge.calls has every command as { command, payload }; bridge.lose(n) swallows the next n batches; bridge.world is the truth.

const SHOP = 'shop-1';
export const SESSION = '0b6f3c1e-52a4-4d0e-9a53-6f1f0c9a7e11';
export const OLDER = '7d1e9c40-8f5b-4b7a-8a34-2c5f9be0d822';

// ---------- what Capiz accepts (the same rules as CodeRule in CodeTypes.swift) ----------
const text = (min, max) => (v) => typeof v === 'string' && v.length >= min && v.length <= max;
const fits = (pattern) => (v) => typeof v === 'string' && pattern.test(v);
const word = (...words) => (v) => words.includes(v);
const bool = (v) => typeof v === 'boolean';
const yes = (v) => v === true;
const number = (v) => typeof v === 'number' && Number.isFinite(v);
const int = (min, max) => (v) => Number.isSafeInteger(v) && v >= min && v <= max;
const list = (of, min, max) => (v) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(of);
const exactly = (rules) => (v) => Boolean(v) && typeof v === 'object' && Object.keys(v).length === Object.keys(rules).length && Object.entries(rules).every(([key, rule]) => Object.hasOwn(v, key) && rule(v[key]));
const id = fits(/^[a-z0-9-]{1,64}$/);
const uuid = fits(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const name = fits(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const port = int(1, 65535);
const request = int(1, 1e9);
const model = text(1, 300);
const mode = word('ask-first', 'ask-commands', 'full-speed');
const level = word('off', 'auto', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max');
const path = (v) => text(1, 1024)(v) && !v.includes('\0') && v.split('/').every((part) => !['', '.', '..'].includes(part));
const image = exactly({ mime: word('image/png', 'image/jpeg', 'image/gif', 'image/webp'), base64: text(1, (Math.ceil((8 << 20) / 3)) * 4) });
const point = exactly({ tag: text(1, 40), selector: text(0, 500), text: text(0, 200), rect: list(number, 4, 4) });
const form = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 200
  && Object.entries(v).every(([name, value]) => text(1, 200)(name) && (text(0, 200000)(value) || number(value) || bool(value) || list(text(0, 200000), 0, 200)(value)));
const some = (body) => Object.keys(body).length > 0;
const one = (...keys) => (body) => keys.filter((key) => Object.hasOwn(body, key)).length === 1;

/** command: [{ key: rule, 'key?': rule for a key that may be missing }, a rule for the whole payload] */
const S = { session: uuid };
const RULES = {
  hello: [{}], watch: [{ session: (v) => v === null || uuid(v) }], items: [{ ...S, before: id, limit: int(1, 200) }], output: [{ ...S, 'item?': id }],
  'prefs.set': [{ 'mode?': mode, 'model?': model, 'thinking?': level, 'contextCap?': int(4096, 4194304), 'checksAuto?': bool,
    'onlyMac?': bool, 'webSearch?': bool, 'helpers?': int(1, 8), 'checkPage?': bool, 'memory?': bool }, some],
  'omp.download': [{ version: word('tested', 'latest') }], 'omp.cancel': [{}], 'omp.look': [{}], 'key.set': [{ key: fits(/^[!-~]{1,512}$/) }], 'key.clear': [{}],
  'omlx.find': [{ 'port?': port }], 'omlx.load': [{ model }], 'omlx.open': [{}], 'project.add': [{}], 'project.remove': [{ project: id }],
  'session.new': [{ project: id, 'name?': text(1, 120) }], 'session.rename': [{ ...S, name: text(1, 120) }], 'session.delete': [S], 'session.warm': [S], 'session.retry': [S],
  send: [{ ...S, text: text(0, 200000), when: word('now', 'after'), 'images?': list(image, 1, 6), 'point?': point },
    (body) => (body.text.trim() || body.images) && (body.images ?? []).reduce((sum, entry) => sum + entry.base64.length, 0) <= (36 << 20) / 3 * 4],
  stop: [S], 'queue.remove': [{ ...S, id }], answer: [{ ...S, ask: id, 'value?': text(0, 200000), 'yes?': bool, 'data?': form, 'cancel?': yes, 'because?': text(1, 8000) }, one('value', 'yes', 'data', 'cancel')],
  'mode.set': [{ ...S, mode }], 'model.set': [{ ...S, model, 'thinking?': level }], 'plan.set': [{ ...S, on: bool }],
  'goal.set': [{ ...S, action: word('create', 'pause', 'resume', 'drop'), 'objective?': text(1, 8000), 'budget?': request },
    (body) => (body.action === 'create') === Object.hasOwn(body, 'objective') && (!Object.hasOwn(body, 'budget') || body.action === 'create')],
  compact: [S], aside: [{ ...S, question: text(1, 8000) }], 'aside.stop': [S], 'helper.stop': [{ ...S, helper: id }], 'helper.tell': [{ ...S, helper: id, text: text(1, 8000) }],
  commands: [S], changes: [{ ...S, request }], diff: [{ ...S, request, path }],
  'restore.list': [{ project: id }], 'restore.look': [{ project: id, request }], 'restore.go': [{ project: id, request, replaceYours: bool }],
  'checks.run': [{ ...S, 'ids?': list(id, 1, 50) }], 'preview.find': [{ project: id }], 'preview.open': [{ project: id, 'path?': path, 'port?': port }, one('path', 'port')],
  'preview.place': [{ x: number, y: number, w: number, h: number, radius: number, visible: bool }],
  'preview.set': [{ 'size?': word('mac', 'phone'), 'point?': bool, 'reload?': yes }, some], 'preview.close': [{}],
  show: [{ 'project?': id, 'path?': path, 'copy?': request, 'place?': word('omp') }, (body) => one('project', 'place')(body) && (!body.path || body.project) && (!body.copy || body.path)],
  open: [{ project: id, path }], pick: [S],
  'project.trust': [{ project: id, use: bool }], abilities: [{ 'project?': id }], 'skill.set': [{ name, on: bool }],
  'server.add': [{ name, kind: word('program', 'address'), target: text(1, 1024), 'args?': list(text(0, 1024), 0, 50) }], 'server.set': [{ name, on: bool }], 'server.remove': [{ name }],
  rules: [{ 'project?': id }], 'rules.set': [{ 'project?': id, text: text(0, 20000) }], services: [{}], 'services.stop': [{ name, folder: text(1, 1024) }],
  find: [{ text: text(2, 200) }], git: [{ project: id }], 'git.begin': [{ project: id, 'text?': text(1, 200) }], 'git.save': [{ project: id, text: text(1, 200) }],
  memory: [{ project: id }], 'memory.remove': [{ project: id, id }], picture: [{ ...S, item: id, n: int(0, 50) }],
};
/** Whether Capiz would take this payload. */
export function accepts(command, payload) {
  const [keys, whole] = (command.startsWith('code.') && Object.hasOwn(RULES, command.slice(5)) && RULES[command.slice(5)]) || [];
  if (!keys || !payload || typeof payload !== 'object') return false;
  const known = Object.entries(payload).every(([key, value]) => {
    const rule = Object.hasOwn(keys, key) ? keys[key] : Object.hasOwn(keys, `${key}?`) ? keys[`${key}?`] : null;
    return !key.endsWith('?') && Boolean(rule?.(value));
  });
  return known && Object.keys(keys).every((key) => key.endsWith('?') || Object.hasOwn(payload, key)) && Boolean(whole ? whole(payload) : true);
}

// ---------- a small world ----------
const resting = (phase) => ({ phase, since: 0, steps: 0, queue: [], todos: [], helpers: [], context: null, speed: null, plan: { on: false }, goal: null, loop: false, tidying: false, retry: null });
const CHECKS = [
  { id: 'page-opens', title: 'The page opens', state: 'ok', onClick: false },
  { id: 'page-phone', title: 'Fits a phone', state: 'look', note: 'The page is 520 points wide on a phone.', onClick: false },
  { id: 'python', title: 'Python files are readable', state: 'skipped', note: 'No Python 3.10 or newer was found.', onClick: false },
];
const TESTS = { id: 'tests', title: "Run the project's tests", state: 'skipped', note: 'Only after a click.', onClick: true };

/** One project with a finished and an old session. Everything can be overwritten. */
export function shopWorld(set = {}) {
  const at = Date.now() - 3600000;
  const base = { project: SHOP, mode: 'ask-commands', model: 'mock-coder', thinking: 'medium', created: at, updated: at, asks: 0, unread: false, background: false };
  return {
    omp: { state: 'ready', version: '19.8.14', tested: '19.8.14' },
    omlx: { state: 'ready', port: 8000, models: [
      { id: 'mock-coder', name: 'mock-coder', loaded: true, loading: false, sees: false, context: 131072, thinking: ['off', 'low', 'medium', 'high'] },
      { id: 'mock-eyes', name: 'mock-eyes', loaded: false, loading: false, sees: true, context: 32768, thinking: ['off'] }] },
    key: { saved: true },
    prefs: { mode: 'ask-commands', model: 'mock-coder', thinking: 'medium', contextCap: 131072, checksAuto: true, lastProject: SHOP, onlyMac: false, webSearch: true, helpers: 4, checkPage: true, memory: false },
    projects: [{ id: SHOP, name: 'shop', place: '~/Projects/shop', missing: false, copies: 'ok', sessions: 2, updated: at }],
    sessions: [
      { id: SESSION, name: 'Add a price page', phase: 'idle', ...base, last: { request: 3, state: 'completed', files: 2, ok: 1, look: 1, skipped: 2 } },
      { id: OLDER, name: 'Older', phase: 'asleep', ...base }],
    asks: [],
    snapshots: { [SESSION]: { items: [
      { id: 'i-1', kind: 'user', request: 3, at, text: 'Add a price page.' },
      { id: 'i-10', kind: 'step', request: 3, at: at + 1000, tool: 'edit', title: 'Adding the link', target: 'index.html', state: 'done', long: true, add: 1, del: 1, ms: 140 },
      { id: 'i-5', kind: 'answer', request: 3, at: at + 2000, text: 'The page is there.', done: true, end: 'stop' },
      { id: 'i-17', kind: 'result', request: 3, at: at + 3000, state: 'completed', summary: 'The page is there.', files: 2, ms: 41250, checks: [...CHECKS, TESTS], point: true }] } },
    changes: { 3: { changes: [{ path: 'prices.html', kind: 'added', add: 24, binary: false }, { path: 'index.html', kind: 'changed', add: 1, del: 1, binary: false }, { path: 'logo.png', kind: 'changed', binary: true }], notCovered: ['private.key'], more: false } },
    diffs: { 'index.html': { text: '--- index.html\n+++ index.html\n@@ -3 +3 @@\n-<nav>\n+<nav class="menu">\n', cut: false, binary: false } },
    points: [{ request: 3, session: SESSION, at, text: 'Add a price page.', files: 2, undo: false }],
    commands: [{ name: 'compact', about: 'Tidy the conversation', hint: '[focus]', from: 'omp' }, { name: 'skill:greeting', about: 'Writes a greeting', from: 'skill' }],
    ...set,
  };
}

const APPROVE = (tool) => [{ value: 'Approve', label: 'Approve', tone: 'allow' }, { value: `Approve ${tool} for this session`, label: `Approve ${tool} for this session`, tone: 'allow-session' }, { value: 'Deny', label: 'Deny', tone: 'deny' }];
const plain = (label, more = {}) => ({ value: label, label, tone: 'plain', ...more });
const QUESTIONS = {
  command: { kind: 'approve', title: 'Run a command', tool: 'bash', command: 'ls | wc -l', folder: '.', cut: false, options: APPROVE('bash'), start: 0 },
  edit: { kind: 'approve', title: 'Change a file', tool: 'edit', diffs: [{ path: 'index.html', text: '@@:find\n<nav>\n@@:rep\n<nav class="menu">' }], cut: false, options: APPROVE('edit'), start: 0 },
  plan: { kind: 'plan', title: 'Price page', plan: { text: '# Price page\n\n1. Add prices.html\n2. Link it', cut: false }, options: [{ ...plain('Approve and execute'), tone: 'allow' }, plain('Refine plan')], start: 0 },
  form: { kind: 'form', title: 'The agent has questions', html: '<form><p>Two short questions.</p><fieldset><legend>Which colour?</legend><label><input type="radio" name="colour" value="blue" checked> Blue</label><label><input type="radio" name="colour" value="green"> Green</label></fieldset><label>Name of the shop <input name="title" required maxlength="40"></label></form>' },
  choose: { kind: 'choose', title: 'Which colour?', options: [plain('Blue', { about: 'Calm' }), plain('Green', { about: 'Fresh' })], start: 1 },
  many: { kind: 'choose', title: 'What shall I check?', many: true, options: [plain('Links', { on: true }), plain('Pictures', { on: false }), plain('Done')], start: 0 },
  confirm: { kind: 'confirm', title: 'Go on?', message: 'This rebuilds the whole list.' },
  name: { kind: 'text', title: 'Name of the shop', hint: 'My shop' },
  secret: { kind: 'text', title: 'Password for the test server', secret: true },
  long: { kind: 'text', title: 'Text for the page', long: true, preset: 'Welcome' },
};
/** Only the watched session gets these. */
const WATCHED = new Set(['item', 'text', 'out', 'live', 'aside', 'check', 'commands']);
const BUSY = ['saving', 'working', 'waiting', 'stopping', 'wrapping', 'restoring'];

/** Skills, connected tools, rules, running servers, lessons, versions. A scene can bring its own as `gear`. */
export const shopGear = () => ({
  skills: [{ name: 'greeting', about: 'Writes a greeting', on: true, from: 'own' }, { name: 'shop-words', about: 'How this shop talks to its customers', on: true, from: 'project' }],
  servers: [{ name: 'calendar', kind: 'address', target: 'https://calendar.example.com/mcp', on: true, from: 'own' }],
  rules: { '': 'Always answer in plain words.' }, services: [{ name: 'web', folder: '~/Projects/shop', project: SHOP, state: 'running', since: Date.now() - 720000 }],
  lessons: [{ id: 'l-1', text: 'Prices are always shown with two digits after the point.' }],
  git: { state: 'ready', branch: 'main', files: 2, versions: [{ id: 'a1b2c3d', text: 'First version', at: Date.now() - 86400000 }] },
});
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export function createMockBridge(world = shopWorld(), { slow = false, fail = '', wait = 0, target = globalThis } = {}) {
  world.snapshots ??= {};
  const calls = [];
  let seq = 0;
  let lost = 0;
  let made = 0;
  let watched = null;
  let busy = 0;                                    // things that were set going and are not told yet
  let rest = [];
  const waiting = new Map();                       // question → what goes on after its answer
  const gear = () => (world.gear ??= shopGear());
  const newId = (kind) => `${kind}-${made += 1}`;

  const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  async function going(work) {
    busy += 1;
    try { await work(); } finally { busy -= 1; if (!busy) for (const done of rest.splice(0)) done(); }
  }
  /** Events come after the answer, as in Capiz. */
  const soon = (events, ms = 0) => void going(async () => { await sleep(ms); emit(events); });

  const session = (which) => world.sessions.find((entry) => entry.id === which);
  const talk = (which) => {
    const snapshot = world.snapshots[which] ??= { items: [] };
    snapshot.items ??= [];
    if (snapshot.live?.queue === undefined) snapshot.live = { ...resting(session(which)?.phase ?? 'asleep'), ...snapshot.live };
    return snapshot;
  };
  const put = (all, value) => { const i = all.findIndex((entry) => entry.id === value.id); if (i < 0) all.push(value); else all[i] = value; };
  const without = (all, fits_) => all.filter((entry) => !fits_(entry));

  // ---------- the truth ----------
  function learn(e) {
    const item = e.id && WATCHED.has(e.t) ? talk(e.session).items.find((entry) => entry.id === e.id) : null;
    switch (e.t) {
      case 'omp': case 'omlx': case 'preview': case 'point': world[e.t] = e[e.t]; break;
      case 'key': world.key = { saved: e.saved }; break;
      case 'project': put(world.projects, e.project); break;
      case 'projectGone': world.projects = without(world.projects, (p) => p.id === e.id); world.sessions = without(world.sessions, (s) => s.project === e.id); break;
      case 'session': put(world.sessions, e.session); break;
      case 'sessionGone': world.sessions = without(world.sessions, (s) => s.id === e.id); world.asks = without(world.asks, (a) => a.session === e.id); break;
      case 'ask': put(world.asks, e.ask); break;
      case 'askGone': world.asks = without(world.asks, (a) => a.id === e.id); break;
      case 'item': put(talk(e.session).items, e.item); break;
      case 'text': if (item) item.text += e.add; break;
      case 'out': if (item) item.tail = e.tail; break;
      case 'live': Object.assign(talk(e.session).live, e.set); break;
      case 'check': { const result = talk(e.session).items.findLast((entry) => entry.kind === 'result' && entry.request === e.request); if (result) put(result.checks, e.check); break; }
      default:
    }
  }
  /** Events of CODE-PLAN.md 7.4, as one batch. */
  function emit(events) {
    const all = structuredClone([].concat(events));
    for (const event of all) learn(structuredClone(event));
    const told = all.filter((event) => !WATCHED.has(event.t) || event.session === watched);
    if (!told.length) return;
    seq += 1;
    if (lost > 0) { lost -= 1; return; }
    target.__hsCode?.push({ v: 1, seq, events: told });
  }

  // ---------- a request from start to end ----------
  const change = (which, set) => { const next = { ...session(which), ...set, updated: Date.now() }; for (const [key, value] of Object.entries(next)) if (value === undefined) delete next[key]; return { t: 'session', session: next }; };
  const live = (which, set) => ({ t: 'live', session: which, set });
  const phase = (which, now, set = {}) => [change(which, { phase: now, ...set }), live(which, { phase: now })];
  const lastRequest = (which) => talk(which).items.at(-1)?.request ?? 0;

  /** Ends early when the session is no longer at work (stopped, crashed, deleted). */
  async function play(which, words, n, first) {
    const has = (word_) => new RegExp(`\\b${word_}\\b`, 'i').test(words);
    const pace = has('slowly') ? 400 : 0;
    const since = Date.now();
    const item = (value) => ({ t: 'item', session: which, item: { request: n, at: Date.now(), ...value } });
    const alive = () => ['saving', 'working', 'waiting'].includes(session(which)?.phase) && lastRequest(which) === n;
    const beat = async (...events) => { await sleep(pace); if (!alive()) throw new Error('stopped'); emit(events.flat()); };
    const tell = async (value, full) => {
      await beat(item(value));
      for (const part of full.match(/\S+\s*/g)) await beat({ t: 'text', session: which, id: value.id, add: part });
      await beat(item({ ...value, text: full, done: true, ...(value.kind === 'answer' ? { end: 'stop' } : { ms: 800 }) }));
    };
    const step = { id: newId('step'), kind: 'step', tool: 'bash', title: 'Counting the files', target: 'ls | wc -l', state: 'writing', long: false };
    await beat(first, phase(which, 'saving'));
    await beat(phase(which, 'working', { last: undefined }), live(which, { since, steps: 0, todos: [{ name: 'Page', tasks: [{ text: 'Look at the page', state: 'now' }, { text: 'Add the prices', state: 'open' }] }] }));
    await tell({ id: newId('think'), kind: 'thinking', text: '', done: false }, 'The page has no prices yet.');
    if (has('helpers')) await beat(live(which, { helpers: [{ id: 'h-1', name: 'Links', state: 'working', note: 'Reading the page' }] }));
    if (has('goal')) await beat(live(which, { goal: { objective: 'Every page has a title', state: 'active', used: 1200, budget: 50000 } }));
    await beat(item(step), live(which, { steps: 1 }));
    for (const [kind, question] of Object.entries(QUESTIONS)) {
      if (!has(kind)) continue;
      const ask = { id: newId('q'), session: which, at: Date.now(), ...structuredClone(question), ...(question.kind === 'approve' ? { item: step.id } : {}) };
      const answered = new Promise((resolve) => { waiting.set(ask.id, resolve); });
      await beat({ t: 'ask', ask }, phase(which, 'waiting', { asks: 1 }), item({ ...step, state: 'waiting' }));
      busy -= 1;                                   // `quiet` does not wait for a person
      if (!busy) for (const done of rest.splice(0)) done();
      const answer = await answered;
      busy += 1;
      if (answer?.value === 'Deny') step.state = 'refused';
      if (answer === null) throw new Error('stopped');
    }
    if (step.state !== 'refused') {
      await beat(item({ ...step, state: 'running', tail: '1' }));
      await beat({ t: 'out', session: which, id: step.id, tail: '1\n2\n' });
      step.state = 'done';
    }
    await beat(item({ ...step, ms: 120, tail: '1\n2\n' }));
    if (has('crash')) {
      emit([item({ id: newId('r'), kind: 'result', state: 'stopped', summary: '', files: 0, ms: Date.now() - since, checks: [], point: true }), ...phase(which, 'broken', { error: 'stopped_itself' })]);
      return;
    }
    const failed = has('error');
    if (failed) await beat(item({ id: newId('n'), kind: 'notice', level: 'error', code: 'model_error', text: '500 the mock model is broken' }));
    else await tell({ id: newId('a'), kind: 'answer', text: '', done: false }, 'The page now has **prices**.');
    if (has('background')) await beat(change(which, { background: true }));
    await beat(live(which, { todos: [], helpers: [] }), phase(which, 'wrapping', { background: false }));
    const result = { id: newId('r'), kind: 'result', state: failed ? 'error' : 'completed', summary: failed ? '' : 'The page now has prices.', files: failed ? 0 : 2, ms: Date.now() - since, checks: failed ? [] : CHECKS.map(({ note, ...check }) => ({ ...check, state: 'running' })), point: true };
    emit(item(result));
    for (const check of failed ? [] : CHECKS) { await sleep(pace); emit({ t: 'check', session: which, request: n, check }); }
    world.changes = { ...world.changes, [n]: failed ? { changes: [], notCovered: [], more: false } : { changes: [{ path: 'prices.html', kind: 'added', add: 24, binary: false }], notCovered: [], more: false } };
    world.points = [{ request: n, session: which, at: since, text: words.slice(0, 80), files: result.files, undo: false }, ...(world.points ?? [])];
    emit([{ t: 'restore', project: session(which).project }, ...phase(which, 'idle', { unread: which !== watched, last: { request: n, state: result.state, files: result.files, ok: failed ? 0 : 1, look: failed ? 0 : 1, skipped: failed ? 0 : 1 } })]);
  }

  // ---------- commands ----------
  const must = (condition, code = 'not_now') => { if (!condition) throw new Error(code); };
  const told = (event, answer) => { soon(event); return answer; };
  const setSession = (which, set) => { const event = change(which, set); learn(structuredClone(event)); soon(event); return event.session; };
  const setWorld = (key, value) => { world[key] = value; soon({ t: key, [key]: value }); return value; };
  const answers = {
    hello() {
      if (world.phase === 'waiting') return new Promise(() => {});
      must(world.phase !== 'failed', world.error ?? 'bad_request');
      return { v: 1, seq, omp: world.omp, omlx: world.omlx, key: world.key, prefs: world.prefs, projects: world.projects, sessions: world.sessions, asks: world.asks };
    },
    watch({ session: which }) {
      watched = which;
      if (which === null) return null;
      must(session(which));
      if (session(which).unread) setSession(which, { unread: false });
      const { items, live: now, older } = talk(which);
      return { session: session(which), items: items.slice(-200), older: Boolean(older) || items.length > 200, asks: world.asks.filter((ask) => ask.session === which), live: { ...now, phase: session(which).phase } };
    },
    items({ session: which, before, limit }) {
      const { items } = talk(which);
      const end = items.findIndex((item) => item.id === before);
      must(end >= 0);
      return { items: items.slice(Math.max(0, end - limit), end), older: end > limit };
    },
    output: ({ item }) => ({ text: world.output?.[item] ?? (item ? 'ls | wc -l\n\n1\n2\n' : 'error: cannot open the settings\n'), cut: false }),
    'prefs.set': (set) => Object.assign(world.prefs, set),
    'omp.download': () => setWorld('omp', { ...world.omp, state: 'downloading', size: 362722368, got: 0, error: undefined }),
    'omp.cancel': () => setWorld('omp', { state: 'none', tested: world.omp.tested }),
    'omp.look': () => told({ t: 'omp', omp: world.omp }, { ...world.omp, state: 'looking' }),
    'key.set': () => { soon({ t: 'omlx', omlx: world.readyOmlx ?? { ...shopWorld().omlx, ...world.omlx, state: 'ready', error: undefined } }); return world.key = { saved: true }; },
    'key.clear': () => (world.key = { saved: false }),
    // As in the app: one that was not there is looked for first, and that is told. `world.found`: what the look finds instead.
    async 'omlx.find'() {
      const found = world.found ?? world.omlx;
      if (!found.own && ['missing', 'off'].includes(world.omlx.state)) { emit([{ t: 'omlx', omlx: { state: 'searching', models: [], ...(found.other ? { other: found.other } : {}) } }]); await sleep(20); }
      return setWorld('omlx', found);
    },
    'omlx.open': () => ({ opened: world.omlx.state !== 'missing' }),
    'omlx.load': ({ model: which }) => {
      must(world.omlx.models.some((entry) => entry.id === which), 'no_model');
      const models = (set) => world.omlx.models.map((entry) => (entry.id === which ? { ...entry, ...set } : entry));
      soon({ t: 'omlx', omlx: { ...world.omlx, state: 'ready', models: models({ loaded: true, loading: false }) } });
      return world.omlx = { ...world.omlx, state: 'loading', models: models({ loading: true }) };
    },
    'project.add': () => { const project = { id: newId('project'), name: 'My new project', place: '~/Projects/my-new-project', missing: false, copies: 'ok', sessions: 0, updated: Date.now() }; world.projects.push(project); return told({ t: 'project', project }, project); },
    'project.remove': ({ project }) => told({ t: 'projectGone', id: project }, { removed: true }),
    'session.new': ({ project, name }) => {
      must(world.projects.some((entry) => entry.id === project));
      const at = Date.now();
      const next = { id: `00000000-0000-4000-8000-${String(made += 1).padStart(12, '0')}`, project, name: name ?? 'New session', phase: 'asleep', mode: world.prefs.mode, model: world.prefs.model, thinking: world.prefs.thinking, created: at, updated: at, asks: 0, unread: false, background: false };
      world.sessions.unshift(next);
      return told({ t: 'session', session: next }, next);
    },
    'session.rename': ({ session: which, name }) => setSession(which, { name }),
    'session.delete': ({ session: which }) => told({ t: 'sessionGone', id: which }, { removed: true }),
    'session.warm': ({ session: which }) => { if (session(which).phase === 'asleep') { soon(phase(which, 'idle')); return { ...session(which), phase: 'starting' }; } return session(which); },
    'session.retry': ({ session: which }) => { must(session(which).phase === 'broken'); soon(phase(which, 'idle', { error: undefined })); return { ...session(which), phase: 'starting' }; },
    send({ session: which, text: words, when, images, point: part }) {
      const here = session(which);
      const project = world.projects.find((entry) => entry.id === here.project);
      must(world.omp.state === 'ready', 'no_omp'); must(world.omlx.state !== 'needs-key', 'needs_key'); must(world.omlx.state !== 'bad-key', 'bad_key'); must(!project?.missing, 'folder_gone');
      must(world.omlx.models.some((entry) => entry.id === here.model), 'no_model');
      must(!['stopping', 'restoring'].includes(here.phase));
      must(!world.sessions.some((entry) => entry.id !== which && entry.project === here.project && BUSY.includes(entry.phase)), 'other_running');
      const running = ['working', 'waiting'].includes(here.phase);
      const n = running ? lastRequest(which) : Math.max(0, ...Object.values(world.snapshots).flatMap((snapshot) => (snapshot.items ?? []).map((entry) => entry.request))) + 1;
      const item = { id: newId('u'), kind: 'user', request: n, at: Date.now(), text: words, ...(images ? { images: images.length } : {}), ...(part ? { point: part } : {}) };
      const event = { t: 'item', session: which, item };
      if (running && when === 'after') soon(live(which, { queue: [...talk(which).live.queue, { id: newId('w'), text: words, when }] }));
      else if (running) soon(event);
      else void going(() => play(which, words, n, event).catch((error) => { if (error.message !== 'stopped') throw error; }));
      // The number is taken at once, so that two messages in a row do not become the same request.
      if (!running) { learn(structuredClone(event)); learn(change(which, { phase: 'saving' })); }
      return { item: item.id };
    },
    stop({ session: which }) {
      must(['starting', 'saving', 'working', 'waiting'].includes(session(which).phase));
      const { live: now } = talk(which);
      const queue = now.queue.map(({ text: words, when }) => ({ text: words, when }));
      const open = world.asks.filter((ask) => ask.session === which);
      const n = lastRequest(which);
      learn(change(which, { phase: 'stopping' }));
      soon([...open.map((ask) => ({ t: 'askGone', session: which, id: ask.id, why: 'stopped' })), live(which, { queue: [], helpers: [], todos: [] }),
        { t: 'item', session: which, item: { id: newId('r'), kind: 'result', request: n, at: Date.now(), state: 'stopped', summary: '', files: 0, ms: 900, checks: [], point: true } }, ...phase(which, 'idle', { asks: 0 })]);
      for (const ask of open) { waiting.get(ask.id)?.(null); waiting.delete(ask.id); }
      return { waiting: queue };
    },
    'queue.remove'({ session: which, id: entry }) {
      const { queue } = talk(which).live;
      const gone = queue.find((one_) => one_.id === entry);
      if (!gone) return { removed: false };
      return told(live(which, { queue: without(queue, (one_) => one_ === gone) }), { removed: true, waiting: { text: gone.text, when: gone.when } });
    },
    answer({ session: which, ask: asked, ...answer }) {
      const ask = world.asks.find((entry) => entry.id === asked && entry.session === which);
      must(ask, 'ask_gone');
      const key = { confirm: 'yes', form: 'data' }[ask.kind] ?? 'value';
      must(answer.cancel || Object.hasOwn(answer, key), 'bad_request');
      if (ask.options && !answer.cancel) must(ask.options.some((option) => option.value === answer.value), 'bad_request');
      world.asks = without(world.asks, (entry) => entry === ask);
      soon([{ t: 'askGone', session: which, id: asked, why: 'answered' }, ...phase(which, 'working', { asks: world.asks.filter((entry) => entry.session === which).length })]);
      setTimeout(() => { waiting.get(asked)?.(answer); waiting.delete(asked); }, 1);
      return { sent: true };
    },
    'mode.set': ({ session: which, mode: next }) => setSession(which, { mode: next }),
    'model.set': ({ session: which, model: next, thinking }) => { must(world.omlx.models.some((entry) => entry.id === next), 'no_model'); return setSession(which, { model: next, ...(thinking ? { thinking } : {}) }); },
    'plan.set': ({ session: which, on }) => told(live(which, { plan: { on } }), session(which)),
    'goal.set'({ session: which, action, objective, budget }) {
      const now = talk(which).live.goal;
      must(action === 'create' || now);
      const goal = action === 'drop' ? null : action === 'create' ? { objective, state: 'active', used: 0, ...(budget ? { budget } : {}) } : { ...now, state: action === 'pause' ? 'paused' : 'active' };
      return told(live(which, { goal }), session(which));
    },
    compact: ({ session: which }) => { soon(live(which, { tidying: true })); soon(live(which, { tidying: false }), 5); return { started: true }; },
    aside({ session: which }) {
      const asked = newId('b');
      soon({ t: 'aside', session: which, id: asked, add: 'It opens ' });
      soon({ t: 'aside', session: which, id: asked, add: 'the list.', done: true }, 5);
      return { id: asked };
    },
    'aside.stop': () => ({}),
    'helper.stop': ({ session: which, helper }) => told(live(which, { helpers: talk(which).live.helpers.map((entry) => (entry.id === helper ? { ...entry, state: 'stopped' } : entry)) }), { sent: true }),
    'helper.tell': () => ({ sent: true }),
    commands: () => ({ commands: world.commands ?? [] }),
    changes: ({ request: n }) => { const known = world.changes?.[n] ?? { changes: [], notCovered: [], more: false }; return { files: known.changes.length, ...known }; },
    diff: ({ path: file }) => world.diffs?.[file] ?? { text: '', cut: false, binary: true },
    'restore.list': () => ({ points: world.points ?? [] }),
    'restore.look'({ request: n }) {
      const { back, yours, files = back.length } = world.look ?? { back: world.changes?.[n]?.changes ?? [], yours: ['notes.txt'] };
      return { back, files, yours };
    },
    'restore.go'({ project, request: n, replaceYours }) {
      const undo = Math.max(n, ...(world.points ?? []).map((entry) => entry.request)) + 1;
      const events = [];
      for (const { id: which } of world.sessions.filter((entry) => entry.project === project)) {
        const { items } = talk(which);
        for (const item of items) if (item.request >= n && !item.gone) events.push({ t: 'item', session: which, item: { ...item, gone: true } });
        const first = items.find((item) => item.request === n && item.kind === 'user');
        if (first) events.push({ t: 'draft', session: which, text: first.text });
      }
      world.points = [{ request: undo, session: watched ?? world.sessions[0]?.id, at: Date.now(), text: 'Before going back', files: 2, undo: true, to: n }, ...(world.points ?? [])];
      return told([...events, { t: 'restore', project }], { undo, kept: replaceYours ? [] : ['notes.txt'] });
    },
    'checks.run'({ session: which, ids }) {
      const result = talk(which).items.findLast((entry) => entry.kind === 'result');
      must(result);
      const checks = result.checks.filter((check) => (ids ? ids.includes(check.id) : !check.onClick));
      soon(checks.map((check) => ({ t: 'check', session: which, request: result.request, check: check.onClick ? { ...check, state: 'ok', note: undefined } : check })), 5);
      return { checks: checks.map(({ note, ...check }) => ({ ...check, state: 'running' })) };
    },
    'preview.find': () => world.find ?? { pages: ['index.html', 'prices.html'], ports: [{ port: 5173, name: 'node' }], apps: [] },
    'preview.open': ({ path: file, port: number_ }) => {
      const preview = { state: 'opening', ...(file ? { path: file } : { port: number_ }), size: world.preview?.size ?? 'mac', point: false };
      soon({ t: 'preview', preview: world.openPreview ?? { ...preview, state: 'open', title: 'Prices' } });
      return world.preview = preview;
    },
    'preview.place': () => ({}),
    'preview.set': ({ size, point: on }) => { must(world.preview && world.preview.state !== 'closed'); return setWorld('preview', { ...world.preview, ...(size ? { size } : {}), ...(on === undefined ? {} : { point: on }) }); },
    'preview.close': () => { setWorld('preview', { state: 'closed', size: world.preview?.size ?? 'mac', point: false }); return {}; },
    show: () => ({}),
    open: () => ({ opened: true }),
    'project.trust': ({ project, use }) => { const next = { ...world.projects.find((entry) => entry.id === project), trust: use ? 'yes' : 'no' }; learn({ t: 'project', project: next }); return next; },
    abilities: ({ project }) => { const { trust, brings } = world.projects.find((entry) => entry.id === project) ?? {}; return { skills: gear().skills.filter((entry) => project || entry.from === 'own'), servers: gear().servers.filter((entry) => project || entry.from === 'own'), ...(trust ? { trust, brings } : {}) }; },
    'skill.set': ({ name: which, on }) => { must(gear().skills.some((entry) => entry.name === which)); gear().skills = gear().skills.map((entry) => (entry.name === which ? { ...entry, on } : entry)); return told({ t: 'abilities' }, {}); },
    'server.add': ({ name: which, kind, target, args }) => { must(!gear().servers.some((entry) => entry.name === which), 'name_taken'); gear().servers.push({ name: which, kind, target, ...(args ? { args } : {}), on: true, from: 'own' }); return told({ t: 'abilities' }, {}); },
    'server.set': ({ name: which, on }) => { gear().servers = gear().servers.map((entry) => (entry.name === which ? { ...entry, on } : entry)); return told({ t: 'abilities' }, {}); },
    'server.remove': ({ name: which }) => { gear().servers = without(gear().servers, (entry) => entry.name === which); return told({ t: 'abilities' }, {}); },
    rules: ({ project = '' }) => ({ text: gear().rules[project] ?? '', exists: Boolean(gear().rules[project]), place: project ? '~/Projects/shop/.omp/RULES.md' : 'For all projects' }),
    'rules.set': ({ project = '', text: words }) => { gear().rules[project] = words; return told({ t: 'abilities' }, answers.rules({ project: project || undefined })); },
    services: () => ({ services: gear().services }),
    'services.stop': ({ name: which, folder }) => { gear().services = without(gear().services, (entry) => entry.name === which && entry.folder === folder); return told({ t: 'abilities' }, { stopped: true }); },
    find: ({ text: words }) => {
      const hits = world.sessions.flatMap(({ id: which }) => (world.snapshots[which]?.items ?? []).filter((item) => ['user', 'answer'].includes(item.kind) && item.text?.toLowerCase().includes(words.toLowerCase()))
        .map((item) => ({ session: which, item: item.id, request: item.request, at: item.at, text: item.text.slice(0, 200) })));
      return { hits: hits.slice(0, 60), more: hits.length > 60 };
    },
    git: () => gear().git,
    'git.begin': ({ text: words = 'First version' }) => (gear().git = { state: 'ready', branch: 'main', files: 0, versions: [{ id: 'a1b2c3d', text: words, at: Date.now() }] }),
    'git.save': ({ text: words }) => { const { git } = gear(); must(git.state === 'ready'); return gear().git = { ...git, files: 0, versions: [{ id: newId('v'), text: words, at: Date.now() }, ...git.versions] }; },
    memory: () => ({ entries: gear().lessons }),
    'memory.remove': ({ id: which }) => { gear().lessons = without(gear().lessons, (entry) => entry.id === which); return { removed: true }; },
    picture: () => ({ mime: 'image/png', base64: PIXEL }),
    pick: () => ({ files: [{ path: '/Users/me/Pictures/logo.png', name: 'logo.png', size: 20480, image: true }] }),
  };

  async function call(command, payload = {}) {
    calls.push({ command, payload });
    if (!accepts(command, payload)) throw new Error('bad_request');
    const name = command.slice(5);
    const always = name === 'hello' || name === 'watch';
    if (slow && !always) return new Promise(() => {});
    if (wait) await sleep(wait);
    if (fail && !always) throw new Error(fail);
    if (payload.session && name !== 'watch') must(session(payload.session));
    return structuredClone(await answers[name](structuredClone(payload)));
  }

  return {
    call, calls, emit, target, world,
    get watched() { return watched; },
    get seq() { return seq; },
    lose(n = 1) { lost += n; },
    /** Resolves when nothing is under way any more, except questions that wait for a person. */
    quiet: async () => { if (busy) await new Promise((resolve) => { rest.push(resolve); }); },
  };
}
