// F0a: router state machine (BUILD-PLAN §4.1): refuse during startup, back stack, superseded navigations,
// unknown pages, tab changes on the same page, returning to chat. Also: the rows of the sidebar's project list, and a
// start without Hermes that offers the Code page or goes there (CODE-PLAN.md 6.7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const { createRouterCore, projectRows } = await import(new URL('studio/shell.mjs', WEB).href);
const registry = await import(new URL('studio/registry.mjs', WEB).href);

function harness({ ready = true, delays = {} } = {}) {
  const log = [];
  let open = ready;
  const core = createRouterCore({
    canOpen: () => open,
    known: (id) => Boolean(registry.pageEntry(id)),
    openPage: async (id, opts) => {
      log.push(['open', id, opts.tab ?? null, opts.reason]);
      if (delays[id]) await new Promise((resolve) => setTimeout(resolve, delays[id]));
      if (id === 'memory') return { ready: false, error: 'ready_timeout' };
      return { ready: true, tab: opts.tab ?? null };
    },
    leavePage: (id) => log.push(['leave', id]),
    showChat: () => log.push(['chat']),
    hideChat: () => log.push(['hideChat']),
  });
  return { core, log, setOpen: (v) => { open = v; } };
}

test('starts on chat; going to chat again is a no-op', async () => {
  const { core, log } = harness();
  assert.deepEqual(core.current(), { page: 'chat', tab: null, params: {}, ready: true });
  await core.go('chat');
  assert.deepEqual(log, []);
});

test('refuses pages during startup / onboarding without changing state', async () => {
  const { core, log, setOpen } = harness({ ready: false });
  const result = await core.go('skills');
  assert.equal(result.error, 'startup');
  assert.equal(result.ready, false);
  assert.equal(result.page, 'chat');
  assert.equal(core.current().page, 'chat');
  assert.deepEqual(log, []);
  setOpen(true);
  const ok = await core.go('skills');
  assert.equal(ok.page, 'skills');
  assert.equal(ok.ready, true);
  assert.deepEqual(log, [['hideChat'], ['open', 'skills', null, 'go']]);
});

test('unknown pages are refused', async () => {
  const { core } = harness();
  const result = await core.go('nope');
  assert.equal(result.error, 'unknown_page');
  assert.equal(core.current().page, 'chat');
});

test('back walks the stack, then returns to chat', async () => {
  const { core, log } = harness();
  await core.go('skills');
  await core.go('market', { tab: 'installed' });
  await core.go('kanban');
  assert.deepEqual(core.history().map((e) => e.page), ['chat', 'skills', 'market']);
  let state = await core.back();
  assert.equal(state.page, 'market');
  assert.equal(state.tab, 'installed');
  state = await core.back();
  assert.equal(state.page, 'skills');
  state = await core.back();
  assert.equal(state.page, 'chat');
  state = await core.back();
  assert.equal(state.page, 'chat');
  assert.ok(log.some((entry) => entry[0] === 'open' && entry[3] === 'back'));
  // Back navigations do not push onto the stack.
  assert.deepEqual(core.history(), []);
});

test('returning to chat hides the page and remembers it for back', async () => {
  const { core, log } = harness();
  await core.go('routines');
  log.length = 0;
  const state = await core.go('chat');
  assert.equal(state.page, 'chat');
  assert.deepEqual(log, [['leave', 'routines'], ['chat']]);
  const back = await core.back();
  assert.equal(back.page, 'routines');
});

test('only a second choice in the sidebar says "again"; a command or a notice for the open page does not', async () => {
  const told = [];
  const core = createRouterCore({ known: () => true, openPage: async (id, { reason, again }) => { told.push([reason, again]); return { ready: true }; } });
  await core.go('code', { reason: 'nav' });
  await core.go('code', { reason: 'command' });
  await core.go('code', { reason: 'nav' });
  assert.deepEqual(told, [['nav', false], ['tab', false], ['tab', true]]);
});

test('a tab change on the same page keeps history clean and passes the tab', async () => {
  const { core, log } = harness();
  await core.go('market');
  await core.go('market', { tab: 'installed' });
  assert.deepEqual(core.history().map((e) => e.page), ['chat']);
  assert.deepEqual(log.at(-1), ['open', 'market', 'installed', 'tab']);
  assert.equal(core.current().tab, 'installed');
  // No tab given on the same page keeps the current tab.
  await core.go('market');
  assert.equal(core.current().tab, 'installed');
  core.noteTab('market', 'discover');
  assert.equal(core.current().tab, 'discover');
  core.noteTab('skills', 'hub');
  assert.equal(core.current().tab, 'discover');
});

