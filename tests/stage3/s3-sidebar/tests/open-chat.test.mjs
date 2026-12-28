// Opening a chat of the list: it is on screen at once, keeps its place, and nothing can be sent to the wrong chat meanwhile.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { groupSessionsForMenu, normalizeHermesSessions, sessionsWithRow } from '../../../../Capiz/Web/lib/common.mjs';
import { establishGatewaySession, WS_METHODS } from '../../../../Capiz/Web/lib/gateway-ws.mjs';
import { createKeptChats } from '../../../../Capiz/Web/lib/kept-chats.mjs';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const LISTED = normalizeHermesSessions({ sessions: [
  { id: 'tg', source: 'telegram', title: 'Groceries', last_active_at: 900, message_count: 2 },
  { id: 'a', source: 'local', title: 'Trip', last_active_at: 800, message_count: 2, parent_session_id: 'p' },
  { id: 'b', source: 'local', title: 'Kitchen', last_active_at: 700, message_count: 2 },
  { id: 'c', source: 'local', title: 'Garden', last_active_at: 700, message_count: 2 },
] });
const order = (rows) => groupSessionsForMenu(rows).flatMap((group) => [`[${group.source}]`, ...group.sessions.map((row) => row.id)]).join(' ');

test('a chat that is opened keeps its place, and so does its group', () => {
  const before = order(LISTED);
  assert.equal(before, '[telegram] tg [local] a b c');
  let rows = LISTED;
  for (const id of ['c', 'b', 'tg', 'a', 'c']) {
    rows = sessionsWithRow(rows, { ...rows.find((row) => row.id === id), model: 'm' });
    assert.equal(order(rows), before);
  }
  const again = normalizeHermesSessions({ sessions: LISTED });
  assert.deepEqual(again, LISTED, 'rows that were cleaned up before stay as they are');
  assert.equal(again[1].parentSessionId, 'p');
});

test('a new chat goes to the top, and one that goes on under another id takes over the place', () => {
  assert.equal(order(sessionsWithRow(LISTED, { id: 'new', source: 'local', title: 'New' })), '[local] new a b c [telegram] tg');
  const moved = sessionsWithRow(LISTED, { ...LISTED[2], id: 'b2' }, { replaces: 'b' });
  assert.equal(order(moved), '[telegram] tg [local] a b2 c');
});

test('a message moves a chat up', () => {
  const rows = LISTED.map((row) => (row.id === 'c' ? { ...row, lastActive: 950 } : row));
  assert.equal(order(normalizeHermesSessions({ sessions: rows })), '[local] c a b [telegram] tg');
});

test('the kept chats are copies, the last few only, and never one huge one', () => {
  const kept = createKeptChats({ maxChats: 2, maxChars: 200 });
  const rows = [{ role: 'user', content: 'hi' }];
  assert.equal(kept.keep('p\na', rows), false);
  assert.equal(kept.keep('p\na', [{ role: 'user', content: 'hi' }]), true, 'the same again');
  rows[0].content = 'changed later';
  assert.equal(kept.rows('p\na')[0].content, 'hi');
  kept.keep('p\nb', rows);
  kept.rows('p\na'); // used last, so b goes first
  kept.keep('p\nc', rows);
  assert.equal(kept.rows('p\nb'), null);
  assert.ok(kept.rows('p\na') && kept.rows('p\nc'));
  kept.keep('p\na', [{ role: 'user', content: 'x'.repeat(300) }]);
  assert.equal(kept.rows('p\na'), null);
  kept.forget((key) => key.endsWith('\nc'));
  assert.equal(kept.count, 0);
});

test('Hermes is asked for the messages once: the opening itself leaves them out', async () => {
  const sent = [];
  const client = (authority) => ({ readyPayload: { session_authority: authority }, request: async (method, params) => {
    sent.push(params);
    return { session_id: 'live', stored_session_id: 'a', running: false, pending: [], message_count: 4 };
  } });
  const opened = await establishGatewaySession({ client: client(true), storedSessionId: 'a', omitMessages: true });
  assert.equal(sent[0].omit_messages, true);
  assert.equal(opened.running, false);
  assert.equal(opened.messageCount, 4);
  await establishGatewaySession({ client: client(false), storedSessionId: 'a', omitMessages: true });
  assert.equal('omit_messages' in sent[1], false, 'an older gateway does not know it');
});

