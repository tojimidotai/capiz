// P-kanban: event socket rules (Web/studio/pages/kanban/events.mjs): event kind → refresh/notify policy, cursor
// handling (replays, resets, URL), frame planning, and the client's reconnect behaviour with a fake WebSocket.
// Run: node --test tests/stage2/kanban/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const e = await import(new URL('studio/pages/kanban/events.mjs', WEB).href);

test('kind policy: heartbeats patch only; worker outcomes refresh and notify; others refresh quietly', () => {
  assert.deepEqual(e.eventPolicy('heartbeat'), { patch: 'heartbeat', board: false, drawer: false, notify: null });
  assert.equal(e.eventPolicy('completed').notify, 'success');
  assert.equal(e.eventPolicy('blocked').notify, 'warning');
  assert.equal(e.eventPolicy('block_loop_detected').notify, 'warning');
  assert.equal(e.eventPolicy('crashed').notify, 'error');
  assert.equal(e.eventPolicy('gave_up').notify, 'error');
  assert.equal(e.eventPolicy('timed_out').notify, 'warning');
  for (const kind of ['completed', 'blocked', 'block_loop_detected', 'crashed', 'gave_up', 'timed_out']) {
    assert.equal(e.eventPolicy(kind).board, true, kind);
    assert.equal(e.eventPolicy(kind).drawer, true, kind);
  }
  for (const kind of ['created', 'status', 'assigned', 'commented', 'claimed', 'spawned', 'archived', 'promoted', 'made_up_kind', '']) {
    const p = e.eventPolicy(kind);
    assert.deepEqual([p.board, p.drawer, p.notify, p.patch], [true, true, null, null], kind);
  }
});

test('nextCursor takes the max of cursor, frame cursor and event ids', () => {
  assert.equal(e.nextCursor(null, { events: [], cursor: null }), null);
  assert.equal(e.nextCursor(null, { events: [{ id: 3 }, { id: 5 }] }), 5);
  assert.equal(e.nextCursor(10, { events: [{ id: 3 }], cursor: 4 }), 10);
  assert.equal(e.nextCursor(10, { events: [{ id: 12 }], cursor: 11 }), 12);
  assert.equal(e.nextCursor(10, { events: [], cursor: 15 }), 15);
  assert.equal(e.nextCursor(7, { events: [{ id: 'x' }], cursor: 'nope' }), 7);
});

test('freshEvents drops replayed rows and sorts by id', () => {
  const rows = [{ id: 9, kind: 'a' }, { id: 7, kind: 'b' }, { id: 11, kind: 'c' }, { id: 'bad' }, null];
  assert.deepEqual(e.freshEvents(8, rows).map((r) => r.id), [9, 11]);
  assert.deepEqual(e.freshEvents(null, rows).map((r) => r.id), [7, 9, 11]);
  assert.deepEqual(e.freshEvents(20, rows), []);
});

test('cursorAfterBoard: dial from the board when not live, keep ours when live, reconnect after a reset', () => {
  assert.deepEqual(e.cursorAfterBoard(null, 62, { live: false }), { cursor: 62, reconnect: false });
  assert.deepEqual(e.cursorAfterBoard(40, 62, { live: false }), { cursor: 62, reconnect: false });
  assert.deepEqual(e.cursorAfterBoard(70, 62, { live: true }), { cursor: 62, reconnect: true });
  assert.deepEqual(e.cursorAfterBoard(62, 62, { live: true }), { cursor: 62, reconnect: false });
  assert.deepEqual(e.cursorAfterBoard(64, 66, { live: true }), { cursor: 64, reconnect: false });
  assert.deepEqual(e.cursorAfterBoard(5, null, { live: true }), { cursor: 5, reconnect: false });
  // a frame (63) arrived while the read (sent at 62) was in flight: the normal race, keep 63
  assert.deepEqual(e.cursorAfterBoard(63, 62, { live: true, sentCursor: 62 }), { cursor: 63, reconnect: false });
  // the read reports fewer rows than we had already seen when it was sent: the DB was replaced
  assert.deepEqual(e.cursorAfterBoard(63, 4, { live: true, sentCursor: 62 }), { cursor: 4, reconnect: true });
  assert.deepEqual(e.cursorAfterBoard(63, 0, { live: true, sentCursor: null }), { cursor: 0, reconnect: true });
});

