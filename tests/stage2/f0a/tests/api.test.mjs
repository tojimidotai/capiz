// F0a: api.mjs contract tests (BUILD-PLAN §3). Run: node --test tests/stage2/f0a/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const api = await import(new URL('studio/api.mjs', WEB).href);
const {
  prepareRpc, RPC_PROFILE, RPC_TIMEOUTS, FORBIDDEN_RPC, isForbiddenRpc, rpcTimeoutFor, HermesError,
  buildRestUrl, prepareRestBody, profileFromProfilesPath, classifyRestError, classifyRpcError, restErrorMessage,
  buildMultipart, cutActionLines, actionOutcome, pollActionWith, pollJobWith, hermes,
} = api;

const ENV = { scope: 'bumble', launch: 'default' };
const LISTENER = 'http://127.0.0.1:50123';

function throwsKind(fn, kind, code) {
  try { fn(); } catch (error) {
    assert.ok(error instanceof HermesError, `expected HermesError, got ${error}`);
    assert.equal(error.kind, kind);
    if (code !== undefined) assert.equal(error.code, code);
    return error;
  }
  assert.fail(`expected a ${kind} error`);
}

// ---------- RPC profile rules (§3.3) ----------

test('scope verbs get the page scope, an explicit profile, or nothing with profile:null', () => {
  assert.equal(RPC_PROFILE['mcp.servers.list'], 'scope');
  assert.deepEqual(prepareRpc('mcp.servers.list', {}, {}, ENV).params, { profile: 'bumble' });
  assert.deepEqual(prepareRpc('inbox.list', { limit: 200 }, { profile: 'default' }, ENV).params, { limit: 200, profile: 'default' });
  assert.deepEqual(prepareRpc('insights.get', { days: 30 }, { profile: null }, ENV).params, { days: 30 });
  assert.equal(prepareRpc('insights.get', {}, { profile: null }, ENV).profile, null);
  // A profile the page put in params is kept when no option overrides it.
  assert.equal(prepareRpc('model.options', { profile: 'default' }, {}, ENV).params.profile, 'default');
  // Scope 'all' is never sent to a single-agent verb.
  throwsKind(() => prepareRpc('inbox.list', {}, {}, { scope: 'all' }), 'invalid', 'scope_all');
  // Without any scope the launch profile is used.
  assert.equal(prepareRpc('plugins.manage', { action: 'list' }, {}, {}).params.profile, 'default');
});

test('explicit verbs add profile only when the page passes one', () => {
  assert.equal(RPC_PROFILE['profiles.describe'], 'explicit');
  assert.deepEqual(prepareRpc('profiles.describe', { name: 'bumble' }, {}, ENV).params, { name: 'bumble' });
  assert.deepEqual(prepareRpc('profiles.describe', { name: 'bumble' }, { profile: 'bumble' }, ENV).params, { name: 'bumble', profile: 'bumble' });
  assert.equal(prepareRpc('profiles.list', {}, {}, ENV).profile, null);
});

test('none verbs never carry profile; a non-launch profile is unroutable', () => {
  assert.equal(RPC_PROFILE['toolsets.list'], 'none');
  assert.deepEqual(prepareRpc('toolsets.list', {}, {}, ENV).params, {});
  assert.deepEqual(prepareRpc('learning.frames', {}, { profile: 'default' }, ENV).params, {});
  throwsKind(() => prepareRpc('tools.list', {}, { profile: 'bumble' }, ENV), 'profile_unroutable', 'profile_unroutable');
  throwsKind(() => prepareRpc('plugins.list', { profile: 'bumble' }, {}, ENV), 'profile_unroutable');
  throwsKind(() => prepareRpc('runtime.describe', { profile: 'default' }, {}, ENV), 'profile_unroutable');
});

