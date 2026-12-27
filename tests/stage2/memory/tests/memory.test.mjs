// P-memory: logic tests (BUILD-PLAN §7 P-memory: usage maths with the byte fallback, the budget pre-check before PUT,
// plus the model, display, settings and strings helpers). Run: node --test tests/stage2/memory/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const PAGE = new URL('studio/pages/memory/', WEB);
const notes = await import(new URL('notes.mjs', PAGE).href);
const settings = await import(new URL('settings.mjs', PAGE).href);
const STRINGS = (await import(new URL('strings.mjs', PAGE).href)).default;
const {
  cpLength, parseMemoryId, readLimits, splitCards, usageFor, budgetCheck, entryDisplay, matchesSearch,
  isStaleMessage, isOverBudgetMessage, buildNotesModel, findEntry, providerLabel, DEFAULT_LIMITS,
} = notes;
const { isTruthy, providerStatus, fieldInitial, changedValues, fieldKeyFromMessage, curatorState, setupPlan, oauthState, setupLines } = settings;
const api = await import(new URL('studio/api.mjs', WEB).href);

const entry = (body, extra = {}) => ({ id: extra.id || `memory:memory:0:${'a'.repeat(12)}`, body, truncated: cpLength(body) >= 1200, fingerprint: extra.fingerprint || '', ...extra });
const textOf = (n, ch = 'x') => ch.repeat(n);

// ---------------------------------------------------------------------------------------------------------------
// Counting and ids

test('cpLength counts code points like Python len()', () => {
  assert.equal(cpLength('abc'), 3);
  assert.equal(cpLength('19 °C'), 5);
  assert.equal(cpLength('§'), 1);
  assert.equal(cpLength('🌱 seed'), 6); // a surrogate pair is one character
  assert.equal(cpLength(''), 0);
  assert.equal(cpLength(null), 0);
});

test('parseMemoryId reads fingerprinted, legacy and bad ids', () => {
  assert.deepEqual(parseMemoryId('memory:memory:3:71249b142ca3'), { source: 'memory', index: 3, fingerprint: '71249b142ca3' });
  assert.deepEqual(parseMemoryId('memory:profile:12'), { source: 'profile', index: 12, fingerprint: '' });
  assert.equal(parseMemoryId('memory:user:1:abc'), null);
  assert.equal(parseMemoryId('plant-care'), null);
  assert.equal(parseMemoryId(''), null);
});

test('readLimits uses 1.0.7 defaults and the config memory section', () => {
  assert.deepEqual(readLimits(null), { memory: 2200, user: 1375, memoryEnabled: true, userEnabled: true, writeApproval: false, provider: '' });
  const limits = readLimits({ memory: { memory_char_limit: 3000, user_char_limit: '900', memory_enabled: false, user_profile_enabled: true, write_approval: true, provider: 'hindsight' } });
  assert.deepEqual(limits, { memory: 3000, user: 900, memoryEnabled: false, userEnabled: true, writeApproval: true, provider: 'hindsight' });
  assert.equal(readLimits({ memory: { memory_char_limit: 0, user_char_limit: 'x' } }).memory, DEFAULT_LIMITS.memory);
  assert.equal(readLimits({ memory: { memory_char_limit: 0, user_char_limit: 'x' } }).user, DEFAULT_LIMITS.user);
});

test('splitCards splits by file, keeps node ids and rebuilds missing ones', () => {
  const graph = {
    nodes: [
      { id: 'skill-a', kind: 'skill' },
      { id: 'memory:memory:0:aaaaaaaaaaaa', kind: 'memory', memorySource: 'memory' },
      { id: 'memory:profile:2:cccccccccccc', kind: 'memory', memorySource: 'profile' },
    ],
    memory: [
      { source: 'memory', title: 'One', body: 'One\nfirst', fingerprint: 'aaaaaaaaaaaa', timestamp: 1 },
      { source: 'memory', title: 'Two', body: textOf(1200), fingerprint: 'bbbbbbbbbbbb', timestamp: 2 },
      { source: 'profile', title: 'Name', body: 'Name: Sam', fingerprint: 'cccccccccccc', timestamp: 3 },
    ],
  };
  const cards = splitCards(graph);
  assert.equal(cards.memory.length, 2);
  assert.equal(cards.user.length, 1);
  assert.equal(cards.memory[0].id, 'memory:memory:0:aaaaaaaaaaaa');
  assert.equal(cards.memory[1].id, 'memory:memory:1:bbbbbbbbbbbb', 'rebuilt with the 1.0.7 rule (global index)');
  assert.equal(cards.memory[1].truncated, true, 'a 1,200-character body may be cut');
  assert.equal(cards.user[0].id, 'memory:profile:2:cccccccccccc');
  assert.equal(cards.user[0].local, 0);
  assert.equal(cards.user[0].index, 2);
  assert.deepEqual(splitCards(null), { memory: [], user: [] });
});

