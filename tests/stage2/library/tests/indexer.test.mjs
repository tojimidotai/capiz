// P-library: indexer and view-model tests (node --test). A fake gateway stands in for the REST routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createIndexer, emptyIndex, normalizeIndex, chatMarker, planChats, readTranscript, listRows, profileEntry, trimIndex,
  indexBytes, collectItems, olderRemain, capChats, isAbortError, RECENT_LIMIT,
} from '../../../../Capiz/Web/studio/pages/library/indexer.mjs';
import { buildItems, searchItems, filterTab, tabCounts, sortItems, groupItems, dateBucket } from '../../../../Capiz/Web/studio/pages/library/model.mjs';

const T0 = 1_797_000_000; // seconds

/** A fake Hermes: chats per profile with rows; counts the calls. */
function fakeGateway(seed) {
  const db = structuredClone(seed);
  const calls = { list: [], page: [] };
  const api = {
    db,
    calls,
    async listSessions({ profile, limit, offset }) {
      calls.list.push({ profile, limit, offset });
      const chats = Object.values(db[profile] || {}).sort((a, b) => b.last_active - a.last_active);
      return { sessions: chats.slice(offset, offset + limit).map(({ rows, ...row }) => ({ ...row, message_count: rows.length })), total: chats.length, profile_totals: { [profile]: chats.length }, limit, offset, errors: [] };
    },
    async fetchPage({ profile, sessionId, offset, limit, signal }) {
      calls.page.push({ profile, sessionId, offset, limit });
      if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
      const chat = db[profile]?.[sessionId];
      if (!chat) { const e = new Error('Session not found'); e.kind = 'not_found'; e.status = 404; throw e; }
      if (chat.huge && offset === 100) return { tooLarge: true };
      return { messages: chat.rows.slice(offset, offset + limit) };
    },
  };
  return api;
}

function chat(id, title, activeOffsetS, rows) {
  return { id, title, last_active: T0 + activeOffsetS, started_at: T0 + activeOffsetS - 600, source: 'desktop', rows };
}
const say = (text, i = 0) => ({ role: 'assistant', content: text, timestamp: T0 + i });

function seed() {
  return {
    default: {
      a: chat('a', 'Kitchen', 300, [say('Saved ~/img/a1.png'), say('and ~/docs/a.pdf')]),
      b: chat('b', 'Links', 200, [say('See https://one.example.invalid/x')]),
      c: chat('c', 'Plain', 100, [say('nothing here')]),
    },
    bumble: {
      d: chat('d', 'Shared', 250, [say('Same file: ~/docs/a.pdf')]),
    },
  };
}

test('first run lists every agent, reads each chat page by page, stores markers', async () => {
  const gw = fakeGateway(seed());
  const progress = [];
  const indexer = createIndexer({ ...gw, now: () => 1000, onProgress: (p) => progress.push(p) });
  const index = emptyIndex();
  const result = await indexer.run({ index, profiles: ['default', 'bumble'] });
  assert.deepEqual(result.listed, { default: 3, bumble: 1 });
  assert.equal(result.indexed, 4);
  assert.deepEqual(gw.calls.list.map((c) => `${c.profile}:${c.limit}:${c.offset}`), ['default:30:0', 'bumble:30:0']);
  assert.equal(index.profiles.default.chats.a.m, chatMarker({ last_active: T0 + 300, message_count: 2 }));
  assert.equal(index.profiles.default.chats.a.it.length, 2);
  assert.equal(index.profiles.default.total, 3);
  assert.deepEqual(progress.at(-1), { phase: 'reading', done: 4, total: 4 });
  // view: the same pdf in two chats is shown once, newest mention first, the other listed in alsoIn.
  const items = buildItems(index);
  assert.equal(items.length, 3, '4 mentions, 3 different things');
  const pdf = items.find((item) => item.value === '~/docs/a.pdf');
  assert.equal(pdf.alsoIn.length, 1);
  assert.equal(tabCounts(items).images, 1);
  assert.equal(tabCounts(items).links, 1);
  assert.equal(buildItems(index, { profiles: ['bumble'] }).length, 1);
});

