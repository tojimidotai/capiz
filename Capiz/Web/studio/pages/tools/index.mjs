// Capiz › Tools (DESIGN §6.4, BUILD-PLAN §7 P-tools). One agent-scoped page:
//   list       — GET /api/tools/toolsets?profile= grouped (Work, Create, Recall, Connect, More) with Desktop's hidden names
//                left out, an optimistic switch per row (PUT /api/tools/toolsets/{name}); a switch that starts an install
//                (post_setup_started) opens the Activity sheet (tasks.mjs).
//   inspector  — providers, keys and models for one toolset (inspector.mjs).
//   cards      — Terminal (where commands run) and Computer use (cards.mjs).
// Every call names the agent explicitly (?profile=, default included; skills-tools §0.2). Never `tools.configure`, which
// writes the launch profile (skills-tools §0.3). Read-only test: Tier A reads only (toolsets, terminal backends and the
// `file` provider read); everything else shows its read-only state (BUILD-PLAN §8.2-8.3).

import { isAbort } from '../../api.mjs';
import * as model from './model.mjs';
import { createInspector } from './inspector.mjs';
import { createCards } from './cards.mjs';
import { createTasks } from './tasks.mjs';

export const page = Object.freeze({
  id: 'tools',
  title: 'Tools',
  icon: 'tools',
  scope: 'profile',
});

const STALE_MS = 5 * 60 * 1000;
const WRITE_REFETCH_MS = 500;

