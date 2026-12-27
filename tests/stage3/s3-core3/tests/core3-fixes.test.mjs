// s3-core3 (C3): the carried W3/W2 problems and the polish items. W3C-1 (a queued room message lost after a stopped
// direct-chat turn), W3C-2 (the open room's per-agent states for R1), room pictures as {src}, app.status.chat and the
// composer agreeing on files, C2S-4 (every submit refused under the read-only test), the pets removal
// (product decision) and W2C-2 (one scroll region for rooms and chats).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { buildTeamRooms, teamRoomMemberStates } from '../../../../Capiz/Web/lib/bot-mode.mjs';

const SRC = readSidepanel();
const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, WEB), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const body = (name) => extractFunctions(SRC, [name]);

// ---- W3C-1 ----

function busySandbox({ sending, lease, room }) {
  // updateComposerBusyState's first statement and groupComposerHeld, run for real.
  const first = body('updateComposerBusyState').split('\n').slice(0, 6).join('\n');
  const rule = first.match(/if \(!sending && groupComposerHeld\(\)\) sending = true;/)?.[0];
  assert.ok(rule, 'updateComposerBusyState starts with the lease rule');
  const ctx = { sending, activeComposerLease: lease, activeGroupProjection: room };
  vm.createContext(ctx);
  vm.runInContext(`${body('groupComposerHeld')}\n${rule}`, ctx);
  return ctx.sending;
}

test('W3C-1: while a room turn holds the composer, a late direct-chat settle cannot make the room look idle', () => {
  const room = { id: 'room-launch' };
  assert.equal(busySandbox({ sending: false, lease: { id: 1 }, room }), true, 'the room turn keeps `sending`');
  assert.equal(busySandbox({ sending: false, lease: null, room }), false, 'released lease: idle');
  assert.equal(busySandbox({ sending: false, lease: { id: 1 }, room: null }), false, 'no room open (detached / left): idle');
  assert.equal(busySandbox({ sending: true, lease: null, room: null }), true, 'a direct-chat run is untouched');
  // the late settle still writes false (steerfix suite unchanged); the rule gives it back in the update right after it
  const settle = body('settleActiveRunTerminal');
  assert.match(settle, /sending = false;[^\n]*\n\s*updateComposerBusyState\(\);/);
});

test('W3C-1: the queued room message goes only once the room\'s own turn has ended (not on any run\'s `sending`)', () => {
  const src = body('studioAfterComposerUpdate');
  assert.match(src, /\} else if \(!sending && !groupComposerHeld\(\)\) \{/);
  const held = body('groupComposerHeld');
  assert.match(held, /return Boolean\(activeComposerLease && activeGroupProjection\);/);
  // claim / release keep the lease and `sending` together
  assert.match(body('claimGroupComposer'), /activeComposerLease = lease;\n\s*sending = true;/);
  assert.match(body('releaseGroupComposer'), /activeComposerLease = null;\n\s*sending = false;/);
});

// ---- W3C-2 ----

test('W3C-2: teamRoomMemberStates keeps chat-core\'s presence words, ≤ 16 agents, checked ids, once each', () => {
  const members = [
    { profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'passed' }, { profile: 'atlas', state: 'failed' },
    { profile: 'juniper', state: 'replied' }, { profile: 'Bad Id', state: 'working' }, { profile: 'desk', state: 'failed' },
    { profile: 'zed', state: '<b>x</b>' }, { member: 'quill', state: 'TYPING' }, { profile: '__proto__', state: 'queued' },
  ];
  assert.deepEqual(plain(teamRoomMemberStates({ roomId: 'room-launch', members, answering: true })), {
    roomId: 'room-launch',
    members: [
      { profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'passed' }, { profile: 'atlas', state: 'failed' },
      { profile: 'juniper', state: 'replied' }, { profile: 'quill', state: 'typing' },
    ],
  });
  const many = Array.from({ length: 30 }, (_, i) => ({ profile: `agent${i}`, state: 'queued' }));
  assert.equal(teamRoomMemberStates({ roomId: 'r', members: many, answering: true }).members.length, 16);
  assert.equal(teamRoomMemberStates({ roomId: '', members }), null);
  assert.equal(teamRoomMemberStates({ roomId: 'has space', members }), null);
  assert.equal(teamRoomMemberStates(null), null);
});

