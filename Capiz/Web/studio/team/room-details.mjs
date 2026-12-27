// Capiz, Stage 3 (R1 s3-rooms): Room details (DESIGN-3 §5.6, §5.10-5.12), slot #hsChatInspectorSlot.
//
// A panel on the right of the chat column for the open room: its tile, name, "{n} agents · Saved in Hermes", the agents
// with what each is doing (Answering… · Passed · Idle · Couldn't answer; a failed agent gets "Try {Name} again"), the
// note "Each agent answers with its own model and skills. Agents ›", the threads, and [Room settings…]. Each agent row
// opens a native menu: Open direct chat · Customise…. native/layout.mjs docks the slot when the main column is ≥ 1100 px
// wide and overlays it otherwise (data-mode on the slot; "‹ Back" shows in overlay mode).
//
// `window.__hsTeam.toggleRoomDetails({open?, focus?})` and the native command `toggle-room-details` (Chat › Room
// Details, ⌃⌘I) turn it on or off while a room is open. Data and actions: chat-core hooks only (getTeam through
// room-bar.mjs's shared reader, `retryRoomAgent`, `openRoom`, `openDirectChat`), plus `__hsTeam.openAgentCard` (T2)
// and `__hsTeam.openRoomSettings` (room-sheets.mjs). No Hermes call is made here.
//
// Rules: text only (kit.h `text`); Try again needs a real input (room-bar.mjs `takeIntent`) and is off under the
// read-only test and while the room's turn runs (chat-core refuses a retry then).

import * as kit from '../kit.mjs';
import { IS_CAPIZ, onStudioCommand } from '../../lib/studio-native.mjs';
import {
  rs, onRoomState, currentRoomState, installRoomState, scheduleRoomRefresh, memberViews, threadList, takeIntent,
} from './room-bar.mjs';
import {
  callHook, appHooks, teamHooks, hasTeamHook, ensureStyles, isReadOnly, registerTeam, showToast, goToPage,
  modalDialogOpen, directChatsOn,
} from './shelf.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Model (pure)

const WORD = Object.freeze({ answering: 'stateAnswering', passed: 'statePassed', idle: 'stateIdle', failed: 'stateFailed' });

/** The words for one agent's state ('' when chat-core gives no per-agent states). */
export function stateWord(state) {
  return Object.prototype.hasOwnProperty.call(WORD, state) ? rs(WORD[state]) : '';
}

/**
 * The "Try {Name} again" row for one agent (pure): null unless the agent couldn't answer. Off under the read-only test
 * (with the reason), while the room's turn runs (chat-core refuses a retry then) and while this agent's retry is on
 * its way.
 */
export function tryAgainRow(member, { readOnly = false, working = false, retrying = [] } = {}) {
  if (!member || member.state !== 'failed') return null;
  const busy = new Set(Array.isArray(retrying) ? retrying : [...(retrying || [])]).has(member.id);
  let reason = '';
  if (readOnly) reason = kit.readOnlyReason();
  else if (working) reason = rs('tryAgainBusy');
  return {
    profile: member.id,
    label: rs('tryAgain', { name: member.label }),
    enabled: !readOnly && !working && !busy,
    busy,
    reason,
  };
}

/** Room details' model (pure). */
export function detailsModel({ room = null, states = null, readOnly = false, retrying = [], canSettings = false } = {}) {
  if (!room) return null;
  const members = memberViews(room, states);
  const working = Boolean(room.working || members.some((member) => member.state === 'answering'));
  const count = members.length;
  return {
    id: room.id,
    name: room.name,
    picture: room.picture || null,
    tileMembers: members.map((member) => ({ picture: member.picture, label: member.title, seed: member.id })),
    subtitle: `${rs('agentCount', { count })} · ${room.sync === 'saved' ? rs('savedInHermes') : rs('notSavedYet')}`,
    saved: room.sync === 'saved',
    working,
    agents: members.map((member) => {
      const word = stateWord(member.state);
      return {
        ...member,
        word,
        ariaLabel: word ? rs('agentRowAria', { name: member.label, state: word }) : member.label,
        tryAgain: tryAgainRow(member, { readOnly, working, retrying }),
      };
    }),
    threads: threadList(room).items,
    canSettings: Boolean(canSettings),
    readOnly: Boolean(readOnly),
  };
}

