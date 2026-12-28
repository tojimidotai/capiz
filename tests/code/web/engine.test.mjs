// engine.mjs: the page's side of the bridge, against the examples of the contract and against mock-bridge.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEngine, COMMANDS } from '../../../Capiz/Web/studio/pages/code/engine.mjs';
import { createMockBridge, shopWorld, accepts, SESSION, OLDER } from './mock-bridge.mjs';

const read = (name) => JSON.parse(readFileSync(new URL(`../contract/${name}`, import.meta.url), 'utf8'));
const commands = read('commands.json'), events = read('events.json'), errors = read('errors.json'), refused = read('refused.json');
const HELLO = commands['code.hello'][0].answer;
const WATCH = commands['code.watch'][0];
const later = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** An engine on a bridge of its own, started, with a session open and all notes written down. */
async function begin({ world, open = SESSION, ...options } = {}) {
  const bridge = createMockBridge(world ?? shopWorld(), { target: {}, ...options });
  const engine = createEngine({ call: bridge.call, target: bridge.target });
  const notes = [];
  engine.subscribe((note) => notes.push(note));
  await engine.start();
  if (open) await engine.act.watch({ session: open });
  return { bridge, engine, state: engine.state, act: engine.act, notes };
}
/** An engine whose commands are answered by `answer(command, payload)`; `push` plays Capiz. */
function bare(answer, more = {}) {
  const target = {};
  const calls = [];
  const engine = createEngine({ target, call: async (command, payload) => { calls.push({ command, payload }); return structuredClone(await answer(command, payload)); }, ...more });
  let seq = HELLO.seq;
  return { engine, state: engine.state, calls, target, push: (list, number) => target.__hsCode.push({ v: 1, seq: number ?? (seq += 1), events: structuredClone([].concat(list)) }) };
}
/** What the page knows has to be what Capiz knows. */
function same({ bridge, state }, about) {
  const { world } = bridge;
  const sorted = (list) => structuredClone(list).sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const key of ['omp', 'omlx', 'key', 'prefs']) assert.deepEqual(state[key], world[key], `${about}: ${key}`);
  for (const key of ['projects', 'sessions', 'asks']) assert.deepEqual(sorted(state[key]), sorted(world[key]), `${about}: ${key}`);
  if (!state.open) return;
  const { items, live } = world.snapshots[state.open.id];
  assert.deepEqual(state.open.items, items, `${about}: items`);
  assert.deepEqual(state.open.live, { ...live, phase: state.open.session.phase }, `${about}: live`);
  for (const item of items) assert.equal(state.open.find(item.id), state.open.items[items.indexOf(item)], `${about}: find`);
}

test('the engine knows every command of the contract, and sends each as it is', async () => {
  assert.deepEqual([...COMMANDS].map((name) => `code.${name}`).sort(), Object.keys(commands).sort());
  for (const [command, examples] of Object.entries(commands)) {
    for (const { payload, answer } of examples) {
      const { engine, calls } = bare((name) => (name === 'code.hello' ? HELLO : name === command ? answer : WATCH.answer));
      await engine.start();
      await engine.act.watch(WATCH.payload);
      calls.length = 0;
      if (command === 'code.hello') continue;
      assert.deepEqual(await engine.call(command, payload), answer, command);
      assert.deepEqual(calls, [{ command, payload }], command);
    }
  }
});

test('no payload has a key "op", and a key without a value is left out', async () => {
  const { engine, calls } = bare(() => null);
  await assert.rejects(engine.act.send({ op: 'stop', text: 'x' }), { message: 'bad_request' });
  assert.deepEqual(calls, []);
  await engine.act.watch({ session: null, op: 'stop' });
  await engine.act.sessionNew({ project: 'shop-1', name: undefined });
  assert.deepEqual(calls.map((entry) => entry.payload), [{ session: null }, { project: 'shop-1' }]);
  await assert.rejects(engine.call('code.nothing', {}), { message: 'bad_request' });
});

