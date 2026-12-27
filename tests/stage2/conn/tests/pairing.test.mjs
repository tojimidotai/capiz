// P-conn: pairing (optimistic approve/revoke with rollback, normalising, the badge total and its read-only rule),
// plus the page contract (tabs, MCP lazy tab).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as pairing from '../../../../Capiz/Web/studio/pages/connections/pairing.mjs';
import badge from '../../../../Capiz/Web/studio/pages/connections/badge.mjs';
import { page } from '../../../../Capiz/Web/studio/pages/connections/index.mjs';
import STRINGS from '../../../../Capiz/Web/studio/pages/connections/strings.mjs';

const payload = {
  pending: [
    { platform: 'telegram', request_id: 'aaaaaaaaaaaaaaaa', user_id: '40000001', user_name: 'Alex', age_minutes: 12 },
    { platform: 'discord', request_id: '', user_id: '50000002', user_name: 'Robin', age_minutes: 30 },
  ],
  approved: [{ platform: 'telegram', user_id: '40000010', user_name: 'Sam', approved_at: 1000 }],
};

test('normalise: legacy rows (no request id) are marked; codes never appear', () => {
  const state = pairing.normalisePairing(payload);
  assert.equal(state.pending.length, 2);
  assert.equal(state.pending[0].legacy, false);
  assert.equal(state.pending[1].legacy, true);
  assert.equal(state.pending[0].ageMinutes, 12);
  assert.equal(JSON.stringify(state).includes('code'), false);
  assert.deepEqual(pairing.normalisePairing(null), { pending: [], approved: [] });
});

test('optimistic approve moves the row; undo restores it; settle unmarks it', () => {
  const state = pairing.normalisePairing(payload);
  const alex = state.pending[0];
  const { state: next, undo } = pairing.approveOptimistic(state, alex, 2000);
  assert.deepEqual(next.pending.map((row) => row.userName), ['Robin']);
  assert.deepEqual(next.approved.map((row) => [row.userName, Boolean(row.optimistic)]), [['Alex', true], ['Sam', false]]);
  const back = undo(next);
  assert.deepEqual(back.pending.map((row) => row.userName), ['Alex', 'Robin']);
  assert.deepEqual(back.approved.map((row) => row.userName), ['Sam']);
  const settled = pairing.settleApprove(next, alex);
  assert.equal(settled.approved[0].optimistic, false);
  assert.equal(pairing.approveOptimistic(state, alex).state.approved.length, 2);
});

test('undo after a refresh landed in between does not duplicate the request', () => {
  const state = pairing.normalisePairing(payload);
  const alex = state.pending[0];
  const { state: next, undo } = pairing.approveOptimistic(state, alex);
  const refreshed = pairing.normalisePairing(payload); // the server still lists Alex as pending
  const merged = { pending: refreshed.pending, approved: [next.approved[0], ...refreshed.approved] };
  const back = undo(merged);
  assert.equal(back.pending.filter((row) => row.userName === 'Alex').length, 1);
  assert.equal(back.approved.some((row) => row.optimistic), false);
});

test('optimistic revoke removes the user and their pending rows; undo puts them back in place', () => {
  const state = { pending: [{ platform: 'telegram', requestId: 'b', userId: '7', userName: 'Kim' }], approved: [
    { platform: 'telegram', userId: '1', userName: 'A' }, { platform: 'telegram', userId: '7', userName: 'Kim' }, { platform: 'discord', userId: '7', userName: 'Kim D' }] };
  const { state: next, undo } = pairing.revokeOptimistic(state, { platform: 'telegram', userId: '7' });
  assert.deepEqual(next.approved.map((row) => row.userName), ['A', 'Kim D']);
  assert.equal(next.pending.length, 0);
  assert.deepEqual(undo(next).approved.map((row) => row.userName), ['A', 'Kim', 'Kim D']);
  assert.deepEqual(undo({ ...next, approved: state.approved }).approved, state.approved, 'already back: unchanged');
});

test('pending total sums every agent; failures are skipped; nothing readable → null', async () => {
  const calls = [];
  const api = { scope: { get: () => 'default' }, rest: async (path, opts) => { calls.push([path, opts.profile]); if (opts.profile === 'broken') throw new Error('x'); return { pending: opts.profile === 'default' ? [1, 2] : [3] }; } };
  assert.equal(await pairing.pendingTotal(api, ['default', 'bumble', 'broken']), 3);
  assert.deepEqual(calls.map((c) => c[0]), ['/api/pairing', '/api/pairing', '/api/pairing']);
  const down = { scope: { get: () => 'default' }, rest: async () => { throw new Error('down'); } };
  assert.equal(await pairing.pendingTotal(down, ['default']), null);
});

test('badge: never reads pairing in the read-only test; amber count otherwise', async () => {
  let called = 0;
  const api = { readOnly: false, scope: { get: () => 'default' }, rest: async () => { called += 1; return { pending: [1] }; } };
  assert.deepEqual(await badge.compute({ api, profiles: ['default'], readOnly: true }), { count: null, tone: 'warn', dot: false, label: '' });
  assert.equal(called, 0);
  const ro = { ...api, readOnly: true };
  assert.equal((await badge.compute({ api: ro, profiles: ['default'] })).count, null);
  assert.equal(called, 0);
  const out = await badge.compute({ api, profiles: ['default', 'bumble'], readOnly: false });
  assert.deepEqual(out, { count: 2, tone: 'warn', dot: false, label: '2 waiting for approval' });
  assert.equal(badge.id, 'connections');
  assert.deepEqual(badge.events, ['pairing.changed']);
});

test('platform names read the card names, else a readable id', () => {
  assert.equal(pairing.platformName('telegram', new Map([['telegram', 'Telegram']])), 'Telegram');
  assert.equal(pairing.platformName('home_assistant'), 'Home assistant');
});

test('page contract: id, scope, the four tabs in order, MCP as a lazy tab', async () => {
  assert.equal(page.id, 'connections');
  assert.equal(page.scope, 'profile');
  assert.deepEqual(page.tabs.map((tab) => tab.id), ['apps', 'mcp', 'messaging', 'pairing']);
  assert.equal(page.defaultTab, 'apps');
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../../../../Capiz/Web/studio/pages/connections/index.mjs', import.meta.url), 'utf8'));
  assert.match(src, /import\('\.\/mcp\/mcp\.mjs'\)/, 'MCP tab is imported lazily');
  assert.doesNotMatch(src, /^import .*mcp\/mcp\.mjs/m, 'never statically');
});

test('strings: plural entries have one/other, no uppercase-only labels', () => {
  for (const [key, value] of Object.entries(STRINGS)) {
    if (value && typeof value === 'object') { assert.ok(value.one && value.other, key); continue; }
    assert.equal(typeof value, 'string', key);
    assert.ok(!/^[A-Z][A-Z\s]{3,}$/.test(value), `${key} is not all caps`);
    assert.ok(!/session|platform|profile|cron/i.test(value.replace(/\{[a-z]+\}/gi, '')), `${key} uses Capiz words (agent, chat, chat app, routine)`);
  }
});
