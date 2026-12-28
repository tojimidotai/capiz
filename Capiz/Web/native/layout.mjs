// Capiz: desktop window layout (MIT, like the extension UI it adapts).
//
// Imported once by native/boot.mjs, alongside sidepanel.js (studio/shell.mjs follows it). Upstream files stay untouched: this module
// restructures the side-panel DOM at runtime and pairs with native/studio.css (loaded last). See native/HOOKS.md.
//
//  - Left sidebar <aside id="hsSidebar">: brand row, New chat, the page nav (Stage 2, mounted by studio/shell.mjs
//    through window.__hsLayout.mountNav), the extension's own #sessionMenu (moved, every id kept, so sidepanel.js
//    keeps rendering Recents / Projects into it), then Settings. The agents have a page of their own (Team, #hsNav-agents);
//    the old footer Agents button (#hsAgentsButton) stays only as a hidden fallback, shown when the page shell is missing.
//    studio/shell.mjs puts the switch (#hsSwitch: Agents, Chat, Code) under the brand row. It follows the window event
//    'hs:sidebar-visible' {visible}: a drawer counts as hidden while it is closed.
//  - window.__hsLayout = { mountNav(node), closeDrawerIfNarrow(), revealSidebar(opts), navUnavailable(reason),
//    pageSide({top, body} | null), state() } and the window event 'hs:layout-ready' {ok, wide, collapsed} once init() has run.
//    Resizable 232–400 px (chrome.storage.local 'hs.layout.sidebarWidth'), collapsible
//    ('hs.layout.sidebarCollapsed'); below 900 px it becomes an overlay drawer.
//  - #sessionMenu stays shown in sidebar mode: sidepanel.js hides it after a pick, an outside click or Escape,
//    and the observer here shows it again (its Projects tab only refreshes while the menu reads as open).
//  - Settings: a persistent category list beside the active pane (CSS); this module only marks the active
//    category, adds the click-to-close backdrop and opens a pane when Settings opens on its home view.
//  - Chat rows: right-click opens a native context menu (Rename, Move to Project…, Copy Chat ID; op 'menu.popup'),
//    double-click starts the inline rename.
//  - Native commands: 'toggle-sidebar', 'search-chats'. Native ops: 'window.setSidebarVisible', 'menu.popup'.
//  - Stage 3 (T1 s3-sidebar, DESIGN-3 §4, BUILD-PLAN-3 §4 "DOM slots"): four empty slots the team modules fill, each
//    `hidden` until its owner shows content: #hsShelfSlot (sidebar, after the page nav), #hsRoomsSlot (in #sessionMenu,
//    after Recents | Projects and the search, before chat-core's list), #hsChatTopSlot (sticky, top of the chat
//    column) and #hsChatInspectorSlot (chat column, right: docked when the main column is ≥ 1100 px wide, else an
//    overlay; html.hs-inspector-open / hs-inspector-docked, data-mode on the slot). Density: html.hs-density-compact
//    under 760 px of window height (else hs-density-comfortable; event 'hs:density-changed' {compact}). ⌥⌘1…⌥⌘6 open
//    the direct chat at that shelf position. New chat gets a ▾ part (#hsNewChatMore, hidden until studio/team/
//    switcher.mjs wires its menu). Slot styles: studio/team/sidebar.css (linked here).
//  - pageSide: the open page's own part of the sidebar (Code's projects) in the places of New chat and the chats list.
//
// Everything is feature-detected and the entry point is wrapped, so a failure here leaves the stock layout working.

import * as studio from '../lib/studio-native.mjs';
import * as i18n from '../lib/i18n.mjs';
import { iconSVG, hasIcon } from '../studio/icons.mjs';

const WIDE_MEDIA = '(min-width: 900px)';
const SETTINGS_PANEL_MEDIA = '(min-width: 720px)';
const REDUCED_MOTION_MEDIA = '(prefers-reduced-motion: reduce)';
const SIDEBAR_MIN = 232;
const SIDEBAR_MAX = 400;
const SIDEBAR_DEFAULT = 288;
const SIDEBAR_KEY_STEP = 8;
const STORE_WIDTH = 'hs.layout.sidebarWidth';
const STORE_COLLAPSED = 'hs.layout.sidebarCollapsed';
// Synchronous mirror of the two values above, so a launch paints the stored width at once.
const LOCAL_MIRROR = 'hs.layout.sidebar.v1';
const SETTINGS_PANE_MEMORY = 'hs.layout.settingsPane';
const ANIMATION_MS = 300;
const REVEAL_MUTE_MS = 1500;
// Stage 3 (T1): density and Room details docking (DESIGN-3 §4.2, §5.6).
const COMPACT_BELOW_HEIGHT = 760;
const INSPECTOR_DOCK_MIN_MAIN = 1100;
const SHELF_SHORTCUTS = 6;

const root = document.documentElement;

const layout = {
  wide: true,
  width: SIDEBAR_DEFAULT,
  collapsed: false,
  drawerOpen: false,
  sidebar: null,
  resizer: null,
  agentsButton: null,
  newChatButton: null,
  // Stage 3: New chat's wrapper (main part + ▾) and the four team slots.
  newChatWrap: null,
  slots: { shelf: null, rooms: null, chatTop: null, inspector: null, pageTop: null, pageBody: null },
  density: 'comfortable',
  inspectorMode: '',
  // Stage 2 page nav (#hsNav), once studio/shell.mjs has mounted it.
  nav: null,
  navMounted: false,
  navObserver: null,
  menu: null,
  menuObserver: null,
  revealMutedUntil: 0,
  animTimer: 0,
  refreshTimer: 0,
  pendingSelectedScroll: false,
  populatedAfterReady: false,
  lastNativeVisible: null,
  scrolled: false,
  settingsOpen: false,
  wideQuery: null,
  settingsQuery: null,
};

// ---------- small helpers ----------

const byId = (id) => document.getElementById(id);
const now = () => Date.now();

function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
}

function media(query) {
  try { return globalThis.matchMedia ? globalThis.matchMedia(query) : null; } catch { return null; }
}

function onMediaChange(query, handler) {
  if (!query) return;
  if (typeof query.addEventListener === 'function') query.addEventListener('change', handler);
  else if (typeof query.addListener === 'function') query.addListener(handler);
}

const reducedMotion = () => Boolean(media(REDUCED_MOTION_MEDIA)?.matches);
const clampWidth = (value) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(Number(value) || SIDEBAR_DEFAULT)));

/** window.__hsApp (chat-core hooks), when present. */
function app() {
  const hooks = globalThis.__hsApp;
  return hooks && typeof hooks === 'object' ? hooks : null;
}

/** Call an __hsApp hook. Returns { called, result }. */
function callApp(name, ...args) {
  const hooks = app();
  const fn = hooks?.[name];
  if (typeof fn !== 'function') return { called: false, result: undefined };
  try {
    const result = fn.apply(hooks, args);
    if (result && typeof result.catch === 'function') result.catch((error) => console.warn(`Capiz layout: __hsApp.${name} failed`, error));
    return { called: true, result };
  } catch (error) {
    console.warn(`Capiz layout: __hsApp.${name} failed`, error);
    return { called: false, result: undefined };
  }
}

function nativeOp(op, args) {
  if (!studio.IS_CAPIZ || typeof studio.nativeCall !== 'function') return;
  studio.nativeCall(op, args).catch(() => { /* older native layer without this op */ });
}

