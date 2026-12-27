// D1 s3-adopt: each editor's isDirty model (DESIGN-3 §10.1) and the new labels.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const load = (rel) => import(new URL(rel, WEB).href);

const notes = await load('studio/pages/memory/notes.mjs');
const settings = await load('studio/pages/memory/settings.mjs');
const graph = await load('studio/pages/memory/graph/editor.mjs');
const skills = await load('studio/pages/skills/editor.mjs');
const routines = await load('studio/pages/routines/editor.mjs');
const card = await load('studio/pages/kanban/new-card.mjs');
const platform = await load('studio/pages/connections/platform-sheet.mjs');
const mcp = await load('studio/pages/connections/mcp/add-server.mjs');
const market = await load('studio/pages/market/installed.mjs');

test('memory notes editor: dirty once the trimmed text differs; nothing before Hermes answered', () => {
  assert.equal(notes.memoryEditorDirty(null, 'typed'), false, 'still loading');
  assert.equal(notes.memoryEditorDirty('Likes tea', 'Likes tea'), false);
  assert.equal(notes.memoryEditorDirty('Likes tea', '  Likes tea \n'), false, 'whitespace only (saved trimmed)');
  assert.equal(notes.memoryEditorDirty('Likes tea', 'Likes coffee'), true);
  assert.equal(notes.memoryEditorDirty('Likes tea', ''), true, 'emptied');
});

