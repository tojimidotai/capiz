// The page's side of the bridge (engine.mjs) on top of the stand-in, and the stand-in against the contract that Swift reads too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, Note, WINDOW_COMMANDS, collect, createEngine, helpOf, linkOf, oneLine } from '../../../Capiz/Web/studio/pages/local-chat/engine.mjs';
import { createMockBridge } from './mock-bridge.mjs';
import { accepts } from './mock-rules.mjs';
import { SCENES, LEASE } from './demo/samples.mjs';
import { commands, errors, events, refused, shape } from './contract.mjs';

const OWN = 'c-5d1e0a7b';
const later = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** An engine on a scene, with what it noted. */
async function begin(scene = 'file', options = {}) {
  const target = {};
  const bridge = createMockBridge(SCENES[scene]().world, { target, ...options });
  const engine = createEngine({ call: bridge.call, target });
  const notes = [];
  engine.subscribe((entry) => notes.push(entry));
  await engine.start();
  return { bridge, engine, target, notes, state: engine.state, act: engine.act };
}
/** An engine whose commands only write down what they were given. `answer`: what a command gets back. */
async function bare(answer = () => null, target = {}) {
  const calls = [];
  const engine = createEngine({ target, call: async (command, payload) => { calls.push({ command, payload }); return command === 'chat.hello' ? { v: 1, seq: 0, omlx: null, key: null, prefs: null, voice: null, window: null, chats: [], ...answer(command, payload) } : answer(command, payload); } });
  await engine.start();
  calls.length = 0;
  return { engine, calls, target, state: engine.state, act: engine.act };
}
const camel = (command) => command.replace(/^chat\./, '').replace(/\.([a-z])/g, (_, letter) => letter.toUpperCase());

// ==================== the stand-in ====================

test('the stand-in takes every payload of the contract and refuses every wrong one', () => {
  for (const [name, { from, examples }] of Object.entries(commands)) {
    for (const { with: payload, only, window } of examples) {
      if (from !== 'window' && only !== 'window') assert.ok(accepts(name, payload), `${name} ${JSON.stringify(payload).slice(0, 200)}`);
      if (from !== 'main' && window !== false) assert.ok(accepts(name, payload, { window: payload.chat ?? OWN }), `window: ${name} ${JSON.stringify(payload).slice(0, 200)}`);
    }
  }
  const taken = refused.filter((entry) => accepts(entry.command, entry.payload, { window: entry.window ?? '' }));
  assert.deepEqual(taken, []);
  assert.ok(refused.length > 380);
});

test('the stand-in answers with the keys of the contract', async () => {
  const { bridge, act, state } = await begin('file');
  await act.open({ chat: LEASE });
  const [file] = state.open.files;
  const answers = {
    'chat.open': await act.open({ chat: LEASE }), 'chat.file.page': await act.filePage({ chat: LEASE, file: file.id, page: 5, near: 'The security deposit is $7,350' }),
    'chat.file.picture': await act.filePicture({ chat: LEASE, file: file.id, page: 5 }), 'chat.find': await act.find({ text: 'deposit' }), 'chat.set': await act.set({ chat: LEASE, pinned: true }),
    'chat.send': await act.send({ chat: LEASE, text: 'And in short?' }),
  };
  for (const [name, answer] of Object.entries(answers)) assert.deepEqual(Object.keys(answer).sort(), Object.keys(commands[name].examples[0].answer).sort(), name);
  assert.equal(answers['chat.file.page'].text.substr(...answers['chat.file.page'].passage), 'Before moving in, the Tenant pays a security deposit of $7,350, which is three months\' rent.');
  await bridge.quiet();
});

// ==================== commands ====================