const FUNCS = ['openHermesSession', 'openHermesSessionNow', 'renderSessionHistoryLoading', 'studioShowOpening', 'studioKeptChatKey', 'studioForgetKeptChats',
  'studioCanOpenAtOnce', 'studioOpenAtOnce', 'studioOpeningFailed', 'studioChatIsOpening', 'studioChatIsOpen', 'fetchSessionMessagesQuietly',
  'loadSessionMessages', 'studioDraftKey', 'studioSwapDraft', 'studioDraftSwapWanted', 'studioWithDraftSwap', 'studioDraftSwapDone', 'studioDraftFollows',
  'askHermes', 'ensureRemoteWsSession', 'setModelRuntimeOption'];
const CODE = extractFunctions(readSidepanel(), FUNCS);

/** The real opening of sidepanel.js with a pretend Hermes: `answers[id]` = { rows, count, resume, history } (ms or an Error). */
function core(answers = {}) {
  const log = [];
  const said = (id) => ({ rows: [{ role: 'user', content: `words of ${id}` }], history: 5, resume: 5, running: false, storedId: id, ...answers[id] });
  const client = {
    readyState: 1,
    readyPayload: { session_authority: true },
    async request(method, params) {
      const id = params.session_id;
      const step = method === WS_METHODS.sessionHistory ? 'history' : 'resume';
      log.push(`${step} ${id}`);
      const answer = said(id);
      await wait(answer[step] instanceof Error ? 5 : answer[step]);
      if (answer[step] instanceof Error) throw answer[step];
      if (step === 'history') return { count: answer.count ?? answer.rows.length, messages: answer.rows };
      return { session_id: answer.storedId, stored_session_id: answer.storedId, profile: 'bumble', running: answer.running, pending: [], message_count: answer.messageCount ?? answer.rows.length };
    },
  };
  const connection = { client, baseUrl: 'http://127.0.0.1:1', wsSessionId: 'a', wsStoredSessionId: 'a', profile: 'bumble' };
  const none = () => {};
  const ctx = {
    console, setTimeout, clearTimeout, Promise, IS_CAPIZ: true, WS_METHODS,
    normalizeHermesSessions, sessionsWithRow, establishGatewaySession,
    settings: { sessionId: 'a', sessionTitle: 'Trip', model: 'one', remoteDashboardSession: { storedSessionId: 'a' } },
    availableSessions: LISTED, availableModels: [], activeDashboardWsConnection: connection, activeSessionRuntime: {},
    messages: [{ role: 'user', content: 'words of a' }], shown: ['words of a'], attachments: [], activeGroupMessages: [],
    sessionLoadRequestId: 0, activeGroupGeneration: 0, activeGroupProjection: null, activeGroupRuntime: null, liveSessionRosterScope: '', activeConversationTransport: '',
    sessionRoutesAvailable: true, studioOpening: null, studioHeldSend: 0, studioShownResult: null, studioKeptChats: createKeptChats(), STUDIO_OPENING_HINT_MS: 30,
    studioHalfOpen: null, studioOpeningProfile: '', sending: false, studioCurrentRunSteerInfo: null,
    studioParkedDrafts: new Map(), studioDraftSwap: null, studioDraftSwapDepth: 0, studioDraftCarryOnce: false, studioDraftFreshOnce: false,
    studioBootDraftPending: false, restoringComposerDraft: false, startupReadiness: { ready: true },
    els: {
      input: { value: '', setSelectionRange: none }, sessionMenu: {}, sessionMenuButton: { setAttribute: none },
      messages: { get childElementCount() { return ctx.shown.length; }, replaceChildren: () => { ctx.shown = []; }, append: (node) => ctx.shown.push(node.textContent) },
    },
    document: { createElement: () => ({ setAttribute: none }) },
    scopeRevision: { current: () => 1, isCurrent: () => true }, sessionLineage: { resolve: () => '' }, browserApi: { storage: { local: {} } },
    readLegacyForks: async () => ({}), resolveLegacyFork: () => null, isNamedHermesProfile: () => false, isRemoteWsMode: () => false,
    studioNativeLocal: () => true, studioReadOnlyTier: () => false, safeActiveProfile: () => 'bumble', studioActiveProfileName: () => 'bumble', studioOpenDirectProfile: () => '',
    ensureActiveDashboardWsConnection: async () => connection, usesDashboardWsChatTransport: () => true, chatTransportName: () => 'dashboard-ws', chatTransportIsDashboard: () => false,
    normalizeGatewayHistoryMessages: (result) => result.messages, normalizeMessageTimestamp: () => 0, isUnsavedBrowserDraftSession: () => false,
    loadRewindRecovery: () => null, composerDraftStorage: none, sessionFieldsFromRuntime: () => ({}), viewedSessionContextEntry: () => null,
    applyModelBindingForSession: (session) => { ctx.settings = { ...ctx.settings, model: session.model || 'default' }; },
    async commitFetchedSessionMessages(result, { sessionId, requestId, onlyIfChanged }) {
      if (requestId !== ctx.sessionLoadRequestId || ctx.settings.sessionId !== sessionId) return false;
      const same = ctx.studioKeptChats.keep(`bumble\n${sessionId}`, result.messages) || result === ctx.studioShownResult;
      ctx.studioShownResult = result;
      if (onlyIfChanged && same && ctx.messages.length) return true;
      ctx.messages = result.messages;
      ctx.renderMessagesFromStorage();
      return true;
    },
    renderMessagesFromStorage: () => { ctx.shown = ctx.messages.map((row) => row.content); log.push(`drawn ${ctx.shown}`); },
    studioIsReadOnlyRefusal: () => false, shouldPreserveDashboardTransport: () => true,
    studioToast: (toast) => log.push(`toast ${toast.kind}`), studioT: (key) => key, translateUiText: (text) => text, setStatus: (kind, title, detail) => { if (kind === 'error') log.push(`${title}: ${detail}`); }, addMessage: (role, text) => log.push(text),
    setPackedBrowserSettings: async () => {}, saveSessionBindingForActiveScope: async () => {}, activateCurrentDelegationSession: async () => {},
    saveMessagesForActiveScope: async () => log.push(`saved ${ctx.messages.map((row) => row.content)}`),
    parseBrowserCommand: () => ({ kind: 'native' }), executeNativeBrowserCommand: async () => { log.push(`sent to ${connection.wsSessionId}`); return true; },
    currentEffectiveModelBinding: () => null, remoteStoredSessionIdForGateway: (remote) => remote.storedSessionId, isDefaultBrowserSessionTitle: () => true,
    currentDashboardModelParams: () => ({}), normalizeReasoningEffort: () => '', normalizeFastMode: () => false, promptController: { bindSession: none },
    requestSessionRuntimeStatus: async () => ({}), runtimeModelFromSessionStatus: none, sessionModelBindingFromRuntime: () => null,
    attachLiveSessionIfRunning: async () => {}, studioResumeParkedSteers: async () => {}, hydrateRestSubagentSnapshot: async () => {},
  };
  for (const name of ['studioLeaveQuietly', 'detachLiveSession', 'detachGroupTurnForNavigation', 'hideFirstPrompt', 'rememberSessionAssistantStyles', 'applyModelOptionsForSession',
    'renderModelOptions', 'renderContextWindow', 'updateSessionLabel', 'renderSessionMenu', 'updateComposerBusyState', 'rememberLiveSessionAlias', 'refreshSessionContextTelemetry',
    'scheduleLiveSessionPoll', 'studioLoadParkedDrafts', 'studioSaveParkedDrafts', 'persistCurrentComposerDraft', 'renderAttachments', 'renderSkillSuggestions', 'syncComposerFrame',
    'sessionDisplayName']) ctx[name] = none;
  vm.runInContext(CODE, vm.createContext(ctx));
  return { ctx, log, connection, open: (id) => ctx.openHermesSession(ctx.availableSessions.find((row) => row.id === id)) };
}

