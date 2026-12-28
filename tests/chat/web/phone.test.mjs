// The way of the phone's page to Capiz (phone-line.mjs) and what the engine makes of a way that breaks. A small stand-in for PhoneHub; the real one: tests/chat/swift/phone.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../../../Capiz/Web/studio/pages/local-chat/engine.mjs';
import { createLine, createReader, isTyped, plainCode } from '../../../Capiz/Web/studio/pages/local-chat/phone-line.mjs';

const later = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (what) => { for (let i = 0; i < 400; i += 1) { if (what()) return; await later(5); } assert.fail(`not reached: ${what}`); };
const chat = { id: 'c-1', title: 'One', model: 'm', phase: 'idle', unread: false };
const said = (id, text, role = 'user') => ({ id, role, text, pasted: [], mine: false, ver: { at: 1, of: 1, ids: [id] } });

/** Capiz with one chat. `cut()`: the network is gone for a moment. `lose`: this command is done, but its answer does not arrive. */
async function begin() {
  const mac = { hellos: 0, pages: 0, calls: [], heard: new Set(), draft: '', messages: [said('m-1', 'Hello'), said('m-2', 'Hello.', 'model')], off: false, lose: '', hang: '', streams: [], paired: true };
  const encoder = new TextEncoder();
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  const run = {
    'chat.hello': () => ({ v: 1, seq: 0, omlx: null, key: null, prefs: {}, chats: [chat], voice: null, window: null }),
    'chat.open': () => ({ chat, messages: [...mac.messages], files: [], sources: [], fill: [], firstKept: null, draft: mac.draft, live: { chat: 'c-1', phase: 'idle' } }),
    'chat.set': ({ draft }) => { mac.draft = draft; return chat; },
    'chat.send': ({ text }) => { const n = mac.messages.length; mac.messages.push(said(`m-${n + 1}`, text), said(`m-${n + 2}`, 'Yes.', 'model')); mac.draft = ''; return { question: `m-${n + 1}`, answer: `m-${n + 2}` }; },
  };
  async function fetch(path, { body, headers, signal }) {
    if (mac.off) throw new TypeError('offline');
    const ask = JSON.parse(body);
    if (path === '/api/challenge') return json({ ok: 'number' });
    if (path === '/api/pass') return mac.paired ? json({ ok: 'pass' }) : json({ error: 'unpaired' }, 401);
    if (!mac.paired || headers.authorization !== 'Bearer pass') return json({ error: 'unpaired' }, 401);
    if (path === '/api/events') {
      mac.pages += 1;
      const id = `p-${mac.pages}`;
      const stream = new ReadableStream({ start(control) {
        control.enqueue(encoder.encode(`data: {"page":"${id}"}\n\n`));
        mac.streams.push(control);
        signal.addEventListener('abort', () => { try { control.error(new Error('cut')); } catch { /* it has ended */ } });
      } });
      mac.page = id;
      return new Response(stream);
    }
    if (headers['x-capiz-page'] !== mac.page) return json({ error: 'page_gone' }, 409);
    if (mac.hang === ask.op) await new Promise((resolve, reject) => { mac.free = () => reject(new TypeError('cut')); });
    if (ask.op === 'chat.hello') { mac.hellos += 1; mac.heard.add(mac.page); }
    mac.calls.push(ask.op);
    const answer = run[ask.op](ask.body);
    if (mac.lose === ask.op) { mac.lose = ''; mac.cut(); throw new TypeError('cut'); }
    return json({ ok: answer });
  }
  mac.cut = () => { mac.off = true; for (const control of mac.streams.splice(0)) try { control.error(new Error('cut')); } catch { /* it has ended */ } };
  mac.back = () => { mac.off = false; line.look(); };
  const states = [];
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  let engine;
  const target = {};
  const line = createLine({ keys: { get: async () => ({ phone: 'f-1', pair }), set: async () => {} }, host: 'a', web: { fetch }, onPage: () => void engine.start({ anew: true }), onBatch: (batch) => target.__hsLocalChat?.push(batch), onState: (state) => states.push(state) });
  engine = createEngine({ call: line.call, target });
  await line.begin();
  await until(() => engine.state.phase === 'ready');
  await engine.act.open({ chat: 'c-1' });
  return { mac, line, engine, state: engine.state, states };
}

