// s3-rooms (R1): the room surfaces' pure models (DESIGN-3 §5.6, §5.9): member picking (2-6), automatic room names, the
// Try again row model, per-agent states, the room bar model and menus, Room details, Room settings, real-input gating.
import test from 'node:test';
import assert from 'node:assert/strict';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const shelf = await import(new URL('studio/team/shelf.mjs', WEB).href);
const bar = await import(new URL('studio/team/room-bar.mjs', WEB).href);
const det = await import(new URL('studio/team/room-details.mjs', WEB).href);
const sheets = await import(new URL('studio/team/room-sheets.mjs', WEB).href);
const kit = await import(new URL('studio/kit.mjs', WEB).href);
const STR = (await import(new URL('studio/team/strings-rooms.mjs', WEB).href)).default;

const A = (profile, title, extra = {}) => ({ profile, title, description: '', state: { available: true, ...(extra.state || {}) }, directChat: { exists: true }, ...extra, ...(extra.state ? { state: { available: true, ...extra.state } } : {}) });
const AGENTS = [A('bumble', 'Bumble'), A('desk', 'Desk'), A('juniper', 'Juniper'), A('atlas', 'Atlas'), A('lumen', 'Lumen'), A('quill', 'Quill'), A('remy', 'Remy'), A('gone', 'Gone', { state: { available: false } })];
const RAW = {
  agents: AGENTS,
  rooms: [
    { id: 'room-launch', name: 'Launch room', members: ['bumble', 'desk', 'juniper', 'atlas'], state: { working: true, open: true, members: [{ profile: 'bumble', state: 'typing' }, { profile: 'desk', state: 'passed' }, { profile: 'juniper', state: 'replied' }, { profile: 'atlas', state: 'failed' }] }, sync: 'saved', threads: [{ id: 'main', title: 'Main thread' }, { id: 'thr-1', title: 'Thursday timing', current: true, unread: 2 }] },
    { id: 'room-trip', name: 'Weekend trip', members: ['juniper', 'atlas'], sync: 'local', picture: 'data:image/png;base64,iVBORw0KGgo=', state: { working: false } },
  ],
  agentForNewChats: 'bumble',
};
const team = shelf.normaliseTeam(RAW);

// ---------- member picking (2-6) ----------

test('togglePick: adds in order, removes, refuses a 7th, junk and unknown ids', () => {
  let picks = [];
  for (const id of ['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'quill']) picks = sheets.togglePick(picks, id);
  assert.deepEqual(picks, ['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'quill']);
  assert.deepEqual(sheets.togglePick(picks, 'remy'), picks, 'a room holds up to 6');
  assert.deepEqual(sheets.togglePick(picks, 'desk'), ['bumble', 'juniper', 'atlas', 'lumen', 'quill']);
  assert.deepEqual(sheets.togglePick(['bumble'], '../etc'), ['bumble']);
  assert.deepEqual(sheets.togglePick(['bumble'], '__proto__'), ['bumble']);
  assert.deepEqual(sheets.togglePick(['bumble'], 'ghost', { allowed: ['bumble', 'desk'] }), ['bumble']);
  assert.deepEqual(sheets.cleanPicks(['desk', 'desk', 7, null, 'UPPER', 'bumble', 'x y']), ['desk', 'bumble']);
});

test('newRoomModel: Create needs 2 to 6; at 6 the rest are disabled with the reason; unavailable agents are not offered', () => {
  const zero = sheets.newRoomModel({ agents: team.agents, picked: [] });
  assert.equal(zero.canCreate, false);
  assert.equal(zero.createReason, STR.pickTwo);
  assert.equal(zero.countText, '0 of 6');
  assert.equal(zero.hint, STR.pickTwo);
  assert.ok(!zero.options.some((o) => o.id === 'gone'), 'an agent Hermes does not serve is not offered');
  const one = sheets.newRoomModel({ agents: team.agents, picked: ['bumble'] });
  assert.equal(one.canCreate, false);
  const two = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'] });
  assert.equal(two.canCreate, true);
  assert.equal(two.createReason, '');
  assert.equal(two.hint, '');
  const six = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'quill'] });
  assert.equal(six.canCreate, true);
  assert.equal(six.atMax, true);
  assert.equal(six.hint, STR.maxSix);
  const remy = six.options.find((o) => o.id === 'remy');
  assert.equal(remy.disabled, true);
  assert.equal(remy.reason, STR.maxSix);
  assert.equal(six.options.find((o) => o.id === 'bumble').disabled, false, 'a picked agent can always be taken out');
  const seven = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'quill', 'remy'] });
  assert.equal(seven.count, 6, 'picks are capped at 6');
  const ghost = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'gone'] });
  assert.deepEqual(ghost.picks, ['bumble'], 'an unavailable agent cannot be picked');
});

