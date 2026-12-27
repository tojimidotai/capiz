// s3-fix (W6): s3-rev-core-1 (one draft per conversation, C2S-5) and N3S-6 (a composer drop whose chat changed is
// refused). The real chat-core functions from sidepanel.js run in a vm sandbox; the parked-drafts storage helpers in
// lib/composer-draft.mjs are tested directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const drafts = await import(new URL('lib/composer-draft.mjs', WEB).href);
const SRC = readSidepanel();
const plain = (v) => JSON.parse(JSON.stringify(v));

const FUNCS = ['studioDraftKey', 'studioLoadParkedDrafts', 'studioSaveParkedDrafts', 'studioSwapDraft', 'studioShowBootDraft',
  'studioDraftSwapWanted', 'studioSetDraftCarry', 'studioWithDraftSwap', 'restoreComposerDraft', 'studioDropTargetAt', 'studioHandleDropFiles'];
const CODE = `${extractFunctions(SRC, FUNCS)}\nthis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };`;

function memoryStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

function sandbox({ ready = true, storage = memoryStorage() } = {}) {
  const log = { toasts: [], staged: [], persisted: 0 };
  const input = { value: '', setSelectionRange() {} };
  const ctx = {
    IS_CAPIZ: true,
    console,
    Date,
    JSON,
    els: { input },
    attachments: [],
    settings: { sessionId: 'chat-a' },
    availableSessions: [{ id: 'chat-a' }, { id: 'chat-b' }],
    activeGroupProjection: null,
    room: '',
    profile: 'bumble',
    direct: '',
    startupReadiness: { ready },
    studioParkedDrafts: new Map(),
    studioParkedDraftsLoaded: false,
    studioDraftSwapDepth: 0,
    studioDraftCarryOnce: false,
    studioDraftFreshOnce: false, // s3-fix2 (rc-4)
    studioComposerDropKey: null,
    studioBootDraftPending: false,
    restoringComposerDraft: false,
    studioActiveRoomId: () => ctx.room,
    studioOpenDirectProfile: () => ctx.direct,
    studioActiveProfileName: () => ctx.profile,
    isUnsavedBrowserDraftSession: ({ sessionId, sessions }) => /^hermes-browser-extension-/.test(sessionId) && !sessions.some((s) => s.id === sessionId),
    composerDraftStorage: () => storage,
    loadParkedDrafts: drafts.loadParkedDrafts,
    saveParkedDrafts: drafts.saveParkedDrafts,
    loadComposerDraft: drafts.loadComposerDraft,
    loadDraftOwner: drafts.loadDraftOwner,
    connectionLocalStorageKey: (k) => k,
    ensureSidepanelInstanceId: () => 'one',
    renderAttachments: () => {},
    renderContextWindow: () => {},
    renderSkillSuggestions: () => {},
    updateComposerBusyState: () => {},
    syncComposerFrame: () => {},
    persistCurrentComposerDraft: () => { log.persisted += 1; },
    studioToast: (t) => log.toasts.push(t),
    studioT: (k) => k,
    studioStageFiles: async ({ items }) => { log.staged.push(items.length); return { ok: true, staged: items.length }; },
    studioDropRefusalText: () => null,
    studioCoreKey: (a, b) => b,
    studioDropTarget: () => ({ kind: 'composer', agent: ctx.profile }),
    studioDropContext: () => ({}),
    document: { elementFromPoint: () => ({}) },
    Number,
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const api = ctx.__api;
  // A navigation the way chat-core's primitives run: through studioWithDraftSwap when it is wanted.
  const go = (to) => {
    const nav = async () => {
      if (to.room) { ctx.room = to.room; ctx.activeGroupProjection = { id: to.room }; } else { ctx.room = ''; ctx.activeGroupProjection = null; }
      if (to.profile) ctx.profile = to.profile;
      if (to.session !== undefined) ctx.settings.sessionId = to.session;
      return true;
    };
    return api.studioDraftSwapWanted() ? api.studioWithDraftSwap(nav) : nav();
  };
  return { api, ctx, log, go, input, storage };
}

test('core-1: keys name the open conversation: room, saved chat, or the agent\'s new unsent chat', () => {
  const s = sandbox();
  assert.equal(s.api.studioDraftKey(), 'chat:bumble:chat-a');
  s.ctx.settings.sessionId = 'hermes-browser-extension-20261223010101-abcdef';
  assert.equal(s.api.studioDraftKey(), 'new:bumble');
  s.ctx.room = 'room-launch'; s.ctx.activeGroupProjection = {};
  assert.equal(s.api.studioDraftKey(), 'room:room-launch');
  s.ctx.room = ''; s.ctx.activeGroupProjection = null; s.ctx.direct = 'juniper'; s.ctx.settings.sessionId = 'chat-b';
  assert.equal(s.api.studioDraftKey(), 'chat:juniper:chat-b');
});

test('core-1: a draft typed for one agent stays with it; the next chat shows its own draft (text and tiles)', async () => {
  const s = sandbox();
  s.input.value = 'notes meant for Bumble';
  s.api.set('attachments', [{ id: 'l1', kind: 'link', label: 'Link' }]);
  await s.go({ profile: 'juniper', session: 'chat-b' });
  assert.equal(s.input.value, '', 'Juniper\'s chat opens with an empty field');
  assert.equal(s.api.get('attachments').length, 0, 'and no tiles');
  s.input.value = 'for Juniper';
  await s.go({ profile: 'bumble', session: 'chat-a' });
  assert.equal(s.input.value, 'notes meant for Bumble');
  assert.deepEqual(plain(s.api.get('attachments')).map((a) => a.id), ['l1']);
  await s.go({ room: 'room-launch' });
  assert.equal(s.input.value, '');
  await s.go({ profile: 'juniper', session: 'chat-b' });
  assert.equal(s.input.value, 'for Juniper');
});

test('core-1: the To menu\'s new chat carries the draft; the chat it left keeps nothing; nested navigations swap once', async () => {
  const s = sandbox();
  s.input.value = 'move me';
  s.api.studioSetDraftCarry(true);
  await s.go({ profile: 'desk', session: 'hermes-browser-extension-20261223010101-abcdef' });
  assert.equal(s.input.value, 'move me', 'carried into the new chat');
  assert.equal(s.api.get('studioDraftCarryOnce'), false, 'the carry is used once');
  await s.go({ profile: 'bumble', session: 'chat-a' });
  assert.equal(s.input.value, '', 'Bumble\'s chat no longer holds the carried text');
  // nested: an outer open that runs an inner primitive swaps once, from the outer start to the outer end
  s.input.value = 'outer draft';
  await s.api.studioWithDraftSwap(async () => { await s.go({ profile: 'juniper', session: 'chat-b' }); return true; });
  assert.equal(s.input.value, '');
  await s.go({ profile: 'bumble', session: 'chat-a' });
  assert.equal(s.input.value, 'outer draft');
});

test('core-1: before startup is done nothing swaps; a refused open (same conversation) leaves the draft alone', async () => {
  const s = sandbox({ ready: false });
  s.input.value = 'boot text';
  await s.go({ profile: 'juniper', session: 'chat-b' });
  assert.equal(s.input.value, 'boot text');
  const r = sandbox();
  r.input.value = 'still here';
  await r.api.studioWithDraftSwap(async () => false);
  assert.equal(r.input.value, 'still here');
});

test('core-1: parked drafts persist; the draft saved at quit comes back in its own conversation only', async () => {
  const storage = memoryStorage();
  const s = sandbox({ storage });
  s.input.value = 'for Bumble, saved';
  await s.go({ profile: 'juniper', session: 'chat-b' });
  const stored = drafts.loadParkedDrafts(storage);
  assert.deepEqual(stored.map(([k, d]) => [k, d.text]), [['chat:bumble:chat-a', 'for Bumble, saved']]);
  // relaunch: the composer's saved draft belongs to Juniper's chat, but a new chat opens first
  const storage2 = memoryStorage();
  drafts.persistComposerDraft(storage2, { instanceId: 'one', text: 'juniper half-typed', attachments: [] });
  drafts.saveDraftOwner(storage2, 'chat:juniper:chat-b');
  const b = sandbox({ storage: storage2, ready: false });
  b.ctx.settings.sessionId = 'hermes-browser-extension-20261223010101-abcdef';
  assert.equal(b.api.restoreComposerDraft(), true);
  assert.equal(b.input.value, '', 'not shown in the new chat');
  b.ctx.startupReadiness.ready = true;
  assert.equal(b.api.studioShowBootDraft(), false, 'the new chat has no draft of its own');
  await b.go({ profile: 'juniper', session: 'chat-b' });
  assert.equal(b.input.value, 'juniper half-typed', 'Juniper\'s chat shows it');
});

test('core-1: chat-core\'s navigation primitives and Capiz\'s open paths all run through the swap', () => {
  for (const name of ['openBotGroupChat', 'completeRegularProfileSwitch', 'applySelectedProfile', 'openBotProfile', 'beginHermesBrowserDraft',
    'createHermesBrowserSession', 'openHermesSession', 'studioOpenSessionWith', 'studioOpenDirectChat', 'studioOpenRoom']) {
    const body = extractFunctions(SRC, [name]);
    const first = body.split('\n')[1];
    assert.match(first, new RegExp(`studioDraftSwapWanted\\(\\)\\) return studioWithDraftSwap\\(\\(\\) => ${name}\\(\\.\\.\\.arguments\\)\\);`), name);
  }
  const newChat = extractFunctions(SRC, ['studioNewChatWith']);
  assert.match(newChat, /const carry = Boolean\(String\(draft \?\? ''\)\.trim\(\)\) && String\(draft\) === String\(els\.input\?\.value \|\| ''\);/);
  assert.match(newChat, /carryNext\(carry, true\);\n\s+const created = await beginHermesBrowserDraft\(\);\n\s+carryNext\(false\);/); // s3-fix2 (rc-4): `true` marks the opening navigation
  assert.match(newChat, /&& !carry\) studioNoteSeededDraft\(\);/);
});

