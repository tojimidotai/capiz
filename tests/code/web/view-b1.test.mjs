// What the conversation decides without drawing (Capiz/Web/studio/pages/code/talk-model.mjs): what belongs to a request, what
// stays untouched while it works, the sentence of the card, how it ends, and what a button sends again.
// Run: zsh tests/code/kit/js-run.sh tests/code/web/view-b1.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as talk from '../../../Capiz/Web/studio/pages/code/talk-model.mjs';
import strings from '../../../Capiz/Web/studio/pages/code/strings-talk.mjs';

const user = (id, request, text = 'Make it blue', set = {}) => ({ id, kind: 'user', request, at: 1, text, ...set });
const step = (id, request, set = {}) => ({ id, kind: 'step', request, at: 1, tool: 'read', title: 'Read', target: 'a.js', state: 'done', ...set });
const answer = (id, request, text = 'Done.', done = true) => ({ id, kind: 'answer', request, at: 1, text, done });
const thinking = (id, request, text = 'Hm.', done = true) => ({ id, kind: 'thinking', request, at: 1, text, done });
const notice = (id, request, set = {}) => ({ id, kind: 'notice', request, at: 1, level: 'info', text: 'x', ...set });
const result = (id, request, set = {}) => ({ id, kind: 'result', request, at: 1, state: 'completed', ms: 5000, files: 1, summary: '', checks: [], point: true, ...set });
const one = (...items) => talk.talksOf(items)[0];

test('items become requests, in their order', () => {
  const talks = talk.talksOf([user('a', 1), step('b', 1), result('c', 1), user('d', 2), user('e', 2, 'and green'), result('f', 2, { gone: true })]);
  assert.deepEqual(talks.map(({ key, request, start, items }) => [key, request, start, items.length]), [['a', 1, 0, 3], ['d', 2, 3, 3]]);
  assert.equal(talks[1].first.id, 'd', 'a message said while it worked is not a new request');
  assert.equal(talks[0].result.id, 'c');
  assert.deepEqual(talk.talksOf([]), []);
  assert.equal(talk.talksOf([step('x', 4)])[0].first, null, 'older items can begin in the middle of a request');
});

test('a number that a command left free belongs to the next request', () => {
  const talks = talk.talksOf([user('a', 3, '/usage'), notice('b', 3), user('c', 3, 'Make it blue'), step('d', 3)]);
  assert.deepEqual(talks.map((entry) => entry.key), ['a', 'c']);
  // A command that did something keeps its number, so a message in between stays with it.
  assert.equal(talk.talksOf([user('a', 3, '/fix'), step('b', 3), user('c', 3, 'and this')]).length, 1);
});

test('while it works the earlier requests stay the same objects', () => {
  const items = [user('a', 1), result('b', 1), user('c', 2), answer('d', 2, 'He', false)];
  const before = talk.followTalks(null, items, null);
  items[3] = answer('d', 2, 'Hello', false);
  const next = talk.followTalks(before, items, new Set(['d']));
  assert.equal(next.talks[0], before.talks[0]);
  assert.notEqual(next.talks[1], before.talks[1]);
  assert.equal(next.talks[1].items[1].text, 'Hello');
  items.push(result('e', 2), user('f', 3));
  const more = talk.followTalks(next, items, new Set(['e', 'f']));
  assert.equal(more.talks[0], before.talks[0]);
  assert.deepEqual(more.talks, talk.talksOf(items), 'the short way gives the same as reading everything');
});

test('a change further up, older items or an unknown change read everything again', () => {
  const items = [user('a', 1), result('b', 1), user('c', 2)];
  const before = talk.followTalks(null, items, null);
  items[1] = result('b', 1, { files: 7 });
  assert.equal(talk.followTalks(before, items, new Set(['b'])).talks[0].result.files, 7);
  assert.equal(talk.followTalks(before, items, new Set(['b', 'c'])).talks[0].result.files, 7);
  assert.equal(talk.followTalks(before, items, new Set()).talks[0].result.files, 7);
  const older = [user('0', 0), ...items];
  assert.equal(talk.followTalks(before, older, new Set(['c'])).talks.length, 3);
  assert.deepEqual(talk.followTalks(before, [], null), { talks: [], first: null, count: 0 });
});

test('10,000 items: one more word costs next to nothing', () => {
  const items = [];
  for (let i = 0; i < 2000; i += 1) items.push(user(`u${i}`, i), step(`s${i}`, i), step(`t${i}`, i), answer(`a${i}`, i), result(`r${i}`, i));
  items.push(user('now', 2000), answer('words', 2000, '', false));
  let state = talk.followTalks(null, items, null);
  const start = performance.now();
  for (let i = 0; i < 200; i += 1) { items[items.length - 1] = answer('words', 2000, 'x'.repeat(i), false); state = talk.followTalks(state, items, new Set(['words'])); }
  assert.ok(performance.now() - start < 200, 'under 1 ms each');
  assert.equal(state.talks.length, 2001);
});

