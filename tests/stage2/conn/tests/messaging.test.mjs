// P-conn: Messaging logic (platform save diff, save outcome, Telegram ids, card states, filters, restart sheet).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sheet from '../../../../Capiz/Web/studio/pages/connections/platform-sheet.mjs';
import * as messaging from '../../../../Capiz/Web/studio/pages/connections/messaging.mjs';

const card = {
  id: 'telegram', name: 'Telegram', enabled: true, configured: true, state: 'connected', gateway_running: true,
  env_vars: [
    { key: 'TELEGRAM_BOT_TOKEN', required: true, is_set: true, redacted_value: '«redacted:mock…(len 29)»', value: null, is_password: true, is_list: false, advanced: false, prompt: 'Bot token' },
    { key: 'TELEGRAM_ALLOWED_USERS', required: false, is_set: true, redacted_value: '«redacted:mock…(len 17)»', value: '40000020,40000021', is_password: false, is_list: true, advanced: false, prompt: 'Allowed user IDs' },
    { key: 'TELEGRAM_PROXY', required: false, is_set: false, redacted_value: null, value: null, is_password: false, is_list: false, advanced: true, prompt: 'Proxy URL' },
    { key: 'TELEGRAM_HOME', required: false, is_set: true, redacted_value: '«redacted:mock…(len 9)»', value: null, is_password: false, is_list: false, advanced: false, prompt: 'Home' },
  ],
};

test('save diff: untouched fields send nothing, and nothing changed means no save', () => {
  const out = sheet.buildPlatformSave(card, { enabled: true, fields: {
    TELEGRAM_BOT_TOKEN: { value: '', cleared: false },
    TELEGRAM_ALLOWED_USERS: { list: ['40000020', '40000021'] },
    TELEGRAM_PROXY: { value: '   ' },
  } });
  assert.deepEqual(out.body, { env: {}, clear_env: [] });
  assert.equal(out.changed, false);
});

test('save diff: changed values trimmed, lists joined, cleared fields in clear_env, enabled only when changed', () => {
  const out = sheet.buildPlatformSave(card, { enabled: false, fields: {
    TELEGRAM_BOT_TOKEN: { value: '  123:abc  ' },
    TELEGRAM_ALLOWED_USERS: { list: ['40000020', '5', '5'] },
    TELEGRAM_HOME: { value: '', cleared: true },
    TELEGRAM_PROXY: { value: 'http://proxy:1' },
  } });
  assert.deepEqual(out.body, { env: { TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_ALLOWED_USERS: '40000020,5', TELEGRAM_PROXY: 'http://proxy:1' }, clear_env: ['TELEGRAM_HOME'], enabled: false });
  assert.equal(out.changed, true);
});

test('save diff: an emptied list that was set is cleared; clearing an unset field does nothing', () => {
  const out = sheet.buildPlatformSave(card, { fields: { TELEGRAM_ALLOWED_USERS: { list: [] }, TELEGRAM_PROXY: { cleared: true } } });
  assert.deepEqual(out.body, { env: {}, clear_env: ['TELEGRAM_ALLOWED_USERS'] });
});

