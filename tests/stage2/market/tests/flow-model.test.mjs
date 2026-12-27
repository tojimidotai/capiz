// P-market: flow-model.mjs tests (BUILD-PLAN §7 P-market: install outcome mapping (5026 reasons, timeout),
// activation report model; plus inspect, update, update-all and settings mapping).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const f = await import(new URL('studio/pages/market/flow-model.mjs', WEB).href);

const SHA = 'b'.repeat(40);

function rpcError(message, { code = 5026, kind = 'refused', reason = '', fullMessage } = {}) {
  const error = new Error(message.split(/\n\s*\n/)[0]);
  Object.assign(error, { code, kind, reason, detail: reason ? { reason } : {} });
  if (fullMessage !== undefined) error.fullMessage = fullMessage;
  return error;
}

test('classifyInspect: agent, agent+desktop, desktop-only, failed; capabilities only for an agent part', () => {
  const agent = f.classifyInspect({ ok: true, agent: true, desktop: false, agent_name: 'wx', sha: SHA, warnings: [], insecure: false });
  assert.equal(agent.kind, 'agent');
  assert.deepEqual(agent.capabilities, []);
  const both = f.classifyInspect({ ok: true, agent: true, desktop: true, sha: SHA, warnings: ['w1'], insecure: true,
    capabilities: { declared: ['conversation.cards', 'llm.side_question'], hash: 'h'.repeat(64), descriptions: { 'conversation.cards': 'Post cards.' } } });
  assert.equal(both.kind, 'agent+desktop');
  assert.deepEqual(both.capabilities, [{ id: 'conversation.cards', description: 'Post cards.' }, { id: 'llm.side_question', description: '' }]);
  assert.equal(both.hash, 'h'.repeat(64));
  assert.deepEqual(both.warnings, ['w1']);
  assert.equal(both.insecure, true);
  assert.equal(f.classifyInspect({ ok: true, agent: false, desktop: true, sha: SHA }).kind, 'desktop-only');
  const failed = f.classifyInspect({ ok: false, agent: false, desktop: false, error: "'x' is not in the Hermes plugin catalog.", warnings: [] });
  assert.equal(failed.kind, 'failed');
  assert.match(failed.error, /not in the Hermes plugin catalog/);
  assert.equal(f.classifyInspect(null).kind, 'failed');
});

test('installParams sends consent as exactly {sha, hash}, only after Allow', () => {
  const inspect = f.classifyInspect({ ok: true, agent: true, desktop: false, sha: SHA, capabilities: { declared: ['tools.override'], hash: 'c'.repeat(64), descriptions: {} } });
  assert.deepEqual(f.installParams({ catalogName: 'git-helper', inspect, consent: 'allow' }),
    { action: 'install', catalog_name: 'git-helper', enable: true, inspected_sha: SHA, capability_consent: { sha: SHA, hash: 'c'.repeat(64) } });
  assert.deepEqual(f.installParams({ catalogName: 'git-helper', inspect, consent: 'without' }),
    { action: 'install', catalog_name: 'git-helper', enable: true, inspected_sha: SHA });
  assert.equal(f.installParams({ catalogName: 'x', inspect, consent: 'allow', force: true }).force, true);
  const plain = f.classifyInspect({ ok: true, agent: true, desktop: false, sha: SHA });
  assert.equal('capability_consent' in f.installParams({ catalogName: 'x', inspect: plain, consent: 'allow' }), false);
});

test('classifyInstallError: exists by message (1.0.7 sends no data) or data.reason', () => {
  const msg = "Plugin 'csv-tools' already exists. Use force reinstall or run `hermes plugins update csv-tools`.";
  assert.equal(f.classifyInstallError(rpcError(msg)).kind, 'exists');
  assert.equal(f.classifyInstallError(rpcError('Refused.', { reason: 'exists' })).kind, 'exists');
  assert.equal(f.classifyInstallError(rpcError('already exists', { code: 4021 })).kind, 'refused', 'only a 5026 refusal means exists');
});