test('newRoomModel: read-only test, older Hermes and too few agents', () => {
  const ro = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], readOnly: true });
  assert.equal(ro.canCreate, false);
  assert.equal(ro.createReason, kit.readOnlyReason());
  const old = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], supported: false });
  assert.equal(old.canCreate, false);
  assert.equal(old.createReason, STR.needsNewer);
  const few = sheets.newRoomModel({ agents: [team.agents[0]], picked: [] });
  assert.equal(few.notEnough, true);
  const busy = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], creating: true });
  assert.equal(busy.canCreate, false, 'no second create while one is on its way');
});

// ---------- automatic names ----------

test('automatic room names follow the picks: 2, 3, 4+ ("and n more"); ≤ 64 graphemes', () => {
  const m = (picked) => sheets.newRoomModel({ agents: team.agents, picked });
  assert.equal(m(['bumble', 'desk']).name, 'Bumble and Desk');
  assert.equal(m(['bumble', 'desk', 'juniper']).name, 'Bumble, Desk and Juniper');
  assert.equal(m(['bumble', 'desk', 'juniper', 'atlas']).name, 'Bumble, Desk and 2 more');
  assert.equal(m(['bumble', 'desk', 'juniper', 'atlas', 'lumen', 'quill']).name, 'Bumble, Desk and 4 more');
  const long = shelf.normaliseTeam({ agents: [A('aa', 'A'.repeat(60)), A('bb', 'B'.repeat(60))] });
  const name = sheets.newRoomModel({ agents: long.agents, picked: ['aa', 'bb'] }).name;
  assert.ok([...new Intl.Segmenter().segment(name)].length <= 64, 'cut to 64 graphemes');
  assert.ok(name.endsWith('…'));
});

test('a typed name wins; an emptied field sends the automatic name; names are cleaned', () => {
  const typed = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], name: '  Kitchen   council ', nameEdited: true });
  assert.equal(typed.name, 'Kitchen council');
  assert.equal(typed.autoName, 'Bumble and Desk');
  const emptied = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], name: '   ', nameEdited: true });
  assert.equal(emptied.name, 'Bumble and Desk');
  const hostile = sheets.newRoomModel({ agents: team.agents, picked: ['bumble', 'desk'], name: 'Ro\u202Eom\u200B <b>x</b>\u2066', nameEdited: true });
  assert.equal(hostile.name, 'Room <b>x</b>', 'bidi and zero-width characters out; markup stays text');
  const tricky = shelf.normaliseTeam({ agents: [A('aa', 'Bu\u202Emble'), A('bb', '<img src=x onerror=1>')] });
  assert.equal(sheets.newRoomModel({ agents: tricky.agents, picked: ['aa', 'bb'] }).name, 'Bumble and <img src=x onerror=1>');
  assert.equal(sheets.typedRoomName('x'.repeat(300)).length, 64);
});

// ---------- per-agent states ----------

test('memberStatesOf: array or map, chat-core presence words, junk and prototype keys dropped, ≤ 16', () => {
  const states = bar.memberStatesOf(RAW.rooms[0]);
  assert.deepEqual([...states], [['bumble', 'answering'], ['desk', 'passed'], ['juniper', 'idle'], ['atlas', 'failed']]);
  const map = bar.memberStatesOf({ state: { members: JSON.parse('{"bumble":"queued","__proto__":"failed","desk":"tool","Bad Id":"failed","juniper":"weird","atlas":7}') } });
  assert.deepEqual([...map], [['bumble', 'answering'], ['desk', 'answering']]);
  assert.equal(bar.memberStatesOf({ state: { working: true } }), null, 'no field → null (no per-agent marks)');
  assert.equal(bar.memberStatesOf(null), null);
  const many = bar.memberStatesOf({ state: { members: Array.from({ length: 40 }, (_, i) => ({ profile: `a${i}`, state: 'failed' })) } });
  assert.equal(many.size, 16);
  assert.equal(bar.memberStateOf('TYPING'), 'answering');
  assert.equal(bar.memberStateOf('replied'), 'idle');
  assert.equal(bar.memberStateOf({ toString: () => 'failed' }), '');
});

