// Runs the real Capiz steer-ledger code from sidepanel.js in a vm sandbox with a fake gateway client.
// Run: node --test <this file>
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, extractConstLine, readSidepanel } from './extract.mjs';
import * as ledger from '../../../Capiz/Web/lib/steer-ledger.mjs';
import { messageDisplayText } from '../../../Capiz/Web/lib/common.mjs';
import { normalizeGatewayHistoryMessages, WS_METHODS } from '../../../Capiz/Web/lib/gateway-ws.mjs';
import { dashboardTerminalStatus, RUN_CONTROL_PHASES } from '../../../Capiz/Web/lib/run-control-lifecycle.mjs';

const SRC = readSidepanel();
const FUNCS = [
  'restoreBackendQueuedSteerDraft', 'studioSteerEntries', 'studioSyncPendingSteerText', 'studioRecordSteer',
  'studioAwaitSteerRunEnded', 'studioSteerClient', 'studioReadSteerHistory', 'studioReceiptHoldsSteer',
  'studioDecideSteer', 'studioDeliverSteerOutcomes', 'studioResolveSessionSteers', 'studioResumeParkedSteers',
  'studioSettleAttachSteers', 'settleActiveRunTerminal', 'detachLiveSession', 'steerRejectedError',
  'sendSteerText', 'studioReportSteerSendFailure',
  'studioEnsureSteerLedgerRestored', 'studioPersistSteerLedger', 'studioChatRunIsActive', 'studioTerminalOutcome',
  'studioSteerEntryNotice',
];
const CODE = `
let settings = { sessionId: 'chat-1' };
let messages = [];
let pendingSteerText = '';
const studioSteerLedger = new Map();
let studioSteerSeq = 0;
let studioCurrentRunSteerInfo = null;
let studioSteerInFlightText = '';
const returnedSteerDrafts = new Set();
let queuedTurn = null;
let activeRunControl = null;
let sending = false;
let liveAttach = null;
let liveAttachGeneration = 0;
let activeDashboardWsConnection = null;
let activeAbortController = null;
let activeRunId = '';
let sessionLoadRequestId = 1;
${extractConstLine(SRC, 'STUDIO_STEER_NOTICE_ORDER')}
${extractConstLine(SRC, 'STUDIO_STEER_LEDGER_KEY')}
let studioSteerLedgerRestored = false;
${extractFunctions(SRC, FUNCS)}
globalThis.__api = {
  get: (k) => eval(k),
  set: (k, v) => { eval(k + ' = v'); },
  ${FUNCS.join(', ')},
};
`;

function fakeStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), flush() {} };
}

