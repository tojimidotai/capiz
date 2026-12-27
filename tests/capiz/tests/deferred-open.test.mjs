// createDeferredOpen (studio/shell.mjs): a page asked for while the app is starting opens once pages may open.
import test from 'node:test';
import assert from 'node:assert/strict';

const { createDeferredOpen } = await import(new URL('../../../Capiz/Web/studio/shell.mjs', import.meta.url));

function setup() {
  const s = { ready: false, calls: [], ticks: new Map(), id: 0 };
  s.open = createDeferredOpen({
    go: async (page) => { s.calls.push(page); return s.ready ? { page, ready: true } : { page: 'chat', error: 'startup' }; },
    canOpen: () => s.ready, every: 250, limit: 1000,
    setTimer: (fn) => { s.id += 1; s.ticks.set(s.id, fn); return s.id; }, clearTimer: (id) => s.ticks.delete(id),
  });
  s.tick = () => { for (const fn of [...s.ticks.values()]) fn(); };
  return s;
}

test('a ready app opens the page at once and keeps no timer', async () => {
  const s = setup(); s.ready = true;
  await s.open('inbox');
  assert.deepEqual(s.calls, ['inbox']);
  assert.equal(s.ticks.size, 0);
});

test('during startup the last page asked for opens afterwards, once', async () => {
  const s = setup();
  await s.open('inbox'); await s.open('routines');
  assert.equal(s.ticks.size, 1);
  s.tick(); assert.deepEqual(s.calls, ['inbox', 'routines']);
  s.ready = true; s.tick(); s.tick();
  assert.deepEqual(s.calls, ['inbox', 'routines', 'routines']);
  assert.equal(s.ticks.size, 0);
});

test('it gives up after the limit', async () => {
  const s = setup();
  await s.open('inbox');
  for (let i = 0; i < 4; i += 1) s.tick();
  assert.equal(s.ticks.size, 0);
  s.ready = true; s.tick();
  assert.deepEqual(s.calls, ['inbox']);
});
