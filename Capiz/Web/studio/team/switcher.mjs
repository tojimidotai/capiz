// Capiz, Stage 3 (T1 s3-sidebar): the ⌘J switcher (DESIGN-3 §5.3) and the sidebar's New chat ▾ menu (§5.4).
//
// The switcher is a floating kit.palette over the main column: Agents, Rooms and More. ⏎ opens an agent's direct chat
// (`__hsApp.openDirectChat`) or a room (`__hsApp.openRoom`), ⌘⏎ starts a new chat (or a new thread in a room), ⌥⏎ opens
// the agent card (`__hsTeam.openAgentCard`, T2) or Room settings (`__hsTeam.openRoomSettings`, R1). "New chat with…"
// mode (⇧⌘N, "Other agent…") lists agents only and ⏎ starts a new chat. Registered as
// `window.__hsTeam.openSwitcher({mode:'go'|'new-chat', section?})` and on the native command `open-switcher {mode}`.
//
// The New chat ▾ part (#hsNewChatMore, created by native/layout.mjs next to #hsNewChatButton, one Tab stop: ↓ on the
// main part opens it too) shows a native menu: "New chat with" + each served agent (✓ the agent for new chats),
// "Other agent…", "New room…" (only once R1's __hsTeam.openNewRoom exists). With two or more agents the main part says
// whose chat it starts: "New chat with Bumble".
//
// Data: chat-core's getTeam() (no Hermes calls here). Text is set as text by kit.palette / kit.showMenu.

import * as kit from '../kit.mjs';
import { onStudioCommand, IS_CAPIZ } from '../../lib/studio-native.mjs';
import { getLocale, subscribeLocale, t } from '../../lib/i18n.mjs';
import { avatarState, orderAgents, parseIdList } from '../../lib/team-model.mjs';
import {
  ts, readTeam, callHook, teamHooks, hasTeamHook, registerTeam, ensureStyles, loadDirectChatsFlag, directChatsOn,
  onDirectChatsFlag, goToPage, loadIdList, saveIdList, STORE_KEYS, toggleHidden, shortAge, isReadOnly, appState,
  normaliseTeam, nameKey, modalDialogOpen,
} from './shelf.mjs';

export const SWITCHER_MODES = Object.freeze(['go', 'new-chat']);
const SECTIONS = Object.freeze(['agents', 'rooms', 'more']);
const SHOW_HIDDEN_MAX = 5;
const MENU_AGENTS_MAX = 40;

/** The id of the agent whose id is exactly the typed text (folded like a name), or ''. */
export function exactAgentId(agents = [], query = '') {
  const key = nameKey(query);
  return key && agents.some((agent) => agent.id === key) ? key : '';
}

/** The meta (right column) of an agent row: its state, "Hidden", or how long ago its direct chat moved. */
export function agentMeta(agent, { hidden = false, now = Date.now() } = {}) {
  const shown = avatarState(agent.state);
  if (shown === 'unavailable') return ts('metaUnavailable');
  if (shown === 'waiting') return ts('metaWaiting');
  if (shown === 'working') return ts('metaWorking');
  if (shown === 'new') return ts('metaNew');
  if (hidden) return ts('metaHidden');
  return agent.lastActive ? shortAge(agent.lastActive, now) : '';
}

/**
 * The palette sections (pure): Agents (in the shelf's order, hidden agents after the others, marked "Hidden"), Rooms
 * (members as subtitle and keywords, so a member's name finds the room), More (pinned: New room…, New agent…, Manage
 * agents, "Show {Name} in direct chats" per hidden agent). "new-chat" mode: Agents only. `section` moves that section
 * to the top. Items carry what onPick needs; the DOM layer adds the leading pictures. `query`: an agent whose id is
 * exactly the typed text comes first (M-2: typing "bumble" finds bumble before an agent that took the name Bumble).
 */
