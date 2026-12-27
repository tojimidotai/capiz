// Capiz, Stage 3 (K1 s3-composer): the composer's view layer (DESIGN-3 §7).
//
// One card that answers three questions without a click: who answers (the To bar's agent token, or who in a room),
// with what (model, attachments, how full the context is), and what Return does now (one action control: a circle
// when Return sends, a labelled pill when it steers, queues, stops or starts a new chat).
//
// The module RE-PARENTS chat-core's composer nodes by id and keeps every id (#composer, #promptInput, #sendButton,
// #stopButton, #steerButton, #queueButton, #inlineSendButton, #composerDropZone, #agentPromptCard, #queueNotice,
// #runControlRecovery, #foreignChatNotice, #firstPromptChips). It owns no run logic: the action control reads the
// capsule state (lib/composer-capsule.mjs; chat-core's `hs:composer-state` event when it sends one, else the same
// rules over the DOM chat-core already keeps) and clicks the real buttons. Return in the field stays chat-core's.
//
// Flag: hs.studio.flags.composerV2 (a stored boolean wins; else on). Off = today's
// composer, untouched. Rules: every agent, catalog or link text is set with textContent (kit.h / cleanText); nothing
// here builds HTML from data; menus go through kit.showMenu (native menu.popup); no network, no new native ops.

import * as kit from '../studio/kit.mjs';
import { studioStore } from '../studio/store.mjs';
import { hermes } from '../studio/api.mjs';
import { pageStrings, onLocaleChange } from '../studio/i18n.mjs';
import { agentNumber } from '../studio/speed.mjs';
import { IS_CAPIZ, onStudioCommand, nativeCall } from '../lib/studio-native.mjs';
import { capsuleState, capsuleClick, capsuleMenu, CAPSULE_IDS } from '../lib/composer-capsule.mjs';
import { roomRecipients, recipientNames, toggleRecipient, setEveryone } from '../lib/room-recipients.mjs';
import { stripInvisibles } from '../lib/text-safety.mjs';
import { BUILTIN_COMMANDS } from '../lib/commands.mjs';
import COMPOSER_STRINGS from './composer-strings.mjs';

/** Composer copy (keys studio.composer.*). */
export const ts = pageStrings('composer', COMPOSER_STRINGS);

// ---------------------------------------------------------------------------------------------------------------
// Pure part (node-tested)

export const FLAG_KEY = 'flags.composerV2'; // hs.studio.flags.composerV2
const FLAG_STORAGE_KEY = `hs.studio.${FLAG_KEY}`;

/** Ids the view keeps (DESIGN-3 §7.1); never removed or renamed. */
export const KEPT_IDS = Object.freeze(['composer', 'promptInput', 'sendButton', 'stopButton', 'steerButton', 'queueButton',
  'inlineSendButton', 'composerDropZone', 'agentPromptCard', 'queueNotice', 'runControlRecovery', 'foreignChatNotice',
  'firstPromptChips']);
/** The notice stack, in order: the approval/clarify card always first (§7.2). */
export const NOTICE_IDS = Object.freeze(['agentPromptCard', 'foreignChatNotice', 'queueNotice', 'gatewayQueueNotice', 'runControlRecovery']);
export const NOTICE_MAX = 2;
/** Column width (px) from which the meter shows its percentage and the pill its keycap (§7.10). */
export const WIDE_COLUMN = 600;
export const LINK_MAX = 2048;

/** The composerV2 flag (DESIGN-3 §16.2): Capiz only; a stored boolean wins, else on. */
export function composerEnabled({ studio = IS_CAPIZ, stored } = {}) {
  if (studio !== true) return false;
  return typeof stored === 'boolean' ? stored : true;
}

const LABEL_KEYS = Object.freeze({ send: 'send', stop: 'stop', steer: 'steer', queue: 'queue', steering: 'steering', new_chat: 'newChat' });
const ARIA_KEYS = Object.freeze({ send: 'ariaSend', stop_reply: 'ariaStopReply', steer_reply: 'ariaSteerReply', queue: 'ariaQueue', stop_room: 'ariaStopRoom', new_chat: 'ariaNewChat', steering: 'ariaSteering' });
const TIP_KEYS = Object.freeze({ not_connected: 'tipNotConnected', read_only: 'tipReadOnly', agent_gone: 'tipAgentGone' });
const KEYCAPS = Object.freeze({ stop: 'keyStop', steer: 'keyReturn', queue: 'keyReturn', new_chat: 'keyReturn' });
const MENU_TITLES = Object.freeze({ steer: 'menuSteer', queue: 'menuQueue', btw: 'menuBtw', stop: 'menuStop' });

/** A capsule state from an id alone (an `hs:composer-state` that carries only the id). */
const ID_INPUTS = Object.freeze({
  foreign_read_only: { foreignReadOnly: true },
  read_only: { readOnlyTest: true },
  agent_gone: { agentGone: true },
  routine_results: { connected: true, routineResults: true },
  not_connected: { connected: false },
  room_answering: { connected: true, room: true, roomAnswering: true },
  steer_in_flight: { connected: true, sending: true, steerInFlight: true, draftText: 'x' },
  running_empty: { connected: true, sending: true },
  running_steer: { connected: true, sending: true, draftText: 'x', canSteer: true },
  running_queue: { connected: true, sending: true, draftText: 'x', canSteer: false },
  idle_draft: { connected: true, draftText: 'x' },
  idle_empty: { connected: true },
});

/** Normalise whatever chat-core sent as `capsule` (a capsuleState object or an id) into a capsuleState result. */
export function capsuleFrom(value, fallbackInput = {}) {
  if (value && typeof value === 'object' && typeof value.id === 'string' && CAPSULE_IDS.includes(value.id)) {
    return capsuleState(value.input && typeof value.input === 'object' ? value.input : { ...ID_INPUTS[value.id], draftText: value.hasText ? 'x' : (ID_INPUTS[value.id].draftText || ''), attachmentCount: value.hasDraft && !value.hasText ? 1 : 0 });
  }
  if (typeof value === 'string' && CAPSULE_IDS.includes(value)) return capsuleState(ID_INPUTS[value]);
  return capsuleState(fallbackInput);
}

/**
 * What the action control shows for a capsule state (pure). `width` = the card's width (px). → { id, kind
 * (circle|pill|split|notice), label (visible text; '' for the circle), aria, keycap, tooltip, glyph, fill, disabled,
 * busy, smallStop, menu:[{id, title, key} | {separator}] }.
 */
export function controlView(capsule, { name = '', width = 820, t = ts } = {}) {
  const state = capsule && typeof capsule.id === 'string' ? capsule : capsuleState({});
  const shown = kit.cleanText(name, 48) || t('agentFallback');
  const wide = Number(width) >= WIDE_COLUMN;
  const labelText = state.kind === 'circle' || state.kind === 'notice' ? '' : t(LABEL_KEYS[state.label] || 'send');
  const keycapKey = state.kind === 'circle' || state.kind === 'notice' ? '' : (KEYCAPS[state.label] || '');
  const menuKeys = { steer: t('keyReturn'), queue: state.id === 'running_steer' ? t('keyOptionReturn') : t('keyReturn'), stop: t('keyStop'), btw: '' };
  return {
    id: state.id,
    kind: state.kind,
    label: labelText,
    aria: state.aria ? t(ARIA_KEYS[state.aria] || 'ariaSend', { name: shown }) : '',
    keycap: wide && keycapKey ? t(keycapKey) : '',
    tooltip: state.tooltip ? t(TIP_KEYS[state.tooltip] || 'tipNotConnected', { name: shown }) : '',
    keyshortcuts: state.keyshortcuts || '',
    glyph: state.glyph,
    fill: state.fill,
    disabled: state.disabled === true,
    busy: state.busy === true,
    smallStop: state.smallStop === true,
    menu: capsuleMenu(state).map((id) => (id === '-' ? { separator: true } : { id, title: t(MENU_TITLES[id] || 'menuSteer'), key: menuKeys[id] || '' })),
  };
}

/** The context meter (§7.6, §7.10; pure). → { hidden, showValue, tone, pct, text, tooltip, label }. */
export function meterView({ pct, width = 820, unsaved = false, t = ts } = {}) {
  const raw = Number(pct);
  const known = pct !== null && pct !== undefined && pct !== '' && Number.isFinite(raw);
  const value = known ? Math.min(100, Math.max(0, Math.round(raw))) : 0;
  const tone = value >= 95 ? 'danger' : (value >= 80 ? 'warn' : 'normal');
  const tooltip = value >= 80 ? `${t('meterTip', { n: value })}. ${t('meterFull')}` : t('meterTip', { n: value });
  return {
    hidden: unsaved === true || !known,
    showValue: Number(width) >= WIDE_COLUMN,
    tone,
    pct: value,
    text: `${value}%`,
    tooltip,
    label: `${t('meterLabel')}: ${tooltip}`,
  };
}

/** The field's placeholder (§7.13; pure). */
export function placeholderFor({ kind = 'regular', name = '', thread = '', capsuleId = '', listening = false, t = ts } = {}) {
  const shown = kit.cleanText(name, 48) || t('agentFallback');
  if (listening) return t('placeholderListening');
  if (capsuleId === 'routine_results') return t('placeholderRoutine');
  if (capsuleId === 'not_connected') return t('placeholderOffline');
  if (kind === 'room') return thread ? t('placeholderThread', { thread: kit.cleanText(thread, 48) }) : t('placeholderRoom');
  if (['running_empty', 'running_steer', 'running_queue', 'steer_in_flight'].includes(capsuleId)) return t('placeholderRunning', { name: shown });
  return t('placeholderAgent', { name: shown });
}

/** The field's description (§7.12; pure): what Return does now. */
export function describeFor(capsuleId, t = ts) {
  if (capsuleId === 'running_steer' || capsuleId === 'steer_in_flight') return t('describeRunning');
  if (capsuleId === 'running_queue') return t('describeQueue');
  return t('describeIdle');
}

/**
 * Which notices show (pure). entries: [{id, shown}] in stack order. The approval/clarify card (agentPromptCard) is
 * always first and always visible; at most `max` show unless expanded. → { order, visible, collapsed, more }.
 */
export function noticeLayout(entries = [], { expanded = false, max = NOTICE_MAX } = {}) {
  const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry && typeof entry.id === 'string');
  const order = [...list.filter((entry) => entry.id === 'agentPromptCard'), ...list.filter((entry) => entry.id !== 'agentPromptCard')];
  const shown = order.filter((entry) => entry.shown === true).map((entry) => entry.id);
  const limit = expanded ? shown.length : Math.max(1, Math.floor(Number(max)) || NOTICE_MAX);
  const visible = shown.slice(0, limit);
  const collapsed = shown.slice(limit);
  return { order: order.map((entry) => entry.id), visible, collapsed, more: collapsed.length };
}

