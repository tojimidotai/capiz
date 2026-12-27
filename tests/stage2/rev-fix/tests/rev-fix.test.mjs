// rev-fix: node tests for the review fixes that have a pure part (the DOM parts are checked in the app, see NOTES.md).
// Run: node --test tests/stage2/rev-fix/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
// A window-like event target before api.mjs loads (it registers its hs:* listeners at import, like in the app).
if (typeof globalThis.addEventListener !== 'function') {
  const target = new EventTarget();
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  globalThis.dispatchEvent = target.dispatchEvent.bind(target);
}
const mod = (rel) => import(pathToFileURL(join(WEB, rel)).href);

const restart = await mod('lib/gateway-restart.mjs');
const sleep = () => Promise.resolve();
const status = (state, bootId, running = true) => ({ ok: true, json: async () => ({ gateway_running: running, gateway_state: state, memory: { boot_id: bootId } }) });

// ---------- rev-live-1: a restarted gateway that comes back "degraded" (a parked chat app) is back ----------

test('rev-live-1: running and degraded are serving states; starting/draining/stopped/startup_failed are not', () => {
  assert.deepEqual([...restart.SERVING_GATEWAY_STATES], ['running', 'degraded']);
  assert.equal(restart.gatewayIsRunning({ gateway_running: true, gateway_state: 'degraded' }), true);
  assert.equal(restart.gatewayIsRunning({ gateway_running: true, gateway_state: 'running' }), true);
  assert.equal(restart.gatewayIsRunning({ gateway_running: true }), true, 'no state = running (older gateways)');
  for (const state of ['starting', 'draining', 'stopped', 'startup_failed']) {
    assert.equal(restart.gatewayIsRunning({ gateway_running: true, gateway_state: state }), false, state);
  }
  assert.equal(restart.gatewayIsRunning({ gateway_running: false, gateway_state: 'degraded' }), false);
});

test('rev-live-1: the wait confirms a restart that comes back degraded (with and without a before boot id)', async () => {
  for (const before of ['old', '']) {
    let calls = 0;
    const fetchFn = async () => {
      calls += 1;
      if (calls <= 2) return status('running', 'old');
      if (calls <= 4) throw new Error('connection refused'); // the restart gap
      return status('degraded', 'new');
    };
    const result = await restart.waitForGatewayReturn({ baseUrl: 'http://127.0.0.1:1', beforeBootId: before, fetchFn, waitMs: 5000, pollMs: 1, sleep });
    assert.deepEqual(result, { ok: true, bootId: 'new' }, `before=${before || '(none)'}`);
  }
});

test('rev-live-1: a new process that is still starting or draining is not back yet', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; return calls < 3 ? status('starting', 'new') : status('draining', 'new'); };
  const result = await restart.waitForGatewayReturn({ baseUrl: 'http://127.0.0.1:1', beforeBootId: 'old', fetchFn, waitMs: 1000, pollMs: 1, sleep: () => new Promise((r) => setTimeout(r, 20)) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'timeout');
});

// ---------- rev-live-3: the "before" boot id comes from the same unscoped status the wait polls ----------

test('rev-live-3: readGatewayBootId reads the unscoped /api/status (no ?profile=) and answers its memory.boot_id', async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return status('running', 'launch-boot'); };
  const id = await restart.readGatewayBootId({ baseUrl: 'http://127.0.0.1:2/', fetchFn });
  assert.equal(id, 'launch-boot');
  assert.deepEqual(urls, ['http://127.0.0.1:2/api/status']);
  assert.equal(await restart.readGatewayBootId({ baseUrl: '', fetchFn }), '', 'no listener → ""');
  assert.equal(await restart.readGatewayBootId({ baseUrl: 'http://127.0.0.1:2', fetchFn: async () => { throw new Error('down'); } }), '');
});