/** Translated label for an existing locale key, or the English fallback when the key is missing. */
function label(key, fallback) {
  try {
    if (typeof i18n.t === 'function') {
      const text = i18n.t(key);
      if (text && text !== key) return text;
    }
  } catch { /* i18n not ready */ }
  return fallback;
}

function uiText(text) {
  try { return typeof i18n.translateUiText === 'function' ? i18n.translateUiText(text) : text; } catch { return text; }
}

/** A text span that follows locale changes (sidepanel's localize() rewrites [data-i18n] nodes). */
function textSpan(className, key, fallback) {
  const span = el('span', className);
  span.textContent = label(key, fallback);
  if (key && label(key, '') !== '') span.dataset.i18n = key;
  return span;
}

function dispatchResize() {
  // sidepanel.js re-measures the composer popovers and the dock anchor on window resize.
  try { globalThis.dispatchEvent(new Event('resize')); } catch { /* non-DOM */ }
}

// ---------- persistence ----------

function readMirror() {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(LOCAL_MIRROR) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeMirror() {
  try { globalThis.localStorage?.setItem(LOCAL_MIRROR, JSON.stringify({ width: layout.width, collapsed: layout.collapsed })); } catch { /* storage unavailable */ }
}

function storageArea() {
  return globalThis.chrome?.storage?.local || null;
}

function persist(items) {
  writeMirror();
  try {
    const pending = storageArea()?.set(items);
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch { /* storage unavailable */ }
}

async function readStoredLayout() {
  try {
    const area = storageArea();
    if (!area) return {};
    return (await area.get([STORE_WIDTH, STORE_COLLAPSED])) || {};
  } catch {
    return {};
  }
}

// ---------- icons (own artwork; stroke glyphs drawn in currentColor) ----------

const ICONS = {
  compose: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.25 2.75H4.25a1.5 1.5 0 0 0-1.5 1.5v7.5a1.5 1.5 0 0 0 1.5 1.5h7.5a1.5 1.5 0 0 0 1.5-1.5v-4"/><path d="M11.9 2.1a1.27 1.27 0 0 1 1.8 1.8L8.3 9.3l-2.35.65.65-2.35z"/></svg>',
  agents: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5.4" r="2.3"/><path d="M1.9 13.1c.45-2.3 2.05-3.55 4.1-3.55s3.65 1.25 4.1 3.55"/><path d="M10.6 3.45a2 2 0 0 1 0 3.9"/><path d="M11.7 9.75c1.3.35 2.15 1.35 2.4 2.95"/></svg>',
  settings: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.25 4.75h6.5M12.25 4.75h1.5M2.25 11.25h1.5M7.25 11.25h6.5"/><circle cx="10.5" cy="4.75" r="1.75"/><circle cx="5.5" cy="11.25" r="1.75"/></svg>',
};

function chevronSpan() {
  const span = el('span', 'hs-icon hs-side-new-chevron', { 'aria-hidden': 'true' });
  span.innerHTML = hasIcon('chevron-down') ? iconSVG('chevron-down', 10) : ''; // trusted: shipped glyph markup only
  return span;
}

function iconSpan(name) {
  const span = el('span', 'hs-icon', { 'aria-hidden': 'true' });
  span.innerHTML = ICONS[name] || '';
  return span;
}

function kbd(text) {
  const node = el('kbd', 'hs-kbd', { 'aria-hidden': 'true' });
  node.textContent = text;
  return node;
}

// ---------- sidebar DOM ----------

function buildSidebar(shell, menu) {
  const aside = el('aside', 'hs-sidebar', { id: 'hsSidebar' });
  aside.setAttribute('aria-label', uiText('Sidebar'));
  const inner = el('div', 'hs-sidebar-inner');

  const brand = el('div', 'hs-sidebar-brand');
  const mark = el('span', 'hs-brand-mark', { 'aria-hidden': 'true' });
  const name = el('span', 'hs-brand-name');
  name.dataset.i18nInvariant = '';
  const appWord = el('b');
  appWord.textContent = 'Capiz';
  name.append(appWord);
  brand.append(mark, name);
  probeBrandMark();

  const newChat = el('button', 'hs-side-new', { id: 'hsNewChatButton', type: 'button' });
  newChat.append(iconSpan('compose'), textSpan('hs-side-label', 'ui.new.chat', 'New chat'));
  if (studio.IS_CAPIZ) newChat.append(kbd('⌘N'));
  newChat.addEventListener('click', newChatAction);
  // Stage 3 (DESIGN-3 §5.4): New chat ▾. The main part keeps its id, click and ⌘N; the ▾ part opens a native menu that
  // studio/team/switcher.mjs builds (one Tab stop: ↓ on the main part opens it too). Hidden until that module shows it.
  const newChatWrap = el('div', 'hs-side-new-wrap');
  const newChatMore = el('button', 'hs-side-new-more', { id: 'hsNewChatMore', type: 'button', tabindex: '-1', 'aria-haspopup': 'menu' });
  newChatMore.setAttribute('aria-label', uiText('More ways to start a chat'));
  newChatMore.hidden = true;
  newChatMore.append(chevronSpan());
  newChatWrap.append(newChat, newChatMore);

  const foot = el('div', 'hs-sidebar-foot', { role: 'group' });
  // Stage 2: the agents have a page (Team, #hsNav-agents, studio/shell.mjs). This footer button is only a
  // fallback for when the page shell is missing or never mounts its nav (navUnavailable), so the Bot Mode deck and
  // Settings > Agents stay one click away exactly as before. Hidden until then; mountNav removes it.
  const agents = el('button', 'hs-side-item', { id: 'hsAgentsButton', type: 'button', 'aria-expanded': 'false' });
  agents.hidden = true;
  const agentsLabel = el('span', 'hs-side-label');
  agentsLabel.textContent = uiText('Agents');
  agents.append(iconSpan('agents'), agentsLabel);
  agents.addEventListener('click', agentsAction);
  const settings = el('button', 'hs-side-item', { id: 'hsSettingsButton', type: 'button' });
  settings.append(iconSpan('settings'), textSpan('hs-side-label', 'ui.settings', 'Settings'));
  if (studio.IS_CAPIZ) settings.append(kbd('⌘,'));
  settings.addEventListener('click', () => { closeDrawerIfNarrow(); openSettings(); });
  foot.append(agents, settings);

  inner.append(brand, newChatWrap, foot);

  const resizer = el('div', 'hs-sidebar-resizer', {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-controls': 'hsSidebar',
    'aria-valuemin': String(SIDEBAR_MIN),
    'aria-valuemax': String(SIDEBAR_MAX),
    'aria-valuenow': String(layout.width),
  });
  resizer.setAttribute('aria-label', uiText('Resize sidebar'));
  resizer.title = uiText('Drag to resize. Double-click to reset.');
  aside.append(inner, resizer);

  const scrim = el('div', 'hs-drawer-scrim', { 'aria-hidden': 'true' });
  scrim.addEventListener('click', () => setDrawerOpen(false));

  shell.insertBefore(aside, shell.firstChild);
  aside.after(scrim);
  // Last, once the sidebar is in the document: the extension's sessions drawer becomes the sidebar body.
  foot.before(menu);
  // Stage 3: the direct chats shelf slot sits between the page nav (mounted after New chat) and the chats list.
  const shelfSlot = el('div', 'hs-slot hs-shelf-slot', { id: 'hsShelfSlot' });
  shelfSlot.hidden = true;
  menu.before(shelfSlot);
  layout.slots.shelf = shelfSlot;
  // The open page's own part (pageSide): one slot in the place of New chat, one in the place of the chats list.
  const pageTop = el('div', 'hs-slot', { id: 'hsPageTopSlot' });
  const pageBody = el('div', 'hs-slot', { id: 'hsPageBodySlot' });
  Object.assign(pageBody.style, { flex: '1 1 auto', minHeight: '0' });
  pageTop.hidden = pageBody.hidden = true;
  newChatWrap.before(pageTop);
  menu.after(pageBody);
  Object.assign(layout.slots, { pageTop, pageBody });

  if (typeof i18n.subscribeLocale === 'function') {
    try { i18n.subscribeLocale(() => { agentsLabel.textContent = uiText('Agents'); }); } catch { /* optional */ }
  }

  layout.sidebar = aside;
  layout.resizer = resizer;
  layout.agentsButton = agents;
  layout.newChatButton = newChat;
  layout.newChatWrap = newChatWrap;
  installResizer(resizer);
}

// ---------- Stage 2 page nav (window.__hsLayout.mountNav) ----------

/**
 * Put the page nav (built by studio/shell.mjs) under New chat, above the chats list. The footer Agents fallback goes
 * away: the nav leads to the page Team. Returns true when the node is in place.
 */
function mountNav(node) {
  if (!(node instanceof Element) || !layout.sidebar) return false;
  // A second mount (the shell rebuilt its nav) replaces the first.
  if (layout.nav && layout.nav !== node && layout.nav.isConnected) layout.nav.remove();
  const button = layout.newChatButton?.isConnected ? layout.newChatButton : byId('hsNewChatButton');
  // Stage 3: New chat sits in a wrapper with its ▾ part; the nav goes after the wrapper.
  const anchor = layout.newChatWrap?.isConnected && layout.newChatWrap.contains(button) ? layout.newChatWrap : button;
  if (anchor && layout.sidebar.contains(anchor)) {
    if (anchor.nextElementSibling !== node) anchor.after(node);
  } else if (layout.menu?.parentNode) {
    layout.menu.before(node);
  } else {
    return false;
  }
  // The shelf slot follows the nav (DESIGN-3 §5.2: under the nav, above Search chats).
  const shelfSlot = layout.slots.shelf;
  if (shelfSlot?.isConnected && node.nextElementSibling !== shelfSlot) node.after(shelfSlot);
  layout.nav = node;
  layout.navMounted = true;
  if (layout.agentsButton) {
    layout.agentsButton.remove();
    layout.agentsButton = null;
  }
  // The nav may change its rows (pins, badges): keep the Bot Mode state on the row Team, if it is there.
  layout.navObserver?.disconnect();
  if (typeof MutationObserver === 'function') {
    layout.navObserver = new MutationObserver(syncAgentsIndicator);
    layout.navObserver.observe(node, { childList: true, subtree: true });
  }
  syncAgentsIndicator();
  return true;
}

/**
 * The open page's own part of the sidebar ({top, body} nodes) instead of New chat and the chats list; null brings those
 * back. They stay in the document: sidepanel.js keeps drawing into the list, and it keeps its scroll position. Hidden by
 * style, because #sessionMenu's `hidden` attribute already has a meaning (watchSessionMenu).
 */
function pageSide(part) {
  const { pageTop, pageBody } = layout.slots;
  if (!pageTop || !pageBody) return false;
  if (part) {
    if (part.top.parentNode !== pageTop) pageTop.replaceChildren(part.top);
    if (part.body.parentNode !== pageBody) pageBody.replaceChildren(part.body);
  }
  pageTop.hidden = pageBody.hidden = !part;
  for (const node of [layout.newChatWrap, layout.menu]) {
    if (part) node.style.setProperty('display', 'none', 'important'); else node.style.removeProperty('display');
  }
  return true;
}

/** The page shell could not provide a nav (missing, failed, or never mounted): show the footer Agents fallback. */
function navUnavailable(reason = '') {
  if (layout.navMounted || byId('hsNav')) return false;
  const button = layout.agentsButton;
  if (!button) return false;
  if (button.hidden) {
    button.hidden = false;
    console.info(`Capiz layout: page nav unavailable (${reason || 'unknown'}); showing the Agents button`);
  }
  syncAgentsIndicator();
  return true;
}

function layoutState() {
  return {
    wide: layout.wide,
    collapsed: layout.collapsed,
    drawerOpen: layout.drawerOpen,
    width: layout.width,
    sidebarVisible: sidebarVisible(),
    navMounted: layout.navMounted,
    // Stage 3 (additive): density and where Room details sits ('' = no content, 'docked' | 'overlay').
    density: layout.density,
    inspector: layout.inspectorMode,
  };
}

function installLayoutHooks() {
  const hooks = Object.freeze({
    mountNav: (node) => mountNav(node),
    closeDrawerIfNarrow: () => closeDrawerIfNarrow(),
    revealSidebar: (options = {}) => revealSidebar(options || {}),
    navUnavailable: (reason) => navUnavailable(reason),
    pageSide: (part) => pageSide(part),
    state: () => layoutState(),
  });
  Object.defineProperty(globalThis, '__hsLayout', { value: hooks, configurable: true, enumerable: false, writable: false });
}

/** The brand mark is a CSS mask (identity stream asset); without the file the row shows the wordmark alone. */
function probeBrandMark() {
  try {
    const probe = new Image();
    probe.onerror = () => root.classList.add('hs-brand-mark-missing');
    probe.src = new URL('../assets/img/studio-mark.svg', import.meta.url).href;
  } catch {
    root.classList.add('hs-brand-mark-missing');
  }
}

// ---------- sidebar actions ----------

function newChatAction() {
  if (!callApp('newChat').called) byId('newSessionButton')?.click();
  closeDrawerIfNarrow();
}

function agentsAction() {
  // Stage 3 (C3): while Capiz shows direct chats there is no deck: chat-core opens the switcher or the Agents page.
  if (root.classList.contains('hs-direct-chats') && callApp('openAgents').called) {
    closeDrawerIfNarrow();
    return;
  }
  const panel = byId('botModePanel');
  if (panel && !panel.hidden) {
    byId('botModeCloseButton')?.click();
    return;
  }
  closeDrawerIfNarrow();
  // sidepanel.js shows the Bot Mode button only while Bot Mode is on; when it is off the deck would close at once,
  // so go where its switch and the agent roster live: Settings > Agents.
  const botButton = byId('botModeButton');
  if (botButton && botButton.hidden) {
    openSettings('agents');
    return;
  }
  if (callApp('openAgents').called) return;
  botButton?.click();
}

function openSettings(pane) {
  if (callApp('openSettings', pane).called) return;
  if (pane && globalThis.Capiz?.command?.('open-settings', { pane })) return;
  byId('settingsButton')?.click();
}

/** Focus the prompt box (not __hsApp.focusComposer, which also closes Settings). */
function focusComposer() {
  byId('promptInput')?.focus({ preventScroll: true });
}

// ---------- state: width / collapsed / drawer ----------

const sidebarVisible = () => (layout.wide ? !layout.collapsed : layout.drawerOpen);

function notifyNativeVisibility(force = false) {
  const visible = sidebarVisible();
  if (!force && visible === layout.lastNativeVisible) return;
  layout.lastNativeVisible = visible;
  nativeOp('window.setSidebarVisible', { visible });
  studio.emitStudioEvent?.('hs:sidebar-visible', { visible });
}

function syncSidebarState() {
  root.classList.toggle('hs-wide', layout.wide);
  root.classList.toggle('hs-narrow', !layout.wide);
  root.classList.toggle('hs-sidebar-collapsed', layout.collapsed);
  root.classList.toggle('hs-drawer-open', !layout.wide && layout.drawerOpen);
  root.style.setProperty('--hs-sidebar-w', `${layout.width}px`);
  const aside = layout.sidebar;
  if (aside) {
    const visible = sidebarVisible();
    // Hidden sidebar (collapsed, or drawer closed): out of the tab order and the accessibility tree.
    if ('inert' in aside) aside.inert = !visible;
    else aside.toggleAttribute('inert', !visible);
    aside.dataset.state = layout.wide ? (layout.collapsed ? 'collapsed' : 'expanded') : (layout.drawerOpen ? 'drawer-open' : 'drawer-closed');
  }
  layout.resizer?.setAttribute('aria-valuenow', String(layout.width));
}

function withAnimation(apply) {
  if (reducedMotion()) {
    apply();
    dispatchResize();
    return;
  }
  root.classList.add('hs-sidebar-anim');
  clearTimeout(layout.animTimer);
  apply();
  layout.animTimer = setTimeout(() => {
    root.classList.remove('hs-sidebar-anim');
    dispatchResize();
  }, ANIMATION_MS);
}

function setCollapsed(collapsed, { save = true, animate = true } = {}) {
  const next = Boolean(collapsed);
  if (next === layout.collapsed) {
    notifyNativeVisibility();
    return;
  }
  const focusInside = next && layout.wide && layout.sidebar?.contains(document.activeElement);
  const apply = () => { layout.collapsed = next; syncSidebarState(); };
  if (animate && layout.wide) withAnimation(apply);
  else apply();
  if (focusInside) focusComposer();
  if (save) persist({ [STORE_COLLAPSED]: next });
  notifyNativeVisibility();
}

function setDrawerOpen(open, { restoreFocus = true } = {}) {
  const next = Boolean(open) && !layout.wide;
  if (next === layout.drawerOpen) return;
  const focusInside = !next && layout.sidebar?.contains(document.activeElement);
  withAnimation(() => { layout.drawerOpen = next; syncSidebarState(); });
  if (focusInside && restoreFocus) focusComposer();
  notifyNativeVisibility();
}

function closeDrawerIfNarrow() {
  if (!layout.wide && layout.drawerOpen) setDrawerOpen(false, { restoreFocus: false });
}

function setWidth(value) {
  const width = clampWidth(value);
  if (width === layout.width) return;
  layout.width = width;
  root.style.setProperty('--hs-sidebar-w', `${width}px`);
  layout.resizer?.setAttribute('aria-valuenow', String(width));
}

function toggleSidebar() {
  if (layout.wide) setCollapsed(!layout.collapsed);
  else setDrawerOpen(!layout.drawerOpen);
}

/** Show the sidebar (expand it, or open the drawer). */
function revealSidebar({ focusSearch = false } = {}) {
  if (layout.wide) {
    if (layout.collapsed) setCollapsed(false);
  } else if (!layout.drawerOpen) {
    setDrawerOpen(true);
  }
  if (focusSearch) focusSessionSearch();
}

function focusSessionSearch() {
  const side = layout.slots.pageBody;
  const input = side && !side.hidden ? side.querySelector('input') : byId('sessionSearchInput');
  if (!input) return;
  // The Projects tab hides the search box in some of its states; Recents always has it.
  if (input.hidden) byId('sessionMenuTabRecents')?.click();
  input.focus({ preventScroll: true });
  try { input.select(); } catch { /* not selectable */ }
}

function applyMode() {
  const wide = layout.wideQuery ? layout.wideQuery.matches : true;
  if (wide !== layout.wide) {
    layout.wide = wide;
    if (wide) layout.drawerOpen = false;
  }
  syncSidebarState();
  notifyNativeVisibility();
  dispatchResize();
  syncInspector();
}

// ---------- resizer ----------

function installResizer(handle) {
  let drag = null;
  let frame = 0;
  let pendingWidth = 0;
  const flush = () => { frame = 0; setWidth(pendingWidth); };
  const finish = (event) => {
    if (!drag || (event && event.pointerId !== undefined && event.pointerId !== drag.id)) return;
    drag = null;
    if (frame) { cancelAnimationFrame(frame); flush(); }
    root.classList.remove('hs-resizing');
    persist({ [STORE_WIDTH]: layout.width });
    dispatchResize();
  };
  handle.addEventListener('pointerdown', (event) => {
    if (!layout.wide || layout.collapsed || event.button !== 0) return;
    event.preventDefault();
    drag = { id: event.pointerId, startX: event.clientX, startWidth: layout.width };
    try { handle.setPointerCapture(event.pointerId); } catch { /* capture unavailable */ }
    root.classList.add('hs-resizing');
  });
  handle.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    // The sidebar is always on the left (the native chrome is not mirrored), so the delta is physical.
    pendingWidth = drag.startWidth + (event.clientX - drag.startX);
    if (!frame) frame = requestAnimationFrame(flush);
  });
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('lostpointercapture', finish);
  handle.addEventListener('dblclick', () => {
    setWidth(SIDEBAR_DEFAULT);
    persist({ [STORE_WIDTH]: layout.width });
    dispatchResize();
  });
  handle.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? SIDEBAR_KEY_STEP * 4 : SIDEBAR_KEY_STEP;
    let next = null;
    if (event.key === 'ArrowLeft') next = layout.width - step;
    else if (event.key === 'ArrowRight') next = layout.width + step;
    else if (event.key === 'Home') next = SIDEBAR_MIN;
    else if (event.key === 'End') next = SIDEBAR_MAX;
    else if (event.key === 'Enter') next = SIDEBAR_DEFAULT;
    if (next === null) return;
    event.preventDefault();
    setWidth(next);
    persist({ [STORE_WIDTH]: layout.width });
    dispatchResize();
  });
}

