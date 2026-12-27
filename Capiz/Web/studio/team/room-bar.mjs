// Capiz, Stage 3 (R1 s3-rooms): the room bar (DESIGN-3 §5.6, §5.10-5.12), slot #hsChatTopSlot, and the room
// state the room surfaces share (room-details.mjs and room-sheets.mjs import it).
//
// A 44 px bar at the top of the chat column while a room is open: the room's tile and name, its agents as one button
// (20 px pictures with a working ring or a "couldn't answer" dot; the button opens Room details), "Thread: {thread} ▾"
// (a native menu of the threads plus "New thread"), [Details] (Room details on or off, ⌃⌘I) and [⋯] (Room settings… ·
// New thread · Stop the room). Transparent at rest; blur and a hairline once the transcript scrolls under it
// (html.hs-scrolled, set by native/layout.mjs).
//
// Data: chat-core's `__hsApp.getTeam()` (DESIGN-3 §11.1) and its events. The open room is the getTeam room with
// `state.open`. Per-agent states (answering, passed, idle, couldn't answer) come from the optional field
// `rooms[].state.members` ([{profile, state}] or {profile: state}; chat-core presence words are accepted), which the
// chat-core unit provides; without it the bar shows the room-level "Working" and no per-agent marks. Actions go through
// chat-core hooks only (`openRoom`, `stopRoom`); this module makes no Hermes call itself.
//
// Rules: every name is text (kit.h `text`), cleaned by the team normaliser (shelf.mjs → lib/team-model.mjs
// stripInvisibles); pictures are kit records (data:/blob: only). Writes started from a button need a real input in the
// last 1.5 s (`recentIntent`): `event.isTrusted` pointer or key input only, so a script, a timer or a gateway event
// (evaluateJavaScript counts as a gesture for navigator.userActivation, MERGE §0.7) can't start one. A choice from a
// native menu counts as input (native marks UserIntent on a menu pick).

import * as kit from '../kit.mjs';
import { pageStrings } from '../i18n.mjs';
import { IS_CAPIZ } from '../../lib/studio-native.mjs';
import { PROFILE_ID_RE } from '../../lib/team-model.mjs';
import ROOM_STRINGS from './strings-rooms.mjs';
import {
  callHook, normaliseTeam, teamHooks, hasTeamHook, ensureStyles, loadDirectChatsFlag, onDirectChatsFlag,
  isReadOnly, registerTeam, showToast,
} from './shelf.mjs';

/** Room copy (keys studio.rooms.*). Named `rs` so the Stage 2 strings scan (page tables only) leaves it alone. */
export const rs = pageStrings('rooms', ROOM_STRINGS);

// ---------------------------------------------------------------------------------------------------------------
// Shared (pure): per-agent states, the open room, the bar's model

const STATE_OF = Object.freeze({
  answering: 'answering', queued: 'answering', working: 'answering', typing: 'answering', tool: 'answering', running: 'answering',
  passed: 'passed', pass: 'passed',
  failed: 'failed',
  replied: 'idle', done: 'idle', idle: 'idle',
});
export const MEMBER_STATE_MAX = 16;
const ROOM_PICTURE_MAX = 24_000;
const ROOM_PICTURE_RE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** One agent's state word from chat-core (its presence words or ours) → 'answering'|'passed'|'idle'|'failed'|''. */
export function memberStateOf(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase().slice(0, 20) : '';
  return Object.prototype.hasOwnProperty.call(STATE_OF, key) ? STATE_OF[key] : '';
}

/**
 * The per-agent states of one raw getTeam() room → Map(profile → state), or null when chat-core gives none.
 * Accepts `state.members` (or `memberStates`) as [{profile|member, state}] or {profile: state}; at most 16 entries,
 * agent ids checked, unknown words dropped.
 */
