// P-agents: logic tests for Web/studio/pages/agents/logic.mjs (BUILD-PLAN §7 P-agents): roster merge (REST fields +
// RPC sessions/avatars + served names), name validation, attention items; plus the copied Skills/Tools count rules,
// the routine attention rule, model menu grouping, approval modes, helper-model and MoA summaries, tier checks and the
// strings rules (every key the page uses exists; no Desktop/extension words).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/agents/logic.mjs', WEB).href);
const strings = (await import(new URL('studio/pages/agents/strings.mjs', WEB).href)).default;

const NOW = Date.parse('2026-12-20T12:00:00Z');

// GET /api/profiles as the mock serves it (trimmed), with a third agent still starting.
const REST = {
  profiles: [
    { name: 'default', path: '/h', is_default: true, model: 'claude-sonnet-4-5', provider: 'anthropic', skill_count: 12, gateway_running: true, description: 'Everyday helper', display_name: '', bot_title: 'Desk', ui_meta: { 'hermes-bots': { title: 'Desk', color: '#4f7cff' } }, has_alias: false },
    { name: 'bumble', path: '/h/profiles/bumble', is_default: false, model: 'claude-haiku-4-5', provider: 'anthropic', skill_count: 9, gateway_running: true, description: 'Household helper', display_name: 'Bumble', bot_title: 'Bumble', ui_meta: {}, has_alias: true },
    { name: 'scout', path: '/h/profiles/scout', is_default: false, model: null, provider: null, skill_count: 0, gateway_running: false, description: '', display_name: '', ui_meta: {} },
  ],
  unfinished_deletes: [{ name: 'old-helper', path: '/h/profiles/old-helper', message: 'The folder is still in use' }],
};
// profiles.list on the host-scoped socket: default full, siblings metadata-only with session fields.
const RPC = {
  profiles: [
    { name: 'default', is_default: true, model: 'claude-sonnet-4-5', provider: 'anthropic', skill_count: 12, has_avatar: false, ui_meta_revisions: { 'hermes-bots': 3 },
      last_session: { id: 's1', title: 'Trip plan', preview: 'Look at trains', started_at: 1766221200, last_active: 1766228400, message_count: 6 } },
    { name: 'bumble', is_default: false, model: '', provider: '', skill_count: 0, has_avatar: true, ui_meta_revisions: { 'hermes-bots': 1, studio: 1 },
      last_session: { id: 's2', title: 'Grocery list', preview: 'Milk, eggs', started_at: 1766221200, last_active: '2026-12-20T10:00:00Z', message_count: 4 },
      canonical_session: { id: 'bc1', title: 'Bot Chat', root_title: 'Bot Chat', last_active: 1766220000 },
      worker_session: { id: 'w1', source: 'kanban', title: 'Card 12', last_active: 1766210000 } },
    { name: 'ghost', model: '', provider: '', has_avatar: false },
  ],
};

test('mergeRoster: REST fields win, RPC fills sessions and avatars, order default → names → RPC-only', () => {
  const rows = m.mergeRoster(REST, RPC, { served: ['default', 'bumble'], active: 'bumble' });
  assert.deepEqual(rows.map((row) => row.name), ['default', 'bumble', 'scout', 'ghost']);
  const [def, bumble, scout, ghost] = rows;
  assert.equal(def.isDefault, true);
  assert.equal(def.isActive, false);
  assert.equal(def.botTitle, 'Desk');
  assert.equal(def.color, '#4f7cff');
  assert.equal(def.hasAvatar, false);
  assert.equal(def.lastSession.title, 'Trip plan');
  assert.equal(def.lastSession.lastActive, 1766228400 * 1000);
  // bumble: REST model even though the sibling RPC row is metadata-only (K8).
  assert.equal(bumble.model, 'claude-haiku-4-5');
  assert.equal(bumble.provider, 'anthropic');
  assert.equal(bumble.displayName, 'Bumble');
  assert.equal(bumble.isActive, true);
  assert.equal(bumble.hasAvatar, true);
  assert.equal(bumble.hasAlias, true);
  assert.equal(bumble.botChat.id, 'bc1');
  assert.equal(bumble.workerSession.source, 'kanban');
  assert.equal(bumble.lastSession.lastActive, Date.parse('2026-12-20T10:00:00Z'));
  assert.deepEqual(bumble.revisions, { 'hermes-bots': 1, studio: 1 });
  assert.equal(bumble.status, 'running');
  // scout: listed by REST, not running and not served yet → starting; no model.
  assert.equal(scout.status, 'starting');
  assert.equal(scout.served, false);
  assert.equal(scout.model, '');
  assert.equal(scout.hasAvatar, null);
  assert.equal(scout.skillCount, null);
  // ghost: only the RPC knows it (REST lagging) → kept, not served → starting.
  assert.equal(ghost.status, 'starting');
});

