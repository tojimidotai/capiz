// Archive and Delete for the chats of Agents: what goes to Hermes (studio/chats.mjs) and what the chat core does afterwards (sidepanel.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { change, reasonOf, revisionOf } from '../../../../Capiz/Web/studio/chats.mjs';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const chat = { id: 'chat a/1', profile: 'bumble' };
function rest(snapshot) {
  const calls = [];
  return Object.assign(async (path, options) => { calls.push({ path, ...options }); return path.endsWith('/mutation-snapshot') ? snapshot : { ok: true }; }, { calls });
}

test('a delete names the chat, its agent and the revision it was meant for', async () => {
  const send = rest({ exists: true, runtime_revision: 0, runtime_generation: 3 });
  await change(chat, { remove: true }, await revisionOf(chat, send), send);
  const [read, write] = send.calls;
  assert.equal(read.path, '/api/sessions/chat%20a%2F1/mutation-snapshot');
  assert.equal(write.path, '/api/sessions/chat%20a%2F1');
  assert.equal(write.method, 'DELETE');
  assert.equal(write.profile, 'bumble');
  assert.equal(write.body, undefined);
  assert.equal(write.query.expected_revision, 0);
  assert.equal(write.query.expected_generation, 3);
  assert.ok(write.query.request_id);
});

test('archive and bring back change that one mark only', async () => {
  for (const archived of [true, false]) {
    const send = rest({ exists: true, runtime_revision: 7 });
    await change(chat, { archived }, await revisionOf(chat, send), send);
    const { request_id: id, ...body } = send.calls[1].body;
    assert.ok(id);
    assert.equal(send.calls[1].method, 'PATCH');
    assert.deepEqual(body, { archived, profile: 'bumble', expected_revision: 7 });
  }
});

test('no change starts without a revision, or for a chat that is gone', async () => {
  await assert.rejects(revisionOf(chat, rest({})), (error) => error.kind === 'unknown_method');
  await assert.rejects(revisionOf(chat, rest({ exists: false, runtime_revision: 0 })), (error) => reasonOf(error) === 'gone');
});

test('each refusal of Hermes has its own words', () => {
  const said = (detail) => reasonOf({ kind: 'conflict', detail: { detail } });
  assert.equal(said('session_busy'), 'busy');
  assert.equal(said('session_has_children'), 'children');
  assert.equal(said('revision_conflict'), 'changed');
  assert.equal(said('not_found'), 'denied');
  assert.equal(said('unknown_execution'), 'busy');
  assert.equal(said('something else'), '');
  assert.equal(reasonOf({ kind: 'timeout' }), 'late');
});

function core({ open = 'one', direct = false, busy = false, listed = 'bumble', local = true } = {}) {
  const log = [];
  const ctx = {
    settings: { sessionId: open, sessionModelBindings: { one: 1, two: 2 }, sessionModelOptionBindings: { one: 1 } },
    studioListedProfile: listed,
    availableSessions: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two', profile: 'desk' }],
    activeDashboardWsConnection: { wsStoredSessionId: open, wsSessionId: 'live-9' },
    studioParkedDrafts: new Map([['chat:bumble:one', { text: 'a' }], ['chat:bumble:two', { text: 'b' }], ['new:bumble', { text: 'c' }]]),
    studioStoredSessionSources: new Map([['one', 'local']]),
    els: { sessionMenuList: { querySelectorAll: () => [{ dataset: { sessionId: 'two', liveState: 'waiting' } }] } },
    studioNativeLocal: () => local, studioConversationKind: () => (direct ? 'direct' : 'regular'), studioBusy: () => busy,
    sessionDisplayName: (session) => session.title, studioActiveProfileName: () => 'bumble', studioLoadParkedDrafts() {},
    studioForgetKeptChats: (ids) => log.push(`forget ${[...ids]}`),
    studioSaveParkedDrafts: () => log.push('drafts'), setPackedBrowserSettings: async () => log.push('settings'), renderSessionMenu() {},
    loadSessions: async () => log.push('list'),
    beginHermesBrowserDraft: async () => { log.push('new'); ctx.settings = { ...ctx.settings, sessionId: 'draft' }; },
  };
  vm.runInContext(extractFunctions(readSidepanel(), ['studioChatInfo', 'studioIsOpenChat', 'studioChatGone']), vm.createContext(ctx));
  return { ctx, log };
}

test('the chat core says which chat may go, and whether its agent works', () => {
  const { ctx } = core({ busy: true });
  assert.deepEqual({ ...ctx.studioChatInfo('one') }, { id: 'one', title: 'One', profile: 'bumble', open: true, running: true });
  assert.deepEqual({ ...ctx.studioChatInfo('two') }, { id: 'two', title: 'Two', profile: 'desk', open: false, running: true });
  assert.equal(ctx.studioChatInfo('three'), null);
  assert.equal(core({ direct: true }).ctx.studioChatInfo('one'), null);
  assert.equal(core({ local: false }).ctx.studioChatInfo('one'), null, 'the chats of another machine');
  assert.equal(core({ listed: 'desk' }).ctx.studioChatInfo('one'), null, 'the list is still the one of the agent before');
});

test('a deleted open chat gives way to a new one and leaves nothing behind; the others stay as they are', async () => {
  const { ctx, log } = core();
  await ctx.studioChatGone(['one'], { deleted: true });
  assert.deepEqual(log, ['forget one', 'new', 'drafts', 'settings', 'list']);
  assert.deepEqual(Array.from(ctx.availableSessions, (session) => session.id), ['two']);
  assert.deepEqual({ ...ctx.settings.sessionModelBindings }, { two: 2 });
  assert.deepEqual([...ctx.studioParkedDrafts.keys()], ['chat:bumble:two', 'new:bumble']);
});

test('an archived chat keeps its unsent text, and one that is not open opens nothing', async () => {
  const { ctx, log } = core({ open: 'two' });
  await ctx.studioChatGone(['one']);
  assert.deepEqual(log, ['forget one', 'list']);
  assert.equal(ctx.studioParkedDrafts.size, 3);
});
