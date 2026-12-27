// D1 s3-adopt: Inbox, Routines and Kanban notices through lib/notify-text.mjs with a kind (EXTRAS §E4.2-§E4.6), and the
// badges' watchWhileHidden declarations (the shell's createBadgeScheduler decides when they run).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const load = (rel) => import(new URL(rel, WEB).href);

const watch = await load('studio/pages/inbox/watch.mjs');
const inboxBadge = (await load('studio/pages/inbox/badge.mjs')).default;
const routinesBadgeMod = await load('studio/pages/routines/badge.mjs');
const routinesBadge = routinesBadgeMod.default;
const kanban = await load('studio/pages/kanban/index.mjs');
const shell = await load('studio/shell.mjs');
const inboxModel = await load('studio/pages/inbox/model.mjs');

const RLO = '\u202E';
const TAG = String.fromCodePoint(0xE0041, 0xE0042);
const SECRET = 'sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const noHidden = (text) => !/[\u202A-\u202E\u2066-\u2069\u200B-\u200F\u2060\uFEFF]|[\u{E0000}-\u{E007F}]/u.test(text);

function stubNative() {
  const calls = [];
  globalThis.HSNative = { call: async (op, payload) => { calls.push({ op, payload }); return true; } };
  return calls;
}

test('badges declare watchWhileHidden results/120 s, and the shell honours it only when the kind is on', () => {
  for (const mod of [inboxBadge, routinesBadge]) {
    assert.deepEqual(shell.badgeWatchOf(mod), { kind: 'results', intervalMs: 120_000 });
  }
  const timers = [];
  const runs = [];
  let hidden = true;
  let resultsOn = false;
  const scheduler = shell.createBadgeScheduler({
    items: [{ id: 'inbox', mod: inboxBadge }, { id: 'routines', mod: routinesBadge }, { id: 'kanban', mod: { compute() {}, intervalMs: 60_000 } }],
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
    isHidden: () => hidden,
    kindOn: (kind) => kind === 'results' && resultsOn,
    run: (item, { hidden: h }) => runs.push(`${item.id}:${h ? 'hidden' : 'visible'}`),
  });
  scheduler.start();
  const fire = () => { for (const timer of timers) timer.fn(); };
  fire();
  assert.deepEqual(runs, [], 'hidden and the kind off: nothing runs');
  resultsOn = true;
  fire();
  assert.deepEqual(runs.sort(), ['inbox:hidden', 'routines:hidden'], 'hidden with results on: only the two watchers');
  runs.length = 0;
  hidden = false;
  fire();
  assert.deepEqual(runs.sort(), ['inbox:visible', 'kanban:visible', 'routines:visible']);
});

test('Inbox notice text: kind results, Capiz title, cleaned and masked preview; batches clean names', () => {
  const item = { key: 'bumble/s1', profile: 'bumble', sessionId: 's1', jobName: `Weekly${RLO} list${TAG}`, preview: `Done. **Bold** [link](https://evil.example/x) key ${SECRET}` };
  const one = watch.noticeText({ item, count: 1 });
  assert.equal(one.kind, 'results');
  assert.equal(one.title, 'Routine result: Weekly list');
  assert.ok(noHidden(one.title) && noHidden(one.body));
  assert.ok(!one.body.includes(SECRET), 'secret masked');
  assert.ok(!one.body.includes('**') && !one.body.includes('https://'), 'markdown off, links reduced');
  assert.ok(one.body.length <= 140);
  const many = watch.noticeText({ item, count: 3, items: [item, { ...item, key: 'b/2', jobName: '<b>Morning</b>' }, { ...item, key: 'b/3', jobName: 'Evening' }] });
  assert.equal(many.kind, 'results');
  assert.equal(many.title, '3 new routine results');
  assert.ok(noHidden(many.body));
  assert.ok(!many.body.includes('<b>'), 'tags stripped from names');
  assert.match(many.body, /and 1 more$/);
});

test('Inbox watch posts kind results with the page route, also while the document is hidden', async () => {
  const calls = stubNative();
  const savedDoc = globalThis.document;
  globalThis.document = { visibilityState: 'hidden', hasFocus: () => false };
  try {
    watch.resetForTests();
    const raw = (id, at, extra = {}) => ({ session_id: id, job_id: `j-${id}`, job_name: 'Digest', delivered_at: at, unread: true, preview: `Result ${id}`, ...extra });
    const list = (rows) => inboxModel.normaliseList({ items: rows }, 'bumble').items;
    watch.observe('bumble', list([raw('a', 1_700_000_000)]));
    watch.observe('bumble', list([raw('b', 1_700_000_100), raw('a', 1_700_000_000)]));
    await new Promise((resolve) => setTimeout(resolve, 450));
    const posted = calls.filter((call) => call.op === 'notify');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].payload.kind, 'results');
    assert.equal(posted[0].payload.page, 'inbox');
    assert.equal(posted[0].payload.title, 'Routine result: Digest');
    assert.deepEqual(posted[0].payload.params, { select: 'bumble/b' });
    const notices = watch.recentNotices();
    assert.equal(notices.at(-1).hidden, true);
    assert.equal(notices.at(-1).kind, 'results');
  } finally {
    globalThis.document = savedDoc;
    delete globalThis.HSNative;
    watch.resetForTests();
  }
});

const job = (id, profile, extra = {}) => ({ id, profile, name: `Routine ${id}`, enabled: true, state: 'scheduled', next_run_at: null, ...extra });
const failed = { last_status: 'error', last_error: `boom ${SECRET}` };

