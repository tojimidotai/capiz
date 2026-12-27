// s3-fix2 (closing fix pass): rc-1 (leaving an answering room after an earlier direct-chat send) and matrix-a M1 (a
// room's live agent states come back from Hermes' groups.state). Real sidepanel.js functions in vm sandboxes and the
// real hosted-room runtime with a fake client.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';
import { createHostedGroupRuntime } from '../../../../Capiz/Web/lib/hosted-group-room.mjs';
import { teamRoomMemberStates } from '../../../../Capiz/Web/lib/bot-mode.mjs';

const SRC = readSidepanel();
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------- rc-1 ----------
const LEAVE_FUNCS = ['studioT', 'studioDirectChatsOn', 'studioIntentNow', 'studioHasUserActivation', 'studioOpenDirectChat', 'studioLeaveQuietly',
  'studioOpenDirectProfile', 'studioFindRoom', 'studioListedRooms', 'studioActiveRoomId', 'studioBackToLeftRoom', 'studioOpenRoom'];
const LEAVE_CODE = `${extractFunctions(SRC, LEAVE_FUNCS)}\nthis.__api = { get: (k) => eval(k), ${LEAVE_FUNCS.join(', ')} };`;

function leaveSandbox({ activation = false, canonical = {}, staleViewedRun = true } = {}) {
  const log = { calls: [], toasts: [] };
  const body = { classList: new Set(['bot-mode-engaged']) };
  body.classList.contains = body.classList.has;
  body.classList.remove = function (c) { this.delete(c); };
  body.classList.add = function (c) { Set.prototype.add.call(this, c); };
  const roster = ['bumble', 'desk', 'juniper'].map((name) => ({ profileName: name, displayName: name[0].toUpperCase() + name.slice(1), canonical: { durableId: canonical[name] || '' } }));
  const trip = { type: 'group', id: 'room-trip', roomId: 'room-trip', displayName: 'Weekend trip' };
  const launch = { type: 'group', id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room' };
  let left = false;
  const ctx = {
    IS_CAPIZ: true, globalThis: null, STUDIO_INTENT_WINDOW_MS: 1500,
    studioLastTrustedInputAt: activation ? 1000 : -Infinity, studioLastMenuChoiceAt: -Infinity,
    navigator: { userActivation: { isActive: true } }, document: { body },
    // The room keeps the last chat's sessionId: an earlier, finished direct-chat run with Juniper.
    settings: { sessionId: 'bc-juniper', activeProfile: 'bumble', botModeSelectedProfile: '', botModeEnabled: true },
    activeRunControl: { sessionId: 'bc-juniper', phase: 'terminal' },
    studioDirectChatsStored: true, botModeRoster: roster, botModeGroupChats: [trip, launch],
    activeGroupProjection: trip, activeGroupAbortController: { abort() {} }, activeGroupRuntime: {},
    activeGroupMessages: [], activeGroupThreadId: '', activeGroupPendingNewThread: false, activeGroupExpandedThreads: new Set(),
    activeGroupGeneration: 0, botHistoryVisibleCount: 0, BOT_HISTORY_PAGE_SIZE: 40,
    activeConversationTransport: 'dashboard-ws', backgroundGroupTurn: null,
    profileWsConnection: { wsSessionId: 'live-1', wsStoredSessionId: 'bc-juniper' }, remoteWsConnection: null, activeDashboardWsConnection: null,
    messages: [], sending: true,
    studioDirectOpenContext: null, studioDirectOpenError: null, studioOpeningProfile: '', studioNavGeneration: 0, studioDirectStartEl: null,
    studioRoomQueued: null,
    els: { messages: { replaceChildren() {}, classList: { add() {}, remove() {} }, offsetWidth: 0 }, botChatIntro: { hidden: false } },
    t: (key) => key, tStudio, stripInvisibles: (s) => String(s),
    studioAgentName: (row) => (typeof row === 'string' ? row : row.displayName),
    studioServesProfile: () => true, studioServedList: () => null,
    studioToast: (t) => { log.toasts.push(t); },
    studioShowChatIfPageOpen: () => {}, studioFocusComposer: () => {},
    // The old, finished run "is viewed" (rooms keep settings.sessionId; localRunIsViewed ignores the phase).
    localRunIsViewed: () => staleViewedRun,
    localTurnBlocksNavigation: () => (left ? false : Boolean(ctx.sending && (staleViewedRun || ctx.activeGroupProjection))),
    releaseBackgroundLocalRun: () => {},
    studioReadOnlyTier: () => '', studioSyncWindowTitle: () => {}, studioTeamChanged: () => {},
    openBotProfile: async (row) => { log.calls.push(['openBotProfile', row.profileName]); body.classList.add('bot-mode-engaged'); ctx.settings.botModeSelectedProfile = row.profileName; return true; },
    openBotGroupChat: async (row) => { log.calls.push(['openBotGroupChat', row.roomId]); ctx.activeGroupProjection = row; body.classList.add('bot-mode-engaged'); return true; },
    groupThreadsFromProjection: () => [], startNewGroupThread: () => {}, renderGroupThreadStrip: () => {}, renderActiveProfileIndicator: () => {},
    nativeCall: async () => true,
    beginHermesBrowserDraft: async () => { log.calls.push('draft'); return { id: 'draft' }; },
    detachActiveGroupTurnForBackground: () => { log.calls.push('detach'); left = true; ctx.sending = false; ctx.activeGroupAbortController = null; ctx.backgroundGroupTurn = { roomId: ctx.activeGroupProjection?.roomId }; return true; },
    abortAttachedGroupTurn: () => {}, markRunTerminal: (c) => c, resetActiveGroupTypingIndicator: () => {}, studioNativeLocal: () => true,
  };
  ctx.globalThis = { __HS_BOOT: { dev: true }, __hsTeam: null, __hsStudio: null, navigator: ctx.navigator, performance: { now: () => 1200 } };
  vm.createContext(ctx);
  vm.runInContext(LEAVE_CODE, ctx);
  return { api: ctx.__api, ctx, log };
}

test('rc-1: after an earlier direct-chat send, a room that is answering can still be left for a known direct chat', async () => {
  const s = leaveSandbox({ canonical: { bumble: 'bc-bumble' } });
  assert.equal(await s.api.studioOpenDirectChat('bumble'), true, JSON.stringify(s.log));
  assert.ok(s.log.calls.includes('detach'), 'the room turn keeps working in the background');
  assert.ok(s.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotProfile' && c[1] === 'bumble'));
  assert.ok(!s.log.toasts.some((t) => /finishReplyFirst|Finish the current reply/.test(String(t.title))), 'no "Finish the current reply first"');
});

test('rc-1: … and for another room', async () => {
  const s = leaveSandbox();
  assert.equal(await s.api.studioOpenRoom('room-launch'), true, JSON.stringify(s.log));
  assert.equal(s.ctx.activeGroupProjection.roomId, 'room-launch');
  assert.ok(s.log.calls.includes('detach'));
});

test('rc-1: the click / read-only refusals still come before the leave (core-3 kept)', async () => {
  const s = leaveSandbox({ activation: false, canonical: {} });
  assert.equal(await s.api.studioOpenDirectChat('desk'), false);
  assert.ok(!s.log.calls.includes('detach'), 'the room was not left');
  assert.equal(s.ctx.activeGroupProjection.roomId, 'room-trip');
});

test('rc-1: source: no pre-leave localRunIsViewed() refusal in either open path', () => {
  const direct = extractFunctions(SRC, ['studioOpenDirectChat']);
  assert.ok(!direct.includes('roomAnswering ? localRunIsViewed()'), 'studioOpenDirectChat');
  assert.match(direct, /if \(!roomAnswering && localTurnBlocksNavigation\(\)\) \{/);
  const room = extractFunctions(SRC, ['studioOpenRoom']);
  assert.ok(!/leftRoomId && localRunIsViewed\(\)/.test(room), 'studioOpenRoom');
});

// ---------- matrix-a M1: the hosted runtime's presence read ----------
function fakeClient(state) {
  const calls = [];
  const listeners = new Map();
  return {
    calls,
    listeners,
    request: async (method, params) => { calls.push([method, params]); if (method === 'groups.state') return state; throw new Error(`unexpected ${method}`); },
    on: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); return () => listeners.get(type).delete(fn); },
  };
}
const bindingsWith = (map) => ({ read: async (id) => map[id] || null, write: async () => {} });

test('M1: readPresence maps groups.state (working, queued, a deferred turn → failed) and reads nothing else', async () => {
  const client = fakeClient({
    room: { latest_seq: 12 },
    driver_status: {
      member_activity: [{ member_id: 'bumble', status: 'running' }, { member_id: 'desk', status: 'queued' }],
      pending_actions: [{ kind: 'retry', member_id: 'atlas', task_id: 't1', execution_generation: 2 }, { kind: 'approval', member_id: 'juniper', request_id: 'r1' }],
    },
  });
  const rt = createHostedGroupRuntime({ client, profile: 'default', bindings: bindingsWith({ 'room-launch': { roomId: 'h-1', profile: 'bumble' } }) });
  const snap = await rt.readPresence({ roomId: 'room-launch' });
  assert.deepEqual(plain(snap), { members: [
    { profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'queued' }, { profile: 'atlas', state: 'failed' }, { profile: 'juniper', state: 'working' },
  ], running: true });
  assert.deepEqual(client.calls.map((c) => c[0]), ['groups.state'], 'groups.state only (Tier A): no create, no log');
  assert.deepEqual(client.calls[0][1], { room_id: 'h-1', profile: 'bumble' });
  assert.equal(await rt.readPresence({ roomId: 'room-unknown' }), null, 'a room that never started on Hermes: nothing');
  assert.equal(client.calls.length, 1);
});

test('M1: watchChanges subscribes to groups.changed on the runtime\'s own client and unsubscribes', async () => {
  const client = fakeClient({});
  const rt = createHostedGroupRuntime({ client, profile: 'default', bindings: bindingsWith({}) });
  let seen = 0;
  const off = rt.watchChanges(() => { seen += 1; });
  for (const fn of client.listeners.get('groups.changed')) fn({ payload: { room_ids: ['h-1'] } });
  assert.equal(seen, 1);
  off();
  assert.equal(client.listeners.get('groups.changed').size, 0);
});

// ---------- matrix-a M1: sidepanel's refresh ----------
const P_FUNCS = ['studioRefreshRoomPresence', 'studioOpenRoomMembers', 'studioWorkingRoomIds', 'studioNoteRoomActivity'];
const P_CODE = `${extractFunctions(SRC, P_FUNCS)}\nthis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${P_FUNCS.join(', ')} };`;

function presenceSandbox(snap) {
  const log = { team: 0 };
  const runtime = { readPresence: async () => snap.value };
  const ctx = {
    IS_CAPIZ: true, Date, Array, String,
    activeGroupRuntime: runtime,
    activeGroupProjection: { id: 'room-launch', roomId: 'room-launch' },
    activeGroupPresence: null, sending: false, backgroundGroupTurn: null,
    studioRoomPresence: null, studioRoomActivityAt: 0, studioRoomPresenceBusy: false,
    studioActiveRoomId: () => 'room-launch',
    studioTeamChanged: () => { log.team += 1; },
  };
  vm.createContext(ctx);
  vm.runInContext(P_CODE, ctx);
  return { api: ctx.__api, ctx, log };
}

test('M1: a turn Hermes runs (re-opened room, another app) shows: agents working and the room answering', async () => {
  const snap = { value: { members: [{ profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'queued' }], running: true } };
  const s = presenceSandbox(snap);
  assert.equal(await s.api.studioRefreshRoomPresence(), true);
  assert.deepEqual(plain(s.api.studioWorkingRoomIds()), ['room-launch'], 'the room bar says answering');
  const open = s.api.studioOpenRoomMembers();
  assert.equal(open.answering, true);
  assert.deepEqual(plain(teamRoomMemberStates(open).members), [{ profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'queued' }]);
  // Hermes reports nothing any more: the snapshot that came from Hermes ends.
  snap.value = { members: [], running: false };
  assert.equal(await s.api.studioRefreshRoomPresence(), true);
  assert.equal(s.api.studioOpenRoomMembers(), null);
  assert.deepEqual(plain(s.api.studioWorkingRoomIds()), []);
});

test('M1: "couldn\'t answer" (a deferred turn) comes back after re-opening, so Try again shows', async () => {
  const s = presenceSandbox({ value: { members: [{ profile: 'atlas', state: 'failed' }], running: false } });
  await s.api.studioRefreshRoomPresence();
  assert.deepEqual(plain(teamRoomMemberStates(s.api.studioOpenRoomMembers()).members), [{ profile: 'atlas', state: 'failed' }]);
});

test('M1: this window\'s own live frames win for 3 s, and its own last turn is kept when Hermes is idle', async () => {
  const snap = { value: { members: [{ profile: 'bumble', state: 'working' }], running: true } };
  const s = presenceSandbox(snap);
  s.ctx.activeGroupPresence = { members: [{ member: 'bumble', state: 'typing' }] };
  s.api.studioNoteRoomActivity();
  assert.equal(await s.api.studioRefreshRoomPresence(), false, 'a fresh live frame is not overwritten');
  assert.equal(s.api.get('studioRoomPresence').members[0].state, 'typing');
  s.api.set('studioRoomActivityAt', Date.now() - 5000);
  s.ctx.activeGroupPresence = { members: [{ member: 'bumble', state: 'replied' }] };
  s.api.studioNoteRoomActivity();
  s.api.set('studioRoomActivityAt', Date.now() - 5000);
  snap.value = { members: [], running: false };
  assert.equal(await s.api.studioRefreshRoomPresence(), false, 'Hermes idle: the window\'s own last turn stays');
  assert.equal(s.api.get('studioRoomPresence').members[0].state, 'replied');
});

test('M1: source: every room open starts the watch (studioOpenRoom and the hosted open), the poll skips a hidden window', () => {
  assert.match(extractFunctions(SRC, ['studioOpenRoom']), /studioWatchRoomPresence\(\);/);
  assert.match(extractFunctions(SRC, ['finishHostedGroupOpen']), /studioWatchRoomPresence\(\);/);
  const watch = extractFunctions(SRC, ['studioWatchRoomPresence']);
  assert.match(watch, /document\.visibilityState === 'hidden'\) return;/);
  assert.match(watch, /runtime\.watchChanges\(/);
  assert.match(extractFunctions(SRC, ['studioScheduleRoomPresence']), /1500 - \(Date\.now\(\) - studioRoomPresenceLastAt\)/);
});