test('there is a function for every command, and the examples of the contract reach Capiz unchanged', async () => {
  assert.deepEqual(COMMANDS.map((name) => `chat.${name}`).sort(), Object.keys(commands).sort());
  assert.deepEqual([...WINDOW_COMMANDS].sort(), Object.entries(commands).filter(([, { from }]) => from !== 'main').map(([name]) => name.slice(5)).sort());
  for (const [name, { examples }] of Object.entries(commands)) {
    if (name === 'chat.hello') continue;
    for (const { with: payload, answer } of examples) {
      const { engine, calls } = await bare(() => structuredClone(answer));
      const given = await engine.act[camel(name)](payload);
      assert.deepEqual(calls.at(-1), { command: name, payload }, name);
      assert.deepEqual(given, answer, name);
      engine.stop();
    }
  }
});

test('a key "op" never leaves the page, keys without a value are left out, and a failure is one code', async () => {
  const { act, calls, engine } = await bare(() => { throw 'gone'; });
  await assert.rejects(act.send({ chat: 'c-1', text: 'a', op: 'chat.delete' }), { message: 'bad_request' });
  await assert.rejects(engine.call('storage.get', {}), { message: 'bad_request' });
  await assert.rejects(engine.call('constructor', {}), { message: 'bad_request' });
  assert.equal(calls.length, 0);
  await assert.rejects(act.send({ chat: 'c-1', text: 'a', files: undefined, replace: undefined }), { message: 'gone' });
  assert.deepEqual(calls[0].payload, { chat: 'c-1', text: 'a' });
});

test('what Capiz would refuse although nobody did anything wrong is put right before', async () => {
  const { act, calls } = await bare(() => ({ files: [], refused: [] }));
  const last = () => calls.at(-1).payload;
  await act.send({ chat: 'c-1', text: 'half \ud83d', files: [{ id: 'a' }, { id: 'a', from: 2 }, { id: 'b' }] });
  assert.deepEqual(last(), { chat: 'c-1', text: 'half \ufffd', files: [{ id: 'a' }, { id: 'b' }] });
  await act.set({ chat: 'c-1', title: 'Two\nlines\u0007 ' + 'x'.repeat(200) });
  assert.ok(last().title.startsWith('Two lines x') && last().title.length === 120);
  await act.filePage({ chat: 'c-1', file: 'f', near: 'x'.repeat(5000) });
  assert.equal(last().near.length, 1000);
  await act.filePicture({ chat: 'c-1', file: 'f', page: 5, passage: null });
  assert.deepEqual(last(), { chat: 'c-1', file: 'f', page: 5 });
  await act.voiceRead({ chat: 'c-1', message: 'm', language: 'en', parts: ['a', '  ', ...Array(3000).fill('b')] });
  assert.equal(last().parts.length, 2000);
  await act.look({ theme: 'studio', mode: 'dark', effective: 'dark', vars: { '--ok': '#fff', '--bad': 'url(https://a.example/x)', Name: 'x', '--also-bad': 'a;b', '--sneaky': 'u\u200brl(x)' } });
  assert.deepEqual(last().vars, { '--ok': '#fff' });
  for (const payload of calls) assert.ok(accepts(payload.command, payload.payload), JSON.stringify(payload).slice(0, 300));
});

test('an address is shown and sent the way it opens, and only addresses that Capiz opens', () => {
  for (const [from, to] of [
    ['https://a.example', 'https://a.example/'], ['HTTPS://A.example/x y', 'https://a.example/x%20y'], ['https://\u0430.example/\u202ex', 'https://xn--80a.example/%E2%80%AEx'], ['mailto:a@b.example', 'mailto:a@b.example'],
    ['https://bank.example@evil.example/', ''], ['https://u:p@a.example/', ''], ['javascript:alert(1)', ''], ['file:///etc/hosts', ''], ['hermes-studio://app/', ''], ['data:text/html,x', ''], ['/relative', ''], ['', ''], [`https://a.example/${'x'.repeat(2048)}`, ''],
  ]) assert.equal(linkOf(from), to, from);
  for (const { payload } of refused.filter((entry) => entry.command === 'chat.link' && typeof entry.payload.url === 'string')) {
    const url = linkOf(payload.url);
    assert.ok(url === '' || accepts('chat.link', { chat: OWN, url }), payload.url);
  }
  assert.equal(oneLine(' a\n b ', 10), 'a b');
});

// ==================== state ====================