test('every event of the contract is understood', async () => {
  const warn = console.warn;
  const warnings = [];
  console.warn = (...words) => warnings.push(words);
  try {
    for (const [name, examples] of Object.entries(events)) {
      const { engine, push, state } = bare((command) => (command === 'code.hello' ? HELLO : WATCH.answer));
      await engine.start();
      await engine.act.watch(WATCH.payload);
      const notes = [];
      engine.subscribe((note) => notes.push(note.key));
      for (const event of examples) push(event);
      assert.ok(notes.length || ['text', 'out', 'check'].includes(name), `${name} changed nothing`);
      assert.equal(state.phase, 'ready', name);
    }
  } finally { console.warn = warn; }
  assert.deepEqual(warnings, []);
});

test('start: waiting, then ready with everything that Capiz says', async () => {
  const { engine, state } = bare(() => HELLO);
  assert.equal(state.phase, 'waiting');
  await engine.start();
  for (const key of ['omp', 'omlx', 'key', 'prefs', 'projects', 'sessions', 'asks']) assert.deepEqual(state[key], HELLO[key], key);
  assert.deepEqual([state.phase, state.error, state.open], ['ready', null, null]);
});

test('start: a failed or strange greeting is a state, not an exception, and can be tried again', async () => {
  let answer = () => { throw new Error('omlx_down'); };
  const { engine, state } = bare(() => answer());
  await engine.start();
  assert.deepEqual([state.phase, state.error], ['failed', 'omlx_down']);
  answer = () => ({});
  await engine.start();
  assert.equal(state.phase, 'failed');
  answer = () => HELLO;
  await engine.start();
  assert.deepEqual([state.phase, state.error], ['ready', null]);
});

test('batches that come before the greeting is answered: the newer ones count, the older ones are part of it', async () => {
  let answer;
  const { engine, state, push } = bare(() => new Promise((resolve) => { answer = resolve; }));
  const started = engine.start();
  push({ t: 'key', saved: false }, HELLO.seq);
  push({ t: 'preview', preview: { state: 'open', path: 'a.html', size: 'phone', point: false } }, HELLO.seq + 1);
  assert.equal(state.preview.state, 'closed');
  answer(HELLO);
  await started;
  assert.deepEqual([state.key, state.preview.path], [HELLO.key, 'a.html']);
});

test('a missing batch: the engine asks for everything again and is right afterwards', async () => {
  const all = await begin();
  const { bridge, state, act } = all;
  bridge.lose(1);
  bridge.emit([{ t: 'item', session: SESSION, item: { id: 'i-99', kind: 'answer', request: 3, at: Date.now(), text: 'lost', done: true, end: 'stop' } }]);
  assert.equal(state.open.find('i-99'), null);
  bridge.emit([{ t: 'key', saved: false }]);
  await later(1100);
  assert.deepEqual(bridge.calls.map((entry) => entry.command), ['code.hello', 'code.watch', 'code.hello', 'code.watch']);
  assert.equal(state.open.find('i-99').text, 'lost');
  same(all, 'after the gap');
  await act.keySet({ key: 'test-key-1' });
  await bridge.quiet();
  same(all, 'and it goes on');
});

test('many missing batches do not make many greetings, and one during a greeting is not forgotten', async () => {
  let clock = 0;
  const timers = [];
  const waiting = [];
  const { engine, state, calls, push } = bare(() => new Promise((resolve) => waiting.push(resolve)), { now: () => clock, setTimer: (fn, ms) => timers.push({ fn, ms }) });
  const started = engine.start();
  waiting.shift()(HELLO);
  await started;
  push([], HELLO.seq + 5);
  push([], HELLO.seq + 9);
  assert.deepEqual([calls.length, timers.map((timer) => timer.ms)], [1, [1000]], 'the first greeting was just now');
  clock = 1000;
  const second = timers.shift().fn();
  push({ t: 'key', saved: false }, HELLO.seq + 10);
  push({ t: 'key', saved: false }, HELLO.seq + 12);
  waiting.shift()({ ...HELLO, seq: HELLO.seq + 9 });
  await second;
  await later();
  assert.equal(timers.length, 1, 'number 11 is missing, so once more');
  clock = 2000;
  const third = timers.shift().fn();
  waiting.shift()({ ...HELLO, seq: HELLO.seq + 12, key: { saved: false } });
  await third;
  push({ t: 'key', saved: true }, HELLO.seq + 13);
  assert.deepEqual([calls.length, timers.length, state.key.saved], [3, 0, true]);
});

