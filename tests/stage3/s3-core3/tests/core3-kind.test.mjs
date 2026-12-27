// s3-core3 (C3): no-mode phase 2 (DESIGN-3 R1, §5.8). Every chat-core path that read body.bot-mode-engaged now asks
// conversationKind() ('direct' | 'room' | 'regular') or writes through setOpenConversation(kind). One test per path:
// the real functions from sidepanel.js run in a vm sandbox where they are small enough, a source check where the
// function is one of chat-core's long ones (openBotProfile, askHermes, …). Plus the deck being unreachable in Capiz.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const SRC = readSidepanel();
const plain = (v) => JSON.parse(JSON.stringify(v));

/** The body of one top-level function (brace matched by the shared extractor). */
const body = (name) => extractFunctions(SRC, [name]);

function classList(initial = []) {
  const set = new Set(initial);
  set.contains = set.has;
  set.add = function add(c) { Set.prototype.add.call(this, c); };
  set.remove = function remove(c) { this.delete(c); };
  set.toggle = function toggle(c, on) { if (on) Set.prototype.add.call(this, c); else this.delete(c); return on; };
  return set;
}

/**
 * The kind functions plus the path under test, with chat-core state stubbed.
 * kind: 'direct' (flag set, no room) | 'room' (flag set, a room projection) | 'regular'.
 */
function sandbox(funcs, { kind = 'regular', flag = true, extra = {} } = {}) {
  const log = { calls: [], status: [] };
  const room = kind === 'room' ? { id: 'room-launch', roomId: 'room-launch', displayName: 'Launch room' } : null;
  const body = { classList: classList(kind === 'regular' ? [] : ['bot-mode-engaged']) };
  const roster = [
    { profileName: 'bumble', displayName: 'Bumble', canonical: { durableId: 'bc-bumble' } },
    { profileName: 'desk', displayName: 'Desk', canonical: { durableId: '' } },
  ];
  const ctx = {
    IS_CAPIZ: true,
    document: { body },
    settings: { sessionId: kind === 'direct' ? 'bc-bumble' : 'chat-1', activeProfile: 'bumble', botModeSelectedProfile: kind === 'direct' ? 'bumble' : '', botModeEnabled: true },
    botModeRoster: roster,
    botModeGroupChats: room ? [room] : [],
    activeGroupProjection: room,
    studioDirectChatsStored: flag,
    globalThis: { __HS_BOOT: { dev: true } },
    botProfileDisplayName: (row) => row?.displayName || row?.profileName || '',
    log,
    ...extra,
  };
  const names = ['conversationKind', 'setOpenConversation', 'studioConversationKind', 'studioFindRoom', 'studioListedRooms', 'studioActiveRoomId', 'studioDirectChatsOn', ...funcs];
  const code = `${extractFunctions(SRC, [...new Set(names)])}\nthis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${[...new Set(names)].join(', ')} };`;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { api: ctx.__api, ctx, log, body };
}

// ---- the reader and the writer ----

test('conversationKind: room while a room projection is open, direct while the open-conversation flag is set, else regular', () => {
  assert.equal(sandbox([], { kind: 'room' }).api.conversationKind(), 'room');
  assert.equal(sandbox([], { kind: 'direct' }).api.conversationKind(), 'direct');
  assert.equal(sandbox([], { kind: 'regular' }).api.conversationKind(), 'regular');
  const s = sandbox([]);
  assert.equal(s.api.conversationKind('bc-bumble'), 'direct', 'another id: an agent\'s canonical chat');
  assert.equal(s.api.conversationKind('room-launch'), 'regular', 'no such room listed');
  assert.equal(sandbox([], { kind: 'room' }).api.conversationKind('room-launch'), 'room');
  assert.equal(s.api.conversationKind('something-else'), 'regular');
});

test('setOpenConversation: the only writer of the flag outside C1\'s studioLeaveQuietly (direct and room set it, regular clears it)', () => {
  const s = sandbox([]);
  s.api.setOpenConversation('direct');
  assert.equal(s.body.classList.has('bot-mode-engaged'), true);
  assert.equal(s.api.conversationKind(), 'direct');
  s.api.setOpenConversation('regular');
  assert.equal(s.body.classList.has('bot-mode-engaged'), false);
  s.api.setOpenConversation('room');
  assert.equal(s.body.classList.has('bot-mode-engaged'), true);
  s.api.setOpenConversation('anything else');
  assert.equal(s.body.classList.has('bot-mode-engaged'), false, 'unknown kinds are regular');
});