test('forbidden and unlisted methods never leave the page', () => {
  for (const method of FORBIDDEN_RPC.methods) throwsKind(() => prepareRpc(method, {}, {}, ENV), 'forbidden', 'forbidden_method');
  for (const action of FORBIDDEN_RPC.pluginActions) throwsKind(() => prepareRpc('plugins.manage', { action }, {}, ENV), 'forbidden');
  for (const method of ['session.create', 'session.resume', 'prompt.submit', 'message.send', 'session.steer']) {
    throwsKind(() => prepareRpc(method, {}, {}, ENV), 'forbidden');
  }
  assert.equal(isForbiddenRpc('session.active_list', {}), false);
  assert.equal(prepareRpc('session.active_list', {}, {}, ENV).params.profile, 'bumble');
  throwsKind(() => prepareRpc('usage.bars', {}, {}, ENV), 'invalid', 'unlisted_method');
  throwsKind(() => prepareRpc('cron.status', {}, {}, ENV), 'invalid', 'unlisted_method');
  throwsKind(() => prepareRpc('', {}, {}, ENV), 'invalid', 'unlisted_method');
  // Allowed plugins.manage actions pass.
  assert.equal(prepareRpc('plugins.manage', { action: 'install', catalog_name: 'x' }, {}, ENV).params.action, 'install');
});

test('timeouts follow the table (method and method:action keys)', () => {
  assert.equal(rpcTimeoutFor('plugins.manage', {}), 90_000); // default action list
  assert.equal(rpcTimeoutFor('plugins.manage', { action: 'list' }), 90_000);
  for (const action of ['inspect', 'install', 'update', 'check']) assert.equal(rpcTimeoutFor('plugins.manage', { action }), 120_000);
  assert.equal(rpcTimeoutFor('plugins.manage', { action: 'update_all' }), 600_000);
  assert.equal(rpcTimeoutFor('plugins.manage', { action: 'toggle' }), 60_000);
  assert.equal(rpcTimeoutFor('connectors.catalog'), 45_000);
  assert.equal(rpcTimeoutFor('connectors.operation.wake'), 45_000);
  assert.equal(rpcTimeoutFor('connection.respond'), 45_000);
  assert.equal(rpcTimeoutFor('mcp.servers.test'), 60_000);
  assert.equal(rpcTimeoutFor('mcp.servers.oauth.start'), 35_000);
  assert.equal(rpcTimeoutFor('reload.mcp'), 60_000);
  assert.equal(rpcTimeoutFor('profiles.create'), 300_000);
  assert.equal(rpcTimeoutFor('profiles.configure'), 60_000);
  assert.equal(rpcTimeoutFor('inbox.list'), RPC_TIMEOUTS.default);
  assert.equal(prepareRpc('inbox.list', {}, { timeoutMs: 1234 }, ENV).timeoutMs, 1234);
});

// ---------- REST rules (§3.2) ----------

test('REST always writes ?profile=, default included; null means none; empty query values are dropped', () => {
  const a = buildRestUrl(LISTENER, '/api/skills', {}, ENV);
  assert.equal(a.url, `${LISTENER}/api/skills?profile=bumble`);
  const b = buildRestUrl(LISTENER, '/api/skills', { profile: 'default' }, ENV);
  assert.equal(new URL(b.url).searchParams.get('profile'), 'default');
  const c = buildRestUrl(LISTENER, '/api/health', { profile: null }, ENV);
  assert.equal(c.url, `${LISTENER}/api/health`);
  assert.equal(c.profile, null);
  const d = buildRestUrl(LISTENER, '/api/logs', { query: { file: 'agent', lines: 100, level: '', component: null, search: undefined } }, ENV);
  const params = new URL(d.url).searchParams;
  assert.equal(params.get('file'), 'agent');
  assert.equal(params.get('lines'), '100');
  assert.equal(params.has('level'), false);
  assert.equal(params.has('component'), false);
  assert.equal(params.has('search'), false);
  assert.equal(params.get('profile'), 'bumble');
  // A profile in the query object is treated as the profile option, written once.
  const e = buildRestUrl(LISTENER, '/api/memory', { query: { profile: 'default' } }, ENV);
  assert.deepEqual(new URL(e.url).searchParams.getAll('profile'), ['default']);
  assert.throws(() => buildRestUrl(LISTENER, '/api/memory', { profile: 'all' }, ENV), (error) => error.code === 'scope_all');
});

