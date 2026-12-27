// s3-card (T2): the Agents page changes (DESIGN-3 §6.10): model menu friendly titles with raw subtitles (keys
// unchanged), the shared name rule, roster identity keys, the flags, the Direct chats and rooms card, the Instructions
// draft in the unsaved-changes registry, create.mjs as an opener, and the card's strings.
// Run: node --test tests/stage3/s3-card/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
if (typeof globalThis.addEventListener !== 'function') {
  const target = new EventTarget();
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
}
const logic = await import(new URL('studio/pages/agents/logic.mjs', WEB).href);
const write = await import(new URL('lib/agent-identity-write.mjs', WEB).href);
const AGENTS = (await import(new URL('studio/pages/agents/strings.mjs', WEB).href)).default;
const CARD = (await import(new URL('studio/team/strings-card.mjs', WEB).href)).default;
const read = (rel) => readFileSync(new URL(rel, WEB), 'utf8');

const GROUPS = logic.modelGroups({
  model: 'claude-haiku-4-5', provider: 'anthropic',
  providers: [
    { slug: 'anthropic', name: 'Anthropic', models: ['claude-haiku-4-5', 'claude-sonnet-4-5'] },
    { slug: 'local', name: 'Local (Ollama)', authenticated: false, models: [] },
  ],
}).groups;

test('model menu: friendly titles, "{raw id} · {provider}" subtitles, keys unchanged; without modelName as before', () => {
  const friendly = (id) => ({ 'claude-haiku-4-5': 'Haiku 4.5', 'claude-sonnet-4-5': 'Sonnet 4.5' }[id] || id);
  const plain = logic.modelMenuItems(GROUPS);
  const items = logic.modelMenuItems(GROUPS, { modelName: friendly, notReadyLabel: (n) => `${n} — needs setup` });
  const models = items.filter((item) => !item.header && !item.separator && item.enabled !== false);
  assert.deepEqual(models.map((item) => item.title), ['Haiku 4.5', 'Sonnet 4.5']);
  assert.deepEqual(models.map((item) => item.subtitle), ['claude-haiku-4-5 · Anthropic', 'claude-sonnet-4-5 · Anthropic']);
  assert.deepEqual(models.map((item) => item.id), plain.filter((item) => !item.header && !item.separator && item.enabled !== false).map((item) => item.id), 'value keys unchanged');
  assert.deepEqual(logic.parseModelKey(models[0].id), { provider: 'anthropic', model: 'claude-haiku-4-5' });
  assert.ok(items.some((item) => item.header && item.title === 'Anthropic'), 'provider headers stay');
  assert.equal(plain.find((item) => item.id === models[0].id).subtitle, undefined, 'flag off: no subtitle');
  const throwing = logic.modelMenuItems(GROUPS, { modelName: () => { throw new Error('x'); } });
  assert.equal(throwing.find((item) => item.id === models[0].id).title, 'claude-haiku-4-5');
  const src = read('studio/pages/agents/model.mjs');
  assert.match(src, /modelName: env\.flags\?\.agentCard === true \? ctx\.fmt\.modelName : null/);
});

test('name rule: logic.validateName uses the shared validateAgentName (card and page agree), keeps "same"', () => {
  for (const name of ['juniper', 'Juniper', 'my agent', 'hermes', 'bumble', 'a'.repeat(65), '', '9lives']) {
    const page = logic.validateName(name, { existing: ['bumble'] });
    const shared = write.validateAgentName(name, ['bumble']);
    assert.deepEqual(page, shared, name);
  }
  assert.equal(logic.validateName('bumble', { existing: ['bumble'], current: 'bumble' }).code, 'same');
  assert.match(read('studio/pages/agents/logic.mjs'), /import \{ validateAgentName, AGENT_NAME_RE, RESERVED_AGENT_NAMES \} from '\.\.\/\.\.\/\.\.\/lib\/agent-identity-write\.mjs';/);
});

test('roster rows keep only the identity keys of ui_meta; identityRow; flags', () => {
  const rows = logic.mergeRoster(null, { profiles: [{ name: 'bumble', has_avatar: true, ui_meta: { 'hermes-bots': { title: 'Bumble', shape: 'cloud' }, 'hermes-studio': { v: 1 }, secrets: { token: 'x' }, 'hermes-bots-groups': { rooms: [] } } }] });
  assert.deepEqual(Object.keys(rows[0].uiMeta), ['hermes-bots', 'hermes-studio']);
  assert.deepEqual(logic.identityRow(rows[0]), { name: 'bumble', display_name: '', has_avatar: true, ui_meta: rows[0].uiMeta });
  assert.equal(logic.flagOn(undefined), true, 'on in every build');
  assert.equal(logic.flagOn(true), true);
  assert.equal(logic.flagOn(false), false, 'a stored false turns it off');
  assert.equal(logic.flagOn('1'), true, 'junk falls back to the default');
});

