// Capiz, Stage 3 (T1 s3-sidebar): the direct chats shelf (DESIGN-3 §5.2, §5.10-5.12), slot #hsShelfSlot.
//
// One row of agent pictures under the page nav. A click opens that agent's direct chat (chat-core
// `__hsApp.openDirectChat`), ⌥-click starts a new regular chat with it (`newChat({profile})`), right-click opens a
// native menu, drag or ⌥⌘←/→ reorders (stored as hs.studio.directChats.order), and the agent's state shows on its
// picture (kit.agentAvatar). The model behind it is chat-core's `__hsApp.getTeam()` and the `hs:team-changed` event:
// this module makes no Hermes calls and no polling of its own (§5.13).
//
// This file also holds the small helpers the sidebar's other team modules share (switcher.mjs, rooms-list.mjs): the
// directChats flag, the team reader and its normaliser, storage of the id lists, the __hsTeam registry, strings.
//
// Rules: every name, description and title is text (textContent through kit.h), cleaned by lib/team-model.mjs
// (stripInvisibles; no hand-written character list). Pictures are kit.agentAvatar records (data:/blob: only). Stored
// lists are validated on every read (parseIdList). Nothing touches the DOM at import time outside Capiz, so the
// pure parts load in node for the tests.

import * as kit from '../kit.mjs';
import { hermes } from '../api.mjs';
import { studioStore } from '../store.mjs';
import { pageStrings } from '../i18n.mjs';
import { relTime } from '../format.mjs';
import TEAM_STRINGS from './strings-sidebar.mjs';
import { pictureSrc } from './identity.mjs';
import {
  PROFILE_ID_RE, cleanDisplayName, clipGraphemes, shownNameOf, descriptionOf, profileIdOf, parseIdList,
  orderAgents, moveInOrder, placeInOrder, shelfLayout, shelfVisible, shelfCompact, shelfSlots, avatarState, stateWords,
  stateLine, lastActiveOf,
} from '../../lib/team-model.mjs';
import { IS_CAPIZ } from '../../lib/studio-native.mjs';
import { countLookalikes } from '../../lib/text-safety.mjs';

/** Team copy (keys studio.team.*). Named `ts` so the Stage 2 strings scan (page tables only) leaves it alone. */
export const ts = pageStrings('team', TEAM_STRINGS);

// ---------------------------------------------------------------------------------------------------------------
// Shared: flag, team reader, storage, registry

export const STORE_KEYS = Object.freeze({
  flag: 'flags.directChats', // hs.studio.flags.directChats
  order: 'directChats.order', // hs.studio.directChats.order
  hidden: 'directChats.hidden', // hs.studio.directChats.hidden
  roomsCollapsed: 'rooms.collapsed', // hs.studio.rooms.collapsed
});
const FLAG_STORAGE_KEY = `hs.studio.${STORE_KEYS.flag}`;

/** The directChats flag (DESIGN-3 §16.2): Capiz only; a stored boolean wins, else on. */
export function directChatsEnabled({ studio = IS_CAPIZ, stored } = {}) {
  if (studio !== true) return false;
  return typeof stored === 'boolean' ? stored : true;
}

const flagState = { stored: undefined, ready: null, listeners: new Set() };

/** Reads the stored flag once and follows changes; resolves the current on/off value. */
export function loadDirectChatsFlag() {
  if (flagState.ready) return flagState.ready;
  try {
    globalThis.chrome?.storage?.onChanged?.addListener?.((changes, area) => {
      if (area && area !== 'local') return;
      if (!changes || !Object.prototype.hasOwnProperty.call(changes, FLAG_STORAGE_KEY)) return;
      const next = changes[FLAG_STORAGE_KEY]?.newValue;
      flagState.stored = typeof next === 'boolean' ? next : undefined;
      for (const fn of [...flagState.listeners]) { try { fn(directChatsEnabled({ stored: flagState.stored })); } catch { /* one listener never breaks another */ } }
    });
  } catch { /* no change events: read once per launch */ }
  flagState.ready = Promise.resolve()
    .then(() => studioStore.get(STORE_KEYS.flag))
    .then((value) => { flagState.stored = typeof value === 'boolean' ? value : undefined; }, () => {})
    .then(() => directChatsEnabled({ stored: flagState.stored }));
  return flagState.ready;
}

/** The flag's current value (after loadDirectChatsFlag settled). */
export function directChatsOn() {
  return directChatsEnabled({ stored: flagState.stored });
}

/** Called with the new on/off value when the stored flag changes. Returns an unsubscribe function. */
export function onDirectChatsFlag(fn) {
  if (typeof fn !== 'function') return () => {};
  flagState.listeners.add(fn);
  return () => flagState.listeners.delete(fn);
}

/** chat-core's window.__hsApp, when present. */
export function appHooks() {
  const hooks = globalThis.__hsApp;
  return hooks && typeof hooks === 'object' ? hooks : null;
}

/** Call an __hsApp hook. → { called, result }. Errors are logged without values. */
export function callHook(name, ...args) {
  const hooks = appHooks();
  const fn = hooks?.[name];
  if (typeof fn !== 'function') return { called: false, result: undefined };
  try {
    const result = fn.apply(hooks, args);
    if (result && typeof result.catch === 'function') result.catch(() => console.warn(`Capiz team: __hsApp.${name} failed`));
    return { called: true, result };
  } catch {
    console.warn(`Capiz team: __hsApp.${name} failed`);
    return { called: false, result: undefined };
  }
}

/** window.__hsTeam (registered by the team modules themselves, DESIGN-3 §11.2). */
export function teamHooks() {
  const hooks = globalThis.__hsTeam;
  return hooks && typeof hooks === 'object' ? hooks : null;
}

export function hasTeamHook(name) {
  return typeof teamHooks()?.[name] === 'function';
}

/**
 * Register one `window.__hsTeam` entry. The registry stays a plain extensible object that every team module adds its
 * own keys to (T1 openSwitcher, T2 openAgentCard, R1 openNewRoom / toggleRoomDetails / openRoomSettings); each key
 * this module adds is read-only once set, and nobody replaces the whole object.
 */
export function registerTeam(key, fn) {
  if (typeof fn !== 'function' || !/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(String(key))) return false;
  let hooks = globalThis.__hsTeam;
  if (!hooks || typeof hooks !== 'object' || !Object.isExtensible(hooks)) {
    hooks = Object.assign({}, hooks && typeof hooks === 'object' ? hooks : {});
    try {
      Object.defineProperty(globalThis, '__hsTeam', { value: hooks, configurable: true, enumerable: false, writable: true });
    } catch {
      return false;
    }
  }
  try {
    Object.defineProperty(hooks, key, { value: fn, enumerable: true, configurable: false, writable: false });
    return true;
  } catch {
    return false; // already registered by another copy
  }
}