/** An agent row's menu (pure): Open direct chat · Customise… (each only when its hook is there). */
export function agentMenuItems(agent, { canDirect = false, canCustomise = false } = {}) {
  if (!agent) return [];
  const items = [];
  if (canDirect) items.push({ id: 'direct', title: rs('agentMenuOpen') });
  if (canCustomise) items.push({ id: 'customise', title: rs('agentMenuCustomise') });
  return items;
}

// ---------------------------------------------------------------------------------------------------------------
// Panel (DOM, Capiz only)

const panel = {
  slot: null,
  open: false,
  model: null,
  signature: '',
  returnFocus: null,
  retrying: new Set(),
  menuOpen: false,
};

function changed() {
  try { globalThis.dispatchEvent(new CustomEvent('hs:room-details-changed', { detail: { open: panel.open } })); } catch { /* advisory */ }
}

function signatureOf(model) {
  try { return JSON.stringify([model.id, model.name, model.subtitle, model.picture?.src?.length || 0, model.agents.map((a) => [a.id, a.label, a.word, a.picture?.kind, a.picture?.src?.length || 0, a.tryAgain]), model.threads, model.canSettings]); } catch { return String(Math.random()); }
}

function focusKeyOf(node) {
  return node instanceof Element ? node.closest('[data-focus-key]')?.dataset.focusKey || '' : '';
}

function agentRow(agent) {
  const avatar = kit.agentAvatar({ picture: agent.picture, size: 28, state: agent.avatarState, label: agent.label, seed: agent.id });
  avatar.el.removeAttribute('role');
  avatar.el.removeAttribute('aria-label');
  avatar.el.setAttribute('aria-hidden', 'true');
  const row = kit.h('button', {
    class: ['hs-rd-agent', agent.state && `is-${agent.state}`],
    type: 'button',
    dataset: { profile: agent.id, focusKey: `agent:${agent.id}`, act: 'agent' },
    attrs: { 'aria-haspopup': 'menu', 'aria-label': agent.ariaLabel, title: rs('agentRowMenu', { name: agent.label }) },
  }, kit.h('span', { class: 'hs-rd-agent-av' }, avatar.el, agent.state === 'failed' ? kit.h('span', { class: 'hs-room-fail-dot', attrs: { 'aria-hidden': 'true' } }) : null),
  kit.h('span', { class: 'hs-rd-agent-name', text: agent.label, attrs: { dir: 'auto' } }),
  agent.word ? kit.h('span', { class: 'hs-rd-agent-state', text: agent.word, attrs: { 'aria-hidden': 'true' } }) : null);
  const items = [row];
  if (agent.tryAgain) {
    const retryButton = kit.button({
      label: agent.tryAgain.label,
      kind: 'secondary',
      size: 'small',
      busy: agent.tryAgain.busy,
      disabled: !agent.tryAgain.enabled && !agent.tryAgain.busy,
      disabledReason: agent.tryAgain.reason,
      className: 'hs-rd-retry',
      onClick: () => { void retryAgent(agent.id, agent.label); },
    });
    retryButton.el.dataset.focusKey = `retry:${agent.id}`;
    items.push(kit.h('div', { class: 'hs-rd-retry-row' }, retryButton.el));
  }
  return kit.h('li', { class: 'hs-rd-agent-item' }, ...items);
}