test('marker-based incremental re-index: only changed chats are read again', async () => {
  const gw = fakeGateway(seed());
  const indexer = createIndexer({ ...gw });
  const index = emptyIndex();
  await indexer.run({ index, profiles: ['default'] });
  const pagesBefore = gw.calls.page.length;
  // Nothing changed → no transcript reads.
  let result = await indexer.run({ index, profiles: ['default'] });
  assert.equal(result.indexed, 0);
  assert.equal(result.unchanged, 3);
  assert.equal(gw.calls.page.length, pagesBefore);
  // A new turn in chat b (marker changes) → only b is read.
  gw.db.default.b.rows.push(say('And ~/img/new.png'));
  gw.db.default.b.last_active += 50;
  result = await indexer.run({ index, profiles: ['default'] });
  assert.equal(result.indexed, 1);
  assert.deepEqual(gw.calls.page.slice(pagesBefore).map((c) => c.sessionId), ['b']);
  assert.ok(index.profiles.default.chats.b.it.some((item) => item.v === '~/img/new.png'));
  // A forced id (sessions.changed named it) is read even with the same marker.
  result = await indexer.run({ index, profiles: ['default'], forceIds: { default: ['c'] } });
  assert.equal(result.indexed, 1);
  // force re-reads everything.
  result = await indexer.run({ index, profiles: ['default'], force: true });
  assert.equal(result.indexed, 3);
});

test('paging: 230 rows are read as 100 + 100 + 30, a short page stops; an oversized page marks the chat partial', async () => {
  const rows = Array.from({ length: 230 }, (_, i) => say(i === 229 ? 'Last: ~/img/end.png' : `row ${i}`, i));
  const fetches = [];
  const result = await readTranscript({ profile: 'default', sessionId: 'x', fetchPage: async ({ offset, limit }) => { fetches.push(offset); return { messages: rows.slice(offset, offset + limit) }; } });
  assert.deepEqual(fetches, [0, 100, 200]);
  assert.equal(result.rows.length, 230);
  assert.equal(result.partial, false);
  const exact = Array.from({ length: 200 }, (_, i) => say(`row ${i}`, i));
  const offsets = [];
  await readTranscript({ fetchPage: async ({ offset, limit }) => { offsets.push(offset); return { messages: exact.slice(offset, offset + limit) }; } });
  assert.deepEqual(offsets, [0, 100, 200], 'a full last page needs one more (empty) read');
  const gw = fakeGateway({ default: { h: { ...chat('h', 'Huge', 10, Array.from({ length: 250 }, (_, i) => say(i === 5 ? '~/img/early.png' : `r${i}`, i))), huge: true } } });
  const index = emptyIndex();
  const run = await createIndexer({ ...gw }).run({ index, profiles: ['default'] });
  assert.equal(run.partial, 1);
  assert.equal(index.profiles.default.chats.h.part, 1);
  assert.equal(index.profiles.default.chats.h.it[0].v, '~/img/early.png');
});

test('cancellation: an aborted run stops between chats and keeps the chats it finished', async () => {
  const gw = fakeGateway(seed());
  const controller = new AbortController();
  const indexer = createIndexer({ ...gw, onChat: ({ id }) => { if (id === 'a') controller.abort(); } });
  const index = emptyIndex();
  await assert.rejects(indexer.run({ index, profiles: ['default'], signal: controller.signal }), (error) => isAbortError(error));
  assert.deepEqual(Object.keys(index.profiles.default.chats), ['a'], 'chat a was finished before the abort');
  // A later run picks up where it stopped (a is unchanged, b and c are read).
  const again = await createIndexer({ ...gw }).run({ index, profiles: ['default'] });
  assert.equal(again.indexed, 2);
  assert.equal(again.unchanged, 1);
  // An abort before listing never reads.
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(createIndexer({ ...gw }).run({ index: emptyIndex(), profiles: ['default'], signal: pre.signal }), isAbortError);
});