test('chat.hello fills the state, for the page and for a small window', async () => {
  const { state } = await begin();
  assert.equal(state.phase, 'ready');
  assert.equal(state.chats.length, 6);
  assert.deepEqual([state.omlx.state, state.key.saved, state.window, state.open], ['ready', true, null, null]);
  assert.deepEqual(state.search.tavily, { saved: false, error: null });
  const small = await begin('window', { window: LEASE });
  assert.equal(small.state.window.chat, LEASE);
  assert.deepEqual(small.state.chats.map((chat) => chat.id), [LEASE]);
  await small.act.open({ chat: LEASE });
  assert.equal(small.state.open.messages.length, 4);
  await assert.rejects(small.act.delete({ chat: LEASE }), { message: 'bad_request' });
  await assert.rejects(small.act.open({ chat: 'c-soup' }), { message: 'bad_request' });
});

test('every event of the contract is understood and changes what it names', async () => {
  const snapshot = shape('Snapshot');
  const { engine, target, state, act } = await bare((command) => (command === 'chat.open' ? structuredClone(snapshot) : command === 'chat.hello' ? { chats: [snapshot.chat], window: { chat: OWN, front: false, look: {} } } : null));
  const warned = [];
  const { warn } = console;
  console.warn = (...words) => warned.push(words.join(' '));
  try {
    let seq = 0;
    for (const [name, examples] of Object.entries(events)) {
      for (const event of examples) {
        await act.open({ chat: OWN });
        const notes = [];
        const off = engine.subscribe((entry) => notes.push(entry));
        seq += 1;
        target.__hsLocalChat.push({ v: 1, seq, events: [structuredClone(event)] });
        off();
        const forOther = [event.chat, event.live?.chat, event.file?.chat, event.message?.id].some((id) => typeof id === 'string' && id.startsWith('c-') && id !== OWN);
        const known = !['text', 'think'].includes(name) || state.open?.find(event.message);
        if (!forOther && known && name !== 'chatGone') assert.ok(notes.length, `${name} told nobody`);
        if (name === 'chatGone') assert.ok(!state.chats.some((chat) => chat.id === event.chat));
        if (name === 'message') assert.deepEqual(state.open.find(event.message.id), event.message);
        if (name === 'live' && event.live.chat === OWN) { assert.deepEqual(state.open.live, event.live); assert.equal(state.open.chat.phase, event.live.phase); }
        if (name === 'omlx') assert.deepEqual(state.omlx, event.omlx);
        if (name === 'searchKey') assert.deepEqual([state.search, notes.some((note) => note.key === 'search')], [event.search, true]);
        if (name === 'window') assert.deepEqual([state.window.chat, state.window.front, state.window.look], [OWN, event.front, event.look]);
        if (!state.chats.length) state.chats.push(snapshot.chat);
      }
    }
  } finally { console.warn = warn; }
  assert.deepEqual(warned, []);
  // What this version does not know, or what is broken, changes nothing and does not stop the rest.
  console.warn = (...words) => warned.push(words.join(' '));
  const next = (await bare()).target.__hsLocalChat;
  try { next.push({ v: 1, seq: 1, events: [{ t: 'new-thing' }, { t: '__proto__' }, { t: 'live' }, null, { t: 'key', saved: true }] }); } finally { console.warn = warn; }
  assert.ok(warned.length >= 1 && !warned.join().includes('undefined "'));
});

test('a whole answer: phases, thoughts and text arrive, and nothing of another chat gets in', async () => {
  const { bridge, state, act, notes } = await begin('file');
  await act.open({ chat: LEASE });
  const phases = new Set();
  notes.length = 0;
  const watch = setInterval(() => phases.add(state.open.live.phase), 0);
  const { question, answer } = await act.send({ chat: LEASE, text: 'a table, think' });
  await bridge.quiet();
  clearInterval(watch);
  for (const phase of ['reading', 'thinking', 'writing']) assert.ok(phases.has(phase), phase);
  const message = state.open.find(answer);
  assert.equal(message.end, 'done');
  assert.deepEqual(message, bridge.snapshot(LEASE).messages.at(-1));
  assert.equal(state.open.messages.at(-2).id, question);
  assert.ok(notes.some((entry) => entry.key === 'text' && entry.id === answer && entry.add) && notes.some((entry) => entry.key === 'think'));
  assert.equal(state.open.live.phase, 'idle');
  assert.equal(state.chats.find((chat) => chat.id === LEASE).phase, 'idle');
  const before = JSON.stringify(state.open);
  bridge.emit([{ t: 'message', chat: 'c-soup', message: { ...message, id: 'm-foreign' } }, { t: 'text', chat: 'c-soup', message: 'm-foreign', add: 'x' }]);
  assert.equal(JSON.stringify(state.open), before);
});