function threadRow(thread, roomName) {
  return kit.h('li', null, kit.h('button', {
    class: ['hs-rd-thread', thread.current && 'is-current'],
    type: 'button',
    dataset: { thread: thread.id, focusKey: `thread:${thread.id}`, act: 'thread' },
    attrs: { 'aria-current': thread.current ? 'true' : null, 'aria-label': thread.unread ? `${thread.title}, ${rs('threadUnread', { count: thread.unread })}` : thread.title },
    title: roomName ? `${thread.title} · ${roomName}` : thread.title,
  }, kit.icon('thread', { size: 12 }), kit.h('span', { class: 'hs-rd-thread-name', text: thread.title, attrs: { dir: 'auto' } }),
  thread.unread ? kit.h('span', { class: 'hs-rd-thread-count', text: String(thread.unread), attrs: { 'aria-hidden': 'true' } }) : null));
}

function buildPanel(model) {
  const titleId = 'hsRoomDetailsTitle';
  const back = kit.h('button', { class: 'hs-rd-back', type: 'button', dataset: { act: 'close', focusKey: 'back' } }, kit.icon('chevron-left', { size: 12 }), kit.h('span', { text: rs('back') }));
  const close = kit.h('button', { class: 'hs-rd-close', type: 'button', dataset: { act: 'close', focusKey: 'close' }, attrs: { 'aria-label': rs('close') }, title: rs('close') }, kit.icon('close', { size: 11 }));
  const head = kit.h('div', { class: 'hs-rd-head' }, back, kit.h('h2', { class: 'hs-rd-title', id: titleId, text: rs('detailsTitle') }), close);
  const tile = kit.roomTile({ members: model.tileMembers, picture: model.picture, size: 44, label: model.name });
  tile.el.setAttribute('aria-hidden', 'true');
  tile.el.removeAttribute('role');
  tile.el.removeAttribute('aria-label');
  const identity = kit.h('div', { class: 'hs-rd-room' }, tile.el, kit.h('div', { class: 'hs-rd-room-text' },
    kit.h('div', { class: 'hs-rd-room-name', text: model.name, attrs: { dir: 'auto' } }),
    kit.h('div', { class: ['hs-rd-room-sub', !model.saved && 'is-notsaved'], text: model.subtitle })));
  const agentsHeading = kit.h('h3', { class: 'hs-rd-heading', id: 'hsRoomDetailsAgents', text: rs('agentsHeading') });
  const agents = kit.h('ul', { class: 'hs-rd-agents', attrs: { 'aria-labelledby': 'hsRoomDetailsAgents' } }, ...model.agents.map(agentRow));
  const note = kit.h('p', { class: 'hs-rd-note' }, kit.h('span', { text: rs('modelNote') }), ' ',
    kit.h('button', { class: 'hs-rd-link', type: 'button', dataset: { act: 'agents-page', focusKey: 'agents-page' }, attrs: { 'aria-label': rs('agentsLinkAria') } },
      kit.h('span', { text: rs('agentsLink') }), kit.icon('chevron-right', { size: 10 })));
  const threadsHeading = kit.h('h3', { class: 'hs-rd-heading', id: 'hsRoomDetailsThreads', text: rs('threadsHeading') });
  const threads = kit.h('ul', { class: 'hs-rd-threads', attrs: { 'aria-labelledby': 'hsRoomDetailsThreads' } }, ...model.threads.map((thread) => threadRow(thread, model.name)));
  const settings = model.canSettings
    ? kit.h('button', { class: 'hs-rd-settings hs-k-btn is-secondary is-regular', type: 'button', dataset: { act: 'settings', focusKey: 'settings' } }, kit.h('span', { class: 'hs-k-btn-label', text: rs('settingsButton') }))
    : null;
  const body = kit.h('div', { class: 'hs-rd-body' }, identity,
    kit.h('section', { class: 'hs-rd-section' }, agentsHeading, agents, note),
    kit.h('section', { class: 'hs-rd-section' }, threadsHeading, threads),
    settings);
  return kit.h('aside', {
    class: 'hs-room-details hs-ui',
    role: 'complementary',
    dataset: { room: model.id },
    attrs: { 'aria-label': rs('detailsRegion', { room: model.name }) },
  }, head, body);
}

