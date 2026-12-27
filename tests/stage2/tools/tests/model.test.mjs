// P-tools: logic tests for Web/studio/pages/tools/model.mjs (BUILD-PLAN §7 P-tools): hidden names, grouping, the
// "N of M ready" count, plus search/filters, provider config helpers (focus, allowed keys, env body), models, terminal
// backends, Computer Use states, read-only tiers and the strings rules.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/tools/model.mjs', WEB).href);
const strings = (await import(new URL('studio/pages/tools/strings.mjs', WEB).href)).default;

// The default agent's rows as the mock serves them (labels already without their emoji), plus one with an emoji
// label (older builds) and a duplicate.
const RAW = [
  { name: 'web', label: 'Web search & reading', description: 'web_search, web_extract', enabled: true, available: true, configured: true, tools: ['web_search', 'web_extract'] },
  { name: 'browser', label: '🌐 Browser control', description: 'open pages, click, type, scroll', enabled: false, configured: true, tools: ['browser_click'] },
  { name: 'terminal', label: 'Terminal & processes', description: 'terminal, process', enabled: true, configured: true, tools: ['terminal', 'process'] },
  { name: 'file', label: 'Files', description: 'read, write, patch, search', enabled: true, configured: true, tools: ['read_file'] },
  { name: 'vision', label: 'Image understanding', description: 'vision_analyze', enabled: true, configured: false, tools: ['vision_analyze'] },
  { name: 'stt', label: 'Voice transcription', description: 'voice messages and voice mode', enabled: true, configured: true, tools: [] },
  { name: 'memory', label: 'Memory', description: 'remember things between chats', enabled: true, configured: true, tools: ['memory'] },
  { name: 'kanban', label: 'Kanban', description: 'task board tools', enabled: false, configured: true, tools: ['kanban_list'] },
  { name: 'x_search', label: 'X search', description: 'x_search (needs an X sign-in or key)', enabled: false, configured: false, tools: ['x_search'] },
  { name: 'moa', label: 'Model panel', description: 'ask several models', enabled: true, configured: true, tools: ['moa_ask'] },
  { name: 'yuanbao', label: 'Yuanbao bridge', description: 'bridge', enabled: true, configured: true, tools: ['yuanbao_send'] },
  { name: 'discord', label: 'Discord', description: 'read and take part', enabled: false, configured: true, tools: ['discord_fetch'] },
  { name: 'homeassistant', label: 'Smart home', description: 'lights, sensors and scenes', enabled: true, configured: false, tools: ['home_call'] },
  { name: 'garden_sensors', label: 'Garden sensors', description: 'soil moisture and the rain gauge', enabled: true, configured: true, tools: ['garden_read'] },
  { name: 'web', label: 'duplicate', enabled: false },
  { label: 'no name' },
];
const ROWS = m.normaliseToolsets(RAW);

test('normalise: emoji labels cleaned, duplicates and nameless rows dropped, plugin flag, tools sorted', () => {
  assert.equal(ROWS.length, 14);
  assert.equal(ROWS.find((r) => r.name === 'browser').label, 'Browser control');
  assert.equal(ROWS.find((r) => r.name === 'web').label, 'Web search & reading');
  assert.deepEqual(ROWS.find((r) => r.name === 'web').tools, ['web_extract', 'web_search']);
  assert.equal(ROWS.find((r) => r.name === 'homeassistant').plugin, true);
  assert.equal(ROWS.find((r) => r.name === 'terminal').plugin, false);
  assert.deepEqual(m.normaliseToolsets({ toolsets: [{ name: 'file' }] }).map((r) => r.name), ['file']);
  assert.deepEqual(m.normaliseToolsets(null), []);
  // configured defaults to true when an older build leaves it out; enabled only when exactly true
  const loose = m.normaliseToolset({ name: 'todo', enabled: 'yes' });
  assert.equal(loose.configured, true);
  assert.equal(loose.enabled, false);
  assert.equal(m.cleanLabel('🔌 Smart home'), 'Smart home');
  assert.equal(m.cleanLabel('Voice 2'), 'Voice 2');
  assert.equal(m.cleanLabel('', 'fallback'), 'fallback');
});

test('hidden names: discord, discord_admin, yuanbao, context_engine and moa never show', () => {
  for (const name of ['discord', 'discord_admin', 'yuanbao', 'context_engine', 'moa']) assert.equal(m.isHidden(name), true, name);
  for (const name of ['web', 'homeassistant', 'messaging', 'spotify']) assert.equal(m.isHidden(name), false, name);
  const visible = m.visibleRows(ROWS).map((r) => r.name);
  assert.ok(!visible.includes('moa') && !visible.includes('yuanbao') && !visible.includes('discord'));
  assert.equal(visible.length, 11);
});