test('/api/profiles/{name}/… forces the query profile to {name}; collection routes do not', () => {
  assert.equal(profileFromProfilesPath('/api/profiles/bumble/soul'), 'bumble');
  assert.equal(profileFromProfilesPath('/api/profiles/bumble/desktop-overlay?x=1'), 'bumble');
  assert.equal(profileFromProfilesPath('/api/profiles/my%20agent/export'), 'my agent');
  for (const path of ['/api/profiles', '/api/profiles/active', '/api/profiles/import', '/api/profiles/sessions', '/api/profiles/sessions/sidebar', '/api/profiles/projects/tree', '/api/profiles/sessions/pull-requests', '/api/profiles/bumble']) {
    assert.equal(profileFromProfilesPath(path), null, path);
  }
  const forced = buildRestUrl(LISTENER, '/api/profiles/bumble/soul', { profile: 'default' }, ENV);
  assert.equal(new URL(forced.url).searchParams.get('profile'), 'bumble');
  assert.equal(forced.profile, 'bumble');
  const collection = buildRestUrl(LISTENER, '/api/profiles/sessions', { query: { limit: 30 } }, { scope: 'default' });
  assert.equal(new URL(collection.url).searchParams.get('profile'), 'default');
});

test('a JSON body profile must equal the query profile', () => {
  assert.deepEqual(prepareRestBody({ body: { profile: 'bumble', x: 1 } }, 'bumble'), { body: '{"profile":"bumble","x":1}', contentType: 'application/json' });
  assert.throws(() => prepareRestBody({ body: { profile: 'default' } }, 'bumble'), (error) => error.kind === 'invalid' && error.code === 'body_profile_mismatch');
  assert.throws(() => prepareRestBody({ body: { profile: 'bumble' } }, null), (error) => error.code === 'body_profile_mismatch');
  assert.deepEqual(prepareRestBody({ body: { enabled: true } }, 'bumble').contentType, 'application/json');
  assert.deepEqual(prepareRestBody({}, 'bumble'), { body: undefined, contentType: '' });
  const raw = prepareRestBody({ bytes: new Uint8Array([1, 2, 3]), contentType: 'application/zip' }, 'bumble');
  assert.equal(raw.contentType, 'application/zip');
  assert.deepEqual([...raw.body], [1, 2, 3]);
});

// ---------- multipart (§3.2 rule 5) ----------

test('multipart builder produces one well-formed body with a random boundary', () => {
  const file = new Uint8Array([0, 255, 13, 10, 45, 45, 1]);
  const built = buildMultipart({ fields: { kind: 'attachment', skip: undefined, n: 3 }, files: [{ name: 'file', filename: 'a "b".bin', contentType: 'application/octet-stream', bytes: file }] }, '----test-boundary');
  assert.equal(built.contentType, 'multipart/form-data; boundary=----test-boundary');
  const text = Buffer.from(built.bytes).toString('latin1');
  assert.ok(text.startsWith('------test-boundary\r\nContent-Disposition: form-data; name="kind"\r\n\r\nattachment\r\n'));
  assert.ok(text.includes('name="n"\r\n\r\n3\r\n'));
  assert.ok(!text.includes('name="skip"'));
  assert.ok(text.includes('filename="a %22b%22.bin"'));
  assert.ok(text.includes('Content-Type: application/octet-stream\r\n\r\n'));
  assert.ok(text.endsWith('\r\n------test-boundary--\r\n'));
  const start = text.indexOf('application/octet-stream\r\n\r\n') + 'application/octet-stream\r\n\r\n'.length;
  assert.deepEqual([...built.bytes.slice(start, start + file.length)], [...file]);
  const random = buildMultipart({ fields: { a: 1 } });
  assert.match(random.boundary, /^----Capiz[0-9a-f]{24}$/);
  assert.notEqual(random.boundary, buildMultipart({ fields: { a: 1 } }).boundary);
});

