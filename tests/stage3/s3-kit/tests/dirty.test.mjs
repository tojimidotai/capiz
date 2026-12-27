// s3-kit: the unsaved-changes registry (DESIGN-3 §10.1): register/unregister, isDirty errors and non-true answers
// count as clean, the time budget, focus, the hs:dirty-changed event, id and text validation.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const { createDirtyRegistry, dirty, DIRTY_MAX_ENTRIES } = await import(new URL('studio/dirty.mjs', WEB).href);

function harness(opts = {}) {
  const events = [];
  const queue = [];
  const reg = createDirtyRegistry({ emit: (detail) => events.push(detail), schedule: (fn) => queue.push(fn), ...opts });
  const flush = () => { while (queue.length) queue.shift()(); };
  return { reg, events, flush };
}

test('register lists only dirty editors; unregister removes; the event carries the count', () => {
  const { reg, events, flush } = harness();
  let a = false;
  const offA = reg.register({ id: 'sheet.a', label: 'Morning briefing', where: 'Routines', isDirty: () => a, focus: () => {} });
  reg.register({ id: 'agents:instructions', label: 'Bumble', where: 'Agents', isDirty: () => true });
  flush();
  assert.deepEqual(reg.list(), [{ id: 'agents:instructions', label: 'Bumble', where: 'Agents' }]);
  assert.deepEqual(events.at(-1), { count: 1 });
  a = true;
  reg.touch();
  flush();
  assert.equal(reg.list().length, 2);
  assert.deepEqual(events.at(-1), { count: 2 });
  assert.equal(offA(), true);
  assert.equal(offA(), false, 'second unregister is a no-op');
  flush();
  assert.deepEqual(events.at(-1), { count: 1 });
  assert.equal(reg.size(), 1);
});

test('touch without a change in count sends nothing; registrations always send', () => {
  const { reg, events, flush } = harness();
  reg.register({ id: 'x', isDirty: () => false });
  flush();
  const before = events.length;
  reg.touch(); reg.touch();
  flush();
  assert.equal(events.length, before, 'no event when the count did not move');
});

test('isDirty that throws, returns a promise, "yes" or 1 counts as clean', () => {
  const { reg } = harness();
  reg.register({ id: 'throws', isDirty: () => { throw new Error('boom'); } });
  reg.register({ id: 'promise', isDirty: () => Promise.resolve(true) });
  reg.register({ id: 'string', isDirty: () => 'yes' });
  reg.register({ id: 'number', isDirty: () => 1 });
  reg.register({ id: 'real', isDirty: () => true });
  assert.deepEqual(reg.list().map((e) => e.id), ['real']);
});

test('a slow isDirty cannot hold list(): entries past the time budget count as clean', () => {
  let clock = 0;
  const { reg } = harness({ now: () => clock, budgetMs: 250 });
  reg.register({ id: 'slow', isDirty: () => { clock += 400; return true; } });
  reg.register({ id: 'after', isDirty: () => true });
  const ids = reg.list().map((e) => e.id);
  assert.deepEqual(ids, ['slow'], 'the editor evaluated before the budget ran out is kept; the rest are skipped');
});

test('focus calls the editor; unknown ids and throwing callbacks answer false', () => {
  const { reg } = harness();
  let focused = 0;
  reg.register({ id: 'a', isDirty: () => true, focus: () => { focused += 1; } });
  reg.register({ id: 'b', isDirty: () => true, focus: () => { throw new Error('gone'); } });
  reg.register({ id: 'c', isDirty: () => true });
  assert.equal(reg.focus('a'), true);
  assert.equal(focused, 1);
  assert.equal(reg.focus('b'), false);
  assert.equal(reg.focus('c'), false);
  assert.equal(reg.focus('nope'), false);
});

test('ids are validated; labels and places are cleaned and capped at 64', () => {
  const { reg } = harness();
  assert.throws(() => reg.register({ id: 'bad id', isDirty: () => true }), TypeError);
  assert.throws(() => reg.register({ id: 'x'.repeat(65), isDirty: () => true }), TypeError);
  assert.throws(() => reg.register({ id: '<script>', isDirty: () => true }), TypeError);
  assert.throws(() => reg.register({ id: 'ok' }), TypeError, 'isDirty required');
  reg.register({ id: 'clean', label: 'Bu\u202Emble\u200B\u0007 \n\n agent', where: 'A'.repeat(300), isDirty: () => true });
  const [entry] = reg.list();
  assert.equal(entry.label, 'Bumble agent');
  assert.equal([...entry.where].length, 64);
  assert.ok(entry.where.endsWith('…'));
});

test('re-using an id replaces the older entry and keeps the newer one on the old unregister', () => {
  const { reg } = harness();
  const offOld = reg.register({ id: 'same', label: 'old', isDirty: () => true });
  reg.register({ id: 'same', label: 'new', isDirty: () => true });
  assert.equal(offOld(), false);
  assert.deepEqual(reg.list().map((e) => e.label), ['new']);
});

test('at most DIRTY_MAX_ENTRIES editors', () => {
  const { reg } = harness();
  for (let i = 0; i < DIRTY_MAX_ENTRIES; i += 1) reg.register({ id: `e${i}`, isDirty: () => false });
  assert.throws(() => reg.register({ id: 'one-too-many', isDirty: () => false }), RangeError);
});

test('the shared registry loads in node without a DOM and has the documented API', () => {
  for (const name of ['register', 'list', 'focus', 'touch']) assert.equal(typeof dirty[name], 'function', name);
});