test('mergeRoster: either read alone still gives a roster; unknown served list means served', () => {
  const restOnly = m.mergeRoster(REST, null, { served: [] });
  assert.deepEqual(restOnly.map((row) => [row.name, row.status]), [['default', 'running'], ['bumble', 'running'], ['scout', 'starting']]);
  assert.equal(restOnly[1].lastSession, null);
  const rpcOnly = m.mergeRoster(null, RPC, { served: ['default', 'bumble', 'ghost'] });
  assert.deepEqual(rpcOnly.map((row) => row.name), ['default', 'bumble', 'ghost']);
  assert.equal(rpcOnly[1].model, '');
  assert.deepEqual(m.mergeRoster(null, null), []);
  assert.deepEqual(m.mergeRoster({ profiles: [{ name: '' }, { name: 'a' }, { name: 'a' }] }, null).map((r) => r.name), ['a']);
});

test('unfinishedDeletes and pickSelection', () => {
  assert.deepEqual(m.unfinishedDeletes(REST), [{ name: 'old-helper', message: 'The folder is still in use', path: '/h/profiles/old-helper' }]);
  assert.deepEqual(m.unfinishedDeletes({}), []);
  const rows = m.mergeRoster(REST, RPC, { served: ['default', 'bumble'] });
  assert.equal(m.pickSelection(rows, { wanted: 'scout' }), 'scout');
  assert.equal(m.pickSelection(rows, { wanted: 'nope', previous: 'bumble' }), 'bumble');
  assert.equal(m.pickSelection(rows, { scope: 'bumble', active: 'default' }), 'bumble');
  assert.equal(m.pickSelection(rows, { active: 'gone' }), 'default');
  assert.equal(m.pickSelection([], { wanted: 'x' }), '');
});

test('validateName follows the Hermes profile-name rule', () => {
  const existing = ['default', 'bumble'];
  assert.deepEqual(m.validateName('', { existing }), { ok: false, code: 'empty' });
  assert.deepEqual(m.validateName('   ', { existing }), { ok: false, code: 'empty' });
  assert.equal(m.validateName('research', { existing }).ok, true);
  assert.equal(m.validateName('r2-d2_x', { existing }).ok, true);
  assert.equal(m.validateName('9lives', { existing }).ok, true);
  assert.deepEqual(m.validateName('Research', { existing }), { ok: false, code: 'uppercase', suggestion: 'research' });
  assert.equal(m.validateName('my agent', { existing }).code, 'pattern');
  assert.equal(m.validateName('-dash', { existing }).code, 'pattern');
  assert.equal(m.validateName('_under', { existing }).code, 'pattern');
  assert.equal(m.validateName('dots.not.ok', { existing }).code, 'pattern');
  assert.equal(m.validateName('ünïcode', { existing }).code, 'pattern');
  assert.equal(m.validateName('a'.repeat(64), { existing }).ok, true);
  assert.equal(m.validateName('a'.repeat(65), { existing }).code, 'too_long');
  for (const reserved of ['hermes', 'default', 'test', 'tmp', 'root', 'sudo']) assert.equal(m.validateName(reserved, { existing: [] }).code, 'reserved', reserved);
  assert.equal(m.validateName('bumble', { existing }).code, 'exists');
  assert.equal(m.validateName('bumble', { existing, current: 'bumble' }).code, 'same');
  assert.equal(m.validateName('valet', { existing, current: 'bumble' }).ok, true);
});

