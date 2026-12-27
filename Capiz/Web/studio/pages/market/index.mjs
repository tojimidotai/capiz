// Capiz › Hermes Market (BUILD-PLAN §7 P-market, DESIGN §6.1). Two tabs: Discover (the curated catalog as
// cards, a detail inspector and the install flow) and Installed (the agent's plugins: switches, settings, updates,
// removal). Agent-scoped: every call carries the page scope's profile; switching agents swaps both lists.
// Deep links: router.go('market', { tab: 'installed', params: { select: 'kanban' } }) (Kanban's "Turn on in Hermes
// Market"), router.go('market', { params: { id: '<catalog name>' } }) (a Discover detail).

import { createMarketData } from './data.mjs';
import { createDiscover } from './discover.mjs';
import { createInstalled } from './installed.mjs';
import { createFlows } from './install-flow.mjs';
import { catalogDetail } from './detail.mjs';
import { summarize } from './catalog-model.mjs';
import { canUpdate } from './flow-model.mjs';

export const page = Object.freeze({
  id: 'market',
  title: 'Hermes Market',
  icon: 'market',
  scope: 'profile',
  tabs: Object.freeze([
    Object.freeze({ id: 'discover', title: 'Discover' }),
    Object.freeze({ id: 'installed', title: 'Installed' }),
  ]),
  defaultTab: 'discover',
});