test('an answer that starts while its chat is being opened is there once and not twice', async () => {
  const { bridge, state, act } = await begin('file', { wait: 3 });
  await act.open({ chat: LEASE });
  const { answer } = await act.send({ chat: LEASE, text: 'a long one' });
  for (let i = 0; i < 12; i += 1) { await later(7); await act.open({ chat: LEASE }); }
  await bridge.quiet();
  assert.equal(state.open.find(answer).text, bridge.snapshot(LEASE).messages.at(-1).text);
});

// ==================== gaps ====================

test('batches that come during chat.hello are kept, and only the newer ones count', async () => {
  const target = {};
  let answer;
  const engine = createEngine({ target, call: () => new Promise((resolve) => { answer = resolve; }) });
  const started = engine.start();
  await later();
  target.__hsLocalChat.push({ v: 1, seq: 4, events: [{ t: 'key', saved: false }] });
  target.__hsLocalChat.push({ v: 1, seq: 5, events: [{ t: 'chat', chat: { id: 'c-2', phase: 'idle' } }] });
  answer({ v: 1, seq: 4, omlx: null, key: { saved: true }, prefs: null, voice: null, window: null, chats: [] });
  await started;
  assert.equal(engine.state.key.saved, true);
  assert.deepEqual(engine.state.chats.map((chat) => chat.id), ['c-2']);
});

test('a missing batch in the middle of an answer: everything is asked for again and the text is whole', async () => {
  const { bridge, state, act } = await begin('file', { wait: 2 });
  await act.open({ chat: LEASE });
  const { answer } = await act.send({ chat: LEASE, text: 'a long one' });
  await later(40);
  assert.ok(state.open.find(answer).thinking || state.open.find(answer).text);
  const before = bridge.calls.length;
  bridge.lose(2);
  await bridge.quiet();
  await later(1100);
  const asked = bridge.calls.slice(before).map((entry) => entry.command);
  assert.deepEqual([asked[0], asked[1]], ['chat.hello', 'chat.open']);
  assert.ok(asked.length <= 4, `asked too often: ${asked}`);
  assert.deepEqual(state.open.find(answer), bridge.snapshot(LEASE).messages.at(-1));
});

test('a reload in the middle of an answer: the new page has the text so far and goes on', async () => {
  const { bridge, engine, act, target } = await begin('file', { wait: 2 });
  await act.open({ chat: LEASE });
  const { answer } = await act.send({ chat: LEASE, text: 'a long one' });
  await later(60);
  engine.stop();
  assert.equal(target.__hsLocalChat, undefined);
  const again = createEngine({ call: bridge.call, target });
  await again.start();
  await again.act.open({ chat: LEASE });
  assert.notEqual(again.state.open.live.phase, 'idle');
  await bridge.quiet();
  assert.deepEqual(again.state.open.find(answer), bridge.snapshot(LEASE).messages.at(-1));
  assert.equal(again.state.open.live.phase, 'idle');
});

test('chat.hello that fails says so, and a second start works', async () => {
  let broken = true;
  const engine = createEngine({ target: {}, call: async () => { if (broken) throw new Error('bad_request'); return { v: 1, seq: 0, omlx: null, key: null, prefs: null, voice: null, window: null, chats: [] }; } });
  await engine.start();
  assert.deepEqual([engine.state.phase, engine.state.error], ['failed', 'bad_request']);
  broken = false;
  await engine.start();
  assert.deepEqual([engine.state.phase, engine.state.error], ['ready', null]);
});