test('a whole request: the page knows at every moment what Capiz knows', async () => {
  for (const words of ['Add prices', 'Add prices with helpers and a goal in the background', 'This is an error', 'crash please']) {
    const all = await begin();
    const { bridge, state, act, notes } = all;
    const phases = [];
    all.engine.subscribe(({ key }) => { if (key === 'live' && phases.at(-1) !== state.open.live.phase) phases.push(state.open.live.phase); });
    await act.send({ session: SESSION, text: words, when: 'now' });
    await bridge.quiet();
    same(all, words);
    const result = state.open.items.at(-1);
    assert.equal(result.kind, 'result');
    if (words.startsWith('crash')) { assert.deepEqual([state.open.session.phase, state.open.session.error], ['broken', 'stopped_itself']); continue; }
    assert.deepEqual(phases, ['saving', 'working', 'wrapping', 'idle'], words);
    assert.ok(notes.some((note) => note.key === 'text' && note.add), 'text comes in pieces');
    if (words === 'Add prices') assert.deepEqual(result.checks.map((check) => check.state), ['ok', 'look', 'skipped']);
  }
});

test('questions of every kind: the request waits, takes the answer and goes on', async () => {
  const answers = { command: { value: 'Approve' }, edit: { value: 'Deny' }, plan: { value: 'Approve and execute' }, form: { data: { colour: 'blue', title: 'Shop' } }, choose: { value: 'Green' }, many: { value: 'Done' }, confirm: { yes: true }, name: { value: 'Corner shop' }, secret: { value: 'only for this test' }, long: { cancel: true } };
  for (const [word, answer] of Object.entries(answers)) {
    const all = await begin();
    const { bridge, state, act } = all;
    await act.send({ session: SESSION, text: `Please ${word}`, when: 'now' });
    await bridge.quiet();
    assert.deepEqual([state.open.live.phase, state.open.session.asks, state.open.asks.length], ['waiting', 1, 1], word);
    same(all, `${word}, asked`);
    const ask = state.open.asks[0];
    await act.answer({ session: SESSION, ask: ask.id, ...answer });
    await later(20);
    await bridge.quiet();
    assert.deepEqual([state.open.live.phase, state.asks.length], ['idle', 0], word);
    if (word === 'edit') assert.equal(state.open.items.findLast((item) => item.kind === 'step').state, 'refused');
    same(all, `${word}, answered`);
    await assert.rejects(act.answer({ session: SESSION, ask: ask.id, ...answer }), { message: 'ask_gone' });
  }
});

test('stopping gives the waiting messages back and ends the request', async () => {
  const all = await begin();
  const { bridge, state, act } = all;
  await act.send({ session: SESSION, text: 'A command, please', when: 'now' });
  await bridge.quiet();
  await act.send({ session: SESSION, text: 'And then this', when: 'after' });
  await bridge.quiet();
  assert.deepEqual(state.open.live.queue.map((entry) => entry.text), ['And then this']);
  assert.deepEqual(await act.stop({ session: SESSION }), { waiting: [{ text: 'And then this', when: 'after' }] });
  await bridge.quiet();
  assert.deepEqual([state.open.live.phase, state.asks.length, state.open.live.queue.length, state.open.items.at(-1).state], ['idle', 0, 0, 'stopped']);
  same(all, 'stopped');
});

test('watching: a place to show at once, the last click wins, a session that is gone closes', async () => {
  const waiting = [];
  const { engine, state } = bare((command, { session }) => (command === 'code.hello' ? HELLO : new Promise((resolve, reject) => waiting.push({ session, reject, resolve: () => resolve({ ...WATCH.answer, session: { ...WATCH.answer.session, id: session } }) }))));
  await engine.start();
  const first = engine.act.watch({ session: SESSION });
  assert.deepEqual([state.open.id, state.open.loading, state.open.items, state.open.live.queue], [SESSION, true, [], []]);
  const second = engine.act.watch({ session: OLDER });
  waiting[1].resolve();
  await second;
  waiting[0].resolve();
  await first;
  assert.deepEqual([state.open.id, state.open.loading], [OLDER, false]);
  const third = engine.act.watch({ session: SESSION });
  waiting[2].reject(new Error('not_now'));
  await assert.rejects(third, { message: 'not_now' });
  assert.equal(state.open, null);
  const fourth = engine.act.watch({ session: SESSION });
  const none = engine.act.watch({ session: null });
  waiting[3].resolve();
  await fourth;
  assert.equal(state.open, null);
  void none;
});