// ---------------------------------------------------------------------------------------------------------------
// Usage maths

test('usageFor: exact sum(len) + 3*(n-1) when every body is under the cap', () => {
  const u = usageFor([entry(textOf(10)), entry(textOf(20)), entry(textOf(30))], { limit: 100, bytes: 999 });
  assert.equal(u.used, 66);
  assert.equal(u.exact, true);
  assert.equal(u.count, 3);
  assert.equal(u.tone, 'ok');
  const one = usageFor([entry('19 °C at night')], { limit: 100 });
  assert.equal(one.used, 14, 'non-ASCII counts as characters, not bytes');
  assert.deepEqual({ used: usageFor([], { limit: 2200, bytes: 0 }).used, tone: usageFor([], { limit: 2200 }).tone }, { used: 0, tone: 'ok' });
});

test('usageFor: byte fallback when a body reached the 1,200-character cap', () => {
  const list = [entry(textOf(1200)), entry(textOf(100))];
  const u = usageFor(list, { limit: 2200, bytes: 1650 });
  assert.equal(u.exact, false);
  assert.equal(u.used, 1650, 'bytes from GET /api/memory');
  const noBytes = usageFor(list, { limit: 2200, bytes: 0 });
  assert.equal(noBytes.used, 1303, 'without sizes the known lower bound is used');
  assert.equal(noBytes.exact, false);
});

test('usageFor: warn at 90%, danger at 100%, percentage rounded down', () => {
  assert.equal(usageFor([entry(textOf(89))], { limit: 100 }).tone, 'ok');
  assert.equal(usageFor([entry(textOf(90))], { limit: 100 }).tone, 'warn');
  assert.equal(usageFor([entry(textOf(100))], { limit: 100 }).tone, 'danger');
  assert.equal(usageFor([entry(textOf(120))], { limit: 100 }).tone, 'danger');
  const near = usageFor([entry(textOf(1357))], { limit: 1375 });
  assert.equal(near.pct, 0.98, '98.7% shows as 98%, never a false 100%');
  assert.equal(usageFor([entry(textOf(120))], { limit: 100 }).pct, 1.2, 'over the limit shows the real ratio');
  assert.equal(usageFor([entry(textOf(5))], { limit: 0 }).tone, 'ok', 'no limit, no warning');
});

// ---------------------------------------------------------------------------------------------------------------
// Budget pre-check (before PUT /api/learning/node)

function bumbleLike() {
  // 8 entries joined by "\n§\n" = 2,159 characters, like the mock's bumble MEMORY.md (limit 2,200).
  const sizes = [326, 294, 290, 258, 293, 217, 257, 203];
  return sizes.map((n, i) => entry(textOf(n), { id: `memory:memory:${i}:${String(i).repeat(12)}`, fingerprint: String(i).repeat(12) }));
}

test('budgetCheck: the bumble fixture refuses an edit 42 characters longer, allows 41', () => {
  const list = bumbleLike();
  assert.equal(usageFor(list, { limit: 2200 }).used, 2159);
  const ok = budgetCheck({ entries: list, id: list[7].id, text: textOf(203 + 41), limit: 2200 });
  assert.equal(ok.ok, true);
  assert.equal(ok.total, 2200);
  assert.equal(ok.over, 0);
  const over = budgetCheck({ entries: list, id: list[7].id, text: textOf(203 + 42), limit: 2200 });
  assert.equal(over.ok, false);
  assert.equal(over.total, 2201);
  assert.equal(over.over, 1);
  assert.equal(over.exact, true);
  const shorter = budgetCheck({ entries: list, id: list[0].id, text: textOf(10), limit: 2200 });
  assert.equal(shorter.ok, true);
  assert.equal(shorter.total, 2159 - 316);
});

