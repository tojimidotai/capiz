// fix2: recheck-3 (a just-renamed-to name is exempt only until Hermes first serves it; deletes drop the rename) and
// the pure parts of recheck-2 (the served-agents watch: which errors trigger it, its throttle and its window triggers).
// Run: node --test tests/stage2/fix2/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
if (typeof globalThis.addEventListener !== 'function') {
  const target = new EventTarget();
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
}
const api = await import(pathToFileURL(join(WEB, 'studio/api.mjs')).href);

function withGateway(profiles, chatAgent, fn) {
  const savedStudio = globalThis.Capiz;
  const savedApp = Object.getOwnPropertyDescriptor(globalThis, '__hsApp');
  globalThis.Capiz = { gateway: { listener: 'http://127.0.0.1:3', profiles, activeProfile: '' } };
  Object.defineProperty(globalThis, '__hsApp', { value: { getState: () => ({ profile: chatAgent }) }, configurable: true, writable: true });
  try { return fn(); } finally {
    globalThis.Capiz = savedStudio;
    if (savedApp) Object.defineProperty(globalThis, '__hsApp', savedApp); else delete globalThis.__hsApp;
  }
}

// ---------- recheck-3 ----------

test('recheck-3: rename temp4 → temp5, Hermes serves temp5, then temp5 is deleted: the scope leaves temp5 at once', () => {
  api.noteProfileRenamed('temp4', 'temp5');
  withGateway(['default', 'bumble', 'temp4'], 'bumble', () => {
    assert.equal(api.servedScopeFor('temp5'), 'temp5', 'not served yet: the grace keeps it');
    api.scope.set('temp5');
  });
  withGateway(['default', 'bumble', 'temp5'], 'bumble', () => {
    assert.equal(api.scope.reconcile(), 'temp5', 'served now');
  });
  const changes = [];
  const off = api.scope.onChange((next, previous) => changes.push([previous, next]));
  withGateway(['default', 'bumble'], 'bumble', () => {
    assert.equal(api.servedScopeFor('temp5'), 'bumble', 'seen served, now gone: like any other gone name');
    assert.equal(api.servedScopeFor('temp4'), 'bumble', 'the old name no longer maps to a gone new name');
    assert.equal(api.scope.reconcile(), 'bumble');
  });
  off();
  assert.deepEqual(changes, [['temp5', 'bumble']]);
});

test('recheck-3: the Agents delete flow drops the rename (noteProfileRemoved), even before Hermes served the new name', () => {
  api.noteProfileRenamed('fresh-a', 'fresh-b');
  withGateway(['default', 'bumble', 'fresh-a'], 'bumble', () => {
    assert.equal(api.servedScopeFor('fresh-b'), 'fresh-b', 'grace while Hermes starts serving it');
  });
  api.noteProfileRemoved('fresh-b');
  withGateway(['default', 'bumble'], 'bumble', () => {
    assert.equal(api.servedScopeFor('fresh-b'), 'bumble');
    assert.equal(api.servedScopeFor('fresh-a'), 'bumble', 'the old name has no rename entry any more');
  });
  assert.equal(typeof api.hermes.noteProfileRemoved, 'function');
});

test('recheck-3: rev-web-2 behaviour kept: a renamed-to name the scope already holds reloads once when Hermes serves it', () => {
  api.noteProfileRenamed('n1', 'n2');
  withGateway(['default', 'n1'], 'default', () => { api.scope.set('n2'); });
  const fired = [];
  const off = api.scope.onChange((next, previous) => fired.push([previous, next]));
  withGateway(['default', 'n2'], 'default', () => {
    assert.equal(api.scope.reconcile(), 'n2');
    assert.equal(api.scope.reconcile(), 'n2');
  });
  off();
  assert.deepEqual(fired, [['n2', 'n2']], 'one reload, not two');
  withGateway(['default', 'n2'], 'default', () => {
    assert.equal(api.servedScopeFor('n1'), 'n2', 'old name → served new name');
  });
});

// ---------- recheck-2 (pure parts) ----------

