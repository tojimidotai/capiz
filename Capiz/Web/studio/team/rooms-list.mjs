// Capiz, Stage 3 (T1 s3-sidebar): rooms in the chat list (DESIGN-3 §5.5, §5.10-5.12), slot #hsRoomsSlot.
//
// A "Rooms" group above chat-core's own list, in the Recents scope only, when there is at least one room. The caption
// folds the group (stored as hs.studio.rooms.collapsed). Each row shows the room tile, its name and a capsule
// ("Working" while an agent answers, "Not saved" while the room exists only in Capiz's records). The open room's
// threads fold out under it: "Main thread", the others, "New thread". A click opens the room or a thread
// (`__hsApp.openRoom(id, {thread})`; `thread:'new'` starts a new thread). Right-click: Open · New thread · Room
// settings… (R1's `__hsTeam.openRoomSettings`) · Delete room… (only with a chat-core `deleteRoom` hook). The sidebar
// search also filters rooms by name and member names. Rows are file drop targets that refuse files
// (`data-hs-drop="room"`; rooms take text only, DESIGN-3 §9.5).
//
// Data: chat-core's getTeam() rooms (DESIGN-3 §5.13). This module calls no `groups.*` method itself.

import * as kit from '../kit.mjs';
import { IS_CAPIZ } from '../../lib/studio-native.mjs';
import {
  ts, readTeam, callHook, appHooks, teamHooks, hasTeamHook, ensureStyles, loadDirectChatsFlag, directChatsOn,
  onDirectChatsFlag, appState, isReadOnly, STORE_KEYS, registerTeam, modalDialogOpen,
} from './shelf.mjs';
import { studioStore } from '../store.mjs';

/** The stored fold state: only `true` folds (anything else, junk included, is unfolded). */
export function parseCollapsed(raw) {
  return raw === true;
}

