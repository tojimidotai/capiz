// s3-sidebar: the direct chats shelf model (DESIGN-3 §5.2, §5.10-5.12): team normaliser, order, overflow "+N",
// hidden agents, compact switch at 760 px, name truncation, tooltip lines, accessible names, reorder, storage junk.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const shelf = await import(new URL('studio/team/shelf.mjs', WEB).href);
const tm = await import(new URL('lib/team-model.mjs', WEB).href);

const NOW = 1_800_000_000_000;
const face = { kind: 'face', faceSeed: 'x', src: 'data:image/svg+xml;utf8,%3Csvg%2F%3E', tint: '#aa5500' };
function agent(profile, extra = {}) {
  return { profile, title: profile[0].toUpperCase() + profile.slice(1), description: '', picture: face, state: { available: true, lastActive: 0 }, directChat: { exists: true }, ...extra };
}
const FIVE = ['bumble', 'desk', 'juniper', 'atlas', 'lumen'];
function team(ids = FIVE, extra = {}) {
  return shelf.normaliseTeam({ agents: ids.map((id) => agent(id)), rooms: [], agentForNewChats: 'bumble', ...extra });
}
function model(opts = {}) {
  return shelf.buildShelfModel({ team: team(opts.ids), enabled: true, botMode: true, sidebarWidth: 288, windowHeight: 820, now: NOW, ...opts, ...(opts.team ? { team: opts.team } : {}) });
}

test('normaliser: invalid ids, duplicates, junk keys and prototype keys are dropped; strings cleaned', () => {
  const raw = {
    agents: [
      agent('bumble'), agent('bumble'), { profile: '../etc' }, { profile: 'UPPER' }, { profile: '__proto__' }, null, 7,
      { profile: 'desk', title: 'De\u202Esk\u200B', description: 'Line\none\u0007', state: { working: 'yes', waiting: true, available: false }, picture: { kind: 'image', src: 'javascript:alert(1)', onload: 'x' } },
    ],
    rooms: [{ id: 'room 1' }, { id: 'room-a', name: '<b>Launch</b>', members: ['bumble', 'desk', 'bad id', 'bumble'], state: { working: true }, sync: 'weird', threads: [{ id: 'main', current: true }, { id: 'has space' }] }],
    agentForNewChats: 'not valid!',
    __proto__: { polluted: true },
  };
  const t = shelf.normaliseTeam(raw);
  assert.deepEqual(t.agents.map((a) => a.id), ['bumble', 'desk']);
  const desk = t.agents[1];
  assert.equal(desk.title, 'Desk', 'bidi and zero-width characters removed');
  assert.equal(desk.description, 'Line one', 'controls removed, line break folded');
  assert.equal(desk.state.working, false, 'only true counts');
  assert.equal(desk.state.waiting, true);
  assert.equal(desk.state.available, false);
  assert.equal(desk.picture.onload, undefined, 'unknown picture fields dropped');
  assert.equal(desk.picture.src, 'javascript:alert(1)', 'kept as data; kit.isSafeImageSrc refuses it when drawing');
  assert.equal(t.agentForNewChats, '');
  assert.equal(t.rooms.length, 1);
  assert.equal(t.rooms[0].name, '<b>Launch</b>', 'text, never markup (set with textContent)');
  assert.deepEqual(t.rooms[0].members, ['bumble', 'desk']);
  assert.equal(t.rooms[0].sync, 'saved');
  assert.deepEqual(t.rooms[0].threads.map((x) => x.id), ['main']);
  assert.equal(t.rooms[0].open, true, 'a current thread marks the open room');
  assert.equal({}.polluted, undefined);
});

test('pictures: a legacy shape gets its drawn source (LO-W1C-1); a Hermes face gets its tint as colour', () => {
  const legacy = shelf.drawablePicture({ kind: 'legacy-shape', shape: 'cloud', color: '#3a7bd5' }, 'juniper');
  assert.match(legacy.src, /^data:image\/svg\+xml/);
  assert.equal(legacy.seed, 'juniper');
  const tinted = shelf.drawablePicture(face, 'atlas');
  assert.equal(tinted.color, '#aa5500');
  assert.deepEqual(shelf.drawablePicture(null, 'x'), { kind: 'fallback', seed: 'x' });
});

test('order: agent for new chats first, then last activity; a saved order wins; new agents go last', () => {
  const t = shelf.normaliseTeam({
    agents: [agent('desk', { state: { lastActive: NOW - 60e3 } }), agent('atlas', { state: { lastActive: NOW - 1e3 } }), agent('bumble'), agent('juniper', { state: { lastActive: NOW - 9e5 } })],
    agentForNewChats: 'bumble',
  });
  assert.deepEqual(shelf.buildShelfModel({ team: t, botMode: true, now: NOW }).pins.map((p) => p.id), ['bumble', 'atlas', 'desk', 'juniper']);
  const saved = shelf.buildShelfModel({ team: t, botMode: true, order: ['juniper', 'desk', 'gone', 'BAD'], now: NOW });
  assert.deepEqual(saved.pins.map((p) => p.id), ['juniper', 'desk', 'bumble', 'atlas']);
});

