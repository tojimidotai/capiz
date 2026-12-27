// integ-web: the foundation fixes that have pure logic (api.mjs error mapping, hermes.download errors, pageBlob's
// in-place replace). DOM behaviour (kit.card, toasts, tabHost, shell) is checked in the real app (NOTES.md).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const api = await import(new URL('studio/api.mjs', WEB).href);

const rpcError = (code, message, data) => Object.assign(new Error(message), { code, data });

test('REST 409: a managed install / admin-locked key / "Cannot …" is a refusal; a race stays a conflict', () => {
  const managed = 'Cannot save configuration: this Hermes installation is managed by Homebrew.\nUse your package manager to upgrade or reinstall Hermes.';
  assert.equal(api.classifyRestError(409, { detail: managed }).kind, 'refused');
  assert.equal(api.classifyRestError(409, { detail: 'Cannot set OPENAI_API_KEY: it is managed by your administrator (/etc/hermes/.env) and cannot be changed.' }).kind, 'refused');
  assert.equal(api.classifyRestError(409, { detail: 'Cannot change the update channel while an update is running.' }).kind, 'refused');
  assert.equal(api.classifyRestError(409, { detail: 'revision_conflict' }).kind, 'conflict');
  assert.equal(api.classifyRestError(409, { detail: 'Job is already running or was claimed by another scheduler.' }).kind, 'conflict');
  assert.equal(api.classifyRestError(409, { detail: 'File already exists' }).kind, 'conflict');
});

test('fullMessage keeps the uncut text; message stays one paragraph ≤ 600 chars', () => {
  const report = `Not installed: the scan found 3 findings.\n\n${'finding line\n'.repeat(80)}`;
  const rpc = api.classifyRpcError(rpcError(4031, report, {}), { method: 'plugins.manage' });
  assert.equal(rpc.message, 'Not installed: the scan found 3 findings.');
  assert.equal(rpc.fullMessage, report.trim());
  const long = 'x'.repeat(900);
  const rest = api.classifyRestError(400, { detail: long });
  assert.equal(rest.message.length, 600);
  assert.equal(rest.fullMessage, long);
  const plain = new api.HermesError('short');
  assert.equal(plain.fullMessage, 'short');
});

test('RPC 4064: a missing item is not_found, an unavailable profile stays scope', () => {
  assert.equal(api.classifyRpcError(rpcError(4064, "server 'weather' not found", {})).kind, 'not_found');
  assert.equal(api.classifyRpcError(rpcError(4064, 'gone', { reason: 'not_found' })).kind, 'not_found');
  assert.equal(api.classifyRpcError(rpcError(4064, "profile 'ghost' not found", {})).kind, 'scope');
  assert.equal(api.classifyRpcError(rpcError(4064, 'profile unavailable', { reason: 'profile_unavailable' })).kind, 'scope');
  assert.equal(api.classifyRpcError(rpcError(4064, 'not served here', {})).kind, 'scope');
});

test('a native download that answered saved:false with an error is a HermesError (not a cancelled panel)', () => {
  const tooBig = api.downloadError({ saved: false, error: 'Hermes answered 413.', status: 413 }, '/api/files/download');
  assert.ok(tooBig instanceof api.HermesError);
  assert.equal(tooBig.kind, 'invalid');
  assert.equal(tooBig.code, 'too_large');
  assert.equal(tooBig.status, 413);
  assert.equal(api.downloadError({ saved: false, error: 'Hermes answered 404.', status: 404 }).kind, 'not_found');
  assert.equal(api.downloadError({ saved: false, error: 'Hermes answered 403.', status: 403 }).kind, 'refused');
  const ro = api.downloadError({ saved: false, code: 'studio_readonly', tier: 'A', host: '', error: 'refused' });
  assert.equal(ro.kind, 'readonly');
  assert.equal(api.downloadError({ saved: false, error: "Couldn't write the file: disk full" }).kind, 'server');
});

test('pageBlob.write replaces in place when files.replace exists, else puts a new copy and deletes the old', async () => {
  const calls = [];
  let nextId = 1;
  const files = new Map();
  let replaceKnown = true;
  globalThis.HSNative = {
    async call(op, args) {
      calls.push(op);
      if (op === 'files.put') { const id = `id${nextId++}`; files.set(id, args.base64); return { id }; }
      if (op === 'files.replace') {
        if (!replaceKnown) throw new Error(`Unknown bridge op: ${op}`);
        if (!files.has(args.id)) throw new Error('File not found');
        files.set(args.id, args.base64); return { id: args.id };
      }
      if (op === 'files.get') return { base64: files.get(args.id) };
      if (op === 'files.delete') { files.delete(args.id); return true; }
      throw new Error(`Unknown bridge op: ${op}`);
    },
  };
  // A fresh import so the module-level "replace supported" flag starts unknown.
  const store = await import(`${new URL('studio/store.mjs', WEB).href}?replace=${Date.now()}`);
  const blob = store.pageBlob('library');
  await blob.write('index', { n: 1 });
  await blob.write('index', { n: 2 });
  assert.deepEqual(await blob.read('index'), { n: 2 });
  assert.deepEqual(calls.filter((op) => op !== 'files.get'), ['files.put', 'files.replace']);
  assert.equal(files.size, 1);
  // An older native layer: put + delete, once told the op is unknown.
  replaceKnown = false;
  const store2 = await import(`${new URL('studio/store.mjs', WEB).href}?old=${Date.now()}`);
  const blob2 = store2.pageBlob('library');
  await blob2.write('index', { n: 3 }); // first write of this instance: a new copy
  calls.length = 0;
  await blob2.write('index', { n: 3.5 });
  assert.deepEqual(calls, ['files.replace', 'files.put', 'files.delete']);
  calls.length = 0;
  await blob2.write('index', { n: 4 });
  assert.deepEqual(calls, ['files.put', 'files.delete']);
  assert.deepEqual(await blob2.read('index'), { n: 4 });
  delete globalThis.HSNative;
});

test('router: a page without tabs answers tab:null even after a bad tab (noTabs)', async () => {
  const { createRouterCore } = await import(new URL('studio/shell.mjs', WEB).href);
  const registry = await import(new URL('studio/registry.mjs', WEB).href);
  const core = createRouterCore({
    known: (id) => Boolean(registry.pageEntry(id)),
    openPage: async (id, opts) => (id === 'routines'
      ? { ready: true, tab: null, noTabs: true, ...(opts.tab ? { error: 'unknown_tab' } : {}) }
      : { ready: true, tab: opts.tab ?? null }),
  });
  const bad = await core.go('routines', { tab: 'nope' });
  assert.equal(bad.tab, null);
  assert.equal(bad.error, 'unknown_tab');
  const again = await core.go('routines');
  assert.equal(again.tab, null);
  assert.equal(again.error, undefined);
  const market = await core.go('market', { tab: 'installed' });
  assert.equal(market.tab, 'installed');
  assert.equal((await core.go('market')).tab, 'installed');
});