test('multipart picks another boundary when a file contains it', () => {
  const collide = new TextEncoder().encode('xx----same-boundaryyy');
  const built = buildMultipart({ files: [{ bytes: collide }] }, '----same-boundary');
  assert.notEqual(built.boundary, '----same-boundary');
});

// ---------- error mapping (§3.6) ----------

test('REST errors map to the kinds of §3.6', () => {
  const cases = [
    [0, null, 'offline'],
    [403, { error: 'studio_readonly', detail: 'Read-only live test: POST /api/x was not sent to Hermes.', tier: 'write', host: '' }, 'readonly'],
    [403, { detail: 'profile_scope_mismatch' }, 'scope'],
    [403, { error: { code: 'hermes_studio_blocked' } }, 'offline'],
    [400, { detail: 'name is required' }, 'invalid'],
    [400, { detail: 'Refusing: two profiles are served; pass profile explicitly.' }, 'refused'],
    [422, { detail: [{ loc: ['query', 'days'], msg: 'Input should be greater than 0' }, { msg: 'Field required' }] }, 'invalid'],
    [401, { detail: 'Unauthorized' }, 'unauthorized'],
    [404, { detail: 'Skill not found: foo' }, 'not_found'],
    [404, { detail: 'Not Found' }, 'unknown_method'],
    [404, { detail: 'Not Found', mock: 'route not implemented' }, 'unknown_method'],
    [404, { detail: 'Plugin not found' }, 'unknown_method'],
    [409, { detail: 'revision_conflict' }, 'conflict'],
    [503, { error: 'gateway_not_ready', state: 'draining' }, 'unavailable'],
    [500, { detail: 'spawn failed' }, 'server'],
    [502, null, 'server'],
    [418, { detail: 'teapot' }, 'refused'],
  ];
  for (const [status, payload, kind] of cases) {
    const error = classifyRestError(status, payload, { method: 'GET', path: '/api/x' });
    assert.ok(error instanceof HermesError);
    assert.equal(error.kind, kind, `${status} ${JSON.stringify(payload)}`);
  }
  const ro = classifyRestError(403, { error: 'studio_readonly', detail: 'Read-only live test: GET /api/pairing was not sent to Hermes.', tier: 'B2', host: 'portal.nousresearch.com' });
  assert.equal(ro.tier, 'B2');
  assert.equal(ro.host, 'portal.nousresearch.com');
  assert.equal(restErrorMessage({ detail: [{ msg: 'a' }, { msg: 'b' }] }), 'a; b');
  assert.equal(restErrorMessage({ error: { message: 'boom' } }), 'boom');
  assert.equal(restErrorMessage(null, 500), 'Hermes answered 500.');
});

test('RPC errors map to the kinds of §3.6', () => {
  const rpcError = (code, message = 'x', data = undefined) => Object.assign(new Error(message), { code, rpcCode: code, ...(data ? { data } : {}) });
  const cases = [
    [rpcError(4001, 'studio_readonly', { reason: 'studio_readonly', method: 'reload.mcp', tier: 'write', host: '' }), 'readonly'],
    [rpcError(4001, 'invalid params', { reason: 'invalid_params', fields: ['x'] }), 'invalid'],
    [rpcError(4001, 'profile mismatch', { reason: 'profile_mismatch' }), 'scope'],
    [rpcError(4001, 'draining', { reason: 'runtime_draining' }), 'unavailable'],
    [rpcError(4001, 'not_found', { reason: 'not_found' }), 'not_found'],
    [rpcError(4001, 'denied', { reason: 'session_control_denied' }), 'refused'],
    [rpcError(4000, 'unknown key profile'), 'invalid'],
    [rpcError(4019), 'invalid'],
    [rpcError(4063), 'invalid'],
    [rpcError(5026, 'install refused', { reason: 'exists' }), 'refused'],
    [rpcError(4031), 'refused'],
    [rpcError(4032), 'refused'],
    [rpcError(4090, 'ORG_POLICY_BLOCKED', { reason: 'ORG_POLICY_BLOCKED' }), 'refused'],
    [rpcError(4090, 'conflict'), 'conflict'],
    [rpcError(4064, 'profile unavailable', { reason: 'profile_unavailable' }), 'scope'],
    [rpcError(4064, 'gone', { reason: 'not_found' }), 'not_found'],
    [rpcError(4041), 'not_found'],
    [rpcError(4004), 'not_found'],
    [rpcError(-32601, 'Method not found', { reason: 'unknown_method' }), 'unknown_method'],
    [rpcError(5001, 'storage'), 'server'],
    [new Error('WebSocket is not open'), 'offline'],
    [new Error('WebSocket closed'), 'offline'],
    [new Error('Gateway RPC inbox.list timed out'), 'timeout'],
  ];
  for (const [error, kind] of cases) assert.equal(classifyRpcError(error, { method: 'm' }).kind, kind, `${error.code} ${error.message}`);
  const ro = classifyRpcError(rpcError(4001, 'studio_readonly', { reason: 'studio_readonly', tier: 'B2', host: 'portal.nousresearch.com' }));
  assert.equal(ro.tier, 'B2');
  assert.equal(ro.host, 'portal.nousresearch.com');
  const kept = new HermesError('x', { kind: 'forbidden' });
  assert.equal(classifyRpcError(kept), kept);
});

