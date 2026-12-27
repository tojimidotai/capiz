// s3-core2-fix: C2S-1. A quick-ask follow-up on the chat the window holds must not cut the window off from that
// chat's live events. The fake gateway below follows Hermes' SessionAuthority (gateway/session_authority.py): one
// actor (connection) gets the same subscription id on every attach, and session.detach drops the whole connection
// from the chat's event fan-out.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createQuickAskRunner } from '../../../../Capiz/Web/lib/quick-ask-runner.mjs';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** One connection to a fake Hermes. `server.attach(id)` is the window's own resume on the same connection. */
function fakeHermes() {
  const handlers = new Map();
  const sessions = new Map(); // storedId -> { live, subscribers: Map(sub -> 'conn'), fanout: Set }
  const calls = [];
  let subs = 0;
  const session = (id) => {
    const stored = String(id).replace(/^live-/, 'stored-');
    if (!sessions.has(stored)) sessions.set(stored, { live: stored.replace(/^stored-/, 'live-'), subscribers: new Map(), fanout: new Set() });
    return { stored, entry: sessions.get(stored) };
  };
  const attach = (id) => {
    const { stored, entry } = session(id);
    const sub = [...entry.subscribers.entries()].find(([, member]) => member === 'conn')?.[0] || `sub-${++subs}`;
    entry.subscribers.set(sub, 'conn');
    entry.fanout.add('conn');
    return { session_id: entry.live, stored_session_id: stored, subscription_id: sub };
  };
  const client = {
    readyState: 1,
    readyPayload: { session_authority: true },
    calls,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return () => handlers.get(name).delete(fn);
    },
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'session.resume') return attach(params.session_id);
      if (method === 'session.detach') {
        const { entry } = session(params.session_id);
        if (entry.subscribers.get(params.subscription_id) !== 'conn') throw new Error('not_found');
        entry.subscribers.delete(params.subscription_id);
        entry.fanout.delete('conn'); // Hermes: fanout.detach(transport), the whole connection
        return { detached: true };
      }
      if (method === 'prompt.submit') return { status: 'accepted', execution_generation: 4 };
      if (method === 'session.interrupt') return { ok: true };
      throw new Error(`unexpected ${method}`);
    },
  };
  /** Hermes publishes an event of a chat: only connections in its fan-out get it. */
  const publish = (id, name, payload = {}) => {
    const { entry } = session(id);
    if (!entry.fanout.has('conn')) return false;
    for (const fn of [...(handlers.get(name) || [])]) fn({ session_id: entry.live, payload });
    return true;
  };
  return { client, calls, attach, publish, inFanout: (id) => session(id).entry.fanout.has('conn') };
}

function makeRunner(hermes, hold = () => null) {
  const events = [];
  const runner = createQuickAskRunner({
    getClient: async () => hermes.client,
    emit: (event) => { events.push(event); },
    isServed: () => true,
    windowHold: (id, client) => hold(id, client),
    setTimer: (fn, ms) => setTimeout(fn, Math.min(ms, 20)),
    clearTimer: (handle) => clearTimeout(handle),
  });
  return { runner, events };
}

const methods = (hermes) => hermes.calls.map(([method]) => method);

async function answer(hermes, id) {
  hermes.publish(id, 'message.delta', { text: 'Sure.' });
  hermes.publish(id, 'message.complete', { status: 'complete', text: 'Sure.' });
  hermes.publish(id, 'session.title', { title: 'Lunch plans' });
  await tick(5);
}

test('C2S-1 reproduced on the fake Hermes: a resume + detach on the window\'s connection silences the window', async () => {
  const hermes = fakeHermes();
  hermes.attach('stored-w'); // the window has the chat open
  const { runner } = makeRunner(hermes); // the runner is not told about the window (the code before the fix)
  assert.equal((await runner.submit({ id: 'qa-1', text: 'And?', agent: 'bumble', sessionId: 'stored-w' })).ok, true);
  await answer(hermes, 'stored-w');
  await runner.release('qa-1');
  assert.deepEqual(methods(hermes), ['session.resume', 'prompt.submit', 'session.detach']);
  assert.equal(hermes.publish('stored-w', 'message.delta', { text: 'window reply' }), false, 'the window no longer gets the chat\'s events');
});