// ---------- #sessionMenu: keep it shown, reveal on "open", populate ----------

function showMenuSilently(menu) {
  menu.hidden = false;
  layout.menuObserver?.takeRecords();
}

/** Re-render the list through the extension's own search-box path (no reload). */
function rerenderSessionMenu() {
  byId('sessionSearchInput')?.dispatchEvent(new Event('input', { bubbles: true }));
}

function watchSessionMenu(menu) {
  const observer = new MutationObserver((records) => {
    let last = null;
    for (const record of records) if (record.attributeName === 'hidden') last = record;
    if (!last) return;
    if (menu.hidden) {
      // sidepanel.js closed the drawer (a pick, an outside click, Escape, another panel opening): keep it shown.
      showMenuSilently(menu);
      closeDrawerIfNarrow();
      // Closing drops an in-place rename edit from sidepanel's state; repaint so a stale editor does not linger.
      if (byId('sessionMenuList')?.querySelector('.session-option-row.renaming')) rerenderSessionMenu();
    } else if (last.oldValue !== null && now() >= layout.revealMutedUntil) {
      // The attribute was removed: sidepanel.js asked for the sessions list (/sessions, group threads, ...).
      revealSidebar();
    }
  });
  observer.observe(menu, { attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
  layout.menuObserver = observer;

  // The topbar's session button (hidden here, but clicked by code paths that "open the sessions drawer"):
  // show the sidebar, then let sidepanel's own handler run its open path (tab restore, focus search, load).
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element) || !target.closest('#sessionMenuButton')) return;
    if (!root.classList.contains('hs-sidebar-mode')) return;
    if (now() >= layout.revealMutedUntil) revealSidebar();
    menu.hidden = true; // sidepanel's handler toggles: it opens only a hidden menu
    observer.takeRecords();
  }, true);
}