export function memberStatesOf(rawRoom) {
  if (!rawRoom || typeof rawRoom !== 'object') return null;
  const state = rawRoom.state && typeof rawRoom.state === 'object' ? rawRoom.state : {};
  const source = state.members ?? rawRoom.memberStates;
  if (!source || typeof source !== 'object') return null;
  const pairs = Array.isArray(source)
    ? source.slice(0, MEMBER_STATE_MAX).map((entry) => (entry && typeof entry === 'object' ? [entry.profile ?? entry.member, entry.state] : [null, null]))
    : Object.keys(source).slice(0, MEMBER_STATE_MAX).map((key) => [key, source[key]]);
  const out = new Map();
  for (const [profile, value] of pairs) {
    const id = typeof profile === 'string' ? profile.trim() : '';
    if (!PROFILE_ID_RE.test(id) || out.has(id)) continue;
    const word = memberStateOf(value);
    if (word) out.set(id, word);
  }
  return out;
}

/** A room picture as chat-core keeps it (a raster data URL ≤ 24,000 characters, or {src}) → {src} or null. */
export function roomPictureOf(value) {
  const src = typeof value === 'string' ? value : (value && typeof value === 'object' && typeof value.src === 'string' ? value.src : '');
  const text = src.trim();
  return text && text.length <= ROOM_PICTURE_MAX && ROOM_PICTURE_RE.test(text) ? { src: text } : null;
}

/** Whether a data URL is one chat-core keeps as a room picture (lib/bot-mode cleanRoomPicture's rule). */
export function isRoomPicture(text) {
  return roomPictureOf(text) !== null;
}

/**
 * getTeam()'s answer → { team, room, rawRoom, states } for the open room (room null when none is open). `room` is the
 * shelf normaliser's view plus `picture` read from chat-core's string form.
 */
export function roomSnapshot(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const team = normaliseTeam(value);
  const open = team.rooms.find((room) => room.open) || null;
  if (!open) return { team, room: null, rawRoom: null, states: null };
  const rawRoom = (Array.isArray(value.rooms) ? value.rooms.slice(0, 200) : [])
    .find((entry) => entry && typeof entry === 'object' && entry.id === open.id) || null;
  const room = { ...open, picture: open.picture || roomPictureOf(rawRoom?.picture) };
  return { team, room, rawRoom, states: memberStatesOf(rawRoom) };
}

/** The room's agents with their state: [{id, title, label, picture, state, avatarState}]. */
export function memberViews(room, states = null) {
  if (!room) return [];
  return room.memberViews.map((member) => {
    const state = states instanceof Map ? (states.get(member.id) || 'idle') : '';
    return {
      id: member.id,
      title: member.title,
      label: member.label || member.title,
      picture: member.picture,
      state,
      avatarState: state === 'answering' ? 'working' : 'idle',
    };
  });
}

/** The agents button's accessible name: "Agents: Bumble answering, Desk, Juniper, Atlas couldn't answer". */
export function stackLabel(members = []) {
  const parts = members.map((member) => {
    if (member.state === 'answering') return rs('memberAnswering', { name: member.label });
    if (member.state === 'failed') return rs('memberFailed', { name: member.label });
    return member.label; // passed and idle read as the name alone (DESIGN-3 5.6); Room details says Passed
  });
  return rs('agentsButton', { list: parts.join(', ') });
}

/** The room's threads, main first: { current: {id, title}, items: [{id, title, current, unread}] }. */
export function threadList(room) {
  const threads = room?.threads || [];
  const main = threads.find((thread) => thread.id === 'main');
  const rest = threads.filter((thread) => thread.id !== 'main');
  const anyCurrent = threads.some((thread) => thread.current);
  const items = [
    { id: 'main', title: main?.title && main.title !== 'main' ? main.title : rs('mainThread'), current: main ? (main.current || !anyCurrent) : !anyCurrent, unread: main?.unread || 0 },
    ...rest.map((thread) => ({ id: thread.id, title: thread.title || thread.id, current: thread.current, unread: thread.unread || 0 })),
  ];
  const current = items.find((item) => item.current) || items[0];
  return { current: { id: current.id, title: current.title }, items };
}