test('W3C-2: a state left mid-turn reads idle once the room stopped answering; failures and passes stay until the next turn', () => {
  const snap = { roomId: 'room-launch', members: [{ profile: 'bumble', state: 'working' }, { profile: 'desk', state: 'queued' }, { profile: 'atlas', state: 'failed' }, { profile: 'juniper', state: 'passed' }] };
  assert.deepEqual(plain(teamRoomMemberStates({ ...snap, answering: false }).members), [
    { profile: 'bumble', state: 'idle' }, { profile: 'desk', state: 'idle' }, { profile: 'atlas', state: 'failed' }, { profile: 'juniper', state: 'passed' },
  ]);
});

test('W3C-2: buildTeamRooms puts the states on the open room only (another room never gets them)', () => {
  const groupChats = [
    { id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room', members: ['bumble', 'atlas'] },
    { id: 'room-trip', roomId: 'room-trip', displayName: 'Weekend trip', members: ['desk', 'juniper'] },
  ];
  const openMembers = { roomId: 'room-launch', members: [{ profile: 'atlas', state: 'failed' }], answering: false };
  const rooms = buildTeamRooms({ groupChats, activeRoomId: 'room-launch', openMembers });
  assert.deepEqual(plain(rooms[0].state), { working: false, open: true, members: [{ profile: 'atlas', state: 'failed' }] });
  assert.deepEqual(plain(rooms[1].state), { working: false, open: false });
  const stale = buildTeamRooms({ groupChats, activeRoomId: 'room-trip', openMembers });
  assert.equal(stale[0].state.members, undefined, 'a snapshot of a room that is not open is not shown');
  assert.equal(stale[1].state.members, undefined);
  assert.deepEqual(plain(buildTeamRooms({ groupChats, activeRoomId: 'room-launch' })[0].state), { working: false, open: true }, 'no turn seen: no states (C1 contract)');
});

function roomSandbox() {
  const log = [];
  const ctx = {
    activeGroupProjection: { id: 'room-launch', roomId: 'room-launch' },
    activeGroupPresence: { members: [], phase: 'idle' },
    studioRoomPresence: null,
    sending: true,
    backgroundGroupTurn: null,
    studioTeamChanged: (reason) => log.push(reason),
  };
  vm.createContext(ctx);
  vm.runInContext(`${extractFunctions(SRC, ['studioNoteRoomActivity', 'studioOpenRoomMembers', 'studioActiveRoomId', 'studioWorkingRoomIds'])}
this.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, studioNoteRoomActivity, studioOpenRoomMembers };`, ctx);
  return { api: ctx.__api, ctx, log };
}

test('W3C-2: each room activity keeps the open room\'s last states (past the presence reset) and raises hs:team-changed', () => {
  const s = roomSandbox();
  s.ctx.activeGroupPresence = { phase: 'running', members: [{ member: 'bumble', state: 'working' }, { member: 'atlas', state: 'failed' }] };
  s.api.studioNoteRoomActivity();
  assert.deepEqual(s.log, ['rooms']);
  assert.deepEqual(plain(s.api.studioOpenRoomMembers()), { roomId: 'room-launch', members: [{ profile: 'bumble', state: 'working' }, { profile: 'atlas', state: 'failed' }], answering: true });
  s.ctx.activeGroupPresence = { phase: 'idle', members: [] }; // group-presence forgets them 2 s after the turn
  s.ctx.sending = false;
  s.api.studioNoteRoomActivity();
  assert.equal(s.api.studioOpenRoomMembers().members.length, 2, 'kept until the next turn starts');
  assert.equal(s.api.studioOpenRoomMembers().answering, false);
  s.ctx.activeGroupProjection = { id: 'room-trip', roomId: 'room-trip' };
  assert.equal(s.api.studioOpenRoomMembers(), null, 'another room opened: dropped');
  assert.equal(s.api.get('studioRoomPresence'), null);
});

test('W3C-2: updateActiveGroupActivity reports every activity; getTeam passes openMembers and room pictures as {src}', () => {
  assert.match(body('updateActiveGroupActivity'), /renderGroupTypingIndicator\(\);\n\s*if \(IS_CAPIZ\) studioNoteRoomActivity\(\);[^\n]*\n\}$/);
  const team = body('studioGetTeam');
  assert.match(team, /openMembers: studioOpenRoomMembers\(\)/);
  assert.match(team, /typeof room\.picture === 'string' \? \{ \.\.\.room, picture: \{ src: room\.picture \} \} : room/);
});