function restoreFocusAfterPopulate(previous) {
  const search = byId('sessionSearchInput');
  if (!search || document.activeElement !== search || previous === search) return;
  if (previous && previous !== document.body && previous.isConnected && typeof previous.focus === 'function') {
    previous.focus({ preventScroll: true });
  } else {
    search.blur();
  }
}

/** First fill of the sidebar list through the same path as the topbar button (or chat-core's hook). */
function populateSessions() {
  const previous = document.activeElement;
  const menu = layout.menu;
  // This "open" is ours, not the user's: it must not expand a collapsed sidebar or open the drawer.
  layout.revealMutedUntil = now() + REVEAL_MUTE_MS;
  // Both open paths (chat-core's hook and the topbar button) only open a hidden drawer. Hiding and re-showing
  // inside one task never paints.
  if (menu && !menu.hidden) {
    menu.hidden = true;
    layout.menuObserver?.takeRecords();
  }
  try {
    const { called, result } = callApp('openSessionsDrawer', { focus: false });
    if (!called) byId('sessionMenuButton')?.click();
    if (result && typeof result.then === 'function') {
      layout.revealMutedUntil = Number.POSITIVE_INFINITY;
      const settle = () => {
        layout.revealMutedUntil = now() + 300;
        restoreFocusAfterPopulate(previous);
      };
      result.then(settle, settle);
      setTimeout(() => { if (layout.revealMutedUntil === Number.POSITIVE_INFINITY) layout.revealMutedUntil = 0; }, 10_000);
    }
  } catch (error) {
    console.warn('Capiz layout: could not load the sessions list', error);
  }
  restoreFocusAfterPopulate(previous);
  if (layout.menu?.hidden) showMenuSilently(layout.menu);
}