// ---------- actions (§1.4 of the system research doc) ----------

test('action lines are cut at the last "=== <name> started" header', () => {
  const lines = ['old 1', '=== doctor started 2026-12-19 09:00:00 ===', 'old run', '', '=== doctor started 2026-12-20 10:00:00 abc123 ===', 'new 1', 'new 2'];
  assert.deepEqual(cutActionLines(lines, 'doctor'), { lines: ['new 1', 'new 2'], header: '=== doctor started 2026-12-20 10:00:00 abc123 ===' });
  assert.deepEqual(cutActionLines(['a', 'b'], 'doctor'), { lines: ['a', 'b'], header: null });
  assert.deepEqual(cutActionLines(['=== backup started x ===', 'z'], 'doctor').header, null);
  assert.deepEqual(cutActionLines(null, 'doctor'), { lines: [], header: null });
});

test('action outcomes: running, ok, failed, unknown', () => {
  assert.equal(actionOutcome({ running: true, exit_code: null, pid: 42, lines: [] }, 'doctor').status, 'running');
  assert.deepEqual(actionOutcome({ running: false, exit_code: 0, pid: 42, lines: ['=== doctor started t ===', 'ok'] }, 'doctor'), { status: 'ok', exitCode: 0, lines: ['ok'], header: '=== doctor started t ===', pid: 42 });
  assert.equal(actionOutcome({ running: false, exit_code: 2, pid: 42, lines: [] }, 'doctor').status, 'failed');
  assert.equal(actionOutcome({ running: false, exit_code: 2, pid: 42, lines: [] }, 'doctor').exitCode, 2);
  const unknown = actionOutcome({ running: false, exit_code: null, pid: null, lines: ['=== doctor started 2026-12-01 ===', 'stale'] }, 'doctor');
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.exitCode, null);
});