export function switcherSections(team, {
  mode = 'go', order = [], hidden = [], canNewRoom = false, readOnly = false, section = '', now = Date.now(), query = '',
} = {}) {
  const goMode = mode !== 'new-chat';
  const hiddenIds = new Set(parseIdList(hidden));
  const ordered = orderAgents(team?.agents || [], { order, agentForNewChats: team?.agentForNewChats || '' });
  const agents = [...ordered.filter((a) => !hiddenIds.has(a.id)), ...ordered.filter((a) => hiddenIds.has(a.id))];
  const exact = exactAgentId(agents, query);
  if (exact) agents.unshift(...agents.splice(agents.findIndex((a) => a.id === exact), 1));
  const agentItems = agents.map((agent) => {
    const isHidden = hiddenIds.has(agent.id);
    const blocked = goMode && readOnly && agent.directChat?.exists !== true;
    return {
      id: `agent:${agent.id}`,
      kind: 'agent',
      profile: agent.id,
      title: agent.label || agent.title, // "Bumble · juniper" when the name clashes (M-2)
      subtitle: agent.description,
      meta: agentMeta(agent, { hidden: isHidden, now }),
      keywords: [agent.id],
      picture: agent.picture,
      state: blocked ? 'unavailable' : avatarState(agent.state),
      open: agent.state.open === true,
      disabled: agent.state.available === false || blocked,
      hidden: isHidden,
    };
  });
  const sections = [{ id: 'agents', title: ts('sectionAgents'), items: agentItems }];
  if (goMode) {
    const roomItems = (team?.rooms || []).map((room) => ({
      id: `room:${room.id}`,
      kind: 'room',
      roomId: room.id,
      title: room.name,
      subtitle: room.memberNames.join(', '),
      meta: room.working ? ts('metaWorking') : (room.sync !== 'saved' ? ts('capsuleNotSaved') : ''),
      keywords: [...room.memberNames, ...room.members].slice(0, 20),
      members: room.memberViews,
      picture: room.picture,
    }));
    sections.push({ id: 'rooms', title: ts('sectionRooms'), items: roomItems });
    const more = [];
    if (canNewRoom) {
      more.push({ id: 'more:new-room', kind: 'more', action: 'new-room', title: ts('moreNewRoom'), meta: '⌥⌘N', leading: 'plus', disabled: readOnly });
    }
    more.push({ id: 'more:new-agent', kind: 'more', action: 'new-agent', title: ts('moreNewAgent'), leading: 'plus' });
    more.push({ id: 'more:manage', kind: 'more', action: 'manage', title: ts('moreManage'), leading: 'agents' });
    for (const agent of agents.filter((a) => hiddenIds.has(a.id)).slice(0, SHOW_HIDDEN_MAX)) {
      more.push({ id: `more:show:${agent.id}`, kind: 'more', action: 'show', profile: agent.id, title: ts('moreShowAgent', { name: agent.label || agent.title }), leading: 'eye' });
    }
    sections.push({ id: 'more', title: ts('sectionMore'), pinned: true, items: more });
  }
  if (SECTIONS.includes(section)) {
    const index = sections.findIndex((entry) => entry.id === section);
    if (index > 0) sections.unshift(...sections.splice(index, 1));
  }
  return sections;
}

/** The hint row (§5.3). */
export function switcherHints(mode = 'go') {
  if (mode === 'new-chat') return [{ keys: '⏎', label: ts('hintNewChat') }, { keys: 'esc', label: ts('hintClose') }];
  return [
    { keys: '⏎', label: ts('hintOpen') },
    { keys: '⌘⏎', label: ts('hintNewChat') },
    { keys: '⌥⏎', label: ts('hintCustomise') },
    { keys: 'esc', label: ts('hintClose') },
  ];
}

/** What a pick does (pure): → { action, profile?, roomId?, thread? }. */
export function switcherAction(item, modifier, mode = 'go') {
  if (!item || typeof item !== 'object') return { action: 'none' };
  if (item.kind === 'agent') {
    if (mode === 'new-chat' || modifier === 'cmd') return { action: 'new-chat', profile: item.profile };
    if (modifier === 'option') return { action: 'customise', profile: item.profile };
    return { action: 'open-direct', profile: item.profile };
  }
  if (item.kind === 'room') {
    if (modifier === 'cmd') return { action: 'open-room', roomId: item.roomId, thread: 'new' };
    if (modifier === 'option') return { action: 'room-settings', roomId: item.roomId };
    return { action: 'open-room', roomId: item.roomId };
  }
  if (item.kind === 'more') return { action: item.action, profile: item.profile };
  return { action: 'none' };
}