function scheduleRefresh() {
  clearTimeout(layout.refreshTimer);
  layout.refreshTimer = setTimeout(() => {
    if (!callApp('refreshSessions').called) rerenderSessionMenu();
  }, 600);
}

function scrollSelectedIntoView() {
  layout.pendingSelectedScroll = false;
  const list = byId('sessionMenuList');
  const row = list?.querySelector('.session-option-row.selected');
  if (!list || !row || list.hidden) return;
  // Manual: scrollIntoView would also scroll the clipped sidebar container.
  const listRect = list.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top + 8;
  else if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom + 8;
}

function listenToChatCore({ populateOnReady = false } = {}) {
  // hs:sessions-updated fires on every list render; never refresh from it (refreshing renders again).
  globalThis.addEventListener('hs:sessions-updated', () => {
    if (layout.pendingSelectedScroll) requestAnimationFrame(scrollSelectedIntoView);
  });
  globalThis.addEventListener('hs:session-changed', () => {
    layout.pendingSelectedScroll = true;
    scheduleRefresh();
  });
  globalThis.addEventListener('hs:run-state', (event) => {
    if (!event?.detail?.busy) scheduleRefresh(); // a finished turn can rename or reorder chats
  });
  // Only when this module ran before sidepanel.js had wired its buttons (no __hsApp yet): fill the list once the
  // app is ready. Otherwise a later hs:ready (a reconnect) must not re-run the open path (it closes pop-ups).
  if (populateOnReady) {
    globalThis.addEventListener('hs:ready', () => {
      if (layout.populatedAfterReady) return;
      layout.populatedAfterReady = true;
      populateSessions();
    });
  }
}

// ---------- chat rows: native context menu, double-click rename (Capiz) ----------
//
// Right-click on a chat row opens a real NSMenu (bridge op 'menu.popup', see HOOKS.md): Rename, Move to Project…,
// Copy Chat ID, Archive, Delete… (the last two: studio/chats.mjs). Double-click on a row starts the inline rename. studio.css hides the hover ID / Rename / Move
// capsules natively. Actions go through chat-core's __hsApp.renameChat / moveChat / copyChatId when present, else
// through the row's own (hidden) buttons, so nothing here depends on sidepanel internals.
// Right-click anywhere else is left to WebKit (text selection and Copy in the transcript keep working).

const ROW_ACTION_INDEX = { copy: 0, rename: 1, move: 2 }; // order sidepanel.js appends a chat row's .session-actions

function chatRowFor(target) {
  if (!(target instanceof Element)) return null;
  const row = target.closest('.session-option-row');
  if (!row || !row.closest('#sessionMenuList') || !layout.sidebar?.contains(row)) return null;
  // Group-room rows keep their own buttons; the rename editor row has no row actions.
  if (row.matches('.renaming, .group-thread, .group-new-thread-row')) return null;
  const id = String(row.dataset.sessionId || '').trim();
  return id ? { row, id } : null;
}

/** The row for a chat as currently rendered (the list re-renders often, so never keep a row node around). */
function currentChatRow(id) {
  const list = byId('sessionMenuList');
  if (!list || !id) return null;
  const escaped = globalThis.CSS?.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&');
  return list.querySelector(`.session-option-row[data-session-id="${escaped}"]:not(.group-thread)`);
}

function rowActionButton(id, action) {
  const row = currentChatRow(id);
  if (!row) return null;
  return row.querySelectorAll(':scope > .session-actions > .session-action-button')[ROW_ACTION_INDEX[action]] || null;
}

function canMoveChat(id) {
  const hooks = app();
  if (typeof hooks?.canMoveChat === 'function') {
    try { return Boolean(hooks.canMoveChat(id)); } catch { /* fall back to the row */ }
  }
  // sidepanel.js adds the Move button only while Projects are available.
  return Boolean(rowActionButton(id, 'move'));
}

function renameChatRow(id) {
  if (callApp('renameChat', id).called) return;
  rowActionButton(id, 'rename')?.click();
}

function moveChatRow(id) {
  if (callApp('moveChat', id).called) return;
  rowActionButton(id, 'move')?.click();
}

function copyChatRowId(id) {
  if (callApp('copyChatId', id).called) return;
  const button = rowActionButton(id, 'copy');
  if (button) button.click();
  else nativeOp('clipboard.writeText', { text: id });
}

/** Archive, Delete… and the archived chats: studio/chats.mjs, loaded when it is first needed. */
async function chatsDo(name, id) {
  try {
    await (await import('../studio/chats.mjs'))[name](id);
  } catch (error) {
    console.warn('Capiz layout: the chat could not be archived or deleted', error);
  }
}

let rowMenuOpen = false;