test('grouping: Work, Create, Recall, Connect, More in order; members in their listed order; plugins in More', () => {
  const groups = m.groupRows(m.visibleRows(ROWS));
  assert.deepEqual(groups.map((g) => g.id), ['work', 'create', 'recall', 'connect', 'more']);
  assert.deepEqual(groups[0].rows.map((r) => r.name), ['browser', 'web', 'terminal', 'file', 'kanban']);
  assert.deepEqual(groups[1].rows.map((r) => r.name), ['vision', 'stt']);
  assert.deepEqual(groups[2].rows.map((r) => r.name), ['memory']);
  assert.deepEqual(groups[3].rows.map((r) => r.name), ['homeassistant', 'x_search']);
  assert.deepEqual(groups[4].rows.map((r) => r.name), ['garden_sensors']);
  // empty groups are left out; unknown names keep the order Hermes sent
  const only = m.groupRows(m.normaliseToolsets([{ name: 'zeta_plugin' }, { name: 'alpha_plugin' }, { name: 'todo' }]));
  assert.deepEqual(only.map((g) => g.id), ['work', 'more']);
  assert.deepEqual(only[1].rows.map((r) => r.name), ['zeta_plugin', 'alpha_plugin']);
  assert.equal(m.groupOf('computer_use'), 'work');
  assert.equal(m.groupOf('image_gen'), 'create');
  assert.equal(m.groupOf('session_search'), 'recall');
  assert.equal(m.groupOf('spotify'), 'connect');
  assert.equal(m.groupOf('something_new'), 'more');
});

test('"N of M ready": enabled and configured over the visible rows only', () => {
  const n = m.counts(ROWS);
  // visible 11; ready = web, terminal, file, stt, memory, garden_sensors (vision and homeassistant are on but not set up)
  assert.equal(n.total, 11);
  assert.equal(n.ready, 6);
  assert.equal(n.on, 8);
  assert.equal(n.off, 3);
  assert.equal(n.needsSetup, 2);
  assert.equal(n.plugins, 2);
  assert.equal(n.hidden, 3);
  assert.deepEqual(m.counts([]), { ready: 0, total: 0, on: 0, off: 0, needsSetup: 0, plugins: 0, hidden: 0 });
  assert.equal(m.rowState(ROWS.find((r) => r.name === 'vision')), 'needs-setup');
  assert.equal(m.rowState(ROWS.find((r) => r.name === 'x_search')), 'off-needs-setup');
  assert.equal(m.rowState(ROWS.find((r) => r.name === 'kanban')), 'off');
  assert.equal(m.rowState(ROWS.find((r) => r.name === 'web')), 'ready');
});

test('search (every term, label/key/description/tool names) and the two filters', () => {
  const names = (filters) => m.filterRows(ROWS, filters).map((r) => r.name);
  assert.deepEqual(names({ search: 'web_extract' }), ['web']);
  assert.deepEqual(names({ search: 'x sign-in' }), ['x_search']);
  assert.deepEqual(names({ search: 'x search' }), ['web', 'x_search'], 'terms match anywhere (web_extract has an x)');
  assert.deepEqual(names({ search: 'smart LIGHTS' }), ['homeassistant']);
  assert.deepEqual(names({ search: 'model panel' }), [], 'hidden rows are never found');
  assert.deepEqual(names({ off: true }), ['browser', 'kanban', 'x_search']);
  assert.deepEqual(names({ setup: true }), ['vision', 'x_search', 'homeassistant']);
  assert.deepEqual(names({ off: true, setup: true }), ['x_search']);
  assert.equal(m.filtersActive({ search: '  ' }), false);
  assert.equal(m.filtersActive({ off: true }), true);
});

test('descriptions that only repeat the tool names are not shown twice', () => {
  assert.equal(m.describesMoreThanTools(ROWS.find((r) => r.name === 'web')), false);
  assert.equal(m.describesMoreThanTools(ROWS.find((r) => r.name === 'vision')), false);
  assert.equal(m.describesMoreThanTools(ROWS.find((r) => r.name === 'browser')), true);
  assert.equal(m.describesMoreThanTools({ description: '', tools: [] }), false);
});

test('glyphs: built-ins have their own; unknown plugins get the puzzle piece', () => {
  assert.equal(m.glyphFor('terminal'), 'terminal');
  assert.equal(m.glyphFor('computer_use'), 'tools:cursor');
  assert.equal(m.glyphFor('garden_sensors'), 'puzzle');
  assert.equal(m.isPlugin('garden_sensors'), true);
  assert.equal(m.isBuiltin('context_engine'), true);
});