test('classifyInstallError: source_moved, timeout, readonly, offline and other refusals', () => {
  assert.equal(f.classifyInstallError(rpcError('The source moved.', { reason: 'source_moved' })).kind, 'source_moved');
  assert.equal(f.classifyInstallError(Object.assign(new Error('Gateway RPC timed out'), { kind: 'timeout' })).kind, 'timeout');
  assert.equal(f.classifyInstallError(Object.assign(new Error('x'), { kind: 'readonly', code: 4001 })).kind, 'readonly');
  assert.equal(f.classifyInstallError(Object.assign(new Error('closed'), { kind: 'offline' })).kind, 'offline');
  const other = f.classifyInstallError(rpcError("Plugin 'linux-notify' is unavailable on darwin; supported platforms: linux."));
  assert.equal(other.kind, 'refused');
  assert.match(other.message, /unavailable on darwin/);
});

test('scan blocks: verdict and findings from Hermes\' layout and the mock\'s; caution may retry, dangerous never', () => {
  const hermesReport = [
    'Security scan blocked plugin install: Blocked (dangerous verdict, 2 critical). --force does not override a dangerous verdict.',
    '',
    'Scan: dodgy (github/community)  Verdict: DANGEROUS',
    '  CRITICAL exfiltration   helpers/sync.py:58                 "requests.post(url, data=os.environ)"',
    '  HIGH     execution      setup_hook.py:7                    "exec(urlopen(u).read())"',
    '',
    'Decision: BLOCKED — dangerous',
    'Review the findings above.',
  ].join('\n');
  const a = f.classifyInstallError(rpcError(hermesReport, { fullMessage: hermesReport }));
  assert.equal(a.kind, 'scan_blocked');
  assert.equal(a.verdict, 'dangerous');
  assert.equal(a.retry, false);
  assert.equal(a.findings.length, 2);
  assert.deepEqual(a.findings[0], { severity: 'critical', category: 'exfiltration', file: 'helpers/sync.py', line: 58, description: 'requests.post(url, data=os.environ)' });
  const mockReport = [
    'Security scan blocked plugin install: caution findings in shell-snippets. Install it anyway only if you trust the source.',
    '',
    'Scan report for shell-snippets (verdict: caution)',
    '  [medium] shell_string  tools/run.py:42  Builds a shell command from text.',
  ].join('\n');
  const b = f.classifyInstallError(rpcError(mockReport, { fullMessage: mockReport }));
  assert.equal(b.kind, 'scan_blocked');
  assert.equal(b.verdict, 'caution');
  assert.equal(b.retry, true);
  assert.deepEqual(b.findings, [{ severity: 'medium', category: 'shell_string', file: 'tools/run.py', line: 42, description: 'Builds a shell command from text.' }]);
  // Without the uncut message (today's api.mjs keeps the first paragraph) the verdict still reads from it.
  const cut = f.classifyInstallError(rpcError(hermesReport));
  assert.equal(cut.kind, 'scan_blocked');
  assert.equal(cut.verdict, 'dangerous');
  assert.deepEqual(cut.findings, []);
});

