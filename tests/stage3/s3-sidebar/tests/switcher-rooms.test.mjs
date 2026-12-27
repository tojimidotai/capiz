// s3-sidebar: switcher sections and ranking (DESIGN-3 §5.3: prefix first, member names find rooms), pick actions,
// the New chat ▾ menu (§5.4), and the rooms list model (§5.5: fold state, scope, search, capsules, threads).
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const shelf = await import(new URL('studio/team/shelf.mjs', WEB).href);
const sw = await import(new URL('studio/team/switcher.mjs', WEB).href);
const rl = await import(new URL('studio/team/rooms-list.mjs', WEB).href);
const kit = await import(new URL('studio/kit.mjs', WEB).href);

const NOW = 1_800_000_000_000;
const A = (profile, title, description = '', state = {}) => ({ profile, title, description, state: { available: true, ...state }, directChat: { exists: true } });
const TEAM = shelf.normaliseTeam({
  agents: [
    A('bumble', 'Bumble', 'Household helper: bins and groceries', { working: true }),
    A('desk', 'Desk', 'Notes and lists', { unseen: true }),
    A('juniper', 'Juniper', 'Research lead', { lastActive: NOW - 2 * 3600e3 }),
    A('june', 'Ajune', 'Calendar for June'),
    A('atlas', 'Atlas', 'Travel plans'),
  ],
  rooms: [
    { id: 'room-launch', name: 'Launch room', members: ['bumble', 'desk', 'juniper', 'atlas'], state: { working: true } },
    { id: 'room-trip', name: 'Weekend trip', members: ['juniper', 'atlas'], sync: 'local', state: { open: true }, threads: [{ id: 'thr-1', title: 'Thursday timing', unread: 2 }, { id: 'main', title: 'main', current: true }] },
  ],
  agentForNewChats: 'bumble',
});

const ids = (section) => section.items.map((item) => item.id);

test('sections: Agents in shelf order (hidden last, marked), Rooms with members, More pinned', () => {
  const sections = sw.switcherSections(TEAM, { hidden: ['desk'], canNewRoom: true, now: NOW });
  assert.deepEqual(sections.map((s) => s.id), ['agents', 'rooms', 'more']);
  assert.deepEqual(ids(sections[0]), ['agent:bumble', 'agent:juniper', 'agent:june', 'agent:atlas', 'agent:desk']);
  const by = Object.fromEntries(sections[0].items.map((i) => [i.profile, i]));
  assert.equal(by.bumble.meta, 'Working');
  assert.equal(by.desk.meta, 'New reply', 'a state wins over "Hidden"');
  assert.match(by.juniper.meta, /^2\s?h/);
  assert.equal(sections[1].items[0].subtitle, 'Bumble, Desk, Juniper, Atlas');
  assert.equal(sections[1].items[1].meta, 'Not saved');
  assert.deepEqual(ids(sections[2]), ['more:new-room', 'more:new-agent', 'more:manage', 'more:show:desk']);
  assert.equal(sections[2].pinned, true);
  assert.equal(sections[2].items[3].title, 'Show Desk in direct chats');
});

test('ranking through kit.paletteFilter: prefix first; a member name finds its rooms; More stays', () => {
  const sections = sw.switcherSections(TEAM, { canNewRoom: true, now: NOW });
  const ju = kit.paletteFilter(sections, 'ju');
  assert.deepEqual(ids(ju[0]), ['agent:juniper', 'agent:june'], 'title prefix (Juniper) before keyword prefix (june id) / contains');
  assert.deepEqual(ids(ju[1]), ['room:room-launch', 'room:room-trip'], 'rooms found by the member name "Juniper"');
  const desk = kit.paletteFilter(sections, 'desk');
  assert.deepEqual(ids(desk[0]), ['agent:desk']);
  assert.deepEqual(ids(desk[1]), ['room:room-launch']);
  assert.equal(desk.at(-1).id, 'more');
  const none = kit.paletteFilter(sections, 'zzzz');
  assert.equal(kit.paletteNothingMatches(none, 'zzzz'), true);
  assert.deepEqual(none.map((s) => s.id), ['more']);
});

test('"New chat with…" mode lists agents only; section moves to the top; New room… only with R1 hook', () => {
  const nc = sw.switcherSections(TEAM, { mode: 'new-chat', canNewRoom: true });
  assert.deepEqual(nc.map((s) => s.id), ['agents']);
  assert.deepEqual(sw.switcherSections(TEAM, { section: 'rooms' }).map((s) => s.id), ['rooms', 'agents', 'more']);
  assert.ok(!ids(sw.switcherSections(TEAM, { canNewRoom: false }).at(-1)).includes('more:new-room'));
  const ro = sw.switcherSections(TEAM, { canNewRoom: true, readOnly: true });
  assert.equal(ro.at(-1).items[0].disabled, true, 'New room… disabled in the read-only test');
  assert.deepEqual(sw.switcherHints('new-chat').map((h) => h.keys), ['⏎', 'esc']);
  assert.deepEqual(sw.switcherHints('go').map((h) => h.label), ['Open', 'New chat', 'Customise', 'Close']);
});