async function showChatRowMenu({ row, id }, event) {
  if (rowMenuOpen) return;
  rowMenuOpen = true;
  row.classList.add('hs-context-target');
  const items = [
    { id: 'rename', title: uiText('Rename') },
    { id: 'move', title: uiText('Move to Project…'), enabled: canMoveChat(id) },
    { separator: true },
    { id: 'copy-id', title: uiText('Copy Chat ID') },
  ];
  if (callApp('chatInfo', id).result) {
    items.push({ separator: true }, { id: 'archive', title: label('studio.chats.menuArchive', 'Archive') }, { id: 'remove', title: label('studio.chats.menuDelete', 'Delete…') });
  }
  const args = { items };
  // A mouse right-click carries the pointer position; a keyboard-invoked menu opens at the row instead.
  if (event.clientX || event.clientY) {
    args.x = event.clientX;
    args.y = event.clientY;
  } else {
    const rect = row.getBoundingClientRect();
    args.x = rect.left + 12;
    args.y = rect.bottom;
  }
  let choice = null;
  try {
    choice = await studio.nativeCall('menu.popup', args);
  } catch (error) {
    console.warn('Capiz layout: the chat menu could not be shown', error);
  } finally {
    rowMenuOpen = false;
    row.classList.remove('hs-context-target');
    currentChatRow(id)?.classList.remove('hs-context-target');
  }
  if (choice === 'rename') renameChatRow(id);
  else if (choice === 'move') moveChatRow(id);
  else if (choice === 'copy-id') copyChatRowId(id);
  else if (choice === 'archive' || choice === 'remove') void chatsDo(choice, id);
}

/** The way to the archived chats, in the row below the list. */
function addArchivedButton() {
  const foot = byId('sessionRecentsFooter');
  if (!foot || byId('hsArchivedButton') || !studio.IS_CAPIZ) return;
  const button = el('button', 'secondary', { id: 'hsArchivedButton', type: 'button' });
  button.append(textSpan('', 'studio.chats.button', 'Archived'));
  button.title = label('studio.chats.buttonHint', 'Show the chats you archived');
  button.addEventListener('click', () => void chatsDo('openArchived'));
  // Only for the Hermes on this Mac. The list is drawn again when that changes.
  const sync = () => { button.hidden = callApp('getState').result?.local !== true; };
  globalThis.addEventListener('hs:sessions-updated', sync);
  sync();
  foot.append(button);
}

function installChatRowActions(menu) {
  // Capiz: both gestures need the native shell (the hover capsules they replace are hidden
  // only under html.hs-native), so a page without HSNative keeps the original row behaviour.
  if (!studio.IS_CAPIZ || typeof studio.nativeCall !== 'function') return;
  menu.addEventListener('contextmenu', (event) => {
    const hit = chatRowFor(event.target);
    if (!hit) return; // not a chat row: WebKit's own menu
    event.preventDefault();
    event.stopPropagation();
    void showChatRowMenu(hit, event);
  });
  // Double-click = the second click of a pair (click.detail 2), caught before sidepanel's row handler: that click
  // must not open the chat again (a reload that re-renders the row under the pointer), it starts the rename.
  // A dblclick listener would miss it whenever the first click's re-render detached the clicked node.
  menu.addEventListener('click', (event) => {
    if (event.detail < 2 || event.button !== 0 || !(event.target instanceof Element)) return;
    if (!event.target.closest('.session-option')) return;
    const hit = chatRowFor(event.target);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.detail !== 2) return; // a triple click is swallowed, not a second rename
    try { globalThis.getSelection?.()?.removeAllRanges(); } catch { /* no selection */ }
    setTimeout(() => renameChatRow(hit.id), 0);
  }, true);
}

// ---------- Agents button state ----------

// The Bot Mode deck's open state shows on the row Team (#hsNav-agents, Stage 2), or on the footer fallback
// button while there is no nav. The nav row navigates (it is not a disclosure), so it gets the highlight only, and
// only a highlight this module added is taken away again (the shell may mark the row current itself).
function syncAgentsIndicator() {
  const panel = byId('botModePanel');
  if (!panel) return;
  const open = !panel.hidden;
  const button = layout.agentsButton;
  if (button) {
    button.setAttribute('aria-expanded', String(open));
    button.classList.toggle('is-active', open);
  }
  const row = byId('hsNav-agents');
  if (!row) return;
  if (open && !row.classList.contains('is-active')) {
    row.classList.add('is-active');
    row.dataset.hsDeckOpen = '';
  } else if (!open && row.dataset.hsDeckOpen !== undefined) {
    row.classList.remove('is-active');
    delete row.dataset.hsDeckOpen;
  }
}

function watchAgentsPanel() {
  const panel = byId('botModePanel');
  if (!panel) return;
  new MutationObserver(syncAgentsIndicator).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  syncAgentsIndicator();
}

// ---------- Settings: backdrop, active category, open on a pane ----------

function settingsCards(dialog) {
  return [...dialog.querySelectorAll('[data-settings-category]')].filter((card) => !card.hidden && card.offsetParent !== null);
}

function markActiveCategory(dialog, view) {
  for (const card of dialog.querySelectorAll('[data-settings-category]')) {
    if (card.dataset.settingsCategory === view) card.setAttribute('aria-current', 'page');
    else card.removeAttribute('aria-current');
  }
}

function openRememberedSettingsPane(dialog) {
  let remembered = '';
  try { remembered = globalThis.localStorage?.getItem(SETTINGS_PANE_MEMORY) || ''; } catch { /* storage unavailable */ }
  const cards = settingsCards(dialog);
  const card = cards.find((item) => item.dataset.settingsCategory === remembered) || cards[0];
  card?.click(); // sidepanel's own category handler (showSettingsPane) does the routing
}

function enhanceSettings() {
  const dialog = byId('settingsDialog');
  if (!dialog) return;
  const backdrop = el('div', 'hs-settings-backdrop', { 'aria-hidden': 'true' });
  backdrop.hidden = true;
  backdrop.addEventListener('click', () => byId('closeSettingsButton')?.click());
  dialog.before(backdrop);
  layout.settingsQuery = media(SETTINGS_PANEL_MEDIA);

  const sync = () => {
    const open = !dialog.hidden;
    const justOpened = open && !layout.settingsOpen;
    layout.settingsOpen = open;
    backdrop.hidden = !open;
    const view = dialog.dataset.settingsView || 'home';
    markActiveCategory(dialog, view);
    if (open && view !== 'home') {
      try { globalThis.localStorage?.setItem(SETTINGS_PANE_MEMORY, view); } catch { /* storage unavailable */ }
    }
    // With a persistent category list, the home view would leave the right side empty: open a pane instead.
    // Only on open, so Escape (pane → home → close) keeps working as in the extension.
    if (justOpened && view === 'home' && (layout.settingsQuery ? layout.settingsQuery.matches : true)) {
      openRememberedSettingsPane(dialog);
    }
  };
  new MutationObserver(sync).observe(dialog, { attributes: true, attributeFilter: ['hidden', 'data-settings-view'] });
  sync();
}

// ---------- transcript scroll edge (hairline under the title bar) ----------