test('memory settings: formStart carries a draft for declared keys only; providerFormDirty follows changedValues', () => {
  const fields = [
    { key: 'mode', kind: 'select', value: 'fast', options: [{ value: 'fast' }, { value: 'deep' }] },
    { key: 'url', kind: 'text', value: 'http://127.0.0.1:1' },
    { key: 'token', kind: 'secret', is_set: true },
    { key: 'on', kind: 'bool', value: 'yes' },
  ];
  const start = settings.formStart(fields);
  assert.deepEqual(start, { mode: 'fast', url: 'http://127.0.0.1:1', token: '', on: 'true' });
  assert.equal(settings.providerFormDirty(fields, start), false, 'unchanged form');
  const carried = settings.formStart(fields, { mode: 'deep', token: 'tok-1', gone: 'x' });
  assert.equal(carried.mode, 'deep');
  assert.equal(carried.token, 'tok-1');
  assert.equal('gone' in carried, false, 'a key the schema no longer declares is dropped');
  assert.equal(settings.providerFormDirty(fields, carried), true);
  assert.deepEqual(settings.changedValues(fields, carried), { mode: 'deep', token: 'tok-1' });
  assert.equal(settings.providerFormDirty(fields, { ...start, token: '   ' }), false, 'a blank secret is never sent, so not dirty');
  assert.equal(settings.providerFormDirty(fields, { ...start, on: 'false' }), true);
  assert.equal(settings.providerFormDirty([], {}), false);
  // A hostile draft object cannot add prototype keys.
  const hostile = JSON.parse('{"__proto__": {"polluted": 1}, "mode": "deep"}');
  const out = settings.formStart(fields, hostile);
  assert.equal(out.polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('graph and skills editors: exact text compare (SKILL.md), trimmed for memory entries', () => {
  assert.equal(graph.textEditorDirty(null, 'x'), false);
  assert.equal(graph.textEditorDirty('---\nname: a\n---\nbody', '---\nname: a\n---\nbody'), false);
  assert.equal(graph.textEditorDirty('body', 'body '), true, 'SKILL.md is saved as typed');
  assert.equal(graph.textEditorDirty('body', 'body ', { trim: true }), false);
  assert.equal(skills.skillEditorDirty(undefined, 'x'), false);
  assert.equal(skills.skillEditorDirty('a', 'a'), false);
  assert.equal(skills.skillEditorDirty('a', 'b'), true);
});

test('routines editor: snapshot compares what would be saved; a picked template counts', () => {
  const base = { agent: 'bumble', name: 'Digest', prompt: 'Summarise', schedule: '0 9 * * *', deliver: ['inbox', 'local'], catchUp: null, timezone: '', model: 'default' };
  const a = routines.routineSnapshot(base);
  assert.equal(routines.routineSnapshot({ ...base, deliver: ['local', 'inbox'] }), a, 'delivery order does not matter');
  assert.equal(routines.routineSnapshot({ ...base, name: ' Digest ' }), a, 'trimmed like the save');
  assert.notEqual(routines.routineSnapshot({ ...base, schedule: '0 10 * * *' }), a);
  assert.notEqual(routines.routineSnapshot({ ...base, catchUp: true }), a);
  assert.notEqual(routines.routineSnapshot({ ...base, agent: 'desk' }), a);
  assert.equal(routines.routineEditorDirty({ initial: a, current: a, view: 'blank' }), false);
  assert.equal(routines.routineEditorDirty({ initial: a, current: routines.routineSnapshot({ ...base, prompt: 'x' }), view: 'blank' }), true);
  assert.equal(routines.routineEditorDirty({ initial: null, current: a }), false, 'before the first view is built');
  assert.equal(routines.routineEditorDirty({ initial: a, current: a, view: 'template-form' }), true);
  assert.equal(routines.routineEditorDirty({ initial: a, current: a, view: 'templates' }), false, 'only browsing templates');
});

test('kanban new card: dirty while the card differs from how the sheet opened', () => {
  const opened = { title: '', body: '', agent: '', priority: 0, start: 'triage' };
  const initial = card.newCardSnapshot(opened);
  assert.equal(card.newCardDirty(opened, initial), false);
  assert.equal(card.newCardDirty({ ...opened, title: '   ' }, initial), false, 'spaces only');
  assert.equal(card.newCardDirty({ ...opened, title: 'Fix the gate' }, initial), true);
  assert.equal(card.newCardDirty({ ...opened, body: 'details' }, initial), true);
  assert.equal(card.newCardDirty({ ...opened, agent: 'desk' }, initial), true);
  assert.equal(card.newCardDirty({ ...opened, priority: 2 }, initial), true);
  assert.equal(card.newCardDirty({ ...opened, start: 'ready' }, initial), true);
  const prefilled = { ...opened, title: 'From chat' };
  assert.equal(card.newCardDirty(prefilled, card.newCardSnapshot(prefilled)), false, 'a prefilled title alone is not a change');
});

test('connections: chat-app sheet dirty only when Save would send; Telegram between ready and Apply', () => {
  const tg = { id: 'telegram', enabled: false, env_vars: [
    { key: 'TELEGRAM_BOT_TOKEN', is_password: true, is_set: true },
    { key: 'TELEGRAM_ALLOWED_USERS', is_list: true, value: '1,2' },
    { key: 'TELEGRAM_HOME', is_set: false },
  ] };
  const untouched = { enabled: false, fields: { TELEGRAM_BOT_TOKEN: { value: '', cleared: false }, TELEGRAM_ALLOWED_USERS: { list: ['1', '2'] }, TELEGRAM_HOME: { value: '', cleared: false } } };
  assert.equal(platform.platformSheetDirty(tg, untouched), false);
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, enabled: true }), true);
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, fields: { ...untouched.fields, TELEGRAM_ALLOWED_USERS: { list: ['1', '2', '1'] } } }), false, 'same people (a repeat is dropped)');
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, fields: { ...untouched.fields, TELEGRAM_ALLOWED_USERS: { list: ['1'] } } }), true, 'someone removed');
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, fields: { ...untouched.fields, TELEGRAM_HOME: { value: '-100' } } }), true);
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, fields: { ...untouched.fields, TELEGRAM_BOT_TOKEN: { value: '«redacted»' } } }), false, 'a pasted redacted preview is never sent');
  assert.equal(platform.platformSheetDirty(tg, { ...untouched, fields: { ...untouched.fields, TELEGRAM_BOT_TOKEN: { value: '', cleared: true } } }), true);
  assert.equal(platform.platformSheetDirty(null, null), false);
  assert.equal(platform.telegramSetupDirty('intro', false), false);
  assert.equal(platform.telegramSetupDirty('waiting', false), false);
  assert.equal(platform.telegramSetupDirty('ready', false), true);
  assert.equal(platform.telegramSetupDirty('ready', true), false);
  assert.equal(platform.telegramSetupDirty('saved', true), false);
});