test('what was done: helpers once, empty texts not at all, the last words count', () => {
  const work = talk.workOf(one(user('a', 1), step('b', 1), step('c', 1, { helper: 'h' }), step('d', 1, { helper: 'h' }), answer('e', 1, 'First'), answer('f', 1, 'Last'), answer('g', 1, '  '), thinking('h', 1), notice('i', 1, { level: 'error', code: 'model_error' })));
  assert.deepEqual([work.steps, work.helpers, work.answer.id, work.thought.id, work.failed.id], [3, 1, 'f', 'h', 'i']);
  const list = one(user('a', 1), step('b', 1), answer('c', 1, 'On the way'), answer('d', 1, 'End'));
  assert.deepEqual(talk.logOf(list, list.items[3]).map((item) => item.id), ['b', 'c'], 'the answer shown on its own is not in the details again');
});

test('the sentence says only what is known', () => {
  const open = (phase, live = {}, session = {}) => ({ session: { phase, ...session }, live });
  const key = (state, list) => talk.headlineOf(state, list).key;
  assert.equal(key(open('starting'), null), 'talkNowStarting');
  assert.equal(key(open('working'), null), 'talkNowReading');
  assert.equal(key(open('working'), one(user('a', 1))), 'talkNowReading');
  assert.equal(key(open('working'), one(user('a', 1), step('b', 1))), 'talkNowNext');
  assert.equal(key(open('working'), one(user('a', 1), thinking('b', 1, 'Hm', false))), 'talkNowThinking');
  assert.equal(key(open('working', { retry: { attempt: 2, at: 1 } }), one(user('a', 1), step('b', 1, { state: 'running' }))), 'talkNowRetry');
  assert.equal(key(open('working', {}, { background: true }), one(user('a', 1), answer('b', 1))), 'talkNowBackground');
  const both = one(user('a', 1), step('b', 1, { state: 'running', title: 'Its own step' }), step('c', 1, { state: 'running', title: 'A helper', helper: 'h' }));
  assert.equal(talk.headlineOf(open('working'), both).text, 'Its own step', 'the step of the agent itself comes before a helper');
  const after = one(user('a', 1), step('b', 1, { state: 'running', title: 'Old' }), result('c', 1));
  assert.equal(key(open('working'), after), 'talkNowReading', 'steps before the result are over');
});

test('how it ends', () => {
  const end = (set, look, ...steps) => talk.endOf(one(user('a', 1), ...steps, result('z', 1, set)), look);
  assert.equal(end({ files: 0 }), 'small');
  assert.equal(end({ files: 1 }, {}, step('b', 1), step('c', 1)), 'small');
  assert.equal(end({ files: 1 }, {}, ...'bcdef'.split('').map((id) => step(id, 1))), 'done');
  assert.equal(end({ files: 2 }), 'done');
  assert.equal(end({ state: 'stopped' }), 'stopped');
  assert.equal(end({ state: 'error' }), 'error');
  assert.equal(end({}, { phase: 'broken' }), 'broken');
  assert.equal(end({ files: 2 }, { newest: false, phase: 'broken' }), 'done', 'only the newest request shows that it broke');
  assert.equal(talk.endOf(null, { phase: 'broken' }), 'broken', 'it can break before the first item');
  assert.equal(talk.endOf(one(user('a', 1))), '');
  assert.equal(talk.endOf(one(user('a', 1, 'x', { gone: true }), result('b', 1, { gone: true }))), 'back');
});

test('checks: passed and looked at are never mixed up, none is not "passed"', () => {
  const words = (...states) => talk.checkWords(states.map((state, i) => ({ id: String(i), title: 'x', state })));
  assert.deepEqual(words().main, ['talkChecksNone', 0]);
  assert.deepEqual(words('ok', 'running', 'running'), { main: ['talkChecksRunning', 0], more: ['talkChecksSoFar', 1, 3], warn: false });
  assert.deepEqual(words('ok', 'ok', 'look'), { main: ['talkChecksOk', 2], more: ['talkChecksLook', 1], warn: true });
  assert.deepEqual(words('ok').more, ['talkChecksAll', 0]);
  assert.deepEqual(words('ok', 'skipped').more, ['talkChecksSkipped', 1], 'a skipped check is said');
  assert.deepEqual(words('look').main, ['talkChecksLook', 1]);
  assert.deepEqual(words('skipped').main, ['talkChecksSkipped', 1]);
});

