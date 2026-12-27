// s3-core2 (C2): the real Stage 3 composer code from sidepanel.js in a vm sandbox with stubbed chat internals —
// the capsule key mapping through the real keydown path (Return / ⌘Return / ⌥Return / ⇧Return / ⌘. / IME), the
// action control's click, read-only refusals before any RPC, stageFiles per target, addLink, the palette runner's
// click gate, the queued room message, the quick-ask open that waits for the viewed reply, and W2C-1/W2C-3.
// Also: the deliberate Return-while-running change, before (composerKeyAction) and after (capsuleAction).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';
import { tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';
import { capsuleAction, capsuleClick, capsuleState } from '../../../../Capiz/Web/lib/composer-capsule.mjs';
import { composerKeyAction, busyComposerSubmitAction, studioCleanLine, studioCleanStagedItems, studioLinkCheck, studioPaletteCommands } from '../../../../Capiz/Web/lib/common.mjs';

const SRC = readSidepanel();
const same = (actual, expected, ...message) => assert.deepEqual(actual === undefined ? undefined : JSON.parse(JSON.stringify(actual)), expected, ...message);
const FUNCS = ['studioT', 'studioCoreKey', 'studioComposerV2On', 'studioViewingRoutineResults', 'studioOpenAgentGone', 'studioCapsuleInput', 'studioCapsule',
  'studioInsertNewline', 'studioComposerKeydown', 'studioToastReadOnlySend', 'studioRunComposerAction', 'studioAskSideQuestion',
  'studioNewChatFromDraft', 'studioQueueRoomMessage', 'studioAddLink', 'studioInsertTextAtCaret', 'studioCleanStaged',
  'studioStageFiles', 'studioStageIntoComposer', 'studioRoomsTextOnly', 'studioOpenCardRoot', 'studioPaletteList',
  'studioInsertCommandToken', 'studioClearSlashFilter', 'studioRunPaletteCommand', 'studioDeferQuickAskOpen',
  'studioResendWindowTitle', 'studioAttachmentRemoved', 'studioCaptureAttached', 'studioBase64Bytes', 'studioReadStaged',
  'studioReadStagedText', 'ensureImageAttachmentsSaved', 'studioHasUserActivation', 'studioIntentNow'].filter((name) => new RegExp(`^(async )?function ${name}\\(`, 'm').test(SRC));
const CONSTS = ['STUDIO_WRITE_ACTIONS', 'STUDIO_DRAFT_MAX_ITEMS', 'STUDIO_DRAFT_MAX_IMAGES', 'STUDIO_DRAFT_MAX_CAPTURES']
  .map((name) => SRC.match(new RegExp(`^const ${name} = .*;$`, 'm'))[0]).join('\n');
const CODE = `
${CONSTS}
${extractFunctions(SRC, FUNCS)}
globalThis.__api = { get: (k) => eval(k), set: (k, v) => { eval(k + ' = v'); }, ${FUNCS.join(', ')} };
`;

function sandbox(over = {}) {
  const log = { calls: [], toasts: [], native: [], submits: 0 };
  const input = {
    value: over.text ?? '', selectionStart: 0, selectionEnd: 0, events: [],
    focus() {}, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setRangeText(text, start, end) { this.value = this.value.slice(0, start) + text + this.value.slice(end); this.selectionStart = this.selectionEnd = start + text.length; },
    dispatchEvent(event) { this.events.push(event.type); return true; },
  };
  input.selectionStart = input.selectionEnd = input.value.length;
  const ctx = {
    IS_CAPIZ: true,
    globalThis: null,
    __HS_BOOT: { dev: true },
    studioComposerV2Stored: over.v2,
    STUDIO_INTENT_WINDOW_MS: 1500,
    studioLastTrustedInputAt: over.activation ? 9_500 : -Infinity,
    studioLastMenuChoiceAt: -Infinity,
    performance: { now: () => 10_000 },
    settings: { sessionId: over.sessionId || 'chat-1', model: 'm1' },
    availableSessions: over.sessions || [{ id: 'chat-1', source: 'desktop' }],
    attachments: over.attachments || [],
    activeGroupProjection: over.room ? { roomId: 'room-1', displayName: 'Launch' } : null,
    sending: Boolean(over.sending || over.roomAnswering),
    studioSteerInFlight: Boolean(over.steerInFlight),
    studioCronSessionIds: new Set(over.cron ? ['chat-1'] : []),
    studioRoomQueued: null,
    studioQuickAskOpenWait: null,
    studioQuickAskRunner: over.runner || null,
    studioCaptureKeep: over.keep || 'until-sent',
    studioStripPhotoDetails: true,
    studioLastWindowTitle: 'x\ny',
    availableSkills: [{ name: 'recipe', command: '/recipe', description: 'Plans meals' }],
    startupReadiness: { ready: over.startupReady !== false },
    els: { input, composer: { requestSubmit: () => { log.submits += 1; } } },
    document: { execCommand: () => false, querySelector: () => null },
    Event: class { constructor(type) { this.type = type; } },
    PASTE_ARTIFACT_MAX_ATTACHMENTS: 6,
    tStudio, t: (key) => key,
    capsuleState, capsuleAction, capsuleClick, studioCleanStagedItems, studioLinkCheck, studioPaletteCommands, studioCleanLine,
    isConnected: () => over.connected !== false,
    viewedSessionIsRunning: () => Boolean(over.sending),
    canSteerActiveRun: () => over.canSteer !== false,
    readOnlyForeignChat: () => (over.foreign ? 'cli' : ''),
    studioReadOnlyTier: () => (over.readOnly ? 'A' : ''),
    studioOpenDirectProfile: () => over.direct || '',
    studioServedList: () => over.served || null,
    studioServesProfile: (name) => ['bumble', 'desk'].includes(name),
    studioActiveProfileName: () => 'bumble',
    studioActiveRoomId: () => (over.room ? 'room-1' : ''),
    studioAgentName: (name) => String(name).charAt(0).toUpperCase() + String(name).slice(1),
    studioText: (key, fallback) => fallback,
    studioToast: (toast) => { log.toasts.push(toast); },
    studioStop: () => log.calls.push('stop'),
    steerCurrentDraft: async () => log.calls.push('steer'),
    queueCurrentDraft: () => log.calls.push('queue'),
    parseBrowserCommand: (value) => (value.startsWith('/') ? { kind: 'native', value } : null),
    executeNativeBrowserCommand: async (parsed) => { log.calls.push(['native', parsed.value]); },
    persistCurrentComposerDraft: () => {},
    studioNewChatWith: async (options) => { log.calls.push(['newChat', options]); return true; },
    studioOpenDirectChat: async (profile) => { log.calls.push(['openDirect', profile]); return over.openOk !== false; },
    studioOpenSessionWith: async (id) => { log.calls.push(['openSession', id]); ctx.settings.sessionId = id; return true; },
    studioOpenSessionFromCommand: async (payload) => { log.calls.push(['openFromCommand', payload.sessionId]); return true; },
    studioSyncWindowTitle: (fallback) => { log.calls.push(['title', ctx.studioLastWindowTitle, fallback]); },
    localTurnBlocksNavigation: () => Boolean(over.blocks),
    attachmentId: (kind, label) => `${kind}:${label}`,
    addAttachment: (item) => { ctx.attachments = [...ctx.attachments, item]; log.calls.push(['add', item.kind]); },
    addPasteArtifact: () => log.calls.push('pasteArtifact'),
    classifyPastedText: (text) => ({ large: text.length > 6000 }),
    pasteArtifactExceedsLocalLimit: () => false,
    formatBytes: (n) => `${n} B`,
    nativeCall: async (op, args) => {
      log.native.push([op, args]);
      if (op === 'files.get') return { base64: Buffer.from('hello').toString('base64'), mime: args.id.startsWith('img') ? 'image/png' : 'text/plain', name: 'x' };
      return true;
    },
    studioImageForDraft: async (stored) => ({ dataUrl: `data:${stored.mime};base64,${stored.base64}`, mime: stored.mime, locationRemoved: false }),
    createUserFileAttachmentFromNative: async (item) => ({ id: `blob-${item.id}`, kind: 'file', name: item.name, label: item.name }),
    compactCurrentSessionContext: async () => log.calls.push('compact'),
    studioOpenModelMenu: async () => log.calls.push('modelMenu'),
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    TextDecoder,
    settingsApiKey: '',
    saveImageAttachmentsForTurn: async () => { log.calls.push('UPLOAD'); return ctx.attachments; },
    renderAttachments: () => {}, renderContextWindow: () => {},
  };
  ctx.settings.apiKey = over.apiKey || '';
  ctx.globalThis = ctx;
  ctx.__hsStudio = { pages: () => [{ id: 'routines', title: 'Routines', place: 'main' }] };
  ctx.Capiz = { command: (name, payload) => { log.calls.push(['command', name, payload.page]); return true; } };
  ctx.__hsTeam = over.team || null;
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  return { api: ctx.__api, ctx, log, input };
}

const key = (k, mods = {}) => {
  const event = { key: k, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, keyCode: 13, defaultPrevented: false, ...mods };
  event.preventDefault = () => { event.defaultPrevented = true; event.prevented = true; };
  return event;
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('Return in each composer state goes through capsuleAction (DESIGN-3 §7.3 table)', async () => {
  // Idle with a draft: Return sends (requestSubmit), ⌥Return is a line, ⇧Return is the textarea's own line.
  let s = sandbox({ text: 'hello' });
  let e = key('Enter');
  assert.equal(s.api.studioComposerKeydown(e), true);
  assert.equal(e.prevented, true);
  await flush();
  assert.equal(s.log.submits, 1);
  s = sandbox({ text: 'hello' });
  e = key('Enter', { altKey: true });
  s.api.studioComposerKeydown(e);
  assert.equal(e.prevented, true);
  assert.equal(s.input.value, 'hello\n', '⌥Return inserts a line itself');
  assert.equal(s.log.submits, 0);
  e = key('Enter', { shiftKey: true });
  s.api.studioComposerKeydown(e);
  assert.equal(e.prevented, undefined, '⇧Return: the textarea inserts the line');
  // Idle, empty: swallowed.
  s = sandbox({ text: '' });
  e = key('Enter');
  s.api.studioComposerKeydown(e);
  assert.equal(e.prevented, true);
  await flush();
  assert.equal(s.log.submits, 0);
  // Running, text, steerable: Return and ⌘Return steer; ⌥Return sends after this reply.
  s = sandbox({ text: 'also the moon', sending: true });
  s.api.studioComposerKeydown(key('Enter'));
  s.api.studioComposerKeydown(key('Enter', { metaKey: true }));
  s.api.studioComposerKeydown(key('Enter', { altKey: true }));
  await flush();
  same(s.log.calls, ['steer', 'steer', 'queue']);
  // Running, not steerable (attachments): every Return queues.
  s = sandbox({ text: 'x', sending: true, attachments: [{ id: 'a', kind: 'file' }] });
  s.api.studioComposerKeydown(key('Enter'));
  await flush();
  same(s.log.calls, ['queue']);
  // Running, empty: nothing. ⌘. stops.
  s = sandbox({ text: '', sending: true });
  s.api.studioComposerKeydown(key('Enter'));
  s.api.studioComposerKeydown(key('.', { metaKey: true, keyCode: 190 }));
  await flush();
  same(s.log.calls, ['stop']);
  // Steer in flight: held.
  s = sandbox({ text: 'more', sending: true, steerInFlight: true });
  s.api.studioComposerKeydown(key('Enter'));
  await flush();
  same(s.log.calls, []);
  // IME composition: passes (Return confirms the composition, never sends).
  s = sandbox({ text: 'にほん' });
  e = key('Enter', { isComposing: true, keyCode: 229 });
  s.api.studioComposerKeydown(e);
  assert.equal(e.prevented, undefined);
  assert.equal(s.log.submits, 0);
  // The view took the key (the "/" palette): left alone.
  s = sandbox({ text: '/st' });
  e = key('Enter', { defaultPrevented: true });
  assert.equal(s.api.studioComposerKeydown(e), true);
  await flush();
  assert.equal(s.log.submits, 0);
  // Flag off: the old handler runs (returns false).
  s = sandbox({ text: 'x', v2: false });
  assert.equal(s.api.studioComposerKeydown(key('Enter')), false);
});

test('read-only test, not connected, routine results, foreign chat, agent gone, rooms', async () => {
  let s = sandbox({ text: 'hello', readOnly: true });
  s.api.studioComposerKeydown(key('Enter'));
  await flush();
  assert.equal(s.log.submits, 0, 'read-only: Return does nothing (text kept)');
  assert.equal(s.input.value, 'hello');
  assert.equal(await s.api.studioRunComposerAction('send', { source: 'button' }), false);
  assert.equal(s.log.toasts[0].title, 'Read-only test: chats can’t be sent');
  assert.equal(await s.api.studioRunComposerAction('btw'), false, 'no prompt.btw under the guard');
  s = sandbox({ text: 'hello', connected: false });
  assert.equal(s.api.studioCapsule().id, 'not_connected');
  s.api.studioComposerKeydown(key('Enter', { altKey: true }));
  assert.equal(s.input.value, 'hello\n', 'not connected: ⌥Return still adds a line');
  s = sandbox({ text: 'follow up', cron: true });
  assert.equal(s.api.studioCapsule().id, 'routine_results');
  s.api.studioComposerKeydown(key('Enter'));
  await flush();
  same(s.log.calls[0], ['newChat', { profile: 'bumble', draft: 'follow up' }]);
  s = sandbox({ text: 'x', sessions: [{ id: 'chat-1', source: 'cron' }] });
  assert.equal(s.api.studioCapsule().id, 'routine_results', 'a routine\'s chat by its source');
  s = sandbox({ text: 'x', foreign: true });
  assert.equal(s.api.studioCapsule().id, 'foreign_read_only');
  s = sandbox({ text: 'x', direct: 'desk', served: ['bumble'] });
  assert.equal(s.api.studioCapsule().id, 'agent_gone');
  // Room answering: Return with text waits for the reply (room_queue), ⌘. stops the room.
  s = sandbox({ text: '@Juniper next', room: true, roomAnswering: true });
  assert.equal(s.api.studioCapsule().id, 'room_answering');
  s.api.studioComposerKeydown(key('Enter'));
  s.api.studioComposerKeydown(key('.', { metaKey: true }));
  await flush();
  same(s.ctx.studioRoomQueued, { roomId: 'room-1' });
  assert.equal(s.log.toasts[0].title, 'Message queued');
  same(s.log.calls, ['stop']);
  // A room under the read-only test: nothing is sent.
  s = sandbox({ text: 'hi room', room: true, readOnly: true });
  s.api.studioComposerKeydown(key('Enter'));
  await flush();
  assert.equal(s.log.submits, 0);
});

test('the action control\'s click is capsuleClick: Stop while running empty, Steer/Queue on the split pill', () => {
  const states = [
    [{ text: '', sending: true }, 'stop'],
    [{ text: 'x', sending: true }, 'steer'],
    [{ text: 'x', sending: true, attachments: [{ id: 'a', kind: 'image' }] }, 'queue'],
    [{ text: 'x' }, 'send'],
    [{ text: '' }, 'none'],
    [{ text: 'x', readOnly: true }, 'none'],
    [{ text: 'x', room: true, roomAnswering: true }, 'stop_room'],
    [{ text: 'x', cron: true }, 'new_chat'],
  ];
  for (const [over, expected] of states) assert.equal(capsuleClick(sandbox(over).api.studioCapsule()), expected, JSON.stringify(over));
  // The submit handler routes a #sendButton click through it (static: source order).
  const submit = SRC.slice(SRC.indexOf("els.composer.addEventListener('submit'"), SRC.indexOf("els.input.addEventListener('keydown'"));
  assert.match(submit, /event\.submitter === els\.sendButton[\s\S]*capsuleClick\(studioCapsule\(\)\)/);
  assert.ok(submit.indexOf('studioReadOnlyTier()') < submit.indexOf('sendActiveGroupMessage'), 'C1S-5: room sends refused under the guard first');
  const keydown = SRC.slice(SRC.indexOf("els.input.addEventListener('keydown'"), SRC.indexOf("els.input.addEventListener('paste'"));
  assert.ok(keydown.indexOf('studioComposerKeydown(event)') < keydown.indexOf('composerKeyAction(event'), 'the capsule decides first');
});

test('deliberate change: Return while a reply runs, before (composerKeyAction) and after (capsuleAction)', () => {
  const running = { sending: true, draftText: 'also the moon', attachmentCount: 0, canSteer: true };
  // Before: plain Return → 'submit' → the submit handler's busyComposerSubmitAction → steer; ⌥Return was the same submit.
  assert.equal(composerKeyAction({ key: 'Enter' }, running), 'submit');
  assert.equal(busyComposerSubmitAction(running), 'steer');
  assert.equal(composerKeyAction({ key: 'Enter', altKey: true }, running), 'submit');
  assert.equal(composerKeyAction({ key: 'Enter', metaKey: true }, running), 'steer');
  // After: Return steers (unchanged), ⌘Return steers (unchanged), ⌥Return sends after this reply (new).
  const state = capsuleState({ connected: true, ...running });
  assert.equal(capsuleAction(state, { key: 'Enter' }), 'steer');
  assert.equal(capsuleAction(state, { key: 'Enter', metaKey: true }), 'steer');
  assert.equal(capsuleAction(state, { key: 'Enter', altKey: true }), 'queue');
  // Idle ⌥Return: before it sent, after it is a new line.
  assert.equal(composerKeyAction({ key: 'Enter', altKey: true }, { sending: false }), 'submit');
  assert.equal(capsuleAction(capsuleState({ connected: true, draftText: 'x' }), { key: 'Enter', altKey: true }), 'newline');
  // Running and empty: before 'submit' (then ignored by the handler), after swallowed outright.
  assert.equal(busyComposerSubmitAction({ sending: true, draftText: '' }), 'ignore');
  assert.equal(capsuleAction(capsuleState({ connected: true, sending: true, draftText: '' }), { key: 'Enter' }), 'none');
});

test('stageFiles per target (EXTRAS §E5.3, DESIGN-3 §9.5)', async () => {
  const img = { id: 'img-1', name: 'kitchen.png', mime: 'image/png', size: 5, kind: 'image', origin: 'drop', fromInternet: true, token: 'aaaaaaaa-bbbb/kitchen.png' };
  const doc = { id: 'doc-1', name: 'plan.md', mime: 'text/markdown', size: 5, kind: 'file', origin: 'drop' };
  let s = sandbox();
  same(await s.api.studioStageFiles({ target: { kind: 'composer' }, items: [img, doc] }), { ok: true, staged: 2 });
  same(s.ctx.attachments.map((item) => [item.kind, item.studioStaged.nativeId, item.studioStaged.fromInternet]), [['image', 'img-1', true], ['file', 'doc-1', false]]);
  assert.equal(s.ctx.attachments[0].studioStaged.token, 'aaaaaaaa-bbbb/kitchen.png');
  assert.ok(!s.log.native.some(([op]) => op === 'files.put'), 'no second copy');
  s = sandbox();
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'agent', agent: 'desk', target: 'direct' }, items: [doc] })).ok, true);
  same(s.log.calls[0], ['openDirect', 'desk']);
  s = sandbox();
  await s.api.studioStageFiles({ target: { kind: 'agent', agent: 'bumble', target: 'new' }, items: [doc] });
  same(s.log.calls[0], ['newChat', { profile: 'bumble', draft: '' }]);
  s = sandbox();
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'agent', agent: 'ghost' }, items: [doc] })).code, 'agent_unavailable');
  s = sandbox();
  await s.api.studioStageFiles({ target: { kind: 'chat', sessionId: 'chat-9' }, items: [doc] });
  same(s.log.calls[0], ['openSession', 'chat-9']);
  assert.equal(s.ctx.attachments.length, 1);
  s = sandbox({ room: true });
  const cap = { id: 'cap-1', name: 's.png', mime: 'image/png', origin: 'capture' };
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'composer' }, items: [img, cap] })).code, 'room');
  assert.equal(s.log.toasts[0].title, 'Rooms take text only for now.');
  same(s.log.native.find(([op]) => op === 'capture.discard'), ['capture.discard', { id: 'cap-1' }], 'a refused capture is deleted');
  assert.equal(s.ctx.attachments.length, 0);
  s = sandbox();
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'room' }, items: [doc] })).code, 'room');
  const dropped = [];
  s = sandbox({ team: { dropPicture: async (value) => { dropped.push(value); } } });
  s.ctx.document.querySelector = (selector) => (selector === '[data-hs-drop="picture"]' ? { closest: () => ({}) } : null);
  same(await s.api.studioStageFiles({ target: { kind: 'picture' }, items: [img] }), { ok: true, staged: 1 });
  assert.ok(dropped[0].bytes instanceof Uint8Array || dropped[0].bytes?.length === 5);
  s = sandbox();
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'picture' }, items: [img] })).code, 'picture', 'no open card');
  s = sandbox();
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'composer' }, items: [{ id: '../x', name: 'evil' }] })).code, 'empty');
  // Read-only: staging is local and allowed; no attach RPC (only files.get from the local store).
  s = sandbox({ readOnly: true });
  assert.equal((await s.api.studioStageFiles({ target: { kind: 'composer' }, items: [img] })).ok, true);
  same([...new Set(s.log.native.map(([op]) => op))], ['files.get']);
});