test('N3S-6: a composer drop is refused when another chat opened before the files arrived', async () => {
  const s = sandbox();
  const target = s.api.studioDropTargetAt(10, 10);
  assert.equal(target.kind, 'composer');
  assert.equal(s.api.get('studioComposerDropKey').key, 'chat:bumble:chat-a');
  await s.go({ profile: 'juniper', session: 'chat-b' });
  const result = await s.api.studioHandleDropFiles({ target: { kind: 'composer' }, items: [{ id: 'x' }] });
  assert.deepEqual(plain(result), { ok: false, staged: 0, code: 'chat_changed' });
  assert.deepEqual(s.log.staged, []);
  assert.equal(s.log.toasts[0].title, 'studio.core.dropChatChanged');
  // same chat: staged as before
  s.api.studioDropTargetAt(10, 10);
  const ok = await s.api.studioHandleDropFiles({ target: { kind: 'composer' }, items: [{ id: 'x' }] });
  assert.equal(ok.ok, true);
  // a pin drop (agent target) is not affected by a stale composer record
  s.api.studioDropTargetAt(10, 10);
  await s.go({ profile: 'bumble', session: 'chat-a' });
  assert.equal((await s.api.studioHandleDropFiles({ target: { kind: 'agent', agent: 'desk' }, items: [{ id: 'y' }] })).ok, true);
});

