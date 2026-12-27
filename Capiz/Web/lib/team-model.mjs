// Capiz, Stage 3 (F2 s3-model): the team model. Pure rules, no DOM, no storage, no globals at import time.
//
// What it holds (DESIGN-3 §5.2, §5.9, §11.1):
//   - shown names: `shownNameOf(row)` (hermes-bots title, else display name, else the agent id) and the one text
//     cleaner every name goes through before display, menus and notifications (`cleanDisplayName`). It builds on
//     `stripInvisibles` from text-safety.mjs (classification by Unicode property; THREAT-MODEL §7 rule 10): there is no
//     list of "bad characters" here.
//   - the shelf model: order (the user's order, else the agent for new chats first, then by last activity), hidden
//     agents, slot counts and overflow ("+N"), avatar states (marks) and their precedence, seen / unseen;
//   - rooms: member limits and the automatic room name.
// Strings: the module returns codes and plain names; the copy lives in the owners' strings files (DESIGN-3 §13). The
// automatic room name takes the words from the caller (English defaults match DESIGN-3 §5.9).

import { stripInvisibles } from './text-safety.mjs';

/** The profile id rule Hermes enforces (HA/hermes_constants.py PROFILE_ID_RE). */
export const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Monogram hue and mark ids (DESIGN-3 §3.4; the frozen contract). studio/team/identity.mjs holds their colours,
 *  names and drawings; the write path (lib/agent-identity-write.mjs) validates recipes against these lists. */
export const HUE_IDS = Object.freeze(['violet', 'iris', 'azure', 'teal', 'jade', 'lime', 'amber', 'tangerine', 'coral', 'rose', 'orchid', 'graphite']);
export const MARK_IDS = Object.freeze(['spark', 'leaf', 'compass', 'book', 'wrench', 'bell', 'house', 'chart', 'pen', 'note', 'globe', 'shield', 'flask', 'camera', 'cup', 'moon']);
/** Longest shown name in graphemes (DESIGN-3 §6.9 "Shown as"; chat-core caps titles at 120 code units). */
export const NAME_MAX_GRAPHEMES = 64;
/** Work bound before any Unicode processing of an untrusted string. */
const RAW_MAX = 4096;

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

let segmenter = null;
try {
  segmenter = typeof Intl === 'object' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
} catch { segmenter = null; }

/** The text split into grapheme clusters (code points when the engine has no Intl.Segmenter). */
export function graphemes(text = '') {
  const value = String(text ?? '');
  if (!value) return [];
  if (segmenter) return Array.from(segmenter.segment(value), (part) => part.segment);
  return Array.from(value);
}

/** At most `max` grapheme clusters; `ellipsis` replaces the last one kept when the text was longer. */
export function clipGraphemes(text = '', max = NAME_MAX_GRAPHEMES, ellipsis = '') {
  const parts = graphemes(text);
  const limit = Math.max(0, Math.floor(Number(max) || 0));
  if (parts.length <= limit) return parts.join('');
  if (!ellipsis) return parts.slice(0, limit).join('');
  if (limit <= 1) return ellipsis.slice(0, limit ? ellipsis.length : 0);
  return `${parts.slice(0, limit - 1).join('').trimEnd()}${ellipsis}`;
}

/**
 * A name or title for display, menus and notifications: NFC, every suspicious character removed (stripInvisibles:
 * controls, format and bidi characters, tag characters, private use, unassigned code points, deep combining stacks;
 * Unicode spaces and line separators become spaces), tabs and line breaks become spaces, runs of spaces collapse,
 * trimmed, at most `max` grapheme clusters. Anything that isn't a string is ''.
 */
export function cleanDisplayName(value, { max = NAME_MAX_GRAPHEMES, ellipsis = '' } = {}) {
  if (typeof value !== 'string' || !value) return '';
  let text = value.length > RAW_MAX ? value.slice(0, RAW_MAX) : value;
  try { text = text.normalize('NFC'); } catch { /* keep as is */ }
  text = stripInvisibles(text).replace(/[\t\n]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return clipGraphemes(text, max, ellipsis);
}

/** A shallow copy of a JSON object without `__proto__`, `constructor` and `prototype` keys; null when not an object. */
export function safeObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    out[key] = value[key];
  }
  return out;
}

/** The agent id of a roster row (profiles.list `name`, team `profile`, chat-core `profileName`), trimmed, ≤ 128. */
export function profileIdOf(row) {
  if (typeof row === 'string') return row.trim().slice(0, 128);
  const raw = row?.name ?? row?.profile ?? row?.profileName ?? '';
  return typeof raw === 'string' ? raw.trim().slice(0, 128) : '';
}

