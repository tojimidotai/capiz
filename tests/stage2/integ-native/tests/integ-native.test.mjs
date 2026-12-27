// integ-native: chat-core hooks added in the Stage 2 integration round, run from the real sources.
// Run: node --test tests/stage2/integ-native/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { isCronSessionReadOnlyError, hermesGatewayTurnError, turnRequestFailureState, CRON_SESSION_READ_ONLY_CODE } from '../../../../Capiz/Web/lib/turn-recovery.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const SRC = readSidepanel();

// ---------- lib/turn-recovery.mjs ----------
test('cron read-only: the 1.0.7 settle shape (error_surface on message.complete) is recognised', () => {
  const error = hermesGatewayTurnError({ payload: { status: 'error', text: '', error: 'Scheduled job sessions are read-only.',
    error_surface: { layer: 'gateway', code: 'cron_session_read_only', retryable: false } } });
  assert.ok(error);
  assert.equal(error.errorSurface.code, CRON_SESSION_READ_ONLY_CODE);
  assert.equal(isCronSessionReadOnlyError(error), true);
  // Without Capiz's own state it would have been a generic stream failure (no failure state).
  assert.equal(turnRequestFailureState(error), null);
});

test('cron read-only: refusal shapes with the code as data.reason / code count; others do not', () => {
  assert.equal(isCronSessionReadOnlyError({ data: { reason: 'cron_session_read_only' } }), true);
  assert.equal(isCronSessionReadOnlyError({ code: 'CRON_SESSION_READ_ONLY' }), true);
  assert.equal(isCronSessionReadOnlyError({ errorSurface: { code: 'session_busy' } }), false);
  assert.equal(isCronSessionReadOnlyError({ code: 4001, data: { reason: 'permission_denied' } }), false);
  assert.equal(isCronSessionReadOnlyError(null), false);
  assert.equal(isCronSessionReadOnlyError('cron_session_read_only'), false);
});

// ---------- sidepanel.js hooks in a sandbox ----------
const FUNCS = ['studioText', 'studioActiveProfileName', 'studioOpenSessionFromCommand', 'studioNoteSeededDraft', 'studioFollowSeededDraft',
  'studioCronReadOnlyFailureState', 'studioNoteBotMode', 'studioServedProfilesChanged', 'studioRefreshAgents', 'studioRefreshModels',
  'studioReadOnlyTier', 'studioReadOnlyStaysOnMac', 'studioDismissChatOverlays'];
