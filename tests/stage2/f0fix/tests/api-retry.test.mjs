// f0fix RG-4: api.mjs rest() never sends a non-idempotent request twice unless the proxy proved it never reached
// Hermes (403 hermes_studio_blocked) AND re-discovery found a different listener. RG-8: raster image types only.
// Runs in its own node process (node --test runs each file separately), with a fake native bridge installed BEFORE
// api.mjs is imported, so IS_CAPIZ is true and the listener is known.
// Run: node --test tests/stage2/f0fix/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const LISTENER = 'http://127.0.0.1:50123';
const MOVED = 'http://127.0.0.1:50999';
let identifyOrigin = LISTENER;
globalThis.HSNative = {
  call: async (op) => {
    if (op === 'gateway.identify') return { ok: true, apiOrigin: identifyOrigin, profiles: ['default', 'bumble'], codeVersion: '1.0.7' };
    throw new Error(`unexpected native op ${op}`);
  },
};
globalThis.Capiz = { gateway: { listener: LISTENER, profiles: ['default', 'bumble'], version: '1.0.7', activeProfile: 'default' }, boot: {} };

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const api = await import(new URL('studio/api.mjs', WEB).href);
const { hermes, shouldRetryRest, isRasterImageType, HermesError } = api;

const calls = [];
let script = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {} });
  const step = script.shift();
  if (!step) throw new TypeError('Load failed');
  if (step === 'reject') throw new TypeError('Load failed');
  return step();
};
const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const blocked = json(403, { error: { code: 'hermes_studio_blocked', message: 'stale listener' } });

function reset({ moved = false } = {}) {
  calls.length = 0;
  script = [];
  identifyOrigin = moved ? MOVED : LISTENER;
  globalThis.Capiz.gateway.listener = LISTENER;
}

// Re-discovery reuses a pass that finished < 1.5 s ago; each test waits it out so it really asks the native layer.
const settle = () => new Promise((resolve) => setTimeout(resolve, 1600));

test('shouldRetryRest: GET/HEAD after a failed fetch or a blocked answer; others only when blocked and moved', () => {
  assert.equal(shouldRetryRest({ method: 'GET', failedBeforeResponse: true, listener: LISTENER, moved: LISTENER }), true);
  assert.equal(shouldRetryRest({ method: 'head', blocked: true, listener: LISTENER, moved: LISTENER }), true);
  assert.equal(shouldRetryRest({ method: 'POST', failedBeforeResponse: true, listener: LISTENER, moved: LISTENER }), false);
  assert.equal(shouldRetryRest({ method: 'POST', failedBeforeResponse: true, listener: LISTENER, moved: MOVED }), false, 'a rejected POST may have run');
  assert.equal(shouldRetryRest({ method: 'POST', blocked: true, listener: LISTENER, moved: LISTENER }), false, 'same listener: would be refused again');
  assert.equal(shouldRetryRest({ method: 'POST', blocked: true, listener: LISTENER, moved: MOVED }), true);
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    assert.equal(shouldRetryRest({ method, failedBeforeResponse: true, listener: LISTENER, moved: MOVED }), false, method);
  }
  assert.equal(shouldRetryRest({ method: 'GET', failedBeforeResponse: true, listener: LISTENER, moved: '' }), false, 'no listener');
  assert.equal(shouldRetryRest({ method: 'GET', listener: LISTENER, moved: LISTENER }), false, 'nothing went wrong');
});

test('a POST whose fetch rejects is sent once (cron trigger, install, restart, delete)', async () => {
  reset();
  await settle();
  script = ['reject', json(200, { ok: true })];
  await assert.rejects(hermes.rest('/api/cron/jobs/j1/trigger', { method: 'POST', body: {}, profile: 'default' }),
    (error) => error instanceof HermesError && error.kind === 'offline');
  assert.equal(calls.length, 1, `sent ${calls.length} times`);
  assert.equal(calls[0].method, 'POST');
});

test('a POST whose fetch rejects is not resent even when the gateway moved', async () => {
  reset({ moved: true });
  await settle();
  script = ['reject', json(200, { ok: true })];
  await assert.rejects(hermes.rest('/api/gateway/restart', { method: 'POST', body: {}, profile: null }));
  assert.equal(calls.length, 1);
});

test('a DELETE answered 403 hermes_studio_blocked is resent once to a moved listener', async () => {
  reset({ moved: true });
  await settle();
  script = [blocked, json(200, { ok: true })];
  const result = await hermes.rest('/api/cron/jobs/j1', { method: 'DELETE', profile: 'default' });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.startsWith(LISTENER) && calls[1].url.startsWith(MOVED), JSON.stringify(calls.map((c) => c.url)));
});

test('a POST answered 403 hermes_studio_blocked is not resent to the same listener', async () => {
  reset();
  await settle();
  script = [blocked, json(200, { ok: true })];
  await assert.rejects(hermes.rest('/api/skills/toggle', { method: 'POST', body: { name: 'x', enabled: true }, profile: 'default' }));
  assert.equal(calls.length, 1);
});

test('a GET whose fetch rejects is retried once after re-discovery', async () => {
  reset();
  await settle();
  script = ['reject', json(200, [{ name: 'x' }])];
  const rows = await hermes.rest('/api/skills', { profile: 'default' });
  assert.deepEqual(rows, [{ name: 'x' }]);
  assert.equal(calls.length, 2);
});

test('remote images: raster types only (SVG refused), marker header sent', async () => {
  assert.equal(isRasterImageType('image/png'), true);
  assert.equal(isRasterImageType('image/jpeg; charset=binary'), true);
  assert.equal(isRasterImageType('IMAGE/WEBP'), true);
  assert.equal(isRasterImageType('image/svg+xml'), false);
  assert.equal(isRasterImageType('text/html'), false);
  assert.equal(isRasterImageType(''), false);
  reset();
  globalThis.URL.createObjectURL = () => 'blob:hermes-studio://app/test';
  script = [() => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { 'Content-Type': 'image/svg+xml' } })];
  await assert.rejects(hermes.remoteImageURL('https://raw.githubusercontent.com/o/r/s/logo.svg'), (error) => error.code === 'not_image');
  assert.equal(calls[0].headers['X-Hermes-Studio-Image'], '1', 'marker header asks the proxy for its image-only rules');
  script = [() => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 200, headers: { 'Content-Type': 'image/png' } })];
  assert.equal(await hermes.remoteImageURL('https://raw.githubusercontent.com/o/r/s/logo.png'), 'blob:hermes-studio://app/test');
});