test('budgetCheck: the text is stripped; empty is refused', () => {
  const list = bumbleLike();
  const padded = budgetCheck({ entries: list, id: list[7].id, text: `  \n${textOf(203)}\n  `, limit: 2200 });
  assert.equal(padded.total, 2159);
  const empty = budgetCheck({ entries: list, id: list[7].id, text: '   \n ', limit: 2200 });
  assert.equal(empty.ok, false);
  assert.equal(empty.empty, true);
});

test('budgetCheck: only blocks when certain (entry found, no capped bodies)', () => {
  const list = bumbleLike();
  const unknown = budgetCheck({ entries: list, id: 'memory:memory:9:ffffffffffff', text: textOf(500), limit: 2200 });
  assert.equal(unknown.found, false);
  assert.equal(unknown.ok, true, 'a stale model never blocks; Hermes decides');
  const byFingerprint = budgetCheck({ entries: list, id: 'memory:memory:1:777777777777', fingerprint: '777777777777', text: textOf(500), limit: 2200 });
  assert.equal(byFingerprint.found, true, 'an id whose position moved still finds its entry by text');
  assert.equal(byFingerprint.ok, false);
  const capped = [entry(textOf(1200), { id: 'memory:memory:0:aaaaaaaaaaaa' }), entry(textOf(900), { id: 'memory:memory:1:bbbbbbbbbbbb' })];
  const inexact = budgetCheck({ entries: capped, id: capped[1].id, text: textOf(1500), limit: 2200 });
  assert.equal(inexact.exact, false);
  assert.equal(inexact.ok, true, 'a capped body makes the total uncertain: no local refusal');
});

// ---------------------------------------------------------------------------------------------------------------
// Display, search, messages

test('entryDisplay: headings and short first lines become the title', () => {
  assert.deepEqual(entryDisplay('# Household routines\nBins go out on Tuesday.'), { heading: 'Household routines', text: 'Bins go out on Tuesday.' });
  assert.deepEqual(entryDisplay('Car\nService due in May.'), { heading: 'Car', text: 'Service due in May.' });
  assert.deepEqual(entryDisplay('One long paragraph only.'), { heading: '', text: 'One long paragraph only.' });
  const longFirst = `${textOf(90)}\nsecond`;
  assert.deepEqual(entryDisplay(longFirst), { heading: '', text: longFirst });
  assert.deepEqual(entryDisplay('## Title only'), { heading: 'Title only', text: '' });
});

test('matchesSearch needs every term, any case', () => {
  const e = { title: 'Boiler service', body: 'Boiler service is due every October.' };
  assert.equal(matchesSearch(e, 'boiler october'), true);
  assert.equal(matchesSearch(e, 'BOILER'), true);
  assert.equal(matchesSearch(e, 'boiler march'), false);
  assert.equal(matchesSearch(e, '   '), true);
});

test('Hermes refusal texts are recognised (1.0.7 wording)', () => {
  assert.equal(isStaleMessage('memory node id is stale — refresh the graph'), true);
  assert.equal(isOverBudgetMessage('Replacement would put memory at 2,345/2,200 chars. Shorten the new content.'), true);
  assert.equal(isStaleMessage('empty memory — use delete to remove it'), false);
  assert.equal(isOverBudgetMessage('USER.md write failed'), false);
});

test('buildNotesModel joins graph, sizes and limits; findEntry by id or fingerprint', () => {
  const graph = {
    nodes: [{ id: 'memory:memory:0:aaaaaaaaaaaa', kind: 'memory' }, { id: 'memory:profile:1:bbbbbbbbbbbb', kind: 'memory' }],
    memory: [
      { source: 'memory', title: 'Garden', body: 'Garden journal: sow peas in March.', fingerprint: 'aaaaaaaaaaaa' },
      { source: 'profile', title: 'Name', body: 'Name: Sam.', fingerprint: 'bbbbbbbbbbbb' },
    ],
  };
  const memory = { active: 'hindsight', providers: [{ name: 'hindsight', status: 'ready' }], builtin_files: { memory: 40, user: 11 } };
  const config = { memory: { memory_char_limit: 36, user_char_limit: 100, user_profile_enabled: false } };
  const model = buildNotesModel({ graph, memory, config });
  assert.equal(model.total, 2);
  assert.equal(model.active, 'hindsight');
  assert.equal(model.files.memory.limit, 36);
  assert.equal(model.files.memory.usage.used, 34);
  assert.equal(model.files.memory.usage.tone, 'warn');
  assert.equal(model.files.user.enabled, false);
  assert.equal(model.files.user.bytes, 11);
  assert.equal(model.configOk, true);
  assert.equal(findEntry(model, 'memory:profile:1:bbbbbbbbbbbb').body, 'Name: Sam.');
  assert.equal(findEntry(model, 'memory:memory:5:aaaaaaaaaaaa').title, 'Garden', 'a moved id finds the entry by fingerprint');
  assert.equal(findEntry(model, 'memory:memory:5:ffffffffffff'), null);
  const bare = buildNotesModel({ graph, memory: null, config: null });
  assert.equal(bare.files.memory.limit, 2200);
  assert.equal(bare.memoryOk, false);
  assert.equal(bare.active, '');
  assert.equal(providerLabel('hindsight'), 'Hindsight');
  assert.equal(providerLabel('oauthdemo', 'OAuth demo'), 'OAuth demo');
});

