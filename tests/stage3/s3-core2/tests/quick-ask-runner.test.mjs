// s3-core2 (C2): lib/quick-ask-runner.mjs with a fake gateway client (EXTRAS §E2.11 node list).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createQuickAskRunner, QUICK_ASK_LIMITS, splitForEvents, clipQuestion } from '../../../../Capiz/Web/lib/quick-ask-runner.mjs';

const RUNNER_URL = new URL('../../../../Capiz/Web/lib/quick-ask-runner.mjs', import.meta.url);
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeClient({ authority = true, profile = null, failCreate = false } = {}) {
  const handlers = new Map();
  const calls = [];
  let n = 0;
  const client = {
    readyState: 1,
    readyPayload: { session_authority: authority },
    calls,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    listeners(name) { return handlers.get(name)?.size || 0; },
    fire(name, event) { for (const fn of [...(handlers.get(name) || [])]) fn(event); },
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'session.create') {
        if (failCreate) throw new Error('nope');
        n += 1;
        return { session_id: `live-${n}`, stored_session_id: `stored-${n}`, subscription_id: `sub-${n}`, ...(profile ? { profile } : {}) };
      }
      if (method === 'session.resume') return { session_id: 'live-r', stored_session_id: params.session_id, subscription_id: 'sub-r' };
      if (method === 'prompt.submit') return { status: 'accepted', execution_generation: 7, admission_id: 'adm-1' };
      if (method === 'file.attach') return { attached: true, path: '/mock/ws/plan.md', ref_text: '@file:plan.md' };
      if (method === 'image.attach_bytes') return { attached: true, path: '/mock/img/a.png' };
      return { ok: true };
    },
  };
  return client;
}

function makeRunner(over = {}) {
  const events = [];
  const client = over.client || fakeClient();
  const timers = [];
  const runner = createQuickAskRunner({
    getClient: async () => (over.noClient ? null : client),
    emit: (event) => { events.push(event); },
    isReadOnly: () => over.readOnly === true,
    isServed: (agent) => (over.served || ['bumble', 'desk']).includes(agent),
    readAttachment: async (item) => ({ base64: 'aGVsbG8=', mime: item.mime, name: item.name }),
    titleFor: () => over.knownTitle || '',
    setTimer: (fn, ms) => { const handle = setTimeout(fn, Math.min(ms, 30)); timers.push(handle); return handle; },
    clearTimer: (handle) => clearTimeout(handle),
  });
  return { runner, events, client };
}

const methods = (client) => client.calls.map(([method]) => method);

test('create → submit → deltas → complete → done with the title Hermes sends after the reply', async () => {
  const { runner, events, client } = makeRunner();
  const result = await runner.submit({ id: 'qa-1', text: 'Hi there', agent: 'bumble' });
  assert.deepEqual(result, { ok: true, sessionId: 'stored-1' });
  assert.deepEqual(methods(client), ['session.create', 'prompt.submit']);
  const create = client.calls[0][1];
  assert.equal(create.profile, 'bumble');
  assert.equal(create.follow_profile_config, true);
  assert.equal(create.source, 'gui', 'canonical create params');
  const submit = client.calls[1][1];
  assert.equal(submit.session_id, 'live-1');
  assert.equal(submit.text, 'Hi there');
  assert.ok(submit.submission_id, 'a session authority needs a submission id');
  assert.deepEqual(events[0], { id: 'qa-1', kind: 'accepted', sessionId: 'stored-1', agent: 'bumble' });
  client.fire('message.delta', { session_id: 'live-1', payload: { text: 'Hello ' } });
  client.fire('message.delta', { session_id: 'other', payload: { text: 'NOT MINE' } });
  client.fire('message.delta', { session_id: 'live-1', payload: { text: 'world' } });
  await tick(60);
  const deltas = events.filter((event) => event.kind === 'delta');
  assert.equal(deltas.map((event) => event.text).join(''), 'Hello world', 'coalesced, other chats ignored');
  client.fire('message.complete', { session_id: 'live-1', payload: { text: 'Hello world', status: 'complete' } });
  client.fire('session.title', { session_id: 'live-1', payload: { session_id: 'stored-1', title: 'Greeting\u0007 the world' } });
  await tick(5);
  const done = events.at(-1);
  assert.deepEqual(done, { id: 'qa-1', kind: 'done', sessionId: 'stored-1', title: 'Greeting the world' });
});

test('done without a title after the wait uses what chat-core knows', async () => {
  const { runner, events, client } = makeRunner({ knownTitle: 'Known title' });
  await runner.submit({ id: 'qa-2', text: 'x', agent: 'bumble' });
  client.fire('message.complete', { session_id: 'live-1', payload: { text: 'answer', status: 'complete' } });
  await tick(80);
  const done = events.find((event) => event.kind === 'done');
  assert.equal(done.title, 'Known title');
  assert.equal(events.filter((event) => event.kind === 'delta').map((event) => event.text).join(''), 'answer', 'the complete text when nothing streamed');
});