function watchScrollEdge() {
  const scroller = byId('appScroll');
  if (!scroller) return;
  const update = () => {
    const scrolled = scroller.scrollTop > 2;
    if (scrolled === layout.scrolled) return;
    layout.scrolled = scrolled;
    root.classList.toggle('hs-scrolled', scrolled);
  };
  scroller.addEventListener('scroll', update, { passive: true });
  update();
  // Capiz: the transcript's overlay thumb shows while it scrolls (or is dragged) and fades after
  // about a second idle, like a macOS overlay scroller. The class sits on <html>, outside the subtree the
  // overlay thumb watches, so toggling it never re-places the thumb.
  if (!studio.IS_CAPIZ) return;
  let idle = 0;
  let held = false;
  const show = () => {
    root.classList.add('hs-transcript-scrolling');
    clearTimeout(idle);
    idle = setTimeout(() => { if (!held) root.classList.remove('hs-transcript-scrolling'); }, 900);
  };
  scroller.addEventListener('scroll', show, { passive: true });
  scroller.addEventListener('pointerdown', (event) => { if (event.target === scroller) { held = true; show(); } }, { passive: true });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, () => { if (held) { held = false; show(); } }, { passive: true });
  }
}

// Capiz: macOS greys the sidebar selection while the window is not key. WebKit blurs the page
// when its window resigns key, so window focus/blur mirror the key state onto html.hs-window-inactive. Until the page
// has had the focus once it says nothing, for 5 s at most: at launch the startup opening holds the keyboard that long,
// and the app that appears behind it must not look inactive.
function watchWindowKeyState() {
  if (!studio.IS_CAPIZ) return;
  let hadFocus = false;
  const update = () => {
    const focused = document.hasFocus();
    hadFocus ||= focused;
    root.classList.toggle('hs-window-inactive', hadFocus && !focused);
  };
  window.addEventListener('focus', update);
  window.addEventListener('blur', update);
  document.addEventListener('visibilitychange', update);
  setTimeout(() => { hadFocus = true; update(); }, 5000);
  update();
}

// ---------- commands and keys ----------

function installCommands() {
  if (typeof studio.onStudioCommand !== 'function') return;
  studio.onStudioCommand('toggle-sidebar', () => toggleSidebar());
  studio.onStudioCommand('search-chats', () => revealSidebar({ focusSearch: true }));
}

function installKeys() {
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || layout.wide || !layout.drawerOpen || event.defaultPrevented) return;
    setDrawerOpen(false);
  });
  if (studio.IS_CAPIZ) document.addEventListener('keydown', onShelfShortcut, true);
}

// s3-sidebar-sec M-1: chat-core's own modal dialogs (Switch models?, profile switch, bot-mode and group sheets, update,
// connections, web app …) are aria-modal too; behind one the shortcuts stay off, as the mouse can't reach the sidebar.
// Mirror of studio/team/shelf.mjs modalDialogOpen() (this file can't import the team modules before the chat settles).
const MODAL_DIALOG_SELECTOR = '[aria-modal="true"], dialog[open]';
const OWN_SLOTS = '#hsShelfSlot, #hsRoomsSlot, #hsChatTopSlot, #hsChatInspectorSlot';

function modalDialogOpen() {
  for (const node of document.querySelectorAll(MODAL_DIALOG_SELECTOR)) {
    if (node.hidden || node.getAttribute('aria-hidden') === 'true' || node.closest(OWN_SLOTS)) continue;
    if (node.getClientRects().length === 0) continue; // not drawn (inside something hidden)
    return true;
  }
  return false;
}

/** Something modal is in front (a kit sheet, a palette, Settings, a chat-core dialog): page shortcuts stay off. */
function modalOpen() {
  if ((byId('hsSheetLayer')?.childElementCount || 0) > 0) return true;
  if (document.querySelector('.hs-k-pal-layer')) return true;
  const settings = byId('settingsDialog');
  if (settings && !settings.hidden) return true;
  return modalDialogOpen();
}

// Stage 3 (DESIGN-3 §5.11): ⌥⌘1 … ⌥⌘6 open the direct chat at that shelf position. Read from the key's position
// (event.code), since ⌥ changes the character. Never while IME composes, on auto-repeat, or behind a modal.
function onShelfShortcut(event) {
  if (!event.altKey || !event.metaKey || event.ctrlKey || event.shiftKey || event.repeat || event.isComposing) return;
  const match = /^Digit([1-9])$/.exec(String(event.code || ''));
  if (!match || Number(match[1]) > SHELF_SHORTCUTS) return;
  const slot = layout.slots.shelf;
  if (!slot || slot.hidden || modalOpen()) return;
  const pin = slot.querySelector(`.hs-team-pin[data-hs-pin-index="${match[1]}"]`);
  if (!pin) return;
  event.preventDefault();
  event.stopPropagation();
  pin.click();
}

// ---------- Stage 3: chat column slots, density, Room details docking ----------

function createChatSlots(menu) {
  const list = byId('sessionMenuList');
  if (list && menu.contains(list) && !byId('hsRoomsSlot')) {
    const rooms = el('div', 'hs-slot hs-rooms-slot', { id: 'hsRoomsSlot' });
    rooms.hidden = true;
    list.before(rooms);
    layout.slots.rooms = rooms;
  }
  // Stage 3 (C3, W2C-2): the rooms group and chat-core's list (or Projects) scroll as one region under Search and
  // Recents | Projects. Two stacked regions, each cut mid-row at 1280 × 820, read as overlapping text. Ids are kept.
  if (list && menu.contains(list) && !byId('hsChatsScroll')) {
    const scroll = el('div', 'hs-chats-scroll', { id: 'hsChatsScroll' });
    list.before(scroll);
    const projects = byId('projectsPanel');
    for (const node of [byId('hsRoomsSlot'), list, projects]) {
      if (node && menu.contains(node)) scroll.append(node);
    }
  }
  const scroller = byId('appScroll');
  if (scroller && !byId('hsChatTopSlot')) {
    const top = el('div', 'hs-slot hs-chat-top-slot', { id: 'hsChatTopSlot' });
    top.hidden = true;
    scroller.prepend(top);
    layout.slots.chatTop = top;
  }
  const shell = document.querySelector('main.shell');
  if (shell && !byId('hsChatInspectorSlot')) {
    const inspector = el('div', 'hs-slot hs-inspector-slot', { id: 'hsChatInspectorSlot' });
    inspector.hidden = true;
    shell.append(inspector);
    layout.slots.inspector = inspector;
    if (typeof MutationObserver === 'function') {
      new MutationObserver(syncInspector).observe(inspector, { attributes: true, attributeFilter: ['hidden'], childList: true });
    }
  }
}

/** The main column's width (the window minus the sidebar when it is beside the chat). */
function mainColumnWidth() {
  const scroller = byId('appScroll');
  const measured = scroller ? scroller.getBoundingClientRect().width : 0;
  if (measured > 0) return measured;
  const total = Number(globalThis.innerWidth) || 0;
  return layout.wide && !layout.collapsed ? total - layout.width : total;
}

function syncInspector() {
  const slot = layout.slots.inspector;
  const open = Boolean(slot && !slot.hidden && slot.childElementCount > 0);
  // Docking is decided by the column as it would be without the panel (the panel's own width is added back).
  const panelWidth = root.classList.contains('hs-inspector-docked') && slot ? slot.getBoundingClientRect().width : 0;
  const docked = open && mainColumnWidth() + panelWidth >= INSPECTOR_DOCK_MIN_MAIN;
  const mode = open ? (docked ? 'docked' : 'overlay') : '';
  if (mode === layout.inspectorMode) return;
  layout.inspectorMode = mode;
  root.classList.toggle('hs-inspector-open', open);
  root.classList.toggle('hs-inspector-docked', docked);
  if (slot) {
    if (mode) slot.dataset.mode = mode;
    else delete slot.dataset.mode;
  }
  dispatchResize();
}