function sandbox({ client, flushImpl, storage = fakeStorage() } = {}) {
  const log = { toasts: [], status: [], persisted: 0, flushes: [], order: [] };
  const els = { input: { value: '', focus() {} }, messages: null };
  const ctx = {
    console: { ...console, warn() {} }, setTimeout,
    persistentStorageFor: () => storage, clearTimeout, Promise, Map, Set, Date, JSON, Error, Number, String, Boolean, Array, Object, RegExp,
    IS_CAPIZ: true,
    els,
    ...ledger,
    messageDisplayText,
    normalizeGatewayHistoryMessages,
    WS_METHODS,
    dashboardTerminalStatus,
    RUN_CONTROL_PHASES,
    runControlRequestWithTimeout: (op) => op(),
    readGatewaySessionStatus: async (c) => ({ status: c.running ? 'running' : 'idle' }),
    readSessionExecutionGeneration: async (c) => (Number.isInteger(c.generation) ? c.generation : null),
    isStaleGenerationError: (e) => e?.data?.reason === 'stale_generation',
    safeActiveProfile: () => 'default',
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ensureActiveDashboardWsConnection: async () => ({ client }),
    persistCurrentComposerDraft: () => { log.persisted += 1; },
    renderSkillSuggestions() {}, updateComposerBusyState() {}, renderContextWindow() {}, recheckBuildIdentityAfterUpdateTurn() {},
    renderSteerNotice: () => ctx.__api.studioSyncPendingSteerText(),
    setStatus: (kind, title, detail) => log.status.push({ kind, title, detail }),
    showOperationToast: (t) => { log.toasts.push(t); log.order.push(`toast:${t.title}`); },
    liveIdForRunSettle: () => '',
    promptController: { settleScope() {} },
    shouldAutoFlushQueuedTurn: (q) => Boolean(q?.autoSend),
    flushQueuedTurnForSession: async (sessionId) => {
      const q = ctx.__api.get('queuedTurn');
      if (!q?.autoSend) return false;
      q.autoSend = false;
      log.order.push('flush');
      log.flushes.push({ composer: els.input.value });
      ctx.__api.set('sending', true); // the queued turn is on its way
      ctx.__api.set('queuedTurn', null);
      if (flushImpl) await flushImpl();
      return true;
    },
    // sendSteerText deps
    viewedSessionIsRunning: () => true,
    localRunIsViewed: () => true,
    scopeRevision: { current: () => 1, isCurrent: () => true },
    usesDashboardWsChatTransport: () => true,
    ensureRemoteWsSession: async () => 'live-1',
    sessionSteerParams: async (_c, sessionId, text, { generation }) => ({ session_id: sessionId, execution_generation: generation, text }),
    canSteerActiveRun: () => true,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const api = ctx.__api;
  api.set('activeDashboardWsConnection', { client, wsSessionId: 'live-1', wsStoredSessionId: 'chat-1' });
  return { api, log, els, storage };
}

const OPEN = '[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position; not tool output and not a new delivery when replayed from conversation history]';
const STEER = 'Mention a cup of tea in the next paragraph.';
const promptRow = (row_id, text, sub) => ({ role: 'user', text, row_id, display_metadata: { gateway_input_owner: 'o', submission_id: sub } });

function fakeClient({ history = [], historyDelayMs = 0, historyError = false, receipt = null, running = false, generation = 4 } = {}) {
  const calls = [];
  const client = {
    readyState: 1, running, generation, calls,
    sessionProfileFor: () => 'default',
    request: async (method, params) => {
      calls.push({ method, params });
      if (method === WS_METHODS.sessionHistory) {
        if (historyDelayMs) await new Promise((r) => setTimeout(r, historyDelayMs));
        if (historyError) throw new Error('history unreadable');
        return { messages: typeof history === 'function' ? history() : history };
      }
      if (method === 'prompt.receipt') return receipt || { status: 'completed', result: { final_response: 'x' } };
      if (method === WS_METHODS.sessionSteer && client.steerGate) await client.steerGate;
      if (method === WS_METHODS.sessionSteer) return client.steerResult || { status: 'queued', text: params.text, execution_generation: params.execution_generation };
      throw new Error(`unexpected ${method}`);
    },
  };
  return client;
}

function ownRun(api, { stop = false, terminalSeen = true, interrupted = false, sub = 'sub-1' } = {}) {
  const run = { sessionId: 'chat-1', liveId: 'live-1', submissionId: sub, admissionId: 'adm-1', generation: 4, promptText: 'Write a story', terminalSeen, interrupted, settled: false };
  api.set('studioCurrentRunSteerInfo', run);
  api.set('sending', true);
  api.set('activeRunControl', { phase: RUN_CONTROL_PHASES.TERMINAL, writerLease: 'released', sessionId: 'chat-1', scopeRevisionId: 1, ...(stop ? { stopRequestedAt: Date.now() } : {}) });
  return run;
}

async function steer(api, text = STEER) {
  assert.equal(await api.sendSteerText(text), true);
}

const earlier = [promptRow(10, STEER, 'old'), { role: 'assistant', text: 'ok', row_id: 11 }];

test('a) applied at a tool boundary: no toast, nothing returned', async () => {
  const client = fakeClient({ history: [...earlier, promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: '', row_id: 21 }, { role: 'tool', text: '{}', row_id: 22 }, { role: 'user', text: STEER, display_kind: 'steer', row_id: 23 }, { role: 'assistant', text: 'tea story', row_id: 24 }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api);
  await steer(api);
  assert.equal(api.get('studioSteerLedger').size, 1);
  assert.equal(api.get('pendingSteerText'), STEER);
  await api.settleActiveRunTerminal();
  assert.equal(log.toasts.length, 0);
  assert.equal(els.input.value, '');
  assert.equal(api.get('studioSteerLedger').size, 0);
  assert.equal(api.get('pendingSteerText'), '');
});

test('b) follow-up after a normal finish: no toast, nothing returned', async () => {
  const client = fakeClient({ history: [...earlier, promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'story', row_id: 21 }, { role: 'user', text: STEER, row_id: 22 }, { role: 'assistant', text: 'About your follow-up', row_id: 23 }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api);
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts, []);
  assert.equal(els.input.value, '');
  assert.equal(api.get('studioSteerLedger').size, 0);
});

test('c) Stop before Hermes read it: one "Steer not used", text back and saved', async () => {
  const client = fakeClient({ history: [...earlier, promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: false });
  await steer(api);
  await api.settleActiveRunTerminal();
  await api.settleActiveRunTerminal(); // the stream's finally settles again: still once
  assert.equal(log.toasts.length, 1);
  assert.equal(log.toasts[0].title, 'Steer not used');
  assert.match(log.toasts[0].detail, /You stopped the run/);
  assert.equal(els.input.value, STEER);
  assert.ok(log.persisted >= 1);
});

test('d1) Stop raced a normal finish (status complete, no row): "Steer not used"', async () => {
  const client = fakeClient({ history: [promptRow(20, 'story race', 'sub-1'), { role: 'assistant', text: 'full story', row_id: 21, finish_reason: 'stop' }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true });
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.equal(els.input.value, STEER);
});

test('d2) Stop at follow-up start: "Steer saved, not answered", nothing returned', async () => {
  const client = fakeClient({ history: [promptRow(20, 'story race', 'sub-1'), { role: 'assistant', text: 'full story', row_id: 21 }, { role: 'user', text: STEER, row_id: 22 }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true, interrupted: true });
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer saved, not answered']);
  assert.equal(els.input.value, '');
});

test('e) steer, queued message, Stop: steer returns BEFORE the queued message is flushed', async () => {
  const client = fakeClient({ historyDelayMs: 300, history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: false });
  await steer(api);
  api.set('queuedTurn', { text: 'queued message', autoSend: true, sessionId: 'chat-1' });
  await Promise.all([api.settleActiveRunTerminal(), api.settleActiveRunTerminal()]);
  assert.deepEqual(log.order, ['toast:Steer not used', 'flush']);
  assert.equal(log.flushes.length, 1);
  assert.equal(els.input.value, STEER);
});

test('e) slow gateway: queue flushes after 4 s, the steer still comes back while the new turn is sending', async () => {
  const client = fakeClient({ historyDelayMs: 4600, history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'Once', row_id: 21 }, promptRow(22, 'queued message', 'sub-2')] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true });
  await steer(api);
  api.set('queuedTurn', { text: 'queued message', autoSend: true, sessionId: 'chat-1' });
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.order, ['flush']);
  assert.equal(api.get('sending'), true);
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(log.order, ['flush', 'toast:Steer not used']);
  assert.equal(els.input.value, STEER);
});

test('f) followed run (attach) stopped: decided on detach, once', async () => {
  const client = fakeClient({ history: [...earlier, promptRow(20, 'Write a story', 'sub-x'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  api.set('messages', [...earlier, { role: 'user', content: 'Write a story', row_id: 20 }]);
  const attach = { sessionId: 'chat-1', liveId: 'live-1', client, executionGeneration: 4, dispose() {} };
  api.set('liveAttach', attach);
  await steer(api);
  const entry = [...api.get('studioSteerLedger').values()][0];
  assert.equal(entry.viaAttach, true);
  assert.equal(entry.anchorRowId, 20);
  attach.finished = true;
  attach.userStopped = true;
  api.detachLiveSession();
  await attach.steerResolution;
  api.detachLiveSession();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.match(log.toasts[0].detail, /You stopped the run/);
  assert.equal(els.input.value, STEER);
});

test('f) followed run left mid-run: parked, then decided when the chat is opened and idle', async () => {
  const client = fakeClient({ running: true, history: [promptRow(20, 'Write a story', 'sub-x'), { role: 'assistant', text: 'story', row_id: 21 }, { role: 'user', text: STEER, row_id: 22 }, { role: 'assistant', text: 'tea', row_id: 23 }] });
  const { api, log, els } = sandbox({ client });
  api.set('messages', [{ role: 'user', content: 'Write a story', row_id: 20 }]);
  const attach = { sessionId: 'chat-1', liveId: 'live-1', client, executionGeneration: 4, dispose() {} };
  api.set('liveAttach', attach);
  await steer(api);
  api.detachLiveSession(); // view moved away, run still going
  const entry = [...api.get('studioSteerLedger').values()][0];
  assert.equal(entry.parked, true);
  assert.equal(entry.state, 'sent');
  assert.equal(await api.studioResumeParkedSteers('chat-1'), false, 'still running: left for the attach');
  client.running = false;
  assert.equal(await api.studioResumeParkedSteers('chat-1'), true);
  assert.equal(api.get('studioSteerLedger').size, 0);
  assert.deepEqual(log.toasts, []);
  assert.equal(els.input.value, '');
});

test('steer-receipt: handed back on the receipt -> "Steer returned"', async () => {
  const client = fakeClient({ history: [promptRow(20, 'steer-receipt', 'sub-1'), { role: 'assistant', text: 'done', row_id: 21 }], receipt: { status: 'completed', result: { final_response: 'done', pending_steer: STEER } } });
  const { api, log, els } = sandbox({ client });
  ownRun(api);
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer returned']);
  assert.equal(els.input.value, STEER);
  const receiptCall = client.calls.find((c) => c.method === 'prompt.receipt');
  assert.deepEqual({ ...receiptCall.params }, { session_id: 'live-1', admission_id: 'adm-1', include_result: true, profile: 'default' });
});

test('normal finish, no row, no Stop -> "Steer arrived late": kept, carried, nothing returned', async () => {
  const client = fakeClient({ history: [promptRow(20, 'p', 'sub-1'), { role: 'assistant', text: 'done', row_id: 21 }] });
  const { api, log, els, storage } = sandbox({ client });
  ownRun(api);
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late']);
  assert.equal(els.input.value, '');
  const [entry] = api.get('studioSteerLedger').values();
  assert.equal(entry.state, 'sent');
  assert.equal(entry.carried, true);
  assert.equal(entry.anchorRowId, 21);
  assert.equal(entry.run, null);
  assert.match(storage.getItem('hermesStudio.steerLedger.v1'), /"carried":true/);
});

test('history unreadable -> "Steer status unknown", text returned', async () => {
  const client = fakeClient({ historyError: true });
  const { api, log, els } = sandbox({ client });
  ownRun(api);
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer status unknown']);
  assert.equal(els.input.value, STEER);
});

test('run still on the same generation: waits, then decides when it ends', async () => {
  const client = fakeClient({ running: true, history: [promptRow(20, 'p', 'sub-1'), { role: 'assistant', text: 'a', row_id: 21 }, { role: 'user', text: STEER, row_id: 22 }, { role: 'assistant', text: 'b', row_id: 23 }] });
  const { api, log } = sandbox({ client });
  ownRun(api, { terminalSeen: false });
  await steer(api);
  setTimeout(() => { client.running = false; }, 1000);
  const t0 = Date.now();
  await api.settleActiveRunTerminal();
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(Date.now() - t0 >= 900);
  assert.equal(api.get('studioSteerLedger').size, 0);
  assert.deepEqual(log.toasts, []);
});

test('decided while another chat is on screen: given back when that chat is opened', async () => {
  const client = fakeClient({ history: [promptRow(20, 'p', 'sub-1'), { role: 'assistant', text: 'a', row_id: 21, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, interrupted: true });
  await steer(api);
  api.set('settings', { sessionId: 'chat-2' });
  await api.settleActiveRunTerminal();
  assert.equal(log.toasts.length, 0);
  assert.equal(els.input.value, '');
  api.set('settings', { sessionId: 'chat-1' });
  await api.studioResumeParkedSteers('chat-1');
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.equal(els.input.value, STEER);
  assert.equal(api.get('studioSteerLedger').size, 0);
});

test('two steers in one run, one stored and one dropped: one toast, only the dropped text returns', async () => {
  const client = fakeClient({ history: [promptRow(20, 'p', 'sub-1'), { role: 'tool', text: '{}', row_id: 21 }, { role: 'user', text: `${OPEN}\nfirst steer\n[/OUT-OF-BAND USER MESSAGE]`, display_kind: 'steer', row_id: 22 }, { role: 'assistant', text: 'x', row_id: 23, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true });
  await steer(api, 'first steer');
  await steer(api, 'second steer');
  assert.equal(api.get('pendingSteerText'), 'first steer\n\nsecond steer');
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.equal(els.input.value, 'second steer');
});

test('rejected steer: no ledger entry, "Steer not delivered" toast via the reporter', async () => {
  const client = fakeClient();
  client.steerResult = { status: 'rejected', delivered: false };
  const { api, log } = sandbox({ client });
  ownRun(api);
  await assert.rejects(api.sendSteerText(STEER), (e) => e.steerRejected === true);
  assert.equal(api.get('studioSteerLedger').size, 0);
  assert.equal(api.get('studioSteerInFlightText'), '');
  api.studioReportSteerSendFailure(Object.assign(new Error('Hermes could not queue'), { steerRejected: true }));
  api.studioReportSteerSendFailure(Object.assign(new Error('stale_generation'), { data: { reason: 'stale_generation' } }));
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not delivered', 'Run already ended']);
});

// ── review round 3 (late steer, record races, persistence) ──────────────────────────────────

async function lateThenNext(nextRows, { stop = false, interrupted = false } = {}) {
  let rows = [promptRow(20, 'p', 'sub-1'), { role: 'assistant', text: 'done', row_id: 21 }];
  const client = fakeClient({ history: () => rows });
  const box = sandbox({ client });
  const { api } = box;
  ownRun(api);
  await steer(api);
  await api.settleActiveRunTerminal();
  // An idle reopen before the next message: still carried, nothing said.
  assert.equal(await api.studioResumeParkedSteers('chat-1'), true);
  assert.equal(api.get('studioSteerLedger').size, 1);
  assert.equal(box.log.toasts.length, 1);
  // The next run of the chat.
  rows = [...rows, ...nextRows];
  const run2 = { sessionId: 'chat-1', liveId: 'live-1', submissionId: 'sub-2', admissionId: 'adm-2', generation: 5, promptText: 'next', terminalSeen: true, interrupted, settled: false };
  api.set('studioCurrentRunSteerInfo', run2);
  api.set('activeRunControl', { phase: RUN_CONTROL_PHASES.TERMINAL, writerLease: 'released', sessionId: 'chat-1', scopeRevisionId: 1, ...(stop ? { stopRequestedAt: Date.now() } : {}) });
  await api.settleActiveRunTerminal();
  return box;
}

test('late steer read by the next run (follow-up row) -> "Earlier steer used", ledger empty', async () => {
  const { api, log, els } = await lateThenNext([promptRow(22, 'next', 'sub-2'), { role: 'assistant', text: 'r', row_id: 23 }, { role: 'user', text: STEER, row_id: 24 }, { role: 'assistant', text: 'tea', row_id: 25 }]);
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late', 'Earlier steer used']);
  assert.equal(els.input.value, '');
  assert.equal(api.get('studioSteerLedger').size, 0);
});

test('late steer read at the next run tool step -> "Earlier steer used"', async () => {
  const { log } = await lateThenNext([promptRow(22, 'next', 'sub-2'), { role: 'tool', text: '{}', row_id: 23 }, { role: 'user', text: STEER, display_kind: 'steer', row_id: 24 }, { role: 'assistant', text: 'tea', row_id: 25 }]);
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late', 'Earlier steer used']);
});

test('late steer, next run stopped before reading it -> "Steer not used", text back', async () => {
  const { log, els } = await lateThenNext([promptRow(22, 'next', 'sub-2'), { role: 'assistant', text: 'r', row_id: 23, finish_reason: 'interrupted' }], { stop: true, interrupted: true });
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late', 'Steer not used']);
  assert.equal(els.input.value, STEER);
});

test('late steer, next run ends normally without it -> "Steer status unknown", text back', async () => {
  const { log, els } = await lateThenNext([promptRow(22, 'next', 'sub-2'), { role: 'assistant', text: 'r', row_id: 23 }]);
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late', 'Steer status unknown']);
  assert.equal(els.input.value, STEER);
});

test('follow-up cap requeued it as a carry-over turn (plain row, no submission id) -> "Earlier steer used"', async () => {
  const { log } = await lateThenNext([{ role: 'user', text: STEER, row_id: 22 }, { role: 'assistant', text: 'tea', row_id: 23 }]);
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late', 'Earlier steer used']);
});

test('chat switch while session.steer is in flight: filed under the run chat with its anchor', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'x', row_id: 21 }, { role: 'user', text: STEER, row_id: 22 }, { role: 'assistant', text: 'y', row_id: 23 }] });
  let open; client.steerGate = new Promise((r) => { open = r; });
  const { api } = sandbox({ client });
  const run = ownRun(api);
  api.set('messages', [{ role: 'user', content: 'Write a story', row_id: 20 }]);
  const sent = api.sendSteerText(STEER);
  await new Promise((r) => setTimeout(r, 20));
  api.set('settings', { sessionId: 'chat-2' });
  api.set('messages', [{ role: 'user', content: 'other chat', row_id: 900 }]);
  open();
  assert.equal(await sent, true);
  const [entry] = api.get('studioSteerLedger').values();
  assert.equal(entry.storedSessionId, 'chat-1');
  assert.equal(entry.run, run);
  assert.equal(entry.anchorRowId, 20);
});

test('Stop settled the run before the steer reply arrived: decided right away ("Steer not used")', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted' }] });
  let open; client.steerGate = new Promise((r) => { open = r; });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true, interrupted: true });
  els.input.value = STEER;
  const sent = api.sendSteerText(STEER);
  await new Promise((r) => setTimeout(r, 20));
  await api.settleActiveRunTerminal(); // nothing in the ledger yet
  assert.equal(log.toasts.length, 0);
  open();
  assert.equal(await sent, true);
  els.input.value = ''; // steerCurrentDraft clears the composer once the steer is accepted
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.equal(els.input.value, STEER);
  assert.equal(api.get('studioSteerLedger').size, 0);
});

test('relaunch: an undecided steer is restored from storage and decided when its chat is opened', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted', display_metadata: { interrupted: true } }] });
  const first = sandbox({ client });
  ownRun(first.api, { terminalSeen: false });
  await steer(first.api);
  const saved = first.storage.getItem('hermesStudio.steerLedger.v1');
  assert.match(saved, /sub-1/);
  // The app quits here. Next launch, same storage:
  const second = sandbox({ client, storage: first.storage });
  assert.equal(second.api.studioSteerEntries('chat-1').length, 1);
  assert.equal(await second.api.studioResumeParkedSteers('chat-1'), true);
  assert.deepEqual(second.log.toasts.map((t) => t.title), ['Steer status unknown']);
  assert.equal(second.els.input.value, STEER);
  assert.equal(first.storage.getItem('hermesStudio.steerLedger.v1'), null);
});

test('relaunch: a restored steer that Hermes stored is decided quietly', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-1'), { role: 'tool', text: '{}', row_id: 21 }, { role: 'user', text: STEER, display_kind: 'steer', row_id: 22 }, { role: 'assistant', text: 'tea', row_id: 23 }] });
  const first = sandbox({ client });
  ownRun(first.api, { terminalSeen: false });
  await steer(first.api);
  const second = sandbox({ client, storage: first.storage });
  await second.api.studioResumeParkedSteers('chat-1');
  assert.deepEqual(second.log.toasts, []);
  assert.equal(second.api.get('studioSteerLedger').size, 0);
});

