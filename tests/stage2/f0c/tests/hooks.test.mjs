// F0c: runs the real Stage 2 chat-core hooks from sidepanel.js (window.__hsApp additions and the hs:* events) in a vm
// sandbox with stubbed chat internals. Run: node --test tests/stage2/f0c/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, extractConstLine, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { rowHoldsSteer } from '../../../../Capiz/Web/lib/steer-ledger.mjs';

const SRC = readSidepanel();
// Objects made inside the vm sandbox have that realm's prototypes; compare plain copies.
const plain = (value) => JSON.parse(JSON.stringify(value));
const FUNCS = [
  'studioText', 'studioActiveProfileName', 'studioProfileNames', 'studioServesProfile', 'studioNoteActiveProfile',
  'studioPromptPendingDetail', 'studioEmitPromptPending', 'studioToast', 'studioCloseFloatingPanels',
  'studioPagesAvailable', 'studioShowChatIfPageOpen', 'studioPlaceComposerDraft', 'studioNewChatWith',
  'studioOpenSessionWith',
  // integ-native (Stage 2 integration): newChat({draft}) remembers the seeded draft for its chat.
  'studioNoteSeededDraft',
];
const CODE = `
let settings = { sessionId: 'chat-1', activeProfile: '' };
let availableProfiles = [];
let availableSessions = [];
let activeDashboardWsConnection = null;
let studioLastProfile = null;
let studioLastPromptPending = null;
let studioPromptPendingNow = { total: 0, sessionId: '', title: '' };
let studioToastSerial = 0;
let studioSeededDraft = null;
${extractConstLine(SRC, 'STUDIO_TOAST_TONES')}
${extractConstLine(SRC, 'STUDIO_TOAST_DURATIONS')}
${extractFunctions(SRC, FUNCS)}
globalThis.__api = {
  get: (k) => eval(k),
  set: (k, v) => { eval(k + ' = v'); },
  ${FUNCS.join(', ')},
};
`;