test('socketUrl: ws origin, board, since (omitted without a cursor), profile', () => {
  assert.equal(e.socketUrl('http://127.0.0.1:5123', { board: 'default', since: 62, profile: 'bumble' }),
    'ws://127.0.0.1:5123/api/plugins/kanban/events?board=default&since=62&profile=bumble');
  assert.equal(e.socketUrl('http://127.0.0.1:5123/', { board: 'family-site', since: null, profile: 'default' }),
    'ws://127.0.0.1:5123/api/plugins/kanban/events?board=family-site&profile=default');
  assert.equal(e.socketUrl('https://h.invalid', { since: 0 }), 'wss://h.invalid/api/plugins/kanban/events?since=0');
  assert.equal(e.socketUrl('', { board: 'default' }), '');
});

test('parseFrame accepts only {events:[…]} objects', () => {
  assert.deepEqual(e.parseFrame('{"events":[{"id":1}],"cursor":1}'), { events: [{ id: 1 }], cursor: 1 });
  assert.equal(e.parseFrame('not json'), null);
  assert.equal(e.parseFrame('{"cursor":3}'), null);
  assert.equal(e.parseFrame(''), null);
  assert.equal(e.parseFrame(null), null);
});

test('reconnect back-off grows to 30 s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(e.reconnectDelay), [1000, 2000, 5000, 10000, 20000, 30000, 30000]);
});

test('planFrame: refresh, drawer, heartbeats, one notification per card and kind, own moves stay quiet', () => {
  const now = 1_000_000;
  const own = new Map([['t_own', now - 2000], ['t_old', now - 60_000]]);
  const events = [
    { id: 1, task_id: 't_run', kind: 'heartbeat', created_at: 990 },
    { id: 2, task_id: 't_run', kind: 'completed', created_at: 991 },
    { id: 3, task_id: 't_run', kind: 'completed', created_at: 992 },
    { id: 4, task_id: 't_own', kind: 'blocked' },
    { id: 5, task_id: 't_own', kind: 'crashed' },
    { id: 6, task_id: 't_old', kind: 'blocked' },
    { id: 7, task_id: null, kind: 'gave_up' },
  ];
  const plan = e.planFrame(events, { openTaskId: 't_run', own, now });
  assert.equal(plan.refreshBoard, true);
  assert.equal(plan.refreshDrawer, true);
  assert.deepEqual(plan.heartbeats, [{ taskId: 't_run', at: 990 }]);
  assert.deepEqual(plan.notifications.map((n) => `${n.taskId}:${n.kind}:${n.tone}`), ['t_run:completed:success', 't_own:crashed:error', 't_old:blocked:warning']);
  const quiet = e.planFrame([{ id: 8, task_id: 't_run', kind: 'heartbeat', created_at: 5 }], { openTaskId: 't_other', now });
  assert.equal(quiet.refreshBoard, false);
  assert.equal(quiet.refreshDrawer, false);
  assert.equal(quiet.heartbeats.length, 1);
  const drawerBeat = e.planFrame([{ id: 9, task_id: 't_run', kind: 'heartbeat', created_at: 5 }], { openTaskId: 't_run', now });
  assert.equal(drawerBeat.refreshDrawer, true);
  assert.equal(drawerBeat.refreshBoard, false);
});

// ---- the client, with a fake WebSocket and fake timers ----

