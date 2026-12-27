// Capiz: the Connections page (DESIGN §6.2, BUILD-PLAN §7 P-conn). One frame with four tabs: Apps
// (apps.mjs), MCP servers (./mcp/mcp.mjs, built by P-mcp and loaded lazily; a calm placeholder shows until it exists),
// Messaging (messaging.mjs) and Pairing (pairing.mjs). The page scope is one agent (shared with the other pages).
//
// Tab modules get a live context: the page ctx (through its prototype, so `signal`, `readOnly` and `readOnlyTier`
// stay current across hide/show), plus `frame` (the FrameHandle), `inspector` (one shared kit.inspector, closed on a
// tab switch; open(node, { title, actions, onClose })) and `host` (restart, confirmRestart, waitForReturn,
// platformNames, refreshBadge). Before a tab's show() the parent clears the toolbar, the primary button and the
// subtitle; each tab sets its own in show().

import { mountApps } from './apps.mjs';
import { mountMessaging, restartHermes, confirmRestart, waitForReturn } from './messaging.mjs';
import { mountPairing, pendingTotal } from './pairing.mjs';

export const page = Object.freeze({
  id: 'connections',
  title: 'Connections',
  icon: 'connections',
  scope: 'profile',
  tabs: Object.freeze([
    { id: 'apps', title: 'Apps' },
    { id: 'mcp', title: 'MCP servers' },
    { id: 'messaging', title: 'Messaging' },
    { id: 'pairing', title: 'Pairing' },
  ]),
  defaultTab: 'apps',
});

const TAB_IDS = page.tabs.map((tab) => tab.id);

