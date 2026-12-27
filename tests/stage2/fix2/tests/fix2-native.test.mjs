// fix2: recheck-2 with a stub native bridge (IS_CAPIZ true in this process): identify's served list is
// compared with the list Capiz last announced (an identify by another path cannot swallow a change), the event names
// the added / removed agents, and a page call that fails because Hermes no longer serves its agent makes Capiz ask
// identify again, which reconciles the shared scope. Only the native identify op is used (no gateway REST or RPC).
// Run: node --test tests/stage2/fix2/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const target = new EventTarget();
globalThis.addEventListener = target.addEventListener.bind(target);
globalThis.removeEventListener = target.removeEventListener.bind(target);
globalThis.dispatchEvent = target.dispatchEvent.bind(target);

const native = { served: ['bumble', 'default', 'temp3'], calls: [] };
globalThis.HSNative = {
  call: async (op, args = {}) => {
    native.calls.push(op);
    if (op === 'gateway.identify') return { ok: true, apiOrigin: 'http://127.0.0.1:4100', profiles: [...native.served], codeVersion: '1.0.7' };
    return { ok: false };
  },
};
globalThis.Capiz = { gateway: { listener: 'http://127.0.0.1:4100', profiles: ['bumble', 'default', 'temp3'], activeProfile: 'bumble' } };
Object.defineProperty(globalThis, '__hsApp', { value: { getState: () => ({ profile: 'bumble' }) }, configurable: true, writable: true });

const gn = await import(pathToFileURL(join(WEB, 'lib/gateway-native.mjs')).href);
const sn = await import(pathToFileURL(join(WEB, 'lib/studio-native.mjs')).href);
const api = await import(pathToFileURL(join(WEB, 'studio/api.mjs')).href);
api.stopServedWatch(); // no document here anyway; keep timers out of the test

const events = [];
globalThis.addEventListener('hs:gateway-rediscovered', (event) => events.push(event.detail));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('recheck-2: a removal made outside Capiz is announced even after an identify by another path', async () => {
  api.scope.set('temp3');
  assert.equal(api.scope.get(), 'temp3');
  native.served = ['bumble', 'default']; // Terminal: hermes profile delete temp3
  await sn.refreshStudioGateway(); // a silent identify (e.g. a re-dial) already updated Capiz.gateway
  assert.deepEqual(globalThis.Capiz.gateway.profiles, ['bumble', 'default']);
  await gn.rediscoverStudioGateway({ reason: 'test', force: true });
  const last = events.at(-1);
  assert.equal(last.profilesChanged, true, 'measured against the announced list, not the silently refreshed one');
  assert.deepEqual(last.removed, ['temp3']);
  assert.deepEqual(last.added, []);
  assert.equal(api.scope.get(), 'bumble', 'api.mjs reconciled the shared scope (chat agent)');
  await gn.rediscoverStudioGateway({ reason: 'test', force: true });
  assert.equal(events.at(-1).profilesChanged, false, 'nothing new: no change');
  assert.deepEqual(events.at(-1).removed, []);
});

test('recheck-2: an agent made outside Capiz is announced as added', async () => {
  native.served = ['bumble', 'default', 'helper'];
  await gn.rediscoverStudioGateway({ reason: 'test', force: true });
  assert.equal(events.at(-1).profilesChanged, true);
  assert.deepEqual(events.at(-1).added, ['helper']);
  assert.deepEqual(events.at(-1).removed, []);
});

test('recheck-2: a page call refused because the agent is gone makes Capiz ask identify again (5 s gap)', async () => {
  // The scope still names an agent Hermes stopped serving (deleted in Hermes Desktop); the next page call fails.
  api.scope.set('helper');
  native.served = ['bumble', 'default'];
  const binding = 'Hermes refused the request: PermissionError: bootstrap binding rejected';
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: binding, error: { message: binding, code: 'hermes_studio_gateway' } }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  const before = native.calls.filter((op) => op === 'gateway.identify').length;
  // The last identify ran a moment ago (previous test); let 6 s pass on the clock so the 5 s gap allows a new one.
  const realNow = Date.now;
  const skew = 6_000;
  Date.now = () => realNow() + skew;
  try {
    await assert.rejects(api.hermes.rest('/api/skills', { profile: 'helper' }), (error) => error.kind === 'unavailable');
    await wait(20);
    const after = native.calls.filter((op) => op === 'gateway.identify').length;
    assert.equal(after, before + 1, 'one identify');
    assert.deepEqual(events.at(-1).removed, ['helper']);
    assert.equal(api.scope.get(), 'bumble', 'the shared scope moved off the gone agent');
    // A second failure right away does not ask again (errorGapMs).
    await assert.rejects(api.hermes.rest('/api/memory', { profile: 'bumble' }));
    globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'profile_scope_mismatch' }), { status: 403 });
    await assert.rejects(api.hermes.rest('/api/memory', { profile: 'bumble' }), (error) => error.kind === 'scope');
    await wait(20);
    assert.equal(native.calls.filter((op) => op === 'gateway.identify').length, after, 'throttled');
    // An ordinary failure never asks.
    globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Job not found' }), { status: 404 });
    await assert.rejects(api.hermes.rest('/api/cron/jobs/x', { profile: 'bumble' }), (error) => error.kind === 'not_found');
  } finally {
    globalThis.fetch = savedFetch;
    Date.now = realNow;
  }
  const state = api.servedWatchState();
  assert.ok(state.checks >= 1 && state.inFlight === false);
});
