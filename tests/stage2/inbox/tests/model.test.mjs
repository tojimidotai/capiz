// P-inbox: logic tests for Web/studio/pages/inbox/model.mjs, watch.mjs and badge.mjs (BUILD-PLAN §7 P-inbox):
// multi-profile merge and sort, new-unread detection (never on first load), optimistic read/unread, plus filtering,
// plain previews, the reader's final reply, the chat draft, compact times, the badge module and the strings rules.
// Run: node --test tests/stage2/inbox/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const PAGE = new URL('studio/pages/inbox/', WEB);
const m = await import(new URL('model.mjs', PAGE).href);
const watch = await import(new URL('watch.mjs', PAGE).href);
const badge = (await import(new URL('badge.mjs', PAGE).href)).default;
const STRINGS = (await import(new URL('strings.mjs', PAGE).href)).default;
const { pageStrings } = await import(new URL('studio/i18n.mjs', WEB).href);
const t = pageStrings('inbox', STRINGS);

const S = 1_797_790_000; // epoch seconds, as inbox.list sends delivered_at
const raw = (id, at, extra = {}) => ({ session_id: id, job_id: `job_${id}`, job_name: `Job ${id}`, delivered_at: at, preview: `Preview ${id}`, unread: false, running: false, ...extra });

test('normaliseList: keys, epoch seconds → ms, whitespace, duplicates, unread_count', () => {
  const list = m.normaliseList({
    items: [
      raw('a', S + 10, { unread: true, job_name: '  Daily\n digest ', preview: 'Three  things\n\ntoday' }),
      raw('a', S + 10),                 // duplicate session id: dropped
      { session_id: '', job_name: 'no id' },
      null,
      raw('b', S, { job_name: '', job_id: 'job_named_by_id' }),
    ],
    unread_count: 7,
  }, 'bumble');
  assert.equal(list.items.length, 2);
  const [a, b] = list.items;
  assert.equal(a.key, 'bumble/a');
  assert.equal(a.profile, 'bumble');
  assert.equal(a.deliveredAt, (S + 10) * 1000);
  assert.equal(a.jobName, 'Daily digest');
  assert.equal(a.preview, 'Three things today');
  assert.equal(a.unread, true);
  assert.equal(b.jobName, 'job_named_by_id', 'a missing job name falls back to the job id');
  assert.equal(list.unreadCount, 7, 'Hermes counts the newest 200; keep its number');
  assert.equal(m.normaliseList({ items: [raw('x', S, { unread: true })] }, 'default').unreadCount, 1, 'no unread_count → counted');
  assert.deepEqual(m.normaliseList(null, 'default'), { items: [], unreadCount: 0 });
  assert.equal(m.normaliseItem(raw('y', 'nonsense'), 'default').deliveredAt, 0);
  assert.equal(m.normaliseItem(raw('y', S * 1000), 'default').deliveredAt, S * 1000, 'ms stay ms');
});

test('mergeLists: every agent, newest delivery first, stable ties, per-agent errors kept', () => {
  const bumble = m.normaliseList({ items: [raw('b1', S + 30, { unread: true }), raw('b2', S + 5)] }, 'bumble').items;
  const def = m.normaliseList({ items: [raw('d1', S + 20, { unread: true }), raw('d2', S + 5), raw('d3', S + 40, { running: true, unread: true })] }, 'default').items;
  const merged = m.mergeLists([{ profile: 'bumble', items: bumble }, { profile: 'default', items: def }]);
  assert.deepEqual(merged.items.map((item) => item.key), ['default/d3', 'bumble/b1', 'default/d1', 'bumble/b2', 'default/d2']);
  assert.deepEqual(merged.loaded, ['bumble', 'default']);
  assert.deepEqual(merged.unreadByProfile, { bumble: 1, default: 2 });
  assert.deepEqual(merged.byProfile.default.map((item) => item.sessionId), ['d3', 'd1', 'd2']);

  const error = { kind: 'timeout', message: 'slow' };
  const partial = m.mergeLists([{ profile: 'bumble', error }, { profile: 'default', items: def }]);
  assert.deepEqual(partial.items.map((item) => item.profile), ['default', 'default', 'default'], 'the rest still renders');
  assert.equal(partial.errors.bumble, error);
  assert.deepEqual(partial.loaded, ['default']);

  const stale = m.mergeLists([{ profile: 'bumble', items: bumble, error }]);
  assert.equal(stale.items.length, 2, 'last good rows plus an error: both kept');
  assert.equal(stale.errors.bumble, error);
});