// Page-local glyphs (16×16, stroke = currentColor, same style as icons.mjs). Own artwork.
const ICONS = {
  'tools:browser': '<rect x="2" y="3" width="12" height="10" rx="1.75"/><path d="M2 6h12"/><circle cx="4.25" cy="4.5" r=".4" fill="currentColor" stroke="none"/><circle cx="5.75" cy="4.5" r=".4" fill="currentColor" stroke="none"/>',
  'tools:cursor': '<path d="M3.5 2.5 12 7.1l-3.6 1.1 2.2 4.1-1.6.85-2.2-4.1L4.2 11.6z"/>',
  'tools:mic': '<rect x="6" y="2" width="4" height="7.5" rx="2"/><path d="M3.75 7.75a4.25 4.25 0 0 0 8.5 0M8 12v2M6 14h4"/>',
  'tools:speaker': '<path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5z"/><path d="M10.5 5.75a3 3 0 0 1 0 4.5M12.25 4a5.5 5.5 0 0 1 0 8"/>',
  'tools:film': '<rect x="2.25" y="3.25" width="11.5" height="9.5" rx="1.5"/><path d="M5 3.25v9.5M11 3.25v9.5M2.25 6.25H5M2.25 9.75H5M11 6.25h2.75M11 9.75h2.75"/>',
  'tools:question': '<circle cx="8" cy="8" r="5.75"/><path d="M6.4 6.3a1.7 1.7 0 0 1 3.2.6c0 1.1-1.6 1.4-1.6 2.5"/><circle cx="8" cy="11.1" r=".45" fill="currentColor" stroke="none"/>',
};

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  kit.registerIcons(ICONS);

  const state = {
    visible: false,
    profile: null,
    rows: [],
    loaded: false,
    loading: null,
    again: false,
    error: null,
    at: 0,
    gen: 0,
    stale: false,
    selected: null,
    filters: { ...model.DEFAULT_FILTERS },
    skipped: new Set(),
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const rowHandles = new Map();
  let pendingWrites = 0;
  let writeTimer = 0;
  let errorBannerClose = null;

  // ---------- frame ----------
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), ariaLabel: t('searchPlaceholder'), onInput: (text) => { state.filters.search = text; render(); } });
  const filterMenu = kit.filterMenu({
    items: [{ id: 'off', title: t('filterOff') }, { id: 'setup', title: t('filterSetup') }],
    onChange: (id, on) => { state.filters[id] = on; render(); },
  });
  const frame = kit.pageFrame({
    page: 'tools',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'tools',
    scope: ctx.scope,
    toolbar: [search, filterMenu],
    overflow: () => overflowItems(),
    onOverflow: (id) => onOverflow(id),
    onRefresh: () => { void refresh(); },
    layout: 'l1',
  });
  root.append(frame.root);
  frame.root.classList.add('hs-tools');

  const listEl = h('div', { class: 'hs-tools-list' });
  const pane = h('div', { class: 'hs-tools-pane' }, listEl);
  frame.body.append(pane);

  const insp = kit.inspector(frame, { onClose: () => { state.selected = null; for (const entry of rowHandles.values()) entry.handle.setSelected(false); env.inspector?.onClosed?.(); } });

  // Header Activity chip registry (setup installs, the Computer Use grant).
  const activityItems = new Map();
  const activity = {
    set(id, label, onClick = null) { activityItems.set(id, { label, onClick }); syncActivity(); },
    clear(id) { activityItems.delete(id); syncActivity(); },
    get count() { return activityItems.size; },
  };
  function syncActivity() {
    const list = [...activityItems.values()];
    const last = list[list.length - 1];
    frame.setActivity(list.length, last?.onClick || null, last?.label || '');
  }

  const env = {
    ctx, kit, t, c: ctx.common, fmt: ctx.fmt, model, frame, insp, activity, isAbort,
    profile: () => ctx.scope.get(),
    allows: (need) => model.tierAllows(ctx.readOnly, ctx.readOnlyTier, need),
    skip(key) { state.skipped.add(key); },
    row: (name) => state.rows.find((row) => row.name === name) || null,
    rows: () => state.rows,
    isVisible: () => state.visible,
    /** GET with the page signal; a load cut by the shell re-showing the page is retried once (w1check hook 2). */
    async read(path, opts = {}) {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await ctx.api.rest(path, { ...opts, signal: ctx.signal });
        } catch (error) {
          if (isAbort(error) && attempt === 0 && state.visible) continue;
          throw error;
        }
      }
    },
    setEnabled,
    afterWrite,
    updateHeader,
    select,
  };
  env.tasks = createTasks(env);
  env.inspector = createInspector(env);
  env.cards = createCards(env);
  pane.append(env.cards.el);

  // ---------- data ----------
  function resetRows() {
    state.gen += 1;
    Object.assign(state, { rows: [], loaded: false, loading: null, again: false, error: null, at: 0 });
  }

  function loadRows({ force = false } = {}) {
    const profile = env.profile();
    if (state.profile !== profile) { resetRows(); state.profile = profile; }
    if (state.loading) {
      if (force) state.again = true;
      return state.loading;
    }
    if (state.loaded && !force) return Promise.resolve();
    const gen = ++state.gen;
    const promise = (async () => {
      let aborted = false;
      try {
        const payload = await env.read('/api/tools/toolsets', { profile });
        if (gen !== state.gen) return;
        state.rows = model.normaliseToolsets(payload);
        state.loaded = true;
        state.error = null;
        state.at = Date.now();
      } catch (error) {
        if (gen !== state.gen) return;
        if (isAbort(error)) aborted = true;
        else state.error = error;
      }
      state.loading = null;
      if (aborted) { state.stale = true; return; }
      render();
      updateHeader();
      env.inspector.onRows();
      env.cards.onRows();
      if (state.again) {
        state.again = false;
        await loadRows({ force: true });
      }
    })();
    state.loading = promise;
    return promise;
  }

  /** After this page changed something: refetch the list soon (configured flags move with keys and providers). */
  function afterWrite({ delay = WRITE_REFETCH_MS, config = false } = {}) {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      void loadRows({ force: true });
      if (config) env.inspector.reload();
    }, delay);
  }

  // ---------- writes ----------
  async function setEnabled(name, next) {
    const profile = env.profile();
    const row = env.row(name);
    pendingWrites += 1;
    try {
      const res = await ctx.api.rest(`/api/tools/toolsets/${encodeURIComponent(name)}`, { method: 'PUT', profile, body: { enabled: next } });
      if (profile === env.profile()) {
        const target = env.row(name);
        if (target) target.enabled = typeof res?.enabled === 'boolean' ? res.enabled : next;
        syncSwitch(name);
        updateHeader();
      }
      const key = res?.post_setup_started;
      if (key) env.tasks.postSetup({ key: String(key), toolset: name, label: row?.label || name, profile });
    } catch (error) {
      // Hermes' 409 here (a package-managed install) arrives as a refusal (api.mjs), so the roll-back toast says so.
      throw error;
    } finally {
      pendingWrites -= 1;
      if (!pendingWrites) afterWrite({ config: true });
    }
  }

  /** Keep the row switch and the inspector switch in step after one of them changed. */
  function syncSwitch(name) {
    const row = env.row(name);
    if (!row) return;
    const entry = rowHandles.get(name);
    if (entry && entry.sw.checked !== row.enabled) entry.sw.set(row.enabled);
    if (entry) {
      entry.handle.el.classList.toggle('is-off', !row.enabled);
      entry.handle.update({ meta: metaNode(row), ariaLabel: rowAria(row) });
    }
    env.inspector.syncRow(row);
    env.cards.onRows();
  }

  // ---------- rows ----------
  function statusBadges(row) {
    const list = [];
    const st = model.rowState(row);
    if (st === 'needs-setup') list.push(kit.badge({ text: t('badgeNeedsSetup'), tone: 'warn', title: t('needsSetupHint') }));
    else if (st === 'off-needs-setup') list.push(kit.badge({ text: t('badgeNeedsSetup'), tone: 'neutral', title: t('needsSetupOffHint') }));
    if (row.plugin) list.push(kit.badge({ text: t('badgePlugin'), tone: 'neutral', title: t('pluginHint') }));
    return list;
  }

  function metaNode(row) {
    const badges = statusBadges(row);
    return badges.length ? h('span', { class: 'hs-tools-badges' }, ...badges) : '';
  }

  function rowAria(row) {
    const parts = [row.label];
    const st = model.rowState(row);
    parts.push(row.enabled ? t('badgeOn') : t('badgeOff'));
    if (st === 'needs-setup' || st === 'off-needs-setup') parts.push(t('badgeNeedsSetup'));
    if (row.plugin) parts.push(t('badgePlugin'));
    return parts.join(', ');
  }

  function rowSubtitle(row) {
    return row.description || (row.tools.length ? row.tools.join(', ') : t('noToolsShort'));
  }

  function rowMenu(row) {
    const ro = ctx.readOnly;
    return [
      { id: 'open', title: t('menuOpen'), onSelect: () => select(row.name) },
      { separator: true },
      { id: 'toggle', title: row.enabled ? t('menuTurnOff') : t('menuTurnOn'), enabled: !ro, onSelect: () => rowHandles.get(row.name)?.sw.el.click() },
    ];
  }

  function toolRow(row) {
    const sw = kit.toggle({
      checked: row.enabled,
      label: t('switchLabel', { name: row.label, agent: env.profile() }),
      onChange: (next) => setEnabled(row.name, next),
    });
    kit.disableForReadOnly(sw);
    const handle = kit.row({
      id: row.name,
      leading: model.glyphFor(row.name),
      title: row.label,
      subtitle: rowSubtitle(row),
      meta: metaNode(row),
      accessory: sw,
      selected: state.selected === row.name,
      onOpen: () => select(row.name),
      menu: () => rowMenu(env.row(row.name) || row),
      ariaLabel: rowAria(row),
    });
    handle.el.classList.toggle('is-off', !row.enabled);
    handle.el.dataset.tool = row.name;
    rowHandles.set(row.name, { handle, sw });
    return handle;
  }

  function select(name) {
    const row = env.row(name);
    if (!row) return;
    state.selected = name;
    for (const [key, entry] of rowHandles) entry.handle.setSelected(key === name);
    env.inspector.open(row);
  }

  function clearFilters() {
    Object.assign(state.filters, { search: '', off: false, setup: false });
    search.set('');
    filterMenu.set('off', false);
    filterMenu.set('setup', false);
    render();
  }

  // ---------- render ----------
  const GROUP_TITLE = { work: 'groupWork', create: 'groupCreate', recall: 'groupRecall', connect: 'groupConnect', more: 'groupMore' };

  function render() {
    rowHandles.clear();
    const agent = env.profile();
    if (errorBannerClose && (!state.error || !state.loaded)) { errorBannerClose(); errorBannerClose = null; }
    const filtering = model.filtersActive(state.filters);
    env.cards.el.hidden = filtering && !env.cards.matches(state.filters.search);
    if (!state.loaded) {
      listEl.classList.remove('is-dimmed');
      if (state.error) listEl.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void loadRows({ force: true }); render(); } }));
      else listEl.replaceChildren(kit.skeleton({ kind: 'group', count: 9 }));
      return;
    }
    // A failed refresh keeps the last list, dimmed, with a banner (DESIGN §3.7).
    listEl.classList.toggle('is-dimmed', Boolean(state.error));
    if (state.error && !errorBannerClose) {
      errorBannerClose = frame.showBanner({
        tone: 'warn',
        text: state.error.kind === 'offline' ? ctx.common('offlineBanner') : `${kit.errorTitle(state.error)}. ${String(state.error.fullMessage ?? state.error.message ?? '').split('\n')[0]}`.trim(),
        action: { label: ctx.common('tryNow'), onClick: () => { errorBannerClose?.(); errorBannerClose = null; void loadRows({ force: true }); } },
      });
    }
    const visible = model.visibleRows(state.rows);
    if (!visible.length) {
      listEl.replaceChildren(kit.emptyState({ icon: 'tools', title: t('emptyTitle', { agent }), message: t('emptyMessage'), actions: [{ label: ctx.common('refresh'), icon: 'refresh', onClick: () => { void refresh(); } }] }));
      return;
    }
    const list = model.filterRows(state.rows, state.filters);
    if (!list.length) {
      listEl.replaceChildren(kit.emptyState({ icon: 'search', title: t('noMatchTitle'), message: t('noMatchMessage'), actions: [{ label: t('clearFilters'), onClick: clearFilters }] }));
      return;
    }
    const groups = model.groupRows(list);
    listEl.replaceChildren(...groups.map((group) => kit.insetGroup({
      title: t(GROUP_TITLE[group.id] || 'groupMore'),
      count: group.rows.length,
      collapsible: !filtering,
      collapsedKey: filtering ? '' : `tools.group.${group.id}`,
      rows: group.rows.map(toolRow),
    }).el));
    if (state.selected && !env.row(state.selected)) { state.selected = null; insp.close(); }
  }

  function updateHeader() {
    const agent = env.profile();
    if (state.loaded) {
      const n = model.counts(state.rows);
      frame.setSubtitle(n.total ? t('subtitle', { ready: ctx.fmt.num(n.ready), total: ctx.fmt.num(n.total), agent }) : t('plainSubtitle', { agent }));
    } else {
      frame.setSubtitle(state.error ? t('plainSubtitle', { agent }) : t('loadingSubtitle'));
    }
    frame.setFreshness(state.loading && state.loaded ? 'updating' : (state.at ? new Date(state.at) : null));
  }

  // ---------- overflow ----------
  function overflowItems() {
    return [
      { id: 'refresh', title: t('menuRefresh') },
      { separator: true },
      { id: 'terminal', title: t('menuTerminal') },
      { id: 'computer', title: t('menuComputer') },
      { separator: true },
      { id: 'market', title: t('menuMarket') },
    ];
  }

  function onOverflow(id) {
    if (id === 'refresh') void refresh();
    else if (id === 'terminal' || id === 'computer') { if (model.filtersActive(state.filters)) clearFilters(); env.cards.reveal(id === 'terminal' ? 'terminal' : 'computer-use'); }
    else if (id === 'market') void ctx.router.go('market', { tab: 'discover' });
  }

  async function refresh() {
    frame.setFreshness('updating');
    await Promise.all([loadRows({ force: true }), env.cards.load({ force: true })]);
    env.inspector.reload();
    updateHeader();
  }

  // ---------- scope ----------
  const offScope = ctx.scope.onChange(() => {
    if (insp.isOpen()) insp.close();
    state.selected = null;
    resetRows();
    state.profile = env.profile();
    env.cards.onScope();
    render();
    updateHeader();
    if (state.visible) { void loadRows(); void env.cards.load(); }
    else state.stale = true;
  });

  let firstShow = true;
  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      const stale = state.stale || (state.loaded && Date.now() - state.at > STALE_MS) || state.profile !== env.profile();
      state.stale = false;
      render();
      updateHeader();
      env.tasks.resume();
      env.inspector.resume();
      try {
        await Promise.all([loadRows({ force: stale && state.loaded }), env.cards.load({ force: stale })]);
        const wanted = params?.id || params?.select;
        if (wanted && env.row(wanted)) {
          select(wanted);
          rowHandles.get(wanted)?.handle.el.scrollIntoView?.({ block: 'nearest' });
        }
        if (params?.section === 'terminal' || params?.section === 'computer-use') env.cards.reveal(params.section);
      } finally {
        if (firstShow) { firstShow = false; resolveReady(); }
      }
    },
    hide() {
      state.visible = false;
      clearTimeout(writeTimer);
      env.tasks.pause();
      env.cards.hide();
    },
    refresh,
    ready,
    debugState() {
      const n = model.counts(state.rows);
      const errors = [];
      if (state.error) errors.push(`toolsets:${state.error.kind || 'error'}`);
      errors.push(...env.cards.errors(), ...env.inspector.errors());
      const shown = state.loaded ? model.filterRows(state.rows, state.filters) : [];
      return {
        profile: env.profile(),
        tab: null,
        loaded: state.loaded,
        counts: {
          rows: state.rows.length,
          visible: n.total,
          ready: n.ready,
          on: n.on,
          off: n.off,
          needsSetup: n.needsSetup,
          plugins: n.plugins,
          hidden: n.hidden,
          shown: shown.length,
          groups: model.groupRows(shown).map((group) => `${group.id}:${group.rows.length}`),
        },
        selected: state.selected,
        inspector: insp.isOpen() ? env.inspector.debug() : null,
        terminal: env.cards.debug().terminal,
        computerUse: env.cards.debug().computerUse,
        errors,
        readOnlySkipped: [...state.skipped],
        tasks: env.tasks.list(),
        activity: activity.count,
        filters: { ...state.filters },
      };
    },
    unmount() {
      offScope();
      clearTimeout(writeTimer);
      env.tasks.stop();
      env.cards.unmount();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