const WEB_CONFIG = {
  name: 'web', has_category: true, active_provider: 'Lantern Search',
  providers: [
    { name: 'Nous subscription (managed)', badge: 'subscription', tag: 'Managed', env_vars: [], post_setup: null, requires_nous_auth: true, managed_nous_feature: 'web', is_active: false, status: 'needs_auth', auth_detail: 'not_entitled', web_backend: 'lantern', capabilities: ['search', 'extract'] },
    { name: 'Lantern Search', badge: 'paid', tag: 'Fast', env_vars: [{ key: 'LANTERN_API_KEY', prompt: 'Lantern API key', url: 'https://lantern.invalid/keys', default: null, is_set: true }], is_active: true, status: 'ready', web_backend: 'lantern', capabilities: ['search', 'extract'] },
    { name: 'PageHarbor', badge: 'free tier', env_vars: [{ key: 'PAGEHARBOR_API_KEY', prompt: 'PageHarbor API key', url: 'http://plain.invalid', is_set: false }], is_active: false, status: 'needs_keys', web_backend: 'pageharbor', capabilities: ['extract'] },
    { name: 'Quiet search', badge: 'free · no key', env_vars: [], post_setup: 'quietsearch', is_active: false, status: 'weird', web_backend: 'quietsearch', capabilities: ['search'] },
  ],
  selection_keys: ['web.backend'],
  active_search_backend: 'lantern', active_extract_backend: 'pageharbor', search_via_nous: false, extract_via_nous: false,
};

test('provider config: normalise, focus, allowed keys, env body, backend labels', () => {
  const config = m.normaliseConfig(WEB_CONFIG);
  assert.equal(config.hasCategory, true);
  assert.equal(config.active, 'Lantern Search');
  assert.equal(config.providers[0].managed, true);
  assert.equal(config.providers[0].authDetail, 'not_entitled');
  assert.equal(config.providers[3].status, 'ready', 'an unknown status reads as ready');
  assert.equal(config.providers[3].postSetup, 'quietsearch');
  assert.deepEqual(config.web, { search: 'lantern', extract: 'pageharbor', searchViaNous: false, extractViaNous: false });
  assert.equal(m.focusProvider(config).name, 'Lantern Search');
  assert.equal(m.focusProvider(config, 'PageHarbor').name, 'PageHarbor');
  assert.equal(m.focusProvider(config, 'gone').name, 'Lantern Search');
  const noActive = m.normaliseConfig({ ...WEB_CONFIG, active_provider: null, providers: WEB_CONFIG.providers.map((p) => ({ ...p, is_active: false })) });
  assert.equal(m.focusProvider(noActive).name, 'Lantern Search', 'first ready one');
  assert.deepEqual([...m.allowedKeys(config)].sort(), ['LANTERN_API_KEY', 'PAGEHARBOR_API_KEY']);
  assert.deepEqual(m.envPayload({ LANTERN_API_KEY: '  abc  ', PAGEHARBOR_API_KEY: '   ', OTHER_KEY: 'x' }, m.allowedKeys(config)), { LANTERN_API_KEY: 'abc' });
  assert.deepEqual(m.envPayload({}, null), {});
  assert.equal(m.backendLabel(config, 'lantern'), 'Lantern Search', 'the self-paid row wins over the managed one');
  assert.equal(m.backendLabel(config, 'unknown-id'), 'unknown-id');
  assert.equal(m.backendLabel(config, ''), '');
  const none = m.normaliseConfig({ name: 'file', has_category: false, providers: [], active_provider: null });
  assert.equal(none.hasCategory, false);
  assert.equal(none.web, undefined);
  assert.equal(m.focusProvider(none), null);
  assert.equal(m.isOpenableUrl('https://lantern.invalid/keys'), true);
  assert.equal(m.isOpenableUrl('http://plain.invalid'), false);
  assert.equal(m.isOpenableUrl('javascript:alert(1)'), false);
});

test('models: chosen = stored model if listed, else the default; empty shape has none', () => {
  const models = m.normaliseModels({ name: 'image_gen', has_models: true, provider: 'Pixel Forge', models: [{ id: 'a', display: 'A' }, { id: 'b', display: 'B', price: '$1' }], current: 'b', default: 'a' });
  assert.equal(models.has, true);
  assert.equal(m.chosenModel(models), 'b');
  assert.equal(m.chosenModel({ ...models, current: 'gone' }), 'a');
  assert.equal(m.chosenModel({ ...models, current: '', fallback: '' }), '');
  const empty = m.normaliseModels({ name: 'image_gen', has_models: false, models: [], current: null, default: null });
  assert.equal(empty.has, false);
  assert.equal(m.chosenModel(empty), '');
});