// ==================== one chat ====================

test('clicking through chats: only the last one counts, and a chat that is gone closes', async () => {
  const waiting = [];
  const { act, state } = await bare((command, payload) => (command === 'chat.open' ? new Promise((resolve) => { waiting.push(() => resolve(payload.chat && { ...shape('Snapshot'), chat: { ...shape('Chat'), id: payload.chat } })); }) : null));
  const first = act.open({ chat: 'c-1' });
  const second = act.open({ chat: 'c-2' });
  await later();
  assert.deepEqual([state.open.id, state.open.loading], ['c-2', true]);
  waiting[1]();
  await second;
  assert.deepEqual([state.open.id, state.open.loading, state.open.messages.length], ['c-2', false, 2]);
  waiting[0]();
  await first;
  assert.equal(state.open.id, 'c-2');
  const third = act.open({ chat: 'c-3' });
  const closed = act.open({ chat: null });
  await later();
  waiting[2]();
  waiting[3]();
  await Promise.all([third, closed]);
  assert.equal(state.open, null);

  const real = await begin('file');
  await assert.rejects(real.act.open({ chat: 'c-none' }), { message: 'gone' });
  assert.equal(real.state.open, null);
  await real.act.open({ chat: LEASE });
  await real.act.delete({ chat: LEASE });
  assert.equal(real.state.open, null);
  assert.ok(!real.state.chats.some((chat) => chat.id === LEASE));
});

test('versions: another answer, back to the first, an edited question', async () => {
  const { bridge, act, state } = await begin('versions');
  await act.open({ chat: LEASE });
  const third = state.open.messages.at(-1);
  assert.deepEqual([third.ver.at, third.ver.of], [3, 3]);
  await act.open({ chat: LEASE, message: third.ver.ids[0] });
  assert.equal(state.open.messages.at(-1).ver.at, 1);
  await act.again({ chat: LEASE, message: third.ver.ids[0], how: 'shorter' });
  await bridge.quiet();
  assert.deepEqual([state.open.messages.at(-1).ver.of, state.open.messages.at(-1).how], [4, 'shorter']);
  const question = state.open.messages.at(-2);
  await act.send({ chat: LEASE, text: 'What if I leave after three months?', replace: question.id });
  await bridge.quiet();
  assert.deepEqual([state.open.messages.at(-2).ver.at, state.open.messages.at(-2).ver.of], [2, 2]);
  await act.open({ chat: LEASE, message: question.id });
  assert.equal(state.open.messages.at(-2).text, question.text);
});

test('files: an event that is faster than the answer wins, refused files are kept until they were read', async () => {
  const file = { ...shape('File'), id: 'f-1', chat: OWN };
  const world = { target: {} };
  const { act, state, engine } = await bare((command) => {
    if (command === 'chat.open') return { ...shape('Snapshot'), files: [] };
    if (command === 'chat.hello') return { chats: [shape('Chat')] };
    if (command === 'chat.file.pick') { world.target.__hsLocalChat.push({ v: 1, seq: 1, events: [{ t: 'file', file: { ...file, state: 'ready', done: 24 } }] }); return { files: [{ ...file, state: 'reading', done: 0 }, { ...file, id: 'f-2', state: 'reading' }], refused: [{ name: 'server.key', code: 'file_secret' }] }; }
    return { removed: true };
  }, world.target);
  await act.open({ chat: OWN });
  await act.filePick({ chat: OWN });
  assert.deepEqual(state.open.files.map((entry) => [entry.id, entry.state]), [['f-1', 'ready'], ['f-2', 'reading']]);
  assert.deepEqual(state.open.refused, [{ name: 'server.key', code: 'file_secret' }]);
  await act.open({ chat: OWN });
  assert.equal(state.open.refused.length, 1);
  engine.forgetRefused();
  assert.equal(state.open.refused.length, 0);
  world.target.__hsLocalChat.push({ v: 1, seq: 2, events: [{ t: 'file', file: { ...file, id: 'f-2' } }] });
  await act.fileRemove({ chat: OWN, file: 'f-2' });
  assert.equal(state.open.file('f-2'), null);
});