test('a follow-up on the chat the window holds goes out on the window\'s live id: no resume, no detach, the window keeps its events', async () => {
  const hermes = fakeHermes();
  const window = hermes.attach('stored-w');
  const seen = [];
  hermes.client.on('message.delta', (event) => seen.push(event.payload.text)); // chat-core's own listener
  const hold = (id, client) => (client === hermes.client && (id === 'stored-w' || id === 'live-w')
    ? { liveId: window.session_id, storedId: 'stored-w', profile: 'bumble', running: false } : null);
  const { runner, events } = makeRunner(hermes, hold);
  const result = await runner.submit({ id: 'qa-2', text: 'And one more thing', agent: 'bumble', sessionId: 'stored-w' });
  assert.deepEqual(result, { ok: true, sessionId: 'stored-w' });
  assert.deepEqual(methods(hermes), ['prompt.submit'], 'no session.resume: the window\'s subscription carries the events');
  assert.equal(hermes.calls[0][1].session_id, 'live-w');
  await answer(hermes, 'stored-w');
  assert.deepEqual(events.map((event) => event.kind), ['accepted', 'delta', 'done']);
  assert.equal(events.at(-1).title, 'Lunch plans');
  assert.equal(await runner.release('qa-2'), true);
  assert.deepEqual(methods(hermes), ['prompt.submit'], 'no session.detach on release');
  assert.equal(hermes.inFanout('stored-w'), true);
  assert.equal(hermes.publish('stored-w', 'message.delta', { text: 'window reply' }), true);
  assert.equal(seen.at(-1), 'window reply', 'the window still gets its chat\'s replies');
  // A second follow-up right after reuses the window's live id again (still no resume or detach).
  await runner.submit({ id: 'qa-3', text: 'Thanks', agent: 'bumble', sessionId: 'stored-w' });
  await answer(hermes, 'stored-w');
  await runner.release('qa-3');
  assert.deepEqual(methods(hermes), ['prompt.submit', 'prompt.submit']);
});

test('release leaves the chat attached when the window opened it while the runner had it; a later follow-up resumes afresh', async () => {
  const hermes = fakeHermes();
  let windowHolds = false;
  const hold = (id, client) => (windowHolds && client === hermes.client && (id === 'stored-w' || id === 'live-w')
    ? { liveId: 'live-w', storedId: 'stored-w', profile: 'bumble', running: false } : null);
  const { runner } = makeRunner(hermes, hold);
  await runner.submit({ id: 'qa-4', text: 'Question', agent: 'bumble', sessionId: 'stored-w' });
  assert.deepEqual(methods(hermes), ['session.resume', 'prompt.submit'], 'the window did not hold it: the runner resumed it');
  await answer(hermes, 'stored-w');
  hermes.attach('stored-w'); // ⌘O: the window opens the chat (Hermes hands the same actor the same subscription)
  windowHolds = true;
  await runner.release('qa-4');
  assert.deepEqual(methods(hermes), ['session.resume', 'prompt.submit'], 'no session.detach while the window holds the chat');
  assert.equal(hermes.inFanout('stored-w'), true);
  // The window moves on (its own detach); the runner's old subscription is not reused for the next follow-up.
  windowHolds = false;
  await runner.submit({ id: 'qa-5', text: 'Later', agent: 'bumble', sessionId: 'stored-w' });
  assert.deepEqual(methods(hermes).slice(2), ['session.resume', 'prompt.submit']);
});

