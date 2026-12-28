// Capiz: the management-page shell (BUILD-PLAN §4.1, DESIGN §2-3, studio-architecture §1).
//
// Side-effect module imported by native/boot.mjs (F0c) after the desktop layout. It
//  - loads shell.css and kit.css and marks <html> with hs-studio;
//  - builds the switch #hsSwitch (Agents, Chat, Code) under the brand and the page rows #hsNav under New chat: the pinned
//    pages, or all of them in two groups that fold; All pages is always the last row (PANEL-PLAN.md). While the sidebar is
//    hidden the title bar shows the switch (window.setSections);
//  - builds the row "Models" at the foot of the sidebar, above Settings. Its page belongs to no section: it lies over the one
//    from where it was opened, and that one stays on in the switch;
//  - adds the page host #hsPageHost over the chat. The chat is never unmounted: .app-scroll and .bottom-dock get
//    `inert` + visibility:hidden (never display:none, which would fire the transcript's resize observers with zero
//    sizes and lose a reader's scroll position), so a reply keeps streaming behind a page;
//  - routes (router.go/back/current/onChange; native commands open-page, open-section, new-in-section, page-back,
//    page-refresh; ⌘1-9, ⌘[, ⌘R, ⌘F);
//  - shows a banner on every page and a dot on Agents while Hermes waits for an approval or clarify answer;
//  - runs the badge modules (Stage 3: modules declaring watchWhileHidden keep running while the window is hidden when
//    their notification kind is on, EXTRAS §E4.6); installs window.__hsStudio (harness; harmless in release), with
//    __hsStudio.dirty = {list, focus} over studio/dirty.mjs (DESIGN-3 §10.1).
//
// Everything outside the router core touches the DOM only when a document exists, so the node tests can import
// createRouterCore from here.

import { NAV_ITEMS, DEV_PAGES, PANEL_PAGES, PLACEHOLDER_MODULE, SECTIONS, isFootPage, sectionOf, pageEntry, defaultPanel, normalisePanel, panelRows, devPagesEnabled } from './registry.mjs';
import { hermes, noteStudioPageVisible, setReadOnlyPreview } from './api.mjs';
import * as kit from './kit.mjs';
import * as fmt from './format.mjs';
import { pageStrings, commonStrings, navStrings, shellStrings, onLocaleChange } from './i18n.mjs';
import { pageStore, pageBlob, studioStore } from './store.mjs';
import { iconSVG } from './icons.mjs';
import { installContrastTuner } from './contrast.mjs';
import { dirty } from './dirty.mjs';
import { installChatLook } from './pages/local-chat/look.mjs';
import { macModels, setupLine } from './mac-models.mjs';

const READY_CAP_MS = 15_000;

// ---------------------------------------------------------------------------------------------------------------
// Router core (pure; tested in node)

/**
 * The router's state machine. deps:
 *   canOpen() → boolean                    false while the startup screen or first-run setup shows (or before hs:ready)
 *   known(id) → boolean                    the page id exists (nav item or dev page)
 *   openPage(id, {tab, params, reason}) → Promise<{ ready, error? }>   mounts/shows the page (shell resolves ready)
 *   leavePage(id)                          hides a page that stays mounted
 *   showChat() / hideChat()                return to / leave the conversation
 *   beforeLeave(from, to)                  runs before the shown page changes (the shell closes open sheets as Cancel)
 *   emit(state, previous)                  change notification
 */
/**
 * A page asked for while the startup screen or first-run setup is up (a notification click that launched the app) opens
 * as soon as pages may open. Only the last one asked for counts, and only for a minute.
 */
export function createDeferredOpen({ go, canOpen, every = 250, limit = 60000, setTimer = setInterval, clearTimer = clearInterval }) {
  let timer = null;
  const stop = () => { if (timer !== null) clearTimer(timer); timer = null; };
  return async (target, options) => {
    stop();
    const result = await go(target, options);
    if (result?.error !== 'startup') return result;
    stop();
    let left = Math.ceil(limit / every);
    timer = setTimer(() => {
      left -= 1;
      if (canOpen()) { stop(); void go(target, options); } else if (left <= 0) stop();
    }, every);
    return result;
  };
}