test('allUnsupported: only when every agent answered -32601', () => {
  const unknown = { kind: 'unknown_method' };
  assert.equal(m.allUnsupported([{ profile: 'a', error: unknown }, { profile: 'b', error: unknown }]), true);
  assert.equal(m.allUnsupported([{ profile: 'a', error: unknown }, { profile: 'b', items: [] }]), false);
  assert.equal(m.allUnsupported([{ profile: 'a', error: { kind: 'offline' } }]), false);
  assert.equal(m.allUnsupported([]), false);
});

test('optimistic read: begin → applied; success keeps it until a load that started after; failure rolls back', () => {
  const pending = new Map();
  const items = m.normaliseList({ items: [raw('a', S, { unread: true }), raw('b', S - 5, { unread: false })] }, 'bumble').items;
  m.beginMark(pending, 'bumble/a', false, 1);
  let shown = m.applyPending(items, pending);
  assert.equal(shown[0].unread, false, 'opening shows it read at once');
  assert.equal(shown[1], items[1], 'untouched rows keep their object');
  assert.equal(items[0].unread, true, 'the server rows are not mutated');

  // A refresh that started BEFORE the write settled may still say unread: the override stays.
  const loadStartedBefore = 1000;
  assert.equal(m.settleMark(pending, 'bumble/a', 1, { ok: true, at: 1500 }), true);
  m.prunePending(pending, loadStartedBefore);
  assert.equal(pending.has('bumble/a'), true);
  shown = m.applyPending(items, pending);
  assert.equal(shown[0].unread, false, 'a stale answer cannot flip the fresh mark back');
  // A load that started after the write settled has the truth: the override goes.
  m.prunePending(pending, 1600);
  assert.equal(pending.size, 0);

  // Failure: the row rolls back at once.
  m.beginMark(pending, 'bumble/a', false, 2);
  assert.equal(m.settleMark(pending, 'bumble/a', 2, { ok: false }), true);
  assert.equal(m.applyPending(items, pending)[0].unread, true);

  // Mark as unread, then a quick second toggle: the first answer is ignored.
  m.beginMark(pending, 'bumble/b', true, 3);
  m.beginMark(pending, 'bumble/b', false, 4);
  assert.equal(m.settleMark(pending, 'bumble/b', 3, { ok: false }), false, 'superseded mark: ignored, no rollback');
  assert.equal(m.applyPending(items, pending)[1].unread, false);
  assert.equal(m.settleMark(pending, 'bumble/b', 4, { ok: true, at: 10 }), true);

  // prunePending limited to the agents a partial load covered.
  m.beginMark(pending, 'default/z', false, 5);
  m.settleMark(pending, 'default/z', 5, { ok: true, at: 10 });
  m.prunePending(pending, 20, ['bumble']);
  assert.deepEqual([...pending.keys()], ['default/z']);
});

test('visibleItems: scope, Unread tab keeps the open row, search over name, preview and agent', () => {
  const items = m.mergeLists([
    { profile: 'bumble', items: m.normaliseList({ items: [raw('b1', S + 3, { unread: true, job_name: 'Weekly shopping list', preview: 'oats, pears' }), raw('b2', S + 2, { job_name: 'Bin reminder' })] }, 'bumble').items },
    { profile: 'default', items: m.normaliseList({ items: [raw('d1', S + 1, { unread: true, job_name: 'Daily digest', preview: 'Café at 10:00' })] }, 'default').items },
  ]).items;
  const keys = (list) => list.map((item) => item.key);
  assert.deepEqual(keys(m.visibleItems(items)), ['bumble/b1', 'bumble/b2', 'default/d1']);
  assert.deepEqual(keys(m.visibleItems(items, { scope: 'default' })), ['default/d1']);
  assert.deepEqual(keys(m.visibleItems(items, { tab: 'unread' })), ['bumble/b1', 'default/d1']);
  assert.deepEqual(keys(m.visibleItems(items, { tab: 'unread', keep: 'bumble/b2' })), ['bumble/b1', 'bumble/b2', 'default/d1'], 'the open row stays after it was read');
  assert.deepEqual(keys(m.visibleItems(items, { query: 'cafe' })), ['default/d1'], 'accents folded');
  assert.deepEqual(keys(m.visibleItems(items, { query: 'bumble bin' })), ['bumble/b2'], 'every word, agent name included');
  assert.deepEqual(keys(m.visibleItems(items, { query: 'nothing like this' })), []);
  assert.deepEqual(m.countItems(items), { total: 3, unread: 2, running: 0 });
  assert.deepEqual(m.badgeFor(4), { count: 4, tone: 'accent', dot: false });
});