test('recheck-2: suggestsAgentGone: scope refusals, 1.0.7 "bootstrap binding rejected", 404 Profile not found; nothing else', () => {
  const { HermesError, suggestsAgentGone, classifyRestError, classifyRpcError } = api;
  assert.equal(suggestsAgentGone(classifyRestError(403, { detail: 'profile_scope_mismatch' })), true);
  assert.equal(suggestsAgentGone(classifyRpcError(Object.assign(new Error('profile_mismatch'), { code: 4001, data: { reason: 'profile_mismatch' } }))), true);
  assert.equal(suggestsAgentGone(classifyRpcError(Object.assign(new Error("profile 'x' unavailable"), { code: 4064 }))), true);
  const binding = 'Hermes refused the request: PermissionError: bootstrap binding rejected';
  assert.equal(suggestsAgentGone(classifyRestError(503, { detail: binding, error: { message: binding, code: 'hermes_studio_gateway' } })), true);
  assert.equal(suggestsAgentGone(classifyRestError(404, { detail: 'Profile not found' })), true);
  assert.equal(suggestsAgentGone(classifyRestError(404, { detail: 'Job not found' })), false);
  assert.equal(suggestsAgentGone(classifyRestError(500, { detail: 'boom' })), false);
  assert.equal(suggestsAgentGone(new HermesError('Read-only live test', { kind: 'readonly' })), false);
  assert.equal(suggestsAgentGone(null), false);
});

test('recheck-2: checkServedAgents shares a pass in flight and honours its minimum gap', async () => {
  let runs = 0;
  let release;
  const rediscover = () => { runs += 1; return new Promise((resolve) => { release = resolve; }); };
  const a = api.checkServedAgents('focus', { rediscover });
  const b = api.checkServedAgents('focus', { rediscover });
  assert.equal(a, b, 'concurrent callers share the pass');
  await new Promise((resolve) => setTimeout(resolve, 0)); // the pass starts on the next tick
  release('http://127.0.0.1:3');
  assert.equal(await a, true);
  assert.equal(runs, 1);
  assert.equal(await api.checkServedAgents('focus', { rediscover: async () => { runs += 1; }, minGapMs: 60_000 }), false, 'within the gap');
  assert.equal(runs, 1);
  assert.equal(await api.checkServedAgents('call-error', { rediscover: async () => { runs += 1; } }), true, 'no gap asked');
  assert.equal(runs, 2);
  assert.equal(await api.checkServedAgents('x', { rediscover: async () => { throw new Error('socket gone'); } }), false, 'a failed pass resolves false');
  assert.equal(await api.checkServedAgents('x'), false, 'outside Capiz (no native bridge) nothing runs');
});

test('recheck-2: startServedWatch asks on visible/focus (10 s gap) and on its interval only while visible', async () => {
  api.stopServedWatch();
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const win = new EventTarget();
  const calls = [];
  const check = (reason, opts) => { calls.push([reason, opts.minGapMs]); return Promise.resolve(true); };
  assert.equal(api.startServedWatch({ doc, win, intervalMs: 40, check }), true);
  assert.equal(api.startServedWatch({ doc, win, intervalMs: 40, check }), false, 'once');
  doc.dispatchEvent(new Event('visibilitychange'));
  win.dispatchEvent(new Event('focus'));
  assert.deepEqual(calls.slice(0, 2), [['visible', 10_000], ['focus', 10_000]]);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const intervalCalls = calls.filter(([reason]) => reason === 'interval');
  assert.ok(intervalCalls.length >= 1, 'interval while visible');
  assert.equal(intervalCalls[0][1], 20, 'interval gap = half the interval');
  doc.visibilityState = 'hidden';
  const before = calls.length;
  doc.dispatchEvent(new Event('visibilitychange'));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(calls.length, before, 'hidden: no interval checks and no visible check');
  api.stopServedWatch();
  assert.deepEqual(api.SERVED_WATCH, { intervalMs: 120_000, visibleGapMs: 10_000, errorGapMs: 5_000 });
});