test('slots and overflow: 288 px → 5 slots; 7 agents → 4 pins + "+3"; compact under 760 px → 8 slots', () => {
  const seven = ['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'finch', 'quill'];
  const m = model({ ids: seven });
  assert.equal(m.slots, 5);
  assert.equal(m.pins.length, 4);
  assert.deepEqual(m.overflow && { count: m.overflow.count, short: m.overflow.short, name: m.overflow.name }, { count: 3, short: '+3', name: '3 more agents' });
  assert.equal(model({ ids: [...seven.slice(0, 5), 'finch'] }).overflow.name, '2 more agents');
  const exactly = model({ ids: FIVE });
  assert.equal(exactly.pins.length, 5);
  assert.equal(exactly.overflow, null);
  const compact = model({ ids: seven, windowHeight: 700 });
  assert.equal(compact.compact, true);
  assert.equal(compact.slots, 8);
  assert.equal(compact.pins.length, 7);
  assert.equal(model({ windowHeight: 760 }).compact, false, '760 px is comfortable');
  assert.equal(model({ ids: seven, sidebarWidth: 400 }).slots, 7, 'wider sidebars fit more');
});

test('visibility: setting off, flag off, or one agent hides it; the first roster shows skeletons', () => {
  assert.equal(model({ botMode: false }).visible, false);
  assert.equal(model({ enabled: false }).visible, false);
  assert.equal(model({ ids: ['bumble'] }).visible, false);
  assert.equal(model({ ids: ['bumble', 'desk'] }).visible, true);
  const loading = shelf.buildShelfModel({ team: null, botMode: true, rosterExpected: true });
  assert.equal(loading.visible, true);
  assert.equal(loading.loading, true);
  assert.equal(loading.skeletons, 5);
  assert.equal(shelf.buildShelfModel({ team: null, botMode: true, rosterExpected: false }).visible, false);
});

test('hidden agents leave the shelf but keep their place in the saved order', () => {
  const m = model({ hidden: ['desk', 'nope', 42] });
  assert.deepEqual(m.pins.map((p) => p.id), ['bumble', 'atlas', 'juniper', 'lumen'], 'agent for new chats, then by name (no activity)');
  assert.deepEqual(m.hiddenIds, ['desk']);
  assert.deepEqual(shelf.toggleHidden(['desk', 'x y', 'desk'], 'bumble', true), ['desk', 'bumble']);
  assert.deepEqual(shelf.toggleHidden(['desk', 'bumble'], 'desk', false), ['bumble']);
  assert.deepEqual(shelf.toggleHidden('junk', '../x', true), []);
});

test('names: cleaned and capped; the visible label is cut by CSS, the tooltip keeps the description to 60', () => {
  const long = 'A'.repeat(200);
  const t = shelf.normaliseTeam({ agents: [agent('bumble', { title: `\u2066${long}\u2069`, description: 'D'.repeat(100) }), agent('desk')] });
  const pin = shelf.buildShelfModel({ team: t, botMode: true, now: NOW }).pins[0];
  assert.equal([...pin.name].length, 64);
  assert.ok(!/[\u2066\u2069]/.test(pin.name));
  const [line1] = pin.tooltip;
  assert.ok(line1.endsWith(`${'D'.repeat(59)}…`), 'description cut at 60 graphemes');
});

test('states: accessible names and tooltip lines follow DESIGN-3 §5.10; shortcuts only for the first six', () => {
  const t = shelf.normaliseTeam({
    agents: [
      agent('bumble', { state: { open: true, working: true } }),
      agent('desk', { state: { unseen: true } }),
      agent('juniper', { state: { waiting: true, unseen: true } }),
      agent('atlas', { state: { available: false } }),
      agent('lumen', { state: { lastActive: NOW - 2 * 3600e3 } }),
      agent('finch'), agent('quill'),
    ],
  });
  const m = shelf.buildShelfModel({ team: t, botMode: true, sidebarWidth: 400, now: NOW });
  const by = Object.fromEntries(m.pins.map((p) => [p.id, p]));
  assert.equal(by.bumble.ariaLabel, 'Bumble, direct chat, open, working');
  assert.equal(by.bumble.state, 'working');
  assert.equal(by.desk.ariaLabel, 'Desk, direct chat, new reply');
  assert.equal(by.juniper.ariaLabel, 'Juniper, direct chat, waiting for your answer');
  assert.equal(by.juniper.state, 'waiting');
  assert.equal(by.atlas.ariaLabel, 'Atlas, direct chat, not available');
  assert.equal(by.atlas.disabled, true);
  assert.equal(by.atlas.dropLabel, '', 'no drop target on an agent Hermes does not serve');
  assert.equal(by.bumble.tooltip[1], 'Working…');
  assert.equal(by.desk.tooltip[1], 'New reply');
  assert.equal(by.juniper.tooltip[1], 'Waiting for your answer');
  assert.equal(by.atlas.tooltip[1], 'Not available right now');
  assert.match(by.lumen.tooltip[1], /^Last message /);
  assert.equal(by.finch.tooltip[1], 'No messages yet');
  assert.equal(m.pins[0].id, 'lumen', 'most recent activity first (no agent for new chats)');
  assert.equal(m.pins[0].shortcut, 'Alt+Meta+1');
  assert.equal(m.pins[0].tooltip.at(-1), '⌥⌘1');
  assert.equal(by.bumble.shortcut, 'Alt+Meta+3');
  assert.equal(m.pins[6].shortcut, '', 'seventh pin has no shortcut');
  assert.equal(by.bumble.dropLabel, 'Send to Bumble');
});

test('read-only test and offline: no-chat agents unavailable with the read-only line; offline drops the marks', () => {
  const t = shelf.normaliseTeam({ agents: [agent('bumble', { state: { working: true } }), agent('desk', { directChat: { exists: false } })] });
  const ro = shelf.buildShelfModel({ team: t, botMode: true, readOnly: true, now: NOW });
  const desk = ro.pins.find((p) => p.id === 'desk');
  assert.equal(desk.state, 'unavailable');
  assert.equal(desk.disabled, true);
  assert.equal(desk.tooltip[1], 'Read-only test: Capiz would start Desk’s direct chat.');
  assert.equal(ro.pins.find((p) => p.id === 'bumble').disabled, false, 'an existing direct chat still opens (read-only)');
  const off = shelf.buildShelfModel({ team: t, botMode: true, offline: true, now: NOW });
  const bumble = off.pins.find((p) => p.id === 'bumble');
  assert.equal(bumble.state, 'idle', 'no state marks while Hermes is not answering');
  assert.equal(bumble.ariaLabel, 'Bumble, direct chat');
  assert.ok(bumble.tooltip.includes('Hermes isn’t answering. Capiz will reconnect.'));
  const opening = shelf.buildShelfModel({ team: t, botMode: true, openingId: 'bumble', now: NOW });
  assert.equal(opening.pins.find((p) => p.id === 'bumble').state, 'opening');
});

test('reorder: ⌥⌘→/← moves among shown agents (hidden kept at the end); a drag drops before the target pin', () => {
  const m = model({ hidden: ['lumen'] });
  assert.deepEqual(m.shownIds, ['bumble', 'atlas', 'desk', 'juniper']);
  assert.deepEqual(shelf.reorderByKey(m, 'bumble', 1), ['atlas', 'bumble', 'desk', 'juniper', 'lumen']);
  assert.deepEqual(shelf.reorderByKey(m, 'bumble', -1), ['bumble', 'atlas', 'desk', 'juniper', 'lumen'], 'clamped at the start');
  assert.deepEqual(shelf.reorderByKey(m, 'intruder', 1), ['bumble', 'atlas', 'desk', 'juniper', 'lumen'], 'an unknown id changes nothing');
  assert.deepEqual(shelf.reorderByDrop(m, 'bumble', 2), ['atlas', 'desk', 'bumble', 'juniper', 'lumen']);
  assert.deepEqual(shelf.reorderByDrop(m, 'juniper', 0), ['juniper', 'bumble', 'atlas', 'desk', 'lumen']);
  assert.deepEqual(shelf.reorderByDrop(m, 'atlas', 3), ['bumble', 'desk', 'juniper', 'atlas', 'lumen'], 'past the last pin');
  // The saved list round-trips through the stored-list parser: junk never survives a read.
  assert.deepEqual(tm.parseIdList(['bumble', '<img>', { a: 1 }, 'bumble', 'desk']), ['bumble', 'desk']);
  assert.deepEqual(tm.parseIdList('{"__proto__":1}'), []);
});

test('flag: Capiz only; a stored boolean wins; else dev on, release off', () => {
  assert.equal(shelf.directChatsEnabled({ studio: false, stored: true, dev: true }), false);
  assert.equal(shelf.directChatsEnabled({ studio: true, stored: false, dev: true }), false);
  assert.equal(shelf.directChatsEnabled({ studio: true, stored: true, dev: false }), true);
  assert.equal(shelf.directChatsEnabled({ studio: true, stored: 'yes', dev: true }), true);
  assert.equal(shelf.directChatsEnabled({ studio: true, stored: undefined, dev: false }), true);
});

test('short ages for the switcher meta', () => {
  assert.equal(shelf.shortAge(NOW - 10e3, NOW).length > 0, true);
  assert.match(shelf.shortAge(NOW - 2 * 3600e3, NOW), /^2\s?h/);
  assert.match(shelf.shortAge(NOW - 3 * 86400e3, NOW), /^3\s?d/);
  assert.equal(shelf.shortAge(0, NOW), '');
});

test('pin menu: Open direct chat · New chat with {Name} · Customise {Name}… · Show in Team · — · Hide from direct chats', () => {
  const items = shelf.pinMenuItems({ name: 'Atlas', disabled: false });
  assert.deepEqual(items.map((i) => i.title || '—'), ['Open direct chat', 'New chat with Atlas', 'Customise Atlas…', 'Show in Team', '—', 'Hide from direct chats']);
  assert.equal(shelf.pinMenuItems({ name: 'Desk', disabled: true })[0].enabled, false, 'a read-only or unserved pin cannot open');
});