test('a newer navigation supersedes a slow one', async () => {
  const { core } = harness({ delays: { inbox: 40 } });
  const slow = core.go('inbox');
  const fast = await core.go('agents');
  const slowResult = await slow;
  assert.equal(fast.page, 'agents');
  assert.equal(slowResult.page, 'agents');
  assert.equal(core.current().page, 'agents');
});

test('ready=false is reported (page did not settle in time)', async () => {
  const { core } = harness();
  const state = await core.go('memory');
  assert.equal(state.ready, false);
  assert.equal(state.error, 'ready_timeout');
});

test('onChange sees every transition; replace skips history', async () => {
  const { core } = harness();
  const seen = [];
  const off = core.onChange((state, previous) => seen.push(`${previous.page}>${state.page}:${state.ready}`));
  await core.go('tools', { replace: true });
  await core.go('chat');
  off();
  await core.go('library');
  assert.deepEqual(seen, ['chat>tools:false', 'chat>tools:true', 'tools>chat:true']);
  assert.deepEqual(core.history().map((e) => e.page), ['tools', 'chat']);
});

test('registry: the sections first, then the pages of the sidebar in its order; ⌘1 to ⌘9; dev pages separate', () => {
  assert.deepEqual(registry.NAV_ITEMS.map((i) => i.id), ['chat', 'local-chat', 'code', 'inbox', 'routines', 'agents', 'kanban', 'library', 'connections', 'skills', 'tools', 'memory', 'market', 'local-models', 'system', 'pages', 'models']);
  assert.deepEqual(registry.NAV_ITEMS.filter((i) => i.shortcut).map((i) => [i.shortcut, i.id]), [[1, 'chat'], [2, 'local-chat'], [3, 'code'], [4, 'inbox'], [5, 'routines'], [6, 'agents'], [7, 'kanban'], [8, 'library'], [9, 'pages']]);
  assert.deepEqual(registry.NAV_ITEMS.filter((i) => i.group === 'section').map((i) => i.id), registry.SECTIONS.map((section) => section.page));
  assert.deepEqual(registry.DEV_PAGES.map((p) => p.id), ['_kit', '_host']);
  assert.equal(registry.pageEntry('_kit').module, './pages/_kit/index.mjs');
  assert.equal(registry.pageEntry('zzz'), null);
});

// ---------- the sidebar's project list ----------
const session = (id, project, extra = {}) => ({ id, project, name: id, phase: 'idle', asks: 0, unread: false, updated: 1, ...extra });
const shape = (rows) => rows.map((row) => `${row.id}${row.open ? '+' : ''}${row.current ? '*' : ''}${row.mark ? `:${row.mark}` : ''}`);

test('project list: unfolded projects show their sessions, newest first; the current ones are marked', () => {
  const data = {
    projects: [{ id: 'shop', name: 'Shop', missing: false }, { id: 'site', name: 'Site', missing: true }, { id: 'new', name: 'New', missing: false }],
    sessions: [session('old', 'shop'), session('late', 'shop', { updated: 9 }), session('page', 'site')],
    current: { session: 'late' },
  };
  assert.deepEqual(shape(projectRows(data)), ['shop*', 'site', 'new']);
  const rows = projectRows(data, { unfolded: new Set(['shop', 'new']) });
  assert.deepEqual(shape(rows), ['shop+*', 'late*', 'old', 'site', 'new'], 'a project without sessions has nothing to unfold');
  assert.deepEqual(rows.filter((row) => row.kind === 'project').map((row) => [row.count, row.missing]), [[2, false], [1, true], [0, false]]);
  assert.deepEqual(shape(projectRows({ ...data, current: { project: 'site' } })), ['shop', 'site*', 'new']);
  assert.deepEqual(projectRows(), []);
});

test('project list: a waiting question outranks work, work outranks news; a folded project carries the mark', () => {
  const data = {
    projects: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
    sessions: [session('a1', 'a', { phase: 'working' }), session('a2', 'a', { phase: 'waiting', asks: 1 }), session('b1', 'b', { phase: 'wrapping' }), session('b2', 'b', { unread: true }), session('c1', 'c', { unread: true, phase: 'broken' })],
  };
  assert.deepEqual(shape(projectRows(data)), ['a:waiting', 'b:busy', 'c:unread']);
  assert.deepEqual(shape(projectRows(data, { unfolded: new Set(['a']) })), ['a+', 'a1:busy', 'a2:waiting', 'b:busy', 'c:unread']);
});