test('pollAction runs until the action ends, rides out a restart, and reports gone/timeout', async () => {
  const answers = [
    { running: true, exit_code: null, pid: 1, lines: ['=== doctor started a ===', 'one'] },
    Object.assign(new Error('down'), { kind: 'unavailable' }),
    { running: true, exit_code: null, pid: 1, lines: ['=== doctor started a ===', 'one', 'two'] },
    { running: false, exit_code: 0, pid: 1, lines: ['=== doctor started a ===', 'one', 'two', 'done'] },
  ];
  const seen = [];
  const calls = [];
  const rest = async (path, opts) => {
    calls.push({ path, opts });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const result = await pollActionWith(rest, 'doctor', { profile: 'bumble', lines: 50, intervalMs: 1, onUpdate: (u) => seen.push(u.status) });
  assert.deepEqual(result, { status: 'ok', exitCode: 0, lines: ['one', 'two', 'done'] });
  assert.equal(calls[0].path, '/api/actions/doctor/status');
  assert.equal(calls[0].opts.query.lines, 50);
  assert.equal(calls[0].opts.profile, 'bumble');
  assert.deepEqual(seen, ['running', 'running', 'ok']);

  const gone = await pollActionWith(async () => { throw Object.assign(new Error('Unknown action'), { kind: 'not_found' }); }, 'nope', { intervalMs: 1 });
  assert.equal(gone.status, 'gone');

  const forever = await pollActionWith(async () => ({ running: true, exit_code: null, pid: 1, lines: [] }), 'doctor', { intervalMs: 1, maxPolls: 3 });
  assert.equal(forever.status, 'timeout');

  // Nothing ever ran (unknown twice) → unknown, not a timeout.
  const never = await pollActionWith(async () => ({ running: false, exit_code: null, pid: null, lines: ['=== doctor started old ===', 'x'] }), 'doctor', { intervalMs: 1 });
  assert.equal(never.status, 'unknown');

  await assert.rejects(pollActionWith(async () => { throw Object.assign(new Error('nope'), { kind: 'server' }); }, 'doctor', { intervalMs: 1 }), (error) => error.kind === 'server');

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(pollActionWith(async () => ({ running: true }), 'doctor', { signal: controller.signal }), (error) => error.name === 'AbortError');
});

test('pollJob polls until done or error', async () => {
  const jobs = [{ job_id: 'j', status: 'running', percent: 10 }, { job_id: 'j', status: 'done', percent: 100 }];
  const updates = [];
  const job = await pollJobWith(async (path) => { assert.equal(path, '/api/local-models/jobs/j'); return jobs.shift(); }, 'j', { onUpdate: (j) => updates.push(j.status) });
  assert.equal(job.status, 'done');
  assert.deepEqual(updates, ['running', 'done']);
  const gone = await pollJobWith(async () => { throw Object.assign(new Error('job not found'), { kind: 'not_found' }); }, 'x', {});
  assert.equal(gone.status, 'gone');
});

// ---------- client surface ----------

test('the hermes client exposes the §3.1 surface', () => {
  for (const name of ['rpc', 'rest', 'download', 'imageURL', 'pollAction', 'pollJob', 'on', 'status', 'onStatus', 'profiles', 'active', 'launch', 'recentCalls']) {
    assert.equal(typeof hermes[name], 'function', name);
  }
  assert.equal(typeof hermes.scope.get, 'function');
  assert.equal(typeof hermes.scope.set, 'function');
  assert.equal(typeof hermes.scope.onChange, 'function');
  assert.equal(hermes.launch(), 'default');
  assert.equal(hermes.readOnly, false);
  assert.equal(hermes.readOnlyTier, null);
  assert.equal(hermes.status(), 'idle');
  assert.ok(hermes.profiles().includes('default'));
});

test('scope get/set/onChange ignores empty and "all"', () => {
  const seen = [];
  const off = hermes.scope.onChange((next, prev) => seen.push([next, prev]));
  const start = hermes.scope.get();
  hermes.scope.set('bumble');
  hermes.scope.set('all');
  hermes.scope.set('');
  hermes.scope.set('bumble');
  off();
  hermes.scope.set('default');
  assert.equal(hermes.scope.get(), 'default');
  assert.deepEqual(seen, start === 'bumble' ? [] : [['bumble', start]]);
});

test('rpc() pre-checks reject before any socket is opened and are logged as metadata only', async () => {
  await assert.rejects(hermes.rpc('session.create', {}), (error) => error.kind === 'forbidden');
  await assert.rejects(hermes.rpc('tools.list', {}, { profile: 'bumble' }), (error) => error.kind === 'profile_unroutable');
  await assert.rejects(hermes.rpc('not.a.method', {}), (error) => error.code === 'unlisted_method');
  const log = hermes.recentCalls();
  assert.ok(log.length >= 3);
  for (const entry of log) assert.deepEqual(Object.keys(entry).sort(), ['kind', 'ms', 'name', 'profile', 'status']);
  assert.equal(hermes.status(), 'idle');
});