test('"Try again" repeats a request only when nothing was done yet', () => {
  assert.deepEqual(talk.repeatOf(one(user('a', 1), result('b', 1, { state: 'error' }))), { text: 'Make it blue' });
  assert.deepEqual(talk.repeatOf(one(user('a', 1, 'This', { point: { selector: 'h1', text: 'Hi' } }))), { text: 'This', point: { selector: 'h1', text: 'Hi' } });
  assert.equal(talk.repeatOf(one(user('a', 1), step('b', 1))), null);
  assert.equal(talk.repeatOf(one(user('a', 1, 'This', { images: 1 }))), null, 'pictures would be missing');
  assert.equal(talk.repeatOf(null), null);
});

test('a long to-do list shows the part around the current step', () => {
  const tasks = Array.from({ length: 20 }, (_, i) => ({ text: `Step ${i}`, state: i < 9 ? 'done' : i === 9 ? 'now' : 'open' }));
  const todos = [{ name: 'All', tasks }];
  const { rows, before, after } = talk.todoRows({ todos });
  assert.equal(rows.length, 8);
  assert.equal(before + rows.length + after, 20);
  assert.ok(rows.some((row) => row.state === 'now'));
  assert.ok(rows.every((row) => row.group === ''), 'one group needs no heading');
  assert.equal(talk.todoRows({ todos }, { all: true }).rows.length, 20);
  const groups = [{ name: 'First', tasks: [{ text: 'a', state: 'done' }, { text: 'x', state: 'dropped' }] }, { name: 'Then', tasks: [{ text: 'b', state: 'now' }, { text: 'c', state: 'open' }] }];
  assert.deepEqual(talk.todoRows({ todos: groups }).rows.map((row) => [row.text, row.group]), [['a', 'First'], ['b', 'Then'], ['c', '']], 'dropped ones are left out');
  assert.deepEqual(talk.todoRows({ todos: [] }), { rows: [], before: 0, after: 0 });
  assert.deepEqual(talk.piecesOf({ done: 50, total: 100 }), { total: 40, done: 20 });
  assert.deepEqual(talk.piecesOf({ done: 0, total: 0 }), { total: 1, done: 0 });
});

test('a growing answer: finished blocks are the same as in the whole text', () => {
  const text = 'One.\n\n- a\n\n- b\n\nTwo.\n\n```js\nlet a;\n\nlet b;\n```\n\nThree.\n\nFour';
  let until = 0;
  for (let i = 1; i <= text.length; i += 1) {
    const next = talk.settledUntil(text.slice(0, i), until);
    assert.ok(next >= until && next <= i);
    const open = (text.slice(0, next).match(/```/g) || []).length;
    assert.equal(open % 2, 0, `never cut inside a code block (at ${i})`);
    until = next;
  }
  assert.equal(text.slice(until), 'Four');
  assert.equal(talk.settledUntil('- a\n\n- b\n\n  more'), 0, 'a list goes on after an empty line');
});

test('the last thought is one short line', () => {
  assert.equal(talk.lastThought('First.\n\nThe  last\none.\n\n'), 'The last one.');
  assert.equal(Array.from(talk.lastThought('ü'.repeat(500), 20)).length, 20);
  assert.equal(talk.lastThought(''), '');
});

test('every text key that the model names has a text', () => {
  for (const key of ['talkNowStarting', 'talkNowSaving', 'talkNowStopping', 'talkNowWrapping', 'talkNowRestoring', 'talkNowRetry', 'talkNowTidying', 'talkNowReading', 'talkNowThinking', 'talkNowAnswer', 'talkNowNext', 'talkNowBackground', 'talkStepNameless', 'talkChecksNone', 'talkChecksNoneWhy', 'talkChecksRunning', 'talkChecksSoFar', 'talkChecksOk', 'talkChecksLook', 'talkChecksSkipped', 'talkChecksAll']) assert.ok(strings[key], key);
});

test('what a finished request can show: a page first, else the Mac app', () => {
  assert.deepEqual(talk.offerOf('p', { pages: ['index.html', 'b.html'], ports: [], apps: ['A.app'] }, 'b.html'), { project: 'p', path: 'b.html', app: 'A.app', web: true });
  assert.equal(talk.offerOf('p', { pages: ['index.html'], ports: [], apps: [] }, 'gone.html').path, 'index.html');
  assert.equal(talk.offerOf('p', { pages: [], ports: [{ port: 5173, name: 'node' }], apps: ['A.app'] }).web, true);
  assert.deepEqual(talk.offerOf('p', { pages: [], ports: [], apps: ['out/Focus Timer.app'] }), { project: 'p', path: undefined, app: 'out/Focus Timer.app', web: false });
  assert.equal(talk.offerOf('p', { pages: [], ports: [], apps: [] }), null);
  assert.ok(strings.talkOpenApp.includes('{name}'));
});