function applyDensity() {
  const compact = (Number(globalThis.innerHeight) || 900) < COMPACT_BELOW_HEIGHT;
  const density = compact ? 'compact' : 'comfortable';
  root.classList.toggle('hs-density-compact', compact);
  root.classList.toggle('hs-density-comfortable', !compact);
  if (density === layout.density && root.dataset.hsDensity === density) return;
  layout.density = density;
  root.dataset.hsDensity = density;
  try { studio.emitStudioEvent?.('hs:density-changed', { compact }); } catch { /* advisory */ }
}

function watchWindowSize() {
  // A short timer, not requestAnimationFrame: rAF stops while the window is covered, and density must follow a resize.
  let timer = 0;
  globalThis.addEventListener('resize', () => {
    if (timer) return;
    timer = setTimeout(() => { timer = 0; applyDensity(); syncInspector(); }, 30);
  });
  applyDensity();
}

/** The team surfaces' stylesheet (slots, shelf, rooms list, switcher, New chat ▾); allowed by the page CSP (studio/). */
function linkTeamStyles() {
  const href = new URL('../studio/team/sidebar.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some((link) => link.href === href)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.append(link);
}

// ---------- init ----------

function applyStoredLayout(stored) {
  const width = Number(stored?.[STORE_WIDTH]);
  const collapsed = stored?.[STORE_COLLAPSED];
  let changed = false;
  if (Number.isFinite(width) && width > 0 && clampWidth(width) !== layout.width) {
    setWidth(width);
    changed = true;
  }
  if (typeof collapsed === 'boolean' && collapsed !== layout.collapsed) {
    layout.collapsed = collapsed;
    changed = true;
  }
  if (changed) {
    syncSidebarState();
    writeMirror();
    notifyNativeVisibility();
    dispatchResize();
  }
}

// rev-ux-2 (originality, DESIGN §8): the composer, the command button and the Bot Mode deck's header use Capiz's own
// line glyphs (studio/icons.mjs) instead of the extension's pixel icons. The pixel <svg data-icon> keeps its
// data-icon name, so styles and code that look for it still find it.
const LINE_ICON_FOR = Object.freeze({
  attachment: 'paperclip', headphone: 'headphones', 'audio-waveform': 'waveform', mic: 'mic', send: 'send',
  bulletlist: 'list', compass: 'compass', terminal: 'terminal', reload: 'refresh', close: 'close',
  'chevron-down': 'chevron-down', message: 'chats', 'message-reply': 'message', 'comment-text': 'message',
});
const LINE_ICON_SCOPES = '#composer, #commandMenuButton, .bot-mode-head';

function useLineIcons(scope = document) {
  for (const old of scope.querySelectorAll(`:is(${LINE_ICON_SCOPES}) svg[data-icon]:not(.hs-line-icon)`)) {
    const name = LINE_ICON_FOR[old.getAttribute('data-icon')];
    if (!name || !hasIcon(name)) continue;
    const holder = document.createElement('span');
    holder.innerHTML = iconSVG(name, Number(old.getAttribute('width')) || 16); // trusted: shipped glyph markup only
    const fresh = holder.firstElementChild;
    if (!fresh) continue;
    fresh.classList.add('hs-line-icon');
    fresh.setAttribute('data-icon', old.getAttribute('data-icon'));
    old.replaceWith(fresh);
  }
}

function init() {
  if (root.classList.contains('hs-desktop') || byId('hsSidebar')) return;
  const shell = document.querySelector('main.shell');
  const menu = byId('sessionMenu');
  if (!shell || !menu) {
    console.warn('Capiz layout: side-panel shell not found; keeping the stock layout');
    return;
  }

  const mirror = readMirror();
  if (Number.isFinite(Number(mirror.width))) layout.width = clampWidth(mirror.width);
  if (typeof mirror.collapsed === 'boolean') layout.collapsed = mirror.collapsed;
  layout.wideQuery = media(WIDE_MEDIA);
  layout.wide = layout.wideQuery ? layout.wideQuery.matches : true;
  layout.menu = menu;

  // Core step, all or nothing: on failure the drawer goes back where sidepanel.css expects it.
  const home = { parent: menu.parentNode, next: menu.nextSibling, role: menu.getAttribute('role') };
  try {
    buildSidebar(shell, menu);
    // The drawer is now a sidebar region, not a pop-up dialog.
    menu.setAttribute('role', 'region');
    root.classList.add('hs-desktop', 'hs-sidebar-mode');
    syncSidebarState();
  } catch (error) {
    if (home.parent && menu.parentNode !== home.parent) home.parent.insertBefore(menu, home.next?.parentNode === home.parent ? home.next : null);
    if (home.role) menu.setAttribute('role', home.role);
    byId('hsSidebar')?.remove();
    document.querySelector('.hs-drawer-scrim')?.remove();
    root.classList.remove('hs-desktop', 'hs-sidebar-mode', 'hs-wide', 'hs-narrow', 'hs-sidebar-collapsed', 'hs-drawer-open');
    throw error;
  }

  // Enhancements: each one on its own, so one failure does not take the others down.
  // chat-core installs window.__hsApp right after sidepanel.js binds its buttons, so its absence means the
  // buttons may not be wired yet (an earlier import): the first fill then also runs on hs:ready.
  const appReady = Boolean(app());
  const steps = [
    () => watchSessionMenu(menu),
    () => installChatRowActions(menu),
    addArchivedButton,
    populateSessions,
    watchAgentsPanel,
    enhanceSettings,
    watchScrollEdge,
    watchWindowKeyState,
    () => listenToChatCore({ populateOnReady: !appReady }),
    installCommands,
    installKeys,
    () => onMediaChange(layout.wideQuery, applyMode),
    () => useLineIcons(document),
    // Stage 3 (T1): team slots, density, Room details docking, the team stylesheet.
    () => { if (studio.IS_CAPIZ) linkTeamStyles(); },
    () => createChatSlots(menu),
    watchWindowSize,
  ];
  for (const step of steps) {
    try { step(); } catch (error) { console.warn('Capiz layout: a step failed', error); }
  }

  notifyNativeVisibility(true);
  dispatchResize();

  readStoredLayout().then(applyStoredLayout, () => {});
  return true;
}

// Stage 2: the page shell (studio/shell.mjs, imported by boot.mjs once this module has run) mounts its nav through
// window.__hsLayout. Both are set up only when the sidebar exists; 'hs:layout-ready' {ok:false} says it does not.
function announceLayout(ok) {
  if (ok) {
    try { installLayoutHooks(); } catch (error) { console.warn('Capiz layout: window.__hsLayout unavailable', error); }
  }
  try {
    if (typeof studio.emitStudioEvent === 'function') {
      studio.emitStudioEvent('hs:layout-ready', { ok: Boolean(ok && globalThis.__hsLayout), wide: layout.wide, collapsed: layout.collapsed });
    }
  } catch { /* events are advisory */ }
}

let layoutReady = false;
try {
  layoutReady = Boolean(init()) && root.classList.contains('hs-desktop');
} catch (error) {
  console.error('Capiz layout: init failed; the stock side-panel layout stays in place', error);
}
announceLayout(layoutReady);

export {};