// ---------------------------------------------------------------------------------------------------------------
// Settings helpers

test('isTruthy and providerStatus follow 1.0.7 / Desktop', () => {
  for (const v of ['true', 'TRUE', '1', 'yes', 'on', true]) assert.equal(isTruthy(v), true, String(v));
  for (const v of ['false', '0', '', 'no', null, undefined]) assert.equal(isTruthy(v), false, String(v));
  assert.deepEqual(providerStatus('ready'), { tone: 'ok', key: 'statusReady' });
  assert.deepEqual(providerStatus('needs_config'), { tone: 'warn', key: 'statusNeedsConfig' });
  assert.deepEqual(providerStatus('unavailable'), { tone: 'danger', key: 'statusUnavailable' });
  assert.deepEqual(providerStatus('missing'), { tone: 'danger', key: 'statusMissing' });
  assert.equal(providerStatus('weird').tone, 'neutral');
});

test('declared form values are sent as strings, changed keys only, never a blank secret', () => {
  const fields = [
    { key: 'mode', kind: 'select', value: 'local_embedded', options: [{ value: 'cloud' }, { value: 'local_embedded' }] },
    { key: 'recall_budget', kind: 'select', value: '', options: [{ value: 'low' }, { value: 'mid' }] },
    { key: 'api_key', kind: 'secret', value: '', is_set: true },
    { key: 'bank_id', kind: 'text', value: 'hermes' },
    { key: 'mirror', kind: 'bool', value: 'false' },
    { key: 'sync_minutes', kind: 'number', value: '15' },
    { key: 'tags', kind: 'json', value: '' },
  ];
  assert.equal(fieldInitial(fields[1]), 'low', 'an empty select shows its first option');
  assert.equal(fieldInitial(fields[2]), '');
  assert.equal(fieldInitial(fields[4]), 'false');
  const unchanged = Object.fromEntries(fields.map((f) => [f.key, fieldInitial(f)]));
  assert.deepEqual(changedValues(fields, unchanged), {});
  const edited = { ...unchanged, mode: 'cloud', api_key: '  ', bank_id: 'family', mirror: 'true', sync_minutes: '30', tags: '["home"]' };
  assert.deepEqual(changedValues(fields, edited), { mode: 'cloud', bank_id: 'family', mirror: 'true', sync_minutes: '30', tags: '["home"]' });
  const withSecret = { ...unchanged, api_key: ' sk-test-not-real ' };
  assert.deepEqual(changedValues(fields, withSecret), { api_key: 'sk-test-not-real' });
  for (const value of Object.values(changedValues(fields, edited))) assert.equal(typeof value, 'string');
});