test('the clicked chat is open at once, its messages come before the socket is attached, and they are drawn once', async () => {
  const s = core({ b: { resume: 60 } });
  const opened = s.open('b');
  await wait(1);
  assert.equal(s.ctx.settings.sessionId, 'b');
  assert.equal(s.connection.wsSessionId, '', 'the socket holds no other chat meanwhile');
  assert.deepEqual([...s.ctx.shown], [], 'no picture in front of it');
  await wait(25);
  assert.deepEqual([...s.ctx.shown], ['words of b']);
  assert.equal(s.connection.wsSessionId, '', 'shown before the socket is attached');
  assert.equal(await opened, true);
  assert.equal(s.connection.wsSessionId, 'b');
  assert.deepEqual(s.log, ['history b', 'drawn words of b', 'resume b']);
  assert.equal(order(s.ctx.availableSessions), order(LISTED));
});

test('a chat that was open a moment ago is there without waiting, and only a change is drawn', async () => {
  const s = core({ a: { history: 40 }, b: { history: 40 } });
  await s.open('b');
  await s.open('a');
  s.log.length = 0;
  const opened = s.open('b');
  await wait(5);
  assert.deepEqual([...s.ctx.shown], ['words of b']);
  await opened;
  assert.deepEqual(s.log.filter((line) => line.startsWith('drawn')), ['drawn words of b']);
});