function render(snap) {
  if (!panel.slot) return;
  if (!panel.open) return;
  const room = directChatsOn() ? snap?.room || null : null;
  if (!room) { closePanel({ restoreFocus: false }); return; }
  const model = detailsModel({
    room,
    states: snap.states,
    readOnly: isReadOnly(),
    retrying: panel.retrying,
    canSettings: hasTeamHook('openRoomSettings'),
  });
  panel.model = model;
  const signature = signatureOf(model);
  if (signature === panel.signature && panel.slot.firstElementChild) return;
  panel.signature = signature;
  const focusKey = panel.slot.contains(globalThis.document.activeElement) ? focusKeyOf(globalThis.document.activeElement) : '';
  const scrollTop = panel.slot.querySelector('.hs-rd-body')?.scrollTop || 0;
  panel.slot.replaceChildren(buildPanel(model));
  const body = panel.slot.querySelector('.hs-rd-body');
  if (body) body.scrollTop = scrollTop;
  if (focusKey) panel.slot.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true });
}

function focusFirst() {
  if (!panel.open || !panel.slot) return;
  const overlay = panel.slot.dataset.mode === 'overlay';
  const target = panel.slot.querySelector(overlay ? '.hs-rd-back' : '.hs-rd-close');
  target?.focus({ preventScroll: true });
}

function openPanel({ focus = true } = {}) {
  const snap = currentRoomState();
  if (!panel.slot || !snap?.room) return false;
  if (!panel.open) {
    const active = globalThis.document.activeElement;
    panel.returnFocus = active instanceof HTMLElement && !panel.slot.contains(active) ? active : null;
  }
  panel.open = true;
  panel.signature = '';
  render(snap);
  panel.slot.hidden = false;
  changed();
  // native/layout.mjs decides docked or overlay from the slot's children (a MutationObserver): focus after it did.
  if (focus) setTimeout(focusFirst, 40);
  return true;
}

function closePanel({ restoreFocus = true } = {}) {
  if (!panel.slot) return false;
  const wasOpen = panel.open;
  const hadFocus = panel.slot.contains(globalThis.document.activeElement);
  panel.open = false;
  panel.model = null;
  panel.signature = '';
  panel.slot.hidden = true;
  panel.slot.replaceChildren();
  if (wasOpen) changed();
  const target = panel.returnFocus;
  panel.returnFocus = null;
  if (restoreFocus && hadFocus) {
    const fallback = globalThis.document.querySelector('#hsChatTopSlot .hs-room-bar-details');
    const next = target?.isConnected ? target : fallback;
    next?.focus?.({ preventScroll: true });
  }
  return wasOpen;
}

/** `__hsTeam.toggleRoomDetails({open?, focus?})` → whether Room details is open afterwards. */
export function toggleRoomDetails(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const want = typeof opts.open === 'boolean' ? opts.open : !panel.open;
  if (!want) { closePanel({ restoreFocus: true }); return false; }
  if (!directChatsOn() || !currentRoomState()?.room) return false;
  if (panel.open) { if (opts.focus) focusFirst(); return true; }
  return openPanel({ focus: opts.focus !== false });
}

async function retryAgent(profile, label) {
  const model = panel.model;
  if (!model || panel.retrying.has(profile) || isReadOnly()) return;
  const row = model.agents.find((agent) => agent.id === profile)?.tryAgain;
  if (!row?.enabled) return;
  // A script or timer can't retry an agent: one real click or Return inside Room details per retry.
  if (!takeIntent(panel.slot)) return;
  panel.retrying.add(profile);
  render(currentRoomState());
  const { called, result } = callHook('retryRoomAgent', model.id, profile);
  let ok = false;
  if (called) {
    try { ok = (await result) === true; } catch { ok = false; }
  }
  panel.retrying.delete(profile);
  if (!ok) showToast({ kind: 'warning', title: rs('tryAgainFailed', { name: label }) });
  panel.signature = '';
  scheduleRoomRefresh(60);
}

