// Capiz › Hermes Market › Discover (DESIGN §6.1): the curated catalog as a card grid with client-side facets
// (Tier, Category, Filter: Installed only / Updates only / Works on this Mac), search over every term and three sorts.
// Facets, query and sort persist per agent in Capiz's data (pageStore 'discover.<agent>').

import { CATEGORIES, TIERS, UNCATEGORIZED, DEFAULT_FILTERS, normalizeFilters, filtersActive, viewOf, cardStatus } from './catalog-model.mjs';
import { CATALOG_HOST } from './data.mjs';
import { pluginTile, tierBadge, shortDate } from './ui.mjs';
import { getLocale } from '../../i18n.mjs';

export function createDiscover({ ctx, data, onSelect, onClearSelection, onEmpty }) {
  const { kit, t, fmt } = ctx;
  const h = kit.h;
  let profile = ctx.scope.get();
  let filters = { ...DEFAULT_FILTERS };
  let view = [];
  let selected = null;
  const cardHandles = new Map();
  let renderedFor = '';
  let skeletonTimer = 0;

  // ---------- toolbar ----------
  const search = kit.searchField({
    placeholder: t('searchPlaceholderPlain'),
    ariaLabel: t('searchPlaceholderPlain'),
    onInput: (text) => { filters.query = text; changed(); },
  });
  const tierPopup = kit.popup({
    label: t('tierLabel'), prefix: `${t('tierLabel')}:`, value: 'all', ariaLabel: t('tierLabel'),
    items: [{ id: 'all', title: t('tierAll') }, { separator: true }, ...TIERS.map((id) => ({ id, title: t(`tier_${id}`) }))],
    onChange: (id) => { filters.tier = id; changed(); },
  });
  const categoryPopup = kit.popup({
    label: t('categoryLabel'), prefix: `${t('categoryLabel')}:`, value: 'all', ariaLabel: t('categoryLabel'),
    items: [{ id: 'all', title: t('categoryAll') }, { separator: true }, ...CATEGORIES.map((id) => ({ id, title: t(`category_${id}`) })), { id: UNCATEGORIZED, title: t(`category_${UNCATEGORIZED}`) }],
    onChange: (id) => { filters.category = id; changed(); },
  });
  const filterMenu = kit.filterMenu({
    items: [
      { id: 'installedOnly', title: t('filterInstalled') },
      { id: 'updatesOnly', title: t('filterUpdates') },
      { id: 'worksHere', title: t('filterWorksHere'), checked: true },
    ],
    onChange: (id, checked) => { filters[id] = checked; changed(); },
  });
  const sortPopup = kit.popup({
    label: t('sortLabel'), prefix: `${t('sortLabel')}:`, value: 'recommended', ariaLabel: t('sortLabel'),
    items: [{ id: 'recommended', title: t('sortRecommended') }, { id: 'name', title: t('sortName') }, { id: 'category', title: t('sortCategory') }],
    onChange: (id) => { filters.sort = id; changed(); },
    countsAsFilter: false,
  });
  const toolbar = [search, tierPopup, categoryPopup, filterMenu, sortPopup];

  // ---------- content ----------
  const skills = kit.infoCallout({ tone: 'neutral', icon: 'skills', title: t('skillsTitle'), text: t('skillsText'),
    action: { label: t('skillsAction'), icon: 'chevron-right', onClick: () => ctx.router.go('skills') } });
  skills.classList.add('hs-market-skills-link');
  const status = h('div', { class: 'hs-market-status' });
  const grid = kit.cardGrid({ minWidth: 232, items: [], renderItem: renderCard, pageSize: 60 });
  const note = h('p', { class: 'hs-market-catalog-note' });
  const el = h('div', { class: 'hs-k-tabpane hs-market-discover', role: 'tabpanel', dataset: { tab: 'discover' } }, skills, status, grid.el, note);

  function syncControls() {
    search.set(filters.query);
    tierPopup.set(filters.tier);
    categoryPopup.set(filters.category);
    filterMenu.set('installedOnly', filters.installedOnly);
    filterMenu.set('updatesOnly', filters.updatesOnly);
    filterMenu.set('worksHere', filters.worksHere);
    sortPopup.set(filters.sort);
  }

  let saveTimer = 0;
  function persist() {
    clearTimeout(saveTimer);
    const owner = profile;
    const snapshot = { ...filters };
    saveTimer = setTimeout(() => { ctx.store.set(`discover.${owner}`, snapshot).catch(() => {}); }, 400);
  }

  function changed() {
    persist();
    renderList();
  }

  async function loadFilters(name) {
    const stored = await ctx.store.get(`discover.${name}`, null).catch(() => null);
    filters = normalizeFilters(stored || {});
    syncControls();
  }

  function clearFilters() {
    filters = { ...DEFAULT_FILTERS, sort: filters.sort };
    syncControls();
    changed();
  }

  // ---------- cards ----------
  function renderCard(entry) {
    const state = cardStatus(entry);
    const job = data.jobFor(profile, entry.name);
    let accessory = null;
    if (job?.running) accessory = h('span', { class: 'hs-market-card-busy' }, kit.spinner({ size: 11 }), h('span', { text: job.step === 'inspecting' ? t('cardChecking') : t('cardInstalling') }));
    else if (state === 'removed') accessory = kit.badge({ text: t('cardRemoved'), tone: 'danger' });
    else if (!state && data.inspectFor(profile, entry.name, entry.sha)?.kind === 'desktop-only') accessory = kit.badge({ text: t('cardDesktopOnly'), title: ctx.common('desktopOnlyText') });
    else if (state === 'update') accessory = kit.badge({ text: t('cardUpdate'), tone: 'accent', dot: true });
    else if (state === 'installed') accessory = entry.runtimeStatus === 'enabled' || !entry.runtimeStatus
      ? kit.badge({ text: t('cardInstalled'), tone: 'ok' })
      : kit.badge({ text: t('cardInstalledOff'), tone: 'neutral' });
    let footer;
    if (entry.removed) footer = entry.removedDate ? t('cardRemovedOn', { date: shortDate(fmt, entry.removedDate) }) : '';
    else if (!entry.works.ok) {
      const text = entry.works.reason === 'platform' ? t('cardNotMac') : (entry.works.minimum ? t('cardNeedsHermes', { version: entry.works.minimum }) : t('cardNeedsNewer'));
      footer = h('span', { class: 'hs-market-card-warn' }, kit.icon('warning', { size: 11 }), h('span', { text }));
    } else {
      footer = [entry.version ? t('cardVersion', { version: entry.version }) : '', entry.maintainer].filter(Boolean).join(' · ');
    }
    const badges = entry.removed ? [] : [tierBadge(kit, t, entry.tier), kit.badge({ text: t(`category_${entry.category}`) })];
    const handle = kit.card({
      id: entry.name,
      media: pluginTile(ctx, { name: entry.name, title: entry.title, image: entry.image, category: entry.category, size: 36, removed: entry.removed }),
      title: entry.title,
      byline: entry.removed ? entry.repoLabel : (entry.title !== entry.name ? entry.name : ''),
      badges,
      body: entry.description,
      footer,
      accessory,
      selected: selected === entry.name,
      onOpen: () => select(entry.name),
    });
    handle.el.classList.toggle('is-removed', Boolean(entry.removed));
    handle.el.classList.toggle('is-unavailable', !entry.removed && !entry.works.ok);
    cardHandles.set(entry.name, handle);
    return handle;
  }

  function select(name, { focus = false } = {}) {
    const previous = selected;
    selected = name;
    if (previous && cardHandles.get(previous)) cardHandles.get(previous).setSelected(false);
    cardHandles.get(name)?.setSelected(true);
    const entry = entryByName(name);
    if (entry) onSelect?.(entry, { focus });
  }

  function entryByName(name) {
    const catalog = data.catalog(profile).data;
    if (!catalog) return null;
    return catalog.entries.find((e) => e.name === name) || catalog.removed.find((e) => e.name === name) || null;
  }

  // ---------- states ----------
  function showStatus(node) {
    clearTimeout(skeletonTimer);
    status.replaceChildren(...[].concat(node || []).filter(Boolean));
    status.hidden = !status.childNodes.length;
  }

  function renderList() {
    const record = data.catalog(profile);
    const catalog = record.data;
    if (!catalog) return;
    view = viewOf(catalog, filters, getLocale?.() || 'en');
    search.input.placeholder = t('searchPlaceholder', { count: fmt.num(catalog.total) });
    search.input.setAttribute('aria-label', search.input.placeholder);
    cardHandles.clear();
    if (!view.length) {
      grid.setItems([]);
      const query = filters.query.trim();
      if (!catalog.total && !catalog.removed.length) {
        showStatus(kit.emptyState({ icon: 'market', title: t('catalogEmptyTitle'), message: t('catalogEmptyMessage'), actions: [{ label: ctx.common('retry'), icon: 'refresh', onClick: () => data.loadCatalog(profile, { force: true }) }] }));
      } else {
        showStatus(kit.emptyState({ icon: 'search', title: query ? t('emptySearchTitle', { query }) : t('emptyFilterTitle'), message: t('emptySearchMessage'),
          actions: filtersActive(filters) ? [{ label: t('clearFilters'), kind: 'secondary', onClick: clearFilters }] : [] }));
      }
      onEmpty?.(true);
    } else {
      showStatus(null);
      grid.setItems(view);
      onEmpty?.(false);
    }
    note.textContent = catalog.generatedAt ? t('catalogUpdatedNote', { time: fmt.relTime(catalog.generatedAt), count: fmt.num(catalog.total) }) : '';
    note.hidden = !catalog.generatedAt || !view.length;
  }

  function render() {
    const record = data.catalog(profile);
    renderedFor = profile;
    if (record.status === 'readonly') {
      grid.setItems([]);
      note.hidden = true;
      search.input.placeholder = t('searchPlaceholderPlain');
      showStatus(kit.readOnlyState({ tier: 'B1', host: CATALOG_HOST, what: 'outbound' }));
      return;
    }
    if (!record.data && (record.status === 'loading' || record.status === 'idle')) {
      grid.setItems([]);
      note.hidden = true;
      // Skeleton after 150 ms (no flash on a fast answer; DESIGN §3.7).
      clearTimeout(skeletonTimer);
      status.replaceChildren();
      skeletonTimer = setTimeout(() => { status.replaceChildren(kit.skeleton({ kind: 'cards', count: 12 })); status.hidden = false; }, 150);
      return;
    }
    if (!record.data && record.status === 'error') {
      grid.setItems([]);
      note.hidden = true;
      showStatus(catalogError(record.error));
      return;
    }
    renderList();
    if (record.error && record.data) {
      // A refresh failed: keep the old cards and say so.
      showStatus(kit.infoCallout({ tone: 'warn', title: t('catalogErrorTitle'), text: record.error.message || '',
        action: { label: ctx.common('retry'), icon: 'refresh', onClick: () => data.loadCatalog(profile, { force: true }) } }));
    }
  }

  function catalogError(error) {
    const node = kit.errorState({ error, onRetry: () => data.loadCatalog(profile, { force: true }) });
    if (['server', 'refused', 'invalid', 'unknown_method'].includes(error?.kind)) {
      const title = node.querySelector('h3');
      if (title) title.textContent = t('catalogErrorTitle');
    }
    return node;
  }

  return {
    el,
    toolbar,
    search,
    async activate(name) {
      if (name !== profile || !renderedFor) {
        profile = name;
        selected = null;
        await loadFilters(name);
      }
      render();
      return data.loadCatalog(profile);
    },
    render,
    refreshCards() {
      // Re-draw the list (install state changed) without touching filters.
      if (data.catalog(profile).data) renderList();
    },
    /** Redraw one card in place (keeps the grid's scroll and paging). */
    updateCard(name) {
      const old = cardHandles.get(name);
      const entry = entryByName(name);
      if (!old || !entry || !old.el.isConnected) return;
      const next = renderCard(entry);
      old.el.replaceWith(next.el);
    },
    select,
    clearSelection() {
      if (selected) cardHandles.get(selected)?.setSelected(false);
      selected = null;
      onClearSelection?.();
    },
    selected: () => selected,
    entryByName,
    focusSearch() { search.focus(); },
    counts() {
      const catalog = data.catalog(profile).data;
      return { entries: catalog?.total ?? 0, removed: catalog?.removed?.length ?? 0, shown: view.length, rendered: grid.shown };
    },
    filters: () => ({ ...filters }),
    setFilters(next) { filters = normalizeFilters({ ...filters, ...next }); syncControls(); changed(); },
    dispose() { clearTimeout(skeletonTimer); clearTimeout(saveTimer); grid.dispose?.(); },
  };
}