test('what ran or arrived meanwhile is read again after the socket is attached', async () => {
  for (const answer of [{ running: true }, { messageCount: 7 }]) {
    const s = core({ b: answer });
    await s.open('b');
    assert.deepEqual(s.log.filter((line) => line.startsWith('history')), ['history b', 'history b']);
  }
});

test('a message waits until the chat is open, once, and stays when another chat was opened', async () => {
  const s = core({ b: { resume: 50 }, c: { resume: 5 } });
  const opened = s.open('b');
  await wait(1);
  const first = s.ctx.studioChatIsOpen();
  assert.equal(await s.ctx.studioChatIsOpen(), false, 'Return pressed twice sends once');
  assert.equal(s.connection.wsSessionId, '');
  assert.equal(await first, true);
  assert.equal(s.connection.wsSessionId, 'b');
  await opened;
  assert.equal(await s.ctx.studioChatIsOpen(), true, 'nothing to wait for');

  void s.open('a');
  await wait(1);
  const held = s.ctx.studioChatIsOpen();
  await s.open('c');
  assert.equal(await held, false);
  assert.equal(s.connection.wsSessionId, 'c');
});

test('quick clicks: the last one wins, and the chats passed over are not attached', async () => {
  const s = core({ b: { history: 20 }, tg: { history: 20 } });
  void s.open('b'); void s.open('tg');
  await s.open('c');
  await wait(60);
  assert.equal(s.ctx.settings.sessionId, 'c');
  assert.deepEqual([...s.ctx.shown], ['words of c']);
  assert.deepEqual(s.log.filter((line) => line.startsWith('resume')), ['resume c']);
});

test('each chat has its own draft from the first moment on, also when a click overtakes another', async () => {
  const s = core({ b: { resume: 40 } });
  const field = s.ctx.els.input;
  field.value = 'for a';
  void s.open('b');
  await wait(1);
  assert.equal(field.value, '');
  field.value = 'for b';
  await s.open('c');
  assert.equal(field.value, '');
  await wait(60);
  assert.equal(s.ctx.studioDraftSwapDepth, 0);
  await s.open('b');
  assert.equal(field.value, 'for b');
  await s.open('a');
  assert.equal(field.value, 'for a');
});

test('a chat Hermes will not open gives way to the one before, with its draft and its socket', async () => {
  const s = core({ b: { history: new Error('not_found'), resume: new Error('not_found') } });
  s.ctx.els.input.value = 'for a';
  assert.equal(await s.open('b'), false);
  assert.equal(s.ctx.settings.sessionId, 'a');
  assert.equal(s.ctx.settings.model, 'one');
  assert.equal(s.ctx.settings.remoteDashboardSession.storedSessionId, 'a');
  assert.equal(s.connection.wsSessionId, 'a');
  assert.equal(s.ctx.els.input.value, 'for a');
  assert.deepEqual([...s.ctx.shown], ['words of a']);
  assert.ok(s.log.includes('toast error'));
});

test('the way back leads to the last chat that was really open, also after a double click or a third chat', async () => {
  const gone = { history: new Error('not_found'), resume: new Error('not_found') };
  for (const clicks of [['b', 'b'], ['b', 'c'], ['b', 'c', 'b']]) {
    const s = core({ b: gone, c: gone });
    const opened = clicks.map((id) => s.open(id));
    assert.equal(await opened.at(-1), false);
    await wait(20);
    assert.equal(s.ctx.settings.sessionId, 'a', clicks.join());
    assert.equal(s.connection.wsSessionId, 'a');
    assert.deepEqual([...s.ctx.shown], ['words of a']);
    assert.equal(s.log.filter((line) => line.startsWith('toast')).length, 1);
    assert.equal(s.log.filter((line) => line.startsWith('saved')).at(-1), 'saved words of a', 'a chat that would not open is not kept on disk');
  }
});

test('a chat that fails after the view moved on to a room or another agent changes nothing there', async () => {
  for (const move of [{ activeGroupProjection: { id: 'r' } }, { studioOpeningProfile: 'desk' }]) {
    const s = core({ b: { history: new Error('timeout'), resume: new Error('timeout') } });
    const opened = s.open('b');
    await wait(1);
    Object.assign(s.ctx, move);
    s.log.length = 0;
    assert.equal(await opened, false);
    assert.equal(s.ctx.settings.sessionId, 'b');
    assert.equal(s.log.some((line) => /^(drawn|toast)/.test(line)), false);
  }
});

