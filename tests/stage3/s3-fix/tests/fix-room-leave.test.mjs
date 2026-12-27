// s3-fix (W6): s3-rev-core-3 (C1S-2). While a room answers, opening a direct chat or another room decides every refusal
// before the room is left; an open that still fails after the quiet leave goes back to the room (or a clean new chat),
// never to an empty regular chat that still points at a hidden session. Real sidepanel.js functions in a vm sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';

const SRC = readSidepanel();
const FUNCS = ['studioT', 'studioDirectChatsOn', 'studioIntentNow', 'studioHasUserActivation', 'studioOpenDirectChat', 'studioLeaveQuietly',
  'studioOpenDirectProfile', 'studioFindRoom', 'studioListedRooms', 'studioActiveRoomId', 'studioBackToLeftRoom', 'studioOpenRoom'];
const CODE = `${extractFunctions(SRC, FUNCS)}\nthis.__api = { get: (k) => eval(k), ${FUNCS.join(', ')} };`;

function sandbox({ activation = false, canonical = {}, blocksAfterLeave = false, openResult = true, openRoomOk = true, openError = null } = {}) {
  const log = { calls: [], toasts: [] };
  const body = { classList: new Set(['bot-mode-engaged']) };
  body.classList.contains = body.classList.has;
  body.classList.remove = function (c) { this.delete(c); };
  body.classList.add = function (c) { Set.prototype.add.call(this, c); };
  const roster = ['bumble', 'desk', 'atlas'].map((name) => ({ profileName: name, displayName: name[0].toUpperCase() + name.slice(1), canonical: { durableId: canonical[name] || '' } }));
  const trip = { type: 'group', id: 'room-trip', roomId: 'room-trip', displayName: 'Weekend trip' };
  const launch = { type: 'group', id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room' };
  let left = false;
  const ctx = {
    IS_CAPIZ: true,
    globalThis: null,
    STUDIO_INTENT_WINDOW_MS: 1500,
    studioLastTrustedInputAt: activation ? 1000 : -Infinity,
    studioLastMenuChoiceAt: -Infinity,
    navigator: { userActivation: { isActive: true } },
    document: { body },
    settings: { sessionId: 'bc-juniper', activeProfile: 'bumble', botModeSelectedProfile: '', botModeEnabled: true },
    studioDirectChatsStored: true,
    botModeRoster: roster,
    botModeGroupChats: [trip, launch],
    activeGroupProjection: trip,
    activeGroupAbortController: { abort() {} },
    activeGroupRuntime: {},
    activeGroupMessages: [], activeGroupThreadId: '', activeGroupPendingNewThread: false, activeGroupExpandedThreads: new Set(),
    activeGroupGeneration: 0, botHistoryVisibleCount: 0, BOT_HISTORY_PAGE_SIZE: 40,
    activeRunControl: null, activeConversationTransport: 'dashboard-ws', backgroundGroupTurn: null,
    profileWsConnection: { wsSessionId: 'live-1', wsStoredSessionId: 'bc-juniper' }, remoteWsConnection: null, activeDashboardWsConnection: null,
    messages: [], sending: true,
    studioDirectOpenContext: null, studioDirectOpenError: null, studioOpeningProfile: '', studioNavGeneration: 0, studioDirectStartEl: null,
    studioRoomQueued: null, studioTeamMods: null, activeGroupThreadIdSet: null,
    els: { messages: { replaceChildren() {}, classList: { add() {}, remove() {} }, offsetWidth: 0 }, botChatIntro: { hidden: false } },
    t: (key) => key,
    tStudio,
    stripInvisibles: (s) => String(s),
    botProfileDisplayName: (row) => row.displayName || row.profileName,
    studioAgentName: (row) => (typeof row === 'string' ? row : row.displayName),
    studioServesProfile: () => true,
    studioServedList: () => null,
    studioToast: (t) => { log.toasts.push(t); },
    studioShowChatIfPageOpen: () => {},
    studioFocusComposer: () => {},
    localRunIsViewed: () => false,
    localTurnBlocksNavigation: () => (left ? blocksAfterLeave : Boolean(ctx.sending && ctx.activeGroupProjection)),
    releaseBackgroundLocalRun: () => {},
    studioReadOnlyTier: () => '',
    studioSyncWindowTitle: () => {},
    studioTeamChanged: () => {},
    studioListedRoomsSource: null,
    openBotProfile: async (row) => {
      log.calls.push(['openBotProfile', row.profileName]);
      if (openError) { ctx.studioDirectOpenError = openError; return false; }
      if (openResult) { body.classList.add('bot-mode-engaged'); ctx.settings.botModeSelectedProfile = row.profileName; }
      return openResult;
    },
    openBotGroupChat: async (row) => {
      log.calls.push(['openBotGroupChat', row.roomId]);
      if (!openRoomOk) return false;
      ctx.activeGroupProjection = row; body.classList.add('bot-mode-engaged'); return true;
    },
    groupThreadsFromProjection: () => [],
    startNewGroupThread: () => {},
    renderGroupThreadStrip: () => {},
    renderActiveProfileIndicator: () => {},
    nativeCall: async () => true,
    beginHermesBrowserDraft: async () => { log.calls.push('draft'); return { id: 'draft' }; },
    detachActiveGroupTurnForBackground: () => { log.calls.push('detach'); left = true; ctx.sending = false; ctx.activeGroupAbortController = null; ctx.backgroundGroupTurn = { roomId: ctx.activeGroupProjection?.roomId }; return true; },
    abortAttachedGroupTurn: () => {},
    markRunTerminal: (c) => c,
    resetActiveGroupTypingIndicator: () => {},
    studioNativeLocal: () => true,
    studioDraftSwapWanted: undefined,
  };
  delete ctx.studioDraftSwapWanted; // the draft swap is tested in fix-drafts.test.mjs
  ctx.globalThis = { __HS_BOOT: { dev: true }, __hsTeam: null, __hsStudio: null, navigator: ctx.navigator, performance: { now: () => 1200 } };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log };
}