test('terminal backends: active flag from `active`, unknown status → unavailable, confirm unless ready', () => {
  const data = m.normaliseBackends({ active: 'local', backends: [
    { name: 'local', label: 'Local', status: 'ready', detail: '', active: true },
    { name: 'docker', label: 'Docker', status: 'needs_setup', detail: 'Docker CLI not found', active: false },
    { name: 'labvm', label: 'Lab VM', status: 'strange', active: true },
  ] });
  assert.equal(data.active, 'local');
  assert.deepEqual(data.list.map((r) => [r.name, r.status, r.active]), [['local', 'ready', true], ['docker', 'needs_setup', false], ['labvm', 'unavailable', false]]);
  assert.equal(m.backendNeedsConfirm(data.list[0]), false);
  assert.equal(m.backendNeedsConfirm(data.list[1]), true);
  assert.equal(m.backendNeedsConfirm(data.list[2]), true);
  assert.equal(m.normaliseBackends({}).active, '');
});

test('Computer Use states from the status payload', () => {
  assert.equal(m.computerUseState(null), 'unknown');
  assert.equal(m.computerUseState({ platform_supported: false, installed: false }), 'unsupported');
  assert.equal(m.computerUseState({ platform_supported: true, installed: false }), 'missing');
  assert.equal(m.computerUseState({ platform_supported: true, installed: true, error: 'timed out', ready: null }), 'error');
  assert.equal(m.computerUseState({ platform_supported: true, installed: true, ready: false }), 'needs-grant');
  assert.equal(m.computerUseState({ platform_supported: true, installed: true, ready: true }), 'ready');
  assert.deepEqual(m.computerUseChecks({ checks: [{ label: 'Accessibility', status: 'fail', message: 'no' }, { status: 'ok' }] }), [{ label: 'Accessibility', status: 'fail', message: 'no' }]);
});

test('read-only tiers: Tier A reads only file config; B2 reads the rest; writes and never-calls never', () => {
  assert.equal(m.tierAllows(false, null, 'write'), true);
  assert.equal(m.tierAllows(true, 'A', m.configNeed('file')), true);
  assert.equal(m.tierAllows(true, 'A', m.configNeed('web')), false);
  assert.equal(m.tierAllows(true, 'B1', m.configNeed('web')), false);
  assert.equal(m.tierAllows(true, 'B2', m.configNeed('web')), true);
  assert.equal(m.tierAllows(true, 'B2', 'write'), false);
  assert.equal(m.tierAllows(true, 'B2', 'never'), false, 'Computer Use status is never read in the test');
  assert.equal(m.CONFIG_HOST, 'portal.nousresearch.com');
});

test('lastLine: last non-empty line, cut to 300 characters', () => {
  assert.equal(m.lastLine(['a', 'error: boom', '  ', '']), 'error: boom');
  assert.equal(m.lastLine([]), '');
  assert.equal(m.lastLine(['x'.repeat(400)]).length, 298);
});

test('strings: Capiz copy rules (sentence case, agent/chat words, placeholders balanced)', () => {
  const flat = Object.entries(strings).flatMap(([key, value]) => (typeof value === 'object' ? Object.values(value).map((v) => [key, v]) : [[key, value]]));
  for (const [key, value] of flat) {
    assert.equal(typeof value, 'string', key);
    const words = value.replace(/\{[a-z]+\}/gi, '');
    assert.ok(!/\b(session|sessions|profile|profiles|toolset|toolsets|platform|cron job)\b/i.test(words), `${key} uses a word DESIGN §7 avoids: ${value}`);
    assert.ok(!/[A-Z]{4,}/.test(value.replace(/\b[A-Z_]{4,}\b/g, '')) || key === 'cuGrantBullet1', `${key} looks like shouting: ${value}`);
    assert.equal((value.match(/\{/g) || []).length, (value.match(/\}/g) || []).length, `${key} braces`);
  }
  // Titles and buttons start with a capital letter (sentence case)
  for (const key of ['title', 'groupWork', 'saveKeys', 'cuGrant', 'cuCheck', 'terminalTitle', 'menuRefresh', 'clearFilters']) {
    assert.match(strings[key], /^[A-Z]/, key);
  }
  assert.ok(strings.subtitle.includes('Changes apply to new chats'));
  assert.ok(strings.terminalFooter.includes('chat apps'));
});
