// Capiz › Skills › Installed (DESIGN §6.3): skills grouped by category in inset lists, one switch per skill
// (optimistic PUT /api/skills/toggle with roll-back), a context menu, and the overflow's bulk switches (sequential
// PUTs, stop at the first failure, one refetch). The inspector lives in inspector.mjs.

const PROV_GLYPH = { bundled: 'seal', hub: 'download', agent: 'spark', external: 'folder' };

export function createInstalledView(env) {
  const { ctx, kit, t, c, data, model, frame } = env;
  const h = kit.h;
  const el = h('div', { class: 'hs-k-tabpane hs-skills-pane', dataset: { tab: 'installed' }, hidden: true });
  frame.body.append(el);
  const filters = { ...model.DEFAULT_FILTERS };
  const rowHandles = new Map();
  let selected = null;
  let pendingWrites = 0;
  let bulkRunning = false;
  let errorBannerClose = null;

  // ---------- toolbar ----------
  const search = kit.searchField({ placeholder: t('searchInstalled'), onInput: (text) => { filters.search = text; render(); } });
  const sourceItems = () => [
    { id: 'all', title: t('sourceAll') }, { separator: true },
    ...model.PROVENANCES.map((id) => ({ id, title: env.provLabel(id) })),
  ];
  const sourcePopup = kit.popup({ label: t('source'), prefix: `${t('source')}:`, items: sourceItems(), value: 'all', ariaLabel: t('source'), onChange: (id) => { filters.source = id; render(); } });
  const categoryPopup = kit.popup({ label: t('category'), prefix: `${t('category')}:`, items: [{ id: 'all', title: t('categoryAll') }], value: 'all', ariaLabel: t('category'), onChange: (id) => { filters.category = id; render(); } });
  const sortPopup = kit.popup({
    label: t('sort'), prefix: t('sort'), value: 'name', ariaLabel: t('sort'),
    items: [{ id: 'name', title: t('sortName') }, { id: 'most-used', title: t('sortMostUsed') }, { id: 'least-used', title: t('sortLeastUsed') }],
    onChange: (id) => { filters.sort = id; render(); },
    countsAsFilter: false,
  });
  const filterMenu = kit.filterMenu({
    items: [{ id: 'off', title: t('filterOff') }, { id: 'unused', title: t('filterUnused') }, { id: 'locked', title: t('filterLocked') }],
    onChange: (id, on) => { filters[id] = on; render(); },
  });

  function syncCategories() {
    const ids = model.skillCategories(data.skills.rows);
    categoryPopup.setItems([{ id: 'all', title: t('categoryAll') }, { separator: true }, ...ids.map((id) => ({ id: id || '', title: model.categoryTitle(id, t('general')) }))]);
    if (filters.category !== 'all' && !ids.includes(filters.category)) { filters.category = 'all'; categoryPopup.set('all'); }
  }

  function clearFilters() {
    Object.assign(filters, { search: '', source: 'all', category: 'all', off: false, unused: false, locked: false });
    search.set('');
    sourcePopup.set('all');
    categoryPopup.set('all');
    for (const id of ['off', 'unused', 'locked']) filterMenu.set(id, false);
    render();
  }

  // ---------- writes ----------
  async function setEnabled(name, next) {
    const profile = env.profile();
    pendingWrites += 1;
    try {
      await ctx.api.rest('/api/skills/toggle', { method: 'PUT', profile, body: { name, enabled: next } });
      if (profile === env.profile()) {
        data.patchSkill(name, { enabled: model.isEssential(name) ? true : next });
        syncSwitch(name);
        env.updateHeader();
      }
    } finally {
      pendingWrites -= 1;
      if (!pendingWrites) env.afterWrite();
    }
  }

  async function setLocked(name, next) {
    const profile = env.profile();
    pendingWrites += 1;
    try {
      await ctx.api.rest('/api/skills/lock', { method: 'PUT', profile, body: { name, locked: next } });
      if (profile === env.profile()) {
        data.patchSkill(name, { locked: next });
        const row = data.skill(name);
        const entry = rowHandles.get(name);
        if (row && entry) entry.handle.update({ title: titleNode(row) });
      }
    } finally {
      pendingWrites -= 1;
      if (!pendingWrites) env.afterWrite();
    }
  }

  /** Keep the row switch and the inspector switch in step after one of them changed. */
  function syncSwitch(name) {
    const row = data.skill(name);
    if (!row) return;
    const entry = rowHandles.get(name);
    if (entry && entry.sw.checked !== row.enabled) entry.sw.set(row.enabled);
    entry?.handle.el.classList.toggle('is-off', !row.enabled);
    env.skillInspector.syncRow?.(row);
  }

  async function runBulk(kind) {
    if (bulkRunning || ctx.readOnly) return;
    const rows = data.skills.rows;
    const plan = model.bulkPlan(rows, kind);
    const agent = env.profile();
    if (!plan.length) {
      ctx.toast({ kind: 'info', title: kind === 'all-on' ? t('bulkNothingOn') : kind === 'all-off' ? t('bulkNothingOff') : t('bulkNothingUnused') });
      return;
    }
    if (kind !== 'all-on') {
      const names = plan.map((change) => change.name);
      const bullets = names.slice(0, 6);
      if (names.length > 6) bullets.push(t('bulkMore', { count: names.length - 6 }));
      if (kind === 'all-off' && rows.some((row) => model.isEssential(row.name))) bullets.push(t('bulkKeepsEssential'));
      const ok = await kit.confirm({
        title: kind === 'all-off' ? t('bulkOffTitle', { count: plan.length, agent }) : t('bulkUnusedTitle', { count: plan.length }),
        message: kind === 'all-off' ? t('bulkOffMessage', { agent }) : `${t('bulkUnusedMessage', { agent })} ${t('bulkOffMessage', { agent })}`,
        bullets,
        confirmLabel: t('bulkConfirm'),
        tone: 'destructive',
      });
      if (!ok) return;
    }
    const profile = env.profile();
    const labelKey = kind === 'all-on' ? 'bulkActivityOn' : 'bulkActivityOff';
    bulkRunning = true;
    let result;
    try {
      result = await model.runSequential(plan, async (change) => {
        await ctx.api.rest('/api/skills/toggle', { method: 'PUT', profile, body: change });
        if (profile === env.profile()) { data.patchSkill(change.name, { enabled: change.enabled }); syncSwitch(change.name); }
      }, {
        onProgress: ({ done, total }) => env.activity.set('bulk', t(labelKey, { done: Math.min(done + 1, total), total })),
      });
    } finally {
      bulkRunning = false;
      env.activity.clear('bulk');
    }
    const doneKey = kind === 'all-on' ? 'bulkDoneOn' : 'bulkDoneOff';
    if (result.failed) {
      if (!env.isAbort(result.failed.error)) {
        ctx.toast({ kind: 'error', title: t('bulkStopped', { done: result.done, total: result.total }), detail: `${result.failed.change.name}: ${result.failed.error?.message || kit.errorTitle(result.failed.error)}` });
      }
    } else if (!result.aborted) {
      ctx.toast({ kind: 'success', title: t(doneKey, { count: result.done }) });
    }
    env.updateHeader();
    await data.load('skills', { force: true });
  }

  // ---------- rows ----------
  function titleNode(row) {
    return h('span', { class: 'hs-skills-name' }, h('span', { class: 'hs-skills-name-text', text: row.name }),
      row.locked ? kit.icon('lock', { size: 11, label: t('protectedLabel') }) : null);
  }

  function metaText(row) {
    if (model.isEssential(row.name)) return t('alwaysOn');
    return t('rowMeta', { source: env.provLabel(row.provenance), uses: t('uses', { count: row.usage }) });
  }

  function switchFor(row) {
    const essential = model.isEssential(row.name);
    const sw = kit.toggle({
      checked: row.enabled,
      label: t('switchLabel', { name: row.name }),
      disabled: essential,
      disabledReason: essential ? t('alwaysOnReason') : '',
      onChange: (next) => setEnabled(row.name, next),
    });
    if (!essential) kit.disableForReadOnly(sw);
    return sw;
  }

  function rowMenu(row) {
    const essential = model.isEssential(row.name);
    const ro = ctx.readOnly;
    const items = [
      { id: 'open', title: t('menuOpen'), onSelect: () => select(row.name) },
      { separator: true },
      { id: 'toggle', title: row.enabled ? t('menuTurnOff') : t('menuTurnOn'), enabled: !ro && !essential,
        onSelect: async () => {
          const entry = rowHandles.get(row.name);
          if (entry) entry.sw.el.click();
        } },
      { id: 'lock', title: row.locked ? t('menuUnprotect') : t('menuProtect'), enabled: !ro,
        onSelect: () => setLocked(row.name, !row.locked).catch((error) => { if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' }); }) },
    ];
    const actions = env.skillInspector.actionItems?.(row) || [];
    if (actions.length) items.push({ separator: true }, ...actions);
    return items;
  }

  function skillRow(row) {
    const sw = switchFor(row);
    const handle = kit.row({
      id: row.name,
      leading: PROV_GLYPH[row.provenance] || 'spark',
      title: titleNode(row),
      subtitle: row.description,
      meta: metaText(row),
      accessory: sw,
      selected: selected === row.name,
      onOpen: () => select(row.name),
      menu: () => rowMenu(data.skill(row.name) || row),
      ariaLabel: `${row.name}, ${metaText(row)}${row.enabled ? '' : `, ${t('offBadge')}`}`,
    });
    handle.el.classList.toggle('is-off', !row.enabled);
    rowHandles.set(row.name, { handle, sw });
    return handle;
  }

  function select(name) {
    const row = data.skill(name);
    if (!row) return;
    selected = name;
    for (const [key, entry] of rowHandles) entry.handle.setSelected(key === name);
    env.skillInspector.open(row);
  }

  // ---------- render ----------
  function render() {
    const s = data.skills;
    const agent = env.profile();
    rowHandles.clear();
    if (errorBannerClose && (!s.error || !s.loaded)) { errorBannerClose(); errorBannerClose = null; }
    if (!s.loaded) {
      if (s.error) el.replaceChildren(kit.errorState({ error: s.error, onRetry: () => { void data.load('skills', { force: true }); render(); } }));
      else el.replaceChildren(kit.skeleton({ kind: 'group', count: 9 }));
      el.classList.remove('is-dimmed');
      return;
    }
    // A failed refresh keeps the last list, dimmed, with a banner (DESIGN §3.7 offline/stale).
    el.classList.toggle('is-dimmed', Boolean(s.error));
    if (s.error && !errorBannerClose) {
      errorBannerClose = frame.showBanner({ tone: 'warn', text: s.error.kind === 'offline' ? c('offlineBanner') : `${kit.errorTitle(s.error)}. ${s.error.message || ''}`.trim(), action: { label: c('tryNow'), onClick: () => { errorBannerClose?.(); errorBannerClose = null; void data.load('skills', { force: true }); } } });
    }
    syncCategories();
    if (!s.rows.length) {
      el.replaceChildren(kit.emptyState({
        icon: 'skills', title: t('emptyTitle', { agent }), message: t('emptyMessage'),
        actions: [{ label: t('getMore'), kind: 'primary', icon: 'download', onClick: () => env.showTab('hub') }],
      }));
      return;
    }
    const list = model.filterSkills(s.rows, filters);
    if (!list.length) {
      el.replaceChildren(kit.emptyState({ icon: 'search', title: t('noMatchTitle'), message: t('noMatchMessage'), actions: [{ label: t('clearFilters'), onClick: clearFilters }] }));
      return;
    }
    const filtering = model.filtersActive(filters);
    const groups = model.groupSkills(list, { sort: filters.sort, general: t('general') });
    el.replaceChildren(...groups.map((group) => kit.insetGroup({
      title: group.title,
      count: group.rows.length,
      collapsible: !filtering,
      collapsedKey: filtering ? '' : `skills.group.${group.id || '_general'}`,
      rows: group.rows.map(skillRow),
    }).el));
    if (selected && !data.skill(selected)) { selected = null; env.skillInspector.close?.(); }
  }

  return {
    el,
    toolbar: () => [search, filterMenu, sourcePopup, categoryPopup, sortPopup],
    primary: () => ({ label: t('getMore'), icon: 'download', write: false, onClick: () => env.showTab('hub') }),
    overflow() {
      const ro = ctx.readOnly;
      const counts = model.skillCounts(data.skills.rows);
      const ready = data.skills.loaded && !bulkRunning;
      return [
        { id: 'all-on', title: t('menuAllOn'), enabled: !ro && ready && counts.off > 0 },
        { id: 'all-off', title: t('menuAllOff'), enabled: !ro && ready && counts.on > 1 },
        { id: 'unused-off', title: t('menuUnusedOff'), enabled: !ro && ready && counts.unused > 0 },
        { separator: true },
        { id: 'refresh', title: t('menuRefresh') },
      ];
    },
    onOverflow(id) {
      if (id === 'refresh') { void data.load('skills', { force: true }); return; }
      if (id === 'all-on' || id === 'all-off' || id === 'unused-off') void runBulk(id);
    },
    async show(params = {}, { force = false } = {}) {
      render();
      await data.load('skills', { force });
      render();
      const wanted = params.id || params.select;
      if (wanted && data.skill(wanted)) {
        select(wanted);
        if (params.edit) env.skillInspector.edit?.(data.skill(wanted));
        rowHandles.get(wanted)?.handle.el.scrollIntoView?.({ block: 'nearest' });
      }
    },
    hide() {},
    onData(kind) {
      if (kind === 'skills' && !el.hidden) render();
      else if (kind === 'skills') syncCategories();
    },
    onScope() {
      selected = null;
      render();
    },
    onInspectorClosed() {
      selected = null;
      for (const entry of rowHandles.values()) entry.handle.setSelected(false);
    },
    select,
    setEnabled,
    setLocked,
    syncSwitch,
    selected: () => selected,
    counts() {
      const shown = model.filterSkills(data.skills.rows, filters);
      return { shown: shown.length, groups: model.groupSkills(shown).length };
    },
    errors: () => [],
    unmount() {},
  };
}