// ---- app.status.chat and the composer's "+" ----

function filesSandbox({ connected = true, room = false, cron = false } = {}) {
  const ctx = {
    isConnected: () => connected,
    conversationKind: () => (room ? 'room' : 'regular'),
    studioViewingRoutineResults: () => cron,
  };
  vm.createContext(ctx);
  vm.runInContext(`${body('studioChatTakesFiles')}\nthis.f = studioChatTakesFiles;`, ctx);
  return ctx.f();
}

test('app.status.chat: Attach and Capture follow one rule with the composer (not in rooms, routine results or offline)', () => {
  assert.equal(filesSandbox(), true);
  assert.equal(filesSandbox({ room: true }), false);
  assert.equal(filesSandbox({ cron: true }), false);
  assert.equal(filesSandbox({ connected: false }), false);
  const status = body('studioStatusInput');
  assert.match(status, /inRoom: conversationKind\(\) === 'room'/);
  assert.match(status, /canAttach: studioChatTakesFiles\(\),/);
  assert.match(status, /canCapture: studioChatTakesFiles\(\) && studioCaptureAvailable,/);
  assert.match(status, /hasAgent: connected && conversationKind\(\) !== 'room'/);
  const composer = body('studioComposerStateNow');
  assert.match(composer, /canAttach: studioChatTakesFiles\(\)/);
  assert.match(composer, /canCapture: studioChatTakesFiles\(\) && studioCaptureAvailable/);
});

// ---- C2S-4 ----

test('C2S-4: the composer submit refuses under the read-only test first, whatever started it', () => {
  const submit = SRC.slice(SRC.indexOf("els.composer.addEventListener('submit'"), SRC.indexOf("els.input.addEventListener('keydown'"));
  const guard = submit.indexOf('if (IS_CAPIZ && studioReadOnlyTier()) {');
  assert.ok(guard > 0, 'guard present');
  assert.ok(guard < submit.indexOf('capsuleClick(studioCapsule())'), 'before the control\'s own path');
  assert.ok(guard < submit.indexOf('parseBrowserCommand'), 'before slash commands');
  assert.ok(guard < submit.indexOf('askHermes('), 'before any send');
  assert.match(submit.slice(guard, guard + 200), /studioToastReadOnlySend\(\);\n\s*return;/);
});

// ---- pets (product decision) ----

test('pets: chat-core and Settings have no pets (no imports, fetches, picker, settings row or pet store)', () => {
  assert.doesNotMatch(SRC, /pet-avatar\.mjs|pet-animation\.mjs/);
  assert.doesNotMatch(SRC, /petdex|Petdex|fetchPetGallery|petFrameIcon|readAllPetAvatars|writePetAvatar|loadPetIdleStrip|ensurePetGallery|syncPetPickerState|petAvatarsByProfile|botModeAnimateAvatars/);
  assert.doesNotMatch(SRC, /kind === 'pet'|kind: 'pet'/);
  const html = read('sidepanel.html');
  assert.doesNotMatch(html, /botModePet|bot-mode-pet|botModeAnimateAvatars|pet_picker_moved|Petdex|petdex/);
  // a picture choice still clears a pet another Hermes app set; Capiz never sets one
  const write = body('writeBotProfileToServer');
  assert.doesNotMatch(write, /pet: choice\.|pet: (?!null\b)[a-z]/);
  assert.match(write, /pet: null/);
  assert.doesNotMatch(read('native/studio.css'), /pet_picker_moved/);
});