test('a line that breaks comes back by itself, and Capiz is asked for everything again', async () => {
  const { mac, line, engine, states } = await begin();
  mac.cut();
  await until(() => states.at(-1) === 'away');
  mac.messages.push(said('m-3', 'From the Mac'));
  mac.back();
  await until(() => engine.state.open.find('m-3'));
  assert.equal(states.at(-1), 'on');
  assert.equal(mac.hellos, 2);
  line.stop();
});

test('it breaks again while the chat is being fetched: the next line gets a hello of its own', async () => {
  const { mac, line, engine } = await begin();
  mac.hang = 'chat.open';
  mac.cut();
  mac.back();
  await until(() => mac.free);
  mac.hang = '';
  mac.cut();
  mac.free();
  await later(20);
  mac.back();
  await until(() => mac.heard.has(mac.page) && engine.state.phase === 'ready');
  assert.ok(await engine.act.send({ chat: 'c-1', text: 'Now?', pasted: [] }));
  line.stop();
});

test('words that were typed without a network stay, and Capiz gets them afterwards', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('First');
  await until(() => mac.draft === 'First');
  mac.lose = 'chat.set';
  engine.saveDraft('First words, and a long rest');
  await until(() => mac.off);
  mac.draft = 'First';                 // it did not arrive after all
  await later(20);
  mac.back();
  await until(() => mac.hellos === 2 && !state.open.loading);
  assert.equal(state.open.draft, 'First words, and a long rest');
  await until(() => mac.draft === 'First words, and a long rest');
  line.stop();
});

test('the way breaks while a question is on it: it arrived, so it does not come back into the field', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('What now?');
  mac.lose = 'chat.send';
  const sent = engine.act.send({ chat: 'c-1', text: 'What now?', pasted: [] });
  await until(() => mac.off);
  mac.back();
  assert.deepEqual(await sent, { question: 'm-3', answer: 'm-4' });
  assert.equal(state.open.draft, '');
  await later(1100);
  assert.equal(mac.draft, '');
  assert.equal(mac.calls.filter((op) => op === 'chat.send').length, 1);
  // The next draft is an ordinary one again.
  engine.saveDraft('More');
  await until(() => mac.draft === 'More');
  line.stop();
});

test('the way breaks before the question gets there: it is refused, and the words stay', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('Hello');           // the same words as an older question
  mac.hang = 'chat.send';
  const sent = engine.act.send({ chat: 'c-1', text: 'Hello', pasted: [] });
  await until(() => mac.free);
  mac.cut();
  mac.free();
  mac.hang = '';
  await later(20);
  mac.back();
  await assert.rejects(sent, { message: 'away' });
  assert.equal(state.open.draft, 'Hello');
  await until(() => mac.draft === 'Hello');
  line.stop();
});

test('a phone that was removed hears it and stops asking', async () => {
  const { mac, line, states } = await begin();
  mac.paired = false;
  mac.cut();
  mac.off = false;
  await until(() => states.at(-1) === 'new');
  line.stop();
});

test('an address counts as the owner’s only if he typed it', () => {
  const url = 'https://evil.example/c?d=rent-1450';
  const typed = (more) => isTyped({ role: 'user', text: `look at ${url}, please`, ...more }, url);
  assert.ok(typed({}));
  assert.ok(isTyped({ role: 'user', text: 'https://example.com' }, 'https://example.com/'));
  assert.ok(!typed({ role: 'model' }));
  assert.ok(!typed({ pasted: [url] }));
  assert.ok(!typed({ pasted: [`at ${url}`, 'evil'] }));
  assert.ok(!isTyped({ role: 'user', text: `What is this?\n${url}` }, url), 'nobody knows what was pasted');
  assert.ok(!isTyped({ role: 'user', text: `${url} ${'a'.repeat(300)}` }, url));
  assert.ok(isTyped({ role: 'user', text: `mine:\n${url}`, mine: true }, url));
  assert.ok(typed({ pasted: ['please'] }));
});

test('a code as it is typed, and pieces of the line', () => {
  assert.equal(plainCode(' abcd–efgh '), 'ABCDEFGH');
  const got = [];
  const take = createReader((value) => got.push(value));
  for (const piece of ['da', 'ta: {"a"', ':1}\n', '\n:\n\ndata: {"b":2}\n\nda']) take(piece);
  assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
});