function typedHostOf(text) {
  const match = /^[a-z][a-z0-9+.-]*:\/{0,2}([^/?#]*)/i.exec(text);
  const authority = match ? match[1] : '';
  const host = authority.replace(/^\[|\](?::\d*)?$/g, '').replace(/:\d*$/, '');
  return host.toLowerCase();
}

/**
 * Add a Link rules (§7.4, EXTRAS §E5.2; pure): https, or http shown "Not secure"; `javascript:`, `data:`, `file:` and
 * every custom scheme refused; no spaces, hidden characters, credentials or empty hosts. Capiz never fetches it.
 * → { ok:true, url, insecure, host (as typed), asciiHost, path, idn } | { ok:false, code }.
 */
export function validateLink(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > LINK_MAX) return { ok: false, code: 'invalid' };
  if (/\s/u.test(text)) return { ok: false, code: 'invalid' };
  if (stripInvisibles(text) !== text) return { ok: false, code: 'hidden' };
  let url;
  try { url = new URL(text); } catch { return { ok: false, code: 'invalid' }; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, code: 'scheme' };
  if (!/^https?:\/\//i.test(text)) return { ok: false, code: 'invalid' };
  if (url.username || url.password) return { ok: false, code: 'credentials' };
  if (!url.hostname || url.hostname.length > 253) return { ok: false, code: 'invalid' };
  const typed = typedHostOf(text);
  const idn = [...typed].some((ch) => ch.codePointAt(0) > 0x7e) || /(^|\.)xn--/i.test(url.hostname);
  const path = url.pathname && url.pathname !== '/' ? url.pathname : '';
  return {
    ok: true,
    url: url.href,
    insecure: url.protocol === 'http:',
    host: kit.cleanText(typed || url.hostname, 80),
    asciiHost: url.hostname,
    path: kit.cleanText(path, 60),
    idn,
  };
}

const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
export const PALETTE_SECTIONS = Object.freeze(['run', 'chat', 'agent', 'skills', 'studio']);

/** Section titles for the "/" palette. */
export function paletteSectionTitle(section, { name = '', t = ts } = {}) {
  const shown = kit.cleanText(name, 48) || t('agentFallback');
  return {
    run: t('sectionRun'), chat: t('sectionChat'), agent: t('sectionAgent'), skills: t('sectionSkills', { name: shown }), studio: t('sectionStudio'),
  }[section] || '';
}

/**
 * kit.palette sections from `__hsApp.paletteCommands()` rows `[{section, id, token, title, run}]` (pure). Tokens must
 * be plain command names; titles are cleaned (≤ 200) and set as text by the kit; unknown sections and runs are
 * dropped; at most 300 items.
 */
export function paletteSectionsFrom(rows = [], { name = '', t = ts } = {}) {
  const groups = new Map(PALETTE_SECTIONS.map((section) => [section, []]));
  let count = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (count >= 300) break;
    if (!row || typeof row !== 'object') continue;
    const section = PALETTE_SECTIONS.includes(row.section) ? row.section : '';
    const token = String(row.token ?? '').replace(/^\//, '');
    const run = row.run === 'native' || row.run === 'insert' || row.run === 'page' ? row.run : '';
    if (!section || !run || !TOKEN_RE.test(token)) continue;
    const id = kit.cleanText(row.id ?? token, 80) || token;
    groups.get(section).push({
      id: `${section}:${id}`,
      title: `/${token}`,
      subtitle: kit.cleanText(row.title, 200),
      keywords: [token],
      token,
      run,
      section,
      ref: id,
      page: section === 'studio' && typeof row.page === 'string' ? kit.cleanText(row.page, 40) : '',
    });
    count += 1;
  }
  return PALETTE_SECTIONS.map((section) => ({ id: section, title: paletteSectionTitle(section, { name, t }), items: groups.get(section) }))
    .filter((section) => section.items.length);
}

const FALLBACK_SECTIONS = Object.freeze({ steer: 'run', queue: 'run', btw: 'run', stop: 'run', new: 'chat', retry: 'chat', reset: 'chat', bg: 'chat', help: 'chat', model: 'agent', skills: 'agent' });

/**
 * The palette rows Capiz can offer without chat-core's `paletteCommands()` (pure): Capiz's subset of the native
 * commands (lib/commands.mjs; unsupported ones such as rollback and quit left out), Run only while a reply runs, and
 * the Capiz page jumps. Commands that need text are inserted; the rest run.
 */
export function fallbackPaletteRows({ running = false, pages = [], name = '', t = ts } = {}) {
  const rows = [];
  for (const command of BUILTIN_COMMANDS) {
    const section = FALLBACK_SECTIONS[command?.name];
    if (!section || command.kind !== 'native' || command.action === 'unsupported') continue;
    if (section === 'run' && !running) continue;
    rows.push({ section, id: command.name, token: command.name, title: t(`cmd_${command.name}`, { name: kit.cleanText(name, 48) || t('agentFallback') }), run: command.requiresInput ? 'insert' : 'native' });
  }
  for (const page of Array.isArray(pages) ? pages.slice(0, 40) : []) {
    const id = String(page?.id || '');
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(id) || id === 'chat' || page.place === 'dev') continue;
    rows.push({ section: 'studio', id: `page-${id}`, token: id, title: t('cmd_page', { page: kit.cleanText(page.title, 40) || id }), run: 'page', page: id });
  }
  return rows;
}

/** The "/query" token the caret is in, when it starts an otherwise empty line (pure). → { query, start, end } | null. */
export function slashQuery(value = '', caret = String(value).length) {
  const text = String(value ?? '');
  const at = Math.max(0, Math.min(text.length, Math.floor(Number(caret)) || 0));
  const lineStart = text.lastIndexOf('\n', at - 1) + 1;
  let lineEnd = text.indexOf('\n', at);
  if (lineEnd < 0) lineEnd = text.length;
  if (text.slice(at, lineEnd).trim()) return null;
  const head = text.slice(lineStart, at);
  const match = /^\/([A-Za-z0-9_.:-]{0,64})$/.exec(head);
  return match ? { query: match[1], start: lineStart, end: at } : null;
}

/** Replace the "/query" token with "/token " (pure). → { value, caret }. */
export function insertToken(value = '', range = null, token = '') {
  const text = String(value ?? '');
  const clean = TOKEN_RE.test(String(token)) ? String(token) : '';
  if (!clean) return { value: text, caret: text.length };
  const start = range && Number.isInteger(range.start) ? range.start : text.length;
  const end = range && Number.isInteger(range.end) ? range.end : text.length;
  const insert = `/${clean} `;
  return { value: `${text.slice(0, start)}${insert}${text.slice(end)}`, caret: start + insert.length };
}

/**
 * The room's "@query" token right before the caret: "@" at the start or after a space, then letters, digits, "_" or
 * "-", and nothing but a space (or the end) after the caret (pure; §7.11, s3-fix s3-rev-a11y-4). → { query, start, end } | null.
 */
export function mentionQuery(value = '', caret = String(value).length) {
  const text = String(value ?? '');
  const at = Math.max(0, Math.min(text.length, Math.floor(Number(caret)) || 0));
  if (!at) return null;
  const after = text.charAt(at);
  if (after && !/\s/.test(after)) return null;
  const sign = text.lastIndexOf('@', at - 1);
  if (sign < 0 || at - sign - 1 > 64) return null;
  const before = sign > 0 ? text.charAt(sign - 1) : '';
  if (before && !/\s/.test(before)) return null;
  const query = text.slice(sign + 1, at);
  return /^[A-Za-z0-9_-]*$/.test(query) ? { query, start: sign, end: at } : null;
}

const MENTION_TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Replace the "@query" token with "@handle " (pure). → { value, caret }. */
export function insertMention(value = '', range = null, token = '') {
  const text = String(value ?? '');
  const clean = MENTION_TOKEN_RE.test(String(token)) ? String(token) : '';
  if (!clean) return { value: text, caret: text.length };
  const start = range && Number.isInteger(range.start) ? range.start : text.length;
  const end = range && Number.isInteger(range.end) ? range.end : text.length;
  const insert = `@${clean} `;
  return { value: `${text.slice(0, start)}${insert}${text.slice(end)}`, caret: start + insert.length };
}

/** The room's members, then everyone, as one palette section (pure). Items carry `token` (the handle) and `profile`. */
export function mentionSections(members = [], { t = ts } = {}) {
  const items = [];
  const seen = new Set();
  for (const member of Array.isArray(members) ? members.slice(0, 16) : []) {
    const profile = String(member?.profile ?? '');
    if (!MENTION_TOKEN_RE.test(profile) || seen.has(profile)) continue;
    seen.add(profile);
    items.push({ id: `m-${profile}`, title: kit.cleanText(member.title, 48) || profile, subtitle: `@${profile}`, keywords: [profile], token: profile, profile });
  }
  if (!seen.has('everyone')) items.push({ id: 'm-everyone', title: t('mentionEveryone'), subtitle: '@everyone', keywords: ['everyone', 'all'], token: 'everyone', profile: '' });
  return [{ id: 'mention', title: t('mentionTitle'), items }];
}

/** The "+" menu (§7.4; pure). → kit.showMenu items (ids: attach-files, attach-folder, add-link, capture-screen, snippet:<n>, commands). */
export function plusMenuItems({ inRoom = false, captureAvailable = false, snippets = [], t = ts } = {}) {
  const reason = inRoom ? t('roomsTextOnly') : '';
  const items = [
    { id: 'attach-files', title: t('attachFiles'), subtitle: '⇧⌘A', enabled: !inRoom, disabledReason: reason },
    { id: 'attach-folder', title: t('attachFolder'), enabled: !inRoom, disabledReason: reason },
    { id: 'add-link', title: t('addLink') },
  ];
  if (captureAvailable === true) items.push({ id: 'capture-screen', title: t('captureScreen'), subtitle: '⇧⌘S', enabled: !inRoom, disabledReason: reason });
  const saved = (Array.isArray(snippets) ? snippets : []).slice(0, 12).map((text, index) => ({ id: `snippet:${index}`, title: kit.cleanText(text, 60) })).filter((item) => item.title);
  if (saved.length) items.push({ separator: true }, { id: 'saved-header', title: t('savedPrompts'), header: true }, ...saved);
  items.push({ separator: true }, { id: 'commands', title: t('commands'), subtitle: '⌘/' });
  return items;
}

/**
 * The To token's menu (§7.6; pure). kind: 'new' (unsent chat), 'existing' (a chat or direct chat), 'room'. agents:
 * [{profile, title}]; current: the agent id; members/recipients for rooms. → kit.showMenu items with ids
 * agent:<id>, other, manage, newchat:<id>, customise, show, everyone, member:<id>.
 */
export function toMenuItems({ kind = 'new', agents = [], current = '', members = [], recipients = null, t = ts } = {}) {
  const list = (Array.isArray(agents) ? agents : []).filter((agent) => agent && typeof agent.profile === 'string').slice(0, 40);
  const nameOf = (agent) => kit.cleanText(agent?.title, 48) || agent?.profile || '';
  const me = list.find((agent) => agent.profile === current) || { profile: current, title: current };
  if (kind === 'room') {
    const named = new Set(recipients && recipients.kind === 'some' ? recipients.profiles : []);
    return [
      { id: 'everyone', title: t('everyone'), checked: named.size === 0 },
      { separator: true },
      ...(Array.isArray(members) ? members : []).slice(0, 12).map((member) => ({ id: `member:${member.profile}`, title: nameOf(member), checked: named.has(member.profile) })),
    ];
  }
  if (kind === 'new') {
    return [
      { id: 'send-to', title: t('menuSendTo'), header: true },
      ...list.map((agent) => ({ id: `agent:${agent.profile}`, title: nameOf(agent), checked: agent.profile === current })),
      { id: 'other', title: t('menuOtherAgent') },
      { separator: true },
      { id: 'manage', title: t('menuManageAgents') },
    ];
  }
  const others = list.filter((agent) => agent.profile !== current);
  return [
    { id: `newchat:${me.profile}`, title: t('menuNewChatWith', { name: nameOf(me) }) },
    ...(others.length ? [{ id: 'newchat-header', title: t('menuNewChatWithHeader'), header: true }, ...others.map((agent) => ({ id: `newchat:${agent.profile}`, title: nameOf(agent) }))] : []),
    { separator: true },
    { id: 'customise', title: t('menuCustomise', { name: nameOf(me) }) },
    { id: 'show', title: t('menuShowInAgents') },
  ];
}

const TILE_KINDS = Object.freeze({ image: 'image', capture: 'capture', link: 'link', file: 'file', folder: 'file', text: 'file' });
const TILE_CAPSULES = Object.freeze({ from_internet: 'fromInternet', location_removed: 'locationRemoved', not_secure: 'linkInsecure' });

/**
 * A shelf tile from chat-core's `attachments[]` entry (pure; DESIGN-3 §7.2): pictures as thumbnails, captures as
 * "Screen · {app}", links as "Link: {host}{path}", files by name and size; capsules as words. Unknown fields are
 * ignored; thumbnails only as data: images (kit checks again).
 */
export function tileView(tile, t = ts) {
  if (!tile || typeof tile !== 'object') return null;
  const id = kit.cleanText(tile.id, 80);
  if (!id) return null;
  const kind = TILE_KINDS[tile.kind] || 'file';
  let name = kit.cleanText(tile.name, 120) || id;
  if (kind === 'capture') name = t('tileScreen', { app: kit.cleanText(tile.app, 64) || name });
  if (kind === 'link') {
    const link = validateLink(typeof tile.url === 'string' ? tile.url : '');
    if (link.ok) name = t('tileLink', { host: link.host, path: link.path });
  }
  const capsules = (Array.isArray(tile.capsules) ? tile.capsules : []).slice(0, 3).map((code) => TILE_CAPSULES[code]).filter(Boolean)
    .map((key) => ({ text: t(key), tone: key === 'linkInsecure' ? 'warn' : 'neutral' }));
  const size = Number(tile.size);
  return {
    id,
    kind,
    name,
    size: kind === 'link' || !Number.isFinite(size) || size <= 0 ? null : size,
    thumb: typeof tile.thumb === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(tile.thumb) ? tile.thumb : '',
    capsules,
    error: tile.error ? t('couldNotAttach') : '',
    canPreview: tile.canPreview === true && kind !== 'link',
  };
}

/** The live-region line for a run change, once per reply (§7.12; pure). */
export function liveLine(event, { name = '', t = ts } = {}) {
  const shown = kit.cleanText(name, 48) || t('agentFallback');
  return { replying: t('liveReplying', { name: shown }), stopped: t('liveStopped'), steer: t('liveSteer'), queued: t('liveQueued') }[event] || '';
}

/** Capsule input from what chat-core already keeps in the DOM (used until chat-core sends hs:composer-state). */
export function capsuleInputFromSnapshot(snap = {}) {
  const s = snap && typeof snap === 'object' ? snap : {};
  const sending = s.sending === true && s.room !== true;
  return {
    connected: s.connected === true,
    startupReady: s.startupReady !== false,
    sending,
    draftText: String(s.draftText ?? ''),
    attachmentCount: Math.max(0, Math.floor(Number(s.attachmentCount) || 0)),
    canSteer: s.canSteer !== false,
    steerInFlight: sending && s.steerInFlight === true,
    room: s.room === true,
    roomAnswering: s.room === true && s.roomAnswering === true,
    readOnlyTest: s.readOnly === true,
    routineResults: s.routineResults === true,
    foreignReadOnly: s.foreign === true,
    agentGone: s.agentGone === true,
  };
}

/** The chat column's rectangle (viewport coordinates): the composer card's left/right, from the transcript's top to
 *  the card's bottom. Every composer popover anchors inside it (DESIGN-3 R3). */
export function chatColumnRect(root = globalThis.document) {
  const d = root;
  if (!d || typeof d.getElementById !== 'function') return null;
  const card = d.getElementById('hsComposerCard') || d.getElementById('composer');
  const scroller = d.getElementById('appScroll');
  const c = card?.getBoundingClientRect?.();
  if (!c || !c.width) return null;
  const s = scroller?.getBoundingClientRect?.();
  const top = s && s.height ? s.top : 0;
  return { left: Math.round(c.left), right: Math.round(c.right), top: Math.round(top), bottom: Math.round(c.bottom), width: Math.round(c.width), height: Math.round(c.bottom - top) };
}

/**
 * The drop card for the target under the pointer (pure; DESIGN-3 §7.8, §9.5; K1S-1). `target` is chat-core's
 * `__hsApp.dropTargetAt(x, y)` answer for that point (null = nothing there takes the drop). The card never guesses:
 * the composer names the target's own agent, agents and chats show chat-core's label, rooms are refused, and over the
 * chat column with no target the card refuses (with a hint when the message box would take the files). Elsewhere, and
 * for the open card's picture well (it marks itself), no card. → { show, refused, title, sub }.
 */
export function dropCardView(target, { inColumn = false, composerTakes = false, count = 0, agentName = (id) => id, t = ts } = {}) {
  const none = { show: false, refused: false, title: '', sub: '' };
  const n = Math.max(0, Math.min(99, Math.floor(Number(count) || 0)));
  const withExtras = (parts) => {
    if (n > 0) parts.push(t('dropItems', { count: n }));
    parts.push(t('dropChecked'));
    return parts.join(' · ');
  };
  const kind = target && typeof target === 'object' ? String(target.kind || '') : '';
  if (kind === 'composer') {
    const id = cleanId(target.agent);
    const name = id ? (kit.cleanText(agentName(id), 48) || id) : '';
    return { show: true, refused: false, title: t('dropTitle'), sub: withExtras(name ? [t('dropFor', { name })] : []) };
  }
  if (kind === 'room') return { show: true, refused: true, title: t('roomsTextOnly'), sub: '' };
  if (kind === 'agent' || kind === 'chat') {
    const label = kit.cleanText(target.label, 120);
    return label ? { show: true, refused: false, title: label, sub: withExtras([]) } : none;
  }
  if (!kind && inColumn) return { show: true, refused: true, title: t('dropNotHere'), sub: composerTakes ? t('dropHint') : '' };
  return none;
}

// ---------------------------------------------------------------------------------------------------------------
// DOM part (Capiz only)

const view = {
  installed: false,
  live: false,
  sim: null,
  flagStored: undefined,
  tiles: '',
  moved: [],
  added: [],
  attrs: [],
  observers: [],
  cleanups: [],
  els: {},
  latest: null,
  latestAt: 0,
  frame: 0,
  capsule: null,
  control: null,
  ctx: null,
  toSignature: '',
  noticesExpanded: false,
  lastRunning: false,
  lastStopAsked: 0,
  palette: null,
  paletteMode: '',
  mentions: null,
  linkPop: null,
  ownPlaceholder: '',
  chatPlaceholder: '',
  drag: { depth: 0, shown: false, x: NaN, y: NaN, at: 0 },
  width: 820,
};

function doc() { return globalThis.document; }
function byId(id) { return doc()?.getElementById(id) || null; }
/** The read-only test (the guard, or the harness preview), as every Capiz surface reads it. */
function readOnlyOn() {
  try { if (hermes.readOnly === true) return true; } catch { /* api not ready */ }
  try { if (globalThis.__HS_BOOT?.readOnly === true) return true; } catch { /* no boot */ }
  return false;
}
function appHooks() {
  const hooks = globalThis.__hsApp;
  return hooks && typeof hooks === 'object' ? hooks : null;
}
function callHook(name, ...args) {
  const hooks = appHooks();
  const fn = hooks?.[name];
  if (typeof fn !== 'function') return { called: false, result: undefined };
  try {
    const result = fn.apply(hooks, args);
    if (result && typeof result.catch === 'function') result.catch(() => console.warn(`Capiz composer: __hsApp.${name} failed`));
    return { called: true, result };
  } catch {
    console.warn(`Capiz composer: __hsApp.${name} failed`);
    return { called: false, result: undefined };
  }
}
function teamHook(name) {
  const fn = globalThis.__hsTeam?.[name];
  return typeof fn === 'function' ? fn : null;
}
function goToPage(page, params = {}) {
  try { return Boolean(globalThis.Capiz?.command?.('open-page', { page: String(page), params })); } catch { return false; }
}
function toast(options) {
  if (callHook('toast', options).called) return;
  try { kit.toast(options); } catch { /* no toast layer */ }
}

let stylesLinked = false;
function ensureStyles() {
  const d = doc();
  if (stylesLinked || !d?.head) return;
  stylesLinked = true;
  for (const file of ['../studio/kit.css', './composer.css']) {
    const href = new URL(file, import.meta.url).href;
    if ([...d.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.href === href)) continue;
    const link = d.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    d.head.append(link);
  }
}

function move(node, parent, before = null) {
  if (!node || !parent) return;
  view.moved.push({ node, parent: node.parentNode, next: node.nextSibling });
  parent.insertBefore(node, before);
}
function add(node) { view.added.push(node); return node; }
function setAttr(node, name, value) {
  if (!node) return;
  view.attrs.push({ node, name, had: node.hasAttribute(name), value: node.getAttribute(name) });
  if (value === null) node.removeAttribute(name); else node.setAttribute(name, value);
}
function listen(target, type, fn, options) {
  if (!target) return;
  target.addEventListener(type, fn, options);
  view.cleanups.push(() => target.removeEventListener(type, fn, options));
}
function observe(target, fn, options) {
  if (!target || typeof globalThis.MutationObserver !== 'function') return;
  const observer = new globalThis.MutationObserver(fn);
  observer.observe(target, options);
  view.observers.push(observer);
}

function schedule() {
  if (!view.installed || view.frame) return;
  // rAF-coalesced; a hidden (occluded) window runs no animation frames, so a timer keeps names and labels current there.
  const hidden = doc()?.visibilityState === 'hidden' || typeof globalThis.requestAnimationFrame !== 'function';
  const run = () => {
    view.frame = 0;
    try { render(); } catch (error) { console.warn('Capiz composer: render failed', error?.message); }
  };
  view.frame = hidden ? setTimeout(run, 32) : globalThis.requestAnimationFrame(run);
}

/** The capsule right now (read at the moment of a click, so the control always does what Return would do). */
function freshCapsule() {
  try {
    const ctx = readContext();
    view.ctx = ctx;
    view.capsule = currentCapsule(ctx);
  } catch { /* keep the last one */ }
  return view.capsule || capsuleState({});
}

// ---------- context ----------

function cleanId(value) {
  const id = String(value ?? '');
  return /^[A-Za-z0-9._-]{1,64}$/.test(id) ? id : '';
}

const DRAFT_ID_RE = /^hermes-browser-extension-\d{14}-[0-9a-f]{6}$/i;
/** A new chat Hermes has not created yet: no id, or chat-core's draft id with nothing in the transcript (S2.10). */
function isUnsavedChat(sessionId) {
  const id = String(sessionId || '').trim();
  if (!id) return true;
  if (!DRAFT_ID_RE.test(id)) return false;
  return !byId('messages')?.childElementCount;
}

/** chat-core's composer state right now (`__hsApp.composerState()`, C2), else the last hs:composer-state if fresh. */
function liveDetail() {
  const live = callHook('composerState');
  view.live = Boolean(live.called && live.result && typeof live.result === 'object');
  if (view.live) return live.result;
  return view.latest && Date.now() - view.latestAt < 600_000 ? view.latest : null;
}

function readContext() {
  const app = appHooks();
  let state = {};
  try { state = app?.getState?.() || {}; } catch { state = {}; }
  let team = {};
  try { team = app?.getTeam?.() || {}; } catch { team = {}; }
  let kind = 'regular';
  try { kind = String(app?.conversationKind?.() || 'regular'); } catch { kind = 'regular'; }
  const detail = view.sim || liveDetail();
  const recipient = detail?.recipient && typeof detail.recipient === 'object' ? detail.recipient : null;
  if (recipient && ['room', 'direct', 'regular', 'agent'].includes(recipient.kind)) kind = recipient.kind === 'agent' ? 'regular' : recipient.kind;
  const agents = (Array.isArray(team.agents) ? team.agents : []).slice(0, 200).map((agent) => {
    const profile = cleanId(agent?.profile);
    if (!profile) return null;
    return { profile, title: kit.cleanText(agent.title, 48) || profile, picture: agent.picture && typeof agent.picture === 'object' ? agent.picture : null, available: agent?.state?.available !== false };
  }).filter(Boolean);
  const profile = cleanId(detail?.recipient?.profile) || cleanId(state.profile) || 'default';
  const agent = agents.find((entry) => entry.profile === profile) || { profile, title: profile, picture: null, available: true };
  const rooms = Array.isArray(team.rooms) ? team.rooms : [];
  const room = kind === 'room' ? (rooms.find((entry) => entry?.state?.open) || null) : null;
  const threads = Array.isArray(room?.threads) ? room.threads : [];
  // The main thread is the room itself, not a thread (getTeam lists it as id 'main').
  let thread = room ? threads.find((entry) => entry && entry.current === true && entry.id !== 'main') || null : null;
  if (room && recipient && recipient.kind === 'room') {
    thread = recipient.thread && typeof recipient.thread === 'object' && recipient.thread.id && recipient.thread.id !== 'main'
      ? { id: kit.cleanText(recipient.thread.id, 200), title: kit.cleanText(recipient.thread.title, 80) } : null;
  }
  const members = room ? (Array.isArray(room.members) ? room.members : []).slice(0, 12).map((id) => {
    const found = agents.find((entry) => entry.profile === id);
    return found ? { profile: found.profile, name: found.profile, title: found.title, picture: found.picture } : (cleanId(id) ? { profile: id, name: id, title: id, picture: null } : null);
  }).filter(Boolean) : [];
  return {
    state,
    kind: room ? 'room' : (kind === 'room' ? 'room' : kind),
    agents,
    agent,
    room,
    roomId: room ? kit.cleanText(room.id, 128) : '',
    roomWorking: room?.state?.working === true,
    thread,
    members,
    unsaved: recipient && recipient.kind !== 'room' && typeof recipient.canChange === 'boolean' ? recipient.canChange : isUnsavedChat(state.sessionId),
    connected: state.connected === true,
    busy: state.busy === true,
    detail,
  };
}

function domSnapshot(ctx) {
  const e = view.els;
  const body = doc().body;
  const send = byId('sendButton');
  const stop = byId('stopButton');
  const zone = byId('composerDropZone');
  const input = byId('promptInput');
  const running = Boolean(body?.classList.contains('turn-running'));
  const mainSteers = Boolean(send?.classList.contains('hs-main-steer'));
  return {
    connected: ctx.connected,
    startupReady: !body?.classList.contains('startup-active'),
    sending: running,
    draftText: input?.value || '',
    attachmentCount: e.shelf ? e.shelf.querySelectorAll('.attachment-pill').length : 0,
    canSteer: Boolean(zone?.classList.contains('can-steer')) || mainSteers,
    steerInFlight: running && mainSteers && Boolean(send?.disabled),
    room: ctx.kind === 'room',
    roomAnswering: ctx.kind === 'room' && (ctx.roomWorking || (stop && !stop.hidden && !stop.disabled)),
    readOnly: readOnlyOn(),
    foreign: Boolean(byId('foreignChatNotice') && !byId('foreignChatNotice').hidden),
    agentGone: ctx.kind !== 'room' && ctx.agent && ctx.agent.available === false && !ctx.unsaved,
  };
}

function currentCapsule(ctx) {
  const fallback = capsuleInputFromSnapshot(domSnapshot(ctx));
  const detail = ctx.detail;
  if (detail && detail.capsule && typeof detail.capsule === 'object' && view.live) return capsuleFrom(detail.capsule, fallback);
  if (detail && detail.capsule !== undefined) {
    // chat-core's word wins for the state; the draft facts are re-read so the label never lags a keystroke.
    const capsule = capsuleFrom(detail.capsule, fallback);
    if (capsule.id === 'idle_empty' || capsule.id === 'idle_draft') return capsuleState({ ...fallback, sending: false });
    return capsule;
  }
  return capsuleState(fallback);
}

// ---------- building ----------

function svgGlyph(name, size = 16) {
  return kit.icon(name, { size });
}

function buildCard() {
  const form = byId('composer');
  const e = view.els;
  e.form = form;
  e.input = byId('promptInput');
  e.dock = form.closest('.bottom-dock') || form.parentElement;

  e.notices = add(kit.h('div', { class: 'hs-cmp-notices', id: 'hsComposerNotices' }));
  for (const id of NOTICE_IDS) move(byId(id), e.notices);
  e.more = kit.h('button', { class: 'hs-cmp-notices-more', hidden: true, on: { click: () => { view.noticesExpanded = !view.noticesExpanded; schedule(); } } });
  e.notices.append(e.more);

  e.card = add(kit.h('div', { class: 'hs-cmp-card', id: 'hsComposerCard' }));
  e.tobar = kit.h('div', { class: 'hs-cmp-tobar', role: 'group', aria: { label: ts('toGroup') } });
  e.toCaption = kit.h('span', { class: 'hs-cmp-to-caption', text: ts('to'), attrs: { 'aria-hidden': 'true' } });
  e.threadText = kit.h('span', { class: 'hs-cmp-thread-text' });
  e.threadClose = kit.h('button', { class: 'hs-cmp-thread-close', aria: { label: ts('leaveThread') }, on: { click: leaveThread } }, svgGlyph('close', 12));
  e.thread = kit.h('span', { class: 'hs-cmp-thread', hidden: true }, svgGlyph('thread', 12), e.threadText, e.threadClose);
  e.toAvatar = kit.h('span', { class: 'hs-cmp-to-avatar' });
  e.toName = kit.h('span', { class: 'hs-cmp-to-name' });
  e.toCaret = kit.h('span', { class: 'hs-cmp-caret', attrs: { 'aria-hidden': 'true' } }, svgGlyph('chevron-down', 10));
  e.to = kit.h('button', { class: 'hs-cmp-to', id: 'hsComposerTo', aria: { haspopup: 'menu' }, on: { click: openToMenu } }, e.toAvatar, e.toName, e.toCaret);
  e.dot = kit.h('span', { class: 'hs-cmp-dot', text: '·', attrs: { 'aria-hidden': 'true' } });
  e.model = byId('modelMenuButton');
  e.spacer = kit.h('span', { class: 'hs-cmp-flex' });
  e.status = kit.h('span', { class: 'hs-cmp-status', hidden: true });
  e.meter = byId('contextBarButton');
  e.tobar.append(e.thread, e.toCaption, e.to, e.dot);
  if (e.model) move(e.model, e.tobar);
  e.tobar.append(e.spacer, e.status, agentNumber());
  if (e.meter) move(e.meter, e.tobar);
  e.hair = kit.h('div', { class: 'hs-cmp-hair', attrs: { 'aria-hidden': 'true' } });

  e.tiles = kit.h('div', { class: 'hs-cmp-shelf', id: 'hsComposerShelf', role: 'list', hidden: true });
  e.shelf = byId('attachmentList');
  e.zone = byId('composerDropZone');

  e.actions = kit.h('div', { class: 'hs-cmp-actions' });
  e.plus = kit.h('button', { class: 'hs-cmp-round hs-cmp-plus', id: 'hsComposerPlus', aria: { label: ts('plus'), haspopup: 'menu' }, title: ts('plus'), on: { click: (event) => openPlusMenu(event) } }, svgGlyph('plus', 16));
  e.mic = byId('voiceButton');
  e.voice = byId('voiceActivity');
  e.voiceDone = kit.h('button', { class: 'hs-cmp-voice-done', id: 'hsComposerVoiceDone', hidden: true, text: ts('done'), on: { click: () => byId('voiceButton')?.click() } });
  e.voiceWriting = kit.h('span', { class: 'hs-cmp-voice-writing', hidden: true }, kit.spinner({ size: 12 }), kit.h('span', { text: ts('writing') }));
  e.stop = kit.h('button', { class: 'hs-cmp-round hs-cmp-stop', id: 'hsComposerStop', hidden: true, aria: { label: ts('ariaStopReply'), keyshortcuts: 'Meta+Period' }, title: `${ts('ariaStopReply')} ${ts('keyStop')}`, on: { click: () => perform('stop') } }, svgGlyph('stop', 12));
  e.actionGlyph = kit.h('span', { class: 'hs-cmp-action-glyph', attrs: { 'aria-hidden': 'true' } });
  e.actionLabel = kit.h('span', { class: 'hs-cmp-action-label' });
  e.actionKey = kit.h('kbd', { class: 'hs-cmp-action-key', attrs: { 'aria-hidden': 'true' } });
  e.action = kit.h('button', { class: 'hs-cmp-action-main', id: 'hsComposerAction', on: { click: onActionClick, contextmenu: onActionMenu, keydown: onActionKey } }, e.actionGlyph, e.actionLabel, e.actionKey);
  e.actionMore = kit.h('button', { class: 'hs-cmp-action-more', id: 'hsComposerActionMore', tabIndex: -1, hidden: true, aria: { haspopup: 'menu', label: ts('moreActions') }, on: { click: onActionMenu } }, svgGlyph('chevron-down', 10));
  e.actionGroup = kit.h('div', { class: 'hs-cmp-action', id: 'hsComposerActionGroup' }, e.action, e.actionMore);
  e.actions.append(e.plus);
  if (e.mic) move(e.mic, e.actions);
  if (e.voice) move(e.voice, e.actions);
  e.actions.append(e.voiceDone, e.voiceWriting, kit.h('span', { class: 'hs-cmp-flex' }), e.stop, e.actionGroup);

  e.card.append(e.tobar, e.hair, e.tiles);
  if (e.shelf) move(e.shelf, e.card);
  if (e.zone) move(e.zone, e.card);
  e.card.append(e.actions);

  const anchor = form.querySelector(':scope > .composer-actions');
  form.insertBefore(e.notices, anchor);
  form.insertBefore(e.card, anchor);

  e.live = add(kit.h('div', { class: 'hs-k-visually-hidden', id: 'hsComposerLive', role: 'status', aria: { live: 'polite' } }));
  e.describe = add(kit.h('span', { class: 'hs-k-visually-hidden', id: 'hsComposerDescribe' }));
  form.append(e.live, e.describe);

  e.drop = add(kit.h('div', { class: 'hs-cmp-drop hs-ui', id: 'hsComposerDrop', hidden: true, attrs: { 'aria-hidden': 'true' } },
    kit.h('div', { class: 'hs-cmp-drop-scrim' }),
    kit.h('div', { class: 'hs-cmp-drop-card' }, kit.h('span', { class: 'hs-cmp-drop-glyph' }, svgGlyph('drop', 20)),
      kit.h('span', { class: 'hs-cmp-drop-text' }, kit.h('strong', { class: 'hs-cmp-drop-title' }), kit.h('span', { class: 'hs-cmp-drop-sub' })))));
  doc().body.append(e.drop);

  // Accessible names and descriptions (§7.12); originals restored on uninstall.
  setAttr(e.input, 'aria-describedby', 'hsComposerDescribe');
  setAttr(e.input, 'aria-label', ts('fieldLabel', { name: ts('agentFallback') }));
  setAttr(e.form, 'aria-label', ts('formLabel', { name: ts('agentFallback') }));
  if (e.shelf) {
    setAttr(e.shelf, 'role', 'list');
    setAttr(e.shelf, 'aria-label', ts('shelf', { count: 0 }));
  }
  if (e.meter) setAttr(e.meter, 'role', 'meter');
  if (e.mic) {
    setAttr(e.mic, 'aria-pressed', 'false');
  }
  view.chatPlaceholder = e.input.getAttribute('placeholder') || '';
}

// ---------- rendering ----------

function render() {
  const e = view.els;
  if (!view.installed || !e.card) return;
  const ctx = readContext();
  view.ctx = ctx;
  const width = Math.round(e.card.getBoundingClientRect().width) || view.width;
  view.width = width;
  const capsule = currentCapsule(ctx);
  view.capsule = capsule;
  const name = ctx.kind === 'room' ? '' : ctx.agent.title;
  const control = controlView(capsule, { name: ctx.agent.title, width });
  view.control = control;
  const root = doc().documentElement;
  root.classList.toggle('hs-cmp-room', ctx.kind === 'room');
  root.classList.toggle('hs-cmp-unsaved', ctx.unsaved);
  root.classList.toggle('hs-cmp-narrow', width < WIDE_COLUMN);
  e.form.dataset.hsDrop = ctx.kind === 'room' ? 'room' : 'composer';

  paintControl(control);
  paintTo(ctx);
  paintMeter(ctx, width);
  paintVoice();
  paintNotices();
  paintShelf();
  paintTiles(ctx);

  const listening = Boolean(e.voice && !e.voice.hidden && e.voice.classList.contains('recording'));
  const placeholder = placeholderFor({ kind: ctx.kind, name, thread: ctx.thread ? ctx.thread.title : '', capsuleId: capsule.id, listening });
  if (e.input.getAttribute('placeholder') !== placeholder) {
    view.ownPlaceholder = placeholder;
    e.input.setAttribute('placeholder', placeholder);
  }
  const label = ctx.kind === 'room' ? ts('fieldLabelRoom') : ts('fieldLabel', { name: ctx.agent.title });
  if (e.input.getAttribute('aria-label') !== label) e.input.setAttribute('aria-label', label);
  const formLabel = ctx.kind === 'room' ? ts('formLabelRoom') : ts('formLabel', { name: ctx.agent.title });
  if (e.form.getAttribute('aria-label') !== formLabel) e.form.setAttribute('aria-label', formLabel);
  const describe = describeFor(capsule.id);
  if (e.describe.textContent !== describe) e.describe.textContent = describe;

  const status = capsule.id === 'read_only' ? ts('readOnlyCapsule') : (capsule.id === 'not_connected' ? ts('offlineCapsule') : '');
  e.status.hidden = !status;
  e.status.dataset.kind = capsule.id === 'read_only' ? 'readonly' : 'offline';
  if (e.status.textContent !== status) e.status.textContent = status;

  // Live region: once per reply (§7.12).
  const running = ['running_empty', 'running_steer', 'running_queue', 'steer_in_flight', 'room_answering'].includes(capsule.id);
  if (running && !view.lastRunning) announce(liveLine('replying', { name: ctx.kind === 'room' ? (ctx.room ? kit.cleanText(ctx.room.name, 48) : '') : ctx.agent.title }));
  if (!running && view.lastRunning && Date.now() - view.lastStopAsked < 15_000) announce(liveLine('stopped'));
  view.lastRunning = running;
}

function paintControl(control) {
  const e = view.els;
  const group = e.actionGroup;
  group.dataset.kind = control.kind;
  group.dataset.state = control.id;
  group.dataset.fill = control.fill;
  group.classList.toggle('is-busy', control.busy);
  group.hidden = control.kind === 'notice';
  const glyph = control.busy ? 'spinner' : (control.glyph === 'new-chat' ? 'compose' : control.glyph);
  if (e.actionGlyph.dataset.glyph !== glyph) {
    e.actionGlyph.dataset.glyph = glyph;
    e.actionGlyph.replaceChildren(glyph === 'spinner' ? kit.spinner({ size: 12 }) : svgGlyph(glyph === 'send' ? 'send' : glyph, control.kind === 'circle' ? 16 : 14));
  }
  if (e.actionLabel.textContent !== control.label) e.actionLabel.textContent = control.label;
  e.actionLabel.hidden = !control.label;
  if (e.actionKey.textContent !== control.keycap) e.actionKey.textContent = control.keycap;
  e.actionKey.hidden = !control.keycap;
  e.action.disabled = control.disabled;
  e.action.setAttribute('aria-label', control.aria || ts('ariaSend'));
  if (control.keyshortcuts) e.action.setAttribute('aria-keyshortcuts', control.keyshortcuts); else e.action.removeAttribute('aria-keyshortcuts');
  const tip = control.tooltip || (control.aria ? `${control.aria}${control.keycap ? ` ${control.keycap}` : ''}` : '');
  if (e.action.title !== tip) e.action.title = tip;
  // A disabled button gets no hover: the reason sits on the group too.
  if (control.disabled && control.tooltip) group.title = control.tooltip; else group.removeAttribute('title');
  e.actionMore.hidden = control.kind !== 'split';
  e.actionMore.disabled = control.disabled;
  e.stop.hidden = !control.smallStop;
}

function paintTo(ctx) {
  const e = view.els;
  const input = e.input;
  let recipients = null;
  if (ctx.kind === 'room') {
    try { recipients = roomRecipients(input.value || '', ctx.members); } catch { recipients = { kind: 'everyone', profiles: [], handles: [] }; }
  }
  const names = recipients && recipients.kind === 'some' ? recipientNames(recipients, ctx.members) : [];
  const toKind = ctx.kind === 'room' ? 'room' : (ctx.unsaved ? 'new' : 'existing');
  const signature = JSON.stringify([toKind, ctx.agent.profile, ctx.agent.title, ctx.agent.picture?.kind, ctx.agent.picture?.src ? ctx.agent.picture.src.length : 0,
    ctx.members.map((member) => member.profile), names.map((entry) => entry.profile), ctx.thread ? ctx.thread.title : '']);
  e.to.dataset.kind = toKind;
  if (signature === view.toSignature) return;
  view.toSignature = signature;
  e.toAvatar.replaceChildren();
  if (toKind === 'room') {
    if (names.length === 1) {
      const member = ctx.members.find((entry) => entry.profile === names[0].profile);
      e.toAvatar.append(kit.agentAvatar({ picture: member?.picture || null, size: 20, label: '', seed: names[0].profile }).el);
      e.toName.textContent = kit.cleanText(names[0].name, 48);
    } else if (names.length > 1) {
      e.toName.textContent = ts('toNames', { names: names.map((entry) => kit.cleanText(entry.name, 24)).join(', ') });
    } else {
      e.toName.textContent = ts('everyone');
      const stack = kit.avatarStack({ pictures: ctx.members.map((member) => ({ picture: member.picture, label: member.title, seed: member.profile })), max: 4, size: 20 });
      e.toAvatar.append(stack.el);
    }
    e.toCaret.hidden = false;
    e.to.setAttribute('aria-label', ts('toRoom'));
  } else {
    e.toAvatar.append(kit.agentAvatar({ picture: ctx.agent.picture, size: 20, label: '', seed: ctx.agent.profile }).el);
    e.toName.textContent = ctx.agent.title;
    e.toCaret.hidden = toKind !== 'new';
    e.to.setAttribute('aria-label', toKind === 'new' ? ts('toNewChat', { name: ctx.agent.title }) : ts('toExisting', { name: ctx.agent.title }));
  }
  e.toAvatar.hidden = !e.toAvatar.childElementCount;
  const threadTitle = ctx.thread ? kit.cleanText(ctx.thread.title, 40) : '';
  e.thread.hidden = !threadTitle;
  e.threadText.textContent = threadTitle ? ts('inThread', { thread: threadTitle }) : '';
  if (e.model) {
    const modelName = kit.cleanText(byId('currentModelName')?.textContent, 60);
    if (modelName) e.model.setAttribute('aria-label', ts('modelLabel', { model: modelName }));
  }
}

function paintMeter(ctx, width) {
  const e = view.els;
  if (!e.meter) return;
  let pct = null;
  if (ctx.detail && Object.prototype.hasOwnProperty.call(ctx.detail, 'contextPct')) {
    pct = ctx.detail.contextPct;
  } else {
    const raw = e.meter.style.getPropertyValue('--context-pct');
    const label = byId('contextPercentLabel')?.textContent || '';
    pct = raw !== '' && /\d/.test(label) ? Number(raw) : null;
  }
  const m = meterView({ pct, width, unsaved: ctx.unsaved });
  e.meter.dataset.hsTone = m.tone;
  e.meter.classList.toggle('hs-cmp-meter-hidden', m.hidden);
  e.meter.classList.toggle('hs-cmp-meter-novalue', !m.showValue);
  e.meter.setAttribute('aria-valuemin', '0');
  e.meter.setAttribute('aria-valuemax', '100');
  e.meter.setAttribute('aria-valuenow', String(m.pct));
  e.meter.setAttribute('aria-valuetext', m.text);
  if (e.meter.getAttribute('aria-label') !== m.label) e.meter.setAttribute('aria-label', m.label);
  if (e.meter.title !== m.tooltip) e.meter.title = m.tooltip;
}

function paintVoice() {
  const e = view.els;
  if (!e.voice) return;
  const visible = !e.voice.hidden;
  const recording = visible && e.voice.classList.contains('recording');
  const writing = visible && e.voice.classList.contains('transcribing');
  e.voiceDone.hidden = !recording;
  e.voiceWriting.hidden = !writing;
  doc().documentElement.classList.toggle('hs-cmp-listening', recording);
  doc().documentElement.classList.toggle('hs-cmp-writing', writing);
  if (e.mic) {
    const pressed = String(Boolean(e.mic.classList.contains('recording')));
    if (e.mic.getAttribute('aria-pressed') !== pressed) e.mic.setAttribute('aria-pressed', pressed);
    if (e.mic.getAttribute('aria-label') !== ts('dictate')) e.mic.setAttribute('aria-label', ts('dictate'));
  }
}

function paintNotices() {
  const e = view.els;
  const entries = NOTICE_IDS.map((id) => {
    const node = byId(id);
    return { id, shown: Boolean(node && !node.hidden && node.parentNode === e.notices) };
  });
  const layout = noticeLayout(entries, { expanded: view.noticesExpanded });
  for (const id of NOTICE_IDS) byId(id)?.classList.toggle('hs-cmp-collapsed', layout.collapsed.includes(id));
  // The approval card is always the first child of the stack.
  const prompt = byId('agentPromptCard');
  if (prompt && prompt.parentNode === e.notices && e.notices.firstChild !== prompt) e.notices.insertBefore(prompt, e.notices.firstChild);
  const expandable = layout.more > 0 || (view.noticesExpanded && entries.filter((entry) => entry.shown).length > NOTICE_MAX);
  e.more.hidden = !expandable;
  const text = layout.more > 0 ? ts('noticesMore', { count: layout.more }) : ts('noticesLess');
  if (e.more.textContent !== text) e.more.textContent = text;
  e.more.setAttribute('aria-expanded', String(view.noticesExpanded));
  e.notices.dataset.count = String(layout.visible.length);
}

function paintShelf() {
  const e = view.els;
  if (!e.shelf) return;
  const pills = e.shelf.querySelectorAll('.attachment-pill');
  const label = ts('shelf', { count: pills.length });
  if (e.shelf.getAttribute('aria-label') !== label) e.shelf.setAttribute('aria-label', label);
  for (const pill of pills) {
    if (pill.getAttribute('role') !== 'listitem') pill.setAttribute('role', 'listitem');
    const name = kit.cleanText(pill.querySelector('.attachment-open, span')?.textContent, 80);
    const remove = pill.querySelector('button:last-of-type');
    if (remove && name) {
      const removeLabel = ts('tileRemove', { file: name });
      if (remove.getAttribute('aria-label') !== removeLabel) remove.setAttribute('aria-label', removeLabel);
      remove.dataset.hsTileRemove = '1';
    }
    if (!pill.hasAttribute('tabindex')) pill.tabIndex = -1;
    if (name && pill.getAttribute('aria-label') !== ts('attachment', { file: name })) pill.setAttribute('aria-label', ts('attachment', { file: name }));
  }
}

/** chat-core's tiles (C2's attachments[]) as kit tiles; the old pills then stay hidden (their excerpt notes stay). */
function paintTiles(ctx) {
  const e = view.els;
  const list = Array.isArray(ctx.detail?.attachments) ? ctx.detail.attachments.slice(0, 20).map((tile) => tileView(tile)).filter(Boolean) : null;
  const own = Boolean(list && list.length);
  e.card.classList.toggle('hs-cmp-own-tiles', own);
  e.tiles.hidden = !own;
  const signature = own ? JSON.stringify(list.map((tile) => [tile.id, tile.kind, tile.name, tile.size, tile.thumb.length, tile.capsules.map((cap) => cap.text), tile.error, tile.canPreview])) : '';
  if (signature === view.tiles) return;
  view.tiles = signature;
  e.tiles.setAttribute('aria-label', ts('shelf', { count: own ? list.length : 0 }));
  e.tiles.replaceChildren(...(own ? list.map((tile) => {
    const handle = kit.attachmentTile({
      kind: tile.kind,
      name: tile.name,
      size: tile.size,
      thumb: tile.thumb,
      capsules: tile.capsules,
      error: tile.error,
      onOpen: tile.canPreview ? () => { callHook('previewAttachment', tile.id); } : null,
      onRemove: () => { callHook('removeAttachment', tile.id); },
    });
    handle.el.dataset.tileId = tile.id;
    return kit.h('div', { class: 'hs-cmp-tile', role: 'listitem' }, handle.el);
  }) : []));
}

function announce(text) {
  const live = view.els.live;
  if (!live || !text) return;
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 40);
}