export function createRouterCore({ canOpen = () => true, known = () => true, openPage, leavePage = () => {}, showChat = () => {}, hideChat = () => {}, beforeLeave = () => {}, emit = () => {}, stackLimit = 50 } = {}) {
  let current = { page: 'chat', tab: null, params: {}, ready: true, error: null };
  const stack = [];
  const listeners = new Set();
  let seq = 0;
  const snapshot = (state = current) => ({ page: state.page, tab: state.tab ?? null, params: { ...(state.params || {}) }, ready: Boolean(state.ready), ...(state.error ? { error: state.error } : {}) });
  const notify = (previous) => {
    const state = snapshot();
    try { emit(state, previous); } catch { /* listener errors never break routing */ }
    for (const fn of [...listeners]) {
      try { fn(state, previous); } catch { /* ignore */ }
    }
  };
  const remember = (state) => {
    if (!state) return;
    const last = stack[stack.length - 1];
    if (last && last.page === state.page && last.tab === state.tab) return;
    stack.push({ page: state.page, tab: state.tab ?? null, params: { ...(state.params || {}) } });
    if (stack.length > stackLimit) stack.splice(0, stack.length - stackLimit);
  };

  async function go(id, { tab = null, params = {}, replace = false, fromBack = false, reason = 'go' } = {}) {
    const target = String(id || 'chat');
    const previous = snapshot();
    if (target === 'chat') {
      if (current.page === 'chat') return snapshot();
      seq += 1;
      try { beforeLeave(current.page, 'chat'); } catch { /* ignore */ }
      try { leavePage(current.page); } catch { /* ignore */ }
      if (!replace && !fromBack) remember(current);
      current = { page: 'chat', tab: null, params: {}, ready: true, error: null };
      try { showChat(); } catch { /* ignore */ }
      notify(previous);
      return snapshot();
    }
    if (!known(target)) return { ...snapshot(), error: 'unknown_page' };
    if (!canOpen()) return { page: current.page, tab: current.tab ?? null, params: { ...current.params }, ready: false, error: 'startup' };
    const token = ++seq;
    const samePage = current.page === target;
    if (!samePage) {
      try { beforeLeave(current.page, target); } catch { /* ignore */ }
      if (current.page === 'chat') {
        try { hideChat(); } catch { /* ignore */ }
      } else {
        try { leavePage(current.page); } catch { /* ignore */ }
      }
      if (!replace && !fromBack) remember(current);
    }
    current = { page: target, tab: tab ?? (samePage ? current.tab : null), params: { ...(params || {}) }, ready: false, error: null };
    notify(previous);
    let outcome;
    try {
      outcome = await openPage(target, { tab, params: params || {}, reason: samePage ? 'tab' : reason, again: samePage && reason === 'nav' });
    } catch (error) {
      outcome = { ready: false, error: String(error?.message || error || 'failed') };
    }
    if (token !== seq) return snapshot();
    // A page without tabs shows none: openPage answers noTabs and the route's tab is null (w1check hook 7).
    const shown = outcome?.noTabs ? null : (outcome?.tab ?? current.tab);
    current = { ...current, tab: shown, ready: Boolean(outcome?.ready), error: outcome?.error || null };
    notify(previous);
    return snapshot();
  }

  async function back() {
    while (stack.length) {
      const entry = stack.pop();
      if (entry.page === current.page && entry.tab === current.tab) continue;
      if (entry.page !== 'chat' && !known(entry.page)) continue;
      return go(entry.page, { tab: entry.tab, params: entry.params, fromBack: true, reason: 'back' });
    }
    return go('chat', { fromBack: true });
  }

  /** A page switched tabs by itself (its segmented control): record it without re-showing the page. */
  function noteTab(page, tab) {
    if (current.page !== page) return;
    const previous = snapshot();
    current = { ...current, tab: tab ?? null };
    notify(previous);
  }

  return {
    go,
    back,
    noteTab,
    current: () => snapshot(),
    history: () => stack.map((entry) => ({ ...entry })),
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Badge scheduling (pure; tested in node with fake timers and a forced visibility state)

/** The notification kinds a badge module may watch while the window is hidden (EXTRAS §E1.3 notifications). */
export const BADGE_WATCH_KINDS = Object.freeze(['replies', 'prompts', 'results', 'kanban', 'system', 'quickAsk']);

/** A module's valid watchWhileHidden declaration ({kind, intervalMs ≥ 60 s, default 120 s}), or null. */
export function badgeWatchOf(mod) {
  const watch = mod && typeof mod === 'object' ? mod.watchWhileHidden : null;
  if (!watch || typeof watch !== 'object' || !BADGE_WATCH_KINDS.includes(watch.kind)) return null;
  const ms = Number(watch.intervalMs);
  return { kind: watch.kind, intervalMs: Math.max(60_000, Number.isFinite(ms) && ms > 0 ? ms : 120_000) };
}

/**
 * Runs badge modules on their schedules. items: [{id, mod}] (mod: {compute, intervalMs?, events?, watchWhileHidden?}).
 * deps: setTimer/clearTimer (setInterval-like), isHidden() → the window is hidden, kindOn(kind) → that notification kind
 * is on (Settings › Desktop), run(item, {hidden}) → computes the badge, minIntervalMs.
 * - While visible every module runs on max(15 s, its intervalMs || 120 s).
 * - While hidden only modules with a valid watchWhileHidden whose kind is on run, on their watch interval (≥ 60 s);
 *   everything else waits (the shell refreshes all badges once the window is visible again).
 * - trigger(id) (a Hermes event) follows the same rule.
 */
export function createBadgeScheduler({ items = [], setTimer = setInterval, clearTimer = clearInterval, isHidden = () => false, kindOn = () => false, run = () => {}, minIntervalMs = 15_000 } = {}) {
  const timers = [];
  const counts = new Map();
  const list = (Array.isArray(items) ? items : []).filter((item) => item && item.id && item.mod);
  const count = (id, key) => {
    const entry = counts.get(id) || { visible: 0, hidden: 0, skipped: 0 };
    entry[key] += 1;
    counts.set(id, entry);
  };
  const allowed = (item) => {
    if (!isHidden()) return 'visible';
    const watch = badgeWatchOf(item.mod);
    let on = false;
    try { on = Boolean(watch && kindOn(watch.kind)); } catch { on = false; }
    return on ? 'hidden' : null;
  };
  const attempt = (item) => {
    const mode = allowed(item);
    if (!mode) { count(item.id, 'skipped'); return false; }
    count(item.id, mode);
    try { run(item, { hidden: mode === 'hidden' }); } catch { /* a badge never breaks the schedule */ }
    return true;
  };
  return {
    start() {
      for (const item of list) {
        const interval = Math.max(minIntervalMs, Number(item.mod.intervalMs) || 120_000);
        timers.push(setTimer(() => { if (!isHidden()) attempt(item); }, interval));
        const watch = badgeWatchOf(item.mod);
        if (watch) timers.push(setTimer(() => { if (isHidden()) attempt(item); }, watch.intervalMs));
      }
    },
    trigger(id) {
      const item = list.find((entry) => entry.id === id);
      return item ? attempt(item) : false;
    },
    stop() { for (const timer of timers.splice(0)) clearTimer(timer); },
    snapshot: () => list.map((item) => ({ id: item.id, watch: badgeWatchOf(item.mod), runs: { visible: 0, hidden: 0, skipped: 0, ...(counts.get(item.id) || {}) } })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// What waits (pure; tested in node)

const badgeOn = (badge) => Boolean(badge && (badge.dot || Number(badge.count) > 0));

/** The tone of the strongest of these badges, or '' when none has something to say. A neutral one shows in the accent. */
export function strongestTone(badges) {
  const tones = badges.filter(badgeOn).map((badge) => badge.tone);
  return ['danger', 'warn'].find((tone) => tones.includes(tone)) || (tones.length ? 'accent' : '');
}

/**
 * The dot of each section: '' | 'accent' | 'warn' | 'danger' | 'busy'. `badges` is a Map by page id, `waiting`: Hermes
 * waits for an answer, `busy`: a reply is running. The open section has none while the panel is there, because the rows
 * below say it. Only the question of a conversation has no row, so it stays unless that conversation is the one in view
 * (`elsewhere`: it is another one).
 * `there`: Hermes answered since the start. Whoever uses Chat and Code without Hermes is not warned of its absence.
 * `section`: the open one. While Models lies over Chat or Code their list isn't there, so their dot stays.
 */
export function sectionMarks({ page, section = sectionOf(page), panel = true, there = true, waiting = false, elsewhere = false, busy = false, badges = new Map() }) {
  const code = badges.get('code');
  const marks = {
    hermes: waiting ? 'warn' : (there && strongestTone(PANEL_PAGES.map((item) => badges.get(item.id)))) || (busy && page !== 'chat' ? 'busy' : ''),
    chat: badgeOn(badges.get('local-chat')) ? 'accent' : '',
    code: Number(code?.count) > 0 ? 'warn' : code?.dot ? 'accent' : '',
  };
  const listed = section === 'hermes' ? !(waiting && (page !== 'chat' || elsewhere)) : !isFootPage(page);
  if (panel && listed) marks[section] = '';
  return marks;
}

// ---------------------------------------------------------------------------------------------------------------
// The sidebar's lower part for projects (a page brings the data with ctx.sidebar.set; HOOKS.md S2.4)

const RESTING = new Set(['asleep', 'idle', 'broken']);
const sessionMark = (session) => (session.asks > 0 ? 'waiting' : !RESTING.has(session.phase) ? 'busy' : session.unread ? 'unread' : '');

/**
 * The rows of the project list (pure; tested in node). `data` holds the projects and sessions of CODE-PLAN.md 7.3 and
 * `current` {project?, session?}. An unfolded project is followed by its sessions, newest first; a folded one shows the
 * strongest mark of its sessions, so a waiting question is never hidden. A search unfolds what it found.
 */
export function projectRows({ projects, sessions, current } = {}, { unfolded = new Set(), query = '' } = {}) {
  const wanted = String(query).trim().toLocaleLowerCase();
  const fits = (name) => String(name || '').toLocaleLowerCase().includes(wanted);
  const all = sessions || [];
  const project = currentProject({ sessions: all, current });
  const rows = [];
  for (const entry of projects || []) {
    const own = all.filter((session) => session.project === entry.id).sort((a, b) => b.updated - a.updated);
    const named = fits(entry.name);
    const shown = named ? own : own.filter((session) => fits(session.name));
    if (!named && !shown.length) continue;
    const open = shown.length > 0 && (unfolded.has(entry.id) || !named);
    const marks = own.map(sessionMark);
    rows.push({
      key: `p:${entry.id}`, kind: 'project', id: entry.id, name: entry.name, count: own.length, open,
      mark: open ? '' : ['waiting', 'busy', 'unread'].find((mark) => marks.includes(mark)) || '',
      missing: Boolean(entry.missing), current: entry.id === project,
    });
    if (!open) continue;
    for (const session of shown) {
      rows.push({
        key: `s:${session.id}`, kind: 'session', id: session.id, name: session.name, updated: session.updated,
        mark: sessionMark(session), current: session.id === current?.session,
      });
    }
  }
  return rows;
}

const currentProject = ({ sessions, current }) => current?.project
  || (current?.session && (sessions || []).find((session) => session.id === current.session)?.project) || null;

const QUIET = 'var(--hs-nav-muted, rgba(var(--hermes-fg-rgb), 0.62))';

/** The list itself: `top` goes where New chat is, `body` where the chats list is. */
function createProjectList(s) {
  const { h } = kit;
  const unfolded = new Set();
  const drawn = new WeakMap(); // row element → what it shows, so that a row that stays the same is never touched
  let data = {};
  let query = '';
  let opened = null;           // the project that was unfolded because it is the current one

  const glyph = (name, size = 16) => kit.icon(name, { size });
  const label = h('span', { class: 'hs-side-label' });
  const top = h('button', { class: 'hs-side-new', on: { click: () => leave('onNew') } }, glyph('folder-plus'), label, h('kbd', { class: 'hs-kbd', aria: { hidden: 'true' }, text: '⌘N' }));
  const search = kit.searchField({ debounceMs: 60, onInput: (text) => { query = text; draw(); } });
  const nothing = h('p', { role: 'status', hidden: true, style: { margin: '6px 8px', color: 'var(--hs-text-2)', font: 'calc(12px * var(--hs-z))/1.4 var(--hs-font)' } });
  const list = h('nav', { style: { display: 'grid', gap: '1px' } });
  // Text at the edge of the list is not cut by the rows' focus rings: the scroller is a little wider than the rows.
  const scroller = h('div', { style: { minHeight: '0', margin: '0 -6px', padding: '2px 6px 10px', overflowY: 'auto', overscrollBehavior: 'contain' } }, nothing, list);
  const body = h('div', { style: { display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', gap: '8px', minHeight: '0', height: '100%' } }, search.el, scroller);

  const closeDrawer = () => { try { globalThis.__hsLayout?.closeDrawerIfNarrow?.(); } catch { /* optional */ } };
  function leave(name, id) {
    closeDrawer();
    data[name]?.(id);
  }

  /** The drawer closed over the focus: it goes to the page, or a sheet that closes later would have no place to give it back to. */
  function keepFocus(node) {
    if (node.closest('[inert]')) document.querySelector('.hs-page:not([hidden]) .hs-k-title')?.focus({ preventScroll: true });
  }
  /** The page's own menu for a row (data.menu): from its "…" or with the right mouse button. The row is marked meanwhile. */
  async function openMenu(node, row, event) {
    const items = data.menu?.({ [row.kind]: row.id }) || [];
    if (!items.length) return;
    node.classList.add('is-asked');
    try {
      await kit.showMenu(items.map((item) => (item.onSelect ? { ...item, onSelect: (id) => { node.classList.remove('is-asked'); closeDrawer(); keepFocus(node); return item.onSelect(id); } } : item)), event);
    } finally { node.classList.remove('is-asked'); }
  }

  function markOf(row) {
    if (row.mark === 'busy') return kit.spinner({ size: 11, label: s('projectsBusy') });
    if (row.mark) {
      const waiting = row.mark === 'waiting';
      return h('span', { role: 'img', aria: { label: s(waiting ? 'projectsWaiting' : 'projectsUnread') }, style: { width: '8px', height: '8px', borderRadius: '50%', background: waiting ? 'var(--hs-warn)' : 'var(--hs-accent)' } });
    }
    const text = row.kind === 'session' ? fmt.relTime(row.updated, { style: 'narrow' }) : row.open || !row.count ? '' : fmt.num(row.count);
    const node = h('span', { text, style: { color: QUIET, fontSize: 'calc(11px * var(--hs-z))', fontWeight: '400', whiteSpace: 'nowrap' } });
    if (row.kind === 'project' && text) { node.setAttribute('role', 'img'); node.setAttribute('aria-label', s('projectsCount', { count: row.count })); }
    return node;
  }

  function fill(holder, row) {
    const isProject = row.kind === 'project';
    const name = kit.cleanText(row.name, 80) || s('projectsNameless');
    const mark = markOf(row);
    const looks = JSON.stringify([name, mark.outerHTML, row.open, row.current, row.missing, row.count > 0, Boolean(data.menu)]);
    if (drawn.get(holder) === looks) return;
    drawn.set(holder, looks);
    const [node, more] = holder.children;
    more.hidden = !data.menu;
    more.title = s('projectsMore', { name });
    more.setAttribute('aria-label', more.title);
    holder.classList.toggle('is-current', !isProject && row.current && !row.mark);
    mark.classList.add('hs-side-mark');
    const text = h('span', { class: 'hs-side-label', text: name });
    const chevron = glyph('chevron-right', 10);
    chevron.style.transform = row.open ? 'rotate(90deg)' : '';
    chevron.style.visibility = row.count ? '' : 'hidden';
    node.replaceChildren(...(isProject ? [chevron, glyph('folder')] : []), text, mark);
    const here = row.current && !(isProject && row.open);
    node.classList.toggle('is-active', here);
    node.title = isProject && row.missing ? s('projectsMissing', { name }) : name;
    text.style.color = row.missing ? QUIET : '';
    if (here) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    if (isProject && row.count) node.setAttribute('aria-expanded', String(row.open)); else node.removeAttribute('aria-expanded');
  }

  function make(row) {
    const isProject = row.kind === 'project';
    const node = h('button', {
      class: 'hs-side-item',
      style: isProject ? { gridTemplateColumns: '10px 16px minmax(0, 1fr) minmax(20px, auto)', columnGap: '7px', padding: '0 8px' }
        : { gridTemplateColumns: 'minmax(0, 1fr) minmax(20px, auto)', columnGap: '7px', padding: '0 8px', paddingInlineStart: '41px' },
    });
    const more = h('button', { class: 'hs-side-more', aria: { haspopup: 'menu' }, on: { click: (event) => void openMenu(holder, row, event) } }, glyph('more', 14));
    const holder = h('div', { class: 'hs-side-row', dataset: { row: row.key } }, node, more);
    holder.addEventListener('contextmenu', (event) => { if (!data.menu) return; event.preventDefault(); event.stopPropagation(); void openMenu(holder, row, event); });
    node.addEventListener('click', () => {
      if (!isProject) { leave('onSession', row.id); return; }
      if (!(data.sessions || []).some((session) => session.project === row.id)) { leave('onProject', row.id); return; }
      if (!unfolded.delete(row.id)) unfolded.add(row.id);
      draw();
    });
    return holder;
  }

  function draw() {
    const rows = projectRows(data, { unfolded, query });
    const before = new Map([...list.children].map((node) => [node.dataset.row, node]));
    let at = list.firstElementChild;
    for (const row of rows) {
      const node = before.get(row.key) || make(row);
      before.delete(row.key);
      fill(node, row);
      if (node === at) at = at.nextElementSibling; else list.insertBefore(node, at);
    }
    for (const node of before.values()) node.remove();
    nothing.hidden = rows.length > 0;
    nothing.textContent = rows.length ? '' : s((data.projects || []).length ? 'projectsNotFound' : 'projectsNone');
  }

  function texts() {
    label.textContent = s('projectsNew');
    search.input.placeholder = s('projectsSearch');
    search.input.setAttribute('aria-label', s('projectsSearch'));
    list.setAttribute('aria-label', s('projects'));
  }
  texts();

  return {
    top,
    body,
    texts: () => { texts(); draw(); },
    set(next) {
      data = next;
      const project = currentProject(data);
      if (project && project !== opened) unfolded.add(project);
      opened = project;
      draw();
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// DOM shell (only with a document)

const hasDocument = typeof document !== 'undefined' && typeof document.querySelector === 'function';

export const router = hasDocument ? installShell() : createRouterCore({ openPage: async () => ({ ready: false, error: 'no_document' }) });
export default router;

function installShell() {
  const root = document.documentElement;
  const c = commonStrings();
  const n = navStrings();
  const s = shellStrings();
  const byId = (id) => document.getElementById(id);

  const state = {
    sawReady: false,
    sections: new Map(),       // section → its button in the switch
    section: 'hermes',         // the open one; it stays while Models lies over it
    lastHermes: 'chat',        // where Agents was left: the conversation or one of its pages
    nav: null,
    scroll: null,              // its part that scrolls: the short list or the two groups
    list: null,                // the short list
    rows: new Map(),           // page → its row, also while the sidebar doesn't show it
    groups: new Map(),         // 'work' and 'setup' with everything shown
    drawModels: () => {},      // the row "Models" at the foot
    holders: new Map(),        // the rows that stand for pages without one: All pages and the two captions
    panel: defaultPanel(),
    shown: new Set(),          // the pages with a visible row
    panelListeners: new Set(),
    toldNative: '',
    host: null,
    slot: null,
    banner: null,
    mounted: new Map(),
    modules: new Map(),
    chatFocus: null,
    prompt: { total: 0, sessionId: '', title: '' },
    promptEventSeen: false,
    runBusy: false,
    hermesThere: hermes.status() === 'ready',
    away: [],
    badges: new Map(),
    badgeModules: new Map(),
    badgeTimers: new Map(),
    badgeStarted: false,
    badgeScheduler: null,
    extras: null,
    botDeckClosedAt: 0,
    motionOverride: null,
    transparencyOverride: null,
  };

  // ---------- readiness ----------
  const startupActive = () => Boolean(document.body?.classList.contains('startup-active'));
  const onboardingOpen = () => { const flow = byId('onboardingFlow'); return Boolean(flow && !flow.hidden && !flow.classList.contains('is-exiting')); };
  const appReady = () => state.sawReady || (Boolean(globalThis.__hsApp) && !startupActive() && Boolean(byId('appScroll')));
  const canOpen = () => appReady() && !startupActive() && !onboardingOpen();
  globalThis.addEventListener('hs:ready', () => {
    state.sawReady = true;
    scheduleBadges();
    renderSections();
  });

  // ---------- styles ----------
  const cssReady = Promise.all(['./shell.css', './kit.css'].map((file) => loadStylesheet(new URL(file, import.meta.url).href)));
  root.classList.add('hs-studio');

  // ---------- reduced motion / transparency mirrors ----------
  const motionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const transparencyQuery = globalThis.matchMedia?.('(prefers-reduced-transparency: reduce)');
  const syncMirrors = () => {
    root.classList.toggle('hs-reduced-motion', state.motionOverride ?? Boolean(motionQuery?.matches));
    root.classList.toggle('hs-reduced-transparency', state.transparencyOverride ?? Boolean(transparencyQuery?.matches));
  };
  motionQuery?.addEventListener?.('change', syncMirrors);
  transparencyQuery?.addEventListener?.('change', syncMirrors);
  syncMirrors();

  // ---------- router ----------
  const core = createRouterCore({
    canOpen,
    known: (id) => Boolean(pageEntry(id)),
    openPage: (id, opts) => openPage(id, opts),
    leavePage: (id) => leavePage(id),
    showChat: () => showChat(),
    hideChat: () => hideChat(),
    // A page's sheet or confirm never outlives the page (f0fix UX-1): leaving it (Go menu, ⌘1-9, ⌘N, a notification
    // click, open-page) closes every open sheet as Cancel first, so a Delete can't act for a page no longer shown.
    beforeLeave: () => { kit.dismissSheets(); },
    emit: (current, previous) => {
      state.section = sectionOf(current.page, state.section);
      if (state.section === 'hermes' && !isFootPage(current.page)) state.lastHermes = current.page;
      renderCurrent(current);
      if (current.page !== previous?.page) revealCurrent();
      renderProjects(current.page);
      rememberStart(current.page);
      try { globalThis.dispatchEvent(new CustomEvent('hs:page-changed', { detail: { page: current.page, tab: current.tab, previous: previous?.page ?? null } })); } catch { /* ignore */ }
    },
  });

  // "Code" and "Chat" need no Hermes. When one of them was the page shown last, a start without Hermes opens it at once
  // (sidepanel.js reads this value). A start with Hermes shows the Hermes chat, so then that was last.
  let startPage; // unknown until the first change
  function rememberStart(page) {
    if (isFootPage(page)) return;
    const next = ['code', 'local-chat'].includes(page) ? page : '';
    if (next === startPage) return;
    startPage = next;
    (next ? studioStore.set('startPage', next) : studioStore.remove('startPage')).catch(() => {});
  }
  globalThis.addEventListener('hs:ready', (event) => { if (event.detail?.connected) rememberStart(core.current().page); });

  const routerApi = Object.freeze({
    go: (id, opts = {}) => core.go(id, opts),
    back: () => core.back(),
    current: () => core.current(),
    onChange: (fn) => core.onChange(fn),
    refresh: (reason = 'manual') => refreshCurrent(reason),
  });

  // ---------- page host ----------
  function ensureHost() {
    if (state.host?.isConnected) return state.host;
    const shell = document.querySelector('main.shell');
    if (!shell) return null;
    const banner = kit.h('div', { id: 'hsPromptBanner', role: 'alert', hidden: true, attrs: { 'aria-live': 'assertive' } });
    const slot = kit.h('div', { class: 'hs-page-slot' });
    const host = kit.h('section', { id: 'hsPageHost', class: 'hs-page-host hs-ui', hidden: true, attrs: { 'aria-label': s('navLabel') } }, banner, slot);
    shell.append(host);
    state.host = host;
    state.slot = slot;
    state.banner = banner;
    return host;
  }

  function chatRegions() {
    return [document.querySelector('main.shell > .app-scroll'), document.querySelector('main.shell > .bottom-dock')].filter(Boolean);
  }

  function hideChat() {
    const active = document.activeElement;
    state.chatFocus = chatRegions().some((region) => region.contains(active)) ? active : null;
    for (const region of chatRegions()) region.inert = true;
    root.classList.add('hs-page-open');
    const deck = byId('botModePanel');
    if (deck && !deck.hidden) byId('botModeCloseButton')?.click();
    try { globalThis.__hsApp?.closeFloatingPanels?.(); } catch { /* optional hook */ }
    ensureHost();
    if (state.host) state.host.hidden = false;
    noteStudioPageVisible(true);
    kit.placeToasts();
  }

  function showChat() {
    for (const region of chatRegions()) region.inert = false;
    root.classList.remove('hs-page-open');
    root.removeAttribute('data-hs-page');
    if (state.host) state.host.hidden = true;
    noteStudioPageVisible(false);
    kit.placeToasts();
    renderBanner();
    const focus = state.chatFocus;
    state.chatFocus = null;
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    let title = '';
    try { title = String(globalThis.__hsApp?.getState?.()?.sessionTitle || ''); } catch { /* ignore */ }
    nativeTitle(title);
  }

  function leavePage(id) {
    const mounted = state.mounted.get(id);
    if (!mounted) return;
    try { mounted.controller?.abort(); } catch { /* ignore */ }
    mounted.controller = null;
    try { mounted.handle?.hide?.(); } catch (error) { console.warn(`Capiz: ${id}.hide failed`, error); }
    mounted.container.hidden = true;
  }

  function pageFolder(modulePath) {
    const match = /\.\/pages\/([^/]+)\//.exec(String(modulePath || ''));
    return match ? match[1] : '';
  }

  async function loadPageModule(entry) {
    if (state.modules.has(entry.id)) return state.modules.get(entry.id);
    const promise = (async () => {
      const folder = pageFolder(entry.module);
      const stringsPromise = folder
        ? import(new URL(`./pages/${folder}/strings.mjs`, import.meta.url).href).then((m) => m?.default || {}, () => ({}))
        : Promise.resolve({});
      let mod = null;
      let placeholder = false;
      try {
        mod = await import(new URL(entry.module, import.meta.url).href);
        if (typeof mod?.mount !== 'function') throw new Error('The page module has no mount()');
      } catch (error) {
        if (entry.module && !/Importing a module script failed|Failed to fetch|404|Cannot find module|does not provide/i.test(String(error?.message || error))) {
          console.warn(`Capiz: page ${entry.id} failed to load`, error);
        }
        mod = await import(new URL(PLACEHOLDER_MODULE, import.meta.url).href);
        placeholder = true;
      }
      const strings = placeholder ? {} : await stringsPromise;
      const cssList = placeholder ? [] : pageStyles(mod, entry, folder);
      await Promise.all(cssList.map((href) => loadStylesheet(href)));
      return { mod, placeholder, strings };
    })();
    state.modules.set(entry.id, promise);
    return promise;
  }

  function pageStyles(mod, entry, folder) {
    const declared = mod?.page?.css;
    const base = new URL(entry.module, import.meta.url);
    if (declared) return [].concat(declared).map((file) => new URL(file, base).href);
    return folder ? [new URL(`${folder}.css`, base).href] : [];
  }

  function pageScopeFor(entry, mod) {
    const mode = mod?.page?.scope || 'profile';
    if (mode === 'profile-or-all') {
      let value = 'all';
      const listeners = new Set();
      return {
        mode,
        allowAll: true,
        get: () => value,
        set(next) {
          const name = String(next || '').trim();
          if (!name || name === value) return;
          const previous = value;
          value = name;
          for (const fn of [...listeners]) { try { fn(value, previous); } catch { /* ignore */ } }
          if (core.current().page === entry.id) updateTitle(entry.id);
        },
        onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      };
    }
    return { mode, allowAll: false, get: hermes.scope.get, set: hermes.scope.set, onChange: hermes.scope.onChange };
  }

  function buildContext(entry, loaded, container) {
    const subscriptions = new Set();
    const scope = pageScopeFor(entry, loaded.mod);
    const mounted = state.mounted.get(entry.id);
    const ctx = {
      api: hermes,
      kit,
      fmt,
      t: pageStrings(loaded.placeholder ? 'common' : entry.id, loaded.strings),
      common: commonStrings(),
      router: routerApi,
      scope,
      get readOnly() { return hermes.readOnly; },
      get readOnlyTier() { return hermes.readOnlyTier; },
      store: pageStore(entry.id.replace(/^_/, 'dev-')),
      blob: pageBlob(entry.id.replace(/^_/, 'dev-')),
      events: {
        on(type, fn) {
          const off = hermes.on(type, fn);
          subscriptions.add(off);
          return () => { off(); subscriptions.delete(off); };
        },
      },
      badge: { set: (data) => setBadge(entry.id, data) },
      ...(entry.id === 'pages' ? { panel: panelApi } : {}),
      // The lower part of the sidebar while this page is open: the page's projects instead of the chats (null: the chats).
      // `own`: a part that the page made itself, {top, body}.
      sidebar: { set: (data) => setProjects(entry.id, data), own: (part) => setOwnSide(entry.id, part) },
      // Capiz: a page that switches tabs itself (its segmented control) records the tab for back/harness.
      noteTab(tabId) {
        const record = state.mounted.get(entry.id);
        if (record) record.lastTab = tabId ?? null;
        core.noteTab(entry.id, tabId ?? null);
      },
      toast: kit.toast,
      get signal() { return (state.mounted.get(entry.id)?.controller || abortedController()).signal; },
      app: {
        newChat({ profile, draft } = {}) {
          void core.go('chat');
          const hooks = globalThis.__hsApp;
          if (typeof hooks?.newChat === 'function') return hooks.newChat({ profile, draft });
          return globalThis.Capiz?.command?.('new-chat', {});
        },
        openSession(id, { profile } = {}) {
          void core.go('chat');
          const hooks = globalThis.__hsApp;
          if (typeof hooks?.openSession === 'function') return hooks.openSession(id, { profile });
          return globalThis.Capiz?.command?.('open-session', { sessionId: id });
        },
        openAgents() { return globalThis.__hsApp?.openAgents?.(); },
        openSettings(pane) { return globalThis.__hsApp?.openSettings?.(pane || ''); },
        getState() { try { return globalThis.__hsApp?.getState?.() || {}; } catch { return {}; } },
        // Chat-core hooks (HOOKS.md "__hsApp"): null / false when the chat core does not offer them.
        setBotMode(on) { return globalThis.__hsApp?.setBotMode?.(on === true) ?? null; },
        refreshModels(profile) { return globalThis.__hsApp?.refreshModels?.(profile || '') ?? false; },
        refreshAgents() { return globalThis.__hsApp?.refreshAgents?.() ?? null; },
        // rev-web-1: the Agents page renamed the agent the chat uses.
        renameActiveProfile(oldName, newName) { return globalThis.__hsApp?.renameActiveProfile?.(oldName || '', newName || '') ?? false; },
      },
      log: (...args) => console.debug(`[Capiz ${entry.id}]`, ...args),
      pageInfo: { id: entry.id, title: n(entry.id) || entry.title, icon: entry.icon, scope: scope.mode },
      target: loaded.placeholder ? { id: entry.id, title: n(entry.id) || entry.title, icon: entry.icon } : null,
    };
    if (mounted) mounted.subscriptions = subscriptions;
    if (scope.mode === 'profile' || scope.mode === 'profile-or-all') {
      scope.onChange(() => { if (core.current().page === entry.id) updateTitle(entry.id); });
    }
    void container;
    return ctx;
  }

  function setProjects(id, data) {
    const mounted = state.mounted.get(id);
    if (!mounted) return;
    if (!data) mounted.projects = null;
    else {
      mounted.projects ||= createProjectList(s);
      mounted.projects.set(data);
    }
    if (core.current().page === id) renderProjects(id);
  }

  function setOwnSide(id, part) {
    const mounted = state.mounted.get(id);
    if (!mounted) return;
    mounted.projects = part || null;
    if (core.current().page === id) renderProjects(id);
  }

  function renderProjects(page) {
    globalThis.__hsLayout?.pageSide?.(state.mounted.get(page)?.projects || quietPart(page));
  }

  /** The place of the list in Chat and Code, until their page has brought its own part. Empty while Models lies over them: they take their list along. */
  function quietPart(page) {
    if (state.section === 'hermes') return null;
    const { h } = kit;
    return { top: h('div'), body: isFootPage(page) ? h('div') : h('p', { class: 'hs-side-quiet', text: s(state.section === 'code' ? 'quietProjects' : 'quietChats') }) };
  }

  function abortedController() {
    const controller = new AbortController();
    controller.abort();
    return controller;
  }

  async function openPage(id, { tab, params, reason, again = false }) {
    const entry = pageEntry(id);
    if (!entry || entry.builtin) return { ready: true };
    // rev-web-4: after every await the route may have moved on (back to the chat, or to another page). A page that is
    // no longer the route never unhides the host, never shows itself, and never sets the window title or focus.
    const superseded = () => core.current().page !== id;
    await cssReady;
    if (superseded()) return { ready: false, error: 'superseded' };
    if (!ensureHost()) return { ready: false, error: 'no_host' };
    root.setAttribute('data-hs-page', id);
    if (state.host) state.host.hidden = false;
    let mounted = state.mounted.get(id);
    if (!mounted) {
      const loaded = await loadPageModule(entry);
      if (superseded()) return { ready: false, error: 'superseded' };
      const container = kit.h('div', { class: 'hs-page', dataset: { page: id }, hidden: true });
      state.slot.append(container);
      mounted = { entry, loaded, container, handle: null, controller: null, subscriptions: new Set() };
      state.mounted.set(id, mounted);
      const ctx = buildContext(entry, loaded, container);
      mounted.ctx = ctx;
      try {
        mounted.handle = await loaded.mod.mount(container, ctx);
      } catch (error) {
        console.warn(`Capiz: ${id}.mount failed`, error);
        container.replaceChildren(kit.errorState({ error: Object.assign(new Error(String(error?.message || error)), { kind: 'server' }) }));
        mounted.handle = { show() {}, hide() {}, refresh: async () => {}, ready: Promise.resolve(), debugState: () => ({ errors: ['mount_failed'] }), unmount() {} };
      }
      // Left while mounting: the page stays mounted but hidden; the next visit shows it.
      if (superseded()) return { ready: false, error: 'superseded' };
    }
    for (const [otherId, other] of state.mounted) if (otherId !== id) other.container.hidden = true;
    mounted.container.hidden = false;
    mounted.container.classList.remove('is-entering');
    void mounted.container.offsetWidth;
    mounted.container.classList.add('is-entering');
    // The page signal is renewed only when the page was hidden (leavePage aborted it and dropped it). A show of the
    // page already on screen (a tab switch, a deep link right after a scope change, a notification click) keeps
    // its in-flight loads (w1check hook 2: Skills lost a deep-link selection when the load was cut).
    if (!mounted.controller || mounted.controller.signal.aborted) mounted.controller = new AbortController();
    const defaultTab = mounted.loaded.mod?.page?.defaultTab ?? mounted.loaded.mod?.page?.tabs?.[0]?.id ?? null;
    // Only a tab the page declares is shown (f0fix UX-7): an unknown id (a typo in a deep link or a harness script)
    // falls back to the default tab, the answer names the tab actually shown, and error 'unknown_tab' says so.
    const declaredTabs = (Array.isArray(mounted.loaded.mod?.page?.tabs) ? mounted.loaded.mod.page.tabs : []).map((entry) => entry?.id).filter(Boolean);
    let shownTab = tab ?? core.current().tab ?? mounted.lastTab ?? defaultTab;
    let unknownTab = false;
    if (!declaredTabs.length) {
      // A page without tabs shows no tab: a tab asked for is answered tab:null + 'unknown_tab' (w1check hook 7).
      unknownTab = tab !== null && tab !== undefined && tab !== '';
      shownTab = null;
    } else if (shownTab !== null && shownTab !== undefined && !declaredTabs.includes(shownTab)) {
      unknownTab = shownTab === tab;
      shownTab = declaredTabs.includes(defaultTab) ? defaultTab : declaredTabs[0];
    }
    mounted.lastTab = shownTab;
    // rev-web-5: requestedTab is the caller's own tab (null when it named none), so a page can infer the tab from its
    // params (Market: select → Installed, id → Discover); `tab` is the resolved one (asked ?? current ?? last ?? default).
    const requestedTab = declaredTabs.length && tab !== null && tab !== undefined && tab !== '' && !unknownTab ? shownTab : null;
    let error = null;
    try {
      await mounted.handle?.show?.({ tab: shownTab, requestedTab, params: params || {}, reason, again });
    } catch (showError) {
      console.warn(`Capiz: ${id}.show failed`, showError);
      error = String(showError?.message || showError);
    }
    if (superseded()) return { ready: false, error: 'superseded' };
    // A page that picked its own tab during show (ctx.noteTab) is answered with that tab.
    if (declaredTabs.length && mounted.lastTab && declaredTabs.includes(mounted.lastTab)) shownTab = mounted.lastTab;
    updateTitle(id);
    renderBanner();
    if (reason !== 'refresh') focusPageTitle(mounted.container);
    const ready = await settleReady(mounted.handle?.ready);
    const problem = error || (ready ? (unknownTab ? 'unknown_tab' : null) : 'ready_timeout');
    return { ready: ready && !error, tab: shownTab, ...(declaredTabs.length ? {} : { noTabs: true }), ...(problem ? { error: problem } : {}) };
  }

  function settleReady(promise) {
    if (!promise || typeof promise.then !== 'function') return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), READY_CAP_MS);
      promise.then(() => { clearTimeout(timer); resolve(true); }, () => { clearTimeout(timer); resolve(true); });
    });
  }

  function focusPageTitle(container) {
    const title = container.querySelector('.hs-k-title');
    if (title) {
      try { title.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }

  async function refreshCurrent(reason = 'manual') {
    const current = core.current();
    if (current.page === 'chat') return false;
    const mounted = state.mounted.get(current.page);
    if (!mounted?.handle?.refresh) return false;
    try { await mounted.handle.refresh({ reason }); return true; } catch (error) { console.warn('Capiz: refresh failed', error); return false; }
  }

  function pageTitle(id) {
    const entry = pageEntry(id);
    if (!entry) return '';
    const text = n(id);
    return text && text !== id ? text : entry.title;
  }

  function updateTitle(id) {
    const mounted = state.mounted.get(id);
    const page = pageTitle(id);
    const scope = mounted?.ctx?.scope;
    const agentScoped = scope && (scope.mode === 'profile' || scope.mode === 'profile-or-all');
    const agent = agentScoped ? scope.get() : '';
    nativeTitle(agent && agent !== 'all' ? s('titleWithAgent', { page, agent }) : page);
  }

  function nativeTitle(title) {
    try { globalThis.HSNative?.call?.('window.setTitle', { title: String(title || '').slice(0, 300) })?.catch?.(() => {}); } catch { /* ignore */ }
  }

  // ---------- the switch and the page rows (PANEL-PLAN.md) ----------
  const closeDrawer = () => { try { globalThis.__hsLayout?.closeDrawerIfNarrow?.(); } catch { /* optional */ } };
  const badgeSpan = () => kit.h('span', { class: 'hs-nav-badge', attrs: { 'aria-hidden': 'true' } });

  function buildSwitch() {
    const buttons = SECTIONS.map(({ id, page }) => {
      const text = kit.h('span', { text: pageTitle(page) });
      const badgeEl = badgeSpan();
      const button = kit.h('button', { id: `hsSection-${id}`, on: { click: () => { closeDrawer(); void goSection(id); } } }, kit.h('span', { class: 'hs-switch-label' }, text, badgeEl));
      state.sections.set(id, { button, text, badgeEl, page });
      return button;
    });
    return kit.h('div', { id: 'hsSwitch', role: 'group', attrs: { 'aria-label': s('sections') } }, kit.h('span', { class: 'hs-switch-thumb', attrs: { 'aria-hidden': 'true' } }), buttons);
  }

  /** Another section opens as it was left. The marked one goes to its start: Agents to the conversation, Chat and Code know theirs. */
  function goSection(id) {
    return core.go(id === 'hermes' && state.section !== 'hermes' ? state.lastHermes : pageOf(id), { reason: 'nav' });
  }
  const pageOf = (id) => SECTIONS.find((section) => section.id === id).page;

  /** "Models" at the foot, in every section: which model answers on this Mac, or how far a download is (mac-models.mjs). */
  function buildModelsRow() {
    const id = 'models';
    const label = kit.h('span', { class: 'hs-side-label', text: pageTitle(id) });
    const text = kit.h('span', { class: 'hs-foot-text' });
    const line = kit.h('span', { attrs: { 'aria-hidden': 'true' } }, text);
    const bar = kit.h('span', { class: 'hs-foot-bar', hidden: true, attrs: { 'aria-hidden': 'true' } });
    const row = kit.h('button', { class: 'hs-side-item hs-foot-models', id: 'hsModelsButton', on: { click: () => { closeDrawer(); void core.go(id, { reason: 'nav' }); } } },
      kit.h('span', { class: 'hs-icon', attrs: { 'aria-hidden': 'true' } }, kit.icon(pageEntry(id).icon, { size: 16 })), label, line, bar);
    let told = '';
    const draw = (setup = macModels.get()) => {
      const { text: words, tone, share } = setupLine(setup);
      text.textContent = words;
      line.className = `hs-foot-line${tone === 'warn' ? ' is-warn' : ''}`;
      bar.hidden = share === null;
      bar.style.setProperty('--share', `${Math.floor((share ?? 0) * 100)}%`);
      // What is read out has no running numbers.
      const said = [label.textContent, setupLine(setup, true).text];
      if (told !== said.join()) { told = said.join(); describe(row, ...said); }
    };
    state.rows.set(id, { row, label, badgeEl: null });
    state.drawModels = draw;
    macModels.onChange(draw);
    draw();
    return row;
  }

  /** Above it in Chat, the only section that the phone has: opens the small window of the Mac, where the owner turns it on and pairs a phone. */
  function buildPhoneRow() {
    const open = () => { closeDrawer(); try { globalThis.HSNative?.call?.('phone.show')?.catch?.(() => {}); } catch { /* ignore */ } };
    return kit.h('button', { class: 'hs-side-item hs-foot-phone', id: 'hsPhoneButton', attrs: { 'aria-haspopup': 'dialog' }, on: { click: open } },
      kit.h('span', { class: 'hs-icon', attrs: { 'aria-hidden': 'true' } }, kit.icon('phone', { size: 16 })), kit.h('span', { class: 'hs-side-label', text: s('phoneRow') }));
  }

  function navRow(item) {
    const label = kit.h('span', { class: 'hs-side-label', text: pageTitle(item.id) });
    const glyph = kit.h('span', { class: 'hs-icon', attrs: { 'aria-hidden': 'true' } });
    glyph.innerHTML = iconSVG(item.icon, 16); // trusted: shipped glyph markup only
    const row = kit.h('button', { class: 'hs-side-item hs-nav-item', id: `hsNav-${item.id}`, dataset: { page: item.id } }, glyph, label);
    row.addEventListener('click', () => { closeDrawer(); void core.go(item.id, { reason: 'nav' }); });
    const badgeEl = item.group === 'all' ? null : badgeSpan();
    if (badgeEl) row.append(badgeEl); else holder('all', row, label);
    state.rows.set(item.id, { row, label, badgeEl });
  }

  /** Makes a row stand for pages that have none: at its end it names the open one and has the dot for all of them. */
  function holder(id, el, label) {
    const inside = kit.h('span', { class: 'hs-nav-inside', attrs: { 'aria-hidden': 'true' } });
    const badgeEl = badgeSpan();
    el.classList.add('is-holder');
    el.append(kit.h('span', { class: 'hs-nav-end' }, inside, badgeEl));
    state.holders.set(id, { el, label, inside, badgeEl });
  }

  const groupTitle = (id) => s(id === 'work' ? 'groupWork' : 'groupSetup');
  function navGroup(id) {
    const label = kit.h('span', { class: 'hs-side-label', text: groupTitle(id) });
    const caption = kit.h('button', { class: 'hs-nav-cap', id: `hsNavCap-${id}`, aria: { controls: `hsNavGroup-${id}` } }, label);
    holder(id, caption, label);
    caption.append(kit.icon('chevron-right', { size: 9 }));
    caption.addEventListener('click', () => {
      const { folded } = state.panel;
      void changePanel({ folded: folded.includes(id) ? folded.filter((entry) => entry !== id) : [...folded, id] }).catch(() => {});
    });
    const list = kit.h('div', { class: 'hs-nav-list', id: `hsNavGroup-${id}`, role: 'group', aria: { labelledby: caption.id } });
    state.groups.set(id, { el: kit.h('div', { class: 'hs-nav-group' }, caption, list), label, caption, list });
  }

  function buildNav() {
    const nav = kit.h('nav', { id: 'hsNav', class: 'hs-nav', attrs: { 'aria-label': s('navLabel') } });
    nav.addEventListener('contextmenu', (event) => {
      const row = event.target instanceof Element ? event.target.closest('.hs-nav-item, .hs-nav-cap') : null;
      if (!row) return;
      event.preventDefault();
      void navContextMenu(row, event);
    });
    for (const item of NAV_ITEMS) if (!['section', 'foot'].includes(item.group)) navRow(item);
    for (const id of ['work', 'setup']) navGroup(id);
    state.list = kit.h('div', { class: 'hs-nav-list' });
    state.scroll = kit.h('div', { class: 'hs-nav-scroll' });
    state.nav = nav;
    // All pages stays in view, also where the rows above it have to scroll.
    nav.append(state.scroll, state.rows.get('pages').row);
    state.scroll.addEventListener('scroll', fadeEdges, { passive: true });
    new ResizeObserver(fadeEdges).observe(state.scroll);
    layoutNav();
    return nav;
  }

  /** Pages whose row, or whose folded caption, is scrolled out of view (or lies in the faded edge). */
  function outOfView() {
    const box = state.scroll.getBoundingClientRect();
    if (!box.height) return [];
    return PANEL_PAGES.filter((item) => {
      const sign = state.shown.has(item.id) ? state.rows.get(item.id).row : state.panel.all ? state.groups.get(item.group).caption : null;
      if (!sign) return false;
      const at = sign.getBoundingClientRect();
      const middle = (at.top + at.bottom) / 2;
      return middle < box.top + 10 || middle > box.bottom - 10;
    }).map((item) => item.id);
  }

  /** The edges of the rows fade out where more of them are, and All pages speaks for the rows that are out of view. */
  function fadeEdges() {
    const { scrollTop, scrollHeight, clientHeight, style } = state.scroll;
    style.setProperty('--above', `${Math.min(20, Math.max(0, scrollTop))}px`);
    style.setProperty('--below', `${Math.min(20, Math.max(0, scrollHeight - clientHeight - scrollTop))}px`);
    const away = outOfView();
    if (away.join() === state.away.join()) return;
    state.away = away;
    renderHolders();
  }

  /** The children that are there already stay untouched, so a folded caption keeps the focus. */
  function fill(node, children) {
    if (children.length !== node.childElementCount || children.some((child, i) => child !== node.children[i])) node.replaceChildren(...children);
  }

  function layoutNav() {
    if (!state.nav) return;
    const { short, groups = [] } = panelRows(state.panel);
    const rowsOf = (items) => items.map((item) => state.rows.get(item.id).row);
    state.shown = new Set([...(short || groups.flatMap((group) => (group.folded ? [] : group.items))).map((item) => item.id), 'pages']);
    for (const { id, items, folded } of groups) {
      const { caption, list } = state.groups.get(id);
      fill(list, rowsOf(items));
      list.hidden = folded;
      caption.setAttribute('aria-expanded', String(!folded));
    }
    if (short) fill(state.list, rowsOf(short));
    fill(state.scroll, short ? [state.list] : groups.map(({ id }) => state.groups.get(id).el));
    state.nav.classList.toggle('is-all', !short);
    fadeEdges();
    renderCurrent(core.current());
    panelChanged();
    // The direct chats take one line beside the full list (studio/team/shelf.mjs).
    globalThis.dispatchEvent(new CustomEvent('hs:panel-changed'));
  }

  /** Every change of the panel, from its menu, its captions or the page All pages. The rows that it adds glow for a moment. */
  async function changePanel(change) {
    const before = state.panel;
    const shown = state.shown;
    state.panel = normalisePanel({ ...before, ...change });
    layoutNav();
    if (!change.folded) for (const id of state.shown) if (!shown.has(id)) glow(state.rows.get(id).row);
    try {
      await studioStore.set('nav.panel', state.panel);
    } catch (error) {
      state.panel = before;
      layoutNav();
      throw error;
    }
  }

  function glow(row) {
    row.classList.add('is-new');
    setTimeout(() => row.classList.remove('is-new'), 1600);
  }

  function panelChanged() {
    for (const fn of [...state.panelListeners]) { try { fn(); } catch (error) { console.warn('Capiz: a panel listener failed', error); } }
  }

  /** ctx.panel of the page All pages. */
  const panelApi = Object.freeze({
    get: () => ({ all: state.panel.all, pins: [...state.panel.pins] }),
    setAll: (on) => changePanel({ all: Boolean(on) }),
    setPinned: (id, on) => changePanel({ pins: on ? [...state.panel.pins, id] : state.panel.pins.filter((pin) => pin !== id) }),
    onChange(fn) { state.panelListeners.add(fn); return () => { state.panelListeners.delete(fn); }; },
    pages: () => PANEL_PAGES.map(({ id, icon, group }) => {
      const badge = state.badges.get(id);
      return { id, title: pageTitle(id), icon, group, badge: badgeOn(badge) ? { ...badge } : null };
    }),
  });

  async function navContextMenu(row, event) {
    const id = row.dataset.page;
    const items = state.panel.all ? [{ id: 'short', title: s('showShortList') }] : [{ id: 'all', title: s('showAllPages') }];
    if (!state.panel.all && state.panel.pins.includes(id)) items.unshift({ id: 'remove', title: s('removeFromSidebar') });
    row.classList.add('is-context-target');
    let choice = null;
    try {
      choice = await kit.showMenu([...items, { separator: true }, { id: 'reset', title: s('resetSidebar') }], event);
    } finally { row.classList.remove('is-context-target'); }
    const change = {
      remove: () => panelApi.setPinned(id, false), all: () => panelApi.setAll(true), short: () => panelApi.setAll(false),
      reset: () => changePanel(defaultPanel()),
    }[choice];
    await change?.().catch(() => {});
  }

  function renderCurrent(current) {
    const page = current?.page || 'chat';
    root.dataset.hsSection = state.section;
    for (const [id, { row }] of state.rows) {
      if (id === page) row.setAttribute('aria-current', 'page');
      else row.removeAttribute('aria-current');
    }
    renderHolders();
    renderSections();
  }

  /** In a low window the rows scroll: the marked one comes into view. Not with scrollIntoView, which also moves a hidden sidebar. */
  function revealCurrent() {
    const marked = state.scroll?.querySelector('[aria-current], .is-current-holder');
    if (!marked) return;
    const box = state.scroll.getBoundingClientRect();
    const at = marked.getBoundingClientRect();
    if (at.top < box.top) state.scroll.scrollTop -= box.top - at.top + at.height;
    else if (at.bottom > box.bottom) state.scroll.scrollTop += at.bottom - box.bottom + at.height;
  }

  function drawMark(badgeEl, mark) {
    badgeEl.className = `hs-nav-badge${mark === 'busy' ? ' is-ring' : mark ? ` is-dot is-${mark}` : ''}`;
  }
  /** "Inbox: 3 new results; System: Hermes isn’t running", for tooltips and VoiceOver. */
  const newsOf = (ids) => ids.filter((id) => badgeOn(state.badges.get(id))).map((id) => {
    const { label } = state.badges.get(id);
    return label ? s('badgeOfPage', { page: pageTitle(id), label }) : pageTitle(id);
  }).join('; ');

  // A page without a visible row is never lost: All pages or the folded caption that stands for it is marked while that
  // page is open, shows its name, and has the strongest of the badges.
  function renderHolders() {
    const page = core.current().page;
    for (const [id, { el, label, inside, badgeEl }] of state.holders) {
      const pages = PANEL_PAGES.filter((item) => !state.shown.has(item.id) && (id === 'all' ? !state.panel.all : item.group === id)).map((item) => item.id);
      const open = pages.includes(page) ? pageTitle(page) : '';
      const told = id === 'all' ? PANEL_PAGES.map((item) => item.id).filter((entry) => pages.includes(entry) || state.away.includes(entry)) : pages;
      const news = newsOf(told);
      el.classList.toggle('is-current-holder', Boolean(open));
      inside.textContent = open;
      drawMark(badgeEl, strongestTone(told.map((entry) => state.badges.get(entry))));
      describe(el, open ? s('pageInside', { title: label.textContent, page: open }) : label.textContent, news, Boolean(open));
    }
  }

  /** What a mark means is in the tooltip and in the accessible name. */
  function describe(el, title, news, always = false) {
    el.title = news;
    if (news || always) el.setAttribute('aria-label', news ? s('badgeCount', { title, label: news }) : title);
    else el.removeAttribute('aria-label');
  }

  /** The switch, in the sidebar and, while that is hidden, in the title bar (native draws what it is told here). */
  function renderSections() {
    const { page } = core.current();
    const { section } = state;
    const panel = globalThis.__hsLayout?.state?.().sidebarVisible !== false;
    const waiting = state.prompt.total > 0;
    // Without a session id the question is one of a conversation that is not open (chat core).
    const elsewhere = state.prompt.total > 1 || !state.prompt.sessionId;
    const marks = sectionMarks({ page, section, panel, there: state.hermesThere, waiting, elsewhere, busy: state.runBusy, badges: state.badges });
    const hermesTip = () => (waiting ? s('sectionWaiting') : marks.hermes === 'busy' ? s('sectionBusy') : newsOf(PANEL_PAGES.map((item) => item.id)));
    const tips = {
      hermes: marks.hermes ? hermesTip() : '',
      chat: marks.chat ? state.badges.get('local-chat').label : '',
      code: marks.code ? state.badges.get('code').label : '',
    };
    for (const [id, { button, text, badgeEl }] of state.sections) {
      button.setAttribute('aria-pressed', String(id === section));
      drawMark(badgeEl, marks[id]);
      describe(button, text.textContent, tips[id]);
    }
    // Not during the startup screen and the first-run setup, which have the window for themselves.
    const open = canOpen();
    if (!open && !state.toldNative) return;
    const told = { show: open && !panel, section, marks, tips };
    if (JSON.stringify(told) === state.toldNative) return;
    state.toldNative = JSON.stringify(told);
    try { globalThis.HSNative?.call?.('window.setSections', told)?.catch?.(() => {}); } catch { /* outside the app */ }
  }

  async function mountNav() {
    await cssReady;
    state.panel = normalisePanel(await studioStore.get('nav.panel', null));
    const sections = buildSwitch();
    const nav = buildNav();
    const place = () => {
      if (nav.isConnected) return true;
      const hooks = globalThis.__hsLayout;
      if (typeof hooks?.mountNav === 'function') {
        try { hooks.mountNav(nav); } catch (error) { console.warn('Capiz: __hsLayout.mountNav failed', error); }
        if (nav.isConnected) return true;
      }
      const newChat = byId('hsNewChatButton');
      if (newChat) {
        newChat.after(nav);
        return true;
      }
      return false;
    };
    if (!place()) {
      await new Promise((resolve) => {
        const done = () => { observer.disconnect(); globalThis.removeEventListener('hs:layout-ready', onLayout); clearTimeout(timer); resolve(); };
        const onLayout = () => { if (place()) done(); };
        const observer = new MutationObserver(() => { if (place()) done(); });
        observer.observe(document.body, { childList: true, subtree: true });
        globalThis.addEventListener('hs:layout-ready', onLayout);
        const timer = setTimeout(done, 20_000);
      });
    }
    document.querySelector('#hsSidebar .hs-sidebar-brand')?.after(sections);
    byId('hsSettingsButton')?.before(buildPhoneRow(), buildModelsRow());
    renderCurrent(core.current());
    renderReadOnlyBrand();
    revealCurrent();
    // The title bar's switch follows the sidebar, the startup screen and the first-run setup.
    globalThis.addEventListener('hs:sidebar-visible', renderSections);
    const watch = new MutationObserver(renderSections);
    watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const setup = byId('onboardingFlow');
    if (setup) watch.observe(setup, { attributes: true, attributeFilter: ['hidden'] });
  }

  function renderReadOnlyBrand() {
    const brand = document.querySelector('#hsSidebar .hs-sidebar-brand');
    let capsule = brand?.querySelector('.hs-nav-readonly');
    if (hermes.readOnly && brand && !capsule) {
      capsule = kit.h('span', { class: 'hs-nav-readonly', text: s('readOnlySidebar') });
      brand.append(capsule);
    } else if (!hermes.readOnly && capsule) {
      capsule.remove();
    }
  }
  // ---------- Settings sheet as a real modal (integ-matrix-b) ----------
  // chat-core's #settingsDialog says aria-modal but left the sidebar, chat and pages focusable behind it. While it is
  // open the window content behind it is inert, Tab wraps inside it, and the read-only test shows its capsule there too
  // (the sheet covers the sidebar's).
  const settingsModal = { inerted: null, onKey: null };
  const focusableIn = (container) => [...container.querySelectorAll('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.getClientRects().length && !el.closest('[hidden], [inert]'));
  globalThis.addEventListener('hs:settings-open', () => {
    const dialog = byId('settingsDialog');
    const shell = document.querySelector('main.shell');
    if (!dialog) return;
    if (shell && !shell.inert && !settingsModal.inerted) { shell.inert = true; settingsModal.inerted = shell; }
    if (!settingsModal.onKey) {
      settingsModal.onKey = (event) => {
        if (event.key !== 'Tab' || dialog.hidden) return;
        const items = focusableIn(dialog);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !dialog.contains(active))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (active === last || !dialog.contains(active))) { event.preventDefault(); first.focus(); }
      };
      dialog.addEventListener('keydown', settingsModal.onKey);
    }
    const header = dialog.querySelector('header');
    let capsule = header?.querySelector('.hs-settings-readonly');
    if (hermes.readOnly && header && !capsule) {
      capsule = kit.h('span', { class: 'hs-settings-readonly', text: s('readOnlySidebar'), title: c('readOnlyReason') });
      (byId('settingsTitle')?.parentElement || header).append(capsule);
    } else if (!hermes.readOnly && capsule) {
      capsule.remove();
    }
  });
  globalThis.addEventListener('hs:settings-close', () => {
    if (settingsModal.inerted) { settingsModal.inerted.inert = false; settingsModal.inerted = null; }
  });

  globalThis.addEventListener('hs:readonly-preview', () => {
    renderReadOnlyBrand();
    for (const mounted of state.mounted.values()) {
      try { mounted.handle?.refresh?.({ reason: 'readonly' }); } catch { /* ignore */ }
    }
  });

  // ---------- badges (BUILD-PLAN §4.4) ----------
  function setBadge(id, data) {
    const previous = state.badges.get(id);
    const value = data && typeof data === 'object' ? { count: data.count ?? null, tone: data.tone || 'neutral', dot: Boolean(data.dot), label: data.label || '' } : undefined;
    if (JSON.stringify(value) === JSON.stringify(previous)) return;
    if (value) state.badges.set(id, value); else state.badges.delete(id);
    renderBadge(id, previous);
    renderHolders();
    renderSections();
    panelChanged();
  }

  function renderBadge(id, previous) {
    const { badgeEl, row, label } = state.rows.get(id) || {};
    if (!badgeEl) return;
    const value = state.badges.get(id);
    const count = Number(value?.count);
    const showCount = value && Number.isFinite(count) && count > 0;
    badgeEl.className = 'hs-nav-badge';
    badgeEl.textContent = '';
    if (showCount) {
      badgeEl.classList.add('is-count', `is-${value.tone}`);
      const number = count > 99 ? '99+' : fmt.num(count);
      // A danger count keeps DESIGN §2.2's "!" (attention without colour alone) as its own mark with a gap, so "!3"
      // never reads as "13" in the small pill (w4check hook 4). The row's accessible label is unchanged.
      if (value.tone === 'danger') badgeEl.replaceChildren(kit.h('span', { class: 'hs-nav-badge-mark', attrs: { 'aria-hidden': 'true' }, text: '!' }), kit.h('span', { class: 'hs-nav-badge-num', text: number }));
      else badgeEl.textContent = number;
    } else if (value?.dot) {
      badgeEl.classList.add('is-dot', `is-${value.tone}`);
    }
    if (previous && value && previous.count !== value.count && showCount) {
      badgeEl.classList.add('is-pop');
      setTimeout(() => badgeEl.classList.remove('is-pop'), 200);
    }
    const accessible = showCount || value?.dot ? s('badgeCount', { title: label.textContent, label: value.label || (showCount ? fmt.num(count) : '') }) : '';
    if (accessible) row.setAttribute('aria-label', accessible); else row.removeAttribute('aria-label');
  }

  async function badgeModule(item) {
    if (state.badgeModules.has(item.id)) return state.badgeModules.get(item.id);
    const promise = import(new URL(item.badge, import.meta.url).href).then((m) => (m?.default && typeof m.default.compute === 'function' ? m.default : null), () => null);
    state.badgeModules.set(item.id, promise);
    return promise;
  }

  // Settings › Desktop notification kinds (ExtrasState from native `extras.get`, kept current by hs:extras-changed).
  // Before the native side has the op (or outside the app) every kind counts as off, so nothing runs while hidden.
  function notifyKindOn(kind) {
    const value = state.extras?.settings?.notifications?.[kind];
    return value === true && state.extras?.runtime?.lifetime?.webViewLoaded !== false;
  }
  async function loadExtrasState() {
    try {
      if (globalThis.HSNative && typeof globalThis.HSNative.call === 'function') {
        const next = await globalThis.HSNative.call('extras.get', {});
        if (next && typeof next === 'object') state.extras = next;
      }
    } catch { /* the op arrives with N1/N2; until then every kind is off */ }
  }
  globalThis.addEventListener?.('hs:extras-changed', (event) => {
    const next = event?.detail?.state;
    if (next && typeof next === 'object') state.extras = next;
  });

  async function runBadge(item, { hidden = false } = {}) {
    const mod = await badgeModule(item);
    if (!mod) return;
    if (document.visibilityState === 'hidden' && !(hidden && badgeWatchOf(mod) && notifyKindOn(badgeWatchOf(mod).kind))) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const result = await mod.compute({ api: hermes, profiles: hermes.profiles(), signal: controller.signal, readOnly: hermes.readOnly, hidden: document.visibilityState === 'hidden' });
      setBadge(item.id, result);
    } catch (error) {
      if (error?.name !== 'AbortError') console.debug(`Capiz: badge ${item.id} failed`, error?.kind || error?.message);
    } finally {
      clearTimeout(timer);
    }
  }

  function scheduleBadges() {
    if (state.badgeStarted) return;
    state.badgeStarted = true;
    setTimeout(async () => {
      await loadExtrasState();
      const entries = [];
      for (const item of NAV_ITEMS.filter((entry) => entry.badge)) {
        const mod = await badgeModule(item);
        if (!mod) continue;
        entries.push({ id: item.id, mod, item });
        void runBadge(item);
      }
      // Visible: every module on its interval. Hidden: only watchWhileHidden modules whose kind is on (EXTRAS §E4.6).
      state.badgeScheduler = createBadgeScheduler({
        items: entries,
        isHidden: () => document.visibilityState === 'hidden',
        kindOn: notifyKindOn,
        run: (entry, { hidden }) => void runBadge(entry.item, { hidden }),
      });
      state.badgeScheduler.start();
      for (const entry of entries) {
        let debounce = 0;
        for (const type of Array.isArray(entry.mod.events) ? entry.mod.events : []) {
          hermes.on(type, () => {
            clearTimeout(debounce);
            debounce = setTimeout(() => state.badgeScheduler?.trigger(entry.id), 1500);
          });
        }
      }
      // A window that was hidden when a round fell due (or at boot) refreshes its badges as soon as it is visible
      // again, not up to 120 s later (integ-runtime).
      let visibleDebounce = 0;
      kit.onWindowVisible(() => {
        clearTimeout(visibleDebounce);
        visibleDebounce = setTimeout(() => {
          for (const item of NAV_ITEMS.filter((entry) => entry.badge)) void runBadge(item);
        }, 400);
      });
    }, 8000);
  }

  // ---------- prompt-pending banner (DESIGN §2.6) ----------
  function renderBanner() {
    const banner = state.banner;
    if (!banner) { renderSections(); return; }
    const pageOpen = core.current().page !== 'chat';
    const show = pageOpen && state.prompt.total > 0;
    const wasHidden = banner.hidden;
    if (!show) {
      banner.hidden = true;
      renderSections();
      return;
    }
    const title = String(state.prompt.title || '').trim();
    const text = state.prompt.total > 1 ? s('promptWaitingMany', { count: state.prompt.total }) : (title ? s('promptWaiting', { title }) : s('promptWaitingUntitled'));
    const iconEl = kit.h('span', { class: 'hs-prompt-banner-icon' }, kit.icon('warning', { size: 15 }));
    const open = kit.button({ label: s('openChat'), kind: 'secondary', size: 'small', onClick: () => {
      const sessionId = state.prompt.sessionId;
      void core.go('chat');
      const current = (() => { try { return String(globalThis.__hsApp?.getState?.()?.sessionId || ''); } catch { return ''; } })();
      if (sessionId && current && sessionId !== current) {
        if (typeof globalThis.__hsApp?.openSession === 'function') globalThis.__hsApp.openSession(sessionId, {});
        else globalThis.Capiz?.command?.('open-session', { sessionId });
      }
    } });
    banner.replaceChildren(iconEl, kit.h('span', { class: 'hs-prompt-banner-text', text }), open.el);
    banner.hidden = false;
    if (wasHidden) banner.setAttribute('aria-live', 'assertive');
    renderSections();
  }

  globalThis.addEventListener('hs:prompt-pending', (event) => {
    state.promptEventSeen = true;
    const detail = event?.detail || {};
    state.prompt = { total: Math.max(0, Number(detail.total) || 0), sessionId: String(detail.sessionId || ''), title: String(detail.title || '') };
    renderBanner();
  });

  function watchPromptCard() {
    const card = byId('agentPromptCard');
    if (!card) return;
    const sync = () => {
      if (state.promptEventSeen) return;
      const open = !card.hidden && card.childElementCount > 0;
      let title = '';
      let sessionId = '';
      try { const appState = globalThis.__hsApp?.getState?.() || {}; title = String(appState.sessionTitle || ''); sessionId = String(appState.sessionId || ''); } catch { /* ignore */ }
      state.prompt = { total: open ? 1 : 0, sessionId, title };
      renderBanner();
    };
    new MutationObserver(sync).observe(card, { attributes: true, attributeFilter: ['hidden'], childList: true });
    sync();
  }

  hermes.onStatus((status) => {
    if (status !== 'ready' || state.hermesThere) return;
    state.hermesThere = true;
    renderSections();
  });
  globalThis.addEventListener('hs:run-state', (event) => {
    state.runBusy = Boolean(event?.detail?.busy);
    renderSections();
  });

  // ---------- returning to chat (DESIGN §2.6) ----------
  document.addEventListener('click', (event) => {
    if (core.current().page === 'chat') return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('#sessionMenuList .session-option, #hsNewChatButton')) void core.go('chat');
  }, true);
  // preload.js hands a command that arrived before any handler (a notification click at launch) to the FIRST handler
  // that registers. These three belong to chat-core, so the shell listens only once chat-core's own handlers exist
  // (they are installed together with window.__hsApp); otherwise it could take a held open-session from the chat.
  const listenForChatCommands = () => {
    for (const name of ['new-chat', 'open-session', 'focus-composer']) {
      try { globalThis.Capiz?.on?.(name, () => { if (core.current().page !== 'chat') void core.go('chat'); }); } catch { /* ignore */ }
    }
  };
  if (globalThis.__hsApp) listenForChatCommands();
  else {
    let tries = 0;
    const wait = setInterval(() => {
      tries += 1;
      if (globalThis.__hsApp || tries > 600) {
        clearInterval(wait);
        listenForChatCommands();
      }
    }, 100);
  }
  (function watchBotDeck() {
    const deck = byId('botModePanel');
    if (!deck) return;
    // Only a real visible → hidden change counts as "the deck just closed". Chat code also writes `hidden = true`
    // on a deck that is already hidden (e.g. renderBotModeRoster with Bot Mode off); counting those no-op writes
    // sent the user from a page back to chat when an hs:session-changed (auto-title) followed within 800 ms.
    new MutationObserver((records) => {
      if (!deck.hidden) return;
      if (records.some((record) => record.oldValue === null)) state.botDeckClosedAt = Date.now();
    }).observe(deck, { attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
    globalThis.addEventListener('hs:session-changed', () => {
      if (core.current().page === 'chat') return;
      if (!deck.hidden || Date.now() - state.botDeckClosedAt < 800) void core.go('chat');
    });
  })();

  // ---------- commands and keys ----------
  try {
    // open-page {page, tab?, params?, profile?}: the Go menu, and a notification click (NOTIFY CONTRACT: native sends
    // open-page with the page, params and agent the notice named). Open sheets close first (as Cancel), as for
    // open-session; the agent travels as params.profile.
    // One wish at a time, whether for a page or a section: the last one asked for counts.
    const openSoon = createDeferredOpen({ go: (open) => open(), canOpen });
    globalThis.Capiz?.on?.('open-page', (payload = {}) => {
      const target = String(payload?.page || 'chat');
      const params = payload?.params && typeof payload.params === 'object' && !Array.isArray(payload.params) ? { ...payload.params } : {};
      const profile = typeof payload?.profile === 'string' ? payload.profile.trim() : '';
      if (profile && params.profile === undefined) params.profile = profile;
      try { kit.dismissSheets(); } catch { /* none open */ }
      void openSoon(() => core.go(target, { tab: payload?.tab ?? null, params, reason: 'command' }));
    });
    // open-section {section}: the switch in the title bar and the Go menu, as a click on the label.
    globalThis.Capiz?.on?.('open-section', (payload = {}) => {
      if (!SECTIONS.some((section) => section.id === payload?.section)) return;
      try { kit.dismissSheets(); } catch { /* none open */ }
      void openSoon(() => goSection(payload.section));
    });
    // new-in-section: ⌘N, the toolbar's pencil and the File menu. Chat and Code have their own New in the sidebar.
    globalThis.Capiz?.on?.('new-in-section', async () => {
      if (state.section === 'hermes') { globalThis.Capiz.command('new-chat', {}); return; }
      if (isFootPage(core.current().page)) await core.go(pageOf(state.section), { reason: 'nav' }); // it brings its list back
      byId('hsPageTopSlot')?.querySelector('.hs-side-new')?.click();
    });
    globalThis.Capiz?.on?.('page-back', () => { void core.back(); });
    globalThis.Capiz?.on?.('page-refresh', () => { void refreshCurrent('command'); });
  } catch { /* outside the app */ }

  document.addEventListener('keydown', (event) => {
    if (!event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const pageOpen = core.current().page !== 'chat';
    if (!event.shiftKey && /^[1-9]$/.test(event.key)) {
      const item = NAV_ITEMS.find((entry) => entry.shortcut === Number(event.key));
      if (!item) return;
      event.preventDefault();
      // As the Go menu does it, so an open sheet or Settings closes too.
      if (item.group === 'section') globalThis.Capiz?.command?.('open-section', { section: sectionOf(item.id) });
      else globalThis.Capiz?.command?.('open-page', { page: item.id });
    } else if (!event.shiftKey && event.key === '[' && (pageOpen || core.history().length)) {
      event.preventDefault();
      void core.back();
    } else if (!event.shiftKey && (event.key === 'r' || event.key === 'R') && pageOpen) {
      event.preventDefault();
      void refreshCurrent('keyboard');
    } else if (!event.shiftKey && (event.key === 'f' || event.key === 'F') && pageOpen) {
      const mounted = state.mounted.get(core.current().page);
      const search = mounted?.container.querySelector('.hs-k-search-input:not(:disabled)');
      if (search) {
        event.preventDefault();
        search.focus();
        try { search.select(); } catch { /* ignore */ }
      }
    }
  });

  globalThis.addEventListener('hs:profile-changed', () => {
    const current = core.current();
    if (current.page !== 'chat') updateTitle(current.page);
  });
  // rev-web-2: when the agents Hermes serves change, a page's own scope (the profile-or-all pages: Routines, Inbox,
  // Library) that names an agent Hermes no longer serves moves to its new name or the chat's agent ('all' stays);
  // the shared scope is moved by api.mjs on the same event. The pages reload through their normal onChange.
  // fix2 (recheck-2): this also runs for agents made, renamed or deleted outside Capiz (api.mjs asks identify again on
  // window focus, every 120 s while visible and after a scope error), and each mounted page that holds data per agent
  // is told which agents went away (`PageHandle.forgetAgents(names)`, optional) so it never shows them as current.
  globalThis.addEventListener('hs:gateway-rediscovered', (event) => {
    if (!event?.detail?.profilesChanged) return;
    const removed = Array.isArray(event.detail.removed) ? event.detail.removed.filter(Boolean) : [];
    const added = Array.isArray(event.detail.added) ? event.detail.added.filter(Boolean) : [];
    for (const [id, mounted] of state.mounted) {
      const pageScope = mounted?.ctx?.scope;
      if (pageScope && pageScope.mode === 'profile-or-all') {
        const value = pageScope.get();
        const next = hermes.servedScopeFor(value);
        if (next && next !== value) pageScope.set(next);
      }
      if (removed.length && typeof mounted?.handle?.forgetAgents === 'function') {
        try { mounted.handle.forgetAgents(removed); } catch (error) { console.warn(`Capiz: ${id}.forgetAgents failed`, error); }
      }
      // recheck3-2: agents that appeared (made, or renamed outside Capiz) load at once on the pages that hold data
      // per agent, instead of at the next poll (Routines 20 s, Inbox 60 s), so 'All agents' never lists fewer items.
      if (added.length && typeof mounted?.handle?.forgetAgents === 'function' && typeof mounted?.handle?.refresh === 'function') {
        Promise.resolve().then(() => mounted.handle.refresh({ reason: 'agents' }))
          .catch((error) => console.warn(`Capiz: ${id}.refresh after new agents failed`, error));
      }
    }
  });
  // preload.js forwards every hs:session-changed to window.setTitle (the chat's title). While a page is open the
  // window keeps the page's title: this listener runs after preload's (registered at document start) and re-applies it.
  globalThis.addEventListener('hs:session-changed', () => {
    const current = core.current();
    if (current.page !== 'chat') setTimeout(() => { if (core.current().page === current.page) updateTitle(current.page); }, 0);
  });

  // ---------- harness (BUILD-PLAN §4.9) ----------
  async function appearance({ theme, mode } = {}) {
    const waitAppearance = () => new Promise((resolve) => {
      const done = () => { globalThis.removeEventListener('hs:appearance', done); clearTimeout(timer); setTimeout(resolve, 120); };
      const timer = setTimeout(done, 900);
      globalThis.addEventListener('hs:appearance', done);
    });
    if (theme) {
      const card = document.querySelector(`#themeGrid [data-theme="${CSS.escape(String(theme))}"]`);
      if (card) { const wait = waitAppearance(); card.click(); await wait; }
    }
    if (mode) {
      const button = document.querySelector(`[data-color-mode="${CSS.escape(String(mode))}"]`);
      if (button) { const wait = waitAppearance(); button.click(); await wait; }
    }
    return { theme: root.dataset.hermesTheme || '', mode: root.dataset.hermesEffectiveMode || root.dataset.hermesMode || '' };
  }

  const harness = {
    async go(page, { tab, params } = {}) {
      return core.go(String(page || 'chat'), { tab: tab ?? null, params: params || {}, reason: 'harness' });
    },
    back: () => core.back(),
    current: () => core.current(),
    pages() {
      return [...NAV_ITEMS, ...(devPagesEnabled() ? DEV_PAGES : [])].map((item) => {
        const mounted = state.mounted.get(item.id);
        const mod = mounted?.loaded?.mod;
        return {
          id: item.id,
          title: pageTitle(item.id),
          tabs: (mod?.page?.tabs || []).map((tab) => tab.id),
          place: item.group === 'foot' ? 'foot' : item.group ? (state.shown.has(item.id) ? 'list' : 'more') : 'dev',
          built: item.builtin ? true : (mounted ? !mounted.loaded.placeholder : null),
        };
      });
    },
    async ready(page = core.current().page) {
      const mounted = state.mounted.get(page);
      return settleReady(mounted?.handle?.ready);
    },
    state(page = core.current().page) {
      const mounted = state.mounted.get(page);
      let debug = {};
      try { debug = mounted?.handle?.debugState?.() || {}; } catch (error) { debug = { errors: [String(error?.message || error)] }; }
      return { page, mounted: Boolean(mounted), placeholder: Boolean(mounted?.loaded?.placeholder), ...debug, readOnly: hermes.readOnly, readOnlyTier: hermes.readOnlyTier, apiStatus: hermes.status() };
    },
    // scope(name?, {page}?): read or set the shared agent scope; with {page} the scope of that page instead (a
    // 'profile-or-all' page keeps its own scope, which also allows 'all'; w3check hook 3). Mount the page first.
    scope(name, { page } = {}) {
      if (page) {
        const mounted = state.mounted.get(String(page));
        const scope = mounted?.ctx?.scope;
        if (!scope) return null;
        if (name !== undefined && name !== null) scope.set(String(name));
        return scope.get();
      }
      if (name !== undefined && name !== null) hermes.scope.set(String(name));
      return hermes.scope.get();
    },
    badges() {
      return Object.fromEntries([...state.badges].map(([id, value]) => [id, { count: value.count, tone: value.tone, dot: value.dot }]));
    },
    appearance,
    reduceMotion(on) { state.motionOverride = on === undefined || on === null ? null : Boolean(on); syncMirrors(); return root.classList.contains('hs-reduced-motion'); },
    reduceTransparency(on) { state.transparencyOverride = on === undefined || on === null ? null : Boolean(on); syncMirrors(); return root.classList.contains('hs-reduced-transparency'); },
    calls: () => hermes.recentCalls(),
    previewReadOnly(tier = 'A') { setReadOnlyPreview(tier); return hermes.readOnly; },
    navLayout: () => ({ panel: structuredClone(state.panel), rows: [...state.shown] }),
    setBadge: (id, data) => setBadge(String(id), data),
    contrast: (opts) => (opts?.run ? state.contrast?.run({ force: true }) : state.contrast?.last()) ?? null,
    // Stage 3: the unsaved-changes registry (DESIGN-3 §10.1) and the badge schedule while hidden (EXTRAS §E4.6).
    dirty: Object.freeze({ list: () => dirty.list(), focus: (id) => dirty.focus(id) }),
    badgeWatch: () => ({ modules: state.badgeScheduler?.snapshot() ?? [], kinds: Object.fromEntries(BADGE_WATCH_KINDS.map((kind) => [kind, notifyKindOn(kind)])) }),
    get readOnly() { return hermes.readOnly; },
  };
  Object.defineProperty(globalThis, '__hsStudio', { value: Object.freeze(harness), configurable: true, enumerable: false, writable: false });

  // ---------- toasts (DESIGN §4.14, f0fix UX-3/UX-13) ----------
  // The chat's own toast joins the kit's toast region (first slot), so chat and page toasts stack (up to 3) instead
  // of a chat notice replacing a sticky page error, and its pixel-art glyphs become Capiz line glyphs. chat-core
  // keeps driving it through showOperationToast exactly as before; only its place and look change.
  function adoptChatToast() {
    const chatToast = byId('operationToast');
    if (!chatToast) return;
    const region = kit.toastRegion();
    if (chatToast.parentElement !== region) region.prepend(chatToast);
    const swaps = [['.operation-toast-signal .icon-ok', 'check'], ['.operation-toast-signal .icon-warn', 'warning'],
      ['.operation-toast-signal .icon-error', 'error'], ['#closeOperationToastButton svg', 'close']];
    for (const [selector, name] of swaps) {
      const old = chatToast.querySelector(selector);
      if (!old || old.classList.contains('hs-line-glyph')) continue;
      const template = document.createElement('template');
      template.innerHTML = iconSVG(name, 16); // trusted: shipped glyph markup only
      const glyph = template.content.firstElementChild;
      if (!glyph) continue;
      glyph.setAttribute('class', `${old.getAttribute('class') || ''} hs-line-glyph`.trim());
      glyph.setAttribute('data-icon', name);
      old.replaceWith(glyph);
    }
    // An info glyph for information notices (class `info`): chat-core files kind 'info' under its 'ok' tone (a check
    // mark), so the read-only test's "showing the saved chat" note looked like a success. That note is marked `info`
    // here by its title; a chat-core 'info' tone would use the same glyph without this match (coordinator review).
    const signal = chatToast.querySelector('.operation-toast-signal');
    if (signal && !signal.querySelector('.icon-info')) {
      const template = document.createElement('template');
      template.innerHTML = iconSVG('info', 16); // trusted: shipped glyph markup only
      const glyph = template.content.firstElementChild;
      if (glyph) {
        glyph.setAttribute('class', 'icon-info hs-line-glyph');
        glyph.setAttribute('data-icon', 'info');
        glyph.setAttribute('aria-hidden', 'true');
        signal.append(glyph);
      }
    }
    if (!chatToast.dataset.hsInfoWatch) {
      chatToast.dataset.hsInfoWatch = '1';
      const chatText = pageStrings('chat', { readOnlyOpenTitle: 'Read-only test: showing the saved chat' });
      const markInfo = () => {
        if (chatToast.hidden || chatToast.classList.contains('info') || chatToast.classList.contains('warn') || chatToast.classList.contains('error')) return;
        const title = String(byId('operationToastTitle')?.textContent || chatToast.querySelector('strong')?.textContent || '').trim();
        if (title && title === chatText('readOnlyOpenTitle')) chatToast.classList.add('info');
      };
      new MutationObserver(markInfo).observe(chatToast, { attributes: true, attributeFilter: ['class', 'hidden'] });
      markInfo();
    }
  }

  // ---------- start ----------
  adoptChatToast();
  ensureHost();
  kit.installTruncationTips(document);
  // AA tuning of the derived tokens for whatever theme is active (contrast.mjs); re-measures on appearance changes.
  state.contrast = installContrastTuner({ doc: document, host: () => state.host || ensureHost(), nav: () => byId('hsNav') });
  void cssReady.then(() => state.contrast.run({ force: true }));
  installChatLook({ call: (command, payload) => globalThis.HSNative.call(command, payload) });
  void mountNav().then(() => {
    state.contrast.run({ force: true });
    watchPromptCard();
    if (appReady()) scheduleBadges();
  });
  onLocaleChange(() => {
    for (const [id, { label }] of state.rows) { label.textContent = pageTitle(id); renderBadge(id); }
    for (const [id, { label }] of state.groups) label.textContent = groupTitle(id);
    for (const { text, page } of state.sections.values()) text.textContent = pageTitle(page);
    renderHolders();
    state.drawModels();
    document.querySelector('#hsPhoneButton .hs-side-label')?.replaceChildren(s('phoneRow'));
    for (const mounted of state.mounted.values()) mounted.projects?.texts?.();
    renderBanner();
  });

  return routerApi;
}

function loadStylesheet(href) {
  if (typeof document === 'undefined') return Promise.resolve(false);
  const existing = [...document.querySelectorAll('link[rel="stylesheet"]')].find((link) => link.href === href);
  if (existing) return existing.sheet ? Promise.resolve(true) : new Promise((resolve) => { existing.addEventListener('load', () => resolve(true), { once: true }); existing.addEventListener('error', () => resolve(false), { once: true }); setTimeout(() => resolve(false), 3000); });
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    const timer = setTimeout(() => resolve(false), 3000);
    link.addEventListener('load', () => { clearTimeout(timer); resolve(true); }, { once: true });
    link.addEventListener('error', () => { clearTimeout(timer); link.remove(); resolve(false); }, { once: true });
    document.head.append(link);
  });
}