test('Routines attention plan: baseline first, then only routines that start failing, once', () => {
  const { planAttention, emptyAttention } = routinesBadgeMod;
  const merge = async (rows) => (await load('studio/pages/routines/store.mjs')).mergeProfiles(rows);
  return (async () => {
    let state = emptyAttention();
    let plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default', failed), job('b', 'default')] }]), ['default']);
    assert.equal(plan.fresh.length, 0, 'first read: baseline only (a was already failing)');
    state = plan.state;
    plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default', failed), job('b', 'default', failed)] }]), ['default']);
    assert.deepEqual(plan.fresh.map((entry) => entry.job.id), ['b']);
    state = plan.state;
    plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default', failed), job('b', 'default', failed)] }]), ['default']);
    assert.equal(plan.fresh.length, 0, 'still failing: no second notice');
    state = plan.state;
    // A new agent's first read is a baseline too; a failed read keeps marks; overdue alone never notifies.
    plan = planAttention(state, await merge([{ profile: 'default', error: new Error('down') }, { profile: 'bumble', rows: [job('c', 'bumble', failed)] }]), ['default', 'bumble']);
    assert.equal(plan.fresh.length, 0);
    state = plan.state;
    plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default', failed), job('b', 'default', failed), job('d', 'default', { next_run_at: (Date.now() / 1000) - 3600 })] }, { profile: 'bumble', rows: [job('c', 'bumble', failed)] }]), ['default', 'bumble']);
    assert.equal(plan.fresh.length, 0, 'default came back: a/b not announced again; d is only overdue');
    state = plan.state;
    plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default'), job('b', 'default', failed)] }, { profile: 'bumble', rows: [job('c', 'bumble', failed)] }]), ['default', 'bumble']);
    state = plan.state;
    plan = planAttention(state, await merge([{ profile: 'default', rows: [job('a', 'default', failed), job('b', 'default', failed)] }, { profile: 'bumble', rows: [job('c', 'bumble', failed)] }]), ['default', 'bumble']);
    assert.deepEqual(plan.fresh.map((entry) => entry.job.id), ['a'], 'recovered then failed again: announced again');
  })();
});

test('Routines notice payloads: one routine → its own route without its output; several → the attention filter', async () => {
  const { attentionNotice } = routinesBadgeMod;
  const store = await load('studio/pages/routines/store.mjs');
  const one = store.normaliseJob(job('x1', 'bumble', { ...failed, name: `Back${RLO}up ${SECRET}` }), 'bumble');
  const payload = attentionNotice([{ job: one, reason: 'failed' }]);
  assert.equal(payload.kind, 'results');
  assert.equal(payload.page, 'routines');
  assert.deepEqual(payload.params, { select: 'bumble/x1' });
  assert.equal(payload.profile, 'bumble');
  assert.match(payload.title, /^Routine failed: /);
  assert.ok(noHidden(payload.title));
  assert.ok(!payload.title.includes(SECRET) && !payload.body.includes('boom'), 'no secret, no routine output');
  const delivery = attentionNotice([{ job: one, reason: 'delivery' }]);
  assert.equal(delivery.body, 'Its result couldn’t be delivered.');
  const odd = attentionNotice([{ job: { ...one, profile: '../x' }, reason: 'failed' }]);
  assert.equal('profile' in odd, false, 'an invalid agent name is left out of the route');
  const many = attentionNotice([{ job: one, reason: 'failed' }, { job: { ...one, key: 'bumble/x2', id: 'x2' }, reason: 'delivery' }]);
  assert.equal(many.title, '2 routines need attention');
  assert.deepEqual(many.params, { status: 'attention' });
  assert.equal(attentionNotice([]), null);
});

test('Routines badge compute: posts one results notice when the danger count rises', async () => {
  const calls = stubNative();
  routinesBadgeMod.resetForTests();
  try {
    let rows = { default: [job('a', 'default'), job('b', 'default')] };
    const api = { async rest(path, opts) { return rows[opts.profile] || []; } };
    let badge = await routinesBadge.compute({ api, profiles: ['default'], signal: undefined });
    assert.equal(badge.count, 0);
    rows = { default: [job('a', 'default', failed), job('b', 'default')] };
    badge = await routinesBadge.compute({ api, profiles: ['default'], signal: undefined });
    assert.equal(badge.count, 1);
    badge = await routinesBadge.compute({ api, profiles: ['default'], signal: undefined });
    const posted = calls.filter((call) => call.op === 'notify');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].payload.kind, 'results');
    assert.equal(posted[0].payload.title, 'Routine failed: Routine a');
    assert.equal(routinesBadgeMod.recentNotices().length, 1);
    assert.equal(JSON.stringify(routinesBadgeMod.recentNotices()).includes('Routine a'), false, 'the harness record keeps no text');
  } finally {
    delete globalThis.HSNative;
    routinesBadgeMod.resetForTests();
  }
});

test('Kanban notice text: kind kanban, done or blocked with Capiz’s line, cleaned card title', () => {
  const done = kanban.kanbanNoticeText('completed', `Ship${RLO} it ${SECRET}`, 'Card finished');
  assert.equal(done.kind, 'kanban');
  assert.match(done.title, /^Card done: Ship it/);
  assert.ok(noHidden(done.title) && !done.title.includes(SECRET));
  assert.equal(done.body, 'Open Kanban to see it.');
  const blocked = kanban.kanbanNoticeText('blocked', 'Fix gate', 'Card is blocked');
  assert.equal(blocked.title, 'Card blocked: Fix gate');
  assert.equal(blocked.body, 'It needs your attention.');
  const crashed = kanban.kanbanNoticeText('crashed', 'Fix gate', 'A worker crashed');
  assert.equal(crashed.title, 'Card blocked: Fix gate');
  assert.equal(crashed.body, 'A worker crashed');
  const long = kanban.kanbanNoticeText('completed', 'x'.repeat(500), '');
  assert.ok([...long.title].length <= 64);
});