test('drafts: at most one a second, sent before another chat opens, never after the question was sent', async () => {
  let clock = 0;
  const timers = [];
  const target = {};
  const calls = [];
  const engine = createEngine({
    target, now: () => clock, setTimer: (run, ms) => { const entry = { run, at: clock + ms }; timers.push(entry); return entry; }, clearTimer: (entry) => { const at = timers.indexOf(entry); if (at >= 0) timers.splice(at, 1); },
    call: async (command, payload) => { calls.push([command.slice(5), payload]); if (command === 'chat.hello') return { v: 1, seq: 0, omlx: null, key: null, prefs: null, voice: null, window: null, chats: [] }; if (command === 'chat.open') return { ...shape('Snapshot'), chat: { ...shape('Chat'), id: payload.chat } }; return command === 'chat.set' ? { ...shape('Chat'), id: payload.chat } : {}; },
  });
  const pass = (ms) => { clock += ms; for (const entry of timers.filter(({ at }) => at <= clock)) { timers.splice(timers.indexOf(entry), 1); entry.run(); } };
  const drafts = () => calls.filter(([name, payload]) => name === 'set' && 'draft' in payload).map(([, payload]) => payload.draft);
  await engine.start();
  await engine.act.open({ chat: 'c-1' });
  engine.saveDraft('a'); pass(0); engine.saveDraft('ab'); engine.saveDraft('abc'); pass(500);
  assert.deepEqual(drafts(), ['a']);
  pass(500);
  assert.deepEqual(drafts(), ['a', 'abc']);
  engine.saveDraft('abcd');
  await engine.act.open({ chat: 'c-2' });
  assert.deepEqual(drafts(), ['a', 'abc', 'abcd']);
  pass(1000);
  engine.saveDraft('question'); pass(0); engine.saveDraft('question?');
  await engine.act.send({ chat: 'c-2', text: 'question?' });
  pass(5000);
  assert.deepEqual(drafts().slice(3), ['question']);
  assert.equal(engine.state.open.draft, '');
  // The whole chat as Capiz knew it a moment ago does not take back what was typed since, sent or not.
  const path = () => target.__hsLocalChat.push({ seq: seq += 1, events: [{ t: 'path', snapshot: { ...shape('Snapshot'), chat: { ...shape('Chat'), id: 'c-2' }, draft: 'My next' } }] });
  let seq = 0;
  assert.equal(engine.pending, false, 'Capiz has everything');
  engine.saveDraft('My next question'); path();
  assert.equal(engine.state.open.draft, 'My next question', 'still waiting');
  assert.equal(engine.pending, true, 'this page alone knows it');
  pass(1000); path();
  assert.equal(engine.state.open.draft, 'My next question', 'on its way');
  assert.equal(engine.pending, true, 'nobody knows yet whether it arrives');
  await new Promise((done) => { setImmediate(done); });
  path();
  assert.equal(engine.state.open.draft, 'My next', 'Capiz has answered, so it knows better');
  assert.equal(engine.pending, false, 'the phone may load its page anew');
});

test('spoken words are given once, and what may still change is not kept', async () => {
  const { bridge, engine, state, act } = await begin('file');
  await act.open({ chat: LEASE });
  await act.voiceListen({ chat: LEASE });
  await bridge.quiet();
  assert.equal(state.voice.listening, LEASE);
  assert.deepEqual(engine.takeHeard(), { done: 'and what happens if I leave early', now: '' });
  assert.deepEqual(engine.takeHeard(), { done: '', now: '' });
  bridge.emit([{ t: 'heard', chat: LEASE, text: 'one', final: true }, { t: 'heard', chat: LEASE, text: 'two', final: true }, { t: 'heard', chat: LEASE, text: 'thr', final: false }]);
  assert.deepEqual(engine.takeHeard(), { done: 'one two', now: 'thr' });
  await act.voiceStop();
  assert.equal(state.voice.listening, null);
});