test('another session tells only its state and its questions', async () => {
  const all = await begin({ open: OLDER });
  const { bridge, state, act } = all;
  await act.send({ session: SESSION, text: 'A command, please', when: 'now' });
  await bridge.quiet();
  assert.deepEqual([state.open.items, state.open.asks, state.asks.length], [[], [], 1]);
  await act.answer({ session: SESSION, ask: state.asks[0].id, value: 'Approve' });
  await later(20);
  await bridge.quiet();
  const other = () => state.sessions.find((session) => session.id === SESSION);
  assert.deepEqual([other().phase, other().unread], ['idle', true]);
  await act.watch({ session: SESSION });
  await bridge.quiet();
  assert.equal(other().unread, false);
  same(all, 'opened afterwards');
});

test('older items come in front, once, and changes to items that are not loaded stay out', async () => {
  const items = Array.from({ length: 450 }, (_, i) => ({ id: `i-${i}`, kind: 'answer', request: 1, at: 1000 + i, text: `${i}`, done: true, end: 'stop' }));
  const { bridge, state, act } = await begin({ world: shopWorld({ snapshots: { [SESSION]: { items } } }) });
  assert.deepEqual([state.open.items.length, state.open.items[0].id, state.open.older], [200, 'i-250', true]);
  bridge.emit({ t: 'item', session: SESSION, item: { ...items[10], gone: true } });
  assert.equal(state.open.items.length, 200);
  await act.items({ session: SESSION, before: 'i-250', limit: 200 });
  await act.items({ session: SESSION, before: 'i-250', limit: 200 });
  assert.deepEqual([state.open.items.length, state.open.items[0].id, state.open.older], [400, 'i-50', true]);
  await act.items({ session: SESSION, before: 'i-50', limit: 200 });
  assert.deepEqual([state.open.items.map((item) => item.id), state.open.older], [items.map((item) => item.id), false]);
  assert.equal(state.open.find('i-10').gone, true);
  bridge.emit({ t: 'text', session: SESSION, id: 'i-10', add: '!' });
  assert.equal(state.open.items[10].text, '10!');
});

test('a side question shows at once and keeps its answer when the session is loaded again', async () => {
  const { bridge, state, act, engine } = await begin();
  const asked = act.aside({ session: SESSION, question: 'What does it do?' });
  assert.deepEqual(state.open.aside, { id: null, question: 'What does it do?', text: '', done: false });
  await asked;
  await bridge.quiet();
  const { id, ...rest } = state.open.aside;
  assert.ok(id);
  assert.deepEqual(rest, { question: 'What does it do?', text: 'It opens the list.', done: true });
  await engine.start();
  assert.equal(state.open.aside.text, 'It opens the list.');
  const failing = await begin({ fail: 'not_now' });
  await assert.rejects(failing.act.aside({ session: SESSION, question: 'And?' }), { message: 'not_now' });
  assert.equal(failing.state.open.aside, null);
});

test('going back: items are marked, the text of the request comes back once as a draft', async () => {
  const all = await begin();
  const { bridge, state, act, engine, notes } = all;
  await act.restoreGo({ project: 'shop-1', request: 3, replaceYours: false });
  await bridge.quiet();
  assert.ok(state.open.items.every((item) => item.gone));
  assert.ok(notes.some((note) => note.key === 'restore' && note.id === 'shop-1') && notes.some((note) => note.key === 'draft' && note.id === SESSION));
  assert.deepEqual([engine.takeDraft(SESSION), engine.takeDraft(SESSION)], [{ text: 'Add a price page.', images: [] }, null]);
  same(all, 'gone back');
});

