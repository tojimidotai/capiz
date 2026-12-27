// s3-core1-fix (C1S-1): the direct-chat first open needs the user's own click, Return/Space or native menu pick.
// The real sidepanel.js functions run in a vm sandbox with a fake clock. navigator.userActivation is stubbed "always
// true" (what WebKit reports while the gateway socket talks through evaluateJavaScript) and must not matter.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { tStudio, STUDIO_CORE_STRINGS } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';

const SRC = readSidepanel();
const FUNCS = ['studioT', 'studioDirectChatsOn', 'studioIntentNow', 'studioNoteTrustedInput', 'studioWatchUserIntent',
  'studioHasUserActivation', 'studioOpenDirectChat', 'studioLeaveQuietly', 'studioOpenDirectProfile'];
const CODE = `
${extractFunctions(SRC, FUNCS)}
this.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox({ canonical = {}, native = null, readOnly = '' } = {}) {
  const clock = { now: 10_000 };
  const log = { calls: [], toasts: [], listeners: [] };
  const body = { classList: new Set() };
  body.classList.contains = body.classList.has;
  body.classList.remove = function (c) { this.delete(c); };
  body.classList.add = function (c) { Set.prototype.add.call(this, c); };
  const roster = ['bumble', 'desk'].map((name) => ({ profileName: name, displayName: name[0].toUpperCase() + name.slice(1), canonical: { durableId: canonical[name] || '' } }));
  const ctx = {
    IS_CAPIZ: true,
    STUDIO_INTENT_WINDOW_MS: 1500,
    studioLastTrustedInputAt: -Infinity,
    studioLastMenuChoiceAt: -Infinity,
    document: { body },
    settings: { sessionId: 'chat-1', activeProfile: 'bumble', botModeSelectedProfile: '', botModeEnabled: true },
    studioDirectChatsStored: true,
    botModeRoster: roster, botModeGroupChats: [],
    activeGroupProjection: null, activeGroupAbortController: null, sending: false,
    studioDirectOpenContext: null, studioDirectOpenError: null, studioOpeningProfile: '', studioNavGeneration: 0, studioDirectStartEl: null,
    els: { messages: { replaceChildren() {}, classList: { add() {}, remove() {} }, offsetWidth: 0 }, botChatIntro: { hidden: false } },
    t: (key) => key,
    tStudio,
    stripInvisibles: (s) => String(s),
    studioAgentName: (row) => (typeof row === 'string' ? row : row.displayName),
    studioServesProfile: () => true,
    studioServedList: () => null,
    studioToast: (t) => { log.toasts.push(t); },
    studioShowChatIfPageOpen: () => {},
    studioFocusComposer: () => {},
    localTurnBlocksNavigation: () => false,
    studioReadOnlyTier: () => readOnly,
    studioSyncWindowTitle: () => {},
    studioTeamChanged: () => {},
    openBotProfile: async (row) => {
      log.calls.push(['openBotProfile', row.profileName, ctx.studioDirectOpenContext?.gesture]);
      body.classList.add('bot-mode-engaged');
      ctx.settings.botModeSelectedProfile = row.profileName;
      ctx.settings.sessionId = row.canonical.durableId || `new-${row.profileName}`;
      return true;
    },
    nativeCall: async () => true,
    beginHermesBrowserDraft: async () => ({ id: 'draft' }),
  };
  ctx.globalThis = {
    __HS_BOOT: { dev: true },
    navigator: { userActivation: { isActive: true } }, // always "active" while the socket talks: must not count
    performance: { now: () => clock.now },
    addEventListener: (type, fn, options) => log.listeners.push({ type, fn, capture: options?.capture === true }),
    HSNative: native,
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log, clock };
}

const ev = (type, extra = {}) => ({ type, isTrusted: true, key: '', repeat: false, button: 0, target: { tagName: 'BUTTON' }, ...extra });
const created = (s) => s.log.calls.filter((c) => c[0] === 'openBotProfile');

test('C1S-1: listeners are capture-phase on window for pointerup, click and keydown', () => {
  const s = sandbox();
  s.api.studioWatchUserIntent();
  s.api.studioWatchUserIntent(); // once
  assert.deepEqual(s.log.listeners.map((l) => [l.type, l.capture]), [['pointerup', true], ['click', true], ['keydown', true]]);
});

test('C1S-1: only the user\'s own click or Return/Space counts (script-made, hover, focus, held keys, typing do not)', () => {
  const s = sandbox();
  const note = (e) => { s.ctx.studioLastTrustedInputAt = -Infinity; s.api.studioNoteTrustedInput(e); return s.api.studioHasUserActivation(); };
  assert.equal(s.api.studioHasUserActivation(), false, 'navigator.userActivation "always true" is ignored');
  assert.equal(note(ev('click', { isTrusted: false })), false, 'dispatchEvent(new MouseEvent("click"))');
  assert.equal(note(ev('keydown', { key: 'Enter', isTrusted: false })), false, 'synthetic Enter');
  assert.equal(note(ev('mouseover')), false, 'hover');
  assert.equal(note(ev('focus')), false, 'focus');
  assert.equal(note(ev('mouseenter')), false);
  assert.equal(note(ev('pointerup', { button: 2 })), false, 'right button');
  assert.equal(note(ev('keydown', { key: 'Enter', repeat: true })), false, 'held key');
  assert.equal(note(ev('keydown', { key: 'a' })), false, 'other keys');
  assert.equal(note(ev('keydown', { key: ' ', target: { tagName: 'TEXTAREA' } })), false, 'a space typed into the composer');
  assert.equal(note(ev('keydown', { key: ' ', target: { isContentEditable: true } })), false);
  assert.equal(note(ev('click')), true);
  assert.equal(note(ev('pointerup')), true);
  assert.equal(note(ev('keydown', { key: 'Enter' })), true);
  assert.equal(note(ev('keydown', { key: 'Enter', target: { tagName: 'INPUT' } })), true, 'the switcher field opens on ⏎');
  assert.equal(note(ev('keydown', { key: ' ' })), true, 'Space on a button');
});

test('C1S-1: the activation lasts about 1.5 s; a timer 10-30 s after the last input is refused and nothing is created', async () => {
  const s = sandbox();
  s.api.studioNoteTrustedInput(ev('click'));
  s.clock.now += 1400;
  assert.equal(s.api.studioHasUserActivation(), true);
  s.clock.now += 200;
  assert.equal(s.api.studioHasUserActivation(), false);
  for (const later of [10_000, 25_000, 30_000]) {
    const t = sandbox();
    t.api.studioNoteTrustedInput(ev('click'));
    t.clock.now += later; // the socket keeps evaluating JavaScript meanwhile: it is not input
    assert.equal(await t.api.studioOpenDirectChat('desk'), false);
    assert.equal(created(t).length, 0, `timer +${later} ms`);
    assert.equal(t.log.toasts[0].title, 'Click Desk to start the direct chat');
  }
});

test('C1S-1: a click opens it; an existing direct chat still opens without one (resume only)', async () => {
  const s = sandbox();
  s.api.studioNoteTrustedInput(ev('click'));
  s.clock.now += 20; // the shelf / Agents page route change in between (~10 ms measured)
  assert.equal(await s.api.studioOpenDirectChat('desk'), true);
  assert.deepEqual(created(s)[0], ['openBotProfile', 'desk', true]);
  const known = sandbox({ canonical: { bumble: 'bc-bumble' } });
  assert.equal(await known.api.studioOpenDirectChat('bumble'), true);
  assert.deepEqual(created(known)[0], ['openBotProfile', 'bumble', false]);
});

test('C1S-1: the refusal toast offers one button; clicking it (a real click) opens the chat', async () => {
  const s = sandbox();
  assert.equal(await s.api.studioOpenDirectChat('desk'), false);
  const action = s.log.toasts[0].action;
  assert.equal(action.label, 'Start the chat');
  assert.equal(STUDIO_CORE_STRINGS['studio.core.needsClickAction'], 'Start the chat');
  action.onClick(); // without a click: still refused
  await new Promise((r) => setImmediate(r));
  assert.equal(created(s).length, 0);
  s.api.studioNoteTrustedInput(ev('click')); // the toast button's own click, seen first by the capture listener
  action.onClick();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(created(s)[0], ['openBotProfile', 'desk', true]);
  const ro = sandbox({ readOnly: 'A' });
  ro.api.studioNoteTrustedInput(ev('click'));
  assert.equal(await ro.api.studioOpenDirectChat('desk'), false, 'read-only test: refused even after a click');
  assert.equal(ro.log.toasts[0].action, null, 'no button under the read-only test');
  assert.equal(created(ro).length, 0);
});

test('C1S-1: a chosen native menu item counts (kit menus); dismissed menus and other ops do not; the bridge is unchanged', async () => {
  const seen = [];
  const native = {
    call(op, args) { seen.push([op, args, this === native]); return Promise.resolve(op === 'menu.popup' ? args.answer : { ok: op }); },
  };
  const s = sandbox({ native });
  s.api.studioWatchUserIntent();
  assert.notEqual(native.call, undefined);
  assert.equal(native.call.studioMenuWatch, true);
  assert.deepEqual(await native.call('files.get', { id: 'x' }), { ok: 'files.get' });
  assert.equal(await native.call('menu.popup', { answer: null }), null);
  assert.equal(s.api.studioHasUserActivation(), false, 'a dismissed menu or another op is not a choice');
  s.clock.now += 5000; // the menu stayed open a while: the opening click is long past
  assert.equal(await native.call('menu.popup', { answer: 'direct' }), 'direct');
  assert.equal(s.api.studioHasUserActivation(), true, 'the pick itself counts');
  assert.deepEqual(seen.map((c) => c[2]), [true, true, true], 'called on the bridge object');
  assert.equal(await s.api.studioOpenDirectChat('desk'), true);
  s.clock.now += 2000;
  assert.equal(s.api.studioHasUserActivation(), false);
  const again = sandbox({ native });
  again.api.studioWatchUserIntent(); // an already watched bridge is not wrapped twice
  assert.equal(native.call.studioMenuWatch, true);
});

test('C1S-1 (static): sidepanel.js no longer reads navigator.userActivation', () => {
  const code = SRC.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
  assert.doesNotMatch(code, /userActivation\s*\??\.\s*isActive/);
  assert.match(SRC, /try \{ studioWatchUserIntent\(\); \}/, 'installed with the Capiz integration (top-level call)');
});
