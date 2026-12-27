// integ-merge: the studio.* strings in en.mjs, the Agents Bot Mode card on the chat core's setBotMode hook, the shell's
// ctx.app passthroughs and the hs-dev.sh notify verbs. Run: node --test tests/stage2/integ-merge/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = decodeURIComponent(new URL('../../../..', import.meta.url).pathname).replace(/\/$/, '');
const WEB = join(ROOT, 'Capiz/Web');

test('strings: check-strings.mjs passes (A-F) on the current en.mjs and strings modules', () => {
  const run = spawnSync(process.execPath, [join(HERE, '..', 'check-strings.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /✓ strings check passed/);
  assert.match(run.stdout, /E: \d+ pre-existing reverse-lookup messages, 0 changed/);
});

test('strings: the scan flags unknown keys and template keys that match nothing (negative self-test)', () => {
  const run = spawnSync(process.execPath, [join(HERE, '..', 'check-strings.mjs'), '--extra', join(HERE, '..', 'neg-sample.mjs'), 'pages/kanban/neg.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /C unresolved: pages\/kanban\/neg\.mjs:1 t\('definitelyNotAKey'\)/);
  assert.match(run.stdout, /C unresolved: pages\/kanban\/neg\.mjs:1 c\('alsoNotAKey'\)/);
  assert.match(run.stdout, /C dynamic key matches nothing/);
});

test('strings: en.mjs values equal the page defaults, plurals kept as objects, placeholders intact', async () => {
  const en = (await import(pathToFileURL(join(WEB, 'lib/locales/en.mjs')).href)).default;
  const kanban = (await import(pathToFileURL(join(WEB, 'studio/pages/kanban/strings.mjs')).href)).default;
  const shell = (await import(pathToFileURL(join(WEB, 'studio/strings.mjs')).href)).shell;
  assert.equal(en['studio.kanban.startReadyNow'], 'Start ready cards now…');
  assert.equal(en['studio.kanban.startReady'], 'Ready');
  assert.equal(en['studio.kanban.startReady'], kanban.startReady);
  assert.deepEqual(en['studio.shell.promptWaitingMany'], shell.promptWaitingMany);
  assert.equal(typeof en['studio.shell.promptWaitingMany'], 'object');
  assert.equal(en['studio.local-models.title'] !== undefined, true, 'hyphenated page prefix');
  assert.ok(Object.keys(en).some((k) => k.startsWith('studio.connections.mcp.')), 'MCP tab keys');
  assert.ok(Object.keys(en).some((k) => k.startsWith('studio.memory.graph.')), 'graph tab keys');
  assert.equal(en['studio.chat.cronReadOnlyTitle'], 'Routine results are read-only');
  assert.equal(en['studio.common.openBotMode'], undefined);
  assert.equal(en['studio.common.notBuiltAgentsMessage'], undefined);
});

test('strings: the lib i18n runtime answers merged keys and formats plurals and placeholders', async () => {
  const { createI18nRuntime } = await import(pathToFileURL(join(WEB, 'lib/i18n.mjs')).href);
  const en = (await import(pathToFileURL(join(WEB, 'lib/locales/en.mjs')).href)).default;
  const runtime = createI18nRuntime({ documentRef: null, storageArea: null, storageEvents: null, loadMessages: async () => en });
  await runtime.init();
  assert.equal(runtime.t('studio.shell.promptWaitingMany', { count: 3 }), 'Hermes is waiting for 3 answers.');
  assert.equal(runtime.t('studio.shell.promptWaitingMany', { count: 1 }), 'Hermes is waiting for your answer.');
  assert.equal(runtime.t('studio.shell.promptWaiting', { title: 'X' }), 'Hermes is waiting for your answer in “X”.');
  assert.equal(runtime.t('studio.nav.local-models'), 'Models for Hermes');
});

function fakeKit() {
  const node = () => ({ classList: { add() {} }, textContent: '', append() {} });
  const toggles = [];
  return {
    toggles,
    kit: {
      h: () => node(),
      toggle(opts) { const handle = { opts, value: opts.checked, set(v) { handle.value = v; } }; toggles.push(handle); return handle; },
      button: () => ({ el: node() }),
      row: () => ({ el: node() }),
      insetGroup: () => ({ el: node() }),
    },
  };
}

function withWindowEvents(fn) {
  const target = new EventTarget();
  const saved = { add: globalThis.addEventListener, remove: globalThis.removeEventListener, dispatch: globalThis.dispatchEvent };
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
  return Promise.resolve(fn()).finally(() => {
    globalThis.addEventListener = saved.add; globalThis.removeEventListener = saved.remove; globalThis.dispatchEvent = saved.dispatch;
  });
}

const { createBotModeCard } = await import(pathToFileURL(join(WEB, 'studio/pages/agents/botmode.mjs')).href);
const t = (name) => name;

test('Bot Mode card: reads getState().botMode, switches through ctx.app.setBotMode, follows hs:botmode-changed', () => withWindowEvents(async () => {
  const calls = [];
  const toasts = [];
  let botMode = false;
  const { kit, toggles } = fakeKit();
  const ctx = {
    kit,
    toast: (x) => toasts.push(x),
    app: {
      getState: () => ({ botMode }),
      setBotMode: async (on) => { calls.push(on); botMode = on; return { ok: true, enabled: on }; },
      openSettings: () => { throw new Error('must not open Settings'); },
      openAgents: () => 'deck',
    },
  };
  const card = createBotModeCard({ ctx, t });
  assert.equal(card.known, true);
  assert.equal(card.enabled, false);
  await toggles[0].opts.onChange(true);
  assert.deepEqual(calls, [true]);
  assert.equal(card.enabled, true);
  assert.equal(toasts.at(-1).kind, 'success');
  assert.equal(toasts.at(-1).title, 'botModeOnToast');
  globalThis.dispatchEvent(new CustomEvent('hs:botmode-changed', { detail: { enabled: false } }));
  assert.equal(card.enabled, false);
  assert.equal(toggles[0].value, false);
  card.dispose();
  globalThis.dispatchEvent(new CustomEvent('hs:botmode-changed', { detail: { enabled: true } }));
  assert.equal(card.enabled, false, 'listener removed on dispose');
}));

test('Bot Mode card: a failed save puts the switch back with the Capiz error toast', () => withWindowEvents(async () => {
  const toasts = [];
  const { kit, toggles } = fakeKit();
  const ctx = {
    kit,
    toast: (x) => toasts.push(x),
    app: { getState: () => ({ botMode: false }), setBotMode: async () => ({ ok: false, enabled: false }), openSettings() {}, openAgents() {} },
  };
  const card = createBotModeCard({ ctx, t });
  await toggles[0].opts.onChange(true);
  assert.equal(card.enabled, false);
  assert.equal(toasts.at(-1).kind, 'error');
  assert.equal(toasts.at(-1).title, 'botModeNotSaved');
  await new Promise((f) => setTimeout(f, 5));
  assert.equal(toggles[0].value, false);
}));

test('Bot Mode card: without a chat core (setBotMode answers null) the switch opens Settings', () => withWindowEvents(async () => {
  let opened = null;
  const { kit, toggles } = fakeKit();
  const ctx = { kit, toast() {}, app: { getState: () => ({}), setBotMode: () => null, openSettings: (pane) => { opened = pane; }, openAgents() {} } };
  const card = createBotModeCard({ ctx, t });
  assert.equal(card.known, false);
  await toggles[0].opts.onChange(true);
  assert.equal(opened, 'agents');
}));

test('shell ctx.app passes setBotMode / refreshModels / refreshAgents through to __hsApp', () => {
  const src = readFileSync(join(WEB, 'studio/shell.mjs'), 'utf8');
  assert.match(src, /setBotMode\(on\) \{ return globalThis\.__hsApp\?\.setBotMode\?\.\(on === true\) \?\? null; \}/);
  assert.match(src, /refreshModels\(profile\) \{ return globalThis\.__hsApp\?\.refreshModels\?\.\(profile \|\| ''\) \?\? false; \}/);
  assert.match(src, /refreshAgents\(\) \{ return globalThis\.__hsApp\?\.refreshAgents\?\.\(\) \?\? null; \}/);
});

test('Agents: a saved model change raises hs:models-changed for that agent; create/rename/delete refresh the deck roster', () => {
  const model = readFileSync(join(WEB, 'studio/pages/agents/model.mjs'), 'utf8');
  assert.match(model, /new CustomEvent\('hs:models-changed', \{ detail: \{ profile: name, source: 'agents' \} \}\)/);
  const actions = readFileSync(join(WEB, 'studio/pages/agents/actions.mjs'), 'utf8');
  const create = readFileSync(join(WEB, 'studio/pages/agents/create.mjs'), 'utf8');
  assert.equal((actions.match(/ctx\.app\.refreshAgents\?\.\(\)/g) || []).length, 2);
  assert.equal((create.match(/ctx\.app\.refreshAgents\?\.\(\)/g) || []).length, 1);
});

test('hs-dev.sh: notifylast / notifyclick build the DevHarness actions', () => {
  const sh = readFileSync(join(ROOT, 'tools/hs-dev.sh'), 'utf8');
  assert.match(sh, /notifylast\) printf '\{"id":"%s","action":"notifylast"\}'/);
  assert.match(sh, /"action": "notifyclick", "last": True/);
  assert.match(sh, /"action": "notifyclick", "userInfo": info/);
  const syntax = spawnSync('/bin/zsh', ['-n', join(ROOT, 'tools/hs-dev.sh')], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});