/** The bar's model (pure). */
export function roomBarModel({ room = null, states = null, readOnly = false, detailsOpen = false, canSettings = false } = {}) {
  if (!room) return null;
  const members = memberViews(room, states);
  const answering = members.some((member) => member.state === 'answering');
  const working = Boolean(room.working || answering);
  const threads = threadList(room);
  return {
    id: room.id,
    name: room.name,
    picture: room.picture || null,
    tileMembers: members.map((member) => ({ picture: member.picture, label: member.title, seed: member.id })),
    members,
    hasStates: states instanceof Map,
    stackLabel: stackLabel(members),
    working,
    // Without per-agent states the room-level "Working" stands in (no per-agent marks are invented).
    showWorking: working && !(states instanceof Map),
    thread: threads.current,
    threads: threads.items,
    detailsOpen: Boolean(detailsOpen),
    canSettings: Boolean(canSettings),
    canStop: working && !readOnly,
    stopReason: readOnly ? kit.readOnlyReason() : (working ? '' : rs('stopIdle')),
    readOnly: Boolean(readOnly),
  };
}

const THREAD_ITEM = 'thread:';

/** "Thread:" menu items: each thread (✓ the current one), then New thread. */
export function threadMenuItems(model) {
  if (!model) return [];
  return [
    ...model.threads.map((thread) => ({ id: `${THREAD_ITEM}${thread.id}`, title: thread.title, checked: thread.current })),
    { separator: true },
    { id: 'new-thread', title: rs('newThread') },
  ];
}

/** [⋯] menu items: Room settings… (when the sheet module is loaded) · New thread · — · Stop the room. */
export function moreMenuItems(model) {
  if (!model) return [];
  const items = [];
  if (model.canSettings) items.push({ id: 'settings', title: rs('menuSettings') });
  items.push({ id: 'new-thread', title: rs('menuNewThread') });
  items.push({ separator: true });
  items.push({ id: 'stop', title: rs('menuStop'), enabled: model.canStop, disabledReason: model.canStop ? '' : model.stopReason });
  return items;
}

/** A menu choice of the "Thread:" menu → {thread} | {newThread:true} | null. */
export function threadChoice(choice) {
  if (choice === 'new-thread') return { newThread: true };
  if (typeof choice === 'string' && choice.startsWith(THREAD_ITEM)) {
    const id = choice.slice(THREAD_ITEM.length);
    return /^[\x21-\x7e]{1,200}$/.test(id) ? { thread: id } : null;
  }
  return null;
}