class FakeElement {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { cssText: '', margin: '' };
    this.hidden = false;
    this.textContent = '';
    this.value = '';
    this.className = '';
    this.parentElement = null;
  }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  click() { this.listeners.get('click')?.(); }
  focus() { this.focused = true; }
  setSelectionRange(a, b) { this.selection = [a, b]; }
  querySelector(selector) {
    const cls = selector.startsWith('.') ? selector.slice(1) : '';
    const walk = (node) => {
      for (const child of node.children) {
        if (cls && child.className === cls) return child;
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
  }
}

function sandbox({ connected = true, botMode = false, blocksNavigation = false, safeProfile = 'bumble', served = ['default', 'bumble'],
  switchResult = true, applyResult = true, draftResult = { id: 'draft-1' }, pageOpen = false } = {}) {
  const log = { events: [], toasts: [], calls: [], persisted: 0, status: [] };
  const toastColumn = new FakeElement('div');
  const toastDetail = new FakeElement('span');
  toastColumn.append(toastDetail);
  const operationToast = new FakeElement('section');
  operationToast.hidden = true;
  operationToast.append(toastColumn);
  const els = {
    input: new FakeElement('textarea'),
    operationToast,
    operationToastDetail: toastDetail,
    newSessionButton: { click: () => log.calls.push(['newSessionButton.click']) },
    contextScopeMenu: Object.assign(new FakeElement('div'), { hidden: false }),
  };
  const ctx = {
    console: { ...console, warn() {}, info() {} },
    Object, Array, String, Number, Boolean, Math, Set, Map, Promise, JSON, Error,
    IS_CAPIZ: true,
    els,
    rowHoldsSteer,
    document: {
      createElement: (tag) => new FakeElement(tag),
      documentElement: { dataset: {}, classList: { contains: (name) => name === 'hs-page-open' && pageOpen } },
    },
    t: (key) => (key === 'studio.chat.finishReplyFirst' ? 'Translated finish' : key),
    safeActiveProfile: () => ctx.__safeProfile,
    studioGateway: () => ({ profiles: served, activeProfile: 'bumble' }),
    studioCurrentSessionTitle: () => ctx.__title,
    studioProductName: () => 'Capiz',
    emitStudioEvent: (name, detail) => log.events.push({ name, detail }),
    showOperationToast: (options) => { log.toasts.push(options); operationToast.hidden = false; },
    hideOperationToast: () => { log.calls.push(['hideOperationToast']); operationToast.hidden = true; },
    closeFloatingPanels: () => log.calls.push(['closeFloatingPanels']),
    setQuickCommandMenuOpen: (open) => log.calls.push(['setQuickCommandMenuOpen', open]),
    closeProfileSwitchMenu: () => log.calls.push(['closeProfileSwitchMenu']),
    closeRoomPopover: () => { throw new Error('not in this build'); },
    renderContextScopeControls: () => log.calls.push(['renderContextScopeControls']),
    studioGoToPage: async (page) => { log.calls.push(['studioGoToPage', page]); return { page, ready: true }; },
    isConnected: () => connected,
    isBotModeEngaged: () => botMode,
    openBotModeLeaveDialog: () => log.calls.push(['openBotModeLeaveDialog']),
    localTurnBlocksNavigation: () => blocksNavigation,
    completeRegularProfileSwitch: async (profile, options) => { log.calls.push(['completeRegularProfileSwitch', profile, options]); if (switchResult) ctx.__safeProfile = profile; return switchResult; },
    applySelectedProfile: async (profile, options) => { log.calls.push(['applySelectedProfile', profile, options]); if (applyResult) ctx.__safeProfile = profile; return applyResult; },
    persistBrowserIntroSeen: async () => log.calls.push(['persistBrowserIntroSeen']),
    beginHermesBrowserDraft: async () => { log.calls.push(['beginHermesBrowserDraft']); return draftResult; },
    loadSessions: async (options) => { log.calls.push(['loadSessions', options]); return { ok: true }; },
    setStatus: (...args) => log.status.push(args),
    persistCurrentComposerDraft: () => { log.persisted += 1; },
    renderContextWindow() {}, renderSkillSuggestions() {}, updateComposerBusyState() {}, syncComposerFrame() {},
    studioFocusComposer: () => log.calls.push(['studioFocusComposer']),
    openHermesSession: async (session) => { log.calls.push(['openHermesSession', session]); return true; },
    __safeProfile: safeProfile,
    __title: 'Morning briefing',
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log, els };
}

test('getState profile: safeActiveProfile, else the launch profile', () => {
  const { api, ctx } = sandbox({ safeProfile: 'bumble' });
  assert.equal(api.studioActiveProfileName(), 'bumble');
  ctx.__safeProfile = '';
  assert.equal(api.studioActiveProfileName(), 'default');
});

test('getState profiles: roster names (deduplicated), else the served profiles', () => {
  const { api } = sandbox({ served: ['default', 'bumble'] });
  assert.deepEqual(plain(api.studioProfileNames()), ['default', 'bumble']);
  api.set('availableProfiles', [{ name: 'bumble' }, { name: 'default' }, { name: 'bumble' }, { name: '' }]);
  assert.deepEqual(plain(api.studioProfileNames()), ['bumble', 'default']);
  assert.equal(api.studioServesProfile('bumble'), true);
  assert.equal(api.studioServesProfile('ghost'), false);
  assert.equal(api.studioServesProfile(''), false);
});

test('hs:profile-changed: first reading is silent, then one event per change', () => {
  const { api, ctx, log } = sandbox({ safeProfile: 'bumble' });
  api.studioNoteActiveProfile();
  api.studioNoteActiveProfile();
  assert.equal(log.events.length, 0);
  ctx.__safeProfile = 'default';
  api.studioNoteActiveProfile();
  api.studioNoteActiveProfile();
  assert.deepEqual(plain(log.events), [{ name: 'hs:profile-changed', detail: { profile: 'default' } }]);
  ctx.__safeProfile = ''; // '' means the launch profile: no change from 'default'
  api.studioNoteActiveProfile();
  assert.equal(log.events.length, 1);
});

test('hs:prompt-pending: no event for nothing waiting at start; one per change; ticks are deduplicated', () => {
  const { api, ctx, log } = sandbox();
  api.studioEmitPromptPending({ total: 0, visible: [] });
  assert.equal(log.events.length, 0);
  const approval = { id: 'a1', kind: 'approval', sessionId: 'live-1' };
  api.studioEmitPromptPending({ total: 1, visible: [approval] });
  api.studioEmitPromptPending({ total: 1, visible: [approval] }); // the controller's 1 s tick
  assert.deepEqual(plain(log.events), [{ name: 'hs:prompt-pending', detail: { total: 1, sessionId: 'chat-1', title: 'Morning briefing' } }]);
  ctx.__title = 'Renamed chat';
  api.studioEmitPromptPending({ total: 1, visible: [approval] });
  assert.equal(log.events.at(-1).detail.title, 'Renamed chat');
  // A prompt for a chat that is not open: counted, but it has no card here.
  api.studioEmitPromptPending({ total: 2, visible: [], hiddenCount: 2 });
  assert.deepEqual(plain(log.events.at(-1).detail), { total: 2, sessionId: '', title: '' });
  api.studioEmitPromptPending({ total: 0, visible: [] });
  assert.deepEqual(plain(log.events.at(-1).detail), { total: 0, sessionId: '', title: '' });
  assert.equal(log.events.length, 4);
  assert.deepEqual(plain({ ...api.get('studioPromptPendingNow') }), { total: 0, sessionId: '', title: '' });
});

test('hs:prompt-pending: a prompt already waiting at the first reading is announced', () => {
  const { api, log } = sandbox();
  api.studioEmitPromptPending({ total: 1, visible: [{ id: 'c1', kind: 'clarify' }] });
  assert.equal(log.events.length, 1);
  assert.equal(log.events[0].detail.total, 1);
});

test('toast: kinds, default durations, explicit duration', () => {
  const { api, log } = sandbox();
  api.studioToast({ kind: 'success', title: 'Installed' });
  api.studioToast({ kind: 'warning', title: 'Careful', detail: 'd' });
  api.studioToast({ kind: 'error', title: 'Failed' });
  api.studioToast({ kind: 'info', title: 'Hi', duration: 1500 });
  api.studioToast({ kind: 'odd' });
  // integ-fix: kind 'info' has its own tone now (info glyph instead of the ok check).
  assert.deepEqual(plain(log.toasts.map((t) => [t.kind, t.duration])), [['ok', 4000], ['warn', 8000], ['error', 0], ['info', 1500], ['ok', 4000]]);
  assert.equal(log.toasts[4].title, 'Capiz');
});

test('toast: errors are announced assertively; the action button runs once and closes the toast', () => {
  const { api, log, els } = sandbox();
  let ran = 0;
  api.studioToast({ kind: 'error', title: 'Failed', action: { label: 'Show log', onClick: () => { ran += 1; } } });
  assert.equal(els.operationToast.getAttribute('aria-live'), 'assertive');
  const button = els.operationToast.querySelector('.hs-toast-action');
  assert.ok(button, 'action button added');
  assert.equal(button.textContent, 'Show log');
  button.click();
  assert.equal(ran, 1);
  assert.ok(log.calls.some(([name]) => name === 'hideOperationToast'));
  // No label or no handler: no button.
  const before = els.operationToastDetail.parentElement.children.length;
  api.studioToast({ kind: 'info', title: 'x', action: { label: '' , onClick() {} } });
  api.studioToast({ kind: 'info', title: 'x', action: { label: 'Open' } });
  assert.equal(els.operationToastDetail.parentElement.children.length, before);
});

test('toast: close() only closes its own toast', () => {
  const { api, log, els } = sandbox();
  const first = api.studioToast({ kind: 'info', title: 'one' });
  const second = api.studioToast({ kind: 'info', title: 'two' });
  first.close();
  assert.equal(log.calls.filter(([name]) => name === 'hideOperationToast').length, 0);
  assert.equal(els.operationToast.hidden, false);
  second.close();
  assert.equal(els.operationToast.hidden, true);
});

test('closeFloatingPanels: closes every pop-up, tolerating ones that are missing', () => {
  const { api, log, els } = sandbox();
  api.studioCloseFloatingPanels();
  const names = log.calls.map(([name]) => name);
  assert.deepEqual(plain(names), ['closeFloatingPanels', 'setQuickCommandMenuOpen', 'closeProfileSwitchMenu', 'renderContextScopeControls']);
  assert.equal(els.contextScopeMenu.hidden, true);
});

test('composer draft: fills an empty composer, appends to other text, skips text already there', () => {
  const { api, log, els } = sandbox();
  assert.equal(api.studioPlaceComposerDraft('Remember that I like tea.'), true);
  assert.equal(els.input.value, 'Remember that I like tea.');
  api.studioPlaceComposerDraft('Remember that I like tea.');
  assert.equal(els.input.value, 'Remember that I like tea.');
  els.input.value = 'My own words';
  api.studioPlaceComposerDraft('Summarise this run');
  assert.equal(els.input.value, 'My own words\n\nSummarise this run');
  assert.equal(api.studioPlaceComposerDraft('   '), false);
  assert.equal(log.persisted, 3);
  assert.equal(els.input.focused, true);
});

test('newChat({profile, draft}): same agent → a draft chat with the text unsent', async () => {
  const { api, log, els } = sandbox({ safeProfile: 'default' });
  assert.equal(await api.studioNewChatWith({ profile: 'default', draft: 'x' }), true);
  const names = log.calls.map(([name]) => name);
  assert.deepEqual(plain(names), ['persistBrowserIntroSeen', 'beginHermesBrowserDraft', 'loadSessions']);
  assert.equal(els.input.value, 'x');
});

test('newChat({profile}): another agent → a clean profile switch (no carried context)', async () => {
  const { api, log } = sandbox({ safeProfile: 'bumble' });
  assert.equal(await api.studioNewChatWith({ profile: 'default', draft: 'hello' }), true);
  const sw = log.calls.find(([name]) => name === 'completeRegularProfileSwitch');
  assert.deepEqual(plain(sw.slice(1)), ['default', { carryContext: false }]);
  assert.ok(!log.calls.some(([name]) => name === 'beginHermesBrowserDraft'));
});

test('newChat: refusals (offline, Bot Mode, unknown agent, reply running, switch failed)', async () => {
  let s = sandbox({ connected: false });
  assert.equal(await s.api.studioNewChatWith({ draft: 'x' }), false);
  assert.deepEqual(plain(s.log.calls.map(([n]) => n)), ['newSessionButton.click']);

  s = sandbox({ botMode: true });
  assert.equal(await s.api.studioNewChatWith({ profile: 'default' }), false);
  assert.deepEqual(plain(s.log.calls.map(([n]) => n)), ['openBotModeLeaveDialog']);

  s = sandbox({ safeProfile: 'bumble' });
  assert.equal(await s.api.studioNewChatWith({ profile: 'ghost' }), false);
  assert.equal(s.log.toasts[0].kind, 'warn');
  assert.ok(!s.log.calls.some(([n]) => n === 'completeRegularProfileSwitch'));

  s = sandbox({ safeProfile: 'bumble', blocksNavigation: true });
  assert.equal(await s.api.studioNewChatWith({ profile: 'default' }), false);
  assert.equal(s.log.toasts[0].title, 'Translated finish');

  s = sandbox({ safeProfile: 'bumble', switchResult: false });
  assert.equal(await s.api.studioNewChatWith({ profile: 'default', draft: 'x' }), false);
  assert.equal(s.els.input.value, '');
});

test('newChat / openSession from a page return to the chat first', async () => {
  const s = sandbox({ safeProfile: 'default', pageOpen: true });
  await s.api.studioNewChatWith({ draft: 'x' });
  assert.deepEqual(plain(s.log.calls[0]), ['studioGoToPage', 'chat']);
  const t = sandbox({ safeProfile: 'default', pageOpen: false });
  await t.api.studioNewChatWith({ draft: 'x' });
  assert.ok(!t.log.calls.some(([n]) => n === 'studioGoToPage'));
});

test('openSession(id, {profile}): files the chat under its agent, then opens it', async () => {
  const { api, log } = sandbox({ safeProfile: 'bumble' });
  const noted = [];
  api.set('activeDashboardWsConnection', { wsSessionId: '', client: { noteSessionProfile: (id, p) => noted.push([id, p]) } });
  api.set('availableSessions', [{ id: 's-9', title: 'Weekly digest' }]);
  assert.equal(await api.studioOpenSessionWith('s-9', { profile: 'bumble' }), true);
  assert.deepEqual(plain(noted), [['s-9', 'bumble']]);
  const open = log.calls.find(([n]) => n === 'openHermesSession');
  assert.deepEqual(plain(open[1]), { id: 's-9', title: 'Weekly digest', profile: 'bumble' });
  assert.ok(!log.calls.some(([n]) => n === 'applySelectedProfile'));
});

test('openSession: another agent switches the chat agent first; unknown chats open by id', async () => {
  const { api, log } = sandbox({ safeProfile: 'bumble' });
  assert.equal(await api.studioOpenSessionWith('20261218_101500_ab12cd', { profile: 'default' }), true);
  const names = log.calls.map(([n]) => n);
  assert.deepEqual(plain(names), ['applySelectedProfile', 'loadSessions', 'openHermesSession']);
  assert.deepEqual(plain(log.calls[0].slice(1)), ['default', { quiet: true }]);
  assert.deepEqual(plain(log.calls[2][1]), { id: '20261218_101500_ab12cd', title: '20261218_101500_ab12cd', transport: 'dashboard-ws', profile: 'default' });
});

test('openSession: the open chat just focuses the composer; refusals open nothing', async () => {
  let s = sandbox({ safeProfile: 'bumble' });
  assert.equal(await s.api.studioOpenSessionWith('chat-1'), true);
  assert.deepEqual(plain(s.log.calls.map(([n]) => n)), ['studioFocusComposer']);

  s = sandbox();
  assert.equal(await s.api.studioOpenSessionWith(''), false);
  assert.equal(s.log.calls.length, 0);

  s = sandbox({ safeProfile: 'bumble', applyResult: false });
  assert.equal(await s.api.studioOpenSessionWith('s-1', { profile: 'default' }), false);
  assert.ok(!s.log.calls.some(([n]) => n === 'openHermesSession'));

  s = sandbox({ safeProfile: 'bumble', blocksNavigation: true });
  assert.equal(await s.api.studioOpenSessionWith('s-1', { profile: 'default' }), false);
  assert.ok(!s.log.calls.some(([n]) => n === 'applySelectedProfile'));

  s = sandbox({ safeProfile: 'bumble', botMode: true });
  assert.equal(await s.api.studioOpenSessionWith('s-1', { profile: 'default' }), false);
  assert.deepEqual(plain(s.log.calls.map(([n]) => n)), ['openBotModeLeaveDialog']);
});

test('closeFloatingPanels (Capiz): an already hidden Bot Mode deck is not rewritten; an open one closes', () => {
  const code = `${extractFunctions(SRC, ['closeFloatingPanels'])}\nglobalThis.__close = closeFloatingPanels;`;
  const run = (deckHidden, studio = true) => {
    let writes = 0;
    let hidden = deckHidden;
    const deck = { get hidden() { return hidden; }, set hidden(v) { writes += 1; hidden = v; } };
    const node = () => ({ hidden: false, setAttribute() {} });
    const els = {
      modelMenu: node(), modelMenuButton: node(), inlineAssistModelButton: node(), sessionMenu: node(), sessionMenuButton: node(),
      botModePanel: deck, botModeLoadingOverlay: node(), botModeButton: node(), attachMenu: node(), attachMenuButton: node(),
      skillMenu: node(), contextPopover: node(), contextBarButton: node(), botModeThreadsButton: node(),
    };
    const ctx = { els, IS_CAPIZ: studio, sessionRenameEditor: 'x', closeBotModeSheet() {}, closeBotModeLeaveDialog() {} };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    ctx.__close();
    return { writes, hidden };
  };
  assert.deepEqual(plain(run(true)), { writes: 0, hidden: true });
  assert.deepEqual(plain(run(false)), { writes: 1, hidden: true });
  assert.deepEqual(plain(run(true, false)), { writes: 1, hidden: true }); // browser mode unchanged
});