test('the web: a search runs without a question, and words that Capiz held back are told as such', async () => {
  const { bridge, state, act } = await begin('file');
  await act.open({ chat: LEASE });
  await act.set({ chat: LEASE, web: true });
  const phases = new Set();
  const watch = setInterval(() => phases.add(state.open.live.phase), 0);
  const { answer } = await act.send({ chat: LEASE, text: 'search for the limit, private' });
  await bridge.quiet();
  clearInterval(watch);
  const { steps, sources, end } = state.open.find(answer);
  assert.equal(end, 'done');
  assert.deepEqual(steps.map((step) => [step.kind, step.state]), [['search', 'refused'], ['search', 'done'], ['page', 'done']]);
  assert.ok(phases.has('searching') && !phases.has('asking') && !('ask' in state.open.live));
  assert.ok(state.open.source(sources[0]).read);
});

test('a picture of a page: Capiz gives it by the number of the source and its own, and not one that nobody has', async () => {
  const { state, act } = await begin('web-pictures');
  await act.open({ chat: LEASE });
  const [{ n, pictures }] = state.open.sources;
  const { mime, base64 } = await act.webPicture({ chat: LEASE, n, k: pictures[0].k });
  assert.ok(mime.startsWith('image/') && base64);
  await assert.rejects(act.webPicture({ chat: LEASE, n, k: 3 }), { message: 'gone' });
  const small = await begin('web-pictures', { window: LEASE });
  await small.act.open({ chat: LEASE });
  assert.ok((await small.act.webPicture({ chat: LEASE, n, k: 1 })).base64);
});

test('settings, model and key: the answer is in the state when the promise resolves', async () => {
  const { act, state } = await begin('key');
  await act.keySet({ key: 'made-up-key-0000' });
  assert.deepEqual([state.key.saved, state.omlx.state], [true, 'ready']);
  await act.prefsSet({ textSize: 17 });
  assert.equal(state.prefs.textSize, 17);
  await act.omlxLoad({ model: 'Demo-24B-4bit' });
  assert.ok(state.omlx.models[1].loading || state.omlx.models[1].loaded);
});

test('the key for the search service: the page learns whether there is one, and a small window can neither save nor remove it', async () => {
  const { act, state, target } = await begin('web');
  const [none, saved] = [{ saved: false, error: null }, { saved: true, error: null }];
  await act.searchKey({ service: 'firecrawl', key: 'made-up-key-0000' });
  assert.deepEqual(state.search, { tavily: none, firecrawl: saved });
  target.__hsLocalChat.push({ v: 1, seq: 1e6, events: [{ t: 'searchKey', search: { tavily: { saved: true, error: 'web_used' }, firecrawl: saved } }] });
  await act.searchKey({ service: 'tavily', key: null });
  assert.deepEqual(state.search, { tavily: none, firecrawl: saved });
  await act.prefsSet({ searchFirst: 'firecrawl' });
  assert.equal(state.prefs.searchFirst, 'firecrawl');
  await assert.rejects(act.prefsSet({ searchFirst: 'free' }), { message: 'bad_request' });
  await assert.rejects(act.searchKey({ key: 'made-up-key-0000' }), { message: 'bad_request' });
  assert.ok(!JSON.stringify(state).includes('made-up-key-0000'));
  await assert.rejects(act.searchKey({ service: 'tavily', key: 'two words' }), { message: 'bad_request' });
  const small = await begin('window', { window: LEASE });
  assert.deepEqual(small.state.search, { tavily: none, firecrawl: none });
  await assert.rejects(small.act.searchKey({ service: 'tavily', key: null }), { message: 'bad_request' });
});

test('"Answer now" ends the searching, and the answer comes', async () => {
  const { act, bridge, state } = await begin('web');
  const chat = state.chats.find((entry) => !entry.empty).id;
  await act.open({ chat });
  assert.deepEqual(await act.enough({ chat }), { enough: false }, 'nothing is being searched');
  await act.set({ chat, web: true });
  await act.send({ chat, text: 'research', files: [] });
  while (!state.open.live.research) await later();
  assert.deepEqual(await act.enough({ chat }), { enough: true });
  await bridge.quiet();
  const last = state.open.messages.at(-1);
  assert.deepEqual([state.open.live.research, last.end, last.steps.length < 5, last.text.length > 100], [false, 'done', true, true]);
});