function fakeKit() {
  const node = () => ({ classList: { add() {}, toggle() {} }, textContent: '', hidden: false, append() {}, setAttribute() {} });
  const toggles = [];
  const buttons = [];
  const rows = [];
  const groups = [];
  return {
    toggles, buttons, rows, groups,
    kit: {
      h: () => node(),
      toggle(opts) { const handle = { opts, value: opts.checked, set(v) { handle.value = v; } }; toggles.push(handle); return handle; },
      button(opts) { const handle = { opts, el: node(), state: {}, set(p) { Object.assign(handle.state, p); } }; buttons.push(handle); return handle; },
      row(opts) { rows.push(opts); return { el: node() }; },
      insetGroup(opts) { groups.push(opts); return { el: node() }; },
      disableForReadOnly() { return false; },
    },
  };
}

test('Direct chats and rooms card: one switch through setBotMode, no Open Bot Mode, rooms count, New room… only when offered', async () => {
  const { createBotModeCard } = await import(new URL('studio/pages/agents/botmode.mjs', WEB).href);
  const t = (key, params = {}) => (key === 'roomsCount' ? `${params.count} rooms` : key);
  const fk = fakeKit();
  let botMode = false;
  const calls = [];
  const toasts = [];
  const savedApp = globalThis.__hsApp;
  const savedTeam = globalThis.__hsTeam;
  globalThis.__hsApp = { getTeam: () => ({ rooms: [{ id: 'r1' }, { id: 'r2' }] }) };
  globalThis.__hsTeam = undefined;
  try {
    const ctx = { kit: fk.kit, readOnly: false, toast: (x) => toasts.push(x), app: { getState: () => ({ botMode }), setBotMode: async (on) => { calls.push(on); botMode = on; return { ok: true, enabled: on }; }, openSettings() {}, openAgents() {} } };
    const cardHandle = createBotModeCard({ ctx, t, direct: true });
    assert.equal(fk.groups[0].title, 'directGroup');
    assert.equal(fk.rows[0].title, 'directSwitch');
    assert.equal(fk.rows[0].subtitle, 'directText');
    assert.equal(fk.buttons.length, 1, 'only New room…; Open Bot Mode is gone');
    assert.equal(fk.buttons[0].opts.label, 'newRoomEllipsis');
    assert.equal(fk.buttons[0].el.hidden, true, 'hidden while no room module offers openNewRoom');
    await fk.toggles[0].opts.onChange(true);
    assert.deepEqual(calls, [true]);
    assert.equal(toasts.at(-1).title, 'directOnToast');
    globalThis.__hsTeam = { openNewRoom() {} };
    globalThis.dispatchEvent(new CustomEvent('hs:team-module', { detail: {} }));
    assert.equal(fk.buttons[0].el.hidden, false);
    cardHandle.dispose();
  } finally {
    globalThis.__hsApp = savedApp;
    globalThis.__hsTeam = savedTeam;
  }
  const legacy = fakeKit();
  createBotModeCard({ ctx: { kit: legacy.kit, toast() {}, app: { getState: () => ({ botMode: false }), setBotMode: async () => ({ ok: true }), openSettings() {}, openAgents() {} } }, t }).dispose();
  assert.equal(legacy.buttons[0].opts.label, 'openBotMode', 'flag off: today\'s card');
});