test('no attach RPC before a send under the read-only guard (ensureImageAttachmentsSaved)', async () => {
  const s = sandbox({ readOnly: true, apiKey: 'k', attachments: [{ id: 'i', kind: 'image', dataUrl: 'data:image/png;base64,AA' }] });
  await s.api.ensureImageAttachmentsSaved();
  assert.ok(!s.log.calls.includes('UPLOAD'));
});

test('captures: removing the tile deletes Capiz\'s copy; after Hermes has it, unless kept for 7 days', () => {
  let s = sandbox();
  s.api.studioAttachmentRemoved({ studioStaged: { origin: 'capture', nativeId: 'cap-1' } });
  s.api.studioAttachmentRemoved({ studioStaged: { origin: 'drop', nativeId: 'f-1' } });
  same(s.log.native, [['capture.discard', { id: 'cap-1' }]]);
  s.api.studioCaptureAttached({ studioStaged: { origin: 'capture', nativeId: 'cap-2' } });
  same(s.log.native.at(-1), ['capture.discard', { id: 'cap-2' }]);
  s = sandbox({ keep: '7d' });
  s.api.studioCaptureAttached({ studioStaged: { origin: 'capture', nativeId: 'cap-3' } });
  assert.equal(s.log.native.length, 0);
});

test('addLink: a link tile, refusals with a code, text in rooms', () => {
  let s = sandbox();
  assert.equal(s.api.studioAddLink('javascript:alert(1)').code, 'scheme');
  assert.equal(s.ctx.attachments.length, 0);
  const result = s.api.studioAddLink('http://example.com/a');
  same(result, { ok: true, secure: false, label: 'Link: example.com/a' });
  same(Object.keys(s.ctx.attachments[0]).sort(), ['detail', 'id', 'kind', 'label', 'secure', 'text', 'url']);
  assert.equal(s.ctx.attachments[0].text, 'Link: http://example.com/a');
  assert.equal(s.api.studioAddLink('http://example.com/a').duplicate, true);
  s = sandbox({ room: true, text: 'see ' });
  assert.equal(s.api.studioAddLink('https://example.com/x').inserted, 'text');
  assert.equal(s.input.value, 'see https://example.com/x');
});

