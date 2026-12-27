// s3-fix2 (closing fix pass): rc-2 (a page-seeded draft left unsent no longer moves into the agent's direct chat) and
// rc-4 (an explicit or page-seeded new chat starts clean). Real sidepanel.js functions in a vm sandbox.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const drafts = await import(new URL('lib/composer-draft.mjs', WEB).href);
const SRC = readSidepanel();

const FUNCS = ['studioDraftKey', 'studioLoadParkedDrafts', 'studioSaveParkedDrafts', 'studioSwapDraft', 'studioDraftSwapWanted',
  'studioSetDraftCarry', 'studioSetDraftFresh', 'studioWithDraftSwap', 'studioNoteSeededDraft', 'studioFollowSeededDraft', 'studioPlaceComposerDraft'];
const CODE = `${extractFunctions(SRC, FUNCS)}\nthis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };`;

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

const NEW1 = 'hermes-browser-extension-20261223101500-aaaaaa';
const NEW2 = 'hermes-browser-extension-20261223101600-bbbbbb';
const NEW3 = 'hermes-browser-extension-20261223101700-cccccc';

function sandbox() {
  const input = { value: '', setSelectionRange() {}, focus() {} };
  const listeners = [];
  const ctx = {
    IS_CAPIZ: true, console, Date, JSON,
    els: { input }, attachments: [],
    settings: { sessionId: 'bc-bumble' }, availableSessions: [{ id: 'bc-bumble' }],
    activeGroupProjection: null, profile: 'bumble', direct: 'bumble',
    startupReadiness: { ready: true },
    studioParkedDrafts: new Map(), studioParkedDraftsLoaded: false, studioDraftSwapDepth: 0,
    studioDraftCarryOnce: false, studioDraftFreshOnce: false, studioBootDraftPending: false, restoringComposerDraft: false,
    studioSeededDraft: null,
    studioActiveRoomId: () => '', studioOpenDirectProfile: () => ctx.direct, studioActiveProfileName: () => ctx.profile,
    isUnsavedBrowserDraftSession: ({ sessionId, sessions }) => /^hermes-browser-extension-/.test(sessionId) && !sessions.some((s) => s.id === sessionId),
    composerDraftStorage: () => memoryStorage(),
    loadParkedDrafts: drafts.loadParkedDrafts, saveParkedDrafts: drafts.saveParkedDrafts,
    renderAttachments: () => {}, renderContextWindow: () => {}, renderSkillSuggestions: () => {}, updateComposerBusyState: () => {},
    syncComposerFrame: () => {}, persistCurrentComposerDraft: () => {}, rowHoldsSteer: () => false,
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const api = ctx.__api;
  // A navigation the way chat-core runs one: through studioWithDraftSwap; hs:session-changed fires inside it.
  const go = ({ direct = '', session, profile = ctx.profile, fresh = false, carry = false }) => {
    if (fresh) api.studioSetDraftFresh(true);
    if (carry) api.studioSetDraftCarry(true);
    return api.studioWithDraftSwap(async () => {
      ctx.direct = direct;
      ctx.profile = profile;
      ctx.settings.sessionId = session;
      api.studioFollowSeededDraft(session); // what the hs:session-changed listener does mid-navigation
    }).finally(() => { api.studioSetDraftFresh(false); api.studioSetDraftCarry(false); });
  };
  return { api, ctx, input, go, listeners };
}

test('rc-2: a page-seeded new chat left unsent: the seed never lands in the agent\'s direct chat (⌘N after it)', async () => {
  const s = sandbox();
  // newChat({profile:'bumble', draft}) : an explicit new chat, then the seed is placed and noted
  await s.go({ direct: '', session: NEW1, fresh: true });
  s.api.studioPlaceComposerDraft('SEED-X please');
  s.api.studioNoteSeededDraft();
  assert.equal(s.input.value, 'SEED-X please');
  await s.go({ direct: 'bumble', session: 'bc-bumble' });
  assert.equal(s.input.value, '', 'Bumble\'s direct chat shows its own (empty) draft');
  await s.go({ direct: '', session: NEW2, fresh: true }); // ⌘N
  await s.go({ direct: 'bumble', session: 'bc-bumble' });
  assert.equal(s.input.value, '', 'the seed did not move into the direct chat (b2 was "SEED-X please" before)');
});

test('rc-2: the older follower stands down once the per-chat drafts are in charge; before startup it works as in Stage 2', () => {
  const s = sandbox();
  s.ctx.studioSeededDraft = { sessionId: NEW1, profile: 'bumble', text: 'SEED', stashed: false };
  s.input.value = 'SEED';
  s.api.studioFollowSeededDraft('bc-bumble');
  assert.equal(s.input.value, 'SEED', 'the follower did not touch the composer');
  assert.equal(s.api.get('studioSeededDraft'), null);
  const early = sandbox();
  early.ctx.startupReadiness = { ready: false };
  early.ctx.studioSeededDraft = { sessionId: NEW1, profile: 'bumble', text: 'SEED', stashed: false };
  early.input.value = 'SEED';
  early.api.studioFollowSeededDraft('20261220_101500_ab12cd');
  assert.equal(early.input.value, '', 'before startup (no draft swap) the follower still takes the seed out of another chat');
  assert.equal(early.api.get('studioSeededDraft').stashed, true);
});

test('rc-4: a second explicit new chat with the same agent starts clean; the seed is not appended to an old draft', async () => {
  const s = sandbox();
  s.ctx.profile = 'juniper';
  await s.go({ direct: '', session: NEW1, profile: 'juniper', fresh: true });
  s.input.value = 'RC4 abandoned draft';
  await s.go({ direct: 'bumble', session: 'bc-bumble', profile: 'bumble' });
  await s.go({ direct: '', session: NEW2, profile: 'juniper', fresh: true });
  assert.equal(s.input.value, '', 'clean (the earlier abandoned draft came back before)');
  s.api.studioPlaceComposerDraft('RC4 SEED');
  assert.equal(s.input.value, 'RC4 SEED');
});

test('rc-4: a new chat reached another way (agent switch, leaving a room) still gets the agent\'s unsent draft back; carry still moves', async () => {
  const s = sandbox();
  await s.go({ direct: '', session: NEW1, profile: 'bumble' });
  s.input.value = 'kept for Bumble';
  await s.go({ direct: '', session: NEW2, profile: 'juniper' });
  assert.equal(s.input.value, '');
  await s.go({ direct: '', session: NEW3, profile: 'bumble' });
  assert.equal(s.input.value, 'kept for Bumble', 'not an explicit new chat: the slot comes back');
  await s.go({ direct: '', session: NEW1, profile: 'atlas', carry: true });
  assert.equal(s.input.value, 'kept for Bumble', 'the To menu carries the field\'s text');
  assert.equal(s.api.get('studioDraftFreshOnce'), false);
});

test('rc-4: source: New chat / ⌘N (the button handlers) and newChat({profile, draft}) mark the opening navigation fresh', () => {
  assert.equal((SRC.match(/studioSetDraftFresh\(true\); \/\/ s3-fix2 \(rc-4\)/g) || []).length, 2, 'both New chat button handlers');
  assert.match(SRC, /try \{ await beginHermesBrowserDraft\(\); \} finally \{ if \(IS_CAPIZ\) studioSetDraftFresh\(false\); \}/);
  const newChat = extractFunctions(SRC, ['studioNewChatWith']);
  assert.match(newChat, /studioSetDraftFresh\(starting && !carry\)/);
  assert.match(extractFunctions(SRC, ['studioWithDraftSwap']), /const fresh = studioDraftFreshOnce;\n\s+studioDraftFreshOnce = false;/);
});