test('temporary chats: one empty one, gone by itself, with a draft it stays, and kept it is a chat like the others', async () => {
  const { act, engine, state } = await begin('file');
  const plain = await act.new({});
  const secret = await act.new({ temporary: true });
  assert.deepEqual([plain.temporary, secret.temporary, (await act.new({})).id === plain.id, (await act.new({ temporary: true })).id === secret.id], [false, true, true, true]);
  const known = (id) => state.chats.some((chat) => chat.id === id);
  await act.open({ chat: secret.id });
  await act.open({ chat: LEASE });
  assert.ok(!known(secret.id) && known(plain.id), 'an empty temporary chat goes by itself');
  const next = await act.new({ temporary: true });
  await act.open({ chat: next.id });
  engine.saveDraft('half a question');
  await act.open({ chat: LEASE });
  assert.ok(known(next.id), 'the draft was sent before the other chat opened');
  await assert.rejects(act.set({ chat: next.id, pinned: true }), { message: 'not_now' });
  await act.set({ chat: next.id, temporary: false });
  assert.equal(state.chats.find((chat) => chat.id === next.id).temporary, false);
  await act.delete({ chat: next.id });
  assert.ok(!known(next.id));
});

// ==================== errors, drawing ====================

test('what the button of an error does, on the page and in a small window', () => {
  for (const { code, do: does } of errors) {
    assert.equal(helpOf(code), does, code);
    const small = helpOf(code, { small: true });
    assert.ok(small === null ? does === null : small.startsWith('page:') || WINDOW_COMMANDS.includes(small.slice(5)), code);
  }
  assert.equal(helpOf('not_loaded', { small: true }), 'chat.window.main');
  assert.equal(helpOf('no_model', { small: true }), 'chat.window.main');
  assert.equal(helpOf('cut', { small: true }), 'chat.more');
  assert.equal(helpOf('constructor'), null);
});

test('one drawing for many events, none while the page is hidden, and all of it when it is back', async () => {
  const { bridge, engine, act } = await begin('file');
  await act.open({ chat: LEASE });
  const id = engine.state.open.messages.at(-1).id;
  const drawn = [];
  const heard = [];
  let hidden = false;
  const link = collect(engine, { draw: (note) => drawn.push(note), heard: (entry) => heard.push(entry.key), paused: () => hidden, onFrame: (run) => setTimeout(run, 5) });
  for (let i = 0; i < 100; i += 1) bridge.emit([{ t: 'text', chat: LEASE, message: id, add: 'x' }]);
  await later(20);
  assert.equal(drawn.length, 1);
  assert.ok(drawn[0].onlyGrew && drawn[0].has('text') && !drawn[0].has('live') && drawn[0].messages.has(id));
  hidden = true;
  bridge.emit([{ t: 'text', chat: LEASE, message: id, add: 'x' }, { t: 'show', chat: LEASE }]);
  await later(20);
  assert.equal(drawn.length, 1);
  assert.deepEqual(heard.slice(-2), ['text', 'show']);
  hidden = false;
  link.redraw();
  assert.ok(drawn[1].all && drawn[1].has('anything'));
  link.stop();
  bridge.emit([{ t: 'show', chat: LEASE }]);
  assert.equal(heard.length, 102);
  assert.ok(new Note().empty && !new Note().onlyGrew);
});

test('a listener that throws stops neither the others nor Capiz', async () => {
  const { engine, bridge, state } = await begin('file');
  const { warn } = console;
  let told = 0;
  console.warn = () => { told += 1; };
  try {
    engine.subscribe(() => { throw new Error('broken'); });
    let after = 0;
    engine.subscribe(() => { after += 1; });
    bridge.emit([{ t: 'key', saved: false }]);
    assert.deepEqual([state.key.saved, after, told], [false, 1, 1]);
  } finally { console.warn = warn; }
});
