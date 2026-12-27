// s3-kit: badge scheduling while the window is hidden (EXTRAS §E4.6) with fake timers and a forced visibility state.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const { createBadgeScheduler, badgeWatchOf, BADGE_WATCH_KINDS } = await import(new URL('studio/shell.mjs', WEB).href);

function fakeTimers() {
  let now = 0;
  const timers = [];
  return {
    set: (fn, ms) => { const t = { fn, ms, next: now + ms }; timers.push(t); return t; },
    clear: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.ms;
        due.fn();
      }
      now = end;
    },
    count: () => timers.length,
  };
}

function setup({ kinds = {}, hidden = false } = {}) {
  const clock = fakeTimers();
  const runs = [];
  const env = { hidden, kinds };
  const items = [
    { id: 'inbox', mod: { compute() {}, intervalMs: 120_000, watchWhileHidden: { kind: 'results', intervalMs: 120_000 } } },
    { id: 'routines', mod: { compute() {}, intervalMs: 120_000, watchWhileHidden: { kind: 'results' } } },
    { id: 'kanban', mod: { compute() {}, intervalMs: 60_000 } },
    { id: 'evil', mod: { compute() {}, intervalMs: 1, watchWhileHidden: { kind: 'everything', intervalMs: 1 } } },
  ];
  const scheduler = createBadgeScheduler({
    items, setTimer: clock.set, clearTimer: clock.clear,
    isHidden: () => env.hidden, kindOn: (kind) => env.kinds[kind] === true,
    run: (item, info) => runs.push([item.id, info.hidden]),
  });
  scheduler.start();
  return { clock, runs, env, scheduler };
}

test('visible: every module runs on its own interval (min 15 s)', () => {
  const { clock, runs } = setup();
  clock.advance(120_000);
  const ids = runs.map(([id]) => id);
  assert.equal(ids.filter((id) => id === 'kanban').length, 2);
  assert.equal(ids.filter((id) => id === 'inbox').length, 1);
  assert.equal(ids.filter((id) => id === 'evil').length, 8, 'a 1 ms interval is raised to 15 s');
  assert.ok(runs.every(([, hidden]) => hidden === false));
});

test('hidden with the kind off: nothing runs', () => {
  const { clock, runs, env } = setup({ hidden: true, kinds: { results: false } });
  clock.advance(600_000);
  assert.deepEqual(runs, []);
  env.kinds.results = undefined;
  clock.advance(600_000);
  assert.deepEqual(runs, []);
});

test('hidden with the kind on: only watchWhileHidden modules run, on their watch interval, marked hidden', () => {
  const { clock, runs } = setup({ hidden: true, kinds: { results: true } });
  clock.advance(240_000);
  assert.deepEqual(runs.map(([id]) => id).sort(), ['inbox', 'inbox', 'routines', 'routines']);
  assert.ok(runs.every(([, hidden]) => hidden === true));
});

test('an invalid kind never runs while hidden, even if kindOn would say yes', () => {
  const { clock, runs } = setup({ hidden: true, kinds: { everything: true, results: false } });
  clock.advance(600_000);
  assert.deepEqual(runs, []);
});

test('switching visibility mid-way: visible timers pause while hidden and resume after', () => {
  const { clock, runs, env } = setup({ kinds: { results: false } });
  env.hidden = true;
  clock.advance(300_000);
  assert.deepEqual(runs, []);
  env.hidden = false;
  clock.advance(60_000);
  assert.ok(runs.some(([id]) => id === 'kanban'));
});

test('event triggers follow the same rule', () => {
  const { runs, env, scheduler } = setup({ hidden: true, kinds: { results: true } });
  assert.equal(scheduler.trigger('inbox'), true);
  assert.equal(scheduler.trigger('kanban'), false, 'not a hidden watcher');
  env.kinds.results = false;
  assert.equal(scheduler.trigger('inbox'), false);
  env.hidden = false;
  assert.equal(scheduler.trigger('kanban'), true);
  assert.equal(scheduler.trigger('nope'), false);
  assert.deepEqual(runs, [['inbox', true], ['kanban', false]]);
  const snap = scheduler.snapshot();
  assert.deepEqual(snap.find((s) => s.id === 'inbox').watch, { kind: 'results', intervalMs: 120_000 });
  assert.equal(snap.find((s) => s.id === 'evil').watch, null);
  assert.ok(snap.find((s) => s.id === 'kanban').runs.skipped >= 1);
});

test('stop clears every timer; watch declarations are validated', () => {
  const { clock, scheduler } = setup();
  assert.ok(clock.count() > 0);
  scheduler.stop();
  assert.equal(clock.count(), 0);
  assert.equal(badgeWatchOf({ watchWhileHidden: { kind: 'results', intervalMs: 5 } }).intervalMs, 60_000, 'floor 60 s');
  assert.equal(badgeWatchOf({ watchWhileHidden: { kind: 'results' } }).intervalMs, 120_000);
  assert.equal(badgeWatchOf({ watchWhileHidden: { kind: '__proto__' } }), null);
  assert.equal(badgeWatchOf({ watchWhileHidden: 'results' }), null);
  assert.equal(badgeWatchOf(null), null);
  assert.deepEqual([...BADGE_WATCH_KINDS], ['replies', 'prompts', 'results', 'kanban', 'system', 'quickAsk']);
});

test('a run that throws does not break the schedule', () => {
  const clock = fakeTimers();
  let n = 0;
  const s = createBadgeScheduler({ items: [{ id: 'x', mod: { intervalMs: 20_000 } }], setTimer: clock.set, clearTimer: clock.clear, run: () => { n += 1; throw new Error('boom'); } });
  s.start();
  clock.advance(60_000);
  assert.equal(n, 3);
});