const isAbortError = (error) => Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  const data = createMarketData(ctx);
  let tab = page.defaultTab;
  let profile = ctx.scope.get();
  let visible = false;
  let stale = false;
  let detailName = null;
  const errors = [];
  const readOnlySkipped = new Set();

  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => { if (resolveReady) { resolveReady(); resolveReady = null; } };

  const tabs = () => page.tabs.map((item) => ({ id: item.id, title: t(item.id === 'discover' ? 'tabDiscover' : 'tabInstalled') }));
  const frame = kit.pageFrame({
    page: 'market',
    title: t('title'),
    subtitle: t('subtitle'),
    icon: 'market',
    scope: ctx.scope,
    tabs: tabs(),
    tab,
    onTab: (id) => { void showTab(id); ctx.noteTab?.(id); },
    overflow: () => [
      { id: 'refresh', title: t('menuRefresh') },
      { id: 'check', title: t('menuCheck'), enabled: !ctx.api.readOnly && data.outboundAllowed() },
      { separator: true },
      { id: 'skills', title: t('menuOpenSkills') },
    ],
    onOverflow: (id) => {
      if (id === 'refresh') void refresh({ reason: 'manual' });
      else if (id === 'check') { void showTab('installed'); ctx.noteTab?.('installed'); installedView.toolbar[1].click?.(); }
      else if (id === 'skills') void ctx.router.go('skills');
    },
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l2',
  });
  frame.root.classList.add('hs-market');
  root.append(frame.root);

  const inspector = kit.inspector(frame, {
    onClose: () => {
      detailName = null;
      discover.clearSelection();
      installedView.clearSelection();
    },
  });

  const flows = createFlows({
    ctx,
    data,
    onActivity: () => syncActivity(),
    openInstalled: (owner, name, opts = {}) => openInstalled(owner, name, opts),
    nameFor: (owner, row) => {
      const entries = data.catalog(owner).data?.entries || [];
      return entries.find((e) => e.name === (row?.catalogName || row?.name))?.title || '';
    },
  });

  const discover = createDiscover({
    ctx,
    data,
    onSelect: (entry) => openDetail(entry),
    onClearSelection: () => {},
  });

  const installedView = createInstalled({
    ctx,
    data,
    inspector,
    flows,
    onSelect: () => { detailName = null; },
    onShowInDiscover: (name) => { void showTab('discover').then(() => { ctx.noteTab?.('discover'); discover.select(name); }); },
    onBrowse: () => { void showTab('discover'); ctx.noteTab?.('discover'); },
  });

  frame.body.append(discover.el, installedView.el);
  installedView.el.hidden = true;

  // ---------- detail (Discover) ----------
  function openDetail(entry) {
    detailName = entry.name;
    renderDetail();
  }

  function renderDetail() {
    if (!detailName || tab !== 'discover') return;
    const entry = discover.entryByName(detailName);
    if (!entry) { inspector.close(); return; }
    const row = data.rowForEntry(profile, entry.name);
    const view = catalogDetail({
      ctx,
      entry,
      profile,
      row: entry.installed || row ? row : null,
      verdict: data.inspectFor(profile, entry.name, entry.sha),
      job: data.jobFor(profile, entry.name),
      onInstall: (item) => flows.install(item, { profile }),
      onUpdate: (installedRow, item) => flows.update(installedRow, { profile, title: item.title }),
      onOpenInstalled: (target) => openInstalled(profile, target?.key || target?.catalogName || target?.name),
    });
    const keep = inspector.isOpen() ? inspector.body?.scrollTop || 0 : 0;
    inspector.open(view.el, { title: entry.title });
    if (keep && inspector.body) inspector.body.scrollTop = keep;
  }

  async function openInstalled(owner, name, { settings = false } = {}) {
    if (owner && owner !== profile) ctx.scope.set(owner);
    await showTab('installed');
    ctx.noteTab?.('installed');
    await data.loadInstalled(profile);
    if (name) installedView.select(name, { settings });
  }

  // ---------- header ----------
  // Over the read-only state (the catalog or the installed list is an outbound read at Tier A) the tab's search and
  // filters have nothing to act on, so the toolbar hides, as on Connections (coordinator review).
  let toolbarShown = null;
  function syncToolbar(force = false) {
    const readOnlyState = (tab === 'discover' ? data.catalog(profile) : data.installed(profile)).status === 'readonly';
    const key = readOnlyState ? 'none' : tab;
    if (!force && key === toolbarShown) return;
    toolbarShown = key;
    frame.setToolbar(readOnlyState ? [] : (tab === 'discover' ? discover.toolbar : installedView.toolbar));
  }

  function syncHeader() {
    const catalog = data.catalog(profile);
    const installed = data.installed(profile);
    const parts = [t('subtitle')];
    const counts = [];
    const rows = installed.data;
    if (rows) {
      counts.push(t('subtitleInstalled', { count: rows.length, agent: profile }));
      const updates = rows.filter(canUpdate).length;
      if (updates) counts.push(t('subtitleUpdates', { count: updates }));
      frame.setTabCount('installed', rows.length);
      ctx.badge.set({ count: updates || null, tone: 'neutral', dot: false, label: updates ? t('badgeUpdates', { count: updates }) : '' });
    } else if (catalog.data) {
      const s = summarize(catalog.data);
      if (s.installed) counts.push(t('subtitleInstalled', { count: s.installed, agent: profile }));
      if (s.updates) counts.push(t('subtitleUpdates', { count: s.updates }));
      frame.setTabCount('installed', null);
    } else {
      frame.setTabCount('installed', null);
    }
    frame.setSubtitle(counts.length ? `${parts[0]} ${counts.join(' · ')}` : parts[0]);
    const loading = catalog.status === 'loading' || catalog.status === 'refreshing' || installed.status === 'refreshing';
    const loadedAt = Math.max(catalog.loadedAt || 0, installed.loadedAt || 0);
    frame.setFreshness(loading && loadedAt ? 'updating' : (loadedAt ? new Date(loadedAt) : null));
  }

  function syncActivity() {
    const running = data.runningJobs();
    const installs = running.filter((job) => job.kind === 'install').length;
    const checking = running.filter((job) => job.kind === 'install' && job.step === 'inspecting').length;
    const label = checking === running.length ? t('activityChecking', { count: running.length })
      : installs ? t('activityLabel', { count: running.length }) : t('activityUpdating', { count: running.length });
    frame.setActivity(running.length, () => flows.reopen(), label);
  }

  // ---------- data changes ----------
  data.on((kind, who, detail) => {
    if (who && who !== profile) return;
    if (kind === 'entry' || kind === 'jobs' || kind === 'inspect') {
      // One plugin changed (installed, removed, a job moved on): redraw its card and, if open, its detail.
      if (detail?.name) discover.updateCard(detail.name);
      if (detailName && (!detail?.name || detail.name === detailName)) renderDetail();
      syncActivity();
      syncHeader();
      return;
    }
    if (kind === 'catalog') {
      if (tab === 'discover') discover.render();
      else if (data.catalog(profile).data && data.installed(profile).data) installedView.render(); // catalog titles and images
      if (detailName) renderDetail();
      if (data.catalog(profile).status === 'readonly') readOnlySkipped.add('GET /api/dashboard/plugins/catalog');
      if (data.catalog(profile).status === 'ready' || data.catalog(profile).status === 'error' || data.catalog(profile).status === 'readonly') {
        if (tab === 'discover') markReady();
      }
      noteError('catalog', data.catalog(profile).error);
    } else if (kind === 'installed') {
      if (tab === 'installed') installedView.render();
      if (detailName) renderDetail();
      if (data.installed(profile).status === 'readonly') readOnlySkipped.add('plugins.manage:list');
      if (['ready', 'error', 'readonly'].includes(data.installed(profile).status) && tab === 'installed') markReady();
      noteError('list', data.installed(profile).error);
    } else if (kind === 'auto') {
      installedView.renderAuto();
    }
    syncToolbar();
    syncHeader();
  });

  function noteError(where, error) {
    const index = errors.findIndex((item) => item.where === where);
    if (index >= 0) errors.splice(index, 1);
    if (error && !isAbortError(error)) errors.push({ where, kind: error.kind || 'server', message: String(error.message || '').slice(0, 200) });
  }

  // ---------- tabs and scope ----------
  async function showTab(id) {
    const next = page.tabs.some((item) => item.id === id) ? id : page.defaultTab;
    const changed = next !== tab;
    tab = next;
    frame.setTab(tab);
    discover.el.hidden = tab !== 'discover';
    installedView.el.hidden = tab !== 'installed';
    const pane = tab === 'discover' ? discover.el : installedView.el;
    if (changed) {
      pane.classList.remove('is-entering');
      void pane.offsetWidth;
      pane.classList.add('is-entering');
      if (inspector.isOpen()) inspector.close();
    }
    frame.setLayout(tab === 'discover' ? 'l2' : 'l1');
    syncToolbar(true);
    if (tab === 'discover') {
      const loading = discover.activate(profile);
      // Installed rows tell Discover which agent row matches a card (Update / Open in Installed).
      if (data.outboundAllowed() && data.installed(profile).status === 'idle') void data.loadInstalled(profile);
      void data.loadAuto(profile);
      await loading;
    } else {
      await installedView.activate(profile);
      if (data.outboundAllowed() && data.catalog(profile).status === 'idle') void data.loadCatalog(profile);
    }
    syncHeader();
    const status = tab === 'discover' ? data.catalog(profile).status : data.installed(profile).status;
    if (['ready', 'error', 'readonly'].includes(status)) markReady();
  }

  const offScope = ctx.scope.onChange((next) => {
    if (!next || next === profile) return;
    profile = next;
    detailName = null;
    if (inspector.isOpen()) inspector.close();
    if (visible) void showTab(tab);
    else stale = true;
    syncHeader();
  });

  async function refresh() {
    const loads = [data.loadCatalog(profile, { force: true }), data.loadInstalled(profile, { force: true }), data.loadAuto(profile, { force: true })];
    await Promise.allSettled(loads);
    syncHeader();
  }

  // ⌘F: the shell focuses the visible search field (only the current tab's toolbar is in the DOM).

  return {
    async show({ tab: resolved, requestedTab = null, params = {}, reason } = {}) {
      visible = true;
      if (stale) { stale = false; }
      // rev-web-5 (HOOKS S2.5): a deep link that names no tab picks it from its params — select → Installed,
      // id → Discover — before the shell's resolved tab (the current or last one).
      const target = requestedTab || (params.select ? 'installed' : params.id ? 'discover' : resolved || tab);
      await showTab(target);
      if (target !== resolved) ctx.noteTab?.(tab);
      if (params.select) {
        await data.loadInstalled(profile);
        installedView.select(String(params.select), { settings: params.settings === true || params.settings === 'true' });
      } else if (params.id && target === 'discover') {
        await data.loadCatalog(profile);
        discover.select(String(params.id));
      }
      void reason;
    },
    hide() {
      visible = false;
    },
    refresh,
    ready,
    debugState() {
      const catalog = data.catalog(profile);
      const installed = data.installed(profile);
      return {
        profile,
        tab,
        loaded: tab === 'discover' ? catalog.status === 'ready' : installed.status === 'ready',
        status: { catalog: catalog.status, installed: installed.status, auto: data.auto(profile).status },
        counts: { ...discover.counts(), ...installedView.counts() },
        selected: tab === 'discover' ? discover.selected() : installedView.selected(),
        filters: discover.filters(),
        jobs: flows.debug(),
        restartPending: installedView.restartPending(),
        autoUpdate: data.auto(profile).data,
        errors: [...errors],
        readOnlySkipped: [...readOnlySkipped],
      };
    },
    unmount() {
      offScope?.();
      flows.closeAll();
      discover.dispose();
      installedView.dispose();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