function fold(text) {
  return String(text || '').normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** Whether a room matches the sidebar search (name or a member's name or id). */
export function roomMatches(room, query = '') {
  const q = fold(String(query).trim()).slice(0, 200);
  if (!q) return true;
  return [room.name, ...room.memberNames, ...room.members].some((value) => fold(value).includes(q));
}

function threadRows(room) {
  const main = room.threads.find((thread) => thread.id === 'main');
  const rest = room.threads.filter((thread) => thread.id !== 'main');
  const rows = [
    { id: 'main', title: main?.title && main.title !== 'main' ? main.title : ts('mainThread'), unread: main?.unread || 0, current: main ? main.current : !rest.some((t) => t.current) },
    ...rest.map((thread) => ({ id: thread.id, title: thread.title || ts('mainThread'), unread: thread.unread, current: thread.current })),
  ];
  return rows.map((row) => ({
    ...row,
    ariaLabel: [ts('threadName', { thread: row.title, room: room.name }), row.unread ? ts('threadUnread', { count: row.unread }) : ''].filter(Boolean).join(', '),
  }));
}

/**
 * The rooms group (pure): visible (flag, the shelf setting, Recents scope, at least one room after the search),
 * collapsed, count, and rows with their capsule, accessible name and, for the open room (unless its threads are
 * folded), the thread rows.
 */
export function roomsListModel(team, {
  enabled = true, botMode = true, scope = 'recents', query = '', collapsed = false, openingId = '', folded = [],
} = {}) {
  const rooms = (team?.rooms || []).filter((room) => roomMatches(room, query));
  const visible = Boolean(enabled && botMode && scope === 'recents' && rooms.length > 0);
  const foldedSet = new Set(Array.isArray(folded) ? folded : [...(folded || [])]);
  const rows = rooms.map((room) => {
    const opening = openingId === room.id;
    const capsule = opening ? null : (room.working ? 'working' : (room.sync !== 'saved' ? 'notSaved' : null));
    const words = [ts('roomName', { name: room.name, count: room.members.length })];
    if (opening) words.push(ts('roomOpening'));
    else if (room.working) words.push(ts('roomAnswering'));
    if (room.sync !== 'saved') words.push(ts('roomNotSaved'));
    const threadsShown = room.open && !foldedSet.has(room.id);
    return {
      id: room.id,
      name: room.name,
      members: room.memberViews,
      memberNames: room.memberNames,
      picture: room.picture,
      open: room.open,
      opening,
      capsule,
      ariaLabel: words.join(', '),
      threadsShown,
      threads: threadsShown ? threadRows(room) : [],
    };
  });
  return { visible, collapsed: Boolean(collapsed), count: rooms.length, rows };
}

/** The room row's menu (pure). */
export function roomMenuItems(row, { canSettings = false, canDelete = false, readOnly = false } = {}) {
  const items = [
    { id: 'open', title: ts('roomMenuOpen') },
    { id: 'new-thread', title: ts('roomMenuNewThread') },
  ];
  if (canSettings) items.push({ id: 'settings', title: ts('roomMenuSettings') });
  if (canDelete) {
    items.push({ separator: true });
    items.push({ id: 'delete', title: ts('roomMenuDelete'), enabled: !readOnly, disabledReason: readOnly ? kit.readOnlyReason() : '' });
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------
// DOM (Capiz only)

const rl = {
  slot: null,
  team: null,
  seq: 0,
  enabled: false,
  collapsed: false,
  openingId: '',
  folded: new Set(),
  query: '',
  frame: 0,
  model: null,
};

function scope() {
  const recents = document.getElementById('sessionMenuTabRecents');
  return !recents || recents.getAttribute('aria-pressed') !== 'false' ? 'recents' : 'projects';
}

function scheduleRender() {
  if (rl.frame) return;
  rl.frame = setTimeout(() => { rl.frame = 0; render(); }, 24);
}

async function refreshTeam() {
  const seq = (rl.seq += 1);
  const team = await readTeam();
  if (seq !== rl.seq) return;
  rl.team = team;
  scheduleRender();
}

function focusKeyOf(node) {
  return node instanceof Element ? node.closest('[data-focus-key]')?.dataset.focusKey || '' : '';
}

function capsuleNode(row) {
  if (row.opening) return kit.h('span', { class: 'hs-team-room-spin', attrs: { 'aria-hidden': 'true' } }, kit.spinner({ size: 12 }));
  if (row.capsule === 'working') return kit.h('span', { class: 'hs-team-room-capsule is-working', text: ts('capsuleWorking'), attrs: { 'aria-hidden': 'true' } });
  if (row.capsule === 'notSaved') return kit.h('span', { class: 'hs-team-room-capsule is-notsaved', text: ts('capsuleNotSaved'), title: ts('notSavedTip'), attrs: { 'aria-hidden': 'true' } });
  return null;
}

function roomRow(row) {
  const tile = kit.roomTile({ members: row.members.map((m) => ({ picture: m.picture, label: m.title, seed: m.id })), picture: row.picture, size: 20, label: row.name });
  tile.el.setAttribute('aria-hidden', 'true');
  tile.el.removeAttribute('role');
  tile.el.removeAttribute('aria-label');
  const button = kit.h('button', {
    class: ['hs-team-room', row.open && 'is-open'],
    type: 'button',
    dataset: { room: row.id, focusKey: `room:${row.id}`, hsDrop: 'room', hsRoom: row.id, hsDropLabel: ts('roomDropLabel', { room: row.name }) },
    attrs: {
      'aria-label': row.ariaLabel,
      'aria-current': row.open ? 'true' : null,
      'aria-expanded': row.open ? String(row.threadsShown) : null,
    },
    title: row.capsule === 'notSaved' ? ts('notSavedTip') : null,
  }, tile.el, kit.h('span', { class: 'hs-team-room-name', text: row.name, attrs: { dir: 'auto' } }), capsuleNode(row));
  const nodes = [button];
  if (row.threadsShown) {
    const group = kit.h('div', { class: 'hs-team-threads', role: 'group', attrs: { 'aria-label': ts('threadsLabel', { room: row.name }) } });
    for (const thread of row.threads) {
      group.append(kit.h('button', {
        class: ['hs-team-thread', thread.current && 'is-current'],
        type: 'button',
        dataset: { room: row.id, thread: thread.id, focusKey: `thread:${row.id}:${thread.id}` },
        attrs: { 'aria-label': thread.ariaLabel, 'aria-current': thread.current ? 'true' : null },
      }, kit.h('span', { class: 'hs-team-thread-name', text: thread.title, attrs: { dir: 'auto' } }),
      thread.unread ? kit.h('span', { class: 'hs-team-thread-count', text: String(thread.unread), attrs: { 'aria-hidden': 'true' } }) : null));
    }
    group.append(kit.h('button', {
      class: 'hs-team-thread is-new',
      type: 'button',
      dataset: { room: row.id, thread: 'new', focusKey: `thread:${row.id}:new` },
      attrs: { 'aria-label': `${ts('newThread')}, ${row.name}` },
    }, kit.icon('plus', { size: 12 }), kit.h('span', { class: 'hs-team-thread-name', text: ts('newThread') })));
    nodes.push(group);
  }
  return kit.h('div', { class: 'hs-team-room-row', dataset: { room: row.id } }, ...nodes);
}

function render() {
  if (!rl.slot) return;
  const model = roomsListModel(rl.team, {
    enabled: rl.enabled,
    botMode: appState().botMode,
    scope: scope(),
    query: rl.query,
    collapsed: rl.collapsed,
    openingId: rl.openingId,
    folded: rl.folded,
  });
  rl.model = model;
  rl.slot.hidden = !model.visible;
  if (!model.visible) { rl.slot.replaceChildren(); return; }
  const focusKey = rl.slot.contains(document.activeElement) ? focusKeyOf(document.activeElement) : '';
  const headingId = 'hsRoomsCaption';
  const toggle = kit.h('button', {
    class: 'hs-team-rooms-toggle',
    type: 'button',
    dataset: { focusKey: 'caption' },
    attrs: { 'aria-expanded': String(!model.collapsed), 'aria-controls': 'hsRoomsList' },
  }, kit.icon('chevron-down', { size: 10 }), kit.h('span', { class: 'hs-team-rooms-title', text: ts('roomsCaption') }),
  kit.h('span', { class: 'hs-team-rooms-count', text: String(model.count), attrs: { 'aria-label': ts('roomsCount', { count: model.count }) } }));
  const heading = kit.h('div', { class: 'hs-team-rooms-cap', id: headingId, role: 'heading', attrs: { 'aria-level': '3' } }, toggle);
  const list = kit.h('div', { class: 'hs-team-rooms-list', id: 'hsRoomsList', role: 'group', attrs: { 'aria-labelledby': headingId }, hidden: model.collapsed });
  if (!model.collapsed) for (const row of model.rows) list.append(roomRow(row));
  const section = kit.h('section', { class: ['hs-team-rooms', model.collapsed && 'is-collapsed'] }, heading, list);
  rl.slot.replaceChildren(section);
  if (focusKey) {
    const again = rl.slot.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
    again?.focus({ preventScroll: true });
  }
}

// ---------- actions ----------

async function openRoom(id, options = {}) {
  if (rl.openingId || modalDialogOpen()) return; // M-1: never change the chat behind a modal dialog
  const { called, result } = callHook('openRoom', id, options);
  if (!called) return;
  rl.openingId = id;
  render();
  try { await result; } catch { /* chat-core shows its own toast */ }
  if (rl.openingId === id) rl.openingId = '';
  rl.folded.delete(id);
  void refreshTeam();
}

async function setCollapsed(next) {
  rl.collapsed = Boolean(next);
  render();
  try { await studioStore.set(STORE_KEYS.roomsCollapsed, rl.collapsed); } catch { /* kept for this launch */ }
}

async function confirmDelete(row) {
  const ok = await kit.confirm({
    title: ts('deleteTitle', { room: row.name }),
    message: ts('deleteMessage'),
    confirmLabel: ts('deleteConfirm'),
    tone: 'destructive',
  });
  if (ok && !isReadOnly()) callHook('deleteRoom', row.id);
}

async function showRoomMenu(id, anchor) {
  const row = rl.model?.rows.find((entry) => entry.id === id);
  if (!row) return;
  const items = roomMenuItems(row, {
    canSettings: hasTeamHook('openRoomSettings'),
    canDelete: typeof appHooks()?.deleteRoom === 'function',
    readOnly: isReadOnly(),
  });
  const choice = await kit.showMenu(items, anchor);
  if (choice === 'open') void openRoom(id);
  else if (choice === 'new-thread') void openRoom(id, { thread: 'new' });
  else if (choice === 'settings') teamHooks()?.openRoomSettings?.(id);
  else if (choice === 'delete') void confirmDelete(row);
}

// ---------- events ----------

function onClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest('.hs-team-rooms-toggle')) { void setCollapsed(!rl.collapsed); return; }
  const thread = target.closest('.hs-team-thread');
  if (thread) {
    void openRoom(thread.dataset.room, { thread: thread.dataset.thread });
    return;
  }
  const room = target.closest('.hs-team-room');
  if (room) void openRoom(room.dataset.room);
}

function onContextMenu(event) {
  const target = event.target instanceof Element ? event.target.closest('.hs-team-room, .hs-team-thread') : null;
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  void showRoomMenu(target.dataset.room, event.clientX || event.clientY ? event : target);
}

function focusables() {
  return rl.slot ? [...rl.slot.querySelectorAll('.hs-team-rooms-toggle, .hs-team-room, .hs-team-thread')] : [];
}

function onKeyDown(event) {
  const target = event.target instanceof Element ? event.target.closest('button') : null;
  if (!target || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
  const items = focusables();
  const index = items.indexOf(target);
  let next = null;
  if (event.key === 'ArrowDown') next = items[Math.min(items.length - 1, index + 1)];
  else if (event.key === 'ArrowUp') next = items[Math.max(0, index - 1)];
  else if (event.key === 'ArrowRight' && target.matches('.hs-team-room.is-open')) {
    event.preventDefault();
    if (rl.folded.delete(target.dataset.room)) render();
    return;
  } else if (event.key === 'ArrowLeft' && target.matches('.hs-team-room.is-open, .hs-team-thread')) {
    event.preventDefault();
    const id = target.dataset.room;
    if (!rl.folded.has(id)) { rl.folded.add(id); render(); }
    rl.slot.querySelector(`.hs-team-room[data-room="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    return;
  } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
    if (target.dataset.room) { event.preventDefault(); void showRoomMenu(target.dataset.room, target); }
    return;
  } else if ((event.key === 'Enter' || event.key === ' ') && event.repeat) {
    event.preventDefault(); // a held key never opens again and again
    return;
  }
  if (next && next !== target) {
    event.preventDefault();
    next.focus({ preventScroll: true });
  }
}

/** Harness/debug snapshot. */
function roomsState() {
  const model = rl.model;
  return {
    visible: Boolean(model?.visible),
    collapsed: rl.collapsed,
    scope: scope(),
    query: rl.query,
    rows: (model?.rows || []).map((row) => ({ id: row.id, capsule: row.capsule, open: row.open, opening: row.opening, threads: row.threads.map((t) => ({ id: t.id, current: t.current })) })),
  };
}

function install() {
  const slot = document.getElementById('hsRoomsSlot');
  if (!slot || rl.slot) return false;
  rl.slot = slot;
  ensureStyles('../kit.css', './sidebar.css');
  slot.addEventListener('click', onClick);
  slot.addEventListener('contextmenu', onContextMenu);
  slot.addEventListener('keydown', onKeyDown);
  for (const name of ['hs:team-changed', 'hs:gateway-rediscovered', 'hs:ready']) globalThis.addEventListener(name, () => { void refreshTeam(); });
  for (const name of ['hs:botmode-changed', 'hs:readonly-preview', 'hs:sessions-updated']) globalThis.addEventListener(name, scheduleRender);
  const search = document.getElementById('sessionSearchInput');
  search?.addEventListener('input', () => { rl.query = String(search.value || '').slice(0, 200); scheduleRender(); });
  const recents = document.getElementById('sessionMenuTabRecents');
  if (recents && typeof MutationObserver === 'function') {
    new MutationObserver(scheduleRender).observe(recents, { attributes: true, attributeFilter: ['aria-pressed'] });
  }
  onDirectChatsFlag((on) => { rl.enabled = on; scheduleRender(); });
  void loadDirectChatsFlag().then((on) => { rl.enabled = on; scheduleRender(); });
  void studioStore.get(STORE_KEYS.roomsCollapsed, false).then((value) => { rl.collapsed = parseCollapsed(value); scheduleRender(); }, () => {});
  void refreshTeam();
  setTimeout(() => { void refreshTeam(); }, 1500);
  registerTeam('roomsState', roomsState);
  return true;
}

if (IS_CAPIZ && globalThis.document) {
  try {
    if (!install()) globalThis.addEventListener('hs:layout-ready', () => install(), { once: true });
  } catch (error) {
    console.warn('Capiz: the rooms list could not start', error?.message);
  }
}