// Routine rows (the attention rule copied from pages/routines/store.mjs).
const JOBS = [
  { id: 'r1', name: 'Bin reminder', last_status: 'ok', next_run_at: '2026-12-21T07:00:00Z', state: 'scheduled' },
  { id: 'r2', name: 'Recycling night', last_status: 'delivery_failed', last_delivery_error: 'Telegram said no', latest_execution: { status: 'completed', delivery_outcome: 'failed' }, state: 'scheduled' },
  { id: 'r3', name: 'Water the plants', next_run_at: '2026-12-20T11:30:00Z', state: 'scheduled' },
  { id: 'r4', name: '[bot:bumble] Digest', last_status: 'error', last_error: 'Model timed out', state: 'scheduled' },
  { id: 'r5', name: 'Boiler', latest_execution: { status: 'running' }, last_status: 'error', state: 'scheduled' },
  { id: 'r6', name: 'Paused one', next_run_at: '2026-12-01T00:00:00Z', state: 'paused', enabled: false },
  { id: 'r7', name: 'Done one', next_run_at: '2026-12-01T00:00:00Z', state: 'completed' },
  { id: 'r8', name: 'Failed exec', latest_execution: { status: 'failed', error: 'Exit 1' }, last_status: 'ok' },
  { id: 'r9', prompt: 'Check the weather for the weekend and suggest one walk near the lake' },
];

test('routineAttention / routineSummary: failed, not delivered, overdue; running, paused and finished never count', () => {
  assert.equal(m.routineAttention(JOBS[0], NOW), null);
  assert.equal(m.routineAttention(JOBS[1], NOW), 'delivery');
  assert.equal(m.routineAttention(JOBS[2], NOW), 'overdue');
  assert.equal(m.routineAttention({ ...JOBS[2], next_run_at: '2026-12-20T11:50:00Z' }, NOW), null, 'only 10 min late');
  assert.equal(m.routineAttention(JOBS[3], NOW), 'failed');
  assert.equal(m.routineAttention(JOBS[4], NOW), null, 'running never counts');
  assert.equal(m.routineAttention({ ...JOBS[0], live_execution: { id: 'x' }, last_status: 'error' }, NOW), null);
  assert.equal(m.routineAttention(JOBS[5], NOW), null);
  assert.equal(m.routineAttention(JOBS[6], NOW), null);
  assert.equal(m.routineAttention(JOBS[7], NOW), 'failed', 'latest execution wins over last_status');
  const summary = m.routineSummary(JOBS, 'bumble', NOW);
  assert.equal(summary.total, 9);
  assert.equal(summary.attention, 4);
  assert.deepEqual(summary.items.map((item) => [item.key, item.reason]), [['bumble/r2', 'delivery'], ['bumble/r3', 'overdue'], ['bumble/r4', 'failed'], ['bumble/r8', 'failed']]);
  assert.equal(summary.items[0].error, 'Telegram said no');
  assert.equal(summary.items[2].name, 'Digest');
  assert.equal(summary.items[3].error, 'Exit 1');
  assert.equal(m.routineName(JOBS[8]), 'Check the weather for the weekend and suggest one…');
  assert.deepEqual(m.routineSummary(null), { total: 0, attention: 0, items: [] });
});

