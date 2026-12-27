// Capiz › Skills › Get more (DESIGN §6.3, product decision). Three areas:
//   Updates  — only for agents with hub skills; GET /api/skills/hub/updates runs only when the user asks (it goes
//              online), then "Update all…" → POST /api/skills/hub/update + the shared skills-update action.
//   Official — GET /api/skills/hub/official?profile= (local catalog shipped with Hermes), filtered client-side.
//   Other sources — opt-in: a disclosure sheet before the first search (remembered only when the user ticks
//              "Don't ask again"), then GET /api/skills/hub/search?q=&source=&limit=20 with per-source counts.
// A row opens the detail inspector (preview: GET /api/skills/hub/preview); Install opens install-sheet.mjs (scan first).

export function createHubView(env) {
  const { ctx, kit, t, c, data, model, frame, insp } = env;
  const h = kit.h;
  const el = h('div', { class: 'hs-k-tabpane hs-skills-pane', dataset: { tab: 'hub' }, hidden: true });
  const updatesEl = h('div', { class: 'hs-skills-updates' });
  const officialEl = h('div', { class: 'hs-skills-official' });
  const otherEl = h('section', { class: 'hs-skills-other', aria: { label: t('otherTitle') } });
  el.append(updatesEl, officialEl, otherEl);
  frame.body.append(el);

  const filters = { search: '', category: 'all' };
  const updates = { profile: null, state: 'idle', list: [], error: null, at: 0, gen: 0 };
  const other = { accepted: false, query: '', source: 'all', state: 'idle', result: null, error: null, gen: 0 };
  const errors = [];
  let selected = null; // identifier
  let detailGen = 0;
  const rowHandles = new Map();

  // ---------- toolbar ----------
  const search = kit.searchField({ placeholder: t('hubSearch'), onInput: (text) => { filters.search = text; renderOfficial(); } });
  const categoryPopup = kit.popup({ label: t('category'), prefix: `${t('category')}:`, items: [{ id: 'all', title: t('categoryAll') }], value: 'all', ariaLabel: t('category'), onChange: (id) => { filters.category = id; renderOfficial(); } });

  function syncCategories() {
    const ids = model.hubCategories(data.official.entries);
    categoryPopup.setItems([{ id: 'all', title: t('categoryAll') }, { separator: true }, ...ids.map((id) => ({ id, title: model.categoryTitle(id, t('general')) }))]);
    if (filters.category !== 'all' && !ids.includes(filters.category)) { filters.category = 'all'; categoryPopup.set('all'); }
  }

  // ---------- rows ----------
  function trustBadges(entry) {
    const info = model.trustInfo(entry);
    const list = [];
    if (entry.source && entry.source !== 'official') list.push(kit.badge({ text: model.sourceLabel(entry.source) }));
    if (info.kind === 'official') list.push(kit.badge({ text: t('officialBadge'), tone: 'accent' }));
    else if (info.kind === 'third-party') list.push(kit.badge({ text: t('thirdPartyBadge'), tone: 'warn', title: t('thirdPartyText', { repo: info.repo }) }));
    else if (info.kind === 'trusted') list.push(kit.badge({ text: t('trustedBadge'), tone: 'outline-ok' }));
    else list.push(kit.badge({ text: t('communityBadge') }));
    return list;
  }

  function installControl(entry, installed, { size = 'small', kind = 'secondary' } = {}) {
    if (installed) return kit.badge({ text: t('installedBadge'), tone: 'ok' });
    if (env.tasks.installing(entry.identifier, env.profile())) {
      return h('span', { class: 'hs-skills-inline-status is-row' }, kit.spinner({ size: 12 }), h('span', { text: t('installingInline') }));
    }
    const button = kit.button({ label: t('install'), size, kind, icon: kind === 'primary' ? 'download' : undefined, onClick: () => env.openInstall(entry) });
    kit.disableForReadOnly(button);
    return button;
  }

  function hubRow(entry, installedMap) {
    const installed = model.isInstalledEntry(entry, installedMap);
    // Official rows carry only the exceptions (third-party); other sources show their source and trust.
    const info = model.trustInfo(entry);
    const rowBadges = info.kind === 'official' ? [] : info.kind === 'third-party' ? trustBadges(entry).slice(-1) : trustBadges(entry);
    const meta = h('span', { class: 'hs-skills-badges' }, ...(entry.category ? [h('span', { class: 'hs-skills-meta-text', text: model.categoryTitle(entry.category, t('general')) })] : []), ...rowBadges);
    const handle = kit.row({
      id: entry.identifier,
      leading: kit.monogram(entry.name, { id: entry.identifier, size: 24 }),
      title: entry.name,
      subtitle: entry.description,
      meta,
      accessory: installControl(entry, installed),
      selected: selected === entry.identifier,
      onOpen: () => openDetail(entry, installedMap),
      ariaLabel: `${entry.name}${installed ? `, ${t('installedBadge')}` : ''}`,
    });
    rowHandles.set(entry.identifier, handle);
    return handle;
  }

  // ---------- official ----------
  function renderOfficial() {
    const o = data.official;
    if (!o.loaded) {
      officialEl.replaceChildren(o.error
        ? kit.errorState({ error: o.error, onRetry: () => { void data.load('official', { force: true }); renderOfficial(); } })
        : kit.skeleton({ kind: 'group', count: 8 }));
      return;
    }
    syncCategories();
    const list = model.filterHub(o.entries, filters);
    for (const key of [...rowHandles.keys()]) if (!key.includes('/') || key.startsWith('official/')) rowHandles.delete(key);
    if (!list.length) {
      officialEl.replaceChildren(kit.emptyState({
        icon: 'search',
        title: filters.search.trim() ? t('hubEmptyTitle', { query: filters.search.trim() }) : t('hubEmptyCategory'),
        actions: [{ label: t('clearFilters'), onClick: () => { filters.search = ''; filters.category = 'all'; search.set(''); categoryPopup.set('all'); renderOfficial(); } }],
      }));
      return;
    }
    officialEl.replaceChildren(kit.insetGroup({
      title: t('officialTitle'), count: list.length, footer: t('officialFooter'),
      rows: list.map((entry) => hubRow(entry, {})),
    }).el);
  }

  // ---------- updates ----------
  function hasHubSkills() {
    return data.skills.loaded && data.skills.rows.some((row) => row.provenance === 'hub');
  }

  async function checkUpdates() {
    if (ctx.readOnly) return; // outbound: never sent in the read-only test (BUILD-PLAN §8.3)
    const profile = env.profile();
    const gen = ++updates.gen;
    Object.assign(updates, { profile, state: 'checking', error: null });
    renderUpdates();
    try {
      const res = await ctx.api.rest('/api/skills/hub/updates', { profile, timeoutMs: 120_000, signal: ctx.signal });
      if (gen !== updates.gen) return;
      updates.list = (Array.isArray(res?.updates) ? res.updates : []).map((item) => ({ name: String(item?.name || ''), identifier: String(item?.identifier || ''), source: String(item?.source || '') })).filter((item) => item.name);
      Object.assign(updates, { state: 'done', at: Date.now() });
    } catch (error) {
      if (gen !== updates.gen) return;
      if (env.isAbort(error)) { updates.state = 'idle'; renderUpdates(); return; }
      Object.assign(updates, { state: 'error', error });
    }
    renderUpdates();
  }

  async function updateAll() {
    if (ctx.readOnly || !updates.list.length) return;
    const agent = env.profile();
    const names = updates.list.map((item) => item.name);
    const ok = await kit.confirm({
      title: t('updateAllTitle', { count: names.length, agent }),
      message: t('updateAllMessage'),
      bullets: [...names.slice(0, 6), ...(names.length > 6 ? [t('bulkMore', { count: names.length - 6 })] : []), t('updateKeepsEdits')],
      scope: t('updateContacts'),
      confirmLabel: t('updateConfirm'),
      tone: 'consequential',
    });
    if (!ok) return;
    try {
      const res = await ctx.api.rest('/api/skills/hub/update', { method: 'POST', profile: agent, body: {} });
      env.tasks.start({
        kind: 'update', action: String(res?.name || 'skills-update'), profile: agent, title: t('updating', { agent }),
        onDone: (parsed) => {
          if (updates.profile !== agent) return;
          updates.list = updates.list.filter((item) => !parsed.updated.includes(item.name));
          renderUpdates();
        },
      });
    } catch (error) {
      if (env.isAbort(error)) return;
      ctx.toast({ kind: 'error', title: t('updateFailed'), detail: error?.message || kit.errorTitle(error) });
    }
  }

  function renderUpdates() {
    if (!hasHubSkills()) { updatesEl.replaceChildren(); return; }
    if (updates.profile && updates.profile !== env.profile()) Object.assign(updates, { profile: null, state: 'idle', list: [], error: null, at: 0 });
    const ro = ctx.readOnly;
    const checkButton = (label) => {
      const button = kit.button({ label, size: 'small', icon: 'refresh', onClick: () => { void checkUpdates(); } });
      if (ro) button.setDisabled(true, t('otherReadOnly'));
      return button;
    };
    let rows;
    if (updates.state === 'checking') {
      rows = [kit.row({ leading: kit.spinner({ size: 14, label: t('updatesChecking') }), title: t('updatesChecking') })];
    } else if (updates.state === 'error') {
      rows = [kit.row({ leading: 'warning', title: t('updatesError'), subtitle: updates.error?.message || kit.errorTitle(updates.error), accessory: checkButton(c('retry')) })];
    } else if (updates.state === 'done' && !updates.list.length) {
      rows = [kit.row({ leading: 'check', title: t('updatesNone'), subtitle: t('updatesCheckedAt', { time: ctx.fmt.relTime(updates.at) }), accessory: checkButton(t('checkAgain')) })];
    } else if (updates.state === 'done') {
      const all = kit.button({ label: t('updateAll'), size: 'small', kind: 'primary', icon: 'download', onClick: () => { void updateAll(); } });
      kit.disableForReadOnly(all);
      rows = [
        kit.row({ leading: 'refresh', title: t('updatesCount', { count: updates.list.length }), subtitle: t('updatesCheckedAt', { time: ctx.fmt.relTime(updates.at) }), accessory: all }),
        ...updates.list.map((item) => kit.row({ leading: kit.monogram(item.name, { size: 24 }), title: item.name, subtitle: item.identifier && item.identifier !== item.name ? item.identifier : '', meta: model.sourceLabel(item.source) })),
      ];
    } else {
      rows = [kit.row({ leading: 'refresh', title: t('updatesIdle'), subtitle: ro ? t('otherReadOnly') : t('updatesIdleHelp'), accessory: checkButton(t('checkUpdates')), wrap: true })];
    }
    updatesEl.replaceChildren(kit.insetGroup({ title: t('updatesTitle'), rows }).el);
  }

  // ---------- other sources ----------
  async function disclosure() {
    const remember = kit.checkbox({ label: t('disclosureRemember') });
    const body = h('div', { class: 'hs-skills-disclosure' },
      h('p', { class: 'hs-k-confirm-message', text: t('disclosureMessage') }),
      h('ul', { class: 'hs-k-confirm-bullets' }, h('li', { text: t('disclosureIndex') }), h('li', { text: t('disclosureScan') })),
      remember.el);
    const sheet = kit.sheet({
      title: t('disclosureTitle'),
      size: 'small',
      role: 'alertdialog',
      body,
      actions: [{ id: 'cancel', label: c('cancel'), kind: 'cancel' }, { id: 'go', label: t('disclosureContinue'), kind: 'primary' }],
    });
    sheet.el.classList.add('is-confirm');
    const answer = await sheet.result;
    if (answer !== 'go') return false;
    if (remember.checked) { try { await ctx.store.set('otherSourcesOk', true); } catch { /* remembered for this visit only */ } }
    return true;
  }

  async function openOther() {
    if (ctx.readOnly) return;
    if (!other.accepted) {
      let remembered = false;
      try { remembered = await ctx.store.get('otherSourcesOk', false); } catch { remembered = false; }
      if (!remembered && !(await disclosure())) return;
      other.accepted = true;
    }
    renderOther();
    otherEl.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    setTimeout(() => otherSearch.focus(), 60);
  }

  const otherSearch = kit.searchField({ placeholder: t('otherPlaceholder'), debounceMs: 0, onSubmit: () => { void runOther(); }, ariaLabel: t('otherTitle') });
  const otherSource = kit.popup({
    label: t('source'), value: 'all', ariaLabel: t('source'),
    items: [{ id: 'all', title: t('otherSourceAll') }, { separator: true }, ...model.SEARCH_SOURCES.map((id) => ({ id, title: model.sourceLabel(id) }))],
    onChange: (id) => { other.source = id; if (other.query) void runOther(); },
  });
  const otherGo = kit.button({ label: t('otherSearchButton'), kind: 'secondary', icon: 'search', onClick: () => { void runOther(); } });
  const otherResults = h('div', { class: 'hs-skills-other-results' });

  async function runOther() {
    if (ctx.readOnly || !other.accepted) return;
    const query = otherSearch.value.trim();
    if (!query) { otherSearch.focus(); return; }
    const profile = env.profile();
    const gen = ++other.gen;
    Object.assign(other, { query, state: 'loading', error: null });
    renderOtherResults();
    try {
      const res = await ctx.api.rest('/api/skills/hub/search', { profile, query: { q: query, source: other.source, limit: 20 }, timeoutMs: 45_000, signal: ctx.signal });
      if (gen !== other.gen) return;
      Object.assign(other, { state: 'done', result: model.normaliseSearch(res) });
    } catch (error) {
      if (gen !== other.gen) return;
      if (env.isAbort(error)) { other.state = 'idle'; renderOtherResults(); return; }
      Object.assign(other, { state: 'error', error });
    }
    renderOtherResults();
  }

  function renderOtherResults() {
    if (other.state === 'idle') { otherResults.replaceChildren(h('p', { class: 'hs-skills-note', text: t('otherHint') })); return; }
    if (other.state === 'loading') {
      otherResults.replaceChildren(h('div', { class: 'hs-skills-inline-status' }, kit.spinner({ size: 14 }), h('span', { text: t('otherSearching') })));
      return;
    }
    if (other.state === 'error') {
      otherResults.replaceChildren(kit.infoCallout({ tone: 'danger', title: t('otherFailed'), text: other.error?.message || kit.errorTitle(other.error), action: { label: c('retry'), onClick: () => { void runOther(); } } }));
      return;
    }
    const r = other.result || { results: [], counts: [], timedOut: [], installed: {} };
    const chips = h('div', { class: 'hs-skills-chips' },
      ...r.counts.map((item) => kit.badge({ text: t('otherCount', { source: item.label, count: ctx.fmt.num(item.count) }), tone: 'neutral' })),
      ...r.timedOut.map((item) => kit.badge({ text: t('otherTimedOut', { source: item.label }), tone: 'warn', dot: true })));
    for (const key of [...rowHandles.keys()]) if (!key.startsWith('official/')) rowHandles.delete(key);
    const list = r.results.length
      ? kit.insetGroup({ title: t('otherResults'), count: r.results.length, footer: t('otherFooter'), rows: r.results.map((entry) => hubRow(entry, r.installed)) }).el
      : kit.emptyState({ icon: 'search', title: t('otherNoResults', { query: other.query }), message: t('otherNoResultsHelp') });
    otherResults.replaceChildren(...(chips.childNodes.length ? [chips] : []), list);
  }

  function renderOther() {
    const ro = ctx.readOnly;
    const head = h('div', { class: 'hs-skills-other-head' },
      h('span', { class: 'hs-skills-other-icon', attrs: { 'aria-hidden': 'true' } }, kit.icon('globe', { size: 16 })),
      h('div', { class: 'hs-skills-other-titles' }, h('h3', { class: 'hs-skills-section-title', text: t('otherTitle') }),
        h('p', { class: 'hs-skills-note', text: ro ? `${t('otherText')} ${t('otherReadOnly')}` : t('otherText') })));
    if (!other.accepted) {
      const open = kit.button({ label: t('otherButton'), icon: 'search', onClick: () => { void openOther(); } });
      if (ro) open.setDisabled(true, t('otherReadOnly'));
      head.append(open.el);
      otherEl.replaceChildren(head);
      return;
    }
    const form = h('div', { class: 'hs-skills-other-form' }, otherSearch.el, otherSource.el, otherGo.el);
    otherEl.replaceChildren(head, form, otherResults);
    renderOtherResults();
  }

  // ---------- detail inspector ----------
  function bylineFor(entry) {
    const info = model.trustInfo(entry);
    if (info.kind === 'official') return t('hubBylineOfficial');
    if (info.kind === 'third-party') return t('hubBylineThirdParty');
    return t('hubBylineOther', { source: model.sourceLabel(entry.source), trust: env.trustWord(entry.trust_level) });
  }

  async function loadPreview(entry, gen, slot, filesSlot) {
    const need = model.previewNeed(entry.identifier);
    if (ctx.readOnly && !env.allows(need)) {
      // Tier A: an official preview may fetch an upstream stub from github.com (B1); other sources are never read.
      env.skip(`preview:${entry.identifier}`);
      slot.replaceChildren(kit.readOnlyState({ tier: need === 'never' ? null : need, host: 'github.com', what: 'outbound' }));
      filesSlot.hidden = true;
      return;
    }
    slot.replaceChildren(kit.skeleton({ kind: 'mono', count: 8 }));
    try {
      const res = await ctx.api.rest('/api/skills/hub/preview', { profile: env.profile(), query: { identifier: entry.identifier }, timeoutMs: 45_000, signal: ctx.signal });
      if (gen !== detailGen) return;
      slot.replaceChildren(kit.markdown(model.stripFrontmatter(String(res?.skill_md || ''))));
      const files = Array.isArray(res?.files) ? res.files.map(String) : [];
      filesSlot.replaceChildren(
        h('h3', { class: 'hs-skills-section-title', text: t('previewFiles') }),
        files.length ? h('ul', { class: 'hs-skills-files' }, ...files.map((name) => h('li', null, kit.icon('file', { size: 12 }), h('span', { text: name })))) : h('p', { class: 'hs-skills-note', text: t('previewNoFiles') }));
      filesSlot.hidden = false;
    } catch (error) {
      if (env.isAbort(error) || gen !== detailGen) return;
      errors.push(`preview:${error?.kind || 'error'}`);
      slot.replaceChildren(kit.errorState({ error, onRetry: () => { void loadPreview(entry, gen, slot, filesSlot); } }));
    }
  }

  function openDetail(entry, installedMap = {}) {
    const gen = ++detailGen;
    selected = entry.identifier;
    for (const [key, handle] of rowHandles) handle.setSelected(key === entry.identifier);
    const installed = model.isInstalledEntry(entry, installedMap);
    const info = model.trustInfo(entry);
    const head = h('div', { class: 'hs-skills-insp-head' },
      kit.monogram(entry.name, { id: entry.identifier, size: 40 }),
      h('div', { class: 'hs-skills-insp-titles' },
        h('p', { class: 'hs-skills-insp-byline', text: bylineFor(entry) }),
        h('div', { class: 'hs-skills-badges' }, ...trustBadges(entry))));
    const action = h('div', { class: 'hs-skills-actions' }, installControl(entry, installed, { size: 'regular', kind: 'primary' }));
    const third = info.kind === 'third-party' ? kit.infoCallout({ tone: 'warn', title: t('thirdPartyTitle'), text: t('thirdPartyText', { repo: info.repo }) }) : null;
    const details = kit.insetGroup({ rows: [
      kit.row({ kv: true, title: t('hubIdentifier'), meta: h('code', { class: 'hs-skills-code', text: entry.identifier }) }),
      kit.row({ kv: true, title: t('hubSource'), meta: model.sourceLabel(entry.source) }),
      ...(entry.category ? [kit.row({ kv: true, title: t('hubCategory'), meta: model.categoryTitle(entry.category, t('general')) })] : []),
      ...(entry.tags.length ? [kit.row({ kv: true, title: t('hubTags'), meta: entry.tags.join(', ') })] : []),
    ] });
    const previewSlot = h('div', { class: 'hs-skills-doc-body' });
    const filesSlot = h('div', { class: 'hs-skills-files-wrap', hidden: true });
    const node = h('div', { class: 'hs-skills-insp' }, head,
      entry.description ? h('p', { class: 'hs-skills-insp-desc', text: entry.description }) : null,
      action, third, details.el,
      h('section', { class: 'hs-skills-doc' }, h('div', { class: 'hs-skills-doc-head' }, h('h3', { class: 'hs-skills-section-title', text: t('previewTitle') })), previewSlot),
      filesSlot);
    insp.open(node, { title: entry.name });
    void loadPreview(entry, gen, previewSlot, filesSlot);
  }

  function findEntry(identifier) {
    return data.official.entries.find((entry) => entry.identifier === identifier)
      || other.result?.results.find((entry) => entry.identifier === identifier) || null;
  }

  function primaryOptions() {
    return {
      label: t('otherButton'), icon: 'globe', write: false,
      onClick: () => { void openOther(); },
      ...(ctx.readOnly ? { disabled: true, disabledReason: t('otherReadOnly') } : {}),
    };
  }

  // A started or finished install changes its row (spinner, then Installed).
  env.onTasksChanged = () => {
    if (el.hidden) return;
    renderOfficial();
    if (other.state === 'done') renderOtherResults();
  };

  return {
    el,
    toolbar: () => [search, categoryPopup],
    primary: primaryOptions,
    overflow() {
      const ro = ctx.readOnly;
      return [
        { id: 'check-updates', title: t('checkUpdates'), enabled: !ro && hasHubSkills() && updates.state !== 'checking' },
        { id: 'search-other', title: t('otherButton'), enabled: !ro },
        { separator: true },
        { id: 'refresh', title: t('menuRefresh') },
      ];
    },
    onOverflow(id) {
      if (id === 'check-updates') void checkUpdates();
      else if (id === 'search-other') void openOther();
      else if (id === 'refresh') { void data.load('official', { force: true }); void data.load('skills', { force: true }); }
    },
    async show(params = {}, { force = false } = {}) {
      renderUpdates();
      renderOfficial();
      renderOther();
      await Promise.all([data.load('official', { force }), data.load('skills', { force: force && data.skills.loaded })]);
      renderOfficial();
      renderUpdates();
      if (params.id) {
        const entry = findEntry(params.id);
        if (entry) openDetail(entry);
      }
      if (params.install) {
        const entry = findEntry(params.install);
        if (entry && !ctx.readOnly) env.openInstall(entry);
      }
      if (params.other && !ctx.readOnly) {
        if (params.other === 'disclosure') void disclosure().then((ok) => { if (ok) { other.accepted = true; renderOther(); } });
        else {
          other.accepted = true;
          renderOther();
          if (typeof params.other === 'string' && params.other !== 'open') { otherSearch.set(params.other); void runOther(); }
        }
      }
      if (params.checkUpdates && !ctx.readOnly) void checkUpdates();
    },
    hide() {},
    onData(kind) {
      if (el.hidden) return;
      if (kind === 'official') renderOfficial();
      if (kind === 'skills') renderUpdates();
    },
    onScope() {
      selected = null;
      Object.assign(updates, { profile: null, state: 'idle', list: [], error: null, at: 0, gen: updates.gen + 1 });
      Object.assign(other, { state: other.accepted ? 'idle' : other.state, result: null, error: null, gen: other.gen + 1 });
      errors.length = 0;
      if (!el.hidden) { renderUpdates(); renderOfficial(); renderOther(); }
    },
    onInspectorClosed() {
      selected = null;
      for (const handle of rowHandles.values()) handle.setSelected(false);
    },
    selected: () => selected,
    counts() {
      return {
        officialShown: data.official.loaded ? model.filterHub(data.official.entries, filters).length : 0,
        updates: updates.list.length,
        updatesState: updates.state,
        otherResults: other.result?.results.length ?? null,
        otherState: other.accepted ? other.state : 'not-asked',
      };
    },
    errors: () => [...errors, ...(updates.state === 'error' ? [`updates:${updates.error?.kind || 'error'}`] : []), ...(other.state === 'error' ? [`search:${other.error?.kind || 'error'}`] : [])],
    unmount() {},
  };
}