test('diffNew: never on the first load; then unread + not running + new (or was running)', () => {
  const list = (rows) => m.normaliseList({ items: rows }, 'bumble').items;
  const first = list([raw('a', S, { unread: true }), raw('r', S + 1, { unread: true, running: true })]);
  const one = m.diffNew(undefined, first);
  assert.deepEqual(one.fresh, [], 'results delivered before Capiz looked are not news');
  const second = list([raw('n', S + 9, { unread: true }), raw('q', S + 8, { unread: false }), raw('s', S + 7, { unread: true, running: true }), ...first.map((item) => ({ session_id: item.sessionId, job_id: item.jobId, job_name: item.jobName, delivered_at: item.deliveredAt / 1000, preview: item.preview, unread: item.unread, running: item.running }))]);
  const two = m.diffNew(one.next, second);
  assert.deepEqual(two.fresh.map((item) => item.sessionId), ['n'], 'new read rows and new running rows are not announced');
  const third = list([raw('r', S + 1, { unread: true, running: false }), raw('q', S + 8, { unread: false }), raw('a', S, { unread: true })]);
  const three = m.diffNew(two.next, third);
  assert.deepEqual(three.fresh.map((item) => item.sessionId), ['r'], 'a run that finished is news');
  const fourth = list([raw('a', S, { unread: true }), raw('q', S + 8, { unread: true })]);
  assert.deepEqual(m.diffNew(three.next, fourth).fresh.map((item) => item.sessionId), [], 'read → unread again (marked elsewhere) is not news');
});

test('announcement: one result names it with a plain preview; several are counted', () => {
  const list = (rows) => m.normaliseList({ items: rows }, 'default').items;
  const single = m.announcement(list([raw('a', S, { job_name: 'Daily digest', preview: 'Three things today: - **10:00** boiler - **13:30** bank' })]), { t });
  assert.equal(single.title, 'New result from Daily digest');
  assert.equal(single.body, 'Three things today: 10:00 boiler · 13:30 bank');
  assert.equal(single.count, 1);
  const empty = m.announcement(list([raw('a', S, { job_name: 'Bins', preview: '' })]), { t });
  assert.equal(empty.body, 'Finished just now.');
  const many = m.announcement(list([raw('a', S + 3, { job_name: 'Daily digest' }), raw('b', S + 2, { job_name: 'Price watch' }), raw('c', S + 1, { job_name: 'Bins' }), raw('d', S, { job_name: 'Daily digest' })]), { t });
  assert.equal(many.title, '4 new routine results');
  assert.equal(many.body, 'Daily digest, Price watch and 1 more');
  assert.equal(many.item.sessionId, 'a', 'the newest is the one a click shows');
  const two = m.announcement(list([raw('a', S + 3, { job_name: 'Daily digest' }), raw('b', S + 2, { job_name: 'Price watch' })]), { t, list: (names) => names.join(' and ') });
  assert.equal(two.body, 'Daily digest and Price watch');
  assert.equal(m.announcement([], { t }), null);
});

test('plainPreview: Markdown marks go, lists and tables read with " · ", prose dashes stay', () => {
  assert.equal(m.plainPreview('## Done - Sent the tax letter - Ordered the shed ## Next 1. Renew [the passport](https://gov.example.invalid/x) 2. Book'),
    'Done · Sent the tax letter · Ordered the shed Next · Renew the passport · Book');
  assert.equal(m.plainPreview('| Area | Status | |---|---| | Home | on track |'), 'Area · Status · Home · on track');
  assert.equal(m.plainPreview('Rain after 15:00 - bring an umbrella.'), 'Rain after 15:00 - bring an umbrella.');
  assert.equal(m.plainPreview('So 2 - 1 = 1'), 'So 2 - 1 = 1', 'one dash in a sentence stays');
  assert.equal(m.plainPreview('Use `ls -la` and ![chart](x.png) **now**'), 'Use ls -la and chart now');
  assert.equal(m.plainPreview('- only one item'), 'only one item');
  assert.equal(m.plainPreview('> quoted line'), 'quoted line');
  assert.equal(m.plainPreview(''), '');
  assert.equal(m.plainPreview(null), '');
});