/** Modal dialogs: kit sheets and Settings, and chat-core's own (Switch models?, profile switch, bot-mode and group
 * sheets, update, connections, web app …): all `aria-modal="true"`. Mirrored in native/layout.mjs (static row). */
export const MODAL_DIALOG_SELECTOR = '[aria-modal="true"], dialog[open]';
const OWN_SLOTS = '#hsShelfSlot, #hsRoomsSlot, #hsChatTopSlot, #hsChatInspectorSlot';

/**
 * True while a modal dialog is in front (s3-sidebar-sec M-1): shown (no `hidden`, not aria-hidden, drawn) and not one of
 * the sidebar's own slots. The shelf, the rooms list, New chat ▾ and the switcher stay off behind it, just as the mouse
 * can't reach the sidebar there: a chat changed underneath "Switch models?" would get the model meant for another chat.
 */
export function modalDialogOpen(root = globalThis.document) {
  if (!root || typeof root.querySelectorAll !== 'function') return false;
  for (const node of root.querySelectorAll(MODAL_DIALOG_SELECTOR)) {
    if (!node || node.hidden || node.getAttribute?.('aria-hidden') === 'true') continue;
    if (node.closest?.(OWN_SLOTS)) continue;
    if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) continue;
    return true;
  }
  return false;
}

/** Whether the read-only test is on (the guard, or the harness preview). */
export function isReadOnly() {
  try { return hermes.readOnly === true; } catch { return globalThis.__HS_BOOT?.readOnly === true; }
}

/** Open a page through the shell router's documented command (DESIGN-3 §11.2; HOOKS S2.3). */
export function goToPage(page, params = {}) {
  try {
    return Boolean(globalThis.Capiz?.command?.('open-page', { page: String(page), params: params && typeof params === 'object' ? params : {} }));
  } catch {
    return false;
  }
}

/** A toast through chat-core (one toast layer), else the kit's. */
export function showToast(options) {
  if (callHook('toast', options).called) return;
  try { kit.toast(options); } catch { /* no toast layer */ }
}

const linkedStyles = new Set();
/** Link a team stylesheet once (studio/kit.css and studio/team/*.css are allowed by the page CSP). */
export function ensureStyles(...files) {
  const d = globalThis.document;
  if (!d?.head) return;
  for (const file of files) {
    let href = '';
    try { href = new URL(file, import.meta.url).href; } catch { continue; }
    if (linkedStyles.has(href)) continue;
    linkedStyles.add(href);
    if ([...d.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.href === href)) continue;
    const link = d.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    d.head.append(link);
  }
}

/** A stored id list (order / hidden), validated on read. */
export async function loadIdList(key) {
  try { return parseIdList(await studioStore.get(key, [])); } catch { return []; }
}

/** Store a validated id list. */
export async function saveIdList(key, ids) {
  const clean = parseIdList(ids);
  try { await studioStore.set(key, clean); } catch { /* storage unavailable: the order stays for this launch */ }
  return clean;
}

// ---------------------------------------------------------------------------------------------------------------
// Team normaliser (pure): chat-core's getTeam() shape (DESIGN-3 §11.1) → validated views

const PICTURE_FIELDS = ['kind', 'src', 'hue', 'mark', 'initials', 'faceSeed', 'shape', 'color', 'tint', 'seed'];
const ROOM_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const THREAD_ID_RE = /^[\x21-\x7e]{1,200}$/;
const MAX_AGENTS = 200;
const MAX_ROOMS = 200;
const MAX_THREADS = 100;

/**
 * A kit.agentAvatar record from a resolvePicture record: known fields only; a legacy shape gets its drawn source
 * (pictureSrc, s3-w1check carry 3 / LO-W1C-1) and a Hermes face its tint, so both look as in other Hermes apps.
 */
export function drawablePicture(record, seed = '') {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return seed ? { kind: 'fallback', seed } : null;
  const out = {};
  for (const field of PICTURE_FIELDS) {
    const value = record[field];
    if (typeof value === 'string' && value.length <= 8_000_000) out[field] = value;
  }
  if (out.kind === 'legacy-shape' && !out.src) {
    try {
      const src = pictureSrc(out);
      if (src) out.src = src;
    } catch { /* drawn as a disc */ }
  }
  if (out.kind === 'face' && !out.color && out.tint) out.color = out.tint;
  if (seed && !out.seed) out.seed = seed;
  return out;
}

function flag(value) {
  return value === true;
}

/** One agent of getTeam() as a view, or null when it has no valid agent id. */
export function agentView(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = profileIdOf(raw);
  if (!PROFILE_ID_RE.test(id)) return null;
  const state = raw.state && typeof raw.state === 'object' ? raw.state : {};
  const lastActive = lastActiveOf(raw);
  return {
    id,
    profile: id,
    // `title` (not `name`): lib/team-model reads `name` as the agent id (profiles.list rows).
    title: shownNameOf(raw) || id,
    description: descriptionOf(raw),
    picture: drawablePicture(raw.picture, id),
    state: {
      open: flag(state.open),
      working: flag(state.working),
      unseen: flag(state.unseen),
      waiting: flag(state.waiting),
      available: state.available !== false,
      lastActive,
    },
    lastActive,
    directChat: { exists: raw.directChat && typeof raw.directChat === 'object' ? raw.directChat.exists === true : false },
  };
}

function threadView(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!THREAD_ID_RE.test(id)) return null;
  const unread = Number(raw.unread);
  return {
    id,
    title: cleanDisplayName(raw.title, { max: 80 }),
    unread: Number.isFinite(unread) && unread > 0 ? Math.min(999, Math.floor(unread)) : 0,
    current: raw.current === true || raw.selected === true,
  };
}

/** One room of getTeam() as a view, or null. */
export function roomView(raw, agentsById = new Map()) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!ROOM_ID_RE.test(id)) return null;
  const members = [];
  for (const member of Array.isArray(raw.members) ? raw.members.slice(0, 16) : []) {
    const mid = profileIdOf(member);
    if (PROFILE_ID_RE.test(mid) && !members.includes(mid)) members.push(mid);
  }
  const memberViews = members.map((mid) => agentsById.get(mid) || { id: mid, profile: mid, title: mid, label: mid, picture: { kind: 'fallback', seed: mid } });
  const state = raw.state && typeof raw.state === 'object' ? raw.state : {};
  const threads = (Array.isArray(raw.threads) ? raw.threads.slice(0, MAX_THREADS) : []).map(threadView).filter(Boolean);
  const sync = raw.sync === 'local' || raw.sync === 'failed' ? raw.sync : 'saved';
  const picture = raw.picture && kit.isSafeImageSrc(raw.picture?.src) ? { src: raw.picture.src } : null;
  return {
    id,
    name: cleanDisplayName(raw.name, { max: 64 }) || memberViews.map((m) => m.title).join(', ').slice(0, 64) || id,
    members,
    memberViews,
    memberNames: memberViews.map((m) => m.label || m.title),
    picture,
    working: flag(state.working),
    open: flag(state.open) || threads.some((thread) => thread.current),
    sync,
    threads,
  };
}