test('returned steer is appended when the draft only mentions its words', async () => {
  const { api, els } = sandbox({ client: fakeClient() });
  els.input.value = 'I want a story about tea time';
  api.restoreBackendQueuedSteerDraft('tea', { reason: 'ledger' });
  assert.equal(els.input.value, 'I want a story about tea time\n\ntea');
  api.restoreBackendQueuedSteerDraft('tea', { reason: 'ledger' });
  assert.equal(els.input.value, 'I want a story about tea time\n\ntea');
});

test('followed run ended interrupted (Stop from elsewhere): not found -> "Steer not used", run-ended wording', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-x'), { role: 'assistant', text: 'Once', row_id: 21, finish_reason: 'interrupted' }] });
  const { api, log, els } = sandbox({ client });
  api.set('messages', [{ role: 'user', content: 'Write a story', row_id: 20 }]);
  const attach = { sessionId: 'chat-1', liveId: 'live-1', client, executionGeneration: 4, generation: 1, dispose() {} };
  api.set('liveAttach', attach);
  await steer(api);
  attach.finished = true;
  attach.finishStatus = 'completed';
  attach.finishInterrupted = true;
  api.detachLiveSession();
  await attach.steerResolution;
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.match(log.toasts[0].detail, /The run ended before/);
  assert.equal(els.input.value, STEER);
});

