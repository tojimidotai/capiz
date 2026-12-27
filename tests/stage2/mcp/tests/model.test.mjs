// P-mcp: pure model (merge, status text mapping, waiting-to-apply, tool include/exclude, messages, args).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../../../../Capiz/Web/studio/pages/connections/mcp/model.mjs';
import STRINGS from '../../../../Capiz/Web/studio/pages/connections/mcp/strings.mjs';

const list = { servers: [
  { name: 'notes-index', transport: 'stdio', url: null, command: 'uvx', args: ['notes-index-mcp', '--root', '~/My Notes'], env: ['NOTES_TOKEN'], auth: null, oauth_tokens_present: null, enabled: true, tools: { exclude: ['rebuild_index'] }, source: 'config', plugin: null },
  { name: 'team-wiki', transport: 'http', url: 'https://wiki.example.invalid/mcp?x=1', command: null, args: [], env: [], auth: 'oauth', oauth_tokens_present: true, enabled: true, tools: null, source: 'config', plugin: null },
  { name: 'calendar', transport: 'http', url: 'https://cal.example.invalid/mcp', command: null, args: [], env: [], auth: 'oauth', oauth_tokens_present: false, enabled: true, tools: null, source: 'config', plugin: null },
  { name: 'weather', transport: 'http', url: 'https://weather.example.invalid/mcp', command: null, args: [], env: [], auth: null, oauth_tokens_present: null, enabled: false, tools: null, source: 'config', plugin: null },
  { name: 'code-lens', transport: 'stdio', url: null, command: 'code-lens', args: ['--mcp'], env: ['CODE_LENS_HOME'], auth: null, oauth_tokens_present: null, enabled: true, tools: { prompts: false }, source: 'plugin', plugin: 'code-lens', description: 'Finds symbols.' },
] };
const status = { servers: [
  { name: 'notes-index', transport: 'stdio', tools: 5, connected: true, disabled: false, status: 'connected', needs_auth: false, source: 'config', plugin: null },
  { name: 'team-wiki', transport: 'http', tools: 4, connected: true, disabled: false, status: 'connected', needs_auth: false, source: 'config', plugin: null },
  { name: 'calendar', transport: 'http', tools: 0, connected: false, disabled: false, status: 'failed', needs_auth: true, source: 'config', plugin: null },
  { name: 'weather', transport: 'http', tools: 0, connected: false, disabled: true, status: 'disabled', needs_auth: false, source: 'config', plugin: null },
  { name: 'code-lens', transport: 'stdio', tools: 4, connected: true, disabled: false, status: 'connected', needs_auth: false, source: 'plugin', plugin: 'code-lens' },
], checked_at: 1 };

const row = (over = {}, live = null) => ({ name: 'x', transport: 'http', url: 'https://x.invalid', command: null, args: [], env: [], auth: null, tokens: null, enabled: true, tools: null, source: 'config', plugin: null, description: '', live, ...over });
const L = (status, extra = {}) => ({ name: 'x', status, tools: 0, connected: status === 'connected', needs_auth: false, ...extra });

test('merge: list order, plugin source, env names, filters, live rows attached', () => {
  const rows = m.mergeServers(list, status);
  assert.deepEqual(rows.map((r) => r.name), ['notes-index', 'team-wiki', 'calendar', 'weather', 'code-lens']);
  assert.equal(rows[4].source, 'plugin');
  assert.equal(rows[4].plugin, 'code-lens');
  assert.equal(rows[4].tools, null, 'prompts:false alone is not a tool filter');
  assert.deepEqual(rows[0].tools, { exclude: ['rebuild_index'] });
  assert.deepEqual(rows[0].env, ['NOTES_TOKEN']);
  assert.equal(rows[1].tokens, true);
  assert.equal(rows[0].live.tools, 5);
  // status read failed → rows still render, live null
  const noLive = m.mergeServers(list, null);
  assert.equal(noLive.length, 5);
  assert.equal(noLive[0].live, null);
  // REST-shaped env (masked dict) gives names only; junk rows are dropped
  const rest = m.mergeServers({ servers: [{ name: 'a', url: 'https://a.invalid', env: { A_KEY: '•••• (len 4)' } }, null, { name: '' }] }, null);
  assert.deepEqual(rest.map((r) => [r.name, r.transport, r.env]), [['a', 'http', ['A_KEY']]]);
});