test('Instructions: an unsaved draft is listed in the unsaved-changes registry and leaves on dispose', async () => {
  const { createInstructions } = await import(new URL('studio/pages/agents/instructions.mjs', WEB).href);
  const { dirty } = await import(new URL('studio/dirty.mjs', WEB).href);
  class El {
    constructor(tag) { this.tag = tag; this.children = []; this.hidden = false; this.value = ''; this.textContent = ''; this.listeners = {}; this.classList = { add() {}, remove() {}, toggle() {} }; this.isConnected = true; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    replaceChildren(...c) { this.children = c; }
    get firstChild() { return this.children[0] || null; }
    focus() { this.focused = true; }
  }
  const h = (tag, opts = {}, ...children) => { const el = new El(tag); el.children = children.flat().filter(Boolean).map((c) => c.el || c); return el; };
  const kit = { h, segmented: () => ({ el: h('div') }), button: () => ({ el: h('button'), set() {}, setBusy() {} }), skeleton: () => h('div'), markdown: () => h('div'), errorState: () => h('div'), emptyState: () => h('div'), disableForReadOnly() {}, readOnlyReason: () => '', confirm: async () => true, sheet: () => ({ result: Promise.resolve('cancel') }), errorTitle: () => '' };
  let went = null;
  const ctx = { kit, fmt: { num: String }, readOnly: false, common: (k) => k, toast() {}, store: { get: async () => null, set: async () => {}, remove: async () => {} }, router: { go: async (page, opts) => { went = [page, opts]; } } };
  const t = (key, params = {}) => String(AGENTS[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');
  const view = createInstructions({ ctx, t, data: { get: async () => ({ content: 'Saved', exists: true }), invalidate() {} }, name: 'bumble', rowOf: () => null });
  await view.load();
  assert.equal(dirty.has('agents.soul.bumble'), true);
  assert.deepEqual(dirty.list().filter((e) => e.id === 'agents.soul.bumble'), [], 'clean draft: not listed');
  view.setDraft('Saved and more');
  assert.deepEqual(dirty.list().filter((e) => e.id === 'agents.soul.bumble'), [{ id: 'agents.soul.bumble', label: 'bumble’s instructions', where: 'Team' }]);
  assert.equal(dirty.focus('agents.soul.bumble'), true);
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(went, ['agents', { tab: 'instructions', params: { select: 'bumble' } }]);
  view.dispose();
  assert.equal(dirty.has('agents.soul.bumble'), false);
});

test('create.mjs: an opener of the card when it is on; the Stage 2 sheet stays for the flag off; one roster refresh hook', () => {
  const src = read('studio/pages/agents/create.mjs');
  assert.match(src, /if \(env\.cardOn\?\.\(\) === true\) return openCreateCard\(env\);/);
  assert.match(src, /env\.openCard\(\{ create: true \}\)/);
  assert.equal((src.match(/ctx\.app\.refreshAgents\?\.\(\)/g) || []).length, 1);
  assert.match(src, /no_alias: true/);
});

test('page modules reach the card only through window.__hsTeam (no team import); Customise… replaces Edit description…', () => {
  for (const file of readdirSync(new URL('studio/pages/agents/', WEB))) {
    if (!file.endsWith('.mjs')) continue;
    const src = read(`studio/pages/agents/${file}`);
    assert.doesNotMatch(src, /from\s+['"][^'"]*team\//, file);
    assert.doesNotMatch(src, /import\(['"][^'"]*team\//, file);
  }
  const actions = read('studio/pages/agents/actions.mjs');
  assert.match(actions, /card\s*\n\s*\? \{ id: 'customise', title: t\('customiseEllipsis'\), onSelect: \(\) => customise\(row, \{ focus: 'description' \}\) \}/);
  assert.match(actions, /: \{ id: 'describe', title: t\('editDescriptionEllipsis'\)/);
  assert.equal((actions.match(/ctx\.app\.refreshAgents\?\.\(\)/g) || []).length, 2);
});

test('card strings: every t() key the card uses exists; hue and mark names complete; Capiz\'s own copy', async () => {
  const src = read('studio/team/agent-card.mjs');
  const used = new Set([...src.matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'/g)].map((m) => m[1]));
  const identity = await import(new URL('studio/team/identity.mjs', WEB).href);
  for (const hue of identity.HUE_IDS) used.add(`hue_${hue}`);
  for (const mark of identity.MARK_IDS) used.add(`mark_${mark}`);
  const missing = [...used].filter((key) => !(key in CARD));
  assert.deepEqual(missing, [], `missing card strings: ${missing.join(', ')}`);
  for (const [key, value] of Object.entries(CARD)) {
    for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
      assert.equal(typeof text, 'string', key);
      assert.doesNotMatch(text, /\b(bot|blobatar|sigil|avatar|session|extension|Hermes Desktop)s?\b/i, `${key}: Capiz words`);
      assert.doesNotMatch(text.replace(/\b(JPEG|HEIC)\b/g, ''), /[A-Z]{4,}/, `${key}: no shouting caps`);
    }
  }
  assert.equal(CARD.titleCustomise, 'Customise {name}');
  assert.equal(CARD.conflictTitle, 'Someone else changed {name}');
  assert.equal(CARD.helpPicture, 'PNG, JPEG, HEIC or WebP. Capiz crops it to a circle and saves a clean 512-pixel copy without location data.');
  const agentsUsed = new Set();
  for (const file of readdirSync(new URL('studio/pages/agents/', WEB))) {
    if (!file.endsWith('.mjs') || file === 'strings.mjs') continue;
    for (const m of read(`studio/pages/agents/${file}`).matchAll(/\bt\(\s*'([A-Za-z0-9_]+)'/g)) agentsUsed.add(m[1]);
  }
  for (const key of ['directGroup', 'directSwitch', 'openDirectChat', 'customiseEllipsis', 'newChat', 'fieldFolderName', 'instructionsDirtyLabel']) assert.ok(agentsUsed.has(key), key);
  assert.match(AGENTS.directText, /Hermes calls these Bot Mode chats\.$/);
});