test('errors: a failed agent list is reported per agent; a chat gone (404) is dropped; other chat errors keep it', async () => {
  const gw = fakeGateway(seed());
  const index = emptyIndex();
  const indexer = createIndexer({
    ...gw,
    listSessions: async (args) => { if (args.profile === 'bumble') { const e = new Error('Internal Server Error'); e.kind = 'server'; throw e; } return gw.listSessions(args); },
  });
  const result = await indexer.run({ index, profiles: ['default', 'bumble'] });
  assert.equal(result.errors.bumble.kind, 'server');
  assert.equal(result.indexed, 3);
  // Chat b vanishes between list and read → dropped.
  const listOnly = { ...gw.db.default.b };
  delete gw.db.default.b;
  const racing = createIndexer({
    listSessions: async (args) => { const answer = await gw.listSessions(args); answer.sessions.push({ id: 'b', title: 'Links', last_active: listOnly.last_active + 99, message_count: 9 }); return answer; },
    fetchPage: gw.fetchPage,
  });
  const second = await racing.run({ index, profiles: ['default'] });
  assert.ok(!index.profiles.default.chats.b);
  assert.ok(second.gone >= 1);
  // A server error on one chat keeps its old items and marker for the next try.
  const flaky = createIndexer({ listSessions: gw.listSessions, fetchPage: async (args) => { if (args.sessionId === 'a') { const e = new Error('boom'); e.kind = 'server'; throw e; } return gw.fetchPage(args); } });
  gw.db.default.a.last_active += 10;
  const before = index.profiles.default.chats.a.m;
  const third = await flaky.run({ index, profiles: ['default'] });
  assert.equal(third.chatErrors.length, 1);
  assert.equal(index.profiles.default.chats.a.m, before);
});

test('deleted chats leave the index; chats that only aged out of the recent window stay', () => {
  const entry = { chats: {
    keep: { m: '1', la: 5_000, it: [] },
    deleted: { m: '1', la: 9_000, it: [] },
    old: { m: '1', la: 1_000, it: [], old: 1 },
  } };
  const rows = [{ id: 'new1', lastActive: 10_000, marker: 'x' }, { id: 'new2', lastActive: 4_000, marker: 'y' }];
  const plan = planChats(entry, rows, { recent: true });
  assert.deepEqual(plan.gone, ['keep', 'deleted'].filter((id) => entry.chats[id].la > 4_000));
  const completePlan = planChats(entry, rows, { recent: true, complete: true });
  assert.deepEqual(completePlan.gone.sort(), ['deleted', 'keep', 'old']);
  assert.deepEqual(planChats(entry, rows, { recent: false }).gone, [], 'an older scan never removes anything');
  // An old pinned chat appended outside the window (Hermes' pinned back-fill) does not lower "oldest".
  const pinnedRows = [...rows, { id: 'pinnedOld', lastActive: 10, marker: 'p', pinned: true }];
  assert.deepEqual(planChats(entry, pinnedRows, { recent: true }).gone, ['keep', 'deleted'].filter((id) => entry.chats[id].la > 4_000));
  assert.ok(!planChats(entry, pinnedRows, { recent: true }).gone.includes('old'));
});

test('Scan older chats: the next 30 per agent, flagged old, until the total is covered', async () => {
  const many = {};
  for (let i = 0; i < 70; i += 1) many[`s${i}`] = chat(`s${i}`, `Chat ${i}`, 10_000 - i, [say(`File ~/f/${i}.txt`)]);
  const gw = fakeGateway({ default: many });
  const indexer = createIndexer({ ...gw });
  const index = emptyIndex();
  await indexer.run({ index, profiles: ['default'] });
  assert.equal(Object.keys(index.profiles.default.chats).length, RECENT_LIMIT);
  assert.equal(index.profiles.default.covered, 30);
  assert.equal(olderRemain(index, ['default']), true);
  await indexer.run({ index, profiles: ['default'], mode: 'older' });
  assert.equal(gw.calls.list.at(-1).offset, 30);
  assert.equal(Object.keys(index.profiles.default.chats).length, 60);
  assert.equal(index.profiles.default.chats.s45.old, 1);
  await indexer.run({ index, profiles: ['default'], mode: 'older' });
  assert.equal(index.profiles.default.covered, 70);
  assert.equal(olderRemain(index, ['default']), false);
  // A later recent run keeps the old chats (they are older than the recent window).
  const again = await indexer.run({ index, profiles: ['default'] });
  assert.equal(again.gone, 0);
  assert.equal(Object.keys(index.profiles.default.chats).length, 70);
});

