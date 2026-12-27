// sec-fix2 (rck-6): an agent added (or renamed/removed) outside Capiz is noticed by the periodic served-list check:
// a changed list starts a re-discovery that emits hs:gateway-rediscovered with `added`; an unchanged list emits nothing.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.removeEventListener = events.removeEventListener.bind(events);
globalThis.dispatchEvent = events.dispatchEvent.bind(events);
let served = ['bumble', 'default'];
let identifyCalls = 0;
globalThis.HSNative = {
  call: async (op) => {
    if (op === 'gateway.identify') {
      identifyCalls += 1;
      return { ok: true, apiOrigin: 'http://127.0.0.1:40000', profiles: served.map((name) => ({ name })), codeVersion: '1.0.7' };
    }
    throw new Error(`unexpected op ${op}`);
  },
};
globalThis.Capiz = { gateway: { listener: 'http://127.0.0.1:40000', profiles: served.map((name) => ({ name })), version: '1.0.7' } };

const gn = await import(`${WEB}/lib/gateway-native.mjs`);
const seen = [];
globalThis.addEventListener('hs:gateway-rediscovered', (event) => seen.push(event.detail));

test('an unchanged served list emits nothing and makes one identify call', async () => {
  const before = identifyCalls;
  assert.equal(await gn.checkStudioServedList(), false);
  assert.equal(identifyCalls - before, 1);
  assert.equal(seen.length, 0);
});

test('an agent added outside Capiz is announced with added: [name]', async () => {
  served = ['bumble', 'default', 'temp7'];
  assert.equal(await gn.checkStudioServedList(), true);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].added, ['temp7']);
  assert.deepEqual(seen[0].removed, []);
  assert.equal(seen[0].profilesChanged, true);
  // the next check sees no change
  assert.equal(await gn.checkStudioServedList(), false);
  assert.equal(seen.length, 1);
});

test('a rename outside Capiz is announced as added + removed', async () => {
  served = ['bumble', 'default', 'temp9'];
  assert.equal(await gn.checkStudioServedList(), true);
  const last = seen.at(-1);
  assert.deepEqual(last.added, ['temp9']);
  assert.deepEqual(last.removed, ['temp7']);
});

test('a failed identify changes nothing', async () => {
  const count = seen.length;
  assert.equal(await gn.checkStudioServedList({ refresh: async () => { throw new Error('socket down'); } }), false);
  assert.equal(seen.length, count);
});

test('the watch is not started without a DOM, and the interval is 15-30 s', () => {
  assert.equal(gn.startStudioServedListWatch(), false);
  assert.ok(gn.SERVED_LIST_CHECK_MS >= 15_000 && gn.SERVED_LIST_CHECK_MS <= 30_000);
});