test('finalReply / rowText: the last written assistant reply; tool calls, compaction notes and parts handled', () => {
  const rows = [
    { role: 'user', content: 'Summarize my day' },
    { role: 'assistant', content: 'First draft' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1' }] },
    { role: 'tool', content: '{"ok":true}' },
    { role: 'assistant', content: [{ type: 'text', text: 'Final ' }, { type: 'image_url', image_url: 'data:x' }, { type: 'text', text: 'answer' }] },
    { role: 'assistant', display_kind: 'compaction', content: 'Earlier turns were summarized' },
  ];
  assert.deepEqual(m.finalReply(rows), { text: 'Final answer', index: 4 });
  assert.equal(m.finalReply([{ role: 'user', content: 'x' }]), null);
  assert.equal(m.finalReply(null), null);
  assert.equal(m.rowText({ role: 'assistant', text: 'from text' }), 'from text');
  assert.equal(m.rowText({ content: { type: 'text', text: 'object' } }), 'object');
  assert.equal(m.rowText({ content: ['a', 'b'] }), 'ab');
});

test('chatDraft: intro, quoted result (cut at a line end), room to type; preview when the reply is not loaded', () => {
  const item = m.normaliseItem(raw('a', S, { job_name: 'Daily digest', preview: 'Short preview' }), 'default');
  assert.equal(m.chatDraft(item, 'Line one\n\nLine two', { t, when: 'Dec 20, 8:02 AM' }),
    'About the “Daily digest” result from Dec 20, 8:02 AM:\n\n> Line one\n>\n> Line two\n\n');
  assert.equal(m.chatDraft(item, '', { t, when: 'today' }), 'About the “Daily digest” result from today:\n\n> Short preview\n\n');
  const long = Array.from({ length: 200 }, (_, i) => `Line ${i} with some words`).join('\n');
  const draft = m.chatDraft(item, long, { t, when: 'x' });
  assert.ok(draft.length < m.DRAFT_QUOTE_CHARS + 200, 'quote is capped');
  assert.ok(draft.trimEnd().endsWith('…'), 'cut is marked');
  assert.equal(m.cutText('word '.repeat(100), 50).length <= 51, true);
});

test('shortWhen: today time, Yesterday, weekday this week, month+day this year, else with the year', () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime(); // Sun Dec 20 2026 15:00 local
  const at = (y, mo, d, h = 9, mi = 5) => new Date(y, mo, d, h, mi).getTime();
  const opts = { now, locale: 'en-US', yesterday: 'Yesterday' };
  assert.match(m.shortWhen(at(2026, 11, 20, 8, 2), opts), /^8:02\s?AM$/);
  assert.equal(m.shortWhen(at(2026, 11, 19, 23, 50), opts), 'Yesterday');
  assert.equal(m.shortWhen(at(2026, 11, 15), opts), 'Tue');
  assert.equal(m.shortWhen(at(2026, 11, 13), opts), 'Dec 13');
  assert.equal(m.shortWhen(at(2025, 11, 13), opts), 'Dec 13, 2025');
  assert.equal(m.shortWhen(0, opts), '');
  assert.equal(m.shortWhen(Number.NaN, opts), '');
  assert.match(m.shortWhen(at(2026, 11, 20, 8, 2), { ...opts, locale: 'de-DE' }), /^0?8:02$/);
});

test('parseKey / itemKey round-trip', () => {
  assert.deepEqual(m.parseKey(m.itemKey('bumble', 'local-abc')), { profile: 'bumble', sessionId: 'local-abc' });
  assert.equal(m.parseKey('nope'), null);
  assert.equal(m.parseKey('/x'), null);
});

test('watch.observe: first list per agent is a baseline; later news announced once (page + badge share it)', async () => {
  watch.resetForTests();
  const list = (rows) => m.normaliseList({ items: rows }, 'bumble').items;
  assert.deepEqual(watch.observe('bumble', list([raw('a', S, { unread: true })])), [], 'first load: no notice');
  const next = list([raw('b', S + 5, { unread: true, job_name: 'Weekly shopping list' }), raw('a', S, { unread: true })]);
  assert.deepEqual(watch.observe('bumble', next).map((item) => item.sessionId), ['b']);
  assert.deepEqual(watch.observe('bumble', next), [], 'the same answer seen again (badge after page): nothing');
  watch.keepProfiles(['default']);
  assert.deepEqual(watch.observe('bumble', list([raw('c', S + 9, { unread: true }), ...[]])), [], 'an agent served again starts with a baseline');
  await new Promise((resolve) => setTimeout(resolve, 450));
  const notices = watch.recentNotices();
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, 'New result from Weekly shopping list');
  assert.equal(notices[0].toast, false, 'no document focus in node: no in-app toast');
  watch.resetForTests();
});