test('rev-live-3: with the launch boot id as "before", an unchanged gateway is not reported back (the stale-sibling bug)', async () => {
  const fetchFn = async () => status('running', 'launch-boot');
  const before = await restart.readGatewayBootId({ baseUrl: 'http://127.0.0.1:2', fetchFn });
  const fixed = await restart.waitForGatewayReturn({ baseUrl: 'http://127.0.0.1:2', beforeBootId: before, fetchFn, waitMs: 1000, pollMs: 1, sleep: () => new Promise((r) => setTimeout(r, 20)) });
  assert.equal(fixed.ok, false, 'no false success');
  // What the old code did: a sibling's stale sentinel as "before" made the first poll look like a new process.
  const buggy = await restart.waitForGatewayReturn({ baseUrl: 'http://127.0.0.1:2', beforeBootId: 'stale-sibling-sentinel', fetchFn, waitMs: 1000, pollMs: 1, sleep });
  assert.equal(buggy.ok, true, 'documents the defect the fix avoids');
});

test('rev-live-3: System and Messaging take the restart "before" from the unscoped read (source check)', async () => {
  const { readFileSync } = await import('node:fs');
  const sys = readFileSync(join(WEB, 'studio/pages/system/restart.mjs'), 'utf8');
  const msg = readFileSync(join(WEB, 'studio/pages/connections/messaging.mjs'), 'utf8');
  assert.match(sys, /const before = await gatewayBootId\(\);/);
  assert.match(sys, /waitForReturn\(before, \{/);
  assert.doesNotMatch(sys, /waitForReturn\(plan\.bootId/);
  assert.match(msg, /bootId: status && !ctx\.readOnly \? await gatewayBootId\(\) : ''/);
});

// ---------- rev-web-2: page scopes follow the agents Hermes serves ----------

function withGateway(profiles, chatAgent, fn) {
  const savedStudio = globalThis.Capiz;
  const savedApp = Object.getOwnPropertyDescriptor(globalThis, '__hsApp');
  globalThis.Capiz = { gateway: { listener: 'http://127.0.0.1:3', profiles, activeProfile: '' } };
  Object.defineProperty(globalThis, '__hsApp', { value: { getState: () => ({ profile: chatAgent }) }, configurable: true, writable: true });
  try { return fn(); } finally {
    globalThis.Capiz = savedStudio;
    if (savedApp) Object.defineProperty(globalThis, '__hsApp', savedApp); else delete globalThis.__hsApp;
  }
}

const api = await mod('studio/api.mjs');

test('rev-web-2: servedScopeFor keeps served names, all, and anything while the served list is unknown', () => {
  withGateway(['default', 'bumble'], 'bumble', () => {
    assert.equal(api.servedScopeFor('bumble'), 'bumble');
    assert.equal(api.servedScopeFor('default'), 'default');
    assert.equal(api.servedScopeFor('all'), 'all');
  });
  withGateway([], 'bumble', () => {
    assert.equal(api.servedScopeFor('temp'), 'temp', 'identify not known yet: nothing is "missing"');
  });
});

test('rev-web-2: a deleted agent moves to the chat\'s agent (else default); a renamed one to its new name', () => {
  withGateway(['default', 'bumble'], 'bumble', () => {
    assert.equal(api.servedScopeFor('temp'), 'bumble', 'deleted → the chat agent');
  });
  withGateway(['default', 'bumble'], 'temp', () => {
    assert.equal(api.servedScopeFor('temp'), 'default', 'the chat agent is gone too → default');
  });
  api.noteProfileRenamed('rf-old', 'rf-new');
  withGateway(['default', 'rf-old'], 'default', () => {
    assert.equal(api.servedScopeFor('rf-new'), 'rf-new', 'a name just renamed to is not "missing" while Hermes starts serving it');
    assert.equal(api.servedScopeFor('rf-old'), 'rf-old', 'still served under the old name');
  });
  withGateway(['default', 'rf-new'], 'default', () => {
    assert.equal(api.servedScopeFor('rf-old'), 'rf-new', 'old name gone → the new name');
  });
  api.noteProfileRenamed('rf-new', 'rf-newer');
  withGateway(['default', 'rf-newer'], 'default', () => {
    assert.equal(api.servedScopeFor('rf-old'), 'rf-newer', 'a → b, then b → c');
  });
});

test('rev-web-2: scope.reconcile() moves the shared scope and fires onChange once', () => {
  withGateway(['default', 'bumble', 'temp'], 'bumble', () => {
    api.scope.set('temp');
    assert.equal(api.scope.get(), 'temp');
  });
  const changes = [];
  const off = api.scope.onChange((next, previous) => changes.push([previous, next]));
  withGateway(['default', 'bumble'], 'bumble', () => {
    assert.equal(api.scope.reconcile(), 'bumble');
    assert.equal(api.scope.reconcile(), 'bumble');
  });
  off();
  assert.deepEqual(changes, [['temp', 'bumble']]);
});

test('rev-web-2: an hs:gateway-rediscovered event with profilesChanged reconciles the shared scope', () => {
  withGateway(['default', 'bumble', 'gone'], 'bumble', () => { api.scope.set('gone'); });
  withGateway(['default', 'bumble'], 'bumble', () => {
    globalThis.dispatchEvent?.(new CustomEvent('hs:gateway-rediscovered', { detail: { profilesChanged: false } }));
    assert.equal(api.scope.get(), 'gone', 'no profilesChanged: untouched');
    globalThis.dispatchEvent?.(new CustomEvent('hs:gateway-rediscovered', { detail: { profilesChanged: true } }));
    assert.equal(api.scope.get(), 'bumble');
  });
});

// ---------- rev-ux-6: Capiz vocabulary for chat sources ----------

test('rev-ux-6: routine chats are "Routines", API-server chats "API server" in Capiz (the extension keeps its labels)', async () => {
  const own = await mod('lib/session-ownership.mjs');
  assert.equal(own.knownSessionSourceLabel('cron', { native: true }), 'Routines');
  assert.equal(own.knownSessionSourceLabel('api_server', { native: true }), 'API server');
  assert.equal(own.knownSessionSourceLabel('api', { native: true }), 'API server');
  assert.equal(own.knownSessionSourceLabel('cron', { native: false }), 'Cron');
  assert.equal(own.knownSessionSourceLabel('telegram', { native: true }), 'Telegram');
  assert.equal(own.foreignSessionSourceLabel({ source: 'cron' }, { native: true }), 'a routine');
  assert.equal(own.foreignSessionSourceLabel({ source: 'api_server' }, { native: true }), 'an app using the API server');
});

// ---------- rev-ux-9: one name per model ----------

test('rev-ux-9: fmt.modelName is the composer chip\'s friendly name; "" for none', async () => {
  const fmt = await mod('studio/format.mjs');
  const friendly = await mod('lib/model-friendly-name.mjs');
  assert.equal(fmt.modelName(''), '');
  assert.equal(fmt.modelName(null), '');
  for (const id of ['claude-haiku-4-5', 'claude-sonnet-4-5', 'gpt-5', 'qwen3-8b-Q4_K_M']) {
    assert.equal(fmt.modelName(id), friendly.friendlyModelName(id));
    assert.notEqual(fmt.modelName(id), '');
  }
  assert.match(fmt.modelName('claude-haiku-4-5'), /Haiku 4\.5/);
});

// ---------- rev-ux-1: Open Bot Mode is off (with the reason) while Bot Mode is off ----------

function cardKit() {
  const node = () => ({ classList: { add() {} }, textContent: '', append() {} });
  const toggles = [];
  const buttons = [];
  return {
    toggles,
    buttons,
    kit: {
      h: () => node(),
      toggle(opts) { const handle = { opts, value: opts.checked, set(v) { handle.value = v; } }; toggles.push(handle); return handle; },
      button(opts) { const handle = { opts, state: {}, el: node(), set(partial) { Object.assign(handle.state, partial); } }; buttons.push(handle); return handle; },
      row: () => ({ el: node() }),
      insetGroup: () => ({ el: node() }),
    },
  };
}

test('rev-ux-1: Open Bot Mode is disabled with the reason while Bot Mode is off, enabled once it is on', async () => {
  const target = new EventTarget();
  const saved = { add: globalThis.addEventListener, remove: globalThis.removeEventListener };
  globalThis.addEventListener = target.addEventListener.bind(target);
  globalThis.removeEventListener = target.removeEventListener.bind(target);
  try {
    const { createBotModeCard } = await mod('studio/pages/agents/botmode.mjs');
    let botMode = false;
    const { kit, toggles, buttons } = cardKit();
    const ctx = { kit, toast() {}, app: { getState: () => ({ botMode }), setBotMode: async (on) => { botMode = on; return { ok: true, enabled: on }; }, openSettings() {}, openAgents: () => 'deck' } };
    const card = createBotModeCard({ ctx, t: (k) => k });
    const open = buttons[0];
    assert.equal(open.state.disabled, true);
    assert.equal(open.state.disabledReason, 'botModeOpenOff');
    await toggles[0].opts.onChange(true);
    assert.equal(open.state.disabled, false);
    assert.equal(open.state.disabledReason, '');
    card.dispose();
  } finally {
    globalThis.addEventListener = saved.add;
    globalThis.removeEventListener = saved.remove;
  }
});

test('rev-ux-1/8: copy no longer points at a toolbar button; sheet-opening primaries have an ellipsis', async () => {
  const agents = (await mod('studio/pages/agents/strings.mjs')).default;
  for (const key of ['botModeText', 'botModeOnNote', 'botModeOffOpenedDetail']) assert.doesNotMatch(agents[key], /toolbar/i, key);
  assert.equal(agents.newAgent, 'New agent…');
  assert.equal((await mod('studio/pages/routines/strings.mjs')).default.newRoutine, 'New routine…');
  assert.equal((await mod('studio/pages/kanban/strings.mjs')).default.newCard, 'New card…');
  assert.equal((await mod('studio/pages/inbox/strings.mjs')).default.searchPlaceholder, 'Search inbox');
  assert.equal((await mod('studio/pages/connections/strings.mjs')).default.categoryAll, 'All');
  assert.equal((await mod('studio/pages/skills/strings.mjs')).default.categoryAll, 'All');
});

// ---------- rev-ux-7: System and Local models are machine-wide pages ----------

test('rev-ux-7: System and Local models declare scope "machine" (header says On this Mac)', async () => {
  const { readFileSync } = await import('node:fs');
  for (const rel of ['studio/pages/system/index.mjs', 'studio/pages/local-models/index.mjs']) {
    const src = readFileSync(join(WEB, rel), 'utf8');
    assert.match(src, /scope: 'machine',/, rel);
  }
});

// ---------- rev-ux-3: the deck's New agent goes to Agents; any create from the deck sends no_alias ----------

test('rev-ux-3: deck New agent opens Agents\' create sheet; the deck\'s profiles.create sends no_alias:true in Capiz', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(join(WEB, 'sidepanel.js'), 'utf8');
  assert.match(src, /studioGoToPage\('agents', \{ params: \{ create: \{\} \} \}\)/);
  assert.match(src, /\.\.\.\(IS_CAPIZ \? \{ no_alias: true \} : \{\}\),/);
  const en = (await mod('lib/locales/en.mjs')).default;
  assert.equal(en['bot_mode.new_agent'], 'New agent…');
});

// ---------- rev-guard-2: the CSP covers styles, fonts and the default ----------

test('rev-guard-2: sidepanel.html CSP has default-src, style-src, font-src, form-action and base-uri', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(join(WEB, 'sidepanel.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] || '';
  // Security round (sec-fix): tightened: fonts without data:, base-uri 'none', no objects, frames or workers.
  for (const part of ["default-src 'self';", "style-src 'self' 'unsafe-inline';", "font-src 'self';", "form-action 'none';", "base-uri 'none';", "connect-src 'self' blob: data:;",
    "object-src 'none';", "frame-src 'none';", "worker-src 'none';", "child-src 'none';"]) {
    assert.ok(csp.includes(part), part);
  }
  assert.doesNotMatch(csp, /(style|font|default)-src[^;]*(https?:|\*)/);
});

test('rev-web-2: a scope already on a renamed agent\'s new name reloads once when Hermes starts serving it', () => {
  api.noteProfileRenamed('rf2-old', 'rf2-new');
  const calls = [];
  withGateway(['default', 'rf2-old'], 'default', () => { api.scope.set('rf2-new'); });
  const off = api.scope.onChange((next, previous) => calls.push([previous, next]));
  withGateway(['default', 'rf2-old'], 'default', () => { api.scope.reconcile(); });
  assert.deepEqual(calls, [], 'not served yet: nothing to reload');
  withGateway(['default', 'rf2-new'], 'default', () => { api.scope.reconcile(); api.scope.reconcile(); });
  off();
  assert.deepEqual(calls, [['rf2-new', 'rf2-new']], 'one reload once it is served');
});