test('no chat-core path reads or writes the class directly any more (only setOpenConversation, studioConversationKind and C1\'s tested pair)', () => {
  const allowed = new Set(['setOpenConversation', 'studioConversationKind', 'studioOpenDirectProfile', 'studioLeaveQuietly']);
  const lines = SRC.split('\n');
  const owners = [];
  lines.forEach((line, i) => {
    if (!/classList\.(contains|add|remove|toggle)\('bot-mode-engaged'/.test(line)) return;
    for (let j = i; j >= 0; j -= 1) {
      const m = /^(?:async )?function ([A-Za-z0-9_]+)\(/.exec(lines[j]);
      if (m) { owners.push(m[1]); break; }
    }
  });
  assert.ok(owners.length >= 5, 'the allowed accessors are found');
  assert.deepEqual([...new Set(owners)].filter((name) => !allowed.has(name)), []);
});

// ---- paths run in the sandbox ----

test('path activeBotProfileName (composer labels): the agent only in its direct chat', () => {
  const funcs = ['activeBotProfileName'];
  assert.equal(sandbox(funcs, { kind: 'direct' }).api.activeBotProfileName(), 'Bumble');
  assert.equal(sandbox(funcs, { kind: 'room' }).api.activeBotProfileName(), '');
  assert.equal(sandbox(funcs, { kind: 'regular' }).api.activeBotProfileName(), '');
});

test('path renderBotChatEarlier: "Earlier in this chat" only in the viewed agent\'s direct chat', () => {
  const make = (kind, profile = 'bumble') => {
    const box = { hidden: false, open: true };
    const s = sandbox(['renderBotChatEarlier'], {
      kind,
      extra: {
        els: { botChatEarlier: box, botChatEarlierSummary: {}, botChatEarlierNote: {} },
        botChatEarlier: { profile, session: { id: 'old', title: 'Bot Chat', message_count: 3 } },
        botSheetRosterRow: (name) => ({ profileName: name, displayName: name }),
        t: (key) => key,
      },
    });
    s.api.renderBotChatEarlier();
    return box.hidden;
  };
  assert.equal(make('direct'), false, 'shown');
  assert.equal(make('room'), true, 'never in a room');
  assert.equal(make('regular'), true);
  assert.equal(make('direct', 'desk'), true, 'another agent\'s earlier chat is not shown here');
});

test('path handleRegularProfileSelection: with direct chats a direct chat or room is left quietly, then the agent changes', async () => {
  const run = async (kind, flag, leaveResult) => {
    const s = sandbox(['handleRegularProfileSelection'], {
      kind,
      flag,
      extra: {
        messages: [],
        renderProfiles: () => {},
        setStatus: (kind2, title) => s.log.status.push(title),
        studioLeaveQuietly: () => { s.log.calls.push('leave'); return leaveResult; },
        shouldPromptForProfileSwitch: () => false,
        completeRegularProfileSwitch: async (name) => { s.log.calls.push(['switch', name]); return true; },
      },
    });
    const ok = await s.api.handleRegularProfileSelection('desk');
    return { ok, calls: plain(s.log.calls), status: s.log.status };
  };
  assert.deepEqual(await run('direct', true, true), { ok: true, calls: ['leave', ['switch', 'desk']], status: [] });
  assert.deepEqual(await run('room', true, true), { ok: true, calls: ['leave', ['switch', 'desk']], status: [] });
  assert.deepEqual(await run('regular', true, false), { ok: true, calls: [['switch', 'desk']], status: [] }, 'nothing to leave');
  const off = await run('direct', false, false);
  assert.equal(off.ok, false, 'flag off: the deck\'s rule');
  assert.deepEqual(off.status, ['Exit Bot Mode first']);
});

test('path leaveBotModeForRegularSession: a regular chat has nothing to leave', async () => {
  const s = sandbox(['leaveBotModeForRegularSession'], { kind: 'regular', extra: { botModeLeaveDecision: () => { throw new Error('must not be asked'); } } });
  assert.equal(await s.api.leaveBotModeForRegularSession(), true);
  const src = body('leaveBotModeForRegularSession');
  assert.match(src, /if \(conversationKind\(\) === 'regular'\) return true;/);
  assert.match(src, /setOpenConversation\('regular'\)/, 'its writer');
});

test('path isBotModeEngaged: the deck\'s mode is never on with direct chats; with the flag off it follows the kind', () => {
  assert.equal(sandbox(['isBotModeEngaged'], { kind: 'direct', flag: true }).api.isBotModeEngaged(), false);
  assert.equal(sandbox(['isBotModeEngaged'], { kind: 'room', flag: true }).api.isBotModeEngaged(), false);
  assert.equal(sandbox(['isBotModeEngaged'], { kind: 'direct', flag: false }).api.isBotModeEngaged(), true);
  assert.equal(sandbox(['isBotModeEngaged'], { kind: 'room', flag: false }).api.isBotModeEngaged(), true);
  assert.equal(sandbox(['isBotModeEngaged'], { kind: 'regular', flag: false }).api.isBotModeEngaged(), false);
});

test('path assistantMessageRoleLabel: the agent\'s name only in its direct chat; a room never borrows the agent for new chats', () => {
  assert.equal(sandbox(['assistantMessageRoleLabel'], { kind: 'direct' }).api.assistantMessageRoleLabel(), 'BUMBLE');
  const room = sandbox(['assistantMessageRoleLabel'], { kind: 'room' });
  room.ctx.settings.activeProfile = 'bumble';
  assert.equal(room.api.assistantMessageRoleLabel(), 'Hermes', 'before C3 a room reply with no resolved speaker said BUMBLE');
  assert.equal(sandbox(['assistantMessageRoleLabel'], { kind: 'regular' }).api.assistantMessageRoleLabel(), 'Hermes');
});

test('path soloBotRow (1:1 reply headers): only in a direct chat', () => {
  assert.equal(sandbox(['soloBotRow'], { kind: 'direct' }).api.soloBotRow()?.profileName, 'bumble');
  assert.equal(sandbox(['soloBotRow'], { kind: 'room' }).api.soloBotRow(), null);
  assert.equal(sandbox(['soloBotRow'], { kind: 'regular' }).api.soloBotRow(), null);
});

test('path studioRenderDirectStart: the start state only in an empty direct chat', () => {
  const run = (kind, msgs = []) => {
    const host = { hidden: false, dataset: {}, replaceChildren() {}, setAttribute() {}, append() {} };
    const s = sandbox(['studioRenderDirectStart'], {
      kind,
      extra: { messages: msgs, studioDirectStartNode: () => host, studioAgentName: (row) => row.displayName, studioPictureFor: () => null, studioT: (k) => k, stripInvisibles: (x) => String(x), studioTeamMods: null, appendBotModeAvatar: () => {} },
    });
    try { s.api.studioRenderDirectStart(); } catch { /* DOM beyond the stub: shown */ return false; }
    return host.hidden;
  };
  assert.equal(run('room'), true);
  assert.equal(run('regular'), true);
  assert.equal(run('direct', [{ role: 'user' }]), true, 'hidden once the chat has messages');
  assert.equal(run('direct'), false, 'shown in an empty direct chat');
});

// ---- paths in chat-core's long functions: source checks (each asks the kind / uses the writer) ----

const SOURCE_PATHS = [
  ['reattachBackgroundGroupTurn', /setOpenConversation\('room'\)/, 'a room brought back from the background is the open conversation'],
  ['openBotGroupChat', /setOpenConversation\('room'\)/, 'opening a room'],
  ['loadProfiles', /setOpenConversation\('regular'\)[\s\S]*settings\.botModeEnabled === true && !studioDirectChatsOn\(\)/, 'a room gone with the roster ends it; no deck in Capiz'],
  ['openBotProfile', /const botModeEngaged = conversationKind\(\) !== 'regular';[\s\S]*setOpenConversation\('direct'\)/, 'return profile rule and the writer'],
  ['renderActiveProfileIndicator', /const engaged = conversationKind\(\) === 'direct';/, 'the direct chat\'s agent in the indicator'],
  ['updateSessionLabel', /const isBotChat = conversationKind\(\) === 'direct';/, 'the "Ask {Name}…" placeholder'],
  ['askHermes', /conversationKind\(\) !== 'regular' &&[^\n]*\n\s*activeRunControl\.phase === RUN_CONTROL_PHASES\.UNCONFIRMED/, 'stream close: no run identity to reconcile'],
];
for (const [name, pattern, why] of SOURCE_PATHS) {
  test(`path ${name}: ${why}`, () => {
    const src = body(name);
    assert.match(src, pattern);
    assert.doesNotMatch(src, /classList\.(contains|add|remove)\('bot-mode-engaged'/);
  });
}

test('path renderBotChatIntro (nested in chat-core): the hero only in a direct chat; Capiz draws its start state instead', () => {
  const at = SRC.indexOf('  function renderBotChatIntro(row = null) {');
  const src = SRC.slice(at, SRC.indexOf('\n  }\n', SRC.indexOf('const isBotChatSession', at)));
  assert.match(src, /const isBotChatSession = conversationKind\(\) === 'direct';/);
  assert.match(src, /if \(studioDirectChatsOn\(\)\) \{[\s\S]*studioRenderDirectStart\(row\)/);
});

// ---- the deck is unreachable in Capiz (markup kept for the browser build) ----

function deckSandbox({ flag = true, team = {} } = {}) {
  const log = [];
  const ctx = {
    IS_CAPIZ: true,
    studioDirectChatsStored: flag,
    globalThis: { __HS_BOOT: { dev: true }, __hsTeam: team },
    studioOpenAgents: () => { log.push('agents'); return 'switcher'; },
    studioCustomiseAgent: (p) => log.push(['customise', p]),
    studioGoToPage: async (page, opts) => { log.push(['page', page, opts || null]); return { ok: true }; },
    studioOpenDirectProfile: () => 'bumble',
    studioActiveProfileName: () => 'default',
  };
  vm.createContext(ctx);
  vm.runInContext(`${extractFunctions(SRC, ['studioDeckReplaced', 'studioDirectChatsOn'])}\nthis.__api = { studioDeckReplaced };`, ctx);
  return { api: ctx.__api, log };
}

test('deck: every opener goes to Capiz\'s own surface while direct chats show; flag off keeps today\'s deck', () => {
  const opened = [];
  const team = {
    openNewRoom: () => opened.push('new-room'),
    openRoomSettings: (id) => opened.push(['room-settings', id]),
    openAgentCard: (arg) => opened.push(['card', plain(arg)]),
    toggleRoomDetails: () => opened.push('details'),
  };
  const s = deckSandbox({ team });
  assert.equal(s.api.studioDeckReplaced('new-room'), true);
  assert.equal(s.api.studioDeckReplaced('room-settings', { roomId: 'room-launch' }), true);
  assert.equal(s.api.studioDeckReplaced('new-agent'), true);
  assert.equal(s.api.studioDeckReplaced('customise', 'desk'), true);
  assert.equal(s.api.studioDeckReplaced('customise', ''), true);
  assert.equal(s.api.studioDeckReplaced('deck'), true);
  assert.deepEqual(plain(opened), ['new-room', ['room-settings', 'room-launch'], ['card', { create: true }]]);
  assert.deepEqual(plain(s.log), [['customise', 'desk'], ['customise', 'bumble'], 'agents']);
  const bare = deckSandbox({ team: {} });
  bare.api.studioDeckReplaced('new-room');
  bare.api.studioDeckReplaced('new-agent');
  assert.deepEqual(plain(bare.log), ['agents', ['page', 'agents', { params: { create: {} } }]], 'without the team modules: the Agents page');
  const off = deckSandbox({ flag: false, team });
  for (const what of ['new-room', 'room-settings', 'new-agent', 'customise', 'deck']) assert.equal(off.api.studioDeckReplaced(what), false, what);
});

test('deck: the deck button, Edit bot sheet, New group and Group settings openers ask studioDeckReplaced first', () => {
  assert.match(body('openNewGroupModal'), /^function openNewGroupModal\(\) \{\n\s*if \(studioDeckReplaced\('new-room'\)\) return;/);
  assert.match(body('openGroupSettingsModal'), /^function openGroupSettingsModal\(row\) \{\n\s*if \(studioDeckReplaced\('room-settings', row\)\) return;/);
  assert.match(body('openBotProfileSheet'), /\{\n\s*if \(studioDeckReplaced\(mode === 'create' \? 'new-agent' : 'customise', profileName\)\) return false;/);
  const button = SRC.slice(SRC.indexOf("els.botModeButton?.addEventListener('click'"), SRC.indexOf("els.botModeViewAgents?.addEventListener"));
  assert.ok(button.indexOf("studioDeckReplaced('deck')") > 0 && button.indexOf("studioDeckReplaced('deck')") < button.indexOf('els.botModePanel.hidden = !opening'));
  assert.match(body('openBotModeLeaveDialog'), /if \(studioDirectChatsOn\(\)\) \{[\s\S]*leaveBotModeForRegularSession\(\)/, 'C1: no leave dialog');
  assert.match(body('studioOpenAgents'), /if \(studioDirectChatsOn\(\)\) \{[\s\S]*return 'agents';\n  \}/, 'C1: openAgents never opens the deck');
});

test('deck: the markup stays for the browser build (no id removed) and Capiz CSS hides it', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../../../../Capiz/Web/sidepanel.html', import.meta.url), 'utf8');
  for (const id of ['botModePanel', 'botModeSheet', 'newGroupModal', 'groupSettingsModal', 'botModeLeaveDialog', 'botModeButton']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  const css = readFileSync(new URL('../../../../Capiz/Web/native/studio.css', import.meta.url), 'utf8');
  assert.match(css, /html\.hs-native\.hs-direct-chats :is\(#botModePanel, #botModeSheet, #newGroupModal, #groupSettingsModal, #botModeLeaveDialog,/);
});