test('what was typed in a room stays with the room, whichever chat is clicked', async () => {
  for (const next of ['b', 'a']) {
    const s = core();
    const field = s.ctx.els.input;
    s.ctx.studioActiveRoomId = () => 'R';
    s.ctx.activeGroupProjection = { id: 'R' };
    s.ctx.studioParkedDrafts.set('chat:bumble:a', { text: 'own words of a', attachments: [] });
    field.value = 'for the room';
    await s.open(next);
    assert.equal(field.value, next === 'a' ? 'own words of a' : '');
    assert.equal(s.ctx.studioParkedDrafts.get('room:R').text, 'for the room');
    assert.equal(s.ctx.studioParkedDrafts.get('chat:bumble:a')?.text, next === 'a' ? undefined : 'own words of a');
    assert.equal(s.ctx.studioDraftSwapDepth, 0);
  }
});

test('a message that waited goes out as it was, or not at all', async () => {
  for (const change of [null, (ctx) => { ctx.els.input.value += ' and more'; }, (ctx) => { ctx.attachments = [{ name: 'photo' }]; }]) {
    const s = core({ b: { resume: 30 } });
    void s.open('b');
    await wait(1);
    s.ctx.els.input.value = 'hello';
    const sent = s.ctx.askHermes('hello', []);
    await wait(5);
    change?.(s.ctx);
    assert.equal(await sent, !change);
    assert.deepEqual(s.log.filter((line) => line.startsWith('sent')), change ? [] : ['sent to b']);
  }
});

test('a chat with a message Hermes has not taken yet stays the open one until the other is attached', async () => {
  const s = core({ b: { resume: 30 } });
  s.ctx.sending = true;
  const opened = s.open('b');
  await wait(10);
  assert.equal(s.ctx.settings.sessionId, 'a');
  assert.equal(s.connection.wsSessionId, 'a');
  await opened;
  assert.equal(s.ctx.settings.sessionId, 'b');
});

test('an attach that comes back late does not take over the chat that is open now', async () => {
  const s = core({ b: { resume: 20 } });
  s.connection.wsSessionId = '';
  s.ctx.settings = { ...s.ctx.settings, sessionId: 'b', remoteDashboardSession: { storedSessionId: 'b' } };
  const late = s.ctx.ensureRemoteWsSession(s.connection);
  await wait(1);
  s.ctx.settings = { ...s.ctx.settings, sessionId: 'new', remoteDashboardSession: { storedSessionId: '' } };
  assert.equal(await late, 'b', 'who asked gets the chat they asked for');
  assert.equal(s.connection.wsSessionId, '');
  assert.equal(s.ctx.settings.sessionId, 'new');
  assert.equal(s.ctx.settings.remoteDashboardSession.storedSessionId, '');
});

test('a thinking level picked meanwhile goes to the chat once it is attached', async () => {
  const s = core({ b: { resume: 20 } });
  const opened = s.open('b');
  await wait(1);
  s.ctx.setModelRuntimeOption('reasoningEffort', 'high');
  s.ctx.setModelRuntimeOption = (key, value) => s.log.push(`option ${key} ${value} for ${s.connection.wsSessionId}`);
  await opened;
  await wait(1);
  assert.deepEqual(s.log.filter((line) => line.startsWith('option')), ['option reasoningEffort high for b']);
});

test('a chat Hermes continues under another id: its messages are read again and the typed words stay', async () => {
  const s = core({ b: { storedId: 'b2', resume: 30 }, b2: { rows: [{ role: 'user', content: 'the rest' }] } });
  const opened = s.open('b');
  await wait(1);
  s.ctx.els.input.value = 'typed early';
  const held = s.ctx.studioChatIsOpen();
  await opened;
  assert.equal(await held, true);
  assert.equal(s.ctx.settings.sessionId, 'b2');
  assert.equal(s.ctx.els.input.value, 'typed early');
  assert.deepEqual([...s.ctx.shown], ['the rest']);
});

test('only a slow opening says so, in one quiet line', async () => {
  const s = core({ b: { history: 80 } });
  const opened = s.open('b');
  await wait(15);
  assert.deepEqual([...s.ctx.shown], []);
  await wait(35);
  assert.deepEqual([...s.ctx.shown], ['studio.core.subtitleOpening']);
  await opened;
  assert.deepEqual([...s.ctx.shown], ['words of b']);
});

test('nothing that talks to the open chat starts while it is still opening', () => {
  for (const name of ['askHermes', 'steerCurrentDraft', 'executeNativeBrowserCommand']) {
    assert.match(extractFunctions(readSidepanel(), [name]), /if \(IS_CAPIZ && studioChatIsOpening\(\) && !\(await studioChatIsOpen\(\)\)\) return false;/, name);
  }
});
