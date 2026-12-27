// fix2: recheck-1 (the open chat continues after its agent is renamed) and recheck-6 (the chat list's empty line in
// Capiz's words). The real chat-core functions run in a vm sandbox (as f0c/steerfix do); the real gateway client's
// session→agent map is tested with a stub native bridge.
// Run: node --test tests/stage2/fix2/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const SRC = readSidepanel();
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---------- recheck-1: chat-core follows a rename ----------

const FUNCS = ['studioRebindRenamedProfileSessions', 'studioRenameActiveProfile', 'studioSessionMenuEmptyText', 'studioText'];
const CODE = `
let settings = { activeProfile: 'bumble', botModeSelectedProfile: '' };
let availableProfiles = [{ name: 'default' }, { name: 'bumble' }];
let availableSessions = [];
let liveDiscoveredSessions = [];
let profileWsConnection = null;
let activeDashboardWsConnection = null;
let remoteWsConnection = null;
let activeGroupProjection = null;
${extractFunctions(SRC, FUNCS)}
globalThis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox({ engaged = false } = {}) {
  const log = { saved: 0, rendered: 0, noted: 0 };
  const ctx = {
    Object, Array, String, Number, Boolean, Set, Map, Promise, JSON, console,
    IS_CAPIZ: true,
    globalThis: null,
    Capiz: { gateway: { activeProfile: 'bumble', profiles: ['bumble', 'default'] } },
    setPackedBrowserSettings: async () => { log.saved += 1; },
    renderProfiles: () => { log.rendered += 1; },
    studioNoteActiveProfile: () => { log.noted += 1; },
    isBotModeEngaged: () => engaged,
    t: (key) => key, // no translation table: studioText falls back to the English in code
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log };
}

function fakeClient(map) {
  return {
    map: new Map(Object.entries(map)),
    renameSessionProfile(from, to) {
      let n = 0;
      for (const [id, name] of this.map) if (name === from) { this.map.set(id, to); n += 1; }
      return n;
    },
  };
}

test('recheck-1: renaming the chat agent keeps the open chat (stored id) and drops only its live id', async () => {
  const { api, ctx, log } = sandbox();
  const client = fakeClient({ live_1: 'bumble', '20261221_1': 'bumble', other: 'default' });
  const connection = { client, profile: 'bumble', wsSessionId: 'live_1', wsStoredSessionId: '20261221_1' };
  api.set('profileWsConnection', connection);
  api.set('activeDashboardWsConnection', connection);
  api.set('availableSessions', [{ id: '20261221_1', profile: 'bumble' }, { id: 'x', profile: 'default' }]);
  assert.equal(await api.studioRenameActiveProfile('bumble', 'jeeves'), true);
  // The connection now names the new agent, so ensureRemoteWsSession keeps the stored id (no session.create)…
  assert.equal(connection.profile, 'jeeves');
  assert.equal(connection.wsStoredSessionId, '20261221_1', 'the stored chat stays bound');
  // …and resumes it (1.0.7 retired the old name's authority: the live id is gone).
  assert.equal(connection.wsSessionId, '');
  assert.deepEqual(Object.fromEntries(client.map), { live_1: 'jeeves', '20261221_1': 'jeeves', other: 'default' });
  assert.deepEqual(plain(api.get('availableSessions')), [{ id: '20261221_1', profile: 'jeeves' }, { id: 'x', profile: 'default' }]);
  assert.equal(api.get('settings').activeProfile, 'jeeves');
  assert.equal(ctx.Capiz.gateway.activeProfile, 'jeeves');
  assert.deepEqual(plain(ctx.Capiz.gateway.profiles), ['jeeves', 'default']);
  assert.ok(log.saved >= 1 && log.noted === 1);
});

test('recheck-1: renaming another agent rebinds its chats but leaves the chat agent and the open chat alone', async () => {
  const { api } = sandbox();
  const client = fakeClient({ live_1: 'bumble', s_temp: 'temp' });
  const connection = { client, profile: 'bumble', wsSessionId: 'live_1', wsStoredSessionId: 's_b' };
  api.set('profileWsConnection', connection);
  api.set('availableSessions', [{ id: 's_temp', profile: 'temp' }]);
  api.set('liveDiscoveredSessions', [{ id: 's_temp2', profile: 'temp' }]);
  await api.studioRenameActiveProfile('temp', 'temp2');
  assert.equal(connection.profile, 'bumble');
  assert.equal(connection.wsSessionId, 'live_1', 'the open chat of another agent keeps its live id');
  assert.deepEqual(Object.fromEntries(client.map), { live_1: 'bumble', s_temp: 'temp2' });
  assert.equal(api.get('availableSessions')[0].profile, 'temp2');
  assert.equal(api.get('liveDiscoveredSessions')[0].profile, 'temp2');
  assert.equal(api.get('settings').activeProfile, 'bumble');
});

test('recheck-1: ensureRemoteWsSession resumes the stored chat when the connection names the active agent (source)', () => {
  const body = extractFunctions(SRC, ['ensureRemoteWsSession']);
  // The only path that forgets the stored id is a connection minted under another agent.
  assert.match(body, /if \(connection\.wsSessionId && connection\.profile !== desiredProfile\) \{\s*connection\.wsSessionId = '';\s*connection\.wsStoredSessionId = '';/);
  assert.match(body, /remoteStoredSessionIdForGateway\(settings\.remoteDashboardSession, connection\.baseUrl\)/);
  // A rename keeps settings.remoteDashboardSession (no profile in it) and the connection's stored id.
  const rebind = extractFunctions(SRC, ['studioRebindRenamedProfileSessions']);
  assert.doesNotMatch(rebind, /wsStoredSessionId\s*=|remoteDashboardSession/);
});

test('recheck-1: the Agents page tells the chat about every rename (not only the chat agent)', () => {
  const actions = readFileSync(join(WEB, 'studio/pages/agents/actions.mjs'), 'utf8');
  const finish = actions.slice(actions.indexOf('function finishRename('), actions.indexOf('async function rename('));
  assert.match(finish, /ctx\.app\.renameActiveProfile\?\.\(from, to\)/);
  assert.doesNotMatch(finish, /wasChatAgent/);
});

// The real client: session→agent map and the replay marks saved with it.
globalThis.HSNative = { call: async () => ({ ok: false }) };
const ws = await import(pathToFileURL(join(WEB, 'lib/gateway-ws.mjs')).href);

test('recheck-1: client.renameSessionProfile moves every chat filed under the old name and re-saves the replay marks', () => {
  const saves = [];
  const replayStore = {
    load: () => ({ epoch: 'ep1', watermarks: { s1: 4, s2: 2, s3: 1 }, profiles: { s1: 'bumble', s2: 'default', s3: 'bumble' } }),
    save: (state) => saves.push(JSON.parse(JSON.stringify(state))),
  };
  const client = ws.createGatewayClient({ WebSocketImpl: class {}, replayStore });
  assert.equal(client.sessionProfileFor('s1'), 'bumble');
  client.noteSessionProfile('live_x', 'bumble');
  assert.equal(client.renameSessionProfile('bumble', 'jeeves'), 3);
  assert.equal(client.sessionProfileFor('s1'), 'jeeves');
  assert.equal(client.sessionProfileFor('s3'), 'jeeves');
  assert.equal(client.sessionProfileFor('live_x'), 'jeeves');
  assert.equal(client.sessionProfileFor('s2'), 'default');
  assert.deepEqual(saves.at(-1).profiles, { s1: 'jeeves', s2: 'default', s3: 'jeeves' });
  assert.equal(client.renameSessionProfile('nobody', 'x'), 0);
  assert.equal(client.renameSessionProfile('', 'x'), 0);
  assert.equal(client.renameSessionProfile('jeeves', 'jeeves'), 0);
});

// ---------- recheck-6: the chat list's empty line ----------

test('recheck-6: Capiz says chats, and Bot Mode says what its list holds', () => {
  const normal = sandbox();
  assert.equal(normal.api.studioSessionMenuEmptyText(true), 'No chats found');
  assert.equal(normal.api.studioSessionMenuEmptyText(false), 'No chats yet');
  const bot = sandbox({ engaged: true });
  assert.equal(bot.api.studioSessionMenuEmptyText(false), 'Bot Mode has one chat per agent. Your other chats are under Regular chats.');
  bot.api.set('activeGroupProjection', { id: 'room' });
  assert.equal(bot.api.studioSessionMenuEmptyText(true), 'No threads found');
  assert.equal(bot.api.studioSessionMenuEmptyText(false), 'This group chat has no threads yet');
});

test('recheck-6: the list uses the Capiz text (the extension keeps its own) and en.mjs has every key', async () => {
  const body = extractFunctions(SRC, ['renderSessionMenuNow']);
  assert.match(body, /IS_CAPIZ \? studioSessionMenuEmptyText\(searching\) : translateUiText\('No sessions found'\)/);
  const en = (await import(pathToFileURL(join(WEB, 'lib/locales/en.mjs')).href)).default;
  for (const [key, text] of [['studio.chat.noChatsFound', 'No chats found'], ['studio.chat.noChatsYet', 'No chats yet'],
    ['studio.chat.noThreadsFound', 'No threads found'], ['studio.chat.noThreadsYet', 'This group chat has no threads yet'],
    ['studio.chat.botModeListEmpty', 'Bot Mode has one chat per agent. Your other chats are under Regular chats.']]) {
    assert.equal(en[key], text, key);
  }
  assert.equal(en['ui.no.sessions.found'], 'No sessions found', 'the extension string is untouched');
});