test('projects and sessions that go take everything with them', async () => {
  const all = await begin();
  const { bridge, state, act } = all;
  const made = await act.sessionNew({ project: 'shop-1' });
  assert.equal(state.sessions[0].id, made.id, 'the new session is there when the command is answered');
  await act.sessionDelete({ session: SESSION });
  assert.deepEqual([state.open, state.sessions.length], [null, 2]);
  await bridge.quiet();
  same(all, 'session gone');
  await act.watch({ session: OLDER });
  await act.projectRemove({ project: 'shop-1' });
  await bridge.quiet();
  assert.deepEqual([state.open, state.projects, state.sessions], [null, [], []]);
});

test('settings, models and preview: the answer is in the state before the promise resolves', async () => {
  const { bridge, state, act } = await begin();
  await act.prefsSet({ mode: 'full-speed' });
  assert.equal(state.prefs.mode, 'full-speed');
  await act.modeSet({ session: SESSION, mode: 'ask-first' });
  assert.equal(state.open.session.mode, 'ask-first');
  await act.omlxLoad({ model: 'mock-eyes' });
  assert.equal(state.omlx.state, 'loading');
  await act.previewOpen({ project: 'shop-1', path: 'prices.html' });
  assert.equal(state.preview.state, 'opening');
  await bridge.quiet();
  assert.deepEqual([state.omlx.state, state.preview.state], ['ready', 'open']);
  bridge.emit({ t: 'point', point: { tag: 'h1', selector: 'h1', text: 'Shop', rect: [0, 0, 10, 10] } });
  await act.send({ session: SESSION, text: 'Bigger', when: 'now', point: state.point });
  assert.equal(state.point, null, 'the part went with the message');
  await act.previewClose();
  assert.equal(state.preview.state, 'closed');
});

test('checks that run again show in the newest result', async () => {
  const all = await begin();
  const { bridge, state, act } = all;
  const check = () => state.open.items.at(-1).checks.find((entry) => entry.id === 'tests').state;
  await act.checksRun({ session: SESSION, ids: ['tests'] });
  assert.equal(check(), 'running');
  await bridge.quiet();
  assert.equal(check(), 'ok');
});

test('an error is always one of the codes, whatever the bridge throws', async () => {
  for (const { code } of errors) {
    const { act } = await begin({ fail: code });
    await assert.rejects(act.stop({ session: SESSION }), (error) => error instanceof Error && error.message === code);
  }
  for (const thrown of ['not_now', { message: 'not_now' }, new Error('not_now')]) {
    const { engine } = bare(() => { throw thrown; });
    await assert.rejects(engine.act.stop({ session: SESSION }), (error) => error instanceof Error && error.message === 'not_now');
  }
});

test('a broken listener or a strange event stops nothing', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { engine, state, push, target } = bare((command) => (command === 'code.hello' ? HELLO : WATCH.answer));
    engine.subscribe(() => { throw new Error('view'); });
    let heard = 0;
    const off = engine.subscribe(() => { heard += 1; });
    await engine.start();
    await engine.act.watch(WATCH.payload);
    push([{ t: 'weather' }, { t: 'constructor' }, null, { t: 'session' }, { t: 'ask', ask: null }, { t: 'key', saved: false }]);
    assert.equal(state.key.saved, false);
    off();
    const before = heard;
    push({ t: 'key', saved: true });
    assert.deepEqual([heard, state.key.saved], [before, true]);
    engine.stop();
    assert.equal(target.__hsCode, undefined);
  } finally { console.warn = warn; }
});