/** openRoom options for a new thread: both spellings (`thread:'new'` T1, `newThread:true` agreed for L-1). */
export function newThreadOptions() {
  return { thread: 'new', newThread: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Real input (shared): writes started from a button need a trusted pointer or key input in the last 1.5 s

export const INTENT_WINDOW_MS = 1500;
const intent = { at: -Infinity, target: null, installed: false };

function nowMs() {
  try { return globalThis.performance?.now?.() ?? Date.now(); } catch { return Date.now(); }
}

function isTypingTarget(target) {
  return Boolean(target && typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

/**
 * Stamp a real input. Only `isTrusted` events count: a primary-button pointerup or click, Return, or Space outside a
 * text field (Space there is typing). Auto-repeat never counts. → whether it was stamped.
 */
export function noteTrustedInput(event, at = nowMs()) {
  if (!event || event.isTrusted !== true) return false;
  const type = event.type;
  if (type === 'pointerup' || type === 'click') {
    if (typeof event.button === 'number' && event.button !== 0) return false;
  } else if (type === 'keydown') {
    if (event.repeat) return false;
    if (event.key === ' ' || event.key === 'Spacebar') {
      if (isTypingTarget(event.target)) return false;
    } else if (event.key !== 'Enter') {
      return false;
    }
  } else {
    return false;
  }
  intent.at = at;
  intent.target = event.target && typeof event.target === 'object' ? event.target : null;
  return true;
}

/**
 * Whether a real input happened in the last `ms`, and (with `scope`) landed inside that element: a Return typed in the
 * composer can't stand in for a click on Try again, a key in one sheet can't confirm another.
 */
export function recentIntent(ms = INTENT_WINDOW_MS, at = nowMs(), scope = null) {
  if (!(at - intent.at >= 0 && at - intent.at <= ms)) return false;
  if (!scope) return true;
  try { return Boolean(intent.target && typeof scope.contains === 'function' && scope.contains(intent.target)); } catch { return false; }
}

/** Forget the last input (tests; and after a write used it, so one input starts one write). */
export function clearIntent() {
  intent.at = -Infinity;
  intent.target = null;
}

/** Take the last input for one write (inside `scope` when given): true when it was recent (and it is used up). */
export function takeIntent(scope = null, ms = INTENT_WINDOW_MS) {
  if (!recentIntent(ms, nowMs(), scope)) return false;
  clearIntent();
  return true;
}

function installIntentWatch() {
  if (intent.installed || !globalThis.addEventListener) return;
  intent.installed = true;
  const note = (event) => { noteTrustedInput(event); };
  for (const type of ['pointerup', 'click', 'keydown']) globalThis.addEventListener(type, note, { capture: true, passive: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Shared room state (DOM side): one reader for the bar, Room details and the sheets

const store = {
  snap: null,
  enabled: false,
  seq: 0,
  timer: 0,
  poll: 0,
  listeners: new Set(),
  installed: false,
};
const POLL_MS = 1000;

/** The last snapshot (or null). */
export function currentRoomState() {
  return store.enabled ? store.snap : null;
}

/** Call fn(snapshot) now (when there is one) and after every refresh. → unsubscribe. */
export function onRoomState(fn) {
  if (typeof fn !== 'function') return () => {};
  store.listeners.add(fn);
  if (store.snap) { try { fn(currentRoomState()); } catch { /* a listener never breaks the reader */ } }
  return () => store.listeners.delete(fn);
}

function publish() {
  const snap = currentRoomState();
  for (const fn of [...store.listeners]) {
    try { fn(snap); } catch (error) { console.warn('Capiz rooms: a room view failed to update', error?.message); }
  }
}

/** Re-read getTeam() (a local call into chat-core; no Hermes request) and tell the room views. */
export async function refreshRoomState() {
  const seq = (store.seq += 1);
  const { called, result } = callHook('getTeam');
  let raw = null;
  if (called) {
    try { raw = result && typeof result.then === 'function' ? await result : result; } catch { raw = null; }
  }
  if (seq !== store.seq) return currentRoomState();
  store.snap = raw && typeof raw === 'object' ? roomSnapshot(raw) : { team: normaliseTeam({}), room: null, rawRoom: null, states: null };
  publish();
  schedulePoll();
  return currentRoomState();
}

// While a room's turn runs, read again every second (as chat-core's own groups.state poll does), so rings and the
// per-agent states follow even when no event says so. Stops as soon as nobody answers.
function schedulePoll() {
  clearTimeout(store.poll);
  store.poll = 0;
  const snap = currentRoomState();
  if (!snap?.room) return;
  const answering = snap.states instanceof Map && [...snap.states.values()].includes('answering');
  if (!snap.room.working && !answering) return;
  store.poll = setTimeout(() => { store.poll = 0; void refreshRoomState(); }, POLL_MS);
}

/** Coalesced refresh (events arrive in bursts). */
export function scheduleRoomRefresh(delay = 40) {
  if (store.timer) return;
  store.timer = setTimeout(() => { store.timer = 0; void refreshRoomState(); }, delay);
}

/** Start the shared reader once (the first room module to load calls it). */
export function installRoomState() {
  if (store.installed || !IS_CAPIZ || !globalThis.document) return;
  store.installed = true;
  installIntentWatch();
  for (const name of ['hs:team-changed', 'hs:session-changed', 'hs:run-state', 'hs:sessions-updated', 'hs:ready', 'hs:gateway-rediscovered', 'hs:readonly-preview', 'hs:botmode-changed']) {
    globalThis.addEventListener(name, () => scheduleRoomRefresh());
  }
  onDirectChatsFlag((on) => { store.enabled = on; publish(); });
  void loadDirectChatsFlag().then((on) => { store.enabled = on; return refreshRoomState(); });
}

/** Room details' toggle, through its registry entry (room-details.mjs registers it). */
export function toggleDetails(options) {
  const fn = teamHooks()?.toggleRoomDetails;
  if (typeof fn !== 'function') return false;
  try { return fn(options); } catch { return false; }
}

/** Room details' open state as the registry reports it. */
function detailsOpen() {
  try { return teamHooks()?.roomDetailsOpen?.() === true; } catch { return false; }
}

// ---------------------------------------------------------------------------------------------------------------
// The bar (DOM, Capiz only)

const bar = { slot: null, model: null, signature: '', el: null, menuOpen: false };

function memberAvatar(member) {
  const avatar = kit.agentAvatar({ picture: member.picture, size: 20, state: member.avatarState, label: member.label, seed: member.id });
  avatar.el.removeAttribute('role');
  avatar.el.removeAttribute('aria-label');
  avatar.el.setAttribute('aria-hidden', 'true');
  return kit.h('span', {
    class: ['hs-room-bar-member', member.state && `is-${member.state}`],
    dataset: { profile: member.id, state: member.state || 'unknown' },
  }, avatar.el, member.state === 'failed' ? kit.h('span', { class: 'hs-room-fail-dot', attrs: { 'aria-hidden': 'true' } }) : null);
}

function barSignature(model) {
  try { return JSON.stringify([model.id, model.name, model.picture?.src?.length || 0, model.members.map((m) => [m.id, m.label, m.state, m.picture?.src?.length || 0, m.picture?.kind]), model.thread, model.threads.length, model.showWorking, model.detailsOpen, model.canSettings, model.readOnly]); } catch { return String(Math.random()); }
}

function buildBar(model) {
  const tile = kit.roomTile({ members: model.tileMembers, picture: model.picture, size: 24, label: model.name });
  tile.el.setAttribute('aria-hidden', 'true');
  tile.el.removeAttribute('role');
  tile.el.removeAttribute('aria-label');
  const identity = kit.h('span', { class: 'hs-room-bar-id' }, tile.el,
    kit.h('span', { class: 'hs-room-bar-name', text: model.name, attrs: { dir: 'auto' }, title: model.name }),
    model.showWorking ? kit.h('span', { class: 'hs-room-bar-capsule', text: rs('roomWorking') }) : null);
  const agents = kit.h('button', {
    class: 'hs-room-bar-agents hs-room-bar-btn',
    type: 'button',
    dataset: { act: 'agents' },
    attrs: { 'aria-label': model.stackLabel, title: model.stackLabel, 'aria-haspopup': 'dialog' },
  }, ...model.members.slice(0, 6).map(memberAvatar),
  model.members.length > 6 ? kit.h('span', { class: 'hs-room-bar-more-count', text: `+${model.members.length - 6}`, attrs: { 'aria-hidden': 'true' } }) : null);
  const thread = kit.h('button', {
    class: 'hs-room-bar-thread hs-room-bar-btn',
    type: 'button',
    dataset: { act: 'thread' },
    attrs: { 'aria-haspopup': 'menu', 'aria-label': rs('threadButtonAria', { thread: model.thread.title }) },
  }, kit.icon('thread', { size: 13 }),
  kit.h('span', { class: 'hs-room-bar-thread-text', text: rs('threadButton', { thread: model.thread.title }), attrs: { dir: 'auto' } }),
  kit.icon('chevron-down', { size: 10 }));
  const details = kit.h('button', {
    class: ['hs-room-bar-details', 'hs-room-bar-btn', model.detailsOpen && 'is-on'],
    type: 'button',
    dataset: { act: 'details' },
    attrs: { 'aria-pressed': String(model.detailsOpen), 'aria-keyshortcuts': 'Control+Meta+I', 'aria-controls': 'hsChatInspectorSlot' },
    title: `${rs('details')} (${rs('detailsShortcut')})`,
  }, kit.icon('info', { size: 13 }), kit.h('span', { text: rs('details') }));
  const more = kit.h('button', {
    class: 'hs-room-bar-more hs-room-bar-btn',
    type: 'button',
    dataset: { act: 'more' },
    attrs: { 'aria-haspopup': 'menu', 'aria-label': rs('more') },
    title: rs('more'),
  }, kit.icon('more', { size: 14 }));
  const node = kit.h('div', {
    class: 'hs-room-bar',
    role: 'toolbar',
    dataset: { room: model.id },
    attrs: { 'aria-label': rs('barLabel', { room: model.name }), 'aria-orientation': 'horizontal' },
  }, identity, agents, thread, kit.h('span', { class: 'hs-room-bar-spacer' }), details, more);
  return node;
}

function barButtons() {
  return bar.el ? [...bar.el.querySelectorAll('.hs-room-bar-btn')] : [];
}

/** One Tab stop for the toolbar (roving tabindex); the last focused button keeps it. */
function syncRoving(focusAct = '') {
  const buttons = barButtons();
  if (!buttons.length) return;
  const keep = buttons.find((button) => button.dataset.act === focusAct) || buttons.find((button) => button.tabIndex === 0) || buttons[0];
  for (const button of buttons) button.tabIndex = button === keep ? 0 : -1;
}

function renderBar(snap) {
  if (!bar.slot) return;
  const room = snap?.room || null;
  const model = roomBarModel({
    room,
    states: snap?.states || null,
    readOnly: isReadOnly(),
    detailsOpen: detailsOpen(),
    canSettings: hasTeamHook('openRoomSettings'),
  });
  bar.model = model;
  if (!model) {
    bar.signature = '';
    bar.el = null;
    bar.slot.replaceChildren();
    bar.slot.hidden = true;
    return;
  }
  const signature = barSignature(model);
  if (signature === bar.signature && bar.el?.isConnected) return;
  bar.signature = signature;
  const focused = bar.slot.contains(globalThis.document.activeElement) ? globalThis.document.activeElement?.dataset?.act || '' : '';
  const roving = bar.el ? (barButtons().find((button) => button.tabIndex === 0)?.dataset.act || '') : '';
  bar.el = buildBar(model);
  bar.slot.replaceChildren(bar.el);
  bar.slot.hidden = false;
  syncRoving(focused || roving);
  if (focused) bar.el.querySelector(`[data-act="${focused}"]`)?.focus({ preventScroll: true });
}

async function openThreadMenu(anchor) {
  const model = bar.model;
  if (!model || bar.menuOpen) return;
  bar.menuOpen = true;
  let choice = null;
  try { choice = await kit.showMenu(threadMenuItems(model), anchor); } finally { bar.menuOpen = false; }
  const picked = threadChoice(choice);
  if (!picked) return;
  const options = picked.newThread ? newThreadOptions() : { thread: picked.thread };
  callHook('openRoom', model.id, options);
  scheduleRoomRefresh(200);
}

async function stopRoom(id) {
  const { called, result } = callHook('stopRoom', id);
  if (!called) return;
  let ok = false;
  try { ok = (await result) === true; } catch { ok = false; }
  if (!ok) showToast({ kind: 'warning', title: rs('stopFailed') });
  scheduleRoomRefresh(100);
}

async function openMoreMenu(anchor) {
  const model = bar.model;
  if (!model || bar.menuOpen) return;
  bar.menuOpen = true;
  let choice = null;
  try { choice = await kit.showMenu(moreMenuItems(model), anchor); } finally { bar.menuOpen = false; }
  const current = bar.model;
  if (!choice || !current || current.id !== model.id) return; // the room changed while the menu was open
  if (choice === 'settings') teamHooks()?.openRoomSettings?.(model.id);
  else if (choice === 'new-thread') { callHook('openRoom', model.id, newThreadOptions()); scheduleRoomRefresh(200); }
  // A native menu pick is a real input (native marks UserIntent); the item is enabled only while agents answer and
  // never under the read-only test.
  else if (choice === 'stop' && current.canStop && !isReadOnly()) void stopRoom(model.id);
}

function onBarClick(event) {
  const button = event.target instanceof Element ? event.target.closest('.hs-room-bar-btn') : null;
  if (!button || !bar.model) return;
  for (const other of barButtons()) other.tabIndex = other === button ? 0 : -1;
  const act = button.dataset.act;
  if (act === 'agents') toggleDetails({ open: true, focus: true });
  else if (act === 'details') toggleDetails({ focus: true });
  else if (act === 'thread') void openThreadMenu(button);
  else if (act === 'more') void openMoreMenu(button);
}

function onBarKey(event) {
  const button = event.target instanceof Element ? event.target.closest('.hs-room-bar-btn') : null;
  if (!button || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  const buttons = barButtons();
  const index = buttons.indexOf(button);
  let next = null;
  if (event.key === 'ArrowRight') next = buttons[(index + 1) % buttons.length];
  else if (event.key === 'ArrowLeft') next = buttons[(index - 1 + buttons.length) % buttons.length];
  else if (event.key === 'Home') next = buttons[0];
  else if (event.key === 'End') next = buttons[buttons.length - 1];
  else if ((event.key === 'ArrowDown') && (button.dataset.act === 'thread' || button.dataset.act === 'more')) {
    event.preventDefault();
    button.click();
    return;
  } else if ((event.key === 'Enter' || event.key === ' ') && event.repeat) {
    event.preventDefault();
    return;
  }
  if (!next) return;
  event.preventDefault();
  for (const other of buttons) other.tabIndex = other === next ? 0 : -1;
  next.focus({ preventScroll: true });
}

/** Harness/debug snapshot (dev builds only). */
function roomBarState() {
  const model = bar.model;
  return model ? {
    visible: Boolean(bar.slot && !bar.slot.hidden),
    id: model.id,
    name: model.name,
    members: model.members.map((m) => ({ id: m.id, state: m.state, avatar: m.avatarState })),
    hasStates: model.hasStates,
    working: model.working,
    showWorking: model.showWorking,
    thread: model.thread,
    threads: model.threads.map((t) => t.id),
    detailsOpen: model.detailsOpen,
    canStop: model.canStop,
    label: model.stackLabel,
  } : { visible: false };
}

function install() {
  const slot = globalThis.document.getElementById('hsChatTopSlot');
  if (!slot || bar.slot) return false;
  bar.slot = slot;
  ensureStyles('../kit.css', './rooms.css');
  slot.addEventListener('click', onBarClick);
  slot.addEventListener('keydown', onBarKey);
  onRoomState(renderBar);
  globalThis.addEventListener('hs:room-details-changed', () => renderBar(currentRoomState()));
  installRoomState();
  if (globalThis.__HS_BOOT?.dev === true) registerTeam('roomBarState', roomBarState);
  return true;
}

if (IS_CAPIZ && globalThis.document) {
  try {
    if (!install()) globalThis.addEventListener('hs:layout-ready', () => install(), { once: true });
  } catch (error) {
    console.warn('Capiz: the room bar could not start', error?.message);
  }
}