async function showAgentMenu(profile, anchor) {
  const model = panel.model;
  const agent = model?.agents.find((entry) => entry.id === profile);
  if (!agent || panel.menuOpen) return;
  const items = agentMenuItems(agent, {
    canDirect: typeof appHooks()?.openDirectChat === 'function',
    canCustomise: hasTeamHook('openAgentCard'),
  });
  if (!items.length) return;
  panel.menuOpen = true;
  let choice = null;
  try { choice = await kit.showMenu(items, anchor); } finally { panel.menuOpen = false; }
  if (choice === 'direct') callHook('openDirectChat', profile);
  else if (choice === 'customise') teamHooks()?.openAgentCard?.(profile);
}

function onClick(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-act]') : null;
  if (!target || !panel.model) return;
  const act = target.dataset.act;
  if (act === 'close') closePanel({ restoreFocus: true });
  else if (act === 'agent') void showAgentMenu(target.dataset.profile, target);
  else if (act === 'thread') { callHook('openRoom', panel.model.id, { thread: target.dataset.thread }); scheduleRoomRefresh(200); }
  else if (act === 'agents-page') goToPage('agents');
  else if (act === 'settings') teamHooks()?.openRoomSettings?.(panel.model.id);
}

function onContextMenu(event) {
  const row = event.target instanceof Element ? event.target.closest('.hs-rd-agent') : null;
  if (!row) return;
  event.preventDefault();
  event.stopPropagation();
  void showAgentMenu(row.dataset.profile, event.clientX || event.clientY ? event : row);
}

function onKeyDown(event) {
  if (!panel.open || event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closePanel({ restoreFocus: true });
    return;
  }
  const row = event.target instanceof Element ? event.target.closest('.hs-rd-agent') : null;
  if (row && ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu')) {
    event.preventDefault();
    void showAgentMenu(row.dataset.profile, row);
    return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.repeat) event.preventDefault();
}

/** Harness/debug snapshot (dev builds only). */
function roomDetailsState() {
  const model = panel.model;
  return {
    open: panel.open,
    mode: panel.slot?.dataset.mode || '',
    id: model?.id || '',
    subtitle: model?.subtitle || '',
    agents: (model?.agents || []).map((a) => ({ id: a.id, word: a.word, tryAgain: a.tryAgain ? { enabled: a.tryAgain.enabled, busy: a.tryAgain.busy } : null })),
    threads: (model?.threads || []).map((t) => ({ id: t.id, current: t.current })),
    canSettings: Boolean(model?.canSettings),
  };
}

function install() {
  const slot = globalThis.document.getElementById('hsChatInspectorSlot');
  if (!slot || panel.slot) return false;
  panel.slot = slot;
  ensureStyles('../kit.css', './rooms.css');
  slot.addEventListener('click', onClick);
  slot.addEventListener('contextmenu', onContextMenu);
  slot.addEventListener('keydown', onKeyDown);
  onRoomState(render);
  installRoomState();
  registerTeam('toggleRoomDetails', (options) => toggleRoomDetails(options));
  registerTeam('roomDetailsOpen', () => panel.open);
  if (globalThis.__HS_BOOT?.dev === true) registerTeam('roomDetailsState', roomDetailsState);
  // Chat › Room Details (⌃⌘I). Not behind a modal dialog (a sheet, Settings, a chat-core dialog).
  onStudioCommand('toggle-room-details', () => {
    if (modalDialogOpen()) return;
    toggleRoomDetails({ focus: true });
  });
  return true;
}

if (IS_CAPIZ && globalThis.document) {
  try {
    if (!install()) globalThis.addEventListener('hs:layout-ready', () => install(), { once: true });
  } catch (error) {
    console.warn('Capiz: Room details could not start', error?.message);
  }
}