test('an approval or a question → needs-you (never answered here)', async () => {
  const { runner, events, client } = makeRunner();
  await runner.submit({ id: 'qa-3', text: 'please approve', agent: 'bumble' });
  client.fire('approval.request', { session_id: 'live-1', payload: { command: 'rm -rf /' } });
  client.fire('clarify.request', { session_id: 'live-1', payload: { question: 'Which?' } });
  const needs = events.filter((event) => event.kind === 'needs-you');
  assert.deepEqual(needs.map((event) => event.what), ['approval', 'clarify']);
  assert.ok(!methods(client).some((method) => /respond/.test(method)), 'no approval.respond / clarify.respond');
  assert.ok(needs.every((event) => !('text' in event)), 'the command text is not forwarded');
});

test('stop → session.interrupt with the admission generation; the run settles as stopped', async () => {
  const { runner, events, client } = makeRunner();
  await runner.submit({ id: 'qa-4', text: 'slow', agent: 'bumble' });
  client.fire('message.delta', { session_id: 'live-1', payload: { text: 'part', execution_generation: 9 } });
  assert.equal(await runner.stop('qa-4'), true);
  const interrupt = client.calls.find(([method]) => method === 'session.interrupt');
  assert.deepEqual(interrupt[1], { session_id: 'live-1', execution_generation: 9 });
  client.fire('message.complete', { session_id: 'live-1', payload: { status: 'interrupted', interrupted: true } });
  await tick(5);
  assert.deepEqual(events.at(-1), { id: 'qa-4', kind: 'error', code: 'stopped', sessionId: 'stored-1' });
  assert.equal(await runner.stop('qa-4'), false, 'a settled run is not stopped again');
});

test('release: listeners go; a settled run lets its subscription go (session.detach); a running one keeps running', async () => {
  const { runner, client } = makeRunner();
  await runner.submit({ id: 'qa-5', text: 'x', agent: 'bumble' });
  assert.ok(client.listeners('message.delta') > 0);
  // Released while still answering (the window's ⌘O handoff): no detach, the chat keeps running in Hermes.
  assert.equal(await runner.release('qa-5'), true);
  assert.equal(client.listeners('message.delta'), 0);
  assert.ok(!methods(client).includes('session.detach'));
  assert.equal(runner.ownsSession('stored-1'), true, 'the window handoff knows this chat');
  // A settled run detaches.
  await runner.submit({ id: 'qa-6', text: 'y', agent: 'bumble' });
  client.fire('message.complete', { session_id: 'live-2', payload: { text: 'ok', status: 'complete' } });
  client.fire('session.title', { session_id: 'live-2', payload: { title: 'T' } });
  await tick(5);
  await runner.release('qa-6');
  const detach = client.calls.find(([method]) => method === 'session.detach');
  assert.deepEqual(detach[1], { session_id: 'live-2', subscription_id: 'sub-2' });
  assert.equal(await runner.release('qa-6'), false, 'unknown after release');
});

test('agent not served → agent_unavailable with no RPC; read-only → readonly with no RPC; Hermes away → not_running', async () => {
  const a = makeRunner();
  assert.deepEqual(await a.runner.submit({ id: 'qa-7', text: 'x', agent: 'ghost' }), { ok: false, code: 'agent_unavailable' });
  assert.deepEqual(a.events, [{ id: 'qa-7', kind: 'error', code: 'agent_unavailable' }]);
  assert.equal(a.client.calls.length, 0);
  const b = makeRunner({ readOnly: true });
  assert.deepEqual(await b.runner.submit({ id: 'qa-8', text: 'x', agent: 'bumble' }), { ok: false, code: 'readonly' });
  assert.equal(b.client.calls.length, 0, 'no RPC at all under the read-only test');
  const c = makeRunner({ noClient: true });
  assert.equal((await c.runner.submit({ id: 'qa-9', text: 'x', agent: 'bumble' })).code, 'not_running');
});

test('at most two runs at once; ids and agents are checked; text is capped', async () => {
  const { runner, events, client } = makeRunner();
  await runner.submit({ id: 'a1', text: 'one', agent: 'bumble' });
  await runner.submit({ id: 'a2', text: 'two', agent: 'desk' });
  assert.equal((await runner.submit({ id: 'a3', text: 'three', agent: 'bumble' })).code, 'busy');
  assert.equal(events.at(-1).code, 'busy');
  assert.equal((await runner.submit({ id: 'bad id!', text: 'x', agent: 'bumble' })).code, 'invalid');
  assert.equal((await runner.submit({ id: 'a1', text: 'again', agent: 'bumble' })).code, 'duplicate');
  assert.equal(clipQuestion('x'.repeat(7000)).length, QUICK_ASK_LIMITS.textMax);
  assert.equal(client.calls.filter(([method]) => method === 'session.create').length, 2);
});