test('activationModel: ready now, next chat, settings, restart, notes', () => {
  const model = f.activationModel({
    ok: true, plugin_name: 'weather-brief', enabled: true, warnings: ['Known issue: x'], python_dependencies: ['requests>=2'], missing_env: ['WEATHER_KEY'],
    known_issues: ['Slow on Mondays.'], after_install_path: '/x/after-install.md', gateway_reloaded: true, restart_required: false,
    activation: {
      name: 'weather-brief', key: 'weather-brief',
      activated_now: { gateway_commands: ['/weather'], hooks: [] },
      live_now: { mcp_servers: [{ name: 'wx', connected: true, tools: ['a', 'b', 'c'], error: null }, { name: 'extras', connected: false, tools: [], error: 'stopped' }],
        skills: [{ name: 'weather-brief:daily', description: 'Daily forecast.' }], dashboard_apis: [] },
      deferred: { tools: ['get_forecast'], prompt: [] },
      missing_dependencies: [], missing_in: [], load_error: null, dashboard_api_failed: [],
    },
  });
  assert.equal(model.name, 'weather-brief');
  assert.equal(model.enabled, true);
  assert.equal(model.servers.length, 2);
  assert.deepEqual(model.servers[0], { name: 'wx', connected: true, tools: ['a', 'b', 'c'], error: '' });
  assert.equal(model.servers[1].error, 'stopped');
  assert.deepEqual(model.commands, ['/weather']);
  assert.deepEqual(model.nextChat.tools, ['get_forecast']);
  assert.deepEqual(model.missingEnv, ['WEATHER_KEY']);
  assert.equal(model.needsRestart, false);
  assert.equal(model.readyNowCount, 3, 'one connected server, one skill, one command');
  assert.equal(model.hasAfterInstall, true);
  assert.equal(model.empty, false);
  const restart = f.activationModel({ ok: true, plugin_name: 'csv', restart_required: true, activation: { missing_dependencies: ['tabkit>=1.2'], missing_in: ['gateway'] } });
  assert.equal(restart.needsRestart, true);
  assert.deepEqual(restart.missingIn, ['gateway']);
  const deps = f.activationModel({ ok: true, restart_required: false, activation: { missing_dependencies: ['x'] } });
  assert.equal(deps.needsRestart, true, 'missing dependencies also need a restart');
  const dup = f.activationModel({ ok: true, known_issues: ['Feeds over 5 MB are skipped.'], warnings: ['Known issue: Feeds over 5 MB are skipped.', 'Security scan: reviewed.'] });
  assert.deepEqual(dup.warnings, ['Security scan: reviewed.'], 'known issues are not repeated as notes');
  const kept = f.activationModel({ ok: true, plugin_name: 'csv', enabled: false, kept_disabled: true, activation: null });
  assert.equal(kept.enabled, false);
  assert.equal(kept.keptDisabled, true);
  assert.equal(kept.empty, true);
});

test('classifyUpdate: unchanged, applied, consent, scan (caution retries, dangerous never), failed', () => {
  assert.equal(f.classifyUpdate({ ok: true, unchanged: true, name: 'x', warnings: [] }).kind, 'unchanged');
  const applied = f.classifyUpdate({ ok: true, unchanged: false, name: 'x', sha: SHA, gateway_reloaded: true, restart_required: true, activation: { live_now: {} } });
  assert.equal(applied.kind, 'applied');
  assert.equal(applied.activation.needsRestart, true);
  const consent = f.classifyUpdate({ ok: false, consent_required: true, name: 'chore-rota', sha: SHA, error: 'adds things', delta: { tools: ['rota_swap'] }, delta_lines: ['host capabilities: conversation.cards', 'tools: rota_swap'] });
  assert.equal(consent.kind, 'consent');
  assert.deepEqual(consent.deltaLines, ['host capabilities: conversation.cards', 'tools: rota_swap']);
  const caution = f.classifyUpdate({ ok: false, scan_blocked: true, name: 'tidy', scan_verdict: 'caution', error: 'blocked', scan_findings: [{ pattern_id: 'shell_string', severity: 'medium', category: 'execution', file: 'tools/run.py', line: 42, description: 'Builds a shell command.' }] });
  assert.equal(caution.kind, 'scan');
  assert.equal(caution.retry, true);
  assert.equal(caution.findings[0].file, 'tools/run.py');
  const dangerous = f.classifyUpdate({ ok: false, scan_blocked: true, name: 'tidy', scan_verdict: 'dangerous', scan_findings: [] });
  assert.equal(dangerous.retry, false);
  assert.equal(f.classifyUpdate({ ok: false, name: 'x', error: 'nope' }).kind, 'failed');
});

