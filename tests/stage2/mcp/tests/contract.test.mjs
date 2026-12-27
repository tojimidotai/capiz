// P-mcp: tab contract (exports, no DOM at import), every t('key') the modules use exists, copy rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as tabModule from '../../../../Capiz/Web/studio/pages/connections/mcp/mcp.mjs';
import STRINGS from '../../../../Capiz/Web/studio/pages/connections/mcp/strings.mjs';

const dir = fileURLToPath(new URL('../../../../Capiz/Web/studio/pages/connections/mcp/', import.meta.url));

test('tab contract: id, title, css, mountTab/mount', () => {
  assert.equal(tabModule.tab.id, 'mcp');
  assert.equal(tabModule.tab.title, 'MCP servers');
  assert.equal(tabModule.tab.css, './mcp.css');
  assert.equal(typeof tabModule.mountTab, 'function');
  assert.equal(tabModule.mount, tabModule.mountTab);
  assert.ok(readdirSync(dir).includes('mcp.css'));
});

test('every strings key used in the modules exists (and nothing is left unused)', () => {
  const used = new Set();
  for (const file of ['mcp.mjs', 'add-server.mjs', 'oauth-flow.mjs', 'model.mjs']) {
    const src = readFileSync(dir + file, 'utf8');
    for (const match of src.matchAll(/\bt\('([A-Za-z0-9]+)'/g)) used.add(match[1]);
    for (const match of src.matchAll(/\bkey: '(add[A-Z][A-Za-z0-9]+)'/g)) used.add(match[1]);
    for (const match of src.matchAll(/'(status[A-Z][A-Za-z]+|filter[A-Z][A-Za-z]+)'/g)) used.add(match[1]);
  }
  const missing = [...used].filter((key) => !(key in STRINGS));
  assert.deepEqual(missing, []);
  const unused = Object.keys(STRINGS).filter((key) => !used.has(key) && key !== 'tabTitle');
  assert.deepEqual(unused, [], 'unused strings');
});

test('copy rules: sentence case, no "profile"/"session"/"MCP server" jargon in user copy, no Desktop strings', () => {
  for (const [key, value] of Object.entries(STRINGS)) {
    const texts = typeof value === 'string' ? [value] : Object.values(value);
    for (const text of texts) {
      assert.doesNotMatch(text, /\bprofile\b|\bsession\b/i, `${key}: say agent / chat`);
      assert.doesNotMatch(text, /Hermes Desktop/, key);
      assert.ok(!/\s{2,}/.test(text), `${key}: double space`);
    }
  }
  // the add-sheet title, buttons and tabs are sentence case
  for (const key of ['addTitle', 'addSubmit', 'primaryAdd', 'applyNow', 'oauthConnectNow', 'toolsAllowAll', 'keySave']) {
    const words = STRINGS[key].split(' ').slice(1);
    assert.ok(words.every((word) => word === word.toLowerCase() || /^(MCP|API|OAuth)/.test(word)), `${key}: ${STRINGS[key]}`);
  }
});

test('no DOM or network at import; only own folder, studio and lib imports', () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.mjs'))) {
    const src = readFileSync(dir + file, 'utf8');
    const code = src.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line)).join('\n');
    for (const match of src.matchAll(/^import .* from '([^']+)'/gm)) {
      const spec = match[1];
      assert.ok(spec.startsWith('./') || spec === '../../../i18n.mjs', `${file} imports ${spec}`);
    }
    assert.doesNotMatch(code, /\bfetch\(/, `${file}: network goes through ctx.api`);
    assert.doesNotMatch(code, /innerHTML/, `${file}: text only`);
    assert.doesNotMatch(code, /always:\s*true/, `${file}: never reload.mcp always:true`);
    assert.doesNotMatch(code, /client_redirect_uri/, `${file}: Hermes binds the OAuth receiver`);
  }
});

test('serverCount: one Tier A list read, null on failure, never throws', async () => {
  const calls = [];
  const api = { rpc: async (method, params, opts) => { calls.push([method, params, opts.profile]); return { servers: [{ name: 'a' }, { name: 'b' }] }; } };
  assert.equal(await tabModule.serverCount(api, { profile: 'bumble' }), 2);
  assert.deepEqual(calls, [['mcp.servers.list', {}, 'bumble']]);
  assert.equal(await tabModule.serverCount({ rpc: async () => { throw new Error('down'); } }, { profile: 'x' }), null);
  assert.equal(await tabModule.serverCount({ rpc: async () => ({}) }, {}), null);
});
