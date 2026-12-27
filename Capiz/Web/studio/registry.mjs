// Capiz: the page registry (BUILD-PLAN §4.2, DESIGN §2.2) and what the sidebar shows of it (PANEL-PLAN.md).
// Order = the order in the sidebar. `group`: a section with its own label in the switch, 'work' or 'setup' for the
// pages of Hermes, 'all' for the page that lists those, 'foot' for a row at the foot of every section. `shortcut` is the number with ⌘.
// `module` and `badge` are resolved relative to this file (Web/studio/).

export const NAV_ITEMS = Object.freeze([
  { id: 'chat', title: 'Agents', icon: 'chats', group: 'section', shortcut: 1, builtin: true },
  { id: 'local-chat', title: 'Chat', icon: 'local-chat', group: 'section', shortcut: 2, module: './pages/local-chat/index.mjs' },
  { id: 'code', title: 'Code', icon: 'code', group: 'section', shortcut: 3, module: './pages/code/index.mjs' },
  { id: 'inbox', title: 'Inbox', icon: 'inbox', group: 'work', shortcut: 4, module: './pages/inbox/index.mjs', badge: './pages/inbox/badge.mjs' },
  { id: 'routines', title: 'Routines', icon: 'routines', group: 'work', shortcut: 5, module: './pages/routines/index.mjs', badge: './pages/routines/badge.mjs' },
  { id: 'agents', title: 'Team', icon: 'agents', group: 'work', shortcut: 6, module: './pages/agents/index.mjs' },
  { id: 'kanban', title: 'Kanban', icon: 'kanban', group: 'work', shortcut: 7, module: './pages/kanban/index.mjs', badge: './pages/kanban/badge.mjs' },
  { id: 'library', title: 'Library', icon: 'library', group: 'work', shortcut: 8, module: './pages/library/index.mjs' },
  { id: 'connections', title: 'Connections', icon: 'connections', group: 'setup', module: './pages/connections/index.mjs', badge: './pages/connections/badge.mjs' },
  { id: 'skills', title: 'Skills', icon: 'skills', group: 'setup', module: './pages/skills/index.mjs' },
  { id: 'tools', title: 'Tools', icon: 'tools', group: 'setup', module: './pages/tools/index.mjs' },
  { id: 'memory', title: 'Memory', icon: 'memory', group: 'setup', module: './pages/memory/index.mjs' },
  { id: 'market', title: 'Hermes Market', icon: 'market', group: 'setup', module: './pages/market/index.mjs' },
  { id: 'local-models', title: 'Models for Hermes', icon: 'local-models', group: 'setup', module: './pages/local-models/index.mjs' },
  { id: 'system', title: 'System', icon: 'system', group: 'setup', module: './pages/system/index.mjs', badge: './pages/system/badge.mjs' },
  { id: 'pages', title: 'All pages', icon: 'grid', group: 'all', shortcut: 9, module: './pages/pages/index.mjs' },
  { id: 'models', title: 'Models', icon: 'cpu', group: 'foot', module: './pages/models/index.mjs' },
].map((item) => Object.freeze(item)));

/** The three sections of the switch and the page that stands for each: `hermes` (Agents) is the conversation with Hermes. */
export const SECTIONS = Object.freeze([
  { id: 'hermes', page: 'chat' }, { id: 'chat', page: 'local-chat' }, { id: 'code', page: 'code' },
].map((section) => Object.freeze(section)));

/** A page of the foot (Models) belongs to no section: it lies over the one from where it was opened. */
export const isFootPage = (pageId) => NAV_ITEMS.some((item) => item.id === pageId && item.group === 'foot');

/** The section a page belongs to. Everything that isn't Chat or Code is Hermes's; for a page of the foot it is `open`, the section it lies over. */
export function sectionOf(pageId, open = 'hermes') {
  return isFootPage(pageId) ? open : SECTIONS.find((section) => section.page === pageId)?.id || 'hermes';
}

/** The pages of Hermes: the sidebar shows the pinned ones, or all of them. */
export const PANEL_PAGES = Object.freeze(NAV_ITEMS.filter((item) => item.group === 'work' || item.group === 'setup'));

// Developer pages: reachable through router.go / __hsStudio.go only, never in the nav.
export const DEV_PAGES = Object.freeze([
  Object.freeze({ id: '_kit', title: 'Component gallery', icon: 'spark', module: './pages/_kit/index.mjs' }),
  Object.freeze({ id: '_host', title: 'Tab host', icon: 'puzzle', module: './pages/_host/index.mjs' }),
]);

export const PLACEHOLDER_MODULE = './pages/_placeholder/index.mjs';

/** Dev pages resolve only in dev builds (CAPIZ_DEV=1 → __HS_BOOT.dev) and outside the app (node tests). */
export function devPagesEnabled() {
  const boot = globalThis.__HS_BOOT;
  return !boot || typeof boot !== 'object' ? true : boot.dev === true;
}

/** The registry entry for a page id (nav item or dev page), or null. */
export function pageEntry(id) {
  const key = String(id || '');
  return NAV_ITEMS.find((item) => item.id === key) || (devPagesEnabled() ? DEV_PAGES.find((item) => item.id === key) : null) || null;
}

/** What the sidebar shows at first: three pages, and All pages for the others. */
export function defaultPanel() {
  return { all: false, pins: ['inbox', 'routines', 'agents'], folded: [] };
}

/** A valid state out of a stored or changed one: known ids, each once, in the order of the sidebar. */
export function normalisePanel(value) {
  if (!value || typeof value !== 'object') return defaultPanel();
  const pins = Array.isArray(value.pins) ? PANEL_PAGES.map((item) => item.id).filter((id) => value.pins.includes(id)) : defaultPanel().pins;
  const folded = Array.isArray(value.folded) ? ['work', 'setup'].filter((id) => value.folded.includes(id)) : [];
  return { all: value.all === true, pins, folded };
}

/** The rows above All pages, which is always the last one: { short: [items] }, or { groups: [{ id, items, folded }] } with everything shown. */
export function panelRows(panel) {
  const { all, pins, folded } = normalisePanel(panel);
  if (!all) return { short: PANEL_PAGES.filter((item) => pins.includes(item.id)) };
  return { groups: ['work', 'setup'].map((id) => ({ id, items: PANEL_PAGES.filter((item) => item.group === id), folded: folded.includes(id) })) };
}
