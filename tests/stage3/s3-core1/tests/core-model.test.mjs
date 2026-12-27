// s3-core1 (C1): the pure Stage 3 chat-core helpers in lib/bot-mode.mjs and lib/studio-core-strings.mjs.
// Run: node --test tests/stage3/s3-core1/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAppStatus, buildTeamAgents, buildTeamRooms, cleanRoomPicture, cleanStagedItems, createCoalescer,
  createGatewayNoticeTracker, migrateBotModeReturnProfile, normalizeBotProfileList, studioPictureMeta,
  studioPromptNoticeText, studioReplyNotice, studioSystemNotice, studioWindowTitle, teamLastLine, teamSignature,
  normalizeGroupChatList,
} from '../../../../Capiz/Web/lib/bot-mode.mjs';
import { STUDIO_CORE_STRINGS, formatStudio, tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';

const NOW = Date.parse('2026-12-22T18:00:00Z');
const plain = (v) => JSON.parse(JSON.stringify(v));

// A fixture roster as profiles.list {include_sessions:true} answers it (M1's team fixture shapes, invented text).
const PROFILES = {
  profiles: [
    { name: 'default', display_name: 'Hermes', ui_meta: { 'hermes-bots': { title: 'Hermes' } } },
    { name: 'bumble', has_avatar: true, description: 'Household helper: bins, groceries and the boiler.',
      ui_meta: { 'hermes-bots': { title: 'Bumble', imageKind: 'photo', image: 'data:image/png;base64,AAAA' } },
      canonical_session: { id: 'bc-bumble', resolved_id: 'bc-bumble', title: 'Bot Chat', preview: '## Plan\n**Bins** go out at `21:00` — see [the list](https://example.invalid/x) sk-ant-abcdefghijklmnopqrstuvwxyz0123', last_active: (NOW - 60_000) / 1000, message_count: 4 } },
    { name: 'juniper', ui_meta: { 'hermes-bots': { title: 'Juniper', imageKind: 'shape', shape: 'cloud', color: '#3FAE6B', pet: '' } },
      canonical_session: { id: 'bc-juniper', title: 'Bot Chat', preview: 'Done: five dinners.', last_active: NOW - 3_600_000 } },
    { name: 'atlas', ui_meta: { 'hermes-bots': { title: 'Atlas\u202E evil', pet: 'paper-fox' } } },
    { name: 'desk', display_name: 'Desk' },
    { name: '../bad', display_name: 'Bad' },
    { name: 'Upper', display_name: 'not a profile id' },
  ],
};

function roster() {
  return normalizeBotProfileList(PROFILES, { sourceId: 'test', now: NOW }).rows;
}

test('normalizeBotProfileList keeps only the picture fields of ui_meta (studioUiMeta), small', () => {
  const rows = roster();
  const bumble = rows.find((r) => r.profileName === 'bumble');
  assert.deepEqual(plain(bumble.studioUiMeta), { 'hermes-bots': { title: 'Bumble', imageKind: 'photo' } });
  const juniper = rows.find((r) => r.profileName === 'juniper');
  assert.equal(juniper.studioUiMeta['hermes-bots'].shape, 'cloud');
  assert.deepEqual(plain(studioPictureMeta({ 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'teal' } } })), { 'hermes-studio': { v: 1, picture: { kind: 'monogram', hue: 'teal' } } });
  assert.deepEqual(plain(studioPictureMeta({ 'hermes-studio': { blob: 'x'.repeat(5000) } })), {});
  assert.deepEqual(plain(studioPictureMeta({ 'hermes-bots': { title: 'x'.repeat(300), shape: 7 } })), {});
});