test('status text mapping covers every Hermes status and the pending cases', () => {
  const cases = [
    [row({}, L('connected', { tools: 6 })), 'connected', 'ok', 6],
    [row({}, L('connecting')), 'connecting', 'accent'],
    [row({ auth: 'oauth', tokens: false }, L('failed', { needs_auth: true })), 'needsSignIn', 'warn'],
    [row({ auth: 'oauth', tokens: true }, L('failed', { needs_auth: true })), 'signedInPending', 'accent'],
    [row({}, L('failed')), 'failed', 'danger'],
    [row({}, L('lazy', { tools: 3 })), 'lazy', 'neutral', 3],
    [row({}, L('configured')), 'configured', 'neutral'],
    [row({}, null), 'configured', 'neutral'],
    [row({ enabled: false }, L('disabled')), 'off', 'neutral'],
    [row({ enabled: false }, null), 'off', 'neutral'],
    [row({ enabled: false }, L('connected', { tools: 2 })), 'offPending', 'neutral'],
    [row({ enabled: false }, L('lazy')), 'offPending', 'neutral'],
    [row({ enabled: true }, L('disabled')), 'configured', 'neutral'],
    [row({ auth: 'oauth', tokens: false }, L('failed', { needs_auth: false })), 'needsSignIn', 'warn'],
  ];
  for (const [r, key, tone, count] of cases) {
    const info = m.statusInfo(r);
    assert.equal(info.key, key, `${JSON.stringify(r.live)} enabled=${r.enabled}`);
    assert.equal(info.tone, tone, key);
    if (count !== undefined) assert.equal(info.count, count);
  }
  assert.equal(m.statusInfo(row({}, L('connecting'))).pulse, true);
  assert.equal(m.statusInfo(row({}, L('connected'))).pulse, false);
  // a failed status read keeps the row as "Status unknown"
  assert.equal(m.statusInfo(row({}, L('connected')), { stale: true }).key, 'unknown');
  assert.equal(m.statusInfo(row({}, L('connected')), { stale: true }).last, 'connected');
  // every key has a string, and the plural reads right
  for (const key of ['connected', 'connecting', 'needsSignIn', 'signedInPending', 'failed', 'lazy', 'configured', 'off', 'offPending', 'unknown']) {
    assert.ok(STRINGS[m.statusStringKey(key)], key);
  }
  assert.equal(m.statusStringKey('nope'), 'statusUnknown');
});

test('waiting to apply, connecting and counts', () => {
  const rows = m.mergeServers(list, status);
  assert.equal(m.waitingToApply(rows), false);
  assert.equal(m.waitingToApply([row({}, null)]), true, 'a new server waits');
  assert.equal(m.waitingToApply([row({ enabled: false }, L('connected'))]), true, 'switched off, still running');
  assert.equal(m.waitingToApply([row({ auth: 'oauth', tokens: true }, L('failed', { needs_auth: true }))]), true, 'signed in, not reconnected');
  assert.equal(m.anyConnecting([row({}, L('connecting'))]), true);
  assert.equal(m.anyConnecting(rows), false);
  assert.deepEqual(m.countRows(rows), { servers: 5, config: 4, plugin: 1, connected: 3, connecting: 0, needsSignIn: 1, failed: 0, off: 1 });
});

test('display text: command lines quote, URLs drop scheme/query, search', () => {
  const rows = m.mergeServers(list, status);
  assert.equal(m.commandLine(rows[0]), "uvx notes-index-mcp --root '~/My Notes'");
  assert.equal(m.commandLine({ command: 'sh', args: ["it's", ''] }), `sh 'it'\\''s' ''`);
  assert.equal(m.targetText(rows[1]), 'wiki.example.invalid/mcp');
  assert.equal(m.displayUrl('https://user:pw@h.invalid/'), 'h.invalid');
  assert.equal(m.displayUrl('not a url?q=1'), 'not a url');
  assert.deepEqual(m.filterRows(rows, 'WIKI').map((r) => r.name), ['team-wiki']);
  assert.deepEqual(m.filterRows(rows, 'symbols').map((r) => r.name), ['code-lens']);
  assert.deepEqual(m.filterRows(rows, 'notes-index-mcp').map((r) => r.name), ['notes-index']);
  assert.equal(m.filterRows(rows, '  ').length, 5);
});