function harness() {
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closedWith = null; sockets.push(this); }
    send(data) { this.sent.push(data); }
    close(code, reason) { this.closedWith = { code, reason }; this.readyState = 3; }
    open() { this.readyState = 1; this.onopen?.({}); }
    message(obj) { this.onmessage?.({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) }); }
    drop(code, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
  }
  const timers = { list: [], setTimeout(fn, ms) { const id = this.list.length + 1; this.list.push({ id, fn, ms, done: false }); return id; }, clearTimeout(id) { const t = this.list.find((x) => x.id === id); if (t) t.done = true; }, run(ms) { for (const t of this.list.filter((x) => !x.done && x.ms === ms)) { t.done = true; t.fn(); } } };
  const statuses = [];
  const batches = [];
  const client = e.createEventClient({
    WebSocketImpl: FakeSocket,
    urlFor: ({ board, since, profile }) => e.socketUrl('http://127.0.0.1:9', { board, since, profile }),
    onEvents: (fresh, info) => batches.push({ ids: fresh.map((x) => x.id), cursor: info.cursor }),
    onStatus: (status, info) => statuses.push(`${status}${info.code ? `:${info.code}` : ''}`),
    timers,
  });
  return { sockets, timers, statuses, batches, client };
}

test('client: dials with since, delivers fresh events, never sends a frame', () => {
  const { sockets, statuses, batches, client } = harness();
  client.connect({ board: 'default', profile: 'bumble', since: 62 });
  assert.equal(sockets.length, 1);
  assert.match(sockets[0].url, /since=62&profile=bumble$/);
  sockets[0].open();
  sockets[0].message({ events: [{ id: 63, kind: 'status', task_id: 'a' }, { id: 61, kind: 'old', task_id: 'a' }], cursor: 63 });
  sockets[0].message('garbage');
  sockets[0].message({ events: [{ id: 63, kind: 'status', task_id: 'a' }], cursor: 63 });
  assert.deepEqual(batches, [{ ids: [63], cursor: 63 }]);
  assert.equal(client.cursor(), 63);
  assert.deepEqual(sockets[0].sent, []);
  assert.deepEqual(statuses, ['connecting', 'live']);
});

test('client: a dropped link retries from the last cursor with back-off; 1008 is final', () => {
  const { sockets, timers, statuses, client } = harness();
  client.connect({ board: 'default', profile: 'default', since: 10 });
  sockets[0].open();
  sockets[0].message({ events: [{ id: 14, kind: 'status' }], cursor: 14 });
  sockets[0].drop(1012, 'restart');
  assert.equal(statuses.at(-1), 'retrying:1012');
  timers.run(1000);
  assert.equal(sockets.length, 2);
  assert.match(sockets[1].url, /since=14/);
  sockets[1].drop(1006);
  timers.run(2000);
  assert.equal(sockets.length, 3);
  sockets[2].open();
  assert.equal(statuses.at(-1), 'live');
  sockets[2].drop(1008, 'board archived');
  assert.equal(statuses.at(-1), 'closed:1008');
  timers.run(1000); timers.run(2000); timers.run(5000);
  assert.equal(sockets.length, 3, 'no retry after 1008');
});

test('client: an open that never completes times out and retries; close() is quiet and final', () => {
  const { sockets, timers, statuses, client } = harness();
  client.connect({ board: 'default', profile: 'default', since: null });
  assert.doesNotMatch(sockets[0].url, /since=/);
  timers.run(10_000);
  assert.equal(statuses.at(-1), 'retrying');
  assert.deepEqual(sockets[0].closedWith, { code: 1000, reason: 'studio' });
  timers.run(1000);
  assert.equal(sockets.length, 2);
  client.close();
  assert.equal(statuses.at(-1), 'idle');
  sockets[1].drop(1006);
  timers.run(1000); timers.run(2000);
  assert.equal(sockets.length, 2, 'a closed client never redials');
});

test('client: connect() to another board replaces the socket and takes the new cursor', () => {
  const { sockets, client } = harness();
  client.connect({ board: 'default', profile: 'default', since: 5 });
  sockets[0].open();
  client.connect({ board: 'family-site', profile: 'default', since: 30 });
  assert.equal(sockets.length, 2);
  assert.deepEqual(sockets[0].closedWith, { code: 1000, reason: 'studio' });
  assert.match(sockets[1].url, /board=family-site&since=30/);
  sockets[0].message({ events: [{ id: 99 }], cursor: 99 });
  assert.equal(client.cursor(), 30, 'the old socket no longer delivers');
});