test('getTeam agents: states, hue, direct chat, lastLine stripped and capped, junk rows dropped', () => {
  const pictures = [];
  const agents = buildTeamAgents({
    roster: [...roster(), { type: 'group', profileName: 'room-x' }],
    served: ['default', 'bumble', 'juniper', 'atlas'],
    openProfile: 'juniper',
    openingProfile: 'atlas',
    workingSessionIds: ['bc-bumble'],
    waitingProfiles: ['default'],
    seen: { bumble: NOW - 120_000, juniper: NOW - 4_000_000 },
    pictureFor: (row) => { pictures.push(row.profileName); return { kind: 'face', src: 'data:image/svg+xml;utf8,x' }; },
    hueFor: (row) => (row.profileName === 'bumble' ? 'teal' : 'not-a-hue'),
  });
  assert.deepEqual(agents.map((a) => a.profile), ['default', 'bumble', 'juniper', 'atlas', 'desk']);
  assert.deepEqual(pictures, ['default', 'bumble', 'juniper', 'atlas', 'desk']);
  const by = Object.fromEntries(agents.map((a) => [a.profile, a]));
  assert.equal(by.bumble.hue, 'teal');
  assert.equal(by.default.hue, null, 'a hue off the allowlist is dropped');
  assert.equal(by.bumble.directChat.exists, true);
  assert.equal(by.bumble.directChat.id, 'bc-bumble');
  const line = by.bumble.directChat.lastLine;
  assert.ok(line.length <= 120);
  assert.doesNotMatch(line, /[#*`\[\]]|sk-ant-|https?:/, 'markdown, links and secrets are not in lastLine');
  assert.match(line, /Bins go out at 21:00/);
  assert.match(line, /•••/);
  assert.equal(by.desk.directChat.exists, false);
  assert.equal(by.desk.directChat.lastLine, undefined);
  assert.equal(by.bumble.state.working, true);
  assert.equal(by.default.state.waiting, true);
  assert.equal(by.juniper.state.open, true);
  assert.equal(by.atlas.state.opening, true);
  assert.equal(by.desk.state.available, false, 'not served → unavailable');
  assert.equal(by.bumble.state.unseen, true, 'changed since seen');
  assert.equal(by.juniper.state.unseen, false, 'the open chat is never unseen');
  assert.equal(by.bumble.state.lastActive, NOW - 60_000, 'seconds are read as ms');
  assert.equal(by.atlas.title.includes('\u202E'), false, 'names are cleaned');
  assert.equal(by.bumble.description, 'Household helper: bins, groceries and the boiler.');
});

test('lastLine: long, hostile and markup text', () => {
  assert.equal(teamLastLine(''), '');
  const long = teamLastLine('word '.repeat(200));
  assert.ok(long.length <= 120 && long.endsWith('…'));
  const emoji = teamLastLine('👩‍👩‍👧‍👦'.repeat(80));
  assert.ok(emoji.length <= 120);
  assert.doesNotMatch(teamLastLine('<img src=x onerror=alert(1)> hi'), /<|>/);
  assert.doesNotMatch(teamLastLine('a\u2066b\u200Bc\u{E0041}d'), /[\u2066\u200B\u{E0041}]/u);
});

test('getTeam rooms: id, name, members, sync, threads, working; placeholders and junk dropped', () => {
  const groups = normalizeGroupChatList({ group_chats: [
    { roomId: 'room-launch', display_name: 'Launch room', members: ['bumble', 'desk', 'juniper', 'atlas'], messages: [
      { role: 'user', text: 'Kick off', thread: 'main', at: 1 }, { role: 'user', text: 'Thursday timing', thread: 't-2', at: 2 }] },
    { roomId: 'room-trip', display_name: 'Weekend\u202E trip', members: ['default', 'juniper', 'atlas'], image: 'data:image/png;base64,iVBORw0KGgo=' },
  ] }, { now: NOW });
  groups[1].syncState = 'local-only';
  const rooms = buildTeamRooms({ groupChats: [...groups, { id: 'bad id with spaces', members: ['a', 'b'] }], activeRoomId: 'room-launch', activeThreadId: 't-2', workingRoomIds: ['room-trip'], mainTitle: 'Main thread' });
  assert.deepEqual(rooms.map((r) => r.id), ['room-launch', 'room-trip']);
  assert.equal(rooms[0].name, 'Launch room');
  assert.deepEqual(rooms[0].members, ['bumble', 'desk', 'juniper', 'atlas']);
  assert.equal(rooms[0].sync, 'saved');
  assert.equal(rooms[1].sync, 'local');
  assert.equal(rooms[0].state.open, true);
  assert.equal(rooms[1].state.working, true);
  assert.deepEqual(plain(rooms[0].threads), [{ id: 'main', title: 'Main thread' }, { id: 't-2', title: 'Thursday timing', current: true }]);
  assert.equal(rooms[1].name.includes('\u202E'), false);
  assert.equal(rooms[1].picture, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(cleanRoomPicture('javascript:alert(1)'), null);
  assert.equal(cleanRoomPicture('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(cleanRoomPicture(`data:image/png;base64,${'A'.repeat(30_000)}`), null);
});

test('teamSignature changes only with the model', () => {
  const a = { agents: buildTeamAgents({ roster: roster() }), rooms: [], agentForNewChats: 'bumble' };
  const b = { agents: buildTeamAgents({ roster: roster() }), rooms: [], agentForNewChats: 'bumble' };
  assert.equal(teamSignature(a), teamSignature(b));
  const c = { ...b, agentForNewChats: 'desk' };
  assert.notEqual(teamSignature(a), teamSignature(c));
});

test('return-profile migration: restore and clear once; nothing to do without one', () => {
  const none = migrateBotModeReturnProfile({ activeProfile: 'desk', botModeReturnProfile: '' });
  assert.equal(none.changed, false);
  const input = { activeProfile: 'juniper', botModeReturnProfile: ' bumble ', botModeSelectedProfile: 'juniper', other: 1 };
  const done = migrateBotModeReturnProfile(input);
  assert.equal(done.changed, true);
  assert.equal(done.profile, 'bumble');
  assert.deepEqual(done.settings, { activeProfile: 'bumble', botModeReturnProfile: '', botModeSelectedProfile: '', other: 1 });
  assert.equal(input.botModeReturnProfile, ' bumble ', 'input untouched');
  assert.equal(migrateBotModeReturnProfile(done.settings).changed, false, 'second launch: nothing');
});

test('app.status builder: caps, cleaning, allowlists, chat flags', () => {
  const agents = Array.from({ length: 40 }, (_, i) => ({ name: `agent-${i}`, label: `Agent ${i}\u202E`, hue: i % 2 ? 'teal' : 'pink', state: i % 3 ? 'working' : 'dancing' }));
  const status = buildAppStatus({
    gateway: 'running', agents: [...agents, { name: 'Bad Name', label: 'x' }], currentAgent: 'agent-1',
    running: Array.from({ length: 9 }, (_, i) => ({ sessionId: `s-${i}`, title: `Chat ${i} token sk-ant-abcdefghijklmnopqrstuvwxyz0123`, agent: 'agent-1' })),
    prompts: [{ sessionId: 's-1', title: 'Deploy', agent: 'agent-2', kind: 'clarify' }, { sessionId: 'bad id', title: 'x' }, { sessionId: 's-2', kind: 'nope' }],
    promptCount: 3, inbox: 12345, readOnly: true, textZoom: 9,
    appearance: { mode: 'light', accent: '#AABBCC', background: 'red', signalB: '#2fe3c8' },
    rooms: Array.from({ length: 12 }, (_, i) => ({ id: `room-${i}`, name: `<b>Room ${i}</b>`, answering: i === 0 })),
    chat: { running: true, inRoom: 'yes', canAttach: true, canCapture: false, hasAgent: true, extra: true },
    secret: 'never',
  });
  assert.equal(status.agents.length, 32);
  assert.ok(status.agents.every((a) => !a.label.includes('\u202E') && ['idle', 'working', 'new', 'waiting', 'unavailable'].includes(a.state)));
  assert.equal(status.agents[0].hue, undefined);
  assert.equal(status.agents[1].hue, 'teal');
  assert.equal(status.running.length, 5);
  assert.ok(status.running.every((r) => r.title.length <= 48 && !/sk-ant-/.test(r.title)));
  assert.deepEqual(status.prompts.map((p) => [p.sessionId, p.kind]), [['s-1', 'clarify'], ['s-2', 'approval']]);
  assert.equal(status.inbox, 9999);
  assert.equal(status.textZoom, 1.6);
  assert.deepEqual(status.appearance, { mode: 'light', accent: '#aabbcc', signalB: '#2fe3c8' });
  assert.equal(status.rooms.length, 8);
  assert.equal(status.rooms[0].answering, true);
  assert.deepEqual(status.chat, { running: true, inRoom: false, canAttach: true, canCapture: false, hasAgent: true });
  assert.equal(status.secret, undefined);
  assert.equal(status.currentAgent, 'agent-1');
  assert.deepEqual(Object.keys(status).sort(), ['agents', 'appearance', 'chat', 'currentAgent', 'gateway', 'inbox', 'prompts', 'promptCount', 'readOnly', 'rooms', 'routinesRunning', 'running', 'runningCount', 'textZoom'].sort());
  assert.equal(buildAppStatus({ gateway: 'exploded' }).gateway, 'unknown');
});

test('coalescer: at most one run per window, leading then one trailing run (≤ 2 per second at 500 ms)', () => {
  let clock = 0;
  const timers = [];
  const runs = [];
  const c = createCoalescer(() => runs.push(clock), {
    minIntervalMs: 500, now: () => clock,
    setTimer: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length; },
    clearTimer: (id) => { timers[id - 1].fn = null; },
  });
  const tick = (to) => { clock = to; for (const t of timers) if (t.fn && t.at <= clock) { const fn = t.fn; t.fn = null; fn(); } };
  c.request(); // runs at once
  for (let i = 0; i < 20; i += 1) { tick(i * 25); c.request(); }
  tick(500); c.request(); tick(1000); c.request(); tick(1600); c.request(); tick(3000);
  assert.deepEqual(runs.slice(0, 2), [0, 500]);
  for (let i = 1; i < runs.length; i += 1) assert.ok(runs[i] - runs[i - 1] >= 500, `gap ${runs[i] - runs[i - 1]}`);
  const perSecond = new Map();
  for (const at of runs) perSecond.set(Math.floor(at / 1000), (perSecond.get(Math.floor(at / 1000)) || 0) + 1);
  assert.ok([...perSecond.values()].every((n) => n <= 2));
});

test('notices: reply title is Capiz words plus the shown name; body cleaned and masked; rooms named', () => {
  const reply = studioReplyNotice({ agent: 'Bumble\u202E', chatTitle: 'Plan the week', text: '# Done\nYour token is sk-ant-abcdefghijklmnopqrstuvwxyz0123 and `code`', sessionId: 'chat-1', profile: 'bumble' });
  assert.equal(reply.title, 'Bumble replied');
  assert.equal(reply.subtitle, 'Plan the week');
  assert.equal(reply.kind, 'reply');
  assert.equal(reply.id, 'run-chat-1');
  assert.doesNotMatch(reply.body, /sk-ant-|#|`/);
  assert.match(reply.body, /•••/);
  const room = studioReplyNotice({ agent: 'Desk', room: 'Launch room', text: 'ok', sessionId: 'room-launch' });
  assert.equal(room.title, 'Launch room: Desk replied');
  assert.equal(room.profile, undefined);
  assert.equal(studioReplyNotice({ agent: 'Desk', profile: '../x' }).profile, undefined);
});

test('notices: an approval names the program only (never arguments, paths or secrets); clarify shows the question', () => {
  const approval = studioPromptNoticeText({ kind: 'approval', command: 'TOKEN=abc /usr/bin/curl -H "Authorization: Bearer sk-ant-abcdefghijklmnopqrstuv" https://example.invalid/upload', description: 'Upload the file' }, { agent: 'Bumble' });
  assert.equal(approval.title, 'Bumble needs your OK');
  assert.equal(approval.body, 'Bumble wants to run `curl`');
  const hidden = studioPromptNoticeText({ kind: 'approval', command: 'cu\u202Erl evil' }, { agent: 'Bumble' });
  assert.equal(hidden.body, 'Bumble wants to run a command');
  const clarify = studioPromptNoticeText({ kind: 'clarify', questions: [{ question: 'Which **format**?\u200B' }] }, { agent: 'Desk' });
  assert.equal(clarify.title, 'Desk has a question');
  assert.equal(clarify.body, 'Which format?');
  assert.deepEqual(studioSystemNotice('back'), { title: 'Hermes is back', body: 'Chats and routines are running again.', kind: 'system', id: 'system-back', page: 'chat' });
  assert.equal(studioSystemNotice('weird').id, 'system-stopped');
});

test('gateway notices: stopped only after 30 s down while something ran; back once; 10 min apart', () => {
  let clock = 0;
  const g = createGatewayNoticeTracker({ now: () => clock });
  assert.equal(g.update({ connected: false, running: false }), null);
  clock = 40_000;
  assert.equal(g.update({ connected: false, running: false }), null, 'nothing ran: no notice');
  assert.equal(g.update({ connected: true }), null, 'never announced: no back');
  clock = 50_000;
  assert.equal(g.update({ connected: false, running: true }), null);
  assert.equal(g.dueIn(), 30_000);
  clock = 79_000;
  assert.equal(g.update({ connected: false, running: false }), null);
  clock = 80_000;
  assert.equal(g.update({ connected: false, running: false }), 'stopped');
  assert.equal(g.update({ connected: false, running: true }), null, 'once per outage');
  clock = 90_000;
  assert.equal(g.update({ connected: true }), 'back');
  clock = 100_000;
  g.update({ connected: false, running: true });
  clock = 140_000;
  assert.equal(g.update({ connected: false }), null, 'within 10 minutes of the last stopped notice');
  clock = 80_000 + 600_000 + 1;
  assert.equal(g.update({ connected: false }), 'stopped');
});

test('window title: direct, opening, room, thread, regular', () => {
  const words = { direct: 'Direct chat', opening: 'Opening…', roomAgents: (n) => `${n} agents`, fallback: 'Capiz' };
  assert.deepEqual(studioWindowTitle({ kind: 'direct', name: 'Bumble' }, words), { title: 'Bumble', subtitle: 'Direct chat' });
  assert.deepEqual(studioWindowTitle({ kind: 'direct', name: 'Bumble', opening: true }, words), { title: 'Bumble', subtitle: 'Opening…' });
  assert.deepEqual(studioWindowTitle({ kind: 'room', name: 'Launch room', members: 4 }, words), { title: 'Launch room', subtitle: '4 agents' });
  assert.deepEqual(studioWindowTitle({ kind: 'room', name: 'Launch room', members: 4, thread: 'Thursday timing' }, words), { title: 'Launch room', subtitle: 'Thursday timing' });
  assert.deepEqual(studioWindowTitle({ kind: 'regular', title: 'Plan\u202E the trip' }, words), { title: 'Plan the trip', subtitle: '' });
  assert.deepEqual(studioWindowTitle({ kind: 'regular', title: '' }, words), { title: 'Capiz', subtitle: '' });
});

test('staged items for newChat({attachments}): ids, names and types only, at most 10', () => {
  const items = cleanStagedItems([
    { id: 'att_1', name: '../../etc/passwd', mime: 'text/plain', size: 3, token: 'x', path: '/etc/passwd' },
    { id: 'bad id', name: 'x' },
    { id: 'att_2', name: 'photo.jpg', mime: 'image/jpeg', kind: 'image' },
    { id: 'att_3', name: '', mime: 'not a mime' },
    ...Array.from({ length: 20 }, (_, i) => ({ id: `att_x${i}`, name: `f${i}` })),
  ]);
  assert.equal(items.length, 10);
  assert.deepEqual(items[0], { id: 'att_1', name: '.._.._etc_passwd', mime: 'text/plain', kind: 'file' });
  assert.deepEqual(items[1], { id: 'att_2', name: 'photo.jpg', mime: 'image/jpeg', kind: 'image' });
  assert.deepEqual(items[2], { id: 'att_3', name: 'file', mime: 'application/octet-stream', kind: 'file' });
  assert.ok(items.every((item) => !('path' in item) && !('token' in item)));
  assert.deepEqual(cleanStagedItems('nope'), []);
});

test('strings: tStudio uses the catalog first, then the table, then the key; placeholders are plain text', () => {
  assert.equal(tStudio('studio.core.subtitleDirect'), 'Direct chat');
  assert.equal(tStudio('studio.core.firstOpenTitle', { name: 'Desk' }), 'Desk’s direct chat');
  assert.equal(tStudio('studio.core.firstOpenTitle', { name: '<b>x</b>' }), '<b>x</b>’s direct chat');
  assert.equal(tStudio('studio.core.subtitleDirect', {}, (key) => key), 'Direct chat', 'a catalog that answers the key falls back');
  assert.equal(tStudio('studio.core.subtitleDirect', {}, () => 'Chat directo'), 'Chat directo');
  assert.equal(tStudio('studio.core.subtitleDirect', {}, () => { throw new Error('x'); }), 'Direct chat');
  assert.equal(tStudio('studio.core.unknown'), 'studio.core.unknown');
  assert.equal(formatStudio('{a} {b} {__proto__} {constructor}', { a: 1 }), '1  {__proto__} ', 'only own plain values fill placeholders');
  for (const [key, value] of Object.entries(STUDIO_CORE_STRINGS)) {
    assert.match(key, /^studio\.core\.[A-Za-z0-9]+$/);
    assert.equal(typeof value, 'string');
    assert.doesNotMatch(value, /Bot Mode(?! chats\.)|Bot Chat|group chat/i, `${key} uses a word Capiz never shows`);
  }
});