test('the window\'s hold: its own reply running → busy, another agent → agent_unavailable (no RPC); a chat it is still opening is resumed but never detached', async () => {
  const hermes = fakeHermes();
  let current = { liveId: 'live-w', storedId: 'stored-w', profile: 'bumble', running: true };
  const { runner, events } = makeRunner(hermes, (id) => (id === 'stored-w' ? current : null));
  assert.deepEqual(await runner.submit({ id: 'qa-6', text: 'x', agent: 'bumble', sessionId: 'stored-w' }), { ok: false, code: 'busy' });
  current = { ...current, running: false, profile: 'desk' };
  assert.deepEqual(await runner.submit({ id: 'qa-7', text: 'x', agent: 'bumble', sessionId: 'stored-w' }), { ok: false, code: 'agent_unavailable' });
  assert.deepEqual(hermes.calls, [], 'nothing reached Hermes');
  assert.deepEqual(events.map((event) => [event.id, event.kind, event.code]), [['qa-6', 'error', 'busy'], ['qa-7', 'error', 'agent_unavailable']]);
  current = { liveId: '', storedId: 'stored-w', profile: '', running: false }; // shown, not attached yet
  assert.equal((await runner.submit({ id: 'qa-8', text: 'x', agent: 'bumble', sessionId: 'stored-w' })).ok, true);
  await answer(hermes, 'stored-w');
  await runner.release('qa-8');
  assert.deepEqual(methods(hermes), ['session.resume', 'prompt.submit']);
  // A brand-new quick-ask chat the window does not hold still lets its subscription go.
  current = null;
  await runner.submit({ id: 'qa-9', text: 'y', agent: 'bumble', sessionId: 'stored-z' });
  await answer(hermes, 'stored-z');
  await runner.release('qa-9');
  assert.deepEqual(methods(hermes).slice(2), ['session.resume', 'prompt.submit', 'session.detach']);
  // A hold that throws or answers junk counts as none, and a hostile live id is never used.
  const odd = makeRunner(fakeHermes(), () => ({ liveId: 'bad id with spaces', profile: 'bumble' }));
  const result = await odd.runner.submit({ id: 'qa-10', text: 'z', agent: 'bumble', sessionId: 'stored-q' });
  assert.equal(result.ok, true);
});

test('sidepanel glue: studioWindowHoldsChat reads the window\'s connection on the same client only', () => {
  const SRC = readSidepanel();
  assert.match(SRC, /windowHold: \(sessionId, client\) => studioWindowHoldsChat\(sessionId, client\),/);
  const clientA = { name: 'A' };
  const clientB = { name: 'B' };
  const ctx = {
    activeDashboardWsConnection: { client: clientA, wsSessionId: 'live-w', wsStoredSessionId: 'stored-w', profile: 'bumble' },
    profileWsConnection: null,
    remoteWsConnection: { client: clientB, wsSessionId: '', wsStoredSessionId: '' },
    activeRunControl: null,
    localSessionStream: null,
    sending: false,
    settings: { sessionId: 'stored-w' },
  };
  vm.createContext(ctx);
  vm.runInContext(`${extractFunctions(SRC, ['studioWindowHoldsChat'])}\nglobalThis.hold = studioWindowHoldsChat;`, ctx);
  const plain = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));
  assert.deepEqual(plain(ctx.hold('stored-w', clientA)), { liveId: 'live-w', storedId: 'stored-w', profile: 'bumble', running: false });
  assert.deepEqual(plain(ctx.hold('live-w', clientA)), { liveId: 'live-w', storedId: 'stored-w', profile: 'bumble', running: false });
  assert.deepEqual(plain(ctx.hold('stored-w', clientB)), { liveId: '', storedId: 'stored-w', profile: '', running: false }, 'shown in the window, not attached on that client');
  assert.equal(ctx.hold('stored-other', clientA), null);
  assert.equal(ctx.hold('', clientA), null);
  assert.equal(ctx.hold('stored-w', null), null);
  ctx.sending = true;
  ctx.activeRunControl = { sessionId: 'stored-w' };
  assert.equal(ctx.hold('stored-w', clientA).running, true, 'the window\'s own reply runs in that chat');
  ctx.activeRunControl = { sessionId: 'stored-elsewhere' };
  assert.equal(ctx.hold('stored-w', clientA).running, false);
  ctx.settings.sessionId = 'stored-elsewhere';
  ctx.activeDashboardWsConnection = { client: clientA, wsSessionId: '', wsStoredSessionId: 'stored-w' };
  assert.equal(ctx.hold('stored-w', clientA), null, 'a connection without a live id holds nothing');
});