test('palette runner: skills and word commands are inserted; native commands need the user\'s own Return or click', async () => {
  let s = sandbox({ text: '/rec' });
  same(await s.api.studioRunPaletteCommand('skill:recipe'), { ok: true, inserted: true });
  assert.equal(s.input.value, '/recipe ');
  s = sandbox({ text: '/ne', activation: false });
  same(await s.api.studioRunPaletteCommand('cmd:new'), { ok: false, code: 'needs_click' }, 'nothing runs on hover or by script');
  assert.equal(s.log.calls.length, 0);
  s = sandbox({ text: '/ne', activation: true });
  same(await s.api.studioRunPaletteCommand('cmd:new'), { ok: true });
  same(s.log.calls, [['native', '/new']]);
  assert.equal(s.input.value, '', 'the typed filter goes');
  s = sandbox({ activation: true });
  await s.api.studioRunPaletteCommand('page:routines');
  same(s.log.calls, [['command', 'open-page', 'routines']]);
  s = sandbox({ activation: true, readOnly: true });
  assert.equal((await s.api.studioRunPaletteCommand('cmd:compact')).code, 'read_only');
  assert.equal((await s.api.studioRunPaletteCommand('cmd:quit')).code, 'unknown');
  s = sandbox({ text: 'Plan', activation: true });
  same(await s.api.studioRunPaletteCommand('cmd:bg'), { ok: true, inserted: true });
  assert.equal(s.input.value, '/bg Plan');
});