test('10,000 items and a long answer stay fast', async () => {
  const items = Array.from({ length: 10000 }, (_, i) => ({ id: `i-${i}`, kind: 'answer', request: 1, at: 1000 + i, text: 'x', done: true, end: 'stop' }));
  const { engine, state, push } = bare((command) => (command === 'code.hello' ? HELLO : { ...WATCH.answer, items, older: false }));
  await engine.start();
  await engine.act.watch(WATCH.payload);
  const start = performance.now();
  for (let i = 0; i < 10000; i += 1) push({ t: 'text', session: SESSION, id: `i-${i}`, add: 'y' });
  for (let i = 0; i < 10000; i += 1) push({ t: 'text', session: SESSION, id: 'i-9999', add: 'word ' });
  for (let i = 0; i < 10000; i += 1) push({ t: 'item', session: SESSION, item: { ...items[0], id: `n-${i}`, at: 20000 + i } });
  assert.ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`);
  assert.deepEqual([state.open.items.length, state.open.find('i-9999').text.length, state.open.find('i-5').text], [20000, 50002, 'xy']);
});

test('the mock bridge takes and refuses the same payloads as Capiz', async () => {
  for (const [command, examples] of Object.entries(commands)) for (const { payload } of examples) assert.ok(accepts(command, payload), `${command} ${JSON.stringify(payload).slice(0, 200)}`);
  for (const { command, payload } of refused) assert.ok(!accepts(command, payload), `${command} ${JSON.stringify(payload).slice(0, 200)}`);
  const bridge = createMockBridge(shopWorld(), { target: {} });
  await assert.rejects(bridge.call('code.stop', {}), { message: 'bad_request' });
});

test('the mock bridge answers in the shapes of the contract', async () => {
  const keys = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []);
  const session = { session: SESSION }, project = { project: 'shop-1' };
  const payloads = {
    hello: {}, watch: session, items: { ...session, before: 'i-5', limit: 5 }, output: { ...session, item: 'i-10' }, 'prefs.set': { mode: 'ask-first' }, 'omp.look': {}, 'key.set': { key: 'test' },
    'omlx.find': {}, 'omlx.load': { model: 'mock-coder' }, 'omlx.open': {}, 'project.add': {}, 'session.new': project, 'session.rename': { ...session, name: 'x' }, 'session.warm': session,
    'mode.set': { ...session, mode: 'ask-first' }, 'model.set': { ...session, model: 'mock-eyes' }, 'plan.set': { ...session, on: true }, 'goal.set': { ...session, action: 'create', objective: 'x' }, compact: session,
    aside: { ...session, question: 'x' }, 'aside.stop': session, 'helper.stop': { ...session, helper: 'h-1' }, 'helper.tell': { ...session, helper: 'h-1', text: 'x' }, commands: session, changes: { ...session, request: 3 },
    diff: { ...session, request: 3, path: 'index.html' }, 'restore.list': project, 'restore.look': { ...project, request: 3 }, 'checks.run': session, 'preview.find': project, 'preview.open': { ...project, path: 'index.html' },
    'preview.place': { x: 0, y: 0, w: 1, h: 1, radius: 0, visible: true }, 'preview.set': { size: 'phone' }, 'preview.close': {}, show: project, open: { ...project, path: 'index.html' }, pick: session,
    send: { ...session, text: 'x', when: 'now' }, stop: session, 'restore.go': { ...project, request: 3, replaceYours: true }, 'queue.remove': { ...session, id: 'w-1' }, 'omp.download': { version: 'tested' }, 'omp.cancel': {}, 'key.clear': {},
    ...Object.fromEntries(['project.trust', 'abilities', 'skill.set', 'server.add', 'server.set', 'server.remove', 'rules', 'rules.set', 'services', 'services.stop', 'find', 'git', 'git.begin', 'git.save',
      'memory', 'memory.remove', 'picture'].map((name) => [name, commands[`code.${name}`][0].payload])),
    'server.add': { ...commands['code.server.add'][0].payload, name: 'a-new-one' },
    'session.delete': session, 'project.remove': project,
  };
  // Keys that may be missing in CodeTypes.swift and are not in every example.
  const optional = ['error', 'size', 'got', 'version', 'title', 'thinking', 'path', 'port', 'last', 'note', 'brings', 'trust', 'about', 'branch', 'args'];
  const { bridge } = await begin();
  for (const [name, payload] of Object.entries(payloads)) {
    const answer = await bridge.call(`code.${name}`, payload);
    const known = commands[`code.${name}`].map((example) => new Set(keys(example.answer)));
    const all = new Set(known.flatMap((set) => [...set]));
    const always = [...all].filter((key) => known.every((set) => set.has(key)) && !optional.includes(key));
    for (const key of keys(answer)) assert.ok(all.has(key) || optional.includes(key), `${name}: unknown key ${key}`);
    for (const key of always) assert.ok(keys(answer).includes(key), `${name}: ${key} is missing`);
  }
  const missing = Object.keys(commands).map((name) => name.slice(5)).filter((name) => !(name in payloads));
  assert.deepEqual(missing.sort(), ['answer', 'session.retry'], 'these two are played above');
});