test('followed run ended normally, steer not stored -> "Steer arrived late"', async () => {
  const client = fakeClient({ history: [promptRow(20, 'Write a story', 'sub-x'), { role: 'assistant', text: 'story', row_id: 21 }] });
  const { api, log, els } = sandbox({ client });
  api.set('messages', [{ role: 'user', content: 'Write a story', row_id: 20 }]);
  const attach = { sessionId: 'chat-1', liveId: 'live-1', client, executionGeneration: 4, generation: 1, dispose() {} };
  api.set('liveAttach', attach);
  await steer(api);
  attach.finished = true;
  attach.finishStatus = 'completed';
  api.detachLiveSession();
  await attach.steerResolution;
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer arrived late']);
  assert.equal(els.input.value, '');
});

test('mixed batch (one dropped, one late is impossible; one dropped + one followup-stopped): both said in one toast', async () => {
  const client = fakeClient({ history: [promptRow(20, 'p', 'sub-1'), { role: 'assistant', text: 'a', row_id: 21 }, { role: 'user', text: 'first steer', row_id: 22 }] });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, interrupted: true });
  await steer(api, 'first steer');
  await steer(api, 'second steer');
  await api.settleActiveRunTerminal();
  assert.equal(log.toasts.length, 1);
  assert.equal(log.toasts[0].title, 'Steer not used');
  assert.match(log.toasts[0].detail, /Steer saved, not answered:/);
  assert.equal(els.input.value, 'second steer');
});

