// P-mcp: Add server form validation, params (secrets only where Hermes expects them) and error placement.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as a from '../../../../Capiz/Web/studio/pages/connections/mcp/add-server.mjs';

const remote = (over = {}) => ({ name: 'docs', type: 'remote', url: 'https://docs.example.invalid/mcp', signIn: 'none', apiKey: '', ...over });
const local = (over = {}) => ({ name: 'notes', type: 'local', command: 'uvx', argsText: 'notes-mcp --root "~/My Notes"', env: [], ...over });

test('remote: none / API key / OAuth params', () => {
  assert.equal(a.validateAddForm(remote()).ok, true);
  assert.deepEqual(a.buildAddParams(remote()), { name: 'docs', config: { url: 'https://docs.example.invalid/mcp' } });
  assert.deepEqual(a.buildAddParams(remote({ signIn: 'key', apiKey: '  sk-123 ' })), { name: 'docs', config: { url: 'https://docs.example.invalid/mcp' }, bearer_token: 'sk-123' });
  assert.deepEqual(a.buildAddParams(remote({ signIn: 'oauth', apiKey: 'ignored' })), { name: 'docs', config: { url: 'https://docs.example.invalid/mcp', auth: 'oauth' } });
  assert.equal('bearer_token' in a.buildAddParams(remote({ apiKey: 'typed-but-none' })), false, 'a key typed while None is chosen is not sent');
});

test('local: command line split, args quoting, env only when set', () => {
  assert.deepEqual(a.buildAddParams(local()), { name: 'notes', config: { command: 'uvx', args: ['notes-mcp', '--root', '~/My Notes'] } });
  assert.deepEqual(a.buildAddParams(local({ command: 'npx -y ledger-mcp --db "a b.db"', argsText: '' })), { name: 'notes', config: { command: 'npx', args: ['-y', 'ledger-mcp', '--db', 'a b.db'] } });
  assert.deepEqual(a.buildAddParams(local({ env: [{ key: 'TOKEN', value: 'v1' }, { key: '', value: '' }, { key: ' LEVEL ', value: 'info' }] })).config.env, { TOKEN: 'v1', LEVEL: 'info' });
  assert.deepEqual(a.commandParts('python3', ''), { command: 'python3', args: [], error: null });
});

test('validation errors name the strings to show', () => {
  const e = (form, opts) => a.validateAddForm(form, opts).errors;
  assert.deepEqual(e(remote({ name: '' })).name, { key: 'addNameRequired' });
  assert.deepEqual(e(remote({ name: 'has space' })).name, { key: 'addNameInvalid' });
  assert.deepEqual(e(remote({ name: 'Docs' }), { existing: ['docs'] }).name, { key: 'addNameTaken', params: { name: 'Docs' } });
  assert.deepEqual(e(remote({ url: '' })).url, { key: 'addUrlRequired' });
  assert.deepEqual(e(remote({ url: 'ftp://x.invalid' })).url, { key: 'addUrlInvalid' });
  assert.deepEqual(e(remote({ url: 'https://u:p@x.invalid' })).url, { key: 'addUrlInvalid' });
  assert.deepEqual(e(remote({ signIn: 'key', apiKey: ' ' })).apiKey, { key: 'addKeyRequired' });
  assert.deepEqual(e(local({ command: '' })).command, { key: 'addCommandRequired' });
  assert.deepEqual(e(local({ argsText: '"open' })).args, { key: 'addArgsUnclosed' });
  assert.deepEqual(e(local({ command: 'npx "x', argsText: '' })).command, { key: 'addArgsUnclosed' });
  assert.equal(e(local({ url: '' })).url, undefined, 'remote fields are not checked for a local server');
  const env = e(local({ env: [{ key: '1BAD', value: 'x' }, { key: 'OK', value: 'x' }, { key: 'OK', value: 'y' }, { key: 'EMPTY', value: '' }, { key: '', value: '' }] })).env;
  assert.deepEqual(env, [
    { index: 0, field: 'key', key: 'addEnvKeyInvalid' },
    { index: 2, field: 'key', key: 'addEnvKeyDuplicate', params: { key: 'OK' } },
    { index: 3, field: 'value', key: 'addEnvValueMissing', params: { key: 'EMPTY' } },
  ]);
});

test('server refusals land on the right field', () => {
  assert.equal(a.errorField({ code: 4090, message: "server 'docs' already exists" }), 'name');
  assert.equal(a.errorField({ code: 4090, message: "server 'x' is provided by plugin 'p' and cannot be modified" }), 'name');
  assert.equal(a.errorField({ code: 4063, message: "config must specify a 'url' (http) or 'command' (stdio)" }, 'remote'), 'url');
  assert.equal(a.errorField({ code: 4063, message: "config must specify a 'url' (http) or 'command' (stdio)" }, 'local'), 'command');
  assert.equal(a.errorField({ code: 4063, message: 'name required' }), 'name');
  assert.equal(a.errorField({ code: 5024, message: 'Bearer token is required' }, 'remote'), 'apiKey');
  assert.equal(a.errorField({ code: 4001, message: "server 'x' rejected: suspicious command/args configuration" }, 'local'), null);
  assert.equal(a.errorField({ code: 5024, message: 'boom' }), null);
  assert.equal(a.isWebUrl('http://127.0.0.1:8080/mcp'), true);
  assert.equal(a.isWebUrl('https://'), false);
});