test('pets: no Web module imports the pet files (kept only for the security round\'s sec-fix test, which still imports them)', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(dir, WEB), { withFileTypes: true })) {
      const rel = `${dir}${entry.name}`;
      if (entry.isDirectory()) { if (!['vendor', 'locales'].includes(entry.name)) walk(`${rel}/`); continue; }
      if (!/\.(mjs|js|html)$/.test(entry.name) || /^lib\/pet-(avatar|animation)\.mjs$/.test(rel)) continue;
      if (/pet-avatar\.mjs|pet-animation\.mjs/.test(read(rel))) offenders.push(rel);
    }
  };
  walk('');
  assert.deepEqual(offenders, []);
  assert.ok(existsSync(new URL('lib/pet-animation.mjs', WEB)), 'kept for tests/security/sec-fix/tests/content-surfaces.test.mjs');
});

// ---- names (product decision) ----

test('names: "Direct chats" and "Rooms"; Settings says once that Hermes calls them Bot Mode chats', async () => {
  const { STUDIO_CORE_STRINGS } = await import('../../../../Capiz/Web/lib/studio-core-strings.mjs');
  const bridge = Object.entries(STUDIO_CORE_STRINGS).filter(([, v]) => /Bot Mode/.test(v));
  assert.deepEqual(bridge.map(([k]) => k), ['studio.core.showDirectChatsHelp']);
  assert.match(STUDIO_CORE_STRINGS['studio.core.showDirectChatsHelp'], /Hermes calls these Bot Mode chats\./);
  assert.equal(STUDIO_CORE_STRINGS['studio.core.settingsTitle'], 'Agents & rooms');
  for (const [key, value] of Object.entries(STUDIO_CORE_STRINGS)) {
    if (key === 'studio.core.showDirectChatsHelp') continue;
    assert.doesNotMatch(value, /\bBot Chat\b|\bbot chat\b|\bgroup chat\b|\bGroup chat\b|\bBot Mode\b/, key);
  }
});

// ---- W2C-2 ----

test('W2C-2: rooms and chats scroll as one region (layout wraps them; studio.css gives the region the list\'s row)', () => {
  const layout = read('native/layout.mjs');
  assert.match(layout, /const scroll = el\('div', 'hs-chats-scroll', \{ id: 'hsChatsScroll' \}\);\n\s*list\.before\(scroll\);/);
  assert.match(layout, /for \(const node of \[byId\('hsRoomsSlot'\), list, projects\]\) \{\n\s*if \(node && menu\.contains\(node\)\) scroll\.append\(node\);/);
  const css = read('native/studio.css');
  assert.match(css, /#sessionMenu:has\(> #hsChatsScroll\) \{\n\s*grid-template-rows: auto auto minmax\(0, 1fr\) auto;/);
  assert.match(css, /#sessionMenu > #hsChatsScroll \{\n\s*grid-row: 3;\n\s*min-height: 0;[\s\S]*?overflow-y: auto;/);
  assert.match(css, /#hsChatsScroll > :is\(#hsRoomsSlot, #sessionMenuList, #projectsPanel\) \{[\s\S]*?overflow: visible;/);
  assert.doesNotMatch(css.slice(css.indexOf('Stage 3, C3 s3-core3')), /oklch\(from|color\(from/, 'S13');
});

test('layout: the Agents action opens the switcher or Agents page while direct chats show (never the deck)', () => {
  const layout = read('native/layout.mjs');
  const at = layout.indexOf('function agentsAction() {');
  const fn = layout.slice(at, layout.indexOf('\n}\n', at));
  assert.match(fn, /^function agentsAction\(\) \{\n[^\n]*\n\s*if \(root\.classList\.contains\('hs-direct-chats'\) && callApp\('openAgents'\)\.called\) \{/);
});