// ---------- actions ----------

function submit() {
  const form = byId('composer');
  const send = byId('sendButton');
  if (!form) return;
  try {
    if (typeof form.requestSubmit === 'function') form.requestSubmit(send && send.form === form ? send : undefined);
    else send?.click();
  } catch {
    send?.click();
  }
}

/** Do one capsule action by clicking chat-core's own control (the view owns no run logic). */
export function perform(action) {
  if (action === 'stop' || action === 'stop_room') view.lastStopAsked = Date.now();
  // chat-core runs the action itself when it can (C2's __hsApp.composerAction: same path as Return, guard first).
  const hooked = callHook('composerAction', action);
  if (hooked.called) {
    if (action === 'steer') announce(liveLine('steer'));
    if (action === 'queue') announce(liveLine('queued'));
    return true;
  }
  const steer = byId('steerButton');
  const queue = byId('queueButton');
  const stop = byId('stopButton');
  const input = byId('promptInput');
  const ctx = view.ctx || readContext();
  switch (action) {
    case 'send':
      submit();
      return true;
    case 'steer':
      if (steer && !steer.disabled) steer.click(); else submit();
      announce(liveLine('steer'));
      return true;
    case 'queue':
      if (queue && !queue.disabled) { queue.click(); announce(liveLine('queued')); }
      return true;
    case 'btw': {
      const text = String(input?.value || '').trim();
      if (!text || !input) return false;
      input.value = `/btw ${text}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      submit();
      return true;
    }
    case 'stop':
    case 'stop_room':
      view.lastStopAsked = Date.now();
      if (action === 'stop_room' && ctx.roomId && callHook('stopRoom', ctx.roomId).called) return true;
      stop?.click();
      return true;
    case 'new_chat':
      callHook('newChat', { profile: ctx.agent?.profile || '', draft: String(input?.value || '') });
      return true;
    default:
      return false;
  }
}

function onActionClick(event) {
  event.preventDefault();
  if (view.sim) return; // a dev preview of a state runs nothing
  const capsule = freshCapsule();
  const action = capsuleClick(capsule);
  schedule();
  if (action && action !== 'none') perform(action);
}

async function onActionMenu(event) {
  event?.preventDefault?.();
  if (view.sim) return;
  const capsule = freshCapsule();
  const control = controlView(capsule, { name: view.ctx?.agent?.title || '', width: view.width });
  view.control = control;
  if (!control || control.kind !== 'split' || control.disabled) return;
  const items = control.menu.map((item) => (item.separator ? item : { id: item.id, title: item.key ? `${item.title}  ${item.key}` : item.title }));
  const choice = await kit.showMenu(items, view.els.actionGroup);
  // The run may have ended while the menu was open: only an action the state still offers runs.
  if (choice && capsuleMenu(freshCapsule()).includes(choice)) perform(choice);
}

function onActionKey(event) {
  if (event.key === 'ArrowDown' && !event.metaKey && !event.ctrlKey && !event.shiftKey && view.control?.kind === 'split') {
    event.preventDefault();
    void onActionMenu(event);
  }
}

// ---------- To token ----------

async function openToMenu(event) {
  event?.preventDefault?.();
  const ctx = view.ctx || readContext();
  const input = view.els.input;
  const kind = ctx.kind === 'room' ? 'room' : (ctx.unsaved ? 'new' : 'existing');
  let recipients = null;
  if (kind === 'room') {
    try { recipients = roomRecipients(input.value || '', ctx.members); } catch { recipients = null; }
  }
  const items = toMenuItems({ kind, agents: ctx.agents, current: ctx.agent.profile, members: ctx.members, recipients });
  const choice = await kit.showMenu(items, view.els.to);
  if (!choice) return;
  const id = String(choice);
  if (id === 'everyone' || id.startsWith('member:')) {
    const member = ctx.members.find((entry) => `member:${entry.profile}` === id);
    const result = id === 'everyone' ? setEveryone(input.value || '', ctx.members) : toggleRecipient(input.value || '', member, ctx.members);
    if (result && typeof result.value === 'string') {
      const caret = Math.max(0, (input.selectionStart || 0) + (Number(result.delta) || 0));
      input.value = result.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus({ preventScroll: true });
      try { input.setSelectionRange(Math.min(caret, input.value.length), Math.min(caret, input.value.length)); } catch { /* not focusable */ }
    }
    schedule();
    return;
  }
  if (id.startsWith('agent:')) {
    const profile = cleanId(id.slice(6));
    if (profile && profile !== ctx.agent.profile) callHook('newChat', { profile, draft: String(input.value || '') });
    return;
  }
  if (id.startsWith('newchat:')) {
    const profile = cleanId(id.slice(8));
    if (profile) callHook('newChat', { profile });
    return;
  }
  if (id === 'other') {
    const openSwitcher = teamHook('openSwitcher');
    if (openSwitcher) openSwitcher({ mode: 'new-chat' }); else callHook('openAgents');
    return;
  }
  if (id === 'manage') { goToPage('agents'); return; }
  if (id === 'customise') {
    const open = teamHook('openAgentCard');
    if (open) open(ctx.agent.profile); else goToPage('agents', { select: ctx.agent.profile });
    return;
  }
  if (id === 'show') goToPage('agents', { select: ctx.agent.profile });
}

/** The mic's right-click menu (§7.7): Dictation, plus the wake word and voice conversation when chat-core offers them. */
async function openMicMenu(event) {
  event?.preventDefault?.();
  const wake = byId('wakeButton');
  const live = byId('liveVoiceButton');
  const mic = byId('voiceButton');
  const items = [{ id: 'dictation', title: ts('menuDictation'), enabled: Boolean(mic && !mic.disabled) }];
  if (wake && !wake.hidden) items.push({ id: 'wake', title: ts('menuWakeWord'), enabled: !wake.disabled });
  if (live && !live.hidden) items.push({ id: 'live', title: ts('menuVoiceConversation'), enabled: !live.disabled });
  const choice = await kit.showMenu(items, mic || view.els.plus);
  if (choice === 'dictation') mic?.click();
  else if (choice === 'wake') wake?.click();
  else if (choice === 'live') live?.click();
}

function leaveThread() {
  const ctx = view.ctx || readContext();
  if (ctx.roomId) callHook('openRoom', ctx.roomId, { thread: 'main' });
}

/** The model part (§7.6): chat-core's native model menu (`openModelMenu`) at the To bar; today's picker otherwise. */
function openModelMenu(event) {
  if (typeof appHooks()?.openModelMenu !== 'function') return false;
  event?.preventDefault?.();
  event?.stopImmediatePropagation?.();
  const rect = byId('modelMenuButton')?.getBoundingClientRect?.();
  callHook('openModelMenu', rect ? { x: Math.round(rect.left), y: Math.round(rect.bottom + 4) } : {});
  return true;
}

// ---------- "+" menu ----------

async function captureAvailable() {
  if (!IS_CAPIZ) return false;
  try {
    const status = await Promise.race([nativeCall('capture.status'), new Promise((resolve) => setTimeout(() => resolve(null), 400))]);
    return Boolean(status && typeof status === 'object' && status.available === true);
  } catch {
    return false;
  }
}

function snippetButtons() {
  return [...(byId('attachMenu')?.querySelectorAll('[data-snippet]') || [])];
}

async function openPlusMenu(event) {
  event?.preventDefault?.();
  const ctx = view.ctx || readContext();
  const snippets = snippetButtons().map((button) => button.dataset.snippet || '');
  const items = plusMenuItems({ inRoom: ctx.kind === 'room', captureAvailable: await captureAvailable(), snippets });
  const choice = await kit.showMenu(items, view.els.plus || byId('attachMenuButton'));
  if (!choice) return;
  runPlus(String(choice));
}

function runPlus(id) {
  const ctx = view.ctx || readContext();
  if (id === 'attach-files') return attachFiles();
  if (id === 'attach-folder') {
    if (ctx.kind === 'room') return refuseInRoom();
    if (callHook('attachFolderDialog').called) return undefined;
    byId('attachMenu')?.querySelector('[data-attach="folder"]')?.click();
    return undefined;
  }
  if (id === 'add-link') return openLinkPopover();
  if (id === 'capture-screen') return captureScreen();
  if (id === 'commands') return openPalette({ via: 'menu' });
  if (id.startsWith('snippet:')) {
    const index = Number(id.slice(8));
    snippetButtons()[index]?.click();
    schedule();
  }
  return undefined;
}

function refuseInRoom() {
  toast({ kind: 'info', title: ts('roomsTextOnly') });
}

function attachFiles() {
  const ctx = view.ctx || readContext();
  if (ctx.kind === 'room') return refuseInRoom();
  if (callHook('attachFilesDialog').called) return undefined;
  byId('attachMenu')?.querySelector('[data-attach="files"]')?.click();
  return undefined;
}

async function captureScreen() {
  const ctx = view.ctx || readContext();
  if (ctx.kind === 'room') return refuseInRoom();
  if (callHook('captureScreen').called) return undefined;
  if (!(await captureAvailable())) return undefined;
  let answer = null;
  try { answer = await nativeCall('capture.start', { for: 'composer' }); } catch { answer = null; }
  if (answer && answer.ok === true && answer.item && typeof answer.item === 'object') callHook('stageCapture', answer.item);
  return undefined;
}

// ---------- Add a Link popover ----------

function openLinkPopover() {
  if (view.linkPop?.isOpen?.()) { view.linkPop.close('toggle'); return; }
  const anchor = view.installed ? view.els.plus : byId('attachMenuButton');
  const field = kit.h('input', { class: 'hs-cmp-link-field', type: 'url', placeholder: ts('linkPlaceholder'), attrs: { 'aria-label': ts('linkField'), autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: String(LINK_MAX) } });
  const insecure = kit.h('span', { class: 'hs-cmp-link-insecure', hidden: true, text: ts('linkInsecure') });
  const note = kit.h('p', { class: 'hs-cmp-link-note', attrs: { 'aria-live': 'polite' } });
  const addButton = kit.button({ label: ts('linkAdd'), kind: 'primary', disabled: true, onClick: () => { void commit(); } });
  const cancelButton = kit.button({ label: ts('linkCancel'), onClick: () => pop.close('cancel') });
  const check = () => {
    const raw = field.value;
    const result = raw.trim() ? validateLink(raw) : null;
    insecure.hidden = !(result && result.ok && result.insecure);
    note.classList.toggle('is-error', Boolean(result && !result.ok));
    if (!result) note.textContent = '';
    else if (!result.ok) note.textContent = ts('linkInvalid');
    else if (result.idn) note.textContent = ts('linkLookalike', { ascii: result.asciiHost });
    else note.textContent = ts('linkPreview', { host: result.host, path: result.path });
    addButton.setDisabled(!(result && result.ok));
    return result;
  };
  let committing = false;
  const commit = async () => {
    const result = check();
    if (!result || !result.ok || committing) { field.focus(); return; }
    const hook = callHook('addLink', result.url);
    if (hook.called) {
      committing = true;
      let answer = null;
      try { answer = await hook.result; } catch { answer = { ok: false }; } finally { committing = false; }
      if (!answer || typeof answer !== 'object' || answer.ok !== true) { note.classList.add('is-error'); note.textContent = ts('linkInvalid'); field.focus(); return; }
    } else {
      // Until chat-core's addLink lands: the link goes into the text as the line Hermes would get ("Link: <url>").
      const input = byId('promptInput');
      if (input) {
        input.value = input.value ? `${input.value.replace(/\s+$/, '')}\nLink: ${result.url}` : `Link: ${result.url}`;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    pop.close('add');
    byId('promptInput')?.focus({ preventScroll: true });
  };
  field.addEventListener('input', check);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); void commit(); }
  });
  const form = kit.h('div', { class: 'hs-cmp-link' },
    kit.h('div', { class: 'hs-cmp-link-head' }, kit.h('strong', { text: ts('linkTitle') }), insecure),
    field, note,
    kit.h('div', { class: 'hs-cmp-link-actions' }, cancelButton.el, addButton.el));
  const pop = kit.popover({ anchor, content: form, placement: 'top', width: 340, label: ts('linkTitle'), onClose: () => { view.linkPop = null; } });
  view.linkPop = pop;
  setTimeout(() => field.focus({ preventScroll: true }), 0);
  return pop;
}

// ---------- "/" palette ----------

function paletteRows(ctx) {
  const result = callHook('paletteCommands');
  if (result.called && Array.isArray(result.result)) return result.result;
  let pages = [];
  try { pages = globalThis.__hsStudio?.pages?.() || []; } catch { pages = []; }
  const running = ['running_empty', 'running_steer', 'running_queue', 'steer_in_flight'].includes(view.capsule?.id);
  return fallbackPaletteRows({ running, pages, name: ctx.agent.title });
}

function ensurePalette() {
  if (view.palette) return view.palette;
  view.palette = kit.palette({
    title: ts('paletteTitle'),
    mode: 'attached',
    anchor: view.els.card,
    tabCompletes: true,
    maxRows: 8,
    hints: [{ keys: '⏎', label: ts('hintRun') }, { keys: '⇥', label: ts('hintComplete') }, { keys: 'esc', label: ts('hintClose') }],
    emptyText: (q) => ts('paletteEmpty', { q }),
    onPick: (item, { modifier } = {}) => pickCommand(item, modifier),
    onClose: () => {
      view.paletteMode = '';
      releaseFieldPopup(view.els.input);
    },
  });
  return view.palette;
}

/** Open the palette: from "/" in the field (the typed text filters it) or from ⌘/ and + › Commands…. */
export function openPalette({ via = 'slash', query = '' } = {}) {
  if (!view.installed) {
    const input = byId('promptInput');
    if (input) { input.focus(); if (!input.value) { input.value = '/'; input.dispatchEvent(new Event('input', { bubbles: true })); } }
    return null;
  }
  const input = view.els.input;
  const ctx = view.ctx || readContext();
  if (via !== 'slash') {
    // An empty line at the caret: type the "/" for the user, so the text stays the filter.
    input.focus({ preventScroll: true });
    const at = input.selectionStart ?? input.value.length;
    const lineStart = input.value.lastIndexOf('\n', at - 1) + 1;
    let lineEnd = input.value.indexOf('\n', at);
    if (lineEnd < 0) lineEnd = input.value.length;
    if (!input.value.slice(lineStart, lineEnd).trim()) {
      input.setRangeText('/', at, at, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return view.palette;
    }
  }
  const palette = ensurePalette();
  closeMentions('palette');
  // s3-fix (s3-rev-a11y-1): the field names the list before the first render, so the palette's highlighted option is
  // the field's aria-activedescendant from the start (kit.palette finds the field through aria-controls).
  claimFieldPopup(input, palette.listId);
  palette.setSections(paletteSectionsFrom(paletteRows(ctx), { name: ctx.agent.title }));
  palette.setQuery(query);
  view.paletteMode = via;
  palette.open();
  return palette;
}

/** The message field announces an attached list (the "/" palette or the room's "@" list) while it is open (§7.5). */
function claimFieldPopup(input, listId) {
  if (!input) return;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'true');
}

function releaseFieldPopup(input) {
  if (!input) return;
  input.removeAttribute('aria-controls');
  input.removeAttribute('aria-activedescendant');
  input.removeAttribute('role');
  // s3-fix2 (rc-3): without the combobox role these two mean nothing (VoiceOver may say "collapsed"): the textarea
  // goes back to having neither.
  input.removeAttribute('aria-expanded');
  input.removeAttribute('aria-autocomplete');
}

function closePalette(reason = 'close') {
  if (view.palette?.isOpen()) view.palette.close(reason);
}

function syncSlashPalette() {
  const input = view.els.input;
  if (!input || doc().activeElement !== input) return;
  const found = slashQuery(input.value, input.selectionStart ?? input.value.length);
  if (found) {
    if (!view.palette?.isOpen()) openPalette({ via: 'slash', query: found.query });
    else if (view.paletteMode === 'slash') view.palette.setQuery(found.query);
  } else if (view.paletteMode === 'slash') {
    closePalette('typed');
  }
}

// ---------- room "@" list (§7.11; s3-fix s3-rev-a11y-4) ----------
// In a room, "@" at the caret opens the members in an attached kit palette (↑/↓, ⏎ or ⇥ inserts "@handle ", Esc
// closes). Chat-core's own @ pop-up (#skillMenu) stays hidden in this layout; the field announces this list instead.

function ensureMentionPalette() {
  if (view.mentions) return view.mentions;
  view.mentions = kit.palette({
    title: ts('mentionTitle'),
    mode: 'attached',
    anchor: view.els.card,
    tabCompletes: true,
    maxRows: 6,
    hints: [{ keys: '⏎', label: ts('hintInsert') }, { keys: 'esc', label: ts('hintClose') }],
    emptyText: (q) => ts('mentionEmpty', { q }),
    onPick: (item) => pickMention(item),
    onClose: () => { if (!view.palette?.isOpen()) releaseFieldPopup(view.els.input); },
  });
  return view.mentions;
}

function closeMentions(reason = 'close') {
  if (view.mentions?.isOpen()) view.mentions.close(reason);
}

function syncMentions() {
  const input = view.els.input;
  if (!input || doc().activeElement !== input) return;
  const ctx = view.ctx || readContext();
  const caret = input.selectionStart ?? input.value.length;
  const found = ctx.kind === 'room' && caret === (input.selectionEnd ?? caret) ? mentionQuery(input.value, caret) : null;
  if (!found) { closeMentions('typed'); return; }
  if (view.palette?.isOpen()) return;
  const palette = ensureMentionPalette();
  if (palette.isOpen()) { palette.setQuery(found.query); return; }
  claimFieldPopup(input, palette.listId);
  const sections = mentionSections(ctx.members).map((section) => ({
    ...section,
    items: section.items.map((item) => (item.profile
      ? { ...item, leading: kit.agentAvatar({ picture: ctx.members.find((member) => member.profile === item.profile)?.picture || null, size: 16, label: '', seed: item.profile }).el }
      : { ...item, leading: 'room' })),
  }));
  palette.setSections(sections);
  palette.setQuery(found.query);
  palette.open();
}

function pickMention(item) {
  const input = view.els.input;
  if (!item || !input) return undefined;
  const range = mentionQuery(input.value, input.selectionStart ?? input.value.length);
  const next = insertMention(input.value, range, item.token);
  input.value = next.value;
  input.focus({ preventScroll: true });
  try { input.setSelectionRange(next.caret, next.caret); } catch { /* not focusable */ }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return undefined;
}

function pickCommand(item, modifier) {
  const input = view.els.input;
  if (!item || !input) return undefined;
  const range = slashQuery(input.value, input.selectionStart ?? input.value.length);
  const insert = () => {
    const next = insertToken(input.value, range, item.token);
    input.value = next.value;
    input.focus({ preventScroll: true });
    try { input.setSelectionRange(next.caret, next.caret); } catch { /* not focusable */ }
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (modifier === 'tab' || item.run === 'insert') { insert(); return undefined; }
  if (item.run === 'page' || (item.section === 'studio' && typeof appHooks()?.runPaletteCommand !== 'function')) {
    if (range) {
      input.value = `${input.value.slice(0, range.start)}${input.value.slice(range.end)}`;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    goToPage(item.page || item.token);
    return undefined;
  }
  // A native or Capiz command runs at once; it never goes to the model (lib/commands.mjs). chat-core runs it (C2's
  // runPaletteCommand: only right after the user's own Return or click) and clears the typed "/filter".
  if (callHook('runPaletteCommand', item.ref).called) return undefined;
  const rest = range ? `${input.value.slice(0, range.start)}${input.value.slice(range.end)}` : input.value;
  if (rest.trim()) { insert(); return undefined; } // a draft is in the field: never replace it
  input.value = `/${item.token}`;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  submit();
  return undefined;
}

// ---------- keys ----------

function onDocumentKey(event) {
  const input = view.els.input;
  if (!view.installed || !input || event.target !== input) return;
  if (event.isComposing || event.keyCode === 229) return;
  if (view.mentions?.isOpen()) {
    if (view.mentions.handleKey(event)) {
      event.stopImmediatePropagation();
      return;
    }
    // Tab and → must not complete into chat-core's hidden @ pop-up; the caret still moves.
    if (event.key === 'ArrowRight' || event.key === 'Tab') { event.stopImmediatePropagation(); return; }
    return;
  }
  if (view.palette?.isOpen()) {
    if (view.palette.handleKey(event)) {
      event.stopImmediatePropagation();
      return;
    }
    // ArrowRight would make chat-core complete its own (hidden) skill pop-up; the caret still moves.
    if (event.key === 'ArrowRight') { event.stopImmediatePropagation(); return; }
    if (view.paletteMode === 'menu' && event.key.length === 1) closePalette('typed');
    return;
  }
  // chat-core's own skill pop-up is not shown in this layout: Tab and → must not complete into it unseen.
  const skills = byId('skillMenu');
  if (skills && !skills.hidden && (event.key === 'Tab' || event.key === 'ArrowRight')) { event.stopImmediatePropagation(); return; }
  if (event.key === 'Backspace' && !event.metaKey && !event.altKey && !event.ctrlKey && input.selectionStart === 0 && input.selectionEnd === 0) {
    const own = view.els.tiles && !view.els.tiles.hidden ? [...view.els.tiles.querySelectorAll('.hs-k-att-main')] : [];
    const pills = own.length ? own : (view.els.shelf ? [...view.els.shelf.querySelectorAll('.attachment-pill')] : []);
    const last = pills[pills.length - 1];
    if (last) {
      event.preventDefault();
      event.stopImmediatePropagation();
      last.focus({ preventScroll: true });
    }
  }
}

function onShelfKey(event) {
  const pill = event.target?.closest?.('.attachment-pill');
  if (!pill || event.target !== pill) return;
  if (event.key === 'Backspace' || event.key === 'Delete') {
    event.preventDefault();
    const remove = pill.querySelector('[data-hs-tile-remove], button:last-of-type');
    const pills = [...view.els.shelf.querySelectorAll('.attachment-pill')];
    const index = pills.indexOf(pill);
    remove?.click();
    setTimeout(() => {
      const left = [...view.els.shelf.querySelectorAll('.attachment-pill')];
      (left[Math.min(index, left.length - 1)] || view.els.input)?.focus({ preventScroll: true });
    }, 0);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const pills = [...view.els.shelf.querySelectorAll('.attachment-pill')];
    const index = pills.indexOf(pill) + (event.key === 'ArrowRight' ? 1 : -1);
    event.preventDefault();
    (pills[index] || (event.key === 'ArrowRight' ? view.els.input : null))?.focus({ preventScroll: true });
  } else if (event.key === 'Escape') {
    view.els.input?.focus({ preventScroll: true });
  }
}

// ---------- strip and drop overlay ----------

function syncStrip() {
  const scroller = byId('appScroll');
  if (!scroller) return;
  const under = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 4;
  doc().documentElement.classList.toggle('hs-cmp-under', under);
}

function dragHasFiles(event) {
  const types = event?.dataTransfer?.types;
  return Boolean(types && [...types].includes('Files'));
}

const DROP_KINDS = Object.freeze(['composer', 'agent', 'chat', 'room', 'picture']);

/** The drop scrim's area: the transcript (#appScroll) and the composer card together, never the sidebar (K1S-1).
 *  cardLeft/cardWidth centre the card over the composer. */
function dropColumnRect() {
  const card = (byId('hsComposerCard') || byId('composer'))?.getBoundingClientRect?.();
  if (!card || !card.width) return null;
  const s = byId('appScroll')?.getBoundingClientRect?.();
  const has = Boolean(s && s.width && s.height);
  const left = has ? Math.min(s.left, card.left) : card.left;
  const right = has ? Math.max(s.right, card.right) : card.right;
  const top = has ? Math.min(s.top, card.top) : card.top;
  const bottom = has ? Math.max(s.bottom, card.bottom) : card.bottom;
  return { left, right, top, bottom, width: right - left, height: bottom - top, cardLeft: card.left, cardWidth: card.width };
}

function inRect(rect, x, y) {
  return Boolean(rect) && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** What takes a drop at (x, y): chat-core's `dropTargetAt` (the same answer native intake routes by). Without that
 *  hook, the closest [data-hs-drop] read here: the composer is the current chat (refused in a room); else no card. */
function dropTargetAtPoint(x, y, ctx) {
  const asked = callHook('dropTargetAt', x, y);
  if (asked.called) return asked.result && typeof asked.result === 'object' ? asked.result : null;
  const node = doc().elementFromPoint?.(x, y)?.closest?.('[data-hs-drop]');
  const kind = node?.getAttribute?.('data-hs-drop') || '';
  if (kind === 'room' || (kind === 'composer' && ctx.kind === 'room')) return { kind: 'room' };
  if (kind === 'composer') return { kind: 'composer', agent: ctx.agent.profile };
  return null;
}

/**
 * Show or hide the drop card (§7.8, §9.5). The card states what takes a drop at the pointer (x, y), as chat-core
 * answers it (dropCardView); the scrim covers the chat column only. count: items being dragged (0 = unknown).
 * `target` replaces the lookup (the dev preview).
 */
function showDrop(on, { count = 0, x = NaN, y = NaN, target } = {}) {
  const e = view.els;
  if (!e.drop) return;
  const hide = () => { e.drop.hidden = true; view.drag.shown = false; };
  if (!on) { view.drag.x = NaN; view.drag.y = NaN; hide(); return; }
  const ctx = view.ctx || readContext();
  const column = dropColumnRect();
  const point = Number.isFinite(x) && Number.isFinite(y);
  const found = target !== undefined ? target : (point ? dropTargetAtPoint(x, y, ctx) : null);
  const inColumn = point && inRect(column, x, y);
  let composerTakes = false;
  if (!found && inColumn) {
    const field = byId('promptInput')?.getBoundingClientRect?.();
    if (field && field.width && field.height) composerTakes = dropTargetAtPoint(field.left + field.width / 2, field.top + field.height / 2, ctx)?.kind === 'composer';
  }
  const agentName = (id) => ctx.agents.find((entry) => entry.profile === id)?.title || (id === ctx.agent.profile ? ctx.agent.title : id);
  const card = dropCardView(found, { inColumn, composerTakes, count, agentName });
  if (!card.show || !column) { hide(); return; }
  e.drop.style.left = `${Math.round(column.left)}px`;
  e.drop.style.top = `${Math.round(column.top)}px`;
  e.drop.style.width = `${Math.round(column.width)}px`;
  e.drop.style.height = `${Math.round(column.height)}px`;
  e.drop.style.setProperty('--hs-cmp-col-left', `${Math.round(column.cardLeft - column.left)}px`);
  e.drop.style.setProperty('--hs-cmp-col-width', `${Math.round(column.cardWidth)}px`);
  e.drop.dataset.refused = card.refused ? 'true' : 'false';
  e.drop.dataset.target = DROP_KINDS.includes(found?.kind) ? found.kind : 'none';
  const title = e.drop.querySelector('.hs-cmp-drop-title');
  const sub = e.drop.querySelector('.hs-cmp-drop-sub');
  title.textContent = card.title;
  sub.textContent = card.sub;
  sub.hidden = !card.sub;
  e.drop.hidden = false;
  view.drag.shown = true;
}

function fileCount(event) {
  const items = event?.dataTransfer?.items;
  if (!items) return 0;
  let n = 0;
  for (const item of items) if (item && item.kind === 'file') n += 1;
  return Math.min(n, 99);
}

/** Re-ask what is under the pointer when it moved 6 px or more, or every 250 ms while it rests (dragover repeats). */
function updateDrop(event, force = false) {
  const x = Number(event.clientX);
  const y = Number(event.clientY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const d = view.drag;
  const now = Date.now();
  if (!force && Number.isFinite(d.x) && Math.abs(x - d.x) < 6 && Math.abs(y - d.y) < 6 && now - d.at < 250) return;
  d.x = x;
  d.y = y;
  d.at = now;
  showDrop(true, { count: fileCount(event), x, y });
}

function onDragEnter(event) {
  if (!dragHasFiles(event)) return;
  view.drag.depth += 1;
  updateDrop(event, true);
}
function onDragOver(event) {
  if (!dragHasFiles(event)) return;
  const target = event.target?.closest?.('[data-hs-drop]');
  if (!target) {
    // T-DD-7: nothing outside a drop target takes the drop, and the page never navigates.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
  }
  updateDrop(event);
}
function onDragLeave(event) {
  if (!dragHasFiles(event)) return;
  view.drag.depth = Math.max(0, view.drag.depth - 1);
  if (!view.drag.depth) showDrop(false);
}
function onDrop(event) {
  view.drag.depth = 0;
  showDrop(false);
  if (!event.target?.closest?.('[data-hs-drop]')) event.preventDefault();
}

// ---------- placeholder guard ----------

function onPlaceholderChange() {
  const input = view.els.input;
  if (!input) return;
  const value = input.getAttribute('placeholder') || '';
  if (value === view.ownPlaceholder) return;
  view.chatPlaceholder = value;
  schedule();
}

// ---------- install / uninstall ----------

function install() {
  if (view.installed || !IS_CAPIZ) return false;
  const form = byId('composer');
  const input = byId('promptInput');
  if (!form || !input) return false;
  ensureStyles();
  buildCard();
  view.installed = true;
  const root = doc().documentElement;
  root.classList.add('hs-composer-v2');

  const e = view.els;
  listen(globalThis, 'hs:composer-state', (event) => {
    const detail = event?.detail;
    if (detail && typeof detail === 'object') { view.latest = detail; view.latestAt = Date.now(); }
    schedule();
  });
  for (const type of ['hs:run-state', 'hs:session-changed', 'hs:team-changed', 'hs:profile-changed', 'hs:ready', 'hs:appearance', 'hs:readonly-preview', 'resize']) listen(globalThis, type, schedule);
  listen(e.input, 'input', (event) => { if (!event.isComposing) { syncSlashPalette(); syncMentions(); } schedule(); });
  listen(e.input, 'click', () => { syncSlashPalette(); syncMentions(); });
  listen(e.input, 'blur', () => { setTimeout(() => { if (doc().activeElement !== e.input) { if (view.paletteMode === 'slash') closePalette('blur'); closeMentions('blur'); } }, 120); });
  listen(doc(), 'keydown', onDocumentKey, true);
  if (e.shelf) listen(e.shelf, 'keydown', onShelfKey);
  listen(e.tiles, 'keydown', (event) => { if (event.key === 'Escape') view.els.input?.focus({ preventScroll: true }); });
  if (e.mic) listen(e.mic, 'contextmenu', openMicMenu);
  if (e.model) listen(e.model, 'click', openModelMenu, true);
  listen(doc(), 'dragenter', onDragEnter, true);
  listen(doc(), 'dragover', onDragOver, true);
  listen(doc(), 'dragleave', onDragLeave, true);
  listen(doc(), 'drop', onDrop, true);
  listen(doc(), 'dragend', () => { view.drag.depth = 0; showDrop(false); }, true);
  const scroller = byId('appScroll');
  listen(scroller, 'scroll', syncStrip, { passive: true });
  observe(scroller, syncStrip, { childList: true, subtree: false });

  const watched = { attributes: true, attributeFilter: ['hidden', 'disabled', 'class'] };
  for (const id of ['sendButton', 'stopButton', 'steerButton', 'queueButton', 'composerDropZone', 'voiceButton', 'voiceActivity', 'foreignChatNotice', ...NOTICE_IDS]) observe(byId(id), schedule, watched);
  observe(doc().body, schedule, { attributes: true, attributeFilter: ['class'] });
  observe(byId('messages'), schedule, { childList: true });
  if (e.shelf) observe(e.shelf, schedule, { childList: true });
  if (e.meter) observe(e.meter, schedule, { attributes: true, attributeFilter: ['style', 'data-level'] });
  const percent = byId('contextPercentLabel');
  if (percent) observe(percent, schedule, { childList: true, characterData: true, subtree: true });
  const modelName = byId('currentModelName');
  if (modelName) observe(modelName, () => { view.toSignature = ''; schedule(); }, { childList: true, characterData: true, subtree: true });
  observe(e.input, onPlaceholderChange, { attributes: true, attributeFilter: ['placeholder'] });
  if (typeof globalThis.ResizeObserver === 'function') {
    const sizes = new globalThis.ResizeObserver(() => schedule());
    sizes.observe(e.card);
    view.observers.push(sizes);
  }
  view.cleanups.push(onLocaleChange(() => { view.toSignature = ''; e.toCaption.textContent = ts('to'); e.plus.setAttribute('aria-label', ts('plus')); schedule(); }));
  syncStrip();
  render();
  return true;
}

function uninstall() {
  if (!view.installed) return;
  view.installed = false;
  closePalette('dispose');
  view.palette?.dispose?.();
  view.palette = null;
  closeMentions('dispose');
  view.mentions?.dispose?.();
  view.mentions = null;
  view.linkPop?.close?.('dispose');
  for (const observer of view.observers.splice(0)) { try { observer.disconnect(); } catch { /* gone */ } }
  for (const fn of view.cleanups.splice(0)) { try { fn(); } catch { /* gone */ } }
  for (const record of view.moved.splice(0).reverse()) {
    const { node, parent, next } = record;
    if (!parent) continue;
    parent.insertBefore(node, next && next.parentNode === parent ? next : null);
  }
  for (const record of view.attrs.splice(0).reverse()) {
    if (record.had) record.node.setAttribute(record.name, record.value); else record.node.removeAttribute(record.name);
  }
  for (const node of view.added.splice(0)) node.remove();
  for (const id of NOTICE_IDS) byId(id)?.classList.remove('hs-cmp-collapsed');
  const input = byId('promptInput');
  if (input && view.chatPlaceholder) input.setAttribute('placeholder', view.chatPlaceholder);
  const meter = byId('contextBarButton');
  meter?.classList.remove('hs-cmp-meter-hidden', 'hs-cmp-meter-novalue');
  ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].forEach((name) => meter?.removeAttribute(name));
  const root = doc().documentElement;
  for (const name of ['hs-composer-v2', 'hs-cmp-room', 'hs-cmp-unsaved', 'hs-cmp-narrow', 'hs-cmp-under', 'hs-cmp-listening', 'hs-cmp-writing']) root.classList.remove(name);
  byId('composer')?.setAttribute('data-hs-drop', 'composer');
  view.els = {};
  view.toSignature = '';
}

function applyFlag() {
  const on = composerEnabled({ stored: view.flagStored });
  if (on) install(); else uninstall();
}

function registerCommands() {
  // Native menus (Chat › …, DESIGN-3 §7.11) send these; they work with the flag off too (today's controls).
  onStudioCommand('attach-files', () => { if (view.installed) attachFiles(); else byId('attachMenu')?.querySelector('[data-attach="files"]')?.click(); });
  onStudioCommand('add-link', () => { openLinkPopover(); });
  onStudioCommand('capture-screen', () => { void captureScreen(); });
  onStudioCommand('open-model-menu', () => { if (!(view.installed && openModelMenu(null))) byId('modelMenuButton')?.click(); });
  onStudioCommand('open-palette', () => { openPalette({ via: 'menu' }); });
  onStudioCommand('dictate', () => { byId('voiceButton')?.click(); });
}

function harnessApi() {
  const api = {
    get installed() { return view.installed; },
    state() {
      return {
        installed: view.installed,
        capsule: view.capsule ? view.capsule.id : '',
        control: view.control ? { kind: view.control.kind, label: view.control.label, aria: view.control.aria, keycap: view.control.keycap, tooltip: view.control.tooltip, disabled: view.control.disabled, smallStop: view.control.smallStop, menu: view.control.menu.map((item) => item.id || '-') } : null,
        kind: view.ctx ? view.ctx.kind : '',
        agent: view.ctx ? view.ctx.agent.profile : '',
        width: view.width,
        fromEvent: Boolean(view.latest),
        paletteOpen: Boolean(view.palette?.isOpen()),
        mentionsOpen: Boolean(view.mentions?.isOpen()),
        linkOpen: Boolean(view.linkPop?.isOpen?.()),
      };
    },
    chatColumnRect: () => chatColumnRect(),
    openPalette: (options = {}) => { openPalette(options); return Boolean(view.palette?.isOpen()); },
    openLinkPopover: () => Boolean(openLinkPopover()),
    validateLink: (raw) => validateLink(String(raw ?? '')),
  };
  // Dev builds only: draw the drop card without a real drag (screenshots; it is view-only).
  // Dev builds only: draw a capsule state chat-core is not in right now (screenshots of §7.9; clicks then run nothing).
  if (globalThis.__HS_BOOT?.dev === true) {
    api.simulate = (detail = null) => {
      view.sim = detail && typeof detail === 'object' && typeof detail.capsule === 'string' && CAPSULE_IDS.includes(detail.capsule) ? { capsule: detail.capsule } : null;
      view.live = false;
      schedule();
      return Boolean(view.sim);
    };
  }
  if (globalThis.__HS_BOOT?.dev === true) api.previewDrop = (count = 3) => {
    const ctx = view.ctx || readContext();
    const target = ctx.kind === 'room' ? { kind: 'room' } : { kind: 'composer', agent: ctx.agent.profile };
    showDrop(Boolean(count), { count: Math.max(0, Math.min(99, Number(count) || 0)), target });
    return view.drag.shown;
  };
  return Object.freeze(api);
}

function start() {
  if (!IS_CAPIZ || !doc()) return;
  const form = byId('composer');
  if (form && !form.dataset.hsDrop) form.dataset.hsDrop = 'composer'; // the drop contract (§9.5), flag on or off
  registerCommands();
  try { Object.defineProperty(globalThis, '__hsComposer', { value: harnessApi(), configurable: true, enumerable: false, writable: false }); } catch { /* defined */ }
  try {
    globalThis.chrome?.storage?.onChanged?.addListener?.((changes, area) => {
      if (area && area !== 'local') return;
      if (!changes || !Object.prototype.hasOwnProperty.call(changes, FLAG_STORAGE_KEY)) return;
      const next = changes[FLAG_STORAGE_KEY]?.newValue;
      view.flagStored = typeof next === 'boolean' ? next : undefined;
      applyFlag();
    });
  } catch { /* no change events: read once per launch */ }
  Promise.resolve()
    .then(() => studioStore.get(FLAG_KEY))
    .then((value) => { view.flagStored = typeof value === 'boolean' ? value : undefined; }, () => {})
    .then(applyFlag)
    .catch((error) => console.warn('Capiz composer: not installed', error?.message));
}

start();