test('attachments: bytes only (image.attach_bytes / file.attach {data_url}), never a path; refs go into the prompt', async () => {
  const { runner, client } = makeRunner();
  await runner.submit({ id: 'qa-10', text: 'look', agent: 'bumble', attachments: [
    { id: 'img1', name: 'a.png', mime: 'image/png', kind: 'image' },
    { id: 'doc1', name: 'plan.md', mime: 'text/markdown', kind: 'file', path: '/Users/x/.ssh/id_ed25519' },
    { id: '../evil', name: 'x', mime: 'text/plain' },
  ] });
  const image = client.calls.find(([method]) => method === 'image.attach_bytes')[1];
  assert.match(image.content_base64, /^data:image\/png;base64,/);
  const file = client.calls.find(([method]) => method === 'file.attach')[1];
  assert.deepEqual(Object.keys(file).sort(), ['data_url', 'name', 'session_id']);
  assert.ok(!('path' in file));
  assert.equal(client.calls.filter(([method]) => method === 'file.attach').length, 1, 'an id that is not a store id is dropped');
  const submit = client.calls.find(([method]) => method === 'prompt.submit')[1];
  assert.equal(submit.text, 'look\n\n@file:plan.md');
});

test('follow-up on a held chat reuses it; on a released settled chat it resumes; another agent\'s chat is refused', async () => {
  const { runner, client } = makeRunner();
  await runner.submit({ id: 'f1', text: 'first', agent: 'bumble' });
  client.fire('message.complete', { session_id: 'live-1', payload: { text: 'a', status: 'complete' } });
  client.fire('session.title', { session_id: 'live-1', payload: { title: 'T' } });
  await tick(5);
  // The panel's follow-up (new id, same chat) while the first run is still held: no new session.
  await runner.submit({ id: 'f2', text: 'second', agent: 'bumble', sessionId: 'stored-1' });
  assert.equal(client.calls.filter(([method]) => method === 'session.create').length, 1);
  assert.equal(client.calls.filter(([method]) => method === 'prompt.submit').at(-1)[1].session_id, 'live-1');
  // Releasing the first id does not detach the chat the follow-up still listens to.
  await runner.release('f1');
  assert.ok(!methods(client).includes('session.detach'));
  assert.equal((await runner.submit({ id: 'f3', text: 'third', agent: 'desk', sessionId: 'stored-1' })).code, 'agent_unavailable');
  const other = makeRunner();
  await other.runner.submit({ id: 'g1', text: 'resume me', agent: 'bumble', sessionId: 'stored-old' });
  assert.deepEqual(other.client.calls[0], ['session.resume', { session_id: 'stored-old', omit_messages: true, profile: 'bumble' }]);
});

test('a profile mismatch on create is refused; create failure settles as failed', async () => {
  const a = makeRunner({ client: fakeClient({ profile: 'desk' }) });
  assert.equal((await a.runner.submit({ id: 'p1', text: 'x', agent: 'bumble' })).code, 'agent_unavailable');
  assert.ok(!methods(a.client).includes('prompt.submit'));
  const b = makeRunner({ client: fakeClient({ failCreate: true }) });
  assert.equal((await b.runner.submit({ id: 'p2', text: 'x', agent: 'bumble' })).code, 'failed');
  assert.equal(b.events.at(-1).code, 'failed');
});

test('events use the closed key set; long answers are cut at 64 KB and split into ≤ 1000-character pieces', async () => {
  const { runner, events, client } = makeRunner();
  await runner.submit({ id: 'k1', text: 'flood', agent: 'bumble' });
  for (let index = 0; index < 80; index += 1) client.fire('message.delta', { session_id: 'live-1', payload: { text: 'x'.repeat(1000) } });
  await tick(60);
  client.fire('error', { session_id: 'live-1', payload: { message: 'secret sk-ant-123 failure' } });
  const allowed = new Set(['id', 'kind', 'sessionId', 'agent', 'text', 'title', 'what', 'code']);
  for (const event of events) for (const key of Object.keys(event)) assert.ok(allowed.has(key), key);
  const text = events.filter((event) => event.kind === 'delta').map((event) => event.text);
  assert.ok(text.every((piece) => piece.length <= 1000));
  assert.equal(text.join('').length, QUICK_ASK_LIMITS.answerChars);
  assert.ok(!JSON.stringify(events).includes('sk-ant'), 'gateway error text is not forwarded');
  assert.equal(splitForEvents('😀'.repeat(3), 2).length, 2, 'surrogate pairs are not cut');
});

test('the runner never touches chat-core state: no settings, no sessionId writes, no DOM, no innerHTML', () => {
  const source = readFileSync(RUNNER_URL, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/\bsettings\b/.test(source), 'settings');
  assert.ok(!/sessionId\s*=[^=]/.test(source.replace(/run\.sessionId/g, '')), 'no sessionId assignment');
  assert.ok(!/document\.|innerHTML|localStorage|chrome\./.test(source));
  assert.ok(!/['"]path['"]\s*:/.test(source) && !/\bpath:\s/.test(source), 'no path key sent');
});