test('roomSnapshot: the open room, its states and a chat-core picture string', () => {
  const snap = bar.roomSnapshot(RAW);
  assert.equal(snap.room.id, 'room-launch');
  assert.equal(snap.states.get('atlas'), 'failed');
  const trip = bar.roomSnapshot({ ...RAW, rooms: [RAW.rooms[1]].map((r) => ({ ...r, state: { open: true } })) });
  assert.deepEqual(trip.room.picture, { src: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.equal(trip.states, null);
  assert.equal(bar.roomSnapshot({ rooms: [{ id: 'x', state: { open: false } }] }).room, null);
  assert.equal(bar.roomPictureOf('javascript:alert(1)'), null);
  assert.equal(bar.roomPictureOf('data:image/svg+xml;base64,PHN2Zz4='), null, 'no SVG room pictures');
  assert.equal(bar.roomPictureOf(`data:image/png;base64,${'A'.repeat(24_100)}`), null, '≤ 24,000 characters');
});

// ---------- the room bar ----------

test('roomBarModel: rings for answering agents, the stack name, Stop only while agents answer', () => {
  const snap = bar.roomSnapshot(RAW);
  const model = bar.roomBarModel({ room: snap.room, states: snap.states, canSettings: true });
  assert.deepEqual(model.members.map((m) => [m.id, m.state, m.avatarState]), [['bumble', 'answering', 'working'], ['desk', 'passed', 'idle'], ['juniper', 'idle', 'idle'], ['atlas', 'failed', 'idle']]);
  assert.equal(model.stackLabel, "Agents: Bumble answering, Desk, Juniper, Atlas couldn't answer");
  assert.equal(model.working, true);
  assert.equal(model.showWorking, false, 'with per-agent states the rings speak');
  assert.equal(model.canStop, true);
  assert.deepEqual(model.thread, { id: 'thr-1', title: 'Thursday timing' });
  const fallback = bar.roomBarModel({ room: snap.room, states: null });
  assert.equal(fallback.showWorking, true, 'without per-agent states: the room-level "Working"');
  assert.ok(fallback.members.every((m) => m.state === '' && m.avatarState === 'idle'), 'no invented per-agent marks');
  const idle = bar.roomBarModel({ room: { ...snap.room, working: false }, states: new Map([['bumble', 'idle']]) });
  assert.equal(idle.canStop, false);
  assert.equal(idle.stopReason, STR.stopIdle);
  const ro = bar.roomBarModel({ room: snap.room, states: snap.states, readOnly: true });
  assert.equal(ro.canStop, false);
  assert.equal(ro.stopReason, kit.readOnlyReason());
  assert.equal(bar.roomBarModel({ room: null }), null);
});

test('menus: Thread (✓ current, New thread), ⋯ (settings only with the sheet, Stop disabled with its reason)', () => {
  const snap = bar.roomSnapshot(RAW);
  const model = bar.roomBarModel({ room: snap.room, states: snap.states, canSettings: true });
  const threads = bar.threadMenuItems(model);
  assert.deepEqual(threads.map((i) => i.id || 'sep'), ['thread:main', 'thread:thr-1', 'sep', 'new-thread']);
  assert.equal(threads[1].checked, true);
  assert.equal(threads[0].title, 'Main thread');
  assert.deepEqual(bar.threadChoice('thread:thr-1'), { thread: 'thr-1' });
  assert.deepEqual(bar.threadChoice('new-thread'), { newThread: true });
  assert.equal(bar.threadChoice('thread:has space'), null);
  assert.equal(bar.threadChoice('settings'), null);
  assert.deepEqual(bar.newThreadOptions(), { thread: 'new', newThread: true });
  const more = bar.moreMenuItems(model);
  assert.deepEqual(more.map((i) => i.id || 'sep'), ['settings', 'new-thread', 'sep', 'stop']);
  const noSheet = bar.moreMenuItems(bar.roomBarModel({ room: { ...snap.room, working: false }, states: null }));
  assert.deepEqual(noSheet.map((i) => i.id || 'sep'), ['new-thread', 'sep', 'stop']);
  assert.equal(noSheet.at(-1).enabled, false);
  assert.equal(noSheet.at(-1).disabledReason, STR.stopIdle);
  const payload = kit.menuPayload(threads, { checks: true });
  assert.ok(payload.every((item) => item.separator || typeof item.title === 'string'));
});

test('names from ui_meta reach the bar as cleaned text', () => {
  const hostile = shelf.normaliseTeam({ agents: [A('aa', 'Ev\u202Eil\u200B'), A('bb', '<script>x</script>')], rooms: [{ id: 'r1', name: '<img onerror=1>\u2066', members: ['aa', 'bb'], state: { open: true } }] });
  const model = bar.roomBarModel({ room: hostile.rooms[0], states: new Map([['aa', 'failed']]) });
  assert.equal(model.name, '<img onerror=1>');
  assert.equal(model.stackLabel, "Agents: Evil couldn't answer, <script>x</script>");
});

// ---------- Room details and the Try again row ----------

test('tryAgainRow: only for an agent that could not answer; off read-only, while the room works, while it runs', () => {
  const failed = { id: 'atlas', label: 'Atlas', state: 'failed' };
  assert.deepEqual(det.tryAgainRow(failed), { profile: 'atlas', label: 'Try Atlas again', enabled: true, busy: false, reason: '' });
  const ro = det.tryAgainRow(failed, { readOnly: true });
  assert.equal(ro.enabled, false);
  assert.equal(ro.reason, kit.readOnlyReason());
  const working = det.tryAgainRow(failed, { working: true });
  assert.equal(working.enabled, false);
  assert.equal(working.reason, STR.tryAgainBusy);
  const running = det.tryAgainRow(failed, { retrying: new Set(['atlas']) });
  assert.equal(running.enabled, false);
  assert.equal(running.busy, true);
  for (const state of ['answering', 'passed', 'idle', '']) assert.equal(det.tryAgainRow({ id: 'x', label: 'X', state }), null);
  assert.equal(det.tryAgainRow(null), null);
});

test('detailsModel: words, subtitle, saved state, threads and the Try again row', () => {
  const snap = bar.roomSnapshot(RAW);
  const model = det.detailsModel({ room: snap.room, states: snap.states, canSettings: true });
  assert.equal(model.subtitle, '4 agents · Saved in Hermes');
  assert.deepEqual(model.agents.map((a) => a.word), ['Answering…', 'Passed', 'Idle', "Couldn't answer"]);
  assert.equal(model.agents[0].ariaLabel, 'Bumble, Answering…');
  assert.equal(model.agents[3].tryAgain.enabled, false, 'Bumble is still answering');
  const settled = det.detailsModel({ room: { ...snap.room, working: false }, states: new Map([['atlas', 'failed']]) });
  assert.equal(settled.agents.find((a) => a.id === 'atlas').tryAgain.enabled, true);
  assert.deepEqual(model.threads.map((t) => [t.id, t.current, t.unread]), [['main', false, 0], ['thr-1', true, 2]]);
  const trip = det.detailsModel({ room: team.rooms[1] });
  assert.equal(trip.subtitle, '2 agents · Not saved yet');
  assert.equal(trip.saved, false);
  assert.ok(trip.agents.every((a) => a.word === '' && a.tryAgain === null), 'no states → no words');
  const solo = det.detailsModel({ room: { ...team.rooms[1], memberViews: [team.rooms[1].memberViews[0]] } });
  assert.equal(solo.subtitle, '1 agent · Not saved yet');
  assert.deepEqual(det.agentMenuItems(model.agents[0], { canDirect: true, canCustomise: true }).map((i) => i.title), ['Open direct chat', 'Customise…']);
  assert.deepEqual(det.agentMenuItems(model.agents[0], {}), []);
});

// ---------- Room settings ----------

test('settingsModel and settingsChanges: only what changed; picture null removes; read-only and empty names', () => {
  const room = { ...team.rooms[1], picture: { src: 'data:image/png;base64,iVBORw0KGgo=' } };
  const same = sheets.settingsModel({ room, name: 'Weekend trip', picture: room.picture });
  assert.equal(same.dirty, false);
  assert.equal(same.canSave, false);
  assert.deepEqual(sheets.settingsChanges(same), {});
  const renamed = sheets.settingsModel({ room, name: ' Long  weekend ', picture: room.picture });
  assert.equal(renamed.canSave, true);
  assert.deepEqual(sheets.settingsChanges(renamed), { name: 'Long weekend' });
  const removed = sheets.settingsModel({ room, name: 'Weekend trip', picture: null });
  assert.deepEqual(sheets.settingsChanges(removed), { picture: null });
  assert.equal(removed.pictureChoice, 'mosaic');
  const empty = sheets.settingsModel({ room, name: '  ', picture: null });
  assert.equal(empty.canSave, false);
  assert.equal(empty.saveReason, STR.nameRequired);
  const ro = sheets.settingsModel({ room, name: 'New', picture: null, readOnly: true, canDelete: true });
  assert.equal(ro.canSave, false);
  assert.equal(ro.saveReason, kit.readOnlyReason());
  assert.equal(ro.deleteEnabled, false);
  assert.deepEqual(sheets.pictureMenuItems(same, { canGenerate: true }).map((i) => i.id || 'sep'), ['mosaic', 'choose', 'generate', 'sep', 'remove']);
  assert.equal(sheets.pictureMenuItems(same, { canGenerate: true })[2].subtitle, STR.pictureGenerateNote);
  assert.deepEqual(sheets.pictureMenuItems(removed).map((i) => i.id), ['mosaic', 'choose']);
  assert.equal(sheets.pictureMenuItems(ro, { canGenerate: true }).find((i) => i.id === 'generate').enabled, false);
});

test('errorMessage: Hermes text as one clean line, ≤ 240', () => {
  assert.equal(sheets.errorMessage(new Error('Room\u202E busy\n\nnow')), 'Room busy now');
  assert.equal(sheets.errorMessage(new Error('x'.repeat(500))).length, 240);
  assert.equal(sheets.errorMessage(null), '');
});

// ---------- real input ----------

test('writes need a real input: trusted pointer/Return/Space only, ≤ 1.5 s, used once', () => {
  bar.clearIntent();
  const ev = (type, extra = {}) => ({ type, isTrusted: true, button: 0, key: '', repeat: false, target: null, ...extra });
  assert.equal(bar.noteTrustedInput({ ...ev('click'), isTrusted: false }, 1000), false, 'script clicks never count');
  assert.equal(bar.noteTrustedInput(ev('pointerup', { button: 2 }), 1000), false, 'right button');
  assert.equal(bar.noteTrustedInput(ev('keydown', { key: 'Enter', repeat: true }), 1000), false, 'auto-repeat');
  assert.equal(bar.noteTrustedInput(ev('keydown', { key: 'a' }), 1000), false, 'typing a letter');
  assert.equal(bar.noteTrustedInput(ev('keydown', { key: ' ', target: { closest: (s) => (s.includes('input') ? {} : null) } }), 1000), false, 'Space typed in a field');
  assert.equal(bar.noteTrustedInput(ev('mouseover'), 1000), false, 'hover');
  assert.equal(bar.noteTrustedInput(ev('focus'), 1000), false, 'focus');
  assert.equal(bar.recentIntent(1500, 1000), false);
  assert.equal(bar.noteTrustedInput(ev('keydown', { key: 'Enter' }), 1000), true);
  assert.equal(bar.recentIntent(1500, 2400), true);
  assert.equal(bar.recentIntent(1500, 2600), false, 'older than 1.5 s');
  const inside = { id: 'in' };
  const scope = { contains: (node) => node === inside };
  assert.equal(bar.noteTrustedInput(ev('pointerup', { target: { id: 'composer' } }), performance.now()), true);
  assert.equal(bar.takeIntent(scope), false, 'an input elsewhere (the composer) does not count for this surface');
  assert.equal(bar.noteTrustedInput(ev('pointerup', { target: inside }), performance.now()), true);
  assert.equal(bar.takeIntent(scope), true);
  assert.equal(bar.takeIntent(), false, 'one input starts one write');
  assert.equal(bar.noteTrustedInput(ev('keydown', { key: 'Enter', target: inside }), performance.now()), true);
  assert.equal(bar.takeIntent(), true, 'no scope: any recent real input');
});