test('project list: a search finds projects and sessions and unfolds only what a session matched', () => {
  const data = { projects: [{ id: 'a', name: 'Expense tracker' }, { id: 'b', name: 'Recipes' }], sessions: [session('Budget', 'a'), session('track the oven', 'b'), session('Photos', 'b')] };
  assert.deepEqual(shape(projectRows(data, { query: ' TRACK ' })), ['a', 'b+', 'track the oven']);
  assert.deepEqual(projectRows(data, { query: 'nothing like it' }), []);
});

// ---------- a start without Hermes ----------
/** The functions as they stand in sidepanel.js, with a page around them. */
function start({ was = '', connected = false, setUp = true, settingUp = false } = {}) {
  const source = readFileSync(new URL('sidepanel.js', WEB), 'utf8');
  const from = source.indexOf('function studioDeferConnect()');
  const part = source.slice(from, source.indexOf('function studioPagesAvailable()', from));
  const log = [];
  const buttons = [];
  const createElement = () => { const button = { style: {}, addEventListener: (type, fn) => { button[type] = fn; } }; buttons.push(button); return button; };
  const window = new EventTarget();
  Object.assign(window, { Capiz: { command: (name, payload) => log.push(`${name} ${payload.page}`) } });
  const page = new Function('globalThis', 'document', 'els', 'isConnected', 'onboardingCompleted', 'onboardingFlow', 'renderConnectDialog', 'renderStartupReadiness', 'studioWhenShellSettled', 'studioText', 'setTimeout', 'was', `
    let connectDeferred = false, connectDialogDismissed = false, studioPageWasLast = was, studioPageOpening = false, studioOpenPageButtons = null;
    const STUDIO_FREE_PAGES = ['code', 'local-chat'];
    ${part}
    return { settle: studioSettleStart, button: renderStudioOpenPageButtons, get deferred() { return connectDeferred && connectDialogDismissed; }, get opening() { return studioPageOpening; } };`)(
    window, { createElement }, { startupActions: { append: () => {} } }, () => connected, setUp, { isOpen: settingUp },
    () => log.push('dialog'), () => log.push('render'), (fn) => fn(), (key, text) => text, () => {}, was);
  return { page, log, buttons, window };
}
const stopped = { ready: false, visible: true, phase: 'error' };

test('a start without Hermes goes to Code or Chat by itself only when that was the page shown last', () => {
  const chat = start({ was: 'local-chat' });
  chat.page.settle(stopped);
  assert.deepEqual([chat.page.deferred, chat.log], [true, ['dialog', 'open-page local-chat']]);
  const last = start({ was: 'code' });
  last.page.settle(stopped);
  assert.equal(last.page.deferred, true);
  assert.equal(last.page.opening, true, 'the chat is not shown on the way');
  assert.deepEqual(last.log, ['dialog', 'open-page code']);
  last.window.dispatchEvent(new Event('hs:page-changed'));
  assert.equal(last.page.opening, false);
  last.page.settle(stopped);
  assert.deepEqual(last.log, ['dialog', 'open-page code', 'render'], 'once per start');
  for (const other of [{}, { was: 'code', connected: true }, { was: 'code', setUp: false }, { was: 'local-chat', settingUp: true }, { was: null }]) {
    const { page, log } = start(other);
    page.settle(stopped);
    assert.deepEqual([page.deferred, page.opening, log], [false, false, []], JSON.stringify(other));
  }
  const ready = start({ was: 'code' });
  ready.page.settle({ ready: true, visible: false, phase: 'ready' });
  ready.page.settle(stopped);
  assert.deepEqual(ready.log, [], 'Hermes was there first: a later loss of the connection moves nobody');
});

test('the start screen offers "Open Code" and "Open Chat" when Hermes is missing; it goes on like "Connect later"', () => {
  const { page, buttons, log } = start();
  const shown = (view) => { page.button(view); assert.equal(buttons.length, 2); assert.equal(buttons[0].hidden, buttons[1].hidden); return !buttons[0].hidden; };
  assert.equal(shown({ visible: true, phase: 'gateway' }), false);
  assert.equal(shown({ visible: true, phase: 'setup-needed' }), true);
  assert.equal(shown({ visible: false, phase: 'error' }), false);
  assert.equal(shown(stopped), true);
  assert.deepEqual(buttons.map((button) => button.textContent), ['Open Code', 'Open Chat']);
  buttons[1].click();
  assert.deepEqual(log.splice(0), ['dialog', 'render', 'open-page local-chat']);
  buttons[0].click();
  assert.equal(page.deferred, true);
  assert.deepEqual(log, ['dialog', 'render', 'open-page code']);
});