test('Stop raced a normal finish: uncertain wording; the next run using it says so, without returning it twice', async () => {
  let rows = [promptRow(20, 'story race', 'sub-1'), { role: 'assistant', text: 'full story', row_id: 21, finish_reason: 'stop' }];
  const client = fakeClient({ history: () => rows });
  const { api, log, els } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true });
  await steer(api);
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.match(log.toasts[0].detail, /may still use it/);
  assert.equal(els.input.value, STEER);
  const [entry] = api.get('studioSteerLedger').values();
  assert.equal(entry.returnedAlready, true);
  assert.equal(api.get('pendingSteerText'), '', 'not shown as queued: its text is in the composer');
  rows = [...rows, promptRow(22, 'next', 'sub-2'), { role: 'tool', text: '{}', row_id: 23 }, { role: 'user', text: STEER, display_kind: 'steer', row_id: 24 }, { role: 'assistant', text: 'x', row_id: 25 }];
  api.set('studioCurrentRunSteerInfo', { sessionId: 'chat-1', liveId: 'live-1', submissionId: 'sub-2', admissionId: 'adm-2', generation: 5, promptText: 'next', terminalSeen: true, interrupted: false, settled: false });
  api.set('activeRunControl', { phase: RUN_CONTROL_PHASES.TERMINAL, writerLease: 'released', sessionId: 'chat-1', scopeRevisionId: 1 });
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used', 'Earlier steer used']);
  assert.match(log.toasts[1].detail, /remove it there/);
  assert.equal(els.input.value, STEER, 'not appended a second time');
  assert.equal(api.get('studioSteerLedger').size, 0);
});

test('Stop raced a normal finish, next run does not use it: dropped quietly from the watch', async () => {
  let rows = [promptRow(20, 'story race', 'sub-1'), { role: 'assistant', text: 'full story', row_id: 21, finish_reason: 'stop' }];
  const client = fakeClient({ history: () => rows });
  const { api, log } = sandbox({ client });
  ownRun(api, { stop: true, terminalSeen: true });
  await steer(api);
  await api.settleActiveRunTerminal();
  rows = [...rows, promptRow(22, STEER, 'sub-2'), { role: 'assistant', text: 'x', row_id: 23 }]; // the user re-sent it as a prompt
  api.set('studioCurrentRunSteerInfo', { sessionId: 'chat-1', liveId: 'live-1', submissionId: 'sub-2', admissionId: 'adm-2', generation: 5, promptText: STEER, terminalSeen: true, interrupted: false, settled: false });
  api.set('activeRunControl', { phase: RUN_CONTROL_PHASES.TERMINAL, writerLease: 'released', sessionId: 'chat-1', scopeRevisionId: 1 });
  await api.settleActiveRunTerminal();
  assert.deepEqual(log.toasts.map((t) => t.title), ['Steer not used']);
  assert.equal(api.get('studioSteerLedger').size, 0);
});