const CODE = `
let settings = { sessionId: 'draft-1', botModeEnabled: false };
let availableSessions = [];
let studioSeededDraft = null;
let studioLastBotMode = null;
let studioAgentsRefreshTimer = 0;
${extractFunctions(SRC, FUNCS)}
globalThis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox({ profile = 'default', boot = {} } = {}) {
  const log = { calls: [], events: [], persisted: 0 };
  const input = { value: '', setSelectionRange() {} };
  const settingsDialog = { hidden: true };
  const ctx = {
    Object, Array, String, Number, Boolean, Math, Set, Map, Promise, JSON, Error, setTimeout, clearTimeout,
    IS_CAPIZ: true,
    isCronSessionReadOnlyError,
    Capiz: { boot },
    els: { input, settingsDialog },
    t: (key) => key,
    safeActiveProfile: () => ctx.__profile,
    studioGateway: () => ({ activeProfile: 'default' }),
    studioNativeLocal: () => true,
    isUnsavedBrowserDraftSession: ({ sessionId }) => /^draft-/.test(sessionId),
    persistCurrentComposerDraft: () => { log.persisted += 1; },
    renderContextWindow() {}, renderSkillSuggestions() {}, updateComposerBusyState() {}, syncComposerFrame() {},
    studioOpenSessionWith: async (id, options) => { log.calls.push(['openSessionWith', id, options]); return true; },
    studioOpenSessionById: async (id) => { log.calls.push(['openSessionById', id]); return true; },
    emitStudioEvent: (name, detail) => log.events.push({ name, detail }),
    loadProfiles: async (options) => { log.calls.push(['loadProfiles', options]); return { ok: true }; },
    studioProfileNames: () => ['default', 'bumble'],
    syncProfileModelSelection: async (name, options) => { log.calls.push(['syncProfileModelSelection', name, options]); return { ok: true }; },
    renderSettingsModelSummary: () => log.calls.push(['renderSettingsModelSummary']),
    closeSettingsDialog: () => { settingsDialog.hidden = true; log.calls.push(['closeSettingsDialog']); },
    studioCloseFloatingPanels: () => log.calls.push(['closeFloatingPanels']),
    __profile: profile,
  };
  vm.createContext(ctx); // studioReadOnlyTier reads globalThis.Capiz.boot (the context's own global)
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log, input, settingsDialog };
}

test('open-session command: with an agent → openSessionWith(id, {profile}); without → as before; empty → nothing', async () => {
  const { api, log } = sandbox();
  assert.equal(await api.studioOpenSessionFromCommand({ sessionId: 's1', profile: 'bumble' }), true);
  assert.equal(await api.studioOpenSessionFromCommand({ sessionId: ' s2 ' }), true);
  assert.equal(await api.studioOpenSessionFromCommand({}), false);
  assert.deepEqual(plain(log.calls), [['openSessionWith', 's1', { profile: 'bumble' }], ['openSessionById', 's2']]);
});

test('open-page command: chat core closes Settings and its pop-ups only', () => {
  const { api, log, settingsDialog } = sandbox();
  settingsDialog.hidden = false;
  api.studioDismissChatOverlays();
  assert.equal(settingsDialog.hidden, true);
  assert.deepEqual(plain(log.calls), [['closeSettingsDialog'], ['closeFloatingPanels']]);
});

test('seeded draft: leaves other chats, returns in new chats of its agent, ends when sent or rewritten', () => {
  const { api, input, ctx } = sandbox({ profile: 'default' });
  const DRAFT = '> quote\n\nabout this: ';
  input.value = DRAFT;
  api.set('settings', { sessionId: 'draft-1' });
  api.studioNoteSeededDraft();
  assert.equal(api.get('studioSeededDraft').profile, 'default');
  api.studioFollowSeededDraft('draft-1'); // its own chat (auto-title etc.): untouched
  assert.equal(input.value, DRAFT);
  api.studioFollowSeededDraft('20261220_101500_ab12cd'); // an existing chat
  assert.equal(input.value, '');
  assert.equal(api.get('studioSeededDraft').stashed, true);
  ctx.__profile = 'bumble';
  api.studioFollowSeededDraft('draft-2'); // a new chat of another agent
  assert.equal(input.value, '');
  ctx.__profile = 'default';
  api.studioFollowSeededDraft('draft-3'); // a new chat of its agent
  assert.equal(input.value, DRAFT);
  assert.equal(api.get('studioSeededDraft').stashed, false);
  input.value = `${DRAFT}more`; // the user adds to it: all of it moves
  api.studioFollowSeededDraft('20261220_101500_ab12cd');
  assert.equal(input.value, '');
  input.value = 'something else';
  api.studioFollowSeededDraft('draft-4'); // composer busy: kept waiting, nothing replaced
  assert.equal(input.value, 'something else');
  assert.equal(api.get('studioSeededDraft').stashed, true);
  input.value = '';
  api.studioFollowSeededDraft('draft-5');
  assert.equal(input.value, `${DRAFT}more`);
  input.value = ''; // sent (the composer empties), then the chat gets its real id
  api.studioFollowSeededDraft('20261220_110000_cd34ef');
  assert.equal(api.get('studioSeededDraft'), null);
});

test('seeded draft: rewritten text is the user\'s own and stays put', () => {
  const { api, input } = sandbox();
  input.value = 'Please remember this: ';
  api.set('settings', { sessionId: 'draft-1' });
  api.studioNoteSeededDraft();
  input.value = 'totally different';
  api.studioFollowSeededDraft('20261220_101500_ab12cd');
  assert.equal(input.value, 'totally different');
  assert.equal(api.get('studioSeededDraft'), null);
});

test('cron read-only failure state: Capiz copy, keeps the draft, toast', () => {
  const { api } = sandbox();
  const state = api.studioCronReadOnlyFailureState({ errorSurface: { code: 'cron_session_read_only' } });
  assert.equal(state.title, 'Routine results are read-only');
  assert.equal(state.preserveDraft, true);
  assert.equal(state.toast, true);
  assert.equal(state.gatewayStatus, 'connected');
  assert.equal(api.studioCronReadOnlyFailureState({ errorSurface: { code: 'other' } }), null);
});

test('hs:botmode-changed: first reading is the baseline, then once per change', () => {
  const { api, log } = sandbox();
  api.studioNoteBotMode();
  api.set('settings', { sessionId: 'x', botModeEnabled: true });
  api.studioNoteBotMode();
  api.studioNoteBotMode();
  api.set('settings', { sessionId: 'x', botModeEnabled: false });
  api.studioNoteBotMode();
  assert.deepEqual(plain(log.events), [{ name: 'hs:botmode-changed', detail: { enabled: true } }, { name: 'hs:botmode-changed', detail: { enabled: false } }]);
});

test('served agents changed → one roster reload (debounced); unchanged → none', async () => {
  const { api, log } = sandbox();
  api.studioServedProfilesChanged({ profilesChanged: false });
  api.studioServedProfilesChanged({ profilesChanged: true });
  api.studioServedProfilesChanged({ profilesChanged: true });
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(plain(log.calls), [['loadProfiles', { quiet: true }]]);
  assert.deepEqual(plain(await api.studioRefreshAgents()), ['default', 'bumble']);
});

test('refreshModels: the chat\'s agent (or none named) re-syncs without the roster pin; another agent is skipped', async () => {
  const { api, log } = sandbox({ profile: 'bumble' });
  assert.equal(await api.studioRefreshModels('default'), false);
  assert.equal(log.calls.length, 0);
  assert.equal(await api.studioRefreshModels('bumble'), true);
  assert.equal(await api.studioRefreshModels(''), true);
  assert.deepEqual(plain(log.calls[0]), ['syncProfileModelSelection', 'bumble', { row: { profileName: 'bumble' } }]);
});

test('read-only Tier A stays on this Mac; B1/B2 and guard off do not', () => {
  assert.equal(sandbox({ boot: { readOnly: true, readOnlyTier: 'A' } }).api.studioReadOnlyStaysOnMac(), true);
  assert.equal(sandbox({ boot: { readOnly: true, readOnlyTier: 'B1' } }).api.studioReadOnlyStaysOnMac(), false);
  assert.equal(sandbox({ boot: { readOnly: true, readOnlyTier: 'B2' } }).api.studioReadOnlyStaysOnMac(), false);
  assert.equal(sandbox({ boot: { readOnly: false } }).api.studioReadOnlyStaysOnMac(), false);
});