/** The New chat ▾ menu (§5.4, pure): header, agents (✓ the agent for new chats), Other agent…, New room…. */
export function newChatMenuItems(team, { canNewRoom = false, readOnly = false, order = [] } = {}) {
  const agents = orderAgents(team?.agents || [], { order, agentForNewChats: team?.agentForNewChats || '' }).slice(0, MENU_AGENTS_MAX);
  const items = [{ id: 'header', header: true, title: ts('newChatWith') }];
  for (const agent of agents) {
    items.push({ id: `agent:${agent.id}`, title: agent.label || agent.title, checked: agent.id === team?.agentForNewChats, enabled: agent.state.available !== false });
  }
  items.push({ id: 'other', title: ts('otherAgent') });
  if (canNewRoom) {
    items.push({ separator: true });
    items.push({ id: 'new-room', title: ts('newRoom'), enabled: !readOnly, disabledReason: readOnly ? kit.readOnlyReason() : '' });
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------
// DOM (Capiz only)

const sw = { palette: null, mode: 'go', section: '', order: [], hidden: [], seq: 0, team: null, promoted: '' };

function fallbackTeam() {
  // An older chat core without getTeam: the served agent names (no pictures, states or rooms).
  return normaliseTeam({ agents: appState().profiles.map((profile) => ({ profile })), rooms: [], agentForNewChats: appState().profile });
}

function mainColumn() {
  return document.querySelector('main.shell > .app-scroll') || document.querySelector('main.shell');
}

function leadingFor(item) {
  if (item.kind === 'agent') {
    const avatar = kit.agentAvatar({ picture: item.picture, size: 24, state: item.state, label: item.title, open: item.open, seed: item.profile });
    avatar.el.removeAttribute('role');
    avatar.el.removeAttribute('aria-label');
    avatar.el.setAttribute('aria-hidden', 'true');
    return avatar.el;
  }
  if (item.kind === 'room') {
    const tile = kit.roomTile({ members: (item.members || []).map((m) => ({ picture: m.picture, label: m.title, seed: m.id })), picture: item.picture, size: 24, label: item.title });
    tile.el.setAttribute('aria-hidden', 'true');
    tile.el.removeAttribute('role');
    tile.el.removeAttribute('aria-label');
    return tile.el;
  }
  return item.leading || null;
}

function decorate(sections) {
  return sections.map((section) => ({ ...section, items: section.items.map((item) => ({ ...item, leading: leadingFor(item) })) }));
}

function customise(profile) {
  const hooks = teamHooks();
  if (typeof hooks?.openAgentCard === 'function') {
    try { hooks.openAgentCard(profile); return; } catch { /* fall back to the Agents page */ }
  }
  goToPage('agents', { select: profile });
}

function newAgent() {
  const hooks = teamHooks();
  if (typeof hooks?.openAgentCard === 'function') {
    try { hooks.openAgentCard({ create: true }); return; } catch { /* fall back to the Agents page */ }
  }
  goToPage('agents', { create: {} });
}

async function runAction(result) {
  switch (result.action) {
    case 'open-direct':
      if (!callHook('openDirectChat', result.profile).called) callHook('newChat', { profile: result.profile });
      break;
    case 'new-chat':
      callHook('newChat', { profile: result.profile });
      break;
    case 'customise':
      customise(result.profile);
      break;
    case 'open-room':
      callHook('openRoom', result.roomId, result.thread ? { thread: result.thread } : {});
      break;
    case 'room-settings':
      if (hasTeamHook('openRoomSettings')) teamHooks().openRoomSettings(result.roomId);
      else callHook('openRoom', result.roomId, {});
      break;
    case 'new-room':
      if (!isReadOnly()) teamHooks()?.openNewRoom?.();
      break;
    case 'new-agent':
      newAgent();
      break;
    case 'manage':
      goToPage('agents');
      break;
    case 'show':
      sw.hidden = await saveIdList(STORE_KEYS.hidden, toggleHidden(sw.hidden, result.profile, false));
      break;
    default:
      break;
  }
}

function onPick(item, { modifier } = {}) {
  const result = switcherAction(item, modifier, sw.mode);
  if (result.action === 'none') return false;
  // Close first, then act (an open can take a moment; the palette never waits for it).
  setTimeout(() => { void runAction(result); }, 0);
  return undefined;
}

async function refresh() {
  const pal = sw.palette;
  if (!pal?.isOpen()) return;
  const seq = (sw.seq += 1);
  const team = (await readTeam()) || fallbackTeam();
  if (seq !== sw.seq || sw.palette !== pal || !pal.isOpen()) return;
  const loading = !team.agents.length && appState().profiles.length > 0;
  pal.setLoading(loading);
  sw.team = team;
  applySections(pal);
}

function applySections(pal) {
  if (!sw.team) return;
  const query = pal.query();
  sw.promoted = exactAgentId(sw.team.agents, query);
  pal.setSections(decorate(switcherSections(sw.team, {
    mode: sw.mode, order: sw.order, hidden: sw.hidden, canNewRoom: hasTeamHook('openNewRoom'), readOnly: isReadOnly(), section: sw.section, query,
  })));
}

// M-2: an exact agent-id query moves that agent first (the palette ranks titles itself; it keeps our order in a tier).
function onQueryInput(pal) {
  if (sw.palette !== pal || !pal.isOpen() || !sw.team) return;
  if (exactAgentId(sw.team.agents, pal.query()) !== sw.promoted) applySections(pal);
}

/** window.__hsTeam.openSwitcher({mode, section}) → 'open' | 'closed' | 'agents' | 'blocked'. */
export async function openSwitcher({ mode = 'go', section = '' } = {}) {
  const wanted = SWITCHER_MODES.includes(mode) ? mode : 'go';
  const where = SECTIONS.includes(section) ? section : '';
  await loadDirectChatsFlag();
  if (!directChatsOn()) {
    // Flag off: today's surface (no switcher); the Agents page is the way to an agent.
    goToPage('agents');
    return 'agents';
  }
  // M-1: never over a modal (a kit sheet, Settings, or chat-core's own dialogs such as "Switch models?").
  if (kit.openSheetCount() > 0 || modalDialogOpen()) return 'blocked';
  if (sw.palette?.isOpen()) {
    if (sw.mode === wanted && !where) { sw.palette.close('toggle'); return 'closed'; }
    sw.palette.dispose();
    sw.palette = null;
  }
  sw.mode = wanted;
  sw.section = where;
  sw.team = null;
  sw.promoted = '';
  ensureStyles('../kit.css', './sidebar.css');
  const goMode = wanted === 'go';
  const pal = kit.palette({
    title: goMode ? ts('switcherTitle') : ts('newChatTitle'),
    placeholder: goMode ? ts('switcherPlaceholder') : ts('newChatPlaceholder'),
    sections: [],
    onPick,
    hints: switcherHints(wanted),
    mode: 'float',
    anchor: mainColumn(),
    emptyText: (query) => ts('nothingMatches', { query }),
    onClose: () => { if (sw.palette === pal) sw.palette = null; },
    maxRows: 9,
  });
  sw.palette = pal;
  pal.el.classList.add('hs-team-switcher');
  pal.el.dataset.mode = wanted;
  pal.el.querySelector('input')?.addEventListener('input', () => onQueryInput(pal));
  pal.setLoading(true);
  pal.open();
  const [order, hidden] = await Promise.all([loadIdList(STORE_KEYS.order), loadIdList(STORE_KEYS.hidden)]);
  sw.order = order;
  sw.hidden = hidden;
  await refresh();
  return 'open';
}

/** Harness/debug snapshot. */
function switcherState() {
  const pal = sw.palette;
  return {
    open: Boolean(pal?.isOpen()),
    mode: sw.mode,
    query: pal?.isOpen() ? pal.query() : '',
    active: pal?.isOpen() ? (pal.active()?.id ?? null) : null,
  };
}

// ---------- New chat ▾ ----------

let menuOpen = false;

async function openNewChatMenu(anchor) {
  if (menuOpen || modalDialogOpen()) return null; // M-1: not behind a modal dialog
  menuOpen = true;
  try {
    const team = (await readTeam()) || fallbackTeam();
    const order = await loadIdList(STORE_KEYS.order);
    const items = newChatMenuItems(team, { canNewRoom: hasTeamHook('openNewRoom'), readOnly: isReadOnly(), order });
    const choice = await kit.showMenu(items, anchor);
    if (typeof choice !== 'string') return null;
    if (choice.startsWith('agent:')) {
      const profile = choice.slice(6);
      if (team.agents.some((agent) => agent.id === profile)) callHook('newChat', { profile });
    } else if (choice === 'other') {
      void openSwitcher({ mode: 'new-chat' });
    } else if (choice === 'new-room' && !isReadOnly()) {
      teamHooks()?.openNewRoom?.();
    }
    return choice;
  } finally {
    menuOpen = false;
  }
}

function installNewChatSplit() {
  const more = document.getElementById('hsNewChatMore');
  const main = document.getElementById('hsNewChatButton');
  if (!more || !main) return;
  const wrap = more.closest('.hs-side-new-wrap') || more.parentElement;
  more.setAttribute('aria-label', ts('newChatMenu'));
  const sync = () => {
    const on = directChatsOn();
    more.hidden = !on;
    wrap?.classList.toggle('has-more', on);
  };
  more.addEventListener('click', (event) => {
    event.preventDefault();
    void openNewChatMenu(wrap || more);
  });
  main.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || event.metaKey || event.ctrlKey || event.shiftKey || more.hidden) return;
    event.preventDefault();
    void openNewChatMenu(wrap || more);
  });
  onDirectChatsFlag(sync);
  void loadDirectChatsFlag().then(sync);
  sync();

  const label = main.querySelector('.hs-side-label');
  const nameAgent = async () => {
    const team = await readTeam();
    // The text with the name exists only in English; "New chat" is there in every language.
    const agent = getLocale() === 'en' && team?.agents.length > 1 ? team.agents.find((entry) => entry.id === team.agentForNewChats) : null;
    if (agent) {
      delete label.dataset.i18n; // or the next change of language would write "New chat" over the name
      label.textContent = ts('menuNewChat', { name: agent.label || agent.title });
    } else if (!label.dataset.i18n) {
      label.dataset.i18n = 'ui.new.chat';
      label.textContent = t('ui.new.chat');
    }
    main.title = agent ? label.textContent : ''; // a long name is cut off
  };
  for (const name of ['hs:team-changed', 'hs:gateway-rediscovered', 'hs:profile-changed', 'hs:ready']) globalThis.addEventListener(name, () => void nameAgent());
  subscribeLocale(() => void nameAgent());
  void nameAgent();
}

// ---------- install ----------

function install() {
  registerTeam('openSwitcher', (options = {}) => openSwitcher(options && typeof options === 'object' ? options : {}));
  registerTeam('switcherState', switcherState);
  // ⌘J (Go › Agents and Rooms…) and ⇧⌘N (File › New Chat with Agent…) send this command (N1).
  onStudioCommand('open-switcher', (payload) => {
    void openSwitcher({ mode: payload && payload.mode === 'new-chat' ? 'new-chat' : 'go' });
  });
  globalThis.addEventListener('hs:team-changed', () => { void refresh(); });
  installNewChatSplit();
}

if (IS_CAPIZ && globalThis.document) {
  try {
    install();
  } catch (error) {
    console.warn('Capiz: the switcher could not start', error?.message);
  }
}