test('save diff: never sends a redacted preview back (any spelling), and unknown keys are ignored', () => {
  const out = sheet.buildPlatformSave(card, { fields: {
    TELEGRAM_BOT_TOKEN: { value: '«redacted:mock…(len 29)»' },
    TELEGRAM_HOME: { value: 'abcd...wxyz' },
    TELEGRAM_PROXY: { value: '***' },
    NOT_A_KEY: { value: 'x' },
  } });
  assert.deepEqual(out.body, { env: {}, clear_env: [] });
  assert.deepEqual(out.skippedSentinels.sort(), ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_HOME', 'TELEGRAM_PROXY']);
  assert.equal(JSON.stringify(out.body).includes('redacted'), false);
  assert.equal(sheet.isSentinel('«redacted:x»'), true);
  assert.equal(sheet.isSentinel('a-real-token-value'), false);
  assert.equal(sheet.isSentinel('preview', { redacted_value: 'preview' }), true);
});

test('save outcome: live applied → connecting/connected; not applied → restart; disabled; not configured', () => {
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: true, live: { applied: true, state: 'connecting' } }).kind, 'connecting');
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: true, live: { applied: true, state: 'connected' } }).kind, 'connected');
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: true, live: { applied: true, state: 'shared' } }).kind, 'applied');
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: false, live: { applied: false } }).kind, 'restart');
  assert.deepEqual(sheet.saveOutcome({ ok: true, live: { applied: false, state: 'unavailable', detail: 'no adapter' } }), { kind: 'restart', detail: 'no adapter' });
  assert.equal(sheet.saveOutcome({ ok: true, live: { applied: true, state: 'disabled' } }).kind, 'off');
  assert.deepEqual(sheet.saveOutcome({ ok: true, live: { applied: true, state: 'not_configured', detail: 'needs X' } }), { kind: 'not_configured', detail: 'needs X' });
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: true }).kind, 'applied', 'no live block: hot_served decides');
  assert.equal(sheet.saveOutcome({ ok: true, hot_served: false }).kind, 'restart');
});

test('telegram ids: digits only, duplicates dropped, invalid reported', () => {
  assert.deepEqual(sheet.telegramIds(['123', ' 456 ', '123', 'abc', '12a']), { ids: ['123', '456'], invalid: ['abc', '12a'] });
  assert.deepEqual(sheet.telegramIds('1,2'), { ids: ['1', '2'], invalid: [] });
});

test('mirrored listener cards and missing fields', () => {
  assert.equal(sheet.isMirrored({ id: 'api_server', ingress_url: 'http://x/p/bumble/' }, 'bumble'), true);
  assert.equal(sheet.isMirrored({ id: 'api_server', ingress_url: 'http://x/p/bumble/' }, 'default'), false);
  assert.equal(sheet.isMirrored({ id: 'telegram', ingress_url: 'http://x' }, 'bumble'), false);
  assert.deepEqual(sheet.missingFields({ env_vars: [{ key: 'A', prompt: 'Token', required: true, is_set: false }, { key: 'B', required: true, is_set: true }, { key: 'C', required: false, is_set: false }] }), ['Token']);
});

test('card states and groups', () => {
  const st = (state, extra = {}) => messaging.platformStatus({ state, enabled: true, ...extra });
  assert.deepEqual([st('connected').key, st('connected').group], ['connected', 'connected']);
  assert.equal(st('connected', { relay_fronted: true }).key, 'teamGateway');
  assert.equal(st('connecting').pulse, true);
  assert.deepEqual([st('pending_restart').key, st('pending_restart').group], ['restart', 'attention']);
  assert.equal(st('not_configured').key, 'setup');
  assert.equal(st('startup_failed').key, 'startFailed');
  assert.equal(st('fatal').tone, 'danger');
  assert.equal(st('retrying').key, 'retrying');
  assert.equal(st('gateway_stopped').key, 'stopped');
  assert.deepEqual([st('disabled').key, st('disabled').group], ['off', 'off']);
  assert.equal(st('paused').key, 'paused');
  assert.deepEqual(st('weird_state'), { key: 'unknown', tone: 'neutral', pulse: false, group: 'attention', raw: 'weird_state' });
  assert.equal(messaging.platformStatus({ id: 'api_server', state: 'connected', ingress_url: 'http://x/p/bumble/' }, { profile: 'bumble' }).key, 'shared');
  assert.equal(messaging.platformStatus({ state: 'x', disabled_by_relay: true }).key, 'teamGateway');
  const cards = [{ state: 'connected' }, { state: 'disabled' }, { state: 'pending_restart' }, { state: 'not_configured', enabled: true }, { state: 'pending_restart' }];
  assert.deepEqual(messaging.groupCounts(cards), { all: 5, connected: 1, attention: 3, off: 1 });
  assert.equal(messaging.restartCount(cards), 2);
});