test('attentionItems: most serious first, one entry per problem', () => {
  const rows = m.mergeRoster(REST, RPC, { served: ['default', 'bumble'] });
  const bumble = rows[1];
  const scout = rows[2];
  assert.deepEqual(m.attentionItems({ row: bumble, routines: { items: [] }, issues: [] }), []);
  const routines = m.routineSummary(JOBS, 'bumble', NOW);
  const issues = [{ severity: 'warning', message: 'timezone is odd', hint: 'Pick one' }, { severity: 'error', message: 'lab-box has no base_url' }, { severity: 'warning', message: 'second warning' }];
  const items = m.attentionItems({ row: bumble, routines, issues });
  assert.deepEqual(items.map((item) => item.kind), ['config_error', 'routine', 'routine', 'routine', 'routine', 'config_warning']);
  assert.equal(items[0].severity, 'danger');
  assert.equal(items[0].count, 1);
  assert.equal(items.at(-1).count, 2);
  assert.equal(items.find((item) => item.kind === 'routine' && item.job.reason === 'failed').severity, 'danger');
  assert.equal(items.find((item) => item.kind === 'routine' && item.job.reason === 'overdue').severity, 'warn');
  const scoutItems = m.attentionItems({ row: scout, routines: null, issues: null, unfinished: [{ name: 'scout', message: 'busy' }, { name: 'other', message: 'x' }] });
  assert.deepEqual(scoutItems.map((item) => item.kind), ['unfinished_delete', 'not_running', 'no_model']);
  assert.deepEqual(m.attentionItems({}), []);
});

test('skillCounts and toolCounts match the Skills and Tools page rules', () => {
  const skills = [
    { name: 'hermes-agent', enabled: false }, { name: 'a', enabled: true }, { name: 'b', enabled: false }, { name: 'c' }, { name: '' },
  ];
  assert.deepEqual(m.skillCounts(skills), { total: 4, on: 3 });
  assert.deepEqual(m.skillCounts({ skills }), { total: 4, on: 3 });
  assert.deepEqual(m.skillCounts(null), { total: 0, on: 0 });
  assert.deepEqual(m.describedSkillCounts({ skills: [{ name: 'x', enabled: true }, { name: 'y', enabled: false }] }), { total: 2, on: 1 });
  const toolsets = [
    { name: 'web', enabled: true, configured: true }, { name: 'vision', enabled: true, configured: false },
    { name: 'browser', enabled: false, configured: true }, { name: 'moa', enabled: true, configured: true },
    { name: 'discord', enabled: true }, { name: 'web', enabled: false }, { name: 'homeassistant', enabled: true, configured: false },
    { name: 'messaging', enabled: true },
  ];
  assert.deepEqual(m.toolCounts(toolsets), { ready: 2, total: 5, on: 4, needsSetup: 2 });
  assert.deepEqual(m.toolCounts({ toolsets: [] }), { ready: 0, total: 0, on: 0, needsSetup: 0 });
  assert.deepEqual(m.enabledToolNames([{ name: 'web', label: '🌐 Web search', enabled: true }, { name: 'moa', enabled: true }, { name: 'x', enabled: false }]), [{ name: 'web', label: 'Web search', configured: true }]);
  assert.deepEqual(m.mcpServers({ servers: [{ name: 'a' }, { name: 'b', enabled: false }, {}] }), [{ name: 'a', enabled: true }, { name: 'b', enabled: false }]);
  assert.equal(m.mcpServers({}), null);
});