test('pick actions: ⏎ open · ⌘⏎ new chat · ⌥⏎ customise; rooms: open · new thread · settings; new-chat mode', () => {
  const agent = { kind: 'agent', profile: 'juniper' };
  const room = { kind: 'room', roomId: 'room-launch' };
  assert.deepEqual(sw.switcherAction(agent, null), { action: 'open-direct', profile: 'juniper' });
  assert.deepEqual(sw.switcherAction(agent, 'cmd'), { action: 'new-chat', profile: 'juniper' });
  assert.deepEqual(sw.switcherAction(agent, 'option'), { action: 'customise', profile: 'juniper' });
  assert.deepEqual(sw.switcherAction(agent, 'option', 'new-chat'), { action: 'new-chat', profile: 'juniper' });
  assert.deepEqual(sw.switcherAction(room, null), { action: 'open-room', roomId: 'room-launch' });
  assert.deepEqual(sw.switcherAction(room, 'cmd'), { action: 'open-room', roomId: 'room-launch', thread: 'new' });
  assert.deepEqual(sw.switcherAction(room, 'option'), { action: 'room-settings', roomId: 'room-launch' });
  assert.deepEqual(sw.switcherAction({ kind: 'more', action: 'manage' }, null), { action: 'manage', profile: undefined });
  assert.deepEqual(sw.switcherAction({ kind: 'evil' }, null), { action: 'none' });
  assert.deepEqual(sw.switcherAction(null, null), { action: 'none' });
});

test('read-only: an agent without a direct chat cannot be opened from the switcher (new chat still can)', () => {
  const t = shelf.normaliseTeam({ agents: [{ profile: 'desk', directChat: { exists: false }, state: {} }, { profile: 'bumble', directChat: { exists: true }, state: {} }] });
  const go = sw.switcherSections(t, { readOnly: true })[0].items;
  assert.equal(go.find((i) => i.profile === 'desk').disabled, true);
  assert.equal(go.find((i) => i.profile === 'bumble').disabled, false);
  assert.equal(sw.switcherSections(t, { mode: 'new-chat', readOnly: true })[0].items.find((i) => i.profile === 'desk').disabled, false);
});

test('New chat ▾ menu: header, agents with ✓ on the agent for new chats, Other agent…, New room… with the hook', () => {
  const items = sw.newChatMenuItems(TEAM, { canNewRoom: true });
  assert.deepEqual(items[0], { id: 'header', header: true, title: 'New chat with' });
  assert.equal(items.find((i) => i.id === 'agent:bumble').checked, true);
  assert.equal(items.filter((i) => i.checked).length, 1);
  assert.ok(items.some((i) => i.id === 'other' && i.title === 'Other agent…'));
  assert.equal(items.at(-1).id, 'new-room');
  assert.ok(items.at(-2).separator);
  const plain = sw.newChatMenuItems(TEAM, { canNewRoom: false });
  assert.equal(plain.at(-1).id, 'other');
  const ro = sw.newChatMenuItems(TEAM, { canNewRoom: true, readOnly: true });
  assert.equal(ro.at(-1).enabled, false);
  assert.ok(kit.menuPayload(items, { checks: true }).every((entry) => entry.separator || typeof entry.title === 'string'));
});

test('rooms fold state: only true folds; junk is unfolded', () => {
  assert.equal(rl.parseCollapsed(true), true);
  for (const junk of [false, 'true', 1, {}, [], null, undefined]) assert.equal(rl.parseCollapsed(junk), false);
});

test('rooms list: Recents only, flag and setting, search by name and members, capsules, threads under the open room', () => {
  const m = rl.roomsListModel(TEAM, {});
  assert.equal(m.visible, true);
  assert.equal(m.count, 2);
  const [launch, trip] = m.rows;
  assert.equal(launch.capsule, 'working');
  assert.equal(launch.ariaLabel, 'Launch room, room with 4 agents, answering');
  assert.deepEqual(launch.threads, [], 'threads only under the open room');
  assert.equal(trip.capsule, 'notSaved');
  assert.equal(trip.ariaLabel, 'Weekend trip, room with 2 agents, not saved');
  assert.deepEqual(trip.threads.map((t) => [t.id, t.title, t.current]), [['main', 'Main thread', true], ['thr-1', 'Thursday timing', false]]);
  assert.equal(trip.threads[1].ariaLabel, 'Thursday timing, thread in Weekend trip, 2 unread');
  assert.equal(rl.roomsListModel(TEAM, { scope: 'projects' }).visible, false);
  assert.equal(rl.roomsListModel(TEAM, { enabled: false }).visible, false);
  assert.equal(rl.roomsListModel(TEAM, { botMode: false }).visible, false);
  assert.equal(rl.roomsListModel(shelf.normaliseTeam({ agents: [], rooms: [] }), {}).visible, false);
  assert.deepEqual(rl.roomsListModel(TEAM, { query: 'DESK' }).rows.map((r) => r.id), ['room-launch'], 'member name');
  assert.deepEqual(rl.roomsListModel(TEAM, { query: 'week' }).rows.map((r) => r.id), ['room-trip'], 'room name');
  assert.equal(rl.roomsListModel(TEAM, { query: 'nothing here' }).visible, false);
  const folded = rl.roomsListModel(TEAM, { folded: ['room-trip'] }).rows[1];
  assert.equal(folded.threadsShown, false);
  assert.deepEqual(folded.threads, []);
  const opening = rl.roomsListModel(TEAM, { openingId: 'room-launch' }).rows[0];
  assert.equal(opening.capsule, null, 'a spinner replaces the capsule while opening');
  assert.equal(opening.opening, true);
  assert.equal(rl.roomsListModel(TEAM, { collapsed: true }).collapsed, true);
});

test('room menu: Open · New thread · Room settings… (R1 hook) · Delete room… (only with a delete hook)', () => {
  const row = { id: 'room-launch', name: 'Launch room' };
  assert.deepEqual(rl.roomMenuItems(row).map((i) => i.id), ['open', 'new-thread']);
  assert.deepEqual(rl.roomMenuItems(row, { canSettings: true, canDelete: true }).map((i) => i.id || 'sep'), ['open', 'new-thread', 'settings', 'sep', 'delete']);
  assert.equal(rl.roomMenuItems(row, { canDelete: true, readOnly: true }).at(-1).enabled, false);
});