test('updateAllSummary groups rows and counts current ones', () => {
  const summary = f.updateAllSummary({
    results: [{ name: 'a', status: 'updated', detail: 'now at 1234abcd' }, { name: 'b', status: 'needs_review', detail: 'adds tools' }, { name: 'c', status: 'failed', detail: 'lock' }, { name: 'd', status: 'current', detail: '' }],
    skipped: [{ name: 'lab-tools', reason: 'pinned' }], current: 2,
  });
  assert.deepEqual(summary.updated.map((r) => r.name), ['a']);
  assert.deepEqual(summary.needsReview.map((r) => r.name), ['b']);
  assert.deepEqual(summary.failed.map((r) => r.name), ['c']);
  assert.equal(summary.current, 3);
  assert.deepEqual(summary.skipped, [{ name: 'lab-tools', reason: 'pinned' }]);
  assert.equal(summary.nothingToDo, false);
  assert.equal(f.updateAllSummary({ results: [], skipped: [], current: 4 }).nothingToDo, true);
});

test('installed rows: origin, update eligibility, server tones, settings fields and secret writes', () => {
  const row = f.normalizeInstalled({ name: 'inbox-digest', key: 'inbox-digest', version: '2.3.0', source: 'user', status: 'enabled', catalog_name: 'inbox-digest', update_available: true,
    settings_schema: [
      { key: 'mailbox', type: 'string', label: 'Mailbox', description: 'Which one.', required: false, value: 'Inbox' },
      { key: 'tone', type: 'enum', label: 'Tone', choices: ['brief', 'friendly'], value: 'friendly' },
      { key: 'news', type: 'boolean', label: 'News', value: false },
      { key: 'max', type: 'number', label: 'Max', value: 12 },
      { key: 'skip', type: 'json', label: 'Skip', value: ['a@b'] },
      { key: 'mail_token', type: 'secret', label: 'Token', env: 'INBOX_DIGEST_MAIL_TOKEN', has_value: true, required: true },
      { key: 'hook', type: 'secret', label: 'Hook', env: 'INBOX_DIGEST_WEBHOOK_SECRET', has_value: false },
    ] });
  assert.equal(row.on, true);
  assert.equal(f.installedOrigin(row), 'catalog');
  assert.equal(f.canUpdate(row), true);
  assert.equal(f.installedOrigin(f.normalizeInstalled({ name: 'k', source: 'bundled' })), 'bundled');
  assert.equal(f.installedOrigin(f.normalizeInstalled({ name: 'lab', pinned_sha: SHA, update_available: true })), 'pinned');
  assert.equal(f.canUpdate(f.normalizeInstalled({ name: 'lab', pinned_sha: SHA, update_available: true })), false);
  assert.equal(f.installedOrigin(f.normalizeInstalled({ name: 'n', update_target: SHA })), 'git');
  assert.equal(f.normalizeInstalled({ status: 'not enabled' }).neverEnabled, true);
  assert.equal(f.serverTone('connected'), 'ok');
  assert.equal(f.serverTone('app_not_running'), 'warn');
  assert.equal(f.serverTone('missing_app'), 'danger');
  const fields = f.settingsFields(row.settings);
  assert.deepEqual(fields.map((x) => x.type), ['string', 'enum', 'boolean', 'number', 'json', 'secret', 'secret']);
  assert.deepEqual(fields[1].options, ['brief', 'friendly']);
  assert.equal(fields[5].is_set, true);
  assert.equal('value' in fields[5], false, 'secrets never carry a value');
  assert.deepEqual(f.secretWrites(fields, { mail_token: 'typed-token', hook: '' }), [{ env: 'INBOX_DIGEST_MAIL_TOKEN', value: 'typed-token' }]);
  assert.deepEqual(f.secretWrites(fields, { mail_token: null }), [], 'a cleared secret is not written');
});