test('restart sheet lists chat apps from /api/status, else connected cards', () => {
  const names = new Map([['telegram', 'Telegram'], ['weixin', 'WeChat']]);
  // integ-fix: both restart sheets name apps from System's PLATFORM_NAMES table (Connections and System used to differ).
  assert.deepEqual(messaging.chatAppNames({ gateway_platforms: { telegram: {}, api_server: {} } }, [], names), ['Telegram', 'API server']);
  assert.deepEqual(messaging.chatAppNames({ gateway_platforms: {} }, [{ id: 'telegram', state: 'connected' }, { id: 'weixin', state: 'connected' }, { id: 'qqbot', state: 'disabled' }], names), ['Telegram', 'WeChat']);
  assert.deepEqual(messaging.chatAppNames(null, [], names), []);
});

test('restart info: agents and busy count from /api/status, boot id kept for the wait', async () => {
  const ctx = { scope: { get: () => 'bumble' }, api: { profiles: () => ['default', 'bumble'], rest: async () => ({ profiles: ['default', 'bumble'], active_agents: 2, gateway_busy: true, boot_id: 'b1', gateway_platforms: {} }) } };
  assert.deepEqual(await messaging.restartInfo(ctx, { cards: [{ id: 'telegram', state: 'connected' }], names: new Map([['telegram', 'Telegram']]) }),
    // rev-fix (rev-live-3): the boot id is no longer the scoped status's (a sibling's per-home sentinel) but the
    // listener's unscoped /api/status, read through lib/gateway-restart.mjs readGatewayBootId; outside the app there is
    // no listener, so it is ''. The unscoped read is tested in tests/stage2/rev-fix/tests/restart-wait.test.mjs.
    { ok: true, agents: ['default', 'bumble'], chatApps: ['Telegram'], busy: 2, bootId: '' });
  const offline = { scope: { get: () => 'bumble' }, api: { profiles: () => ['default'], rest: async () => { throw new Error('down'); } } };
  assert.deepEqual(await messaging.restartInfo(offline), { ok: false, agents: ['default'], chatApps: [], busy: 0, bootId: '' });
});

test('restart info names every served agent\'s chat apps, the shared API server once (integ-web, w4check hook 1)', async () => {
  const statuses = {
    bumble: { profiles: ['default', 'bumble'], active_agents: 0, boot_id: 'b2', gateway_platforms: { api_server: { state: 'connected' }, telegram: { state: 'connected' } } },
    default: { active_agents: 1, gateway_platforms: { api_server: { state: 'connected' }, weixin: { state: 'connected' }, qqbot: { state: 'disabled' }, slack: { state: 'not_configured' } } },
  };
  const calls = [];
  const ctx = {
    scope: { get: () => 'bumble' },
    t: (name, params) => (name === 'restartChatAppOf' ? `${params.app} (${params.agent})` : name),
    api: { profiles: () => ['default', 'bumble'], rest: async (path, { profile }) => { calls.push(profile); return statuses[profile]; } },
  };
  const names = new Map([['telegram', 'Telegram'], ['weixin', 'WeChat'], ['api_server', 'API server']]);
  assert.deepEqual(await messaging.restartInfo(ctx, { names }),
    // integ-fix: names come from System's PLATFORM_NAMES first (same as System's restart sheet).
    { ok: true, agents: ['default', 'bumble'], chatApps: ['API server', 'Telegram', 'WeChat (default)'], busy: 1, bootId: '' }); // rev-fix: see above
  assert.deepEqual(calls, ['bumble', 'default']);
  // The read-only test never reads the other agents (the restart is off there anyway).
  calls.length = 0;
  await messaging.restartInfo({ ...ctx, readOnly: true }, { names });
  assert.deepEqual(calls, ['bumble']);
});