test('quick-ask open waits while the viewed reply runs (toast), else opens at once', () => {
  const runner = { ownsSession: (id) => id === 'qa-chat' };
  let s = sandbox({ runner, blocks: true });
  assert.equal(s.api.studioDeferQuickAskOpen({ sessionId: 'qa-chat', profile: 'bumble' }), true);
  same(s.ctx.studioQuickAskOpenWait, { sessionId: 'qa-chat', profile: 'bumble' });
  assert.equal(s.log.toasts[0].title, 'Opening your quick ask chat when this reply finishes');
  s = sandbox({ runner, blocks: false });
  assert.equal(s.api.studioDeferQuickAskOpen({ sessionId: 'qa-chat' }), false);
  s = sandbox({ runner, blocks: true });
  assert.equal(s.api.studioDeferQuickAskOpen({ sessionId: 'other-chat' }), false, 'only quick-ask chats');
  assert.match(SRC, /onStudioCommand\('open-session', \(payload\) => \{\s*if \(studioDeferQuickAskOpen\(payload \|\| \{\}\)\) return;/);
});

test('W2C-1: the window title and subtitle are sent again after hs:session-changed; W2C-3: no thread group with direct chats', () => {
  const s = sandbox();
  s.api.studioResendWindowTitle('Launch room');
  same(s.log.calls[0], ['title', '', 'Launch room'], 'the dedupe is cleared, then the title is resent');
  const label = SRC.slice(SRC.indexOf('function studioNoteSessionLabel('), SRC.indexOf('function updateSessionLabel('));
  assert.ok(label.indexOf("emitStudioEvent('hs:session-changed'") < label.indexOf('studioResendWindowTitle(shownTitle)'));
  const groups = SRC.slice(SRC.indexOf('function sessionMenuGroups('), SRC.indexOf('function selectGroupThreadFromMenu('));
  assert.match(groups, /if \(!threadSessions\.length \|\| studioDirectChatsOn\(\)\) return groups;/);
});

test('C1S-4: every place a background room turn ends tells the team model', () => {
  const sites = [...SRC.matchAll(/^[ \t]+backgroundGroupTurn = null;\n(.*)\n/gm)].map((match) => match[1]);
  assert.equal(sites.length, 4);
  assert.ok(sites.every((line) => line.includes("studioTeamChanged('rooms')")), sites.join('\n'));
});