test('badge.compute: unread summed over agents, pending marks applied, -32601 everywhere hides it', async () => {
  watch.resetForTests();
  const lists = {
    bumble: { items: [raw('b1', S, { unread: true }), raw('b2', S, { unread: true })], unread_count: 2 },
    default: { items: [raw('d1', S, { unread: true }), raw('d2', S)], unread_count: 1 },
  };
  const calls = [];
  const api = { async rpc(method, params, opts) { calls.push([method, params, opts.profile]); return lists[opts.profile]; } };
  const result = await badge.compute({ api, profiles: ['bumble', 'default'], signal: undefined });
  assert.deepEqual(result, { count: 3, tone: 'accent', dot: false, label: '3 unread' });
  assert.deepEqual(calls.map((call) => [call[0], call[1].limit, call[2]]), [['inbox.list', 200, 'bumble'], ['inbox.list', 200, 'default']]);
  m.beginMark(watch.pending, 'bumble/b1', false, 1);
  assert.equal((await badge.compute({ api, profiles: ['bumble', 'default'] })).count, 2, 'an open (being marked) row no longer counts');
  m.settleMark(watch.pending, 'bumble/b1', 1, { ok: true, at: 1 });
  assert.equal((await badge.compute({ api, profiles: ['bumble', 'default'] })).count, 3, 'a mark settled before the calls started: Hermes\' answer wins');
  assert.equal(watch.pending.has('bumble/b1'), true, 'the badge never edits the page\'s marks');
  watch.pending.clear();
  const partial = { async rpc(method, params, opts) { if (opts.profile === 'bumble') throw Object.assign(new Error('x'), { kind: 'offline' }); return lists.default; } };
  assert.equal((await badge.compute({ api: partial, profiles: ['bumble', 'default'] })).count, 1, 'a failing agent leaves the rest');
  const old = { async rpc() { throw Object.assign(new Error('nope'), { kind: 'unknown_method' }); } };
  assert.deepEqual(await badge.compute({ api: old, profiles: ['bumble', 'default'] }), { count: null, tone: 'accent', dot: false, label: '' });
  const abort = { async rpc() { const e = new Error('aborted'); e.name = 'AbortError'; throw e; } };
  await assert.rejects(badge.compute({ api: abort, profiles: ['default'] }), /aborted/);
  assert.equal(badge.id, 'inbox');
  assert.deepEqual(badge.events, ['sessions.changed']);
  watch.resetForTests();
});

test('strings: every t() key used by the page exists; plurals have one/other; no raw "session" or "profile" wording', () => {
  const files = readdirSync(new URL('.', PAGE)).filter((name) => name.endsWith('.mjs') && name !== 'strings.mjs');
  const used = new Set();
  for (const name of files) {
    const source = readFileSync(new URL(name, PAGE), 'utf8');
    for (const match of source.matchAll(/\bt\('([A-Za-z0-9]+)'/g)) used.add(match[1]);
    for (const match of source.matchAll(/t\((?:[^()]*\?\s*)'([A-Za-z0-9]+)'\s*:\s*'([A-Za-z0-9]+)'/g)) { used.add(match[1]); used.add(match[2]); }
  }
  const missing = [...used].filter((key) => !(key in STRINGS));
  assert.deepEqual(missing, []);
  for (const [key, value] of Object.entries(STRINGS)) {
    if (typeof value === 'object') assert.ok(value.one && value.other, `${key} has one/other`);
    const text = typeof value === 'object' ? `${value.one} ${value.other}` : value;
    assert.doesNotMatch(text, /\bsession|\bprofile|cron job/i, `${key} uses Capiz's words (chat, agent, routine)`);
  }
  assert.equal(t('countUnread', { count: 1 }), '1 unread');
  assert.equal(t('notifyMany', { count: 2 }), '2 new routine results');
});

test('page module contract: id, scope, tabs, mount export', async () => {
  const mod = await import(new URL('index.mjs', PAGE).href);
  assert.equal(mod.page.id, 'inbox');
  assert.equal(mod.page.scope, 'profile-or-all');
  assert.deepEqual(mod.page.tabs.map((tab) => tab.id), ['all', 'unread']);
  assert.equal(mod.page.defaultTab, 'all');
  assert.equal(typeof mod.mount, 'function');
});