test('lib: parked drafts encode within the caps, drop bad keys and empty drafts, and keep the newest', () => {
  const entries = [['chat:a:1', { text: 'old', attachments: [], at: 1 }], ['room:r', { text: 'new', attachments: [], at: 5 }],
    ['new:b', { text: '  ', attachments: [], at: 9 }], ['bad key', { text: 'x', at: 3 }], ['other:x', { text: 'x', at: 4 }]];
  const decoded = drafts.decodeParkedDrafts(drafts.encodeParkedDrafts(entries));
  assert.deepEqual(decoded.map(([k, d]) => [k, d.text]), [['room:r', 'new'], ['chat:a:1', 'old']]);
  const many = Array.from({ length: 40 }, (_, i) => [`chat:a:${i}`, { text: `t${i}`, attachments: [], at: i }]);
  const kept = drafts.decodeParkedDrafts(drafts.encodeParkedDrafts(many));
  assert.equal(kept.length, drafts.PARKED_DRAFTS_MAX);
  assert.equal(kept[0][0], 'chat:a:39');
  const big = [['chat:a:1', { text: 'x'.repeat(drafts.PARKED_DRAFTS_MAX_CHARS + 10), attachments: [], at: 1 }], ['chat:a:2', { text: 'small', attachments: [], at: 0 }]];
  assert.ok(drafts.encodeParkedDrafts(big).length <= drafts.PARKED_DRAFTS_MAX_CHARS);
  assert.deepEqual(drafts.decodeParkedDrafts('not json'), []);
  const st = memoryStorage();
  assert.equal(drafts.saveDraftOwner(st, 'nonsense'), false);
  assert.equal(drafts.saveDraftOwner(st, 'room:room-launch'), true);
  assert.equal(drafts.loadDraftOwner(st), 'room:room-launch');
});
