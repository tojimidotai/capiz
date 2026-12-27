// s3-core1 (C1): the real Stage 3 chat-core hooks from sidepanel.js in a vm sandbox with stubbed chat internals:
// the direct-chat first-open gate (a click of the user's own; refused under the read-only guard), the silent leave
// (a live room turn moves to the background with a toast, the agent stays), unsavedChanges, openAgents, phase-1
// isBotModeEngaged and conversationKind.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';

const SRC = readSidepanel();
const plain = (v) => JSON.parse(JSON.stringify(v));
const FUNCS = ['studioT', 'studioDirectChatsOn', 'studioIntentNow', 'studioHasUserActivation', 'studioOpenDirectChat', 'studioLeaveQuietly',
  'studioUnsavedChanges', 'isBotModeEngaged', 'studioOpenAgents', 'studioConversationKind', 'studioOpenDirectProfile',
  'studioFindRoom', 'studioListedRooms', 'studioActiveRoomId'];
const CODE = `
${extractFunctions(SRC, FUNCS)}
globalThis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox({ stored = undefined, dev = true, activation = true, readOnly = '', canonical = { bumble: 'bc-bumble' },
  engaged = false, selected = '', room = null, roomLive = false, served = null, openResult = true } = {}) {
  const log = { calls: [], toasts: [], native: [] };
  const body = { classList: new Set(engaged ? ['bot-mode-engaged'] : []) };
  body.classList.contains = body.classList.has;
  body.classList.remove = function (c) { this.delete(c); };
  body.classList.add = function (c) { Set.prototype.add.call(this, c); };
  const roster = ['bumble', 'desk', 'juniper'].map((name) => ({ profileName: name, displayName: name[0].toUpperCase() + name.slice(1), canonical: { durableId: canonical[name] || '' } }));
  const ctx = {
    IS_CAPIZ: true,
    globalThis: null,
    // C1S-1 (s3-core1-fix): the gate reads the last trusted click/Return/Space or native menu pick, not userActivation.
    STUDIO_INTENT_WINDOW_MS: 1500,
    studioLastTrustedInputAt: activation ? 1000 : -Infinity,
    studioLastMenuChoiceAt: -Infinity,
    navigator: { userActivation: { isActive: true } }, // always true while the socket talks: must not matter
    document: { body },
    settings: { sessionId: engaged ? 'bc-bumble' : 'chat-1', activeProfile: selected || 'bumble', botModeSelectedProfile: selected, botModeEnabled: true },
    studioDirectChatsStored: stored,
    botModeRoster: roster,
    botModeGroupChats: room ? [room] : [],
    activeGroupProjection: room,
    activeGroupAbortController: roomLive ? { abort() {} } : null,
    activeGroupRuntime: room ? {} : null,
    activeGroupMessages: [], activeGroupThreadId: '', activeGroupPendingNewThread: false, activeGroupExpandedThreads: new Set(),
    activeGroupGeneration: 0, botHistoryVisibleCount: 0, BOT_HISTORY_PAGE_SIZE: 40,
    activeRunControl: null, activeConversationTransport: 'dashboard-ws',
    profileWsConnection: { wsSessionId: 'live-1', wsStoredSessionId: 'bc-bumble' }, remoteWsConnection: null, activeDashboardWsConnection: null,
    messages: [{ role: 'user' }], sending: roomLive,
    studioDirectOpenContext: null, studioDirectOpenError: null, studioOpeningProfile: '', studioNavGeneration: 0, studioDirectStartEl: null,
    studioTeamMods: null,
    els: { messages: { replaceChildren() {}, classList: { add() {}, remove() {} }, offsetWidth: 0 }, botChatIntro: { hidden: false } },
    t: (key) => key,
    tStudio,
    stripInvisibles: (s) => String(s).replace(/[\u202A-\u202E\u2066-\u2069\u200B-\u200F]/g, ''),
    botProfileDisplayName: (row) => row.displayName || row.profileName,
    studioAgentName: (row) => (typeof row === 'string' ? row : row.displayName),
    studioServesProfile: (name) => ['bumble', 'desk', 'juniper'].includes(name),
    studioServedList: () => served,
    studioToast: (t) => { log.toasts.push(t); },
    studioShowChatIfPageOpen: () => log.calls.push('showChat'),
    studioFocusComposer: () => log.calls.push('focus'),
    localTurnBlocksNavigation: () => false,
    studioReadOnlyTier: () => readOnly,
    studioSyncWindowTitle: () => {},
    studioTeamChanged: () => {},
    openBotProfile: async (row) => { log.calls.push(['openBotProfile', row.profileName, ctx.studioDirectOpenContext?.gesture]); if (openResult) { body.classList.add('bot-mode-engaged'); ctx.settings.botModeSelectedProfile = row.profileName; ctx.settings.sessionId = row.canonical.durableId || `new-${row.profileName}`; } return openResult; },
    nativeCall: async (op, args) => { log.native.push([op, args]); return true; },
    beginHermesBrowserDraft: async () => { log.calls.push('draft'); return { id: 'draft' }; },
    detachActiveGroupTurnForBackground: () => { log.calls.push('detach'); ctx.sending = false; ctx.activeGroupAbortController = null; return true; },
    abortAttachedGroupTurn: () => { if (ctx.activeGroupAbortController) log.calls.push('ABORT'); },
    markRunTerminal: (c) => c,
    resetActiveGroupTypingIndicator: () => {},
    studioNativeLocal: () => true,
    renderGroupThreadStrip: () => {},
    renderActiveProfileIndicator: () => {},
    studioGoToPage: async (page) => { log.calls.push(['page', page]); return { ok: true }; },
    closeFloatingPanels: () => {},
    openSettingsDialog: () => log.calls.push('settings'),
  };
  ctx.globalThis = { __HS_BOOT: { dev }, __hsTeam: null, __hsStudio: null, navigator: ctx.navigator, performance: { now: () => 1200 } };
  vm.createContext(ctx);
  vm.runInContext(CODE.replace(/^globalThis\.__api/m, 'this.__api'), ctx);
  return { api: ctx.__api, ctx, log };
}

test('flag: a stored boolean wins; otherwise on in every build', () => {
  assert.equal(sandbox({ stored: undefined, dev: true }).api.studioDirectChatsOn(), true);
  assert.equal(sandbox({ stored: undefined, dev: false }).api.studioDirectChatsOn(), true);
  assert.equal(sandbox({ stored: false, dev: true }).api.studioDirectChatsOn(), false);
  assert.equal(sandbox({ stored: true, dev: false }).api.studioDirectChatsOn(), true);
});

test('phase 1: isBotModeEngaged is false while direct chats are on (no threads-only list, no leave dialog)', () => {
  assert.equal(sandbox({ engaged: true, stored: true }).api.isBotModeEngaged(), false);
  assert.equal(sandbox({ engaged: true, stored: false }).api.isBotModeEngaged(), true, 'flag off: today\'s behaviour');
});

test('first open: a direct chat Hermes does not list yet needs the user\'s own click (no activation → nothing changes)', async () => {
  const s = sandbox({ activation: false, canonical: {} });
  assert.equal(await s.api.studioOpenDirectChat('desk'), false);
  assert.ok(!s.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotProfile'), 'openBotProfile never runs');
  assert.equal(s.log.toasts[0].title, 'Click Desk to start the direct chat');
  const ok = sandbox({ activation: true, canonical: {} });
  const okResult = await ok.api.studioOpenDirectChat('desk');
  assert.equal(okResult, true, JSON.stringify([ok.log.toasts, ok.log.calls]));
  assert.deepEqual(plain(ok.log.calls.find((c) => Array.isArray(c))), ['openBotProfile', 'desk', true]);
});

test('an existing direct chat opens without a click (resume only); the gesture is read at call time', async () => {
  const s = sandbox({ activation: false });
  assert.equal(await s.api.studioOpenDirectChat('bumble'), true);
  assert.deepEqual(plain(s.log.calls.find((c) => Array.isArray(c))), ['openBotProfile', 'bumble', false]);
  assert.deepEqual(plain(s.log.native.find(([op]) => op === 'notify.clear')), ['notify.clear', { sessionId: 'bc-bumble' }]);
  assert.equal(s.ctx.studioDirectOpenContext, null, 'context cleared');
});

test('read-only test: a direct chat that would be created is refused before anything is sent', async () => {
  const s = sandbox({ readOnly: 'A', canonical: {} });
  assert.equal(await s.api.studioOpenDirectChat('desk'), false);
  assert.ok(!s.log.calls.some((c) => Array.isArray(c)));
  assert.equal(s.log.toasts[0].title, 'Read-only test: Capiz would start Desk’s direct chat.');
  const resume = sandbox({ readOnly: 'A' });
  assert.equal(await resume.api.studioOpenDirectChat('bumble'), true, 'a stored chat still opens (read over REST)');
});

test('unknown or unserved agents are refused with a toast', async () => {
  const s = sandbox();
  assert.equal(await s.api.studioOpenDirectChat('ghost'), false);
  assert.match(s.log.toasts[0].detail, /isn’t served by Hermes any more/);
  const t = sandbox({ served: ['desk'] });
  assert.equal(await t.api.studioOpenDirectChat('bumble'), false);
  assert.equal(await sandbox().api.studioOpenDirectChat(''), false);
});

test('open failure: an error toast with Try again; a refusal at the create step leaves the empty chat for a new one', async () => {
  const s = sandbox({ openResult: false });
  s.ctx.openBotProfile = async () => { s.ctx.studioDirectOpenError = new Error('Hermes said no'); return false; };
  assert.equal(await s.api.studioOpenDirectChat('bumble'), false);
  assert.equal(s.log.toasts[0].kind, 'error');
  assert.equal(s.log.toasts[0].detail, 'Hermes said no');
  assert.equal(s.log.toasts[0].action.label, 'Try again');
  const r = sandbox({ canonical: { desk: 'bc-desk' } });
  r.ctx.openBotProfile = async () => { const e = new Error('needs_click'); e.studioCode = 'needs_click'; r.ctx.studioDirectOpenError = e; r.ctx.document.body.classList.add('bot-mode-engaged'); r.ctx.settings.botModeSelectedProfile = 'desk'; return false; };
  assert.equal(await r.api.studioOpenDirectChat('desk'), false);
  assert.ok(r.log.calls.includes('draft'), 'a new chat replaces the empty direct chat');
  assert.equal(r.ctx.document.body.classList.has('bot-mode-engaged'), false);
});

test('silent leave: a live room turn moves to the background (never aborted) with a toast; the agent stays', () => {
  const room = { id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room', members: ['bumble', 'desk'] };
  const s = sandbox({ engaged: true, room, roomLive: true, selected: '' });
  s.ctx.settings.activeProfile = 'desk';
  assert.equal(s.api.studioLeaveQuietly(), true);
  assert.ok(s.log.calls.includes('detach'));
  assert.ok(!s.log.calls.includes('ABORT'), 'the live room turn is not aborted');
  assert.equal(s.log.toasts[0].title, 'Launch room keeps working in the background.');
  assert.equal(s.ctx.document.body.classList.has('bot-mode-engaged'), false);
  assert.equal(s.ctx.activeGroupProjection, null);
  assert.equal(s.ctx.settings.activeProfile, 'desk', 'the agent for new chats is unchanged');
  assert.equal(s.ctx.profileWsConnection.wsStoredSessionId, '', 'the socket forgets the chat left behind');
  assert.equal(s.ctx.studioNavGeneration, 1);
  assert.equal(sandbox({ engaged: false }).api.studioLeaveQuietly(), false, 'nothing to leave');
  assert.equal(sandbox({ engaged: true, stored: false }).api.studioLeaveQuietly(), false, 'flag off: the old dialog path');
});

test('unsavedChanges passes dirty.list() through; a missing or throwing registry is an empty list', () => {
  const s = sandbox();
  s.ctx.studioTeamMods = { dirty: { list: () => [{ id: 'agents:instructions', label: 'Instructions for bumble', where: 'Agents' }] } };
  assert.deepEqual(plain(s.api.studioUnsavedChanges()), [{ id: 'agents:instructions', label: 'Instructions for bumble', where: 'Agents' }]);
  s.ctx.studioTeamMods = null;
  s.ctx.globalThis.__hsStudio = { dirty: { list: () => [{ id: 'x', label: 'y', where: 'z' }] } };
  assert.equal(s.api.studioUnsavedChanges().length, 1, 'falls back to the shell registry');
  s.ctx.globalThis.__hsStudio = { dirty: { list: () => { throw new Error('boom'); } } };
  assert.deepEqual(plain(s.api.studioUnsavedChanges()), []);
  s.ctx.globalThis.__hsStudio = { dirty: { list: () => 'nope' } };
  assert.deepEqual(plain(s.api.studioUnsavedChanges()), []);
});

test('openAgents: the switcher when direct chats show in the sidebar, else the Agents page; never the deck', () => {
  const s = sandbox();
  const opened = [];
  s.ctx.globalThis.__hsTeam = { openSwitcher: (o) => opened.push(o) };
  assert.equal(s.api.studioOpenAgents(), 'switcher');
  assert.deepEqual(plain(opened), [{ mode: 'go' }]);
  const t = sandbox();
  assert.equal(t.api.studioOpenAgents(), 'agents', 'no switcher module yet');
  const u = sandbox();
  u.ctx.settings.botModeEnabled = false;
  u.ctx.globalThis.__hsTeam = { openSwitcher: () => { throw new Error('x'); } };
  assert.equal(u.api.studioOpenAgents(), 'agents');
});

test('conversationKind (phase 1): room, direct and regular', () => {
  const room = { id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room', members: [] };
  assert.equal(sandbox({ engaged: true, room }).api.studioConversationKind(), 'room');
  assert.equal(sandbox({ engaged: true }).api.studioConversationKind(), 'direct');
  const s = sandbox();
  assert.equal(s.api.studioConversationKind(), 'regular');
  assert.equal(s.api.studioConversationKind('bc-bumble'), 'direct');
  assert.equal(s.api.studioConversationKind('something-else'), 'regular');
});

test('run finished: the notice names the chat the reply ran in (a switch mid-run makes it a background reply)', () => {
  const code = `${extractFunctions(SRC, ['emitStudioRunState'])}\nthis.__run = emitStudioRunState;`;
  const make = () => {
    const log = [];
    const ctx = {
      IS_CAPIZ: true, busy: false, settings: { sessionId: 'A' }, activeGroupProjection: null,
      studioLastRunState: '', studioRunSession: null, studioStartedSessions: new Set(),
      studioBusy: () => ctx.busy, emitStudioEvent: () => {}, studioTeamChanged: () => {},
      studioNotifyRunFinished: (id) => log.push(['open', id]), studioNotifyBackgroundReply: (id) => log.push(['background', id]),
    };
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return { ctx, log, step: (busy, id) => { ctx.busy = busy; ctx.settings.sessionId = id; ctx.__run(); } };
  };
  let r = make();
  r.step(true, 'A'); r.step(false, 'A');
  assert.deepEqual(plain(r.log), [['open', 'A']]);
  r = make();
  r.step(true, 'A'); r.step(true, 'B'); r.step(false, 'B');
  assert.deepEqual(plain(r.log), [['background', 'A']], 'not the draft on screen');
  r = make();
  r.ctx.activeGroupProjection = { id: 'room' };
  r.step(true, 'A'); r.ctx.activeGroupProjection = null; r.step(false, 'B');
  assert.deepEqual(plain(r.log), [], 'a room turn left behind keeps working; no chat notice');
});