test('tool switches: include/exclude computation', () => {
  const all = ['a', 'b', 'c', 'd'];
  // no filter: switching one off → exclude [it]; back on → cleared
  assert.deepEqual(m.nextToolFilter(null, all, 'b', false), { exclude: ['b'] });
  assert.deepEqual(m.nextToolFilter({ exclude: ['b'] }, all, 'b', true), {});
  assert.deepEqual(m.nextToolFilter({ exclude: ['b'] }, all, 'c', false), { exclude: ['b', 'c'] });
  // no duplicates
  assert.deepEqual(m.nextToolFilter({ exclude: ['b'] }, all, 'b', false), { exclude: ['b'] });
  // include stays include, in the server's order; covering every tool clears it
  assert.deepEqual(m.nextToolFilter({ include: ['c', 'a'] }, all, 'b', true), { include: ['a', 'b', 'c'] });
  assert.deepEqual(m.nextToolFilter({ include: ['a', 'b', 'c'] }, all, 'd', true), {});
  assert.deepEqual(m.nextToolFilter({ include: ['a'] }, all, 'a', false), { include: [] }, 'the last one off = block all');
  // names the server no longer offers are kept (never silently widened)
  assert.deepEqual(m.nextToolFilter({ include: ['a', 'gone'] }, all, 'b', true), { include: ['a', 'b', 'gone'] });
  assert.deepEqual(m.nextToolFilter({ include: ['a', 'b', 'c', 'd', 'gone'] }, all, 'a', true), { include: ['a', 'b', 'c', 'd', 'gone'] });
  assert.deepEqual(m.nextToolFilter({ exclude: ['gone'] }, all, 'a', false), { exclude: ['gone', 'a'] });
  // toolOn / counts / summaries
  assert.equal(m.toolOn(null, 'a'), true);
  assert.equal(m.toolOn({ include: [] }, 'a'), false);
  assert.equal(m.toolOn({ include: ['a'], exclude: ['a'] }, 'a'), true, 'include wins');
  assert.equal(m.toolOn({ exclude: ['a'] }, 'a'), false);
  assert.deepEqual(m.toolCounts({ exclude: ['a'] }, [{ name: 'a' }, { name: 'b' }, 'c']), { on: 2, total: 3 });
  assert.deepEqual(m.filterSummary(null), { key: 'filterAll', count: 0, names: [] });
  assert.deepEqual(m.filterSummary({ include: [] }), { key: 'filterNone', count: 0, names: [] });
  assert.deepEqual(m.filterSummary({ include: ['x', 'y'] }), { key: 'filterOnly', count: 2, names: ['x', 'y'] });
  assert.deepEqual(m.filterSummary({ exclude: ['x'] }), { key: 'filterHidden', count: 1, names: ['x'] });
  assert.equal(m.normalizeFilter({ exclude: [] }), null, 'an empty exclude is no filter');
  assert.equal(m.toolKind({ annotations: { readOnlyHint: true } }), 'read');
  assert.equal(m.toolKind({ annotations: { readOnlyHint: false, destructiveHint: true } }), 'destructive');
  assert.equal(m.toolKind({ annotations: { readOnlyHint: false } }), 'write');
  assert.equal(m.toolKind({}), null);
});

test('messages: KeyError quotes, refusal names, gone detection', () => {
  assert.equal(m.cleanMessage({ message: `"Server 'x' not found"` }), "Server 'x' not found");
  assert.equal(m.cleanMessage({ message: 'first\n\nsecond' }), 'first');
  assert.equal(m.cleanMessage({ fullMessage: 'full text', message: 'cut' }), 'full text');
  const refusal = { code: 4001, kind: 'refused', reason: 'mcp_servers_unavailable', message: 'mcp_servers_unavailable', detail: { reason: 'mcp_servers_unavailable', field: 'mcp_servers', detail: 'did not connect: local-db, calendar-bridge' } };
  assert.equal(m.isUnavailableRefusal(refusal), true);
  assert.deepEqual(m.unavailableNames(refusal), ['local-db', 'calendar-bridge']);
  assert.deepEqual(m.unavailableNames({ detail: { detail: 'confirm prompt now off; did not connect: a' } }), ['a']);
  assert.equal(m.isUnavailableRefusal({ code: 4001, reason: 'invalid_params' }), false);
  assert.equal(m.isGone({ kind: 'not_found' }), true);
  assert.equal(m.isGone({ kind: 'scope', code: 4064, message: "server 'x' not found" }), true);
  assert.equal(m.isGone({ kind: 'scope', code: 4064, message: "profile 'z' not found" }), false);
});

test('names, key variables and argument splitting', () => {
  assert.equal(m.NAME_RE.test('notes-index'), true);
  assert.equal(m.NAME_RE.test('a.b_c'), true);
  assert.equal(m.NAME_RE.test('-bad'), false);
  assert.equal(m.NAME_RE.test('has space'), false);
  assert.equal(m.NAME_RE.test('a/b'), false);
  assert.equal(m.NAME_RE.test('x'.repeat(65)), false);
  assert.equal(m.defaultKeyVar('issue-tracker'), 'MCP_ISSUE_TRACKER_API_KEY');
  assert.equal(m.defaultKeyVar('a.b'), 'MCP_A_B_API_KEY');
  assert.equal(m.ENV_KEY_RE.test('_OK1'), true);
  assert.equal(m.ENV_KEY_RE.test('1BAD'), false);
  assert.deepEqual(m.splitArgs('-y  pkg --root "~/My Notes"'), { args: ['-y', 'pkg', '--root', '~/My Notes'], error: null });
  assert.deepEqual(m.splitArgs(`a 'b c' "d \\" e" f\\ g`), { args: ['a', 'b c', 'd " e', 'f g'], error: null });
  assert.deepEqual(m.splitArgs(`''`), { args: [''], error: null });
  assert.deepEqual(m.splitArgs('"open'), { args: [], error: 'unclosed' });
  assert.deepEqual(m.splitArgs('   '), { args: [], error: null });
});