test('core-3: a refused open (no click, new direct chat) leaves the answering room on screen', async () => {
  const s = sandbox({ activation: false, canonical: {} });
  assert.equal(await s.api.studioOpenDirectChat('atlas'), false);
  assert.ok(!s.log.calls.includes('detach'), 'the room was not left');
  assert.equal(s.ctx.activeGroupProjection?.roomId, 'room-trip', 'the room is still the open conversation');
  assert.equal(s.ctx.sending, true, 'its turn still belongs to the window');
  assert.ok(!s.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotProfile'));
  assert.match(String(s.log.toasts[0]?.title || ''), /Atlas/);
});

test('core-3: an allowed open leaves the room quietly (its turn keeps running) and opens the direct chat', async () => {
  const s = sandbox({ canonical: { desk: 'bc-desk' } });
  assert.equal(await s.api.studioOpenDirectChat('desk'), true, JSON.stringify(s.log));
  assert.ok(s.log.calls.includes('detach'), 'the room turn moved to the background');
  assert.ok(s.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotProfile' && c[1] === 'desk'));
});

test('core-3: an open that fails after the quiet leave goes back to the room', async () => {
  const s = sandbox({ canonical: { desk: 'bc-desk' }, openError: Object.assign(new Error('boom'), { studioCode: '' }) });
  assert.equal(await s.api.studioOpenDirectChat('desk'), false);
  assert.ok(s.log.calls.includes('detach'));
  assert.ok(s.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotGroupChat' && c[1] === 'room-trip'), JSON.stringify(s.log.calls));
  assert.ok(!s.log.calls.includes('draft'), 'no empty regular chat');
  const blocked = sandbox({ canonical: { desk: 'bc-desk' }, blocksAfterLeave: true });
  assert.equal(await blocked.api.studioOpenDirectChat('desk'), false);
  assert.ok(blocked.log.calls.some((c) => Array.isArray(c) && c[0] === 'openBotGroupChat' && c[1] === 'room-trip'), 'back to the room after a late refusal');
  const noRoom = sandbox({ canonical: { desk: 'bc-desk' }, openError: new Error('boom'), openRoomOk: false });
  assert.equal(await noRoom.api.studioOpenDirectChat('desk'), false);
  assert.ok(noRoom.log.calls.includes('draft'), 'the room can\'t be reopened: a clean new chat instead');
});

test('core-3: opening another room while one answers: a failed open goes back to the answering room', async () => {
  const s = sandbox({ openRoomOk: false });
  assert.equal(await s.api.studioOpenRoom('room-launch'), false);
  const opens = s.log.calls.filter((c) => Array.isArray(c) && c[0] === 'openBotGroupChat').map((c) => c[1]);
  assert.deepEqual(opens, ['room-launch', 'room-trip']);
  const ok = sandbox();
  assert.equal(await ok.api.studioOpenRoom('room-launch'), true);
  assert.equal(ok.ctx.activeGroupProjection.roomId, 'room-launch');
});

test('core-3: source order: the quiet leave comes after the refusals in studioOpenDirectChat', () => {
  const body = extractFunctions(SRC, ['studioOpenDirectChat']);
  const gate = body.indexOf("if (!known && (studioReadOnlyTier() || !gesture))");
  const leave = body.indexOf('if (roomAnswering) studioLeaveQuietly();');
  assert.ok(gate > 0 && leave > gate, 'leave after the known/gesture gate');
  assert.ok(body.indexOf('roomAnswering ? localRunIsViewed() : localTurnBlocksNavigation()') < leave);
});