test('model groups and menu items: headers per provider, unusable providers disabled, current key', () => {
  const payload = {
    model: 'claude-haiku-4-5', provider: 'anthropic',
    providers: [
      { slug: 'anthropic', name: 'Anthropic', models: ['claude-haiku-4-5', 'claude-sonnet-4-5', 'gone-model'], unavailable_models: ['gone-model'], authenticated: true, featured_models: ['claude-haiku-4-5'] },
      { slug: 'home-lab', name: 'Home lab', models: ['wren-35b'], authenticated: true, is_user_defined: true },
      { slug: 'local', name: 'Local (Ollama)', models: [], authenticated: false, warning: 'Not configured' },
      { name: 'no slug' },
    ],
  };
  const { current, groups } = m.modelGroups(payload);
  assert.equal(current, m.modelKey('anthropic', 'claude-haiku-4-5'));
  assert.deepEqual(groups.map((group) => [group.slug, group.ready, group.models.length]), [['anthropic', true, 2], ['home-lab', true, 1], ['local', false, 0]]);
  assert.equal(groups[0].models[0].featured, true);
  assert.equal(groups[1].custom, true);
  const items = m.modelMenuItems(groups, { notReadyLabel: (name) => `${name} — needs setup` });
  assert.deepEqual(items.map((item) => item.separator ? '---' : (item.header ? `#${item.title}` : `${item.title}${item.enabled === false ? ' (off)' : ''}`)),
    ['#Anthropic', 'claude-haiku-4-5', 'claude-sonnet-4-5', '---', '#Home lab', 'wren-35b', '---', '#Local (Ollama)', 'Local (Ollama) — needs setup (off)']);
  assert.deepEqual(m.parseModelKey(items[1].id), { provider: 'anthropic', model: 'claude-haiku-4-5' });
  assert.equal(m.providerName('home-lab', groups), 'Home lab');
  assert.equal(m.providerName('openrouter'), 'OpenRouter');
  assert.equal(m.providerName('weird'), 'weird');
  assert.deepEqual(m.modelGroups(null), { current: '', groups: [] });
});

test('modelSaveOutcome reads the profiles.configure answer', () => {
  assert.deepEqual(m.modelSaveOutcome({ ok: false, applied: {}, confirm_required: true, confirm_message: 'Costs more.' }), { status: 'confirm', message: 'Costs more.' });
  assert.deepEqual(m.modelSaveOutcome({ ok: true, applied: { model: true } }), { status: 'saved', message: '' });
  assert.equal(m.modelSaveOutcome({ ok: false, applied: { model: false } }).status, 'refused');
});

test('approvals, memory, helper models, MoA, setup command, issues, soul', () => {
  assert.deepEqual(m.approvalOptions({ fields: { 'approvals.mode': { options: ['manual', 'smart', 'off'] } } }), ['manual', 'smart', 'off']);
  assert.deepEqual(m.approvalOptions({ fields: { 'approvals.mode': { options: [{ value: 'manual' }, 'smart', 'smart'] } } }), ['manual', 'smart']);
  assert.deepEqual(m.approvalOptions(null), ['manual', 'smart', 'off']);
  assert.equal(m.approvalMode({ approvals: { mode: 'smart' } }), 'smart');
  assert.equal(m.approvalMode({}), 'manual');
  assert.deepEqual(m.memorySummary({ active: 'hindsight' }, { memory: { memory_enabled: true } }), { provider: 'hindsight', notes: true });
  assert.deepEqual(m.memorySummary({ active: '' }, { memory: { memory_enabled: false, user_profile_enabled: false } }), { provider: '', notes: false });
  assert.equal(m.memoryProviderName('hindsight'), 'Hindsight');
  assert.equal(m.memoryProviderName('newthing'), 'Newthing');
  const rows = m.helperRows({ tasks: [
    { task: 'vision', provider: 'custom', model: 'llava', base_url: 'http://lab:8000/v1' },
    { task: 'compression', provider: 'auto', model: '' },
    { task: 'approval', provider: 'main', model: '' },
    { task: 'sensor_summary', provider: 'auto', model: '', label: 'Sensor summaries', plugin: 'garden-sensors', inherit_from: 'compression' },
    { provider: 'auto' },
  ] });
  assert.deepEqual(rows.map((row) => [row.task, row.mode, row.builtin]), [['vision', 'pinned', true], ['compression', 'auto', true], ['approval', 'main', true], ['sensor_summary', 'inherit', false]]);
  assert.equal(rows[3].label, 'Sensor summaries');
  const defaults = m.moaSummary({ default_preset: 'default', active_preset: '', presets: { default: { reference_models: [{ provider: 'openrouter', model: 'openai/gpt-5', enabled: true }, { provider: 'x', model: 'off-one', enabled: false }], aggregator: { provider: 'anthropic', model: 'claude-opus-4-1' } } } });
  assert.equal(defaults.configured, false);
  assert.deepEqual(defaults.references, [{ provider: 'openrouter', model: 'openai/gpt-5' }]);
  assert.equal(defaults.aggregator.model, 'claude-opus-4-1');
  const configured = m.moaSummary({ default_preset: 'everyday', active_preset: '', presets: { everyday: { reference_models: [], aggregator: { model: '' } }, deep: {} } });
  assert.equal(configured.configured, true);
  assert.deepEqual(configured.presets, ['everyday', 'deep']);
  assert.equal(configured.aggregator, null);
  assert.equal(m.moaSummary(null), null);
  assert.equal(m.setupCommand({ command: 'bumble setup' }, 'bumble'), 'bumble setup');
  assert.equal(m.setupCommand(null, 'default'), 'hermes setup');
  assert.equal(m.setupCommand({}, 'scout'), 'scout setup');
  assert.deepEqual(m.normaliseIssues({ issues: [{ severity: 'ERROR', message: 'x', hint: 'y' }, { severity: 'warning', message: '' }, { message: 'z' }] }), [{ severity: 'error', message: 'x', hint: 'y' }, { severity: 'warning', message: 'z', hint: '' }]);
  assert.equal(m.normaliseIssues({}), null);
  assert.deepEqual(m.soulOf({ content: 'Hi', exists: true }), { content: 'Hi', exists: true });
  assert.deepEqual(m.soulOf({ content: '', exists: false }), { content: '', exists: false });
  assert.equal(m.soulChanged('a\r\nb  \n\n', 'a\nb'), false);
  assert.equal(m.soulChanged('a\nb', 'a\nc'), true);
});