test('MCP add-server: anything typed or chosen away from the opening state', () => {
  const opened = { type: 'remote', signIn: 'none', startNow: true, name: '', url: '', apiKey: '', command: '', argsText: '', env: [] };
  assert.equal(mcp.addFormDirty(opened), false);
  assert.equal(mcp.addFormDirty({ ...opened, name: ' ' }), false);
  for (const change of [{ name: 'docs' }, { url: 'https://x.invalid' }, { apiKey: 'k' }, { command: 'uvx' }, { argsText: '-y' }, { type: 'local' }, { signIn: 'key' }, { startNow: false }, { env: [{ key: 'A', value: '' }] }, { env: [{ key: '', value: 'v' }] }]) {
    assert.equal(mcp.addFormDirty({ ...opened, ...change }), true, JSON.stringify(change));
  }
  assert.equal(mcp.addFormDirty({ ...opened, env: [{ key: '', value: '' }] }), false, 'an empty env row');
});

test('market installed: settings form dirty when values or secrets would be written', () => {
  assert.equal(market.pluginSettingsDirty({}, {}), false);
  assert.equal(market.pluginSettingsDirty({ depth: 3 }, {}), true);
  assert.equal(market.pluginSettingsDirty({}, { API_KEY: null }), true, 'a cleared secret is a write');
  assert.equal(market.pluginSettingsDirty(null, undefined), false);
});

test('labels: every new key exists with Capiz wording; the alert reads "{where}: {label}"', async () => {
  const want = {
    'studio/pages/memory/strings.mjs': ['unsavedWhere', 'unsavedNote', 'unsavedProvider'],
    'studio/pages/memory/graph/strings.mjs': ['unsavedWhere', 'unsavedSkill', 'unsavedMemory'],
    'studio/pages/skills/strings.mjs': ['unsavedWhere', 'unsavedSkill'],
    'studio/pages/routines/strings.mjs': ['unsavedWhere', 'unsavedNew', 'unsavedEdit', 'notifyDeliveryBody', 'notifyAttentionMany', 'notifyAttentionManyBody'],
    'studio/pages/kanban/strings.mjs': ['unsavedWhere', 'unsavedCard'],
    'studio/pages/connections/strings.mjs': ['unsavedWhere', 'unsavedPlatform', 'unsavedTelegram'],
    'studio/pages/connections/mcp/strings.mjs': ['unsavedWhere', 'unsavedServer'],
    'studio/pages/market/strings.mjs': ['unsavedWhere', 'unsavedPlugin'],
  };
  for (const [rel, keys] of Object.entries(want)) {
    const table = (await load(rel)).default;
    for (const key of keys) {
      assert.ok(table[key], `${rel}: ${key}`);
      const text = typeof table[key] === 'string' ? table[key] : table[key].other;
      assert.ok(!/bot mode/i.test(text), `${rel}: ${key} has no Bot Mode wording`);
      assert.ok(text.length <= 64, `${rel}: ${key} fits the 64-character label cap before names`);
    }
  }
  const { pageStrings } = await load('studio/i18n.mjs');
  const memory = pageStrings('memory', (await load('studio/pages/memory/strings.mjs')).default);
  assert.equal(`${memory('unsavedWhere')}: ${memory('unsavedNote', { agent: 'bumble' })}`, 'Memory: A memory note for bumble');
});
