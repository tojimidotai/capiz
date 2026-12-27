// s3-core3-fix (H1, high, from s3-core3-sec): leaving a room must never send the message queued for it.
// Before the fix: queue a room message while the room answers, then leave (direct chat, New chat, a regular chat).
// studioLeaveQuietly → detachActiveGroupTurnForBackground → releaseGroupComposer → updateComposerBusyState →
// studioAfterComposerUpdate saw the room still open and the lease gone, scheduled requestSubmit(), and the deferred
// submit ran after the room was cleared: prompt.submit to the agent picked for new chats, in another chat.
// The real sidepanel.js functions run in a vm sandbox; setTimeout is a manual queue so the deferred submit is observed.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const SRC = readSidepanel();
const FUNCS = ['studioAfterComposerUpdate', 'groupComposerHeld', 'claimGroupComposer', 'releaseGroupComposer',
  'detachActiveGroupTurnForBackground', 'studioQueueRoomMessage', 'studioLeaveQuietly', 'studioDirectChatsOn'];
const CODE = `
${extractFunctions(SRC, FUNCS)}
this.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox({ text = 'queued for the launch room' } = {}) {
  const log = { submits: 0, toasts: [], timers: [] };
  const body = { classList: new Set(['bot-mode-engaged']) };
  body.classList.contains = body.classList.has;
  body.classList.remove = function (c) { this.delete(c); };
  body.classList.add = function (c) { Set.prototype.add.call(this, c); };
  const room = { id: 'room-launch', roomId: 'room-launch', displayName: 'Launch' };
  const ctx = {
    IS_CAPIZ: true,
    document: { body },
    settings: { sessionId: 'chat-1', activeProfile: 'bumble', botModeSelectedProfile: '', botModeReturnProfile: '' },
    studioDirectChatsStored: true,
    // room state: a live room turn holds the composer
    activeGroupProjection: room,
    activeGroupAbortController: { abort() {}, signal: { aborted: false } },
    activeGroupRuntime: {},
    activeGroupGeneration: 3,
    activeGroupMessages: [], activeGroupThreadId: '', activeGroupPendingNewThread: false, activeGroupExpandedThreads: new Set(),
    activeComposerLease: null, groupComposerSerial: 0, backgroundGroupTurn: null,
    sending: false,
    studioRoomQueued: null, studioNavGeneration: 0, studioQuickAskOpenWait: null,
    activeRunControl: null, activeConversationTransport: 'dashboard-ws',
    profileWsConnection: { wsSessionId: 'live', wsStoredSessionId: 'chat-1' }, remoteWsConnection: null, activeDashboardWsConnection: null,
    messages: [], botHistoryVisibleCount: 0, BOT_HISTORY_PAGE_SIZE: 40, studioDirectStartEl: null,
    els: {
      input: { value: text },
      composer: { requestSubmit: () => { log.submits += 1; } },
      sendButton: null,
      messages: { replaceChildren() {} },
      botChatIntro: { hidden: true },
    },
    readAloudPlayer: { turnStarted() {} },
    setTimeout: (fn) => { log.timers.push(fn); return log.timers.length; },
    updateComposerBusyState: () => ctx.__api.studioAfterComposerUpdate(), // the real chain's last step
    studioActiveRoomId: () => String(ctx.activeGroupProjection?.roomId || ''),
    conversationKind: () => (ctx.activeGroupProjection ? 'room' : body.classList.has('bot-mode-engaged') ? 'direct' : 'regular'),
    studioReadOnlyTier: () => '',
    localTurnBlocksNavigation: () => false,
    studioComposerV2On: () => false,
    studioScheduleComposerState: () => {},
    studioToast: (t) => log.toasts.push(t.title),
    studioT: (k) => k,
    stripInvisibles: (s) => String(s),
    markRunTerminal: (c) => c,
    abortAttachedGroupTurn: () => {},
    resetActiveGroupTypingIndicator: () => {},
    studioNativeLocal: () => true,
    renderGroupThreadStrip: () => {},
    renderActiveProfileIndicator: () => {},
    studioTeamChanged: () => {},
  };
  ctx.globalThis = { __HS_BOOT: { dev: true } };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const api = ctx.__api;
  const runTimers = () => { while (log.timers.length) log.timers.shift()(); };
  // the room's first message is answering; the user queues a second one (⏎ → room_queue)
  const lease = api.claimGroupComposer();
  assert.equal(api.get('sending'), true);
  assert.equal(api.studioQueueRoomMessage(), true, 'queued');
  assert.deepEqual(JSON.parse(JSON.stringify(api.get('studioRoomQueued'))), { roomId: 'room-launch' });
  return { api, ctx, log, lease, runTimers };
}

test('H1: leaving the room quietly (direct chat, New chat, a regular chat) never sends the queued room message', () => {
  const s = sandbox();
  assert.equal(s.api.studioLeaveQuietly(), true);
  s.runTimers();
  assert.equal(s.log.submits, 0, 'no requestSubmit after the leave (before the fix: 1, to the new-chats agent)');
  assert.equal(s.api.get('studioRoomQueued'), null, 'the queue is dropped');
  assert.equal(s.ctx.els.input.value, 'queued for the launch room', 'the text stays in the field');
  assert.ok(s.api.get('backgroundGroupTurn'), 'the room keeps answering in the background');
  assert.equal(s.api.get('activeGroupProjection'), null, 'the room view was let go');
});

test('H1: the deck path (detach for navigation) drops the queue too', () => {
  const s = sandbox();
  assert.equal(s.api.detachActiveGroupTurnForBackground(), true);
  s.runTimers();
  assert.equal(s.log.submits, 0);
  assert.equal(s.api.get('studioRoomQueued'), null);
});

test('H1: a flush already scheduled does not submit once a navigation happened or another room is open', () => {
  // the room's own turn ends normally → the flush is scheduled …
  const moved = sandbox();
  moved.api.releaseGroupComposer(moved.lease);
  assert.equal(moved.log.timers.length, 1, 'flush scheduled');
  // … but before it runs the user leaves (generation bump, room cleared)
  moved.api.set('studioNavGeneration', 1);
  moved.api.set('activeGroupProjection', null);
  moved.runTimers();
  assert.equal(moved.log.submits, 0, 'left before the deferred submit: nothing sent');

  const other = sandbox();
  other.api.releaseGroupComposer(other.lease);
  other.api.set('activeGroupProjection', { id: 'room-trip', roomId: 'room-trip' });
  other.runTimers();
  assert.equal(other.log.submits, 0, 'another room is open: nothing sent');

  const busy = sandbox();
  busy.api.releaseGroupComposer(busy.lease);
  busy.api.set('sending', true);
  busy.runTimers();
  assert.equal(busy.log.submits, 0, 'a send started meanwhile: the queued text waits in the field');
});

test('W3C-1 kept: the queued message still goes to the same room once its own turn ends normally', () => {
  const s = sandbox();
  assert.equal(s.api.releaseGroupComposer(s.lease), true);
  s.runTimers();
  assert.equal(s.log.submits, 1, 'exactly one submit, into the room still open');
  assert.equal(s.api.get('studioRoomQueued'), null);
});

test('H1: every navigation that bumps studioNavGeneration drops the room queue (source)', () => {
  const lines = SRC.split('\n');
  const bumps = lines.map((l, i) => (/studioNavGeneration \+= 1/.test(l) ? i : -1)).filter((i) => i >= 0);
  assert.ok(bumps.length >= 3, 'bumps found');
  for (const i of bumps) {
    const window = lines.slice(Math.max(0, i - 3), i + 3).join('\n');
    assert.match(window, /studioRoomQueued = null;/, `bump at line ${i + 1} clears the queue`);
  }
  const leave = extractFunctions(SRC, ['studioLeaveQuietly']).split('\n');
  assert.match(leave[1], /studioRoomQueued = null;/, 'studioLeaveQuietly drops the queue first, before any early return');
  const detach = extractFunctions(SRC, ['detachActiveGroupTurnForBackground']).split('\n');
  assert.match(detach[1], /studioRoomQueued = null;/, 'detachActiveGroupTurnForBackground drops it first');
});