/** The row's `ui_meta['hermes-bots']` as a safe shallow copy, or null. */
export function botsMetaOf(row) {
  const meta = safeObject(row?.ui_meta);
  return meta ? safeObject(meta['hermes-bots']) : null;
}

/**
 * The name Capiz shows for an agent (DESIGN-3 §3.2 seed order): the Hermes Bot title (`ui_meta['hermes-bots'].title`),
 * else a title the caller already resolved (`row.title`, team rows), else Hermes' display name, else the agent id.
 * Always cleaned; '' only when every source is empty.
 */
export function shownNameOf(row) {
  if (typeof row === 'string') return cleanDisplayName(row);
  const bots = botsMetaOf(row);
  return cleanDisplayName(bots?.title)
    || cleanDisplayName(row?.title)
    || cleanDisplayName(row?.display_name)
    || cleanDisplayName(row?.displayName)
    || cleanDisplayName(profileIdOf(row));
}

/** The agent's description for display (one line, ≤ 160 graphemes). */
export function descriptionOf(row) {
  return cleanDisplayName(row?.description, { max: 160 });
}

// ---------------------------------------------------------------------------------------------------------------
// Stored lists (hs.studio.directChats.order / .hidden / .seen): untrusted shapes from Capiz storage.

function parseMaybeJson(raw) {
  if (typeof raw !== 'string') return raw;
  if (raw.length > 65536) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** A list of valid, distinct agent ids (array or JSON text), at most `max`. Anything else is []. */
export function parseIdList(raw, { max = 256 } = {}) {
  const value = parseMaybeJson(raw);
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    if (out.length >= max) break;
    if (typeof item !== 'string' || !PROFILE_ID_RE.test(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** `{id: lastActiveSeen}` (object or JSON text) with valid ids and finite, non-negative numbers; at most `max`. */
export function parseSeenMap(raw, { max = 512 } = {}) {
  const value = safeObject(parseMaybeJson(raw));
  const out = Object.create(null);
  if (!value) return out;
  let count = 0;
  for (const [id, at] of Object.entries(value)) {
    if (count >= max) break;
    const time = Number(at);
    if (!PROFILE_ID_RE.test(id) || !Number.isFinite(time) || time < 0) continue;
    out[id] = time;
    count += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Order, hidden, slots, overflow (DESIGN-3 §5.2)

export const SHELF = Object.freeze({ pitch: 52, compactPitch: 30, sidePadding: 12, minAgents: 2, compactBelowHeight: 760 });

function idOf(agent) { return profileIdOf(agent); }

/** Last activity of an agent's direct chat as a number (0 when unknown). */
export function lastActiveOf(agent) {
  const raw = agent?.state?.lastActive ?? agent?.directChat?.lastActive ?? agent?.lastActive ?? 0;
  const value = typeof raw === 'string' && raw && !Number.isFinite(Number(raw)) ? Date.parse(raw) : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** The shelf shows when the setting is on and Hermes serves at least two agents. */
export function shelfVisible({ botMode = false, servedCount = 0 } = {}) {
  return Boolean(botMode) && Number(servedCount) >= SHELF.minAgents;
}

/** Whether the compact shelf applies (window under 760 px tall). */
export function shelfCompact(windowHeight) {
  return Number(windowHeight) > 0 && Number(windowHeight) < SHELF.compactBelowHeight;
}

/** Slots across a sidebar: comfortable 52 px pitch (288 px → 5), compact 30 px (288 px → 8); at least 1. */
export function shelfSlots(sidebarWidth, { compact = false } = {}) {
  const usable = Math.max(0, Math.floor(Number(sidebarWidth) || 0) - 2 * SHELF.sidePadding);
  return Math.max(1, Math.floor(usable / (compact ? SHELF.compactPitch : SHELF.pitch)));
}

function compareDefault(a, b, agentForNewChats) {
  const aFirst = idOf(a) === agentForNewChats ? 1 : 0;
  const bFirst = idOf(b) === agentForNewChats ? 1 : 0;
  if (aFirst !== bFirst) return bFirst - aFirst;
  const byActivity = lastActiveOf(b) - lastActiveOf(a);
  if (byActivity) return byActivity;
  const byName = shownNameOf(a).localeCompare(shownNameOf(b), undefined, { sensitivity: 'base' });
  if (byName) return byName;
  return idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0;
}

/**
 * Agents in shelf order. With a saved order (the user reordered): its agents in that order, then agents it doesn't
 * name (new ones) in the default order. Without: the agent for new chats first, then by the direct chat's last
 * activity, then by shown name and id. Agents without an id are dropped; duplicates keep their first row.
 */
export function orderAgents(agents = [], { order = [], agentForNewChats = '' } = {}) {
  const list = [];
  const seen = new Set();
  for (const agent of Array.isArray(agents) ? agents : []) {
    const id = idOf(agent);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    list.push(agent);
  }
  const saved = parseIdList(order);
  const defaults = [...list].sort((a, b) => compareDefault(a, b, String(agentForNewChats || '')));
  if (!saved.length) return defaults;
  const byId = new Map(list.map((agent) => [idOf(agent), agent]));
  const head = saved.filter((id) => byId.has(id)).map((id) => byId.get(id));
  const named = new Set(saved);
  return [...head, ...defaults.filter((agent) => !named.has(idOf(agent)))];
}

/** The order after moving `id` by `delta` places (⌥⌘← / ⌥⌘→), from the current visible order. Clamped at the ends. */
export function moveInOrder(currentIds = [], id = '', delta = 0) {
  const ids = parseIdList(currentIds);
  const from = ids.indexOf(id);
  if (from < 0 || !Number.isInteger(delta) || !delta) return ids;
  const to = Math.min(ids.length - 1, Math.max(0, from + delta));
  return placeInOrder(ids, id, to);
}

/** The order with `id` placed at `index` (a drag drop), from the current visible order. */
export function placeInOrder(currentIds = [], id = '', index = 0) {
  const ids = parseIdList(currentIds);
  const from = ids.indexOf(id);
  if (from < 0) return ids;
  ids.splice(from, 1);
  const to = Math.min(ids.length, Math.max(0, Math.floor(Number(index) || 0)));
  ids.splice(to, 0, id);
  return ids;
}

/**
 * The shelf's pins for `slots` places: hidden agents left out; when the rest don't fit, the last slot becomes the
 * overflow ("+N", N = agents not shown). → `{ pins, overflow: { count, agents } | null, hidden }`.
 */
export function shelfLayout(orderedAgents = [], { hidden = [], slots = 5 } = {}) {
  const hiddenIds = new Set(parseIdList(hidden));
  const shown = [];
  const hiddenAgents = [];
  for (const agent of Array.isArray(orderedAgents) ? orderedAgents : []) {
    if (!idOf(agent)) continue;
    (hiddenIds.has(idOf(agent)) ? hiddenAgents : shown).push(agent);
  }
  const places = Math.max(1, Math.floor(Number(slots) || 1));
  if (shown.length <= places) return { pins: shown, overflow: null, hidden: hiddenAgents };
  const pins = shown.slice(0, places - 1);
  const rest = shown.slice(places - 1);
  return { pins, overflow: { count: rest.length, agents: rest }, hidden: hiddenAgents };
}

// ---------------------------------------------------------------------------------------------------------------
// Avatar state (marks) and seen / unseen (DESIGN-3 §3.2, §5.2)

/** The avatar states kit.agentAvatar draws, in precedence order (one is drawn; `open` is a separate option). */
export const AVATAR_STATES = Object.freeze(['unavailable', 'opening', 'waiting', 'working', 'new', 'idle']);

/**
 * The one state an agent's avatar shows: unavailable (Hermes doesn't serve it) > opening > waiting (an approval or
 * clarify waits; replaces new) > working > new (unseen reply) > idle. `state` = getTeam's `{available, opening,
 * waiting, working, unseen}`.
 */
export function avatarState(state = {}) {
  const value = state && typeof state === 'object' ? state : {};
  if (value.available === false) return 'unavailable';
  if (value.opening === true) return 'opening';
  if (value.waiting === true) return 'waiting';
  if (value.working === true) return 'working';
  if (value.unseen === true) return 'new';
  return 'idle';
}

/** Codes for the words that go into a pin's accessible name, in DESIGN-3 §5.10 order: open, working, new, waiting, unavailable. */
export function stateWords(state = {}) {
  const value = state && typeof state === 'object' ? state : {};
  const words = [];
  if (value.open === true) words.push('open');
  const shown = avatarState(value);
  if (shown === 'unavailable') words.push('unavailable');
  else if (shown === 'waiting') words.push('waiting');
  else if (shown === 'working') words.push('working');
  else if (shown === 'new') words.push('new');
  return words;
}

/** The tooltip's state line as a code: unavailable, waiting, working, new, last (with `at`) or none ("No messages yet"). */
export function stateLine(agent = {}) {
  const state = agent?.state && typeof agent.state === 'object' ? agent.state : {};
  const shown = avatarState(state);
  if (shown === 'unavailable') return { code: 'unavailable' };
  if (shown === 'waiting') return { code: 'waiting' };
  if (shown === 'working') return { code: 'working' };
  if (shown === 'new') return { code: 'new' };
  const at = lastActiveOf(agent);
  return at ? { code: 'last', at } : { code: 'none' };
}

/**
 * Seen records for every agent with a direct chat: an agent seen for the first time gets its current last activity as
 * the baseline (a fresh install shows no "new" marks). → `{ seen, changed }` (a new object; the input is untouched).
 */
export function reconcileSeen(seen = {}, agents = []) {
  const next = Object.assign(Object.create(null), parseSeenMap(seen));
  let changed = false;
  for (const agent of Array.isArray(agents) ? agents : []) {
    const id = idOf(agent);
    if (!PROFILE_ID_RE.test(id) || id in next) continue;
    next[id] = lastActiveOf(agent);
    changed = true;
  }
  return { seen: next, changed };
}

/** True when the agent's direct chat changed since it was last viewed at the end, and it isn't on screen now. */
export function isUnseen(agent = {}, seen = {}, { openProfile = '' } = {}) {
  const id = idOf(agent);
  if (!id || id === openProfile || agent?.state?.open === true) return false;
  if (agent?.directChat && agent.directChat.exists === false) return false;
  const map = parseSeenMap(seen);
  if (!(id in map)) return false;
  return lastActiveOf(agent) > map[id];
}

/** The seen records after viewing `id`'s direct chat to the end at `lastActive` (never moves backwards). */
export function markSeen(seen = {}, id = '', lastActive = 0) {
  const next = Object.assign(Object.create(null), parseSeenMap(seen));
  const time = Number(lastActive);
  if (!PROFILE_ID_RE.test(id) || !Number.isFinite(time) || time < 0) return next;
  next[id] = Math.max(next[id] || 0, time);
  return next;
}

// ---------------------------------------------------------------------------------------------------------------
// Rooms (DESIGN-3 §5.9)

export const ROOM_LIMITS = Object.freeze({ min: 2, max: 6, nameMax: 64 });

/** New room picks → `{ count, canCreate, atMax, reason: 'too_few'|'' }`. */
export function roomPickState(picked = []) {
  const count = new Set((Array.isArray(picked) ? picked : []).map((item) => profileIdOf(item)).filter(Boolean)).size;
  return {
    count,
    canCreate: count >= ROOM_LIMITS.min && count <= ROOM_LIMITS.max,
    atMax: count >= ROOM_LIMITS.max,
    reason: count < ROOM_LIMITS.min ? 'too_few' : '',
  };
}

const ROOM_WORDS = Object.freeze({
  two: (a, b) => `${a} and ${b}`,
  three: (a, b, c) => `${a}, ${b} and ${c}`,
  more: (a, b, n) => `${a}, ${b} and ${n} more`,
});

/**
 * The automatic room name from the picked agents' shown names ("Bumble and Desk", "Bumble, Desk and Juniper",
 * "Bumble, Desk and 2 more"), at most 64 graphemes. `words` overrides the phrasing (strings files).
 */
export function autoRoomName(names = [], { words = ROOM_WORDS, max = ROOM_LIMITS.nameMax } = {}) {
  const list = (Array.isArray(names) ? names : []).map((name) => cleanDisplayName(typeof name === 'string' ? name : shownNameOf(name))).filter(Boolean);
  const phrase = { ...ROOM_WORDS, ...(words || {}) };
  let text = '';
  if (list.length === 1) text = list[0];
  else if (list.length === 2) text = phrase.two(list[0], list[1]);
  else if (list.length === 3) text = phrase.three(list[0], list[1], list[2]);
  else if (list.length > 3) text = phrase.more(list[0], list[1], list.length - 2);
  return clipGraphemes(cleanDisplayName(String(text), { max: 4096 }), max, '…');
}

/** A room name the user typed: cleaned, ≤ 64 graphemes ('' when empty). */
export function cleanRoomName(value) {
  return cleanDisplayName(value, { max: ROOM_LIMITS.nameMax });
}