test('storage: normalizeIndex repairs, trimIndex keeps the document under budget, capChats drops the oldest', () => {
  assert.deepEqual(normalizeIndex(null), emptyIndex());
  assert.deepEqual(normalizeIndex({ v: 99, profiles: {} }), emptyIndex());
  const repaired = normalizeIndex({ v: 1, profiles: { default: { chats: { a: { m: 'x', it: [{ k: 'image', v: '/a.png' }, { k: 'bogus', v: 1 }, null] } } } } });
  assert.equal(repaired.profiles.default.chats.a.it.length, 1);
  const index = emptyIndex();
  const entry = profileEntry(index, 'default');
  for (let i = 0; i < 50; i += 1) entry.chats[`c${i}`] = { m: 'm', ti: 't', la: i, mc: 1, src: '', at: 0, it: Array.from({ length: 50 }, (_, j) => ({ k: 'file', v: `/very/long/path/to/folder/${i}/${j}/document-${j}.pdf`, l: '', t: i })) };
  const big = indexBytes(index);
  const dropped = trimIndex(index, Math.floor(big / 2));
  assert.ok(dropped > 0);
  assert.ok(indexBytes(index) <= Math.floor(big / 2));
  assert.ok(!index.profiles.default.chats.c0, 'the least recently active chat went first');
  assert.ok(index.profiles.default.chats.c49);
  const removed = capChats(index.profiles.default, 5);
  assert.equal(Object.keys(index.profiles.default.chats).length, 5);
  assert.ok(removed > 0);
  assert.equal(collectItems(index).length, 5 * 50);
});

test('listRows and chatMarker', () => {
  const rows = listRows({ sessions: [{ id: 'x', title: '', preview: 'hello', last_active: T0, message_count: 4, source: 'cli' }, { title: 'no id' }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, 'hello');
  assert.equal(rows[0].marker, `${T0}:4`);
  assert.notEqual(chatMarker({ last_active: T0, message_count: 4 }), chatMarker({ last_active: T0, message_count: 5 }));
  assert.notEqual(chatMarker({ last_active: T0, message_count: 4 }), chatMarker({ last_active: T0 + 2, message_count: 4 }));
});

test('view model: search, tabs, sorting and date groups', () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime();
  const at = (days, hour = 10) => new Date(2026, 11, 20 - days, hour, 0).getTime();
  const index = emptyIndex();
  const entry = profileEntry(index, 'default');
  entry.chats.k = { m: '', ti: 'Kitchen layout', la: at(0), it: [{ k: 'image', v: '/h/images/plan.png', l: 'Plan', t: at(0) }, { k: 'link', v: 'https://ideas.example.invalid/galley', l: 'Galley ideas', t: at(1) }] };
  entry.chats.r = { m: '', ti: 'Report', la: at(3), it: [{ k: 'file', v: '~/Documents/q3.pdf', l: '', t: at(3) }, { k: 'file', v: '~/Documents/Alpha.csv', l: '', t: at(40) }] };
  const items = buildItems(index);
  assert.deepEqual(items.map((item) => item.name), ['plan.png', 'Galley ideas', 'q3.pdf', 'Alpha.csv']);
  assert.equal(items[0].caption, 'Plan');
  assert.equal(items[1].host, 'ideas.example.invalid');
  assert.deepEqual(searchItems(items, 'kitchen').map((item) => item.name), ['plan.png', 'Galley ideas'], 'chat titles are searched');
  assert.deepEqual(searchItems(items, 'q3 pdf').map((item) => item.name), ['q3.pdf']);
  assert.deepEqual(filterTab(items, 'files').map((item) => item.name), ['q3.pdf', 'Alpha.csv']);
  assert.deepEqual(sortItems(items, 'name').map((item) => item.name), ['Alpha.csv', 'Galley ideas', 'plan.png', 'q3.pdf']);
  assert.deepEqual(sortItems(items, 'oldest').map((item) => item.name), ['Alpha.csv', 'q3.pdf', 'Galley ideas', 'plan.png']);
  assert.deepEqual(groupItems(sortItems(items, 'newest'), 'newest', now).map((s) => s.bucket), ['today', 'yesterday', 'week', 'm:2026-11']);
  assert.deepEqual(groupItems(sortItems(items, 'chat'), 'chat', now).map((s) => s.chat.title), ['Kitchen layout', 'Report']);
  assert.equal(dateBucket(0, now), 'unknown');
  assert.equal(dateBucket(at(10), now), 'month');
});