test('fieldKeyFromMessage, curatorState, setupPlan, oauthState, setupLines', () => {
  assert.equal(fieldKeyFromMessage("Invalid value for 'mode'", ['mode', 'bank_id']), 'mode');
  assert.equal(fieldKeyFromMessage("Invalid value for 'other'", ['mode']), null);
  assert.equal(curatorState({ enabled: true, paused: false }), 'active');
  assert.equal(curatorState({ enabled: true, paused: true }), 'paused');
  assert.equal(curatorState({ enabled: false, paused: true }), 'off');
  assert.equal(curatorState({ enabled: true, paused: true }, true), 'running');
  assert.equal(curatorState(null), 'unknown');
  assert.deepEqual(setupPlan({ pip_dependencies: ['a>=1'], external_dependencies: [{ name: 'x', install: 'brew install x' }, { name: 'y' }], dependencies_installed: false }),
    { packages: ['a>=1'], commands: ['brew install x'], needed: true });
  assert.equal(setupPlan({ dependencies_installed: true }).needed, false);
  assert.equal(oauthState({ unsupported: true }), 'unsupported');
  assert.equal(oauthState({ state: 'idle', connected: false }), 'idle');
  assert.equal(oauthState({ state: 'pending' }), 'pending');
  assert.equal(oauthState({ state: 'connected', connected: true, auth: 'oauth' }), 'connected');
  assert.equal(oauthState({ state: 'error', detail: 'denied' }), 'error');
  const lines = setupLines({ results: [{ kind: 'pip', name: 'a', status: 'ok', command: 'pip install a', stdout: 'done', stderr: '' }, { kind: 'external_install', name: 'x', status: 'failed', stderr: 'boom\nline2' }] });
  assert.deepEqual(lines, ['ok · pip · a · pip install a', '  done', 'failed · external_install · x', '  boom', '  line2']);
});

test('a managed-install 409 reads as a refusal, a real conflict stays a conflict (api.mjs since integ-web; was managedAsRefusal)', () => {
  const managed = api.classifyRestError(409, { detail: 'Cannot save configuration: this Hermes installation is managed by Homebrew. Use your package manager to upgrade or reinstall Hermes.' });
  assert.equal(managed.kind, 'refused');
  const conflict = api.classifyRestError(409, { detail: 'Someone changed this file.' });
  assert.equal(conflict.kind, 'conflict');
  assert.equal(settings.managedAsRefusal, undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// Strings and page contract

test('every t() key used by the page exists in strings.mjs', () => {
  const missing = [];
  for (const file of ['index.mjs', 'notes.mjs', 'settings.mjs']) {
    const source = readFileSync(new URL(file, PAGE), 'utf8');
    for (const match of source.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)) {
      if (!Object.prototype.hasOwnProperty.call(STRINGS, match[1])) missing.push(`${file}: ${match[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('strings are sentence case Capiz copy without Desktop words', () => {
  for (const [key, value] of Object.entries(STRINGS)) {
    const texts = typeof value === 'object' ? Object.values(value) : [value];
    for (const text of texts) {
      assert.equal(typeof text, 'string', key);
      assert.doesNotMatch(text, /\bsession\b|(?<!user )\bprofile\b|starmap|Hermes Desktop/i, `${key}: ${text}`);
    }
  }
});

test('page contract: tabs notes/graph/settings, Graph loaded lazily from ./graph/graph.mjs', () => {
  const source = readFileSync(new URL('index.mjs', PAGE), 'utf8');
  assert.match(source, /id: 'memory'/);
  assert.match(source, /defaultTab: 'notes'/);
  for (const tab of ['notes', 'graph', 'settings']) assert.match(source, new RegExp(`id: '${tab}'`));
  assert.match(source, /import\('\.\/graph\/graph\.mjs'\)/, 'dynamic import only');
  assert.doesNotMatch(source, /^import .*graph\/graph\.mjs/m, 'never a static import of the graph tab');
  assert.match(source, /Object\.create\(ctx,/, 'the graph tab gets a live ctx');
  assert.doesNotMatch(source, /\{\s*\.\.\.ctx/, 'never spreads ctx');
});

test('reads name the agent and the destructive calls carry it explicitly', () => {
  const all = ['index.mjs', 'notes.mjs', 'settings.mjs'].map((file) => readFileSync(new URL(file, PAGE), 'utf8')).join('\n');
  assert.match(all, /'\/api\/memory\/reset', \{ method: 'POST', profile: agent/);
  assert.match(all, /'\/api\/curator\/run', \{ method: 'POST', profile: agent/);
  assert.match(all, /query: \{ surface: 'declared' \}/);
  assert.doesNotMatch(all, /learning\.(detail|edit|delete)/, 'learning.* RPCs cannot reach bumble (research §0.3)');
  assert.doesNotMatch(all, /console\.(log|info)\(/, 'nothing private is logged');
  assert.match(all, /timeoutMs: 600_000/, 'provider setup uses the 600 s timeout');
});