test('tierAllows and createRefusalKind', () => {
  assert.equal(m.tierAllows(false, null, 'B2'), true);
  assert.equal(m.tierAllows(true, 'A', 'A'), true);
  assert.equal(m.tierAllows(true, 'A', 'B2'), false);
  assert.equal(m.tierAllows(true, 'B1', 'B2'), false);
  assert.equal(m.tierAllows(true, 'B2', 'B2'), true);
  assert.equal(m.createRefusalKind({ detail: { type: 'FileExistsError' }, message: "Profile 'x' already exists" }), 'exists');
  assert.equal(m.createRefusalKind({ message: "Profile 'x' already exists at …" }), 'exists');
  assert.equal(m.createRefusalKind({ detail: { type: 'FileNotFoundError' }, message: 'source missing' }), 'source');
  assert.equal(m.createRefusalKind({ detail: { type: 'ValueError' }, message: "'tmp' is reserved" }), 'name');
  assert.equal(m.createRefusalKind({ message: 'disk full' }), 'other');
});

test('strings: every t() key the page uses exists, copy is Capiz’s own', () => {
  const dir = new URL('studio/pages/agents/', WEB);
  const used = new Set();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.mjs') || file === 'strings.mjs') continue;
    const source = readFileSync(new URL(file, dir), 'utf8');
    for (const match of source.matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'/g)) used.add(match[1]);
  }
  for (const id of m.DETAIL_TABS) used.add(`tab_${id}`);
  for (const mode of m.APPROVAL_MODES) used.add(`approvalHelp_${mode}`);
  for (const match of readFileSync(new URL('model.mjs', dir), 'utf8').matchAll(/'(aux[A-Z][A-Za-z]+)'/g)) used.add(match[1]);
  const missing = [...used].filter((key) => !(key in strings));
  assert.deepEqual(missing, [], `missing strings: ${missing.join(', ')}`);
  for (const [key, value] of Object.entries(strings)) {
    const texts = typeof value === 'string' ? [value] : Object.values(value);
    for (const textValue of texts) {
      assert.equal(typeof textValue, 'string', key);
      assert.doesNotMatch(textValue, /\b(profile|session|extension|sidepanel|Hermes Desktop|cron job)s?\b/i, `${key}: use agent/chat/routine words`);
      assert.doesNotMatch(textValue.replace(/SOUL\.md/g, ''), /[A-Z]{4,}/, `${key}: no shouting caps`);
    }
  }
});