/** A shown name folded for clash checks: compatibility forms, accents dropped, lower case, blanks folded. */
export function nameKey(name) {
  return String(name ?? '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * s3-sidebar-sec M-2: agents whose shown name could be taken for another agent's show their id next to it, wherever
 * the name stands for the agent (tooltip, accessible name, menus, switcher rows): two or more served agents share the
 * folded name, the name is another agent's id (either side), or the name mixes look-alike letters into a Latin word
 * (lib/text-safety countLookalikes). Sets `clash` and `label` ("Bumble · juniper"; the plain title otherwise) on each view.
 */
export function markNameClashes(agents = []) {
  const owners = new Map();
  for (const agent of agents) {
    const key = nameKey(agent.title);
    owners.set(key, (owners.get(key) || 0) + 1);
  }
  const ids = new Set(agents.map((agent) => agent.id));
  for (const agent of agents) {
    const key = nameKey(agent.title);
    let lookalike = false;
    try { lookalike = countLookalikes(agent.title).letter > 0; } catch { /* no property escapes: plain checks only */ }
    const clash = owners.get(key) > 1
      || (key !== agent.id && ids.has(key))
      || (key !== agent.id && owners.has(agent.id))
      || lookalike;
    agent.clash = clash;
    agent.label = clash ? ts('nameWithId', { name: agent.title, id: agent.id }) : agent.title;
  }
  return agents;
}

/**
 * getTeam()'s answer as validated views → { agents, rooms, agentForNewChats, byId }. Unknown fields are ignored,
 * invalid ids dropped, duplicates keep their first entry. Names that clash carry the agent id in `label` (M-2).
 */
export function normaliseTeam(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const agents = [];
  const byId = new Map();
  for (const entry of Array.isArray(value.agents) ? value.agents.slice(0, MAX_AGENTS) : []) {
    const view = agentView(entry);
    if (!view || byId.has(view.id)) continue;
    byId.set(view.id, view);
    agents.push(view);
  }
  markNameClashes(agents);
  const rooms = [];
  const roomIds = new Set();
  for (const entry of Array.isArray(value.rooms) ? value.rooms.slice(0, MAX_ROOMS) : []) {
    const view = roomView(entry, byId);
    if (!view || roomIds.has(view.id)) continue;
    roomIds.add(view.id);
    rooms.push(view);
  }
  const forNew = profileIdOf(typeof value.agentForNewChats === 'string' ? value.agentForNewChats : '');
  return { agents, rooms, byId, agentForNewChats: PROFILE_ID_RE.test(forNew) ? forNew : '' };
}

/** Read the team from chat-core (sync or async hook). null when the hook is missing or fails. */
export async function readTeam() {
  const { called, result } = callHook('getTeam');
  if (!called) return null;
  try {
    const value = result && typeof result.then === 'function' ? await result : result;
    return value && typeof value === 'object' ? normaliseTeam(value) : null;
  } catch {
    return null;
  }
}

/** getState().botMode and the served agent names (chat-core), with safe defaults. */
export function appState() {
  const { called, result } = callHook('getState');
  const value = called && result && typeof result === 'object' ? result : {};
  return {
    botMode: value.botMode === true,
    connected: value.connected !== false,
    profiles: Array.isArray(value.profiles) ? value.profiles.filter((p) => typeof p === 'string').slice(0, MAX_AGENTS) : [],
    profile: typeof value.profile === 'string' ? value.profile : '',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Shelf model (pure)

export const SHORTCUT_PINS = 6;
const TIP_DESCRIPTION_MAX = 60;

const STATE_WORD = { open: 'pinOpen', working: 'pinWorking', new: 'pinNew', waiting: 'pinWaiting', unavailable: 'pinUnavailable' };

/** "{Name}, direct chat" + ", open" / ", working" / … (§5.10). `words` = team-model stateWords codes. */
export function pinAriaLabel(name, words = []) {
  const parts = [ts('pinName', { name })];
  for (const word of words) if (STATE_WORD[word]) parts.push(ts(STATE_WORD[word]));
  return parts.join(', ');
}

/** A compact age for metas and tooltips ("now", "5m", "2h", "3d"). */
export function shortAge(at, now = Date.now()) {
  const ms = Number(at);
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const seconds = Math.max(0, (now - ms) / 1000);
  const unit = seconds < 45 ? null : seconds < 2700 ? ['minute', seconds / 60] : seconds < 79200 ? ['hour', seconds / 3600]
    : seconds < 26 * 86400 ? ['day', seconds / 86400] : seconds < 320 * 86400 ? ['month', seconds / 2629800] : ['year', seconds / 31557600];
  if (!unit) return relTime(ms, { now, style: 'narrow' });
  try {
    return new Intl.NumberFormat(undefined, { style: 'unit', unit: unit[0], unitDisplay: 'narrow' }).format(Math.max(1, Math.round(unit[1])));
  } catch {
    return `${Math.max(1, Math.round(unit[1]))}${unit[0][0]}`;
  }
}

/** The tooltip lines of a pin (§5.2): name · description (60), the state line, notes, the shortcut. */
export function pinTooltip(agent, { index = -1, readOnlyBlocked = false, offline = false, now = Date.now() } = {}) {
  const description = agent.description ? clipGraphemes(agent.description, TIP_DESCRIPTION_MAX, '…') : '';
  const name = agent.label || agent.title; // with the agent id when the name clashes (M-2)
  const lines = [description ? `${name} · ${description}` : name];
  if (readOnlyBlocked) {
    lines.push(ts('tipReadOnly', { name }));
  } else {
    const line = stateLine(agent);
    if (line.code === 'unavailable') lines.push(ts('tipUnavailable'));
    else if (line.code === 'waiting') lines.push(ts('tipWaiting'));
    else if (line.code === 'working') lines.push(ts('tipWorking'));
    else if (line.code === 'new') lines.push(ts('tipNew'));
    else if (line.code === 'last') lines.push(ts('tipLast', { when: relTime(line.at, { now, style: 'long' }) }));
    else lines.push(ts('tipNone'));
  }
  if (offline) lines.push(ts('tipOffline'));
  if (index >= 0 && index < SHORTCUT_PINS) lines.push(ts('tipShortcut', { keys: `⌥⌘${index + 1}` }));
  return lines;
}

/** One pin: the agent's view plus what the shelf draws and says. */
export function pinView(agent, index, { readOnly = false, offline = false, openingId = '', now = Date.now() } = {}) {
  const readOnlyBlocked = readOnly && agent.directChat?.exists !== true;
  const unavailable = agent.state.available === false;
  const state = { ...agent.state, opening: openingId === agent.id };
  if (readOnlyBlocked || unavailable) state.available = false;
  const words = stateWords(state);
  let drawn = avatarState(state);
  if (offline && drawn !== 'opening') drawn = 'idle';
  return {
    id: agent.id,
    name: agent.title,
    label: agent.label || agent.title,
    picture: agent.picture,
    index,
    state: drawn,
    open: state.open === true,
    disabled: readOnlyBlocked || unavailable,
    ariaLabel: pinAriaLabel(agent.label || agent.title, offline ? words.filter((word) => word === 'open') : words),
    tooltip: pinTooltip(agent, { index, readOnlyBlocked, offline, now }),
    shortcut: index < SHORTCUT_PINS ? `Alt+Meta+${index + 1}` : '',
    dropLabel: readOnlyBlocked || unavailable ? '' : ts('dropLabel', { name: agent.label || agent.title }),
  };
}

// What the full list of pages takes more than the pinned ones, as far as the direct chats have to make room for it.
const FULL_LIST_HEIGHT = 140;

/**
 * The whole shelf (§5.2): visible (flag, the "Show direct chats" setting and two or more served agents, or the first
 * roster still loading), density (compact under 760 px of window height, and with every page in the sidebar under
 * 900 px), slots for the sidebar width, pins in the user's order without hidden agents, the "+N" overflow, read-only
 * and offline marks.
 */
export function buildShelfModel({
  team = null, enabled = true, botMode = false, order = [], hidden = [], sidebarWidth = 288, windowHeight = 820,
  allPages = false, readOnly = false, offline = false, openingId = '', rosterExpected = false, now = Date.now(),
} = {}) {
  const agents = team?.agents || [];
  const compact = shelfCompact(windowHeight - (allPages ? FULL_LIST_HEIGHT : 0));
  const loading = enabled && botMode && agents.length === 0 && rosterExpected;
  const visible = loading || (enabled && shelfVisible({ botMode, servedCount: agents.length }));
  const slots = shelfSlots(sidebarWidth, { compact });
  const ordered = orderAgents(agents, { order, agentForNewChats: team?.agentForNewChats || '' });
  const hiddenIds = parseIdList(hidden);
  const layout = shelfLayout(ordered, { hidden: hiddenIds, slots });
  const pins = layout.pins.map((agent, index) => pinView(agent, index, { readOnly, offline, openingId, now }));
  const overflow = layout.overflow ? {
    count: layout.overflow.count,
    ids: layout.overflow.agents.map((agent) => agent.id),
    short: ts('overflowShort', { count: layout.overflow.count }),
    name: ts('overflowName', { count: layout.overflow.count }),
  } : null;
  return {
    visible,
    loading,
    compact,
    slots,
    pins,
    overflow,
    readOnly,
    offline,
    orderIds: ordered.map((agent) => agent.id),
    shownIds: ordered.filter((agent) => !hiddenIds.includes(agent.id)).map((agent) => agent.id),
    hiddenIds: hiddenIds.filter((id) => ordered.some((agent) => agent.id === id)),
    skeletons: loading ? Math.min(slots, 5) : 0,
  };
}

/** The saved order after moving `id` by `delta` among the agents shown on the shelf (hidden ones keep the end). */
export function reorderByKey(model, id, delta) {
  const moved = moveInOrder(model.shownIds, id, delta);
  return [...moved, ...model.hiddenIds];
}

/** The saved order after dropping `id` before the pin at `targetIndex` (pins.length = after the last pin). */
export function reorderByDrop(model, id, targetIndex) {
  const pins = model.pins.map((pin) => pin.id);
  const without = model.shownIds.filter((value) => value !== id);
  const before = pins.filter((value) => value !== id)[Math.max(0, Math.floor(Number(targetIndex) || 0))] ?? null;
  let index = before ? without.indexOf(before) : (() => {
    const lastPin = pins.filter((value) => value !== id).at(-1);
    return lastPin ? without.indexOf(lastPin) + 1 : 0;
  })();
  if (index < 0) index = without.length;
  return [...placeInOrder([...without, id], id, index), ...model.hiddenIds];
}

/** The hidden list after hiding (or showing again) an agent. */
export function toggleHidden(hidden, id, hide = true) {
  const list = parseIdList(hidden).filter((value) => value !== id);
  if (hide && PROFILE_ID_RE.test(id)) list.push(id);
  return list;
}

// ---------------------------------------------------------------------------------------------------------------
// DOM (Capiz only)

const view = {
  slot: null,
  section: null,
  head: null,
  capsule: null,
  addButton: null,
  toolbar: null,
  tip: null,
  tipTimer: 0,
  tipFor: '',
  pins: new Map(), // id → { cell, button, avatar, nameEl, pictureKey }
  overflowCell: null,
  skeletonEls: [],
  insertLine: null,
  frame: 0,
  team: null,
  teamSeq: 0,
  order: [],
  hidden: [],
  prefsLoaded: false,
  enabled: false,
  sawReady: false,
  openingId: '',
  model: null,
  focusId: '',
  drag: null,
  suppressClickUntil: 0,
};

function pictureKey(picture) {
  if (!picture) return '';
  return [picture.kind, picture.src ? `${picture.src.length}:${picture.src.slice(-48)}` : '', picture.hue, picture.mark, picture.initials, picture.color, picture.seed].join('|');
}

function windowHeight() {
  return Number(globalThis.innerHeight) || 820;
}

function sidebarWidth() {
  const aside = document.getElementById('hsSidebar');
  const measured = aside ? aside.getBoundingClientRect().width : 0;
  if (measured > 120) return measured;
  try { return Number(globalThis.__hsLayout?.state?.().width) || 288; } catch { return 288; }
}

/** Chat-core finished starting (hs:ready seen, or the startup screen is gone). */
function startupDone() {
  if (view.sawReady) return true;
  const done = Boolean(document.body && !document.body.classList.contains('startup-active') && callHook('getState').called);
  if (done) view.sawReady = true;
  return done;
}

function offlineNow() {
  return startupDone() && appState().connected === false;
}

function rosterExpected() {
  if (view.team?.agents?.length) return false;
  return !startupDone() || appState().profiles.length >= 2;
}

// Coalesced with a short timer, not requestAnimationFrame: rAF stops while the window is hidden or covered, and the
// shelf should be current the moment it shows again (and for menu-bar and quick-ask paths that read it).
function scheduleRender() {
  if (view.frame) return;
  view.frame = setTimeout(() => { view.frame = 0; render(); }, 24);
}

async function refreshTeam() {
  const seq = (view.teamSeq += 1);
  const team = await readTeam();
  if (seq !== view.teamSeq) return;
  view.team = team;
  scheduleRender();
}

function buildStatic(slot) {
  const captionId = 'hsShelfCaption';
  view.capsule = kit.h('span', { class: 'hs-team-shelf-capsule', text: ts('readOnlyCapsule'), hidden: true });
  view.addButton = kit.h('button', {
    class: 'hs-team-shelf-add',
    type: 'button',
    hidden: true,
    attrs: { 'aria-label': ts('newRoom'), 'aria-keyshortcuts': 'Alt+Meta+N' },
    title: `${ts('newRoom')}  ⌥⌘N`,
    on: { click: () => { if (!view.addButton.getAttribute('aria-disabled')) teamHooks()?.openNewRoom?.(); } },
  }, kit.icon('plus', { size: 14 }));
  view.head = kit.h('div', { class: 'hs-team-shelf-head' },
    kit.h('h3', { class: 'hs-team-shelf-caption', id: captionId, text: ts('shelfCaption') }),
    view.capsule,
    kit.h('span', { class: 'hs-team-shelf-spacer' }),
    view.addButton);
  view.toolbar = kit.h('div', {
    class: 'hs-team-shelf-pins',
    role: 'toolbar',
    attrs: { 'aria-label': ts('shelfToolbar'), 'aria-orientation': 'horizontal' },
  });
  view.insertLine = kit.h('span', { class: 'hs-team-shelf-insert', attrs: { 'aria-hidden': 'true' }, hidden: true });
  view.section = kit.h('section', { class: 'hs-team-shelf', attrs: { 'aria-labelledby': captionId } }, view.head, view.toolbar, view.insertLine);
  view.tip = kit.h('div', { class: 'hs-team-tip hs-ui', role: 'tooltip', id: 'hsShelfTip', hidden: true });
  slot.replaceChildren(view.section);
  document.body.append(view.tip);
  view.toolbar.addEventListener('click', onToolbarClick);
  view.toolbar.addEventListener('keydown', onToolbarKey);
  view.toolbar.addEventListener('contextmenu', onToolbarContextMenu);
  view.toolbar.addEventListener('pointerdown', onPointerDown);
  view.toolbar.addEventListener('pointerover', onPointerOver);
  view.toolbar.addEventListener('pointerout', onPointerOut);
  view.toolbar.addEventListener('focusin', onFocusIn);
  view.toolbar.addEventListener('focusout', () => hideTip());
  view.toolbar.addEventListener('scroll', () => hideTip(), { passive: true });
}

function makePin(pin) {
  const avatar = kit.agentAvatar({ picture: pin.picture, size: 32, state: pin.state, label: pin.name, open: pin.open, seed: pin.id });
  avatar.el.removeAttribute('role');
  avatar.el.removeAttribute('aria-label');
  avatar.el.setAttribute('aria-hidden', 'true');
  const nameEl = kit.h('span', { class: 'hs-team-pin-name', text: pin.name, attrs: { dir: 'auto' } });
  const button = kit.h('button', { class: 'hs-team-pin', type: 'button', dataset: { agent: pin.id } }, avatar.el, nameEl);
  const cell = kit.h('div', { class: 'hs-team-pin-cell', dataset: { agent: pin.id } }, button);
  return { cell, button, avatar, nameEl, pictureKey: pictureKey(pin.picture), size: 32 };
}

function updatePin(entry, pin, { compact, total }) {
  const size = compact ? 20 : 32;
  if (entry.size !== size) {
    // The avatar's size is fixed at creation: build it again at the new density.
    const fresh = kit.agentAvatar({ picture: pin.picture, size, state: pin.state, label: pin.name, open: pin.open, seed: pin.id });
    fresh.el.removeAttribute('role');
    fresh.el.removeAttribute('aria-label');
    fresh.el.setAttribute('aria-hidden', 'true');
    entry.avatar.el.replaceWith(fresh.el);
    entry.avatar.dispose();
    entry.avatar = fresh;
    entry.size = size;
    entry.pictureKey = pictureKey(pin.picture);
  }
  const key = pictureKey(pin.picture);
  const partial = { state: pin.state, open: pin.open, label: pin.name };
  if (key !== entry.pictureKey) { partial.picture = pin.picture; entry.pictureKey = key; }
  entry.avatar.set(partial);
  entry.nameEl.textContent = pin.name;
  const b = entry.button;
  b.dataset.hsPinIndex = String(pin.index + 1);
  b.setAttribute('aria-label', pin.ariaLabel);
  b.setAttribute('aria-posinset', String(pin.index + 1));
  b.setAttribute('aria-setsize', String(total));
  if (pin.shortcut) b.setAttribute('aria-keyshortcuts', pin.shortcut); else b.removeAttribute('aria-keyshortcuts');
  if (pin.open) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  if (pin.disabled) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
  b.classList.toggle('is-open', pin.open);
  b.classList.toggle('is-disabled', pin.disabled);
  // Drop target (DESIGN-3 §9.5): files dropped here open the direct chat with the items staged, never sent.
  if (pin.dropLabel) {
    b.dataset.hsDrop = 'agent';
    b.dataset.hsAgent = pin.id;
    b.dataset.hsTarget = 'direct';
    b.dataset.hsDropLabel = pin.dropLabel;
  } else {
    for (const key2 of ['hsDrop', 'hsAgent', 'hsTarget', 'hsDropLabel']) delete b.dataset[key2];
  }
}

function makeOverflow() {
  const disc = kit.h('span', { class: 'hs-team-pin-more', attrs: { 'aria-hidden': 'true' } });
  const nameEl = kit.h('span', { class: 'hs-team-pin-name', text: ts('overflowCaption') });
  const button = kit.h('button', { class: 'hs-team-pin is-overflow', type: 'button', dataset: { overflow: '1' } }, disc, nameEl);
  return kit.h('div', { class: 'hs-team-pin-cell is-overflow' }, button);
}

function rovingTarget() {
  const buttons = pinButtons();
  if (!buttons.length) return null;
  return buttons.find((b) => b.dataset.agent === view.focusId) || buttons.find((b) => b.getAttribute('aria-current') === 'true') || buttons[0];
}

function pinButtons() {
  return view.toolbar ? [...view.toolbar.querySelectorAll('.hs-team-pin')] : [];
}

function syncRoving() {
  const target = rovingTarget();
  for (const button of pinButtons()) button.tabIndex = button === target ? 0 : -1;
}

function render() {
  if (!view.slot || !view.section) return;
  const model = buildShelfModel({
    team: view.team,
    enabled: view.enabled,
    botMode: appState().botMode,
    order: view.order,
    hidden: view.hidden,
    sidebarWidth: sidebarWidth(),
    windowHeight: windowHeight(),
    allPages: Boolean(document.querySelector('#hsNav.is-all')),
    readOnly: isReadOnly(),
    offline: offlineNow(),
    openingId: view.openingId,
    rosterExpected: rosterExpected(),
  });
  view.model = model;
  clearTimeout(view.recheck);      // when Hermes is not there, nothing else tells that the start is over
  if (model.loading) { view.recheck = setTimeout(scheduleRender, 1000); view.recheck.unref?.(); }
  view.slot.hidden = !model.visible;
  if (!model.visible) {
    hideTip();
    return;
  }
  const section = view.section;
  section.classList.toggle('is-compact', model.compact);
  section.classList.toggle('is-offline', model.offline);
  section.classList.toggle('is-loading', model.loading);
  section.dataset.slots = String(model.slots);
  view.head.hidden = model.compact;
  view.capsule.hidden = !model.readOnly;
  view.addButton.hidden = !hasTeamHook('openNewRoom');
  if (model.readOnly) {
    view.addButton.setAttribute('aria-disabled', 'true');
    view.addButton.title = kit.readOnlyReason();
  } else {
    view.addButton.removeAttribute('aria-disabled');
    view.addButton.title = `${ts('newRoom')}  ⌥⌘N`;
  }
  const focusWasInside = view.toolbar.contains(document.activeElement);
  const focusedAgent = focusWasInside ? document.activeElement?.closest?.('.hs-team-pin')?.dataset?.agent || '' : '';

  if (model.loading) {
    for (const entry of view.pins.values()) { entry.avatar.dispose(); entry.cell.remove(); }
    view.pins.clear();
    view.overflowCell?.remove();
    view.overflowCell = null;
    if (view.skeletonEls.length !== model.skeletons) {
      view.skeletonEls = Array.from({ length: model.skeletons }, () => kit.h('span', { class: 'hs-team-pin-skel', attrs: { 'aria-hidden': 'true' } }, kit.h('span', { class: 'hs-team-pin-skel-disc' }), kit.h('span', { class: 'hs-team-pin-skel-bar' })));
    }
    view.toolbar.replaceChildren(...view.skeletonEls);
    view.toolbar.setAttribute('aria-busy', 'true');
    view.toolbar.setAttribute('aria-label', `${ts('shelfToolbar')}, ${ts('loading')}`);
    return;
  }
  view.toolbar.removeAttribute('aria-busy');
  view.toolbar.setAttribute('aria-label', ts('shelfToolbar'));
  view.skeletonEls = [];

  const keep = new Set(model.pins.map((pin) => pin.id));
  for (const [id, entry] of view.pins) {
    if (keep.has(id)) continue;
    entry.avatar.dispose();
    entry.cell.remove();
    view.pins.delete(id);
  }
  const cells = [];
  const total = model.pins.length + (model.overflow ? 1 : 0);
  for (const pin of model.pins) {
    let entry = view.pins.get(pin.id);
    if (!entry) { entry = makePin(pin); view.pins.set(pin.id, entry); }
    updatePin(entry, pin, { compact: model.compact, total });
    cells.push(entry.cell);
  }
  if (model.overflow) {
    if (!view.overflowCell) view.overflowCell = makeOverflow();
    const button = view.overflowCell.querySelector('button');
    button.setAttribute('aria-label', model.overflow.name);
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-posinset', String(total));
    button.setAttribute('aria-setsize', String(total));
    button.querySelector('.hs-team-pin-more').textContent = model.overflow.short;
    button.title = model.overflow.name;
    cells.push(view.overflowCell);
  } else if (view.overflowCell) {
    view.overflowCell.remove();
    view.overflowCell = null;
  }
  // Only touch the DOM order when it changed (moving a node drops its focus).
  const current = [...view.toolbar.children];
  if (current.length !== cells.length || current.some((node, i) => node !== cells[i])) {
    view.toolbar.replaceChildren(...cells);
  }
  syncRoving();
  if (focusedAgent) {
    const again = view.pins.get(focusedAgent)?.button;
    if (again && document.activeElement !== again) again.focus({ preventScroll: true });
  }
  if (view.tipFor) {
    const pin = model.pins.find((entry) => entry.id === view.tipFor);
    if (pin) fillTip(pin); else hideTip();
  }
}

// ---------- actions ----------

function pinFor(id) {
  return view.model?.pins.find((pin) => pin.id === id) || null;
}

async function openPin(id, { newChat = false } = {}) {
  const pin = pinFor(id);
  if (!pin) return;
  hideTip();
  if (modalDialogOpen()) return; // M-1: never change the chat behind a modal dialog (keys reach a focused pin)
  if (view.model?.offline) {
    showToast({ kind: 'warning', title: ts('tipOffline') });
    return;
  }
  if (newChat) {
    callHook('newChat', { profile: id });
    return;
  }
  if (pin.disabled) return;
  if (view.openingId) return; // one open at a time
  const { called, result } = callHook('openDirectChat', id);
  if (!called) {
    // Without chat-core's direct-chat hook (older chat core) the switcher's Agents page is the way to an agent.
    goToPage('agents', { select: id });
    return;
  }
  view.openingId = id;
  render();
  try { await result; } catch { /* chat-core shows its own toast */ }
  if (view.openingId === id) view.openingId = '';
  scheduleRender();
}

function openOverflow() {
  hideTip();
  teamHooks()?.openSwitcher?.({ mode: 'go', section: 'agents' });
}

function customise(id) {
  const hooks = teamHooks();
  if (typeof hooks?.openAgentCard === 'function') {
    try { hooks.openAgentCard(id); return; } catch { /* fall through to the Agents page */ }
  }
  goToPage('agents', { select: id });
}

async function setHidden(id, hide) {
  view.hidden = await saveIdList(STORE_KEYS.hidden, toggleHidden(view.hidden, id, hide));
  if (hide && view.focusId === id) view.focusId = '';
  render();
  if (hide) rovingTarget()?.focus?.({ preventScroll: true });
}

async function saveOrder(ids) {
  view.order = parseIdList(ids);
  render();
  view.order = await saveIdList(STORE_KEYS.order, view.order);
}

/** The pin's native menu (§5.2, §5.10). */
export function pinMenuItems(pin) {
  return [
    { id: 'open', title: ts('menuOpen'), enabled: !pin.disabled },
    { id: 'new-chat', title: ts('menuNewChat', { name: pin.label || pin.name }) },
    { id: 'customise', title: ts('menuCustomise', { name: pin.label || pin.name }) },
    { id: 'show-agents', title: ts('menuShowInAgents') },
    { separator: true },
    { id: 'hide', title: ts('menuHide') },
  ];
}

async function showPinMenu(id, anchor) {
  const pin = pinFor(id);
  if (!pin) return;
  hideTip();
  view.pins.get(id)?.button.classList.add('hs-context-target');
  let choice = null;
  try { choice = await kit.showMenu(pinMenuItems(pin), anchor); } finally { view.pins.get(id)?.button.classList.remove('hs-context-target'); }
  if (choice === 'open') void openPin(id);
  else if (choice === 'new-chat') void openPin(id, { newChat: true });
  else if (choice === 'customise') customise(id);
  else if (choice === 'show-agents') goToPage('agents', { select: id });
  else if (choice === 'hide') void setHidden(id, true);
}

// ---------- events ----------

function pinOf(target) {
  return target instanceof Element ? target.closest('.hs-team-pin') : null;
}

function onToolbarClick(event) {
  const button = pinOf(event.target);
  if (!button) return;
  if (Date.now() < view.suppressClickUntil) { event.preventDefault(); return; }
  if (button.dataset.overflow) { openOverflow(); return; }
  const id = button.dataset.agent;
  view.focusId = id;
  syncRoving();
  void openPin(id, { newChat: event.altKey === true });
}

function onToolbarContextMenu(event) {
  const button = pinOf(event.target);
  if (!button || button.dataset.overflow) return;
  event.preventDefault();
  event.stopPropagation();
  void showPinMenu(button.dataset.agent, event.clientX || event.clientY ? event : button);
}

function isRtl() {
  try { return getComputedStyle(view.toolbar).direction === 'rtl'; } catch { return false; }
}

function onToolbarKey(event) {
  const button = pinOf(event.target);
  if (!button || event.isComposing || event.keyCode === 229) return;
  const buttons = pinButtons();
  const index = buttons.indexOf(button);
  const rtl = isRtl();
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
  const agent = button.dataset.agent || '';
  const plainMods = !event.metaKey && !event.ctrlKey && !event.altKey;
  let next = null;
  if ((event.key === forward || event.key === backward) && event.altKey && event.metaKey && !event.ctrlKey && agent) {
    // ⌥⌘←/→ moves the focused pin (§5.11); stored at once.
    event.preventDefault();
    if (event.repeat || !view.model) return;
    view.focusId = agent;
    void saveOrder(reorderByKey(view.model, agent, event.key === forward ? 1 : -1));
    return;
  }
  if (event.key === forward && plainMods) next = buttons[Math.min(buttons.length - 1, index + 1)];
  else if (event.key === backward && plainMods) next = buttons[Math.max(0, index - 1)];
  else if (event.key === 'Home' && plainMods) next = buttons[0];
  else if (event.key === 'End' && plainMods) next = buttons.at(-1);
  else if ((event.key === 'Enter' || event.key === ' ') && !event.metaKey && !event.ctrlKey) {
    event.preventDefault();
    if (event.repeat) return;
    if (button.dataset.overflow) openOverflow();
    else void openPin(agent, { newChat: event.altKey === true });
    return;
  } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
    event.preventDefault();
    if (agent) void showPinMenu(agent, button);
    return;
  } else if (event.key === 'Escape') {
    hideTip();
    return;
  }
  if (next) {
    event.preventDefault();
    view.focusId = next.dataset.agent || '';
    syncRoving();
    next.focus({ preventScroll: true });
  }
}

function onFocusIn(event) {
  const button = pinOf(event.target);
  if (!button) return;
  if (button.dataset.agent) view.focusId = button.dataset.agent;
  syncRoving();
  if (button.matches(':focus-visible')) scheduleTip(button);
}

function onPointerOver(event) {
  const button = pinOf(event.target);
  if (!button || view.drag) return;
  if (button.dataset.agent && button.dataset.agent === view.tipFor) return;
  scheduleTip(button);
}

function onPointerOut(event) {
  const button = pinOf(event.target);
  if (!button) return;
  if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return;
  hideTip();
}

// ---------- tooltip (500 ms; text only) ----------

function scheduleTip(button) {
  clearTimeout(view.tipTimer);
  const id = button.dataset.agent || '';
  if (!id) { hideTip(); return; }
  view.tipTimer = setTimeout(() => {
    const pin = pinFor(id);
    if (!pin || !button.isConnected || view.drag) return;
    view.tipFor = id;
    fillTip(pin);
    placeTip(button);
  }, 500);
}

function fillTip(pin) {
  view.tip.replaceChildren(...pin.tooltip.map((line, i) => kit.h('div', { class: i === 0 ? 'hs-team-tip-title' : 'hs-team-tip-line', text: line, attrs: { dir: 'auto' } })));
  view.tip.hidden = false;
}

function placeTip(button) {
  const rect = button.getBoundingClientRect();
  const tip = view.tip;
  tip.style.left = '0px';
  tip.style.top = '0px';
  const box = tip.getBoundingClientRect();
  const vw = globalThis.innerWidth || 1280;
  const vh = globalThis.innerHeight || 800;
  let left = rect.left + rect.width / 2 - box.width / 2;
  left = Math.max(8, Math.min(left, vw - box.width - 8));
  let top = rect.bottom + 6;
  if (top + box.height > vh - 8) top = Math.max(8, rect.top - box.height - 6);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function hideTip() {
  clearTimeout(view.tipTimer);
  view.tipTimer = 0;
  view.tipFor = '';
  if (view.tip) view.tip.hidden = true;
}

// ---------- drag to reorder (pointer events; only the shelf's own agent pins move) ----------

const DRAG_THRESHOLD = 5;

function onPointerDown(event) {
  const button = pinOf(event.target);
  if (!button || !button.dataset.agent || event.button !== 0 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  if (!view.model || view.model.loading || view.model.pins.length < 2) return;
  endDrag();
  view.drag = { id: button.dataset.agent, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, button, target: -1, centers: [] };
  globalThis.addEventListener('pointermove', onPointerMove, true);
  globalThis.addEventListener('pointerup', onPointerUp, true);
  globalThis.addEventListener('pointercancel', endDrag, true);
  button.addEventListener('lostpointercapture', onLostCapture);
}

function startDrag(drag) {
  drag.active = true;
  hideTip();
  try { drag.button.setPointerCapture(drag.pointerId); } catch { /* capture unavailable */ }
  const cells = [...view.toolbar.querySelectorAll('.hs-team-pin-cell:not(.is-overflow)')];
  drag.cells = cells;
  drag.centers = cells.map((cell) => { const r = cell.getBoundingClientRect(); return r.left + r.width / 2; });
  drag.pitch = cells.length > 1 ? Math.abs(drag.centers[1] - drag.centers[0]) : 52;
  drag.from = cells.findIndex((cell) => cell.dataset.agent === drag.id);
  drag.cell = cells[drag.from];
  drag.cell?.classList.add('is-lifted');
  view.section.classList.add('is-reordering');
}

function onPointerMove(event) {
  const drag = view.drag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const dx = event.clientX - drag.startX;
  if (!drag.active) {
    if (Math.hypot(dx, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
    startDrag(drag);
  }
  if (!drag.cell) return;
  drag.cell.style.transform = `translateX(${dx}px) scale(1.06)`;
  // Target slot: how many pin centres (other than the lifted one) lie left of the pointer.
  const x = event.clientX;
  let target = 0;
  drag.centers.forEach((center, i) => { if (i !== drag.from && x > center) target += 1; });
  drag.target = target;
  drag.cells.forEach((cell, i) => {
    if (i === drag.from) return;
    let shift = 0;
    if (drag.from < target && i > drag.from && i <= target) shift = -drag.pitch;
    else if (drag.from > target && i < drag.from && i >= target) shift = drag.pitch;
    cell.style.transform = shift ? `translateX(${shift}px)` : '';
  });
  const line = view.insertLine;
  const others = drag.centers.filter((_, i) => i !== drag.from);
  const toolbarRect = view.toolbar.getBoundingClientRect();
  const gapX = target >= others.length ? (others.at(-1) ?? drag.centers[drag.from]) + drag.pitch / 2 : others[target] - drag.pitch / 2;
  line.style.left = `${Math.round(gapX - toolbarRect.left + view.toolbar.offsetLeft)}px`;
  line.hidden = false;
}

function onPointerUp(event) {
  const drag = view.drag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  const moved = drag.active && drag.target >= 0 && drag.target !== drag.from;
  const id = drag.id;
  const target = drag.target;
  if (drag.active) view.suppressClickUntil = Date.now() + 250;
  endDrag();
  if (moved && view.model) {
    view.focusId = id;
    void saveOrder(reorderByDrop(view.model, id, target));
  }
}

function onLostCapture() {
  if (view.drag?.active) endDrag();
}

function endDrag() {
  const drag = view.drag;
  if (!drag) return;
  view.drag = null;
  globalThis.removeEventListener('pointermove', onPointerMove, true);
  globalThis.removeEventListener('pointerup', onPointerUp, true);
  globalThis.removeEventListener('pointercancel', endDrag, true);
  drag.button.removeEventListener('lostpointercapture', onLostCapture);
  try { drag.button.releasePointerCapture?.(drag.pointerId); } catch { /* not captured */ }
  for (const cell of drag.cells || []) { cell.style.transform = ''; cell.classList.remove('is-lifted'); }
  view.section?.classList.remove('is-reordering');
  if (view.insertLine) view.insertLine.hidden = true;
}

// ---------- install ----------

async function loadPrefs() {
  const [order, hidden] = await Promise.all([loadIdList(STORE_KEYS.order), loadIdList(STORE_KEYS.hidden)]);
  view.order = order;
  view.hidden = hidden;
  view.prefsLoaded = true;
  scheduleRender();
}

/** Debug snapshot for the harness (no names beyond what the sidebar shows). */
function debugState() {
  const model = view.model;
  return {
    mounted: Boolean(view.section),
    enabled: view.enabled,
    visible: Boolean(model?.visible),
    compact: Boolean(model?.compact),
    loading: Boolean(model?.loading),
    offline: Boolean(model?.offline),
    readOnly: Boolean(model?.readOnly),
    slots: model?.slots ?? 0,
    pins: (model?.pins || []).map((pin) => ({ id: pin.id, state: pin.state, open: pin.open, disabled: pin.disabled, label: pin.ariaLabel })),
    overflow: model?.overflow ? { count: model.overflow.count, ids: model.overflow.ids } : null,
    order: [...view.order],
    hidden: [...view.hidden],
    openingId: view.openingId,
    tip: view.tip && !view.tip.hidden ? [...view.tip.children].map((line) => line.textContent) : null,
  };
}

function install() {
  const slot = document.getElementById('hsShelfSlot');
  if (!slot || view.slot) return false;
  view.slot = slot;
  ensureStyles('../kit.css', './sidebar.css');
  buildStatic(slot);
  for (const name of ['hs:team-changed', 'hs:gateway-rediscovered', 'hs:profile-changed']) globalThis.addEventListener(name, () => { void refreshTeam(); });
  for (const name of ['hs:botmode-changed', 'hs:readonly-preview', 'hs:density-changed', 'hs:panel-changed', 'hs:run-state', 'hs:session-changed']) globalThis.addEventListener(name, scheduleRender);
  globalThis.addEventListener('hs:ready', () => { view.sawReady = true; void refreshTeam(); });
  globalThis.addEventListener('resize', () => { hideTip(); scheduleRender(); });
  document.addEventListener('visibilitychange', scheduleRender);
  if (typeof ResizeObserver === 'function') {
    const aside = document.getElementById('hsSidebar');
    if (aside) new ResizeObserver(() => scheduleRender()).observe(aside);
  }
  onDirectChatsFlag((on) => { view.enabled = on; scheduleRender(); });
  // The order and hidden lists can change elsewhere (the switcher's "Show {Name} in direct chats"): read them again.
  try {
    const keys = [`hs.studio.${STORE_KEYS.order}`, `hs.studio.${STORE_KEYS.hidden}`];
    globalThis.chrome?.storage?.onChanged?.addListener?.((changes, area) => {
      if (area && area !== 'local') return;
      if (changes && keys.some((key) => Object.prototype.hasOwnProperty.call(changes, key))) void loadPrefs();
    });
  } catch { /* no change events: read at launch */ }
  void loadDirectChatsFlag().then((on) => { view.enabled = on; scheduleRender(); });
  void loadPrefs();
  void refreshTeam();
  // A late chat core (__hsApp installs after the UI binds its buttons): look again once it may be there.
  setTimeout(() => { void refreshTeam(); }, 1500);
  registerTeam('shelfState', debugState);
  return true;
}

if (IS_CAPIZ && globalThis.document) {
  try {
    if (!install()) globalThis.addEventListener('hs:layout-ready', () => install(), { once: true });
  } catch (error) {
    console.warn('Capiz: the direct chats shelf could not start', error?.message);
  }
}
