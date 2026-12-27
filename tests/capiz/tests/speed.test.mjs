// The writing speed at the input box (studio/speed.mjs): what counts as writing, what the number says, and the numbers of Agents, for
// which Hermes gives no speed. That Chat and Code send the right numbers is tested in Swift (tests/chat/swift, tests/code/swift).
import test from 'node:test';
import assert from 'node:assert/strict';

const { createAgents, createMeter, guess, short, wordsOf } = await import(new URL('../../../Capiz/Web/studio/speed.mjs', import.meta.url).href);
const say = (key, { n } = {}) => `${key}${n ? ` ${n}` : ''}`;

/** A clock by hand, and `write(target, pieces, ms)`: so many pieces of four letters (one token each), one every `ms`. */
function world() {
  let at = 1000;
  return { clock: () => at, wait: (ms) => { at += ms; }, write(add, pieces, ms) { for (let i = 0; i < pieces; i += 1) { at += ms; add('word'); } } };
}

test('a guess: four letters are a token, and Chinese or Japanese have more tokens than that', () => {
  assert.equal(guess('word'), 1);
  assert.equal(guess(''), 0);
  assert.ok(guess('你好世界') > 2);
});

test('the wait for the first word does not count', () => {
  const w = world(), meter = createMeter(w.clock);
  w.wait(20_000);
  w.write(meter.add, 41, 25);
  assert.equal(Math.round(meter.rate), 40);
});

test('a pause does not count, and neither does an answer that was already there', () => {
  const w = world(), meter = createMeter(w.clock);
  w.write(meter.add, 41, 25);
  w.wait(60_000);
  w.write(meter.add, 41, 25);
  assert.equal(Math.round(meter.rate), 40);
  w.wait(10);
  meter.add('word '.repeat(5000));
  assert.equal(Math.round(meter.rate), 40);
});

test('a few words say nothing yet', () => {
  const w = world(), meter = createMeter(w.clock);
  w.write(meter.add, 4, 25);
  assert.equal(meter.rate, 0);
});

test('what it says: the speed of now while text comes, else the average; nothing without a number', () => {
  assert.deepEqual([4.24, 9.96, 42.4, 118.6].map(short), ['4.2', '10', '42', '119']);
  assert.equal(wordsOf({}, say), null);
  assert.equal(wordsOf({ average: Number.NaN }, say), null);
  assert.equal(wordsOf({ average: Infinity }, say), null);
  assert.deepEqual(wordsOf({ average: 42.2, last: 43 }, say), { text: 'value 42', title: 'average 42 last 43' });
  assert.deepEqual(wordsOf({ now: 39, average: 42 }, say), { text: 'value 39', title: 'now 39 average 42' });
  assert.deepEqual(wordsOf({ average: 42, guessed: true }, say), { text: 'guessed 42', title: 'average 42 how' });
});

test('Agents: each conversation has its own average, tools are no writing, and other events do nothing', () => {
  const w = world(), agents = createAgents(w.clock);
  const seen = [];
  agents.onChange((typing) => seen.push(typing));
  const says = (id) => (text) => agents.heard({ type: 'message.delta', payload: { text } }, id);
  agents.open('a');
  agents.heard({ type: 'message.start' }, 'a');
  w.wait(5000);
  w.write(says('a'), 41, 25);
  assert.equal(Math.round(agents.now.now), 40, 'while it writes');
  agents.heard({ type: 'tool.start', payload: { name: 'terminal' } }, 'a');
  w.wait(2000);
  agents.heard({ type: 'tool.complete' }, 'a');
  w.write(says('a'), 41, 25);
  agents.heard({ type: 'message.complete', payload: { text: 'word' } }, 'a');
  assert.deepEqual([Math.round(agents.now.now), Math.round(agents.now.average), Math.round(agents.now.last)], [0, 40, 40]);

  w.write(says('b'), 41, 50);
  agents.heard({ type: 'message.complete' }, 'b');
  assert.equal(Math.round(agents.now.average), 40, 'the other one is not on the screen');
  agents.open('b');
  assert.equal(Math.round(agents.now.average), 20);

  const count = seen.length;
  for (const event of [null, {}, { type: 'session.usage', payload: { output: 5 } }, { type: 'message.delta' }, { type: 'message.delta', payload: { text: 5 } }]) agents.heard(event, 'c');
  agents.heard({ type: 'message.delta', payload: { text: 'word' } }, '');
  assert.equal(seen.length, count);
  agents.open('c');
  assert.equal(agents.now.average ?? 0, 0);
});
