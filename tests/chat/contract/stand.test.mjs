// The stand-in for Capiz that the tests of the page and its demo use (tests/chat/web/mock-rules.mjs, mock-bridge.mjs), against the contract, and what
// it plays: a search without a question, pictures of a page, a temporary chat, the rich answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { accepts } from '../web/mock-rules.mjs';
import { createMockBridge } from '../web/mock-bridge.mjs';
import { commands, events, refused, shape } from '../web/contract.mjs';
import rich from '../web/rich.mjs';

const OWN = 'c-5d1e0a7b';
/** Capiz with nothing in it. `told`: every event that the page heard. */
function begin(options = {}) {
  const told = [];
  const target = { __hsLocalChat: { push: (batch) => told.push(...batch.events) } };
  const omlx = shape('Omlx');
  const bridge = createMockBridge({ omlx, ready: omlx, key: { saved: true }, prefs: shape('Prefs'), voice: shape('Voice'), talks: {}, pages: {} }, { target, ...options });
  return { bridge, told, call: bridge.call, chats: () => Object.values(bridge.world.talks).map((t) => t.chat.id) };
}
const keysOf = (value) => Object.keys(value).sort();
/** Asks in a chat and waits for the whole answer. */
async function ask({ bridge, call, told }, chat, text) {
  told.length = 0;
  await call('chat.send', { chat: chat.id, text });
  await bridge.quiet();
  return (await call('chat.open', { chat: chat.id })).messages.at(-1);
}

test('it takes every payload of the contract and refuses every wrong one', () => {
  for (const [name, { from, examples }] of Object.entries(commands)) {
    for (const { with: payload, only, window } of examples) {
      if (from !== 'window' && only !== 'window') assert.ok(accepts(name, payload), `${name} ${JSON.stringify(payload).slice(0, 200)}`);
      if (from !== 'main' && window !== false) assert.ok(accepts(name, payload, { window: payload.chat ?? OWN }), `window: ${name} ${JSON.stringify(payload).slice(0, 200)}`);
    }
  }
  assert.deepEqual(refused.filter((entry) => accepts(entry.command, entry.payload, { window: entry.window ?? '' })), []);
});

test('its answers and events have the keys of the contract', async () => {
  const stage = begin();
  const { bridge, call, told } = stage;
  assert.deepEqual(keysOf(await call('chat.hello')), keysOf(commands['chat.hello'].examples[0].answer));
  const chat = await call('chat.new', { web: true });
  assert.deepEqual(keysOf(chat), keysOf(shape('Chat')));
  await call('chat.open', { chat: chat.id });
  await ask(stage, chat, 'Search with a picture');
  for (const event of told) assert.ok(events[event.t].some((example) => keysOf(example).join() === keysOf(event).join()), `${event.t}: ${keysOf(event)}`);
  assert.deepEqual(keysOf(told.find((event) => event.t === 'live').live), keysOf(shape('Live')));
  assert.deepEqual(keysOf(bridge.world.talks[chat.id].sources[0]), keysOf(shape('Source')));
  assert.deepEqual(keysOf(await call('chat.web.picture', { chat: chat.id, n: 1, k: 2 })), keysOf(commands['chat.web.picture'].examples[0].answer));
});

test('a search needs no yes, and private words are not sent', async () => {
  const stage = begin();
  const chat = await stage.call('chat.new', { web: true });
  await stage.call('chat.open', { chat: chat.id });
  const answer = await ask(stage, chat, 'Search with a picture');
  assert.deepEqual(answer.steps.map((step) => [step.kind, step.state]), [['search', 'done'], ['page', 'done']]);
  assert.match(answer.text, /\n\n\[w1 i1\]\n\n/);
  assert.deepEqual([...new Set(stage.told.filter((event) => event.t === 'live').map((event) => event.live.phase))], ['starting', 'reading', 'thinking', 'searching', 'opening', 'writing', 'idle']);
  await assert.rejects(stage.call('chat.web.picture', { chat: chat.id, n: 2, k: 1 }), /gone/, 'a source that was only found has none');
  const second = await ask(stage, chat, 'Now something private and a picture');
  assert.deepEqual(second.steps.map((step) => step.state), ['refused', 'done', 'done']);
  assert.match(second.text, /\n\n\[w4 i1\]\n\n/, 'the numbers of the sources go on');
});

test('a temporary chat is not found, not pinned, and goes when it was left empty', async () => {
  const stage = begin();
  const { call, chats, told } = stage;
  const normal = await call('chat.new');
  const first = await call('chat.new', { temporary: true });
  assert.deepEqual([normal.temporary, first.temporary, first.empty], [false, true, true]);
  assert.equal((await call('chat.new', { temporary: true })).id, first.id, 'an empty one is used again');
  assert.equal((await call('chat.new')).id, normal.id);
  await call('chat.open', { chat: first.id });
  assert.equal(chats().length, 2);
  await call('chat.open', { chat: null });
  assert.equal(chats().length, 2, 'another page of Capiz is no other chat');
  told.length = 0;
  await call('chat.open', { chat: normal.id });
  assert.deepEqual([chats(), told], [[normal.id], [{ t: 'chatGone', chat: first.id }]]);

  const written = await call('chat.new', { temporary: true });
  await call('chat.open', { chat: written.id });
  await call('chat.set', { chat: written.id, draft: 'half a thought' });
  await call('chat.open', { chat: normal.id });
  assert.ok(chats().includes(written.id), 'typed words are not lost');
  await call('chat.open', { chat: written.id });
  await ask(stage, written, 'Tell me about zebras');
  assert.equal((await call('chat.find', { text: 'zebras' })).hits.length, 0);
  await assert.rejects(call('chat.set', { chat: written.id, pinned: true }), /not_now/);
  assert.equal((await call('chat.set', { chat: written.id, temporary: false })).temporary, false);
  assert.equal((await call('chat.find', { text: 'zebras' })).hits.length, 1);
  assert.equal((await call('chat.set', { chat: written.id, pinned: true })).pinned, true);
});

test('the word "rich" brings the rich answer, whole', async () => {
  const stage = begin();
  const chat = await stage.call('chat.new');
  await stage.call('chat.open', { chat: chat.id });
  assert.equal((await ask(stage, chat, 'Show me something rich')).text, rich);
});