export async function mount(root, ctx) {
  const { kit, api, t } = ctx;
  let current = null;
  let visible = false;
  let offlineClose = null;

  const tabTitles = { apps: t('tabApps'), mcp: t('tabMcp'), messaging: t('tabMessaging'), pairing: t('tabPairing') };
  const frame = kit.pageFrame({
    page: 'connections',
    title: t('title'),
    subtitle: t('subtitle'),
    icon: 'connections',
    scope: ctx.scope,
    tabs: TAB_IDS.map((id) => ({ id, title: tabTitles[id] })),
    tab: page.defaultTab,
    onTab: (id) => { void showTab(id); ctx.noteTab?.(id); },
    overflow: () => [
      { id: 'refresh', title: t('menuRefresh') },
      { separator: true },
      { id: 'restart', title: t('menuRestart'), enabled: !ctx.readOnly },
    ],
    onOverflow: (id) => {
      if (id === 'refresh') void refresh();
      else if (id === 'restart') void host.restart();
    },
    onRefresh: () => { void refresh(); },
  });
  root.append(frame.root);

  // One inspector for every tab (a second kit.inspector on the same slot would fight over it).
  let inspectorOnClose = null;
  const realInspector = kit.inspector(frame, { onClose: () => { const fn = inspectorOnClose; inspectorOnClose = null; fn?.(); } });
  const inspector = {
    open(node, { title = '', actions = [], onClose = null } = {}) { inspectorOnClose = onClose; realInspector.open(node, { title, actions }); },
    close() { realInspector.close(); },
    isOpen: () => realInspector.isOpen(),
    setTitle: (text) => realInspector.setTitle(text),
    get body() { return realInspector.body; },
  };

  const handleOf = (id) => tabs?.handles?.[id] || null;
  const host = {
    restart: (opts = {}) => (handleOf('messaging')?.restart ? handleOf('messaging').restart(opts) : restartHermes(liveCtx, opts)),
    confirmRestart: (opts = {}) => (handleOf('messaging')?.confirmRestart ? handleOf('messaging').confirmRestart(opts) : confirmRestart(liveCtx, opts)),
    waitForReturn: (bootId, onStage) => waitForReturn(bootId, onStage),
    platformNames: () => handleOf('messaging')?.platformNames?.() || null,
    async refreshBadge() {
      if (ctx.readOnly) return;
      try {
        const count = await pendingTotal(api, api.profiles());
        if (count !== null) ctx.badge.set({ count, tone: 'warn', dot: false, label: count ? t('badgeLabel', { count }) : '' });
      } catch { /* the shell's own schedule tries again */ }
    },
  };

  // A context whose page fields stay live (prototype = the page ctx) for the tab modules.
  const liveCtx = Object.create(ctx, {
    frame: { value: frame, enumerable: true },
    inspector: { value: inspector, enumerable: true },
    host: { value: host, enumerable: true },
  });

  // kit.tabHost mounts the lazily loaded MCP tab with a context whose prototype is liveCtx (and loads its tab.css,
  // ./mcp.css); the tabs built here mount with liveCtx itself.
  const MCP_MODULE = new URL('./mcp/mcp.mjs', import.meta.url).href;
  const tabs = kit.tabHost({
    frame,
    ctx: liveCtx,
    tabs: [
      { id: 'apps', title: tabTitles.apps, mount: (pane) => mountApps(pane, liveCtx) },
      { id: 'mcp', title: tabTitles.mcp, load: () => import('./mcp/mcp.mjs'), url: MCP_MODULE },
      { id: 'messaging', title: tabTitles.messaging, mount: (pane) => mountMessaging(pane, liveCtx) },
      { id: 'pairing', title: tabTitles.pairing, mount: (pane) => mountPairing(pane, liveCtx) },
    ],
  });

  // The "MCP servers N" tab count from the start (DESIGN §6.2), not only once the tab was opened: one Tier A
  // mcp.servers.list for the agent in scope, on mount and on every scope change (P-mcp hook 1). Once the tab is open it
  // keeps the count current itself.
  let mcpCountSeq = 0;
  async function refreshMcpCount() {
    const seq = ++mcpCountSeq;
    const profile = ctx.scope.get();
    try {
      const mod = await import('./mcp/mcp.mjs');
      if (typeof mod?.serverCount !== 'function') return;
      const n = await mod.serverCount(api, { profile });
      if (seq !== mcpCountSeq || profile !== ctx.scope.get()) return;
      if (handleOf('mcp')?.debugState?.()?.loaded && current === 'mcp') return; // the open tab owns its count
      frame.setTabCount('mcp', n ? n : null);
    } catch { /* the count stays hidden */ }
  }
  void refreshMcpCount();
  const offScopeCount = ctx.scope.onChange(() => { void refreshMcpCount(); });

  function resetChrome() {
    inspector.close();
    frame.setToolbar([]);
    frame.setPrimary(null);
    frame.setSubtitle(t('subtitle'));
  }

  async function showTab(id, params = {}) {
    const tabId = TAB_IDS.includes(id) ? id : page.defaultTab;
    if (tabId !== current) resetChrome();
    current = tabId;
    frame.setTab(tabId);
    return tabs.show(tabId, params);
  }

  async function refresh() {
    const handle = handleOf(current);
    try { await handle?.refresh?.({ reason: 'manual' }); } catch (error) { console.warn('Capiz connections: refresh failed', error); }
  }

  const offStatus = api.onStatus((status) => {
    if (!visible) return;
    if (status === 'down' && !offlineClose) {
      offlineClose = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh(); } } });
    } else if (status === 'ready' && offlineClose) {
      offlineClose();
      offlineClose = null;
    }
  });

  return {
    async show({ tab, params = {} } = {}) {
      visible = true;
      await showTab(tab || current || page.defaultTab, params || {});
    },
    hide() {
      visible = false;
      tabs.hide();
      inspector.close();
      offlineClose?.();
      offlineClose = null;
    },
    async refresh() { await refresh(); },
    get ready() { return handleOf(current)?.ready || Promise.resolve(); },
    debugState() {
      const inner = {};
      for (const id of TAB_IDS) {
        try { const handle = handleOf(id); if (handle?.debugState) inner[id] = handle.debugState(); } catch (error) { inner[id] = { errors: [String(error?.message || error)] }; }
      }
      const mine = inner[current] || {};
      return {
        profile: ctx.scope.get(),
        tab: current,
        loaded: Boolean(mine.loaded),
        counts: mine.counts || {},
        selected: mine.selected ?? mine.openSheet ?? null,
        errors: mine.errors || [],
        readOnlySkipped: Object.values(inner).flatMap((item) => item?.readOnlySkipped || []),
        tabs: inner,
      };
    },
    unmount() {
      offStatus();
      offScopeCount?.();
      tabs.unmount();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
