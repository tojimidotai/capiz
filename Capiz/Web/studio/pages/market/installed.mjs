// Capiz › Hermes Market › Installed (DESIGN §6.1 "Installed"): the agent's plugins in two inset groups (Yours,
// Built in) with switches, an Update button where a newer version waits, Check for updates / Update all in the
// toolbar, the auto-update switch, and an inspector with status, servers, tools, settings, Update and Remove.
// Calls: plugins.manage list / toggle / settings / check / auto_update (market-plugins-kanban §4), secrets through
// PUT /api/env?profile= (the value is sent once and never kept or logged by Capiz).
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): while the inspector's settings form has changes Save would send, it is on the
// unsaved-changes list ("Market: The <plugin> settings form isn't saved."); Review… brings the inspector forward.

import { dirty as dirtyRegistry } from '../../dirty.mjs';
import { CATALOG_HOST } from './data.mjs';
import { canUpdate, installedOrigin, serverTone, settingsFields, secretWrites } from './flow-model.mjs';
import { pluginTile, shortList, prettyName } from './ui.mjs';

/** DESIGN-3 §10.1: a plugin settings form holds unsaved work when Save would send values or secrets, or when a
 * multi-line (JSON) field on screen holds other text than it opened with: changedValues() skips JSON that doesn't
 * parse yet, and half-typed JSON is still typing a quit would lose (ADS-1). `texts` = [[textarea, startText], …].
 * For node tests. */
export function pluginSettingsDirty(values, secrets, texts = []) {
  const count = (value) => (value && typeof value === 'object' ? Object.keys(value).length : 0);
  if (count(values) + count(secrets) > 0) return true;
  return Array.isArray(texts) && texts.some((pair) => Array.isArray(pair) && pair[0]?.isConnected === true && String(pair[0].value ?? '') !== pair[1]);
}

export function createInstalled({ ctx, data, inspector, flows, onSelect, onClearSelection, onShowInDiscover, onBrowse }) {
  const { kit, t } = ctx;
  const h = kit.h;
  let profile = ctx.scope.get();
  let query = '';
  let selectedKey = null;
  let renderedFor = '';
  let skeletonTimer = 0;
  const restartPending = new Set();
  const rowHandles = new Map();
  let insp = null; // { key, top, settingsBox, form, fields, dirty, texts }

  // ---------- unsaved changes (DESIGN-3 §10.1) ----------
  const settingsDirty = () => {
    const form = insp?.form;
    if (!form || ctx.api.readOnly || !insp.settingsBox.isConnected) return false;
    return pluginSettingsDirty(form.changedValues(), form.changedSecrets(), insp.texts);
  };
  function focusSettings() {
    const box = insp?.settingsBox;
    if (!box?.isConnected) return false;
    const target = box.querySelector('input:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    box.scrollIntoView?.({ block: 'start' });
    target?.focus?.({ preventScroll: true });
    return Boolean(target);
  }
  let unregisterDirty = () => false;
  function registerDirty(name) {
    try {
      unregisterDirty = dirtyRegistry.register({
        id: 'market.installed.settings',
        label: t('unsavedPlugin', { name: kit.cleanText(name, 32) }),
        where: t('unsavedWhere'),
        isDirty: settingsDirty,
        focus: () => {
          if (globalThis.__hsStudio?.current?.()?.page === 'market' && focusSettings()) return;
          // The Installed tab keeps a changed form (refreshInspector leaves it alone); only the page comes back.
          void Promise.resolve(ctx.router?.go?.('market', { tab: 'installed' })).finally(() => setTimeout(focusSettings, 260));
        },
      });
    } catch { /* the registry is full or unavailable */ }
  }

  // ---------- toolbar ----------
  const search = kit.searchField({ placeholder: t('searchInstalled'), ariaLabel: t('searchInstalled'), onInput: (text) => { query = text; renderList(); } });
  const checkButton = kit.button({ label: t('checkUpdates'), icon: 'refresh', title: t('checkUpdatesTip'), onClick: () => checkForUpdates() });
  const updateAllButton = kit.button({ label: t('updateAll'), kind: 'secondary', icon: 'download', onClick: () => flows.updateAll(profile) });
  const toolbar = [search, checkButton, updateAllButton];

  // ---------- content ----------
  const status = h('div', { class: 'hs-market-status' });
  const yours = kit.insetGroup({ title: t('groupYours'), footer: t('groupYoursFooter') });
  const builtIn = kit.insetGroup({ title: t('groupBuiltIn'), collapsible: true, collapsedKey: 'market.builtin' });
  const yoursEmpty = h('div', { class: 'hs-market-yours-empty', hidden: true });
  const autoToggle = kit.toggle({ checked: false, label: t('autoUpdate'), onChange: (next) => setAuto(next) });
  const autoRow = kit.row({ leading: 'restart', title: t('autoUpdate'), subtitle: t('autoUpdateText', { count: 24 }), accessory: autoToggle });
  const updatesGroup = kit.insetGroup({ title: t('groupUpdates'), rows: [autoRow] });
  const list = h('div', { class: 'hs-market-installed-list' }, yoursEmpty, yours.el, builtIn.el);
  const el = h('div', { class: 'hs-k-tabpane hs-market-installed', role: 'tabpanel', dataset: { tab: 'installed' } }, status, list, updatesGroup.el);

  kit.disableForReadOnly(autoToggle);
  kit.disableForReadOnly(checkButton);
  kit.disableForReadOnly(updateAllButton);

  // ---------- helpers ----------
  const entryFor = (row) => {
    const catalog = data.catalog(profile).data;
    if (!catalog) return null;
    return catalog.entries.find((e) => e.name === (row.catalogName || row.name)) || null;
  };
  const displayName = (row) => entryFor(row)?.title || prettyName(row.name);
  const pendingKey = (row) => `${profile}\n${row.key}`;

  function originText(row) {
    switch (installedOrigin(row)) {
      case 'catalog': return t('rowFromCatalog');
      case 'pinned': return t('rowPinned', { sha: row.pinnedSha.slice(0, 7) });
      case 'git': return t('rowGit');
      case 'bundled': return t('rowBundled');
      default: return t('rowLocal');
    }
  }

  function serverSummary(row) {
    if (!row.servers.length) return null;
    const first = row.servers[0];
    const label = `${first.name} ${t(`serverState_${first.state}`) || first.state}${row.servers.length > 1 ? ` +${row.servers.length - 1}` : ''}`;
    return kit.statusDot({ tone: serverTone(first.state), label });
  }

  function subtitleFor(row) {
    const parts = [];
    if (row.version) parts.push(t('cardVersion', { version: row.version }));
    parts.push(originText(row));
    const node = h('span', { class: 'hs-market-row-sub' }, parts.join(' · '));
    const servers = serverSummary(row);
    if (servers) node.append(' · ', servers);
    let state = '';
    if (restartPending.has(pendingKey(row)) && !row.on) state = t('rowRestartPending');
    else if (!row.on) state = row.neverEnabled ? t('rowNotEnabled') : t('rowOff');
    if (state) node.append(' · ', h('span', { class: ['hs-market-row-state', restartPending.has(pendingKey(row)) && !row.on ? 'is-pending' : ''], text: state }));
    return node;
  }

  function toggleFor(row) {
    const toggle = kit.toggle({ checked: row.on, label: t('rowToggle', { name: displayName(row) }), onChange: (next) => setEnabled(row, next) });
    kit.disableForReadOnly(toggle);
    return toggle;
  }

  function accessoryFor(row) {
    const parts = [];
    if (canUpdate(row)) {
      const job = data.jobs.get(`update\n${profile}\n${row.name}`);
      const btn = kit.button({ label: t('rowUpdate'), size: 'small', kind: 'secondary', busy: Boolean(job?.running), title: t('rowUpdateTip', { name: displayName(row) }), onClick: () => flows.update(row, { profile, title: displayName(row) }) });
      kit.disableForReadOnly(btn);
      parts.push(btn.el);
    }
    parts.push(toggleFor(row).el);
    return h('span', { class: 'hs-market-row-acc' }, ...parts);
  }

  function rowMenu(row) {
    const items = [];
    if (canUpdate(row) && !ctx.api.readOnly) items.push({ id: 'update', title: t('inspUpdate'), onSelect: () => flows.update(row, { profile, title: displayName(row) }) });
    if (row.catalogName && entryFor(row)) items.push({ id: 'discover', title: t('inspShowInDiscover'), onSelect: () => onShowInDiscover?.(row.catalogName) });
    if (!row.bundled && !ctx.api.readOnly) {
      if (items.length) items.push({ separator: true });
      items.push({ id: 'remove', title: t('inspRemove'), onSelect: () => removeRow(row) });
    }
    return items;
  }

  function renderRow(row) {
    const entry = entryFor(row);
    const meta = [];
    if (row.hasDesktopHalf) meta.push(kit.badge({ text: t('rowDesktopPart'), title: ctx.common('desktopHalfText') }));
    const handle = kit.row({
      id: row.key,
      leading: pluginTile(ctx, { name: row.name, title: displayName(row), image: entry?.image || '', category: entry?.category || '', size: 28 }),
      title: displayName(row),
      subtitle: subtitleFor(row),
      meta: meta.length ? h('span', { class: 'hs-market-row-meta' }, ...meta) : '',
      accessory: accessoryFor(row),
      selected: selectedKey === row.key,
      onOpen: () => select(row.key),
      menu: () => rowMenu(row),
      ariaLabel: `${displayName(row)}, ${row.on ? t('statusOn') : t('statusOff')}`,
    });
    rowHandles.set(row.key, handle);
    return handle;
  }

  // ---------- render ----------
  function showStatus(node) {
    clearTimeout(skeletonTimer);
    status.replaceChildren(...[].concat(node || []).filter(Boolean));
    status.hidden = !status.childNodes.length;
  }

  function matches(row) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return true;
    const hay = [row.name, row.key, displayName(row), row.description, ...row.tools].join('\n').toLowerCase();
    return terms.every((term) => hay.includes(term));
  }

  function renderList() {
    const record = data.installed(profile);
    const rows = record.data || [];
    const focusKey = document.activeElement?.closest?.('.hs-market-installed .hs-k-row')?.dataset?.id || null;
    rowHandles.clear();
    const shown = rows.filter(matches);
    const mine = shown.filter((row) => !row.bundled).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const bundled = shown.filter((row) => row.bundled).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    yours.setRows(mine.map(renderRow));
    yours.setTitle(t('groupYours'), mine.length);
    builtIn.setRows(bundled.map(renderRow));
    builtIn.setTitle(t('groupBuiltIn'), bundled.length);
    builtIn.el.hidden = !bundled.length;
    const userTotal = rows.filter((row) => !row.bundled).length;
    yours.el.hidden = !mine.length;
    yoursEmpty.hidden = Boolean(mine.length);
    if (!mine.length) {
      yoursEmpty.replaceChildren(query.trim() && userTotal
        ? kit.emptyState({ icon: 'search', title: t('emptyInstalledSearch', { query: query.trim() }), actions: [{ label: ctx.common('clearSearch'), onClick: () => { search.clear(); } }] })
        : kit.emptyState({ icon: 'market', title: t('emptyInstalledTitle', { agent: profile }), message: t('emptyInstalledMessage'), actions: [{ label: t('browseDiscover'), kind: 'primary', icon: 'market', onClick: () => onBrowse?.() }] }));
    }
    const updates = rows.filter(canUpdate).length;
    updateAllButton.setLabel(updates ? t('updateAllCount', { count: updates }) : t('updateAll'));
    if (!ctx.api.readOnly) updateAllButton.setDisabled(!updates, updates ? '' : t('updateAllNone'));
    if (focusKey) rowHandles.get(focusKey)?.focus?.();
    refreshInspector();
  }

  function render() {
    const record = data.installed(profile);
    renderedFor = profile;
    renderAuto();
    if (record.status === 'readonly') {
      list.hidden = true;
      showStatus(kit.readOnlyState({ tier: 'B1', host: CATALOG_HOST, what: 'outbound' }));
      updateAllButton.setLabel(t('updateAll'));
      return;
    }
    list.hidden = false;
    if (!record.data && (record.status === 'loading' || record.status === 'idle')) {
      list.hidden = true;
      clearTimeout(skeletonTimer);
      status.replaceChildren();
      skeletonTimer = setTimeout(() => { status.replaceChildren(kit.skeleton({ kind: 'rows', count: 6 })); status.hidden = false; }, 150);
      return;
    }
    if (!record.data && record.status === 'error') {
      list.hidden = true;
      const error = record.error;
      if (error?.kind === 'timeout') {
        showStatus(kit.infoCallout({ tone: 'info', icon: 'clock', title: ctx.common('errorTimeout'), text: t('listTimeout'), action: { label: ctx.common('retry'), icon: 'refresh', onClick: () => data.loadInstalled(profile, { force: true }) } }));
        return;
      }
      const node = kit.errorState({ error, onRetry: () => data.loadInstalled(profile, { force: true }) });
      if (['server', 'refused', 'invalid'].includes(error?.kind)) {
        const title = node.querySelector('h3');
        if (title) title.textContent = t('listErrorTitle', { agent: profile });
      }
      showStatus(node);
      return;
    }
    showStatus(record.error ? kit.infoCallout({ tone: 'warn', title: t('listErrorTitle', { agent: profile }), text: record.error.message || '' }) : null);
    renderList();
  }

  function renderAuto() {
    const record = data.auto(profile);
    const value = record.data;
    autoRow.update({ subtitle: t('autoUpdateText', { count: value?.checkHours || 24 }) });
    autoToggle.set(Boolean(value?.autoApply));
    if (!ctx.api.readOnly) autoToggle.setDisabled(!value, value ? '' : ctx.common('loading'));
    updatesGroup.el.hidden = record.status === 'error' && !value;
  }

  // ---------- actions ----------
  async function setEnabled(row, next) {
    const owner = profile;
    const result = await ctx.api.rpc('plugins.manage', { action: 'toggle', key: row.key, enable: next }, { profile: owner });
    if (!next && result?.restart_required) restartPending.add(`${owner}\n${row.key}`);
    if (next) restartPending.delete(`${owner}\n${row.key}`);
    if (result?.plugin) data.putRow(owner, result.plugin);
    else await data.loadInstalled(owner, { force: true, quiet: true });
    if (row.catalogName) data.patchEntry(owner, row.catalogName, { runtimeStatus: next ? 'enabled' : 'disabled' });
    const name = displayName(row);
    if (next) {
      const servers = (result?.activation?.live_now?.mcp_servers || []).filter((s) => s?.connected).length;
      ctx.toast({ kind: 'success', title: t('toggleOnToast', { name }), detail: servers ? t('toggleOnReady', { count: servers }) : '' });
    } else {
      const detail = [result?.restart_required ? t('toggleOffRestart') : '', row.key === 'kanban' ? t('inspKanban', { agent: owner }) : ''].filter(Boolean).join(' ');
      ctx.toast({ kind: result?.restart_required ? 'warning' : 'info', title: t('toggleOffToast', { name }), detail });
    }
  }

  async function setAuto(next) {
    const owner = profile;
    const result = await ctx.api.rpc('plugins.manage', { action: 'auto_update', enable: next }, { profile: owner });
    data.setAuto(owner, result);
    ctx.toast({ kind: 'success', title: next ? t('autoUpdateOn', { agent: owner }) : t('autoUpdateOff', { agent: owner }) });
  }

  async function checkForUpdates() {
    const owner = profile;
    checkButton.setBusy(true);
    try {
      const result = await ctx.api.rpc('plugins.manage', { action: 'check' }, { profile: owner });
      if (Array.isArray(result?.plugins)) data.setRows(owner, result.plugins);
      const updates = (data.rows(owner) || []).filter(canUpdate).length;
      ctx.toast({ kind: updates ? 'info' : 'success', title: updates ? t('checkSome', { count: updates }) : t('checkNone') });
    } catch (error) {
      if (error?.name !== 'AbortError') ctx.toast({ kind: 'error', title: t('checkFailed'), detail: error?.message || '' });
    } finally {
      checkButton.setBusy(false);
    }
  }

  async function removeRow(row) {
    const removed = await flows.remove(row, { profile, title: displayName(row) });
    if (removed && selectedKey === row.key) inspector.close();
  }

  // ---------- inspector ----------
  function select(key, { settings = false } = {}) {
    const row = (data.rows(profile) || []).find((item) => item.key === key || item.name === key || item.catalogName === key);
    if (!row) return false;
    if (selectedKey && rowHandles.get(selectedKey)) rowHandles.get(selectedKey).setSelected(false);
    selectedKey = row.key;
    rowHandles.get(row.key)?.setSelected(true);
    openInspector(row);
    onSelect?.(row);
    if (settings) {
      setTimeout(() => {
        const target = insp?.settingsBox;
        target?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
        target?.querySelector?.('input, textarea, button')?.focus?.({ preventScroll: true });
      }, 260); // after a closing sheet hands focus back (kit: 140 ms)
    }
    return true;
  }

  function openInspector(row) {
    const top = h('div', { class: 'hs-market-insp-top' });
    const settingsBox = h('section', { class: 'hs-market-section hs-market-settings' });
    insp = { key: row.key, top, settingsBox, form: null, fields: [], dirty: false };
    fillTop(row);
    fillSettings(row);
    inspector.open(h('div', { class: 'hs-market-detail hs-market-insp' }, top, settingsBox), { title: displayName(row) });
  }

  function refreshInspector() {
    if (!insp || !inspector.isOpen()) return;
    const row = (data.rows(profile) || []).find((item) => item.key === insp.key);
    if (!row) { inspector.close(); return; }
    inspector.setTitle(displayName(row));
    fillTop(row);
    if (!insp.dirty) fillSettings(row);
  }

  function fillTop(row) {
    const entry = entryFor(row);
    const head = h('div', { class: 'hs-market-detail-head' },
      pluginTile(ctx, { name: row.name, title: displayName(row), image: entry?.image || '', category: entry?.category || '', size: 44 }),
      h('div', { class: 'hs-market-detail-titles' },
        h('strong', { class: 'hs-market-detail-title', text: displayName(row) }),
        h('p', { class: 'hs-market-detail-meta', text: [row.version ? t('cardVersion', { version: row.version }) : '', originText(row), row.catalogTier ? t(`tier_${['official', 'verified'].includes(row.catalogTier) ? row.catalogTier : 'community'}`) : ''].filter(Boolean).join(' · ') }),
        h('p', { class: 'hs-market-detail-source', text: row.key, title: row.key })));
    const actions = [];
    if (canUpdate(row)) {
      const btn = kit.button({ label: t('inspUpdate'), kind: 'primary', icon: 'download', onClick: () => flows.update(row, { profile, title: displayName(row) }) });
      kit.disableForReadOnly(btn);
      actions.push(btn.el);
    }
    if (!row.bundled) {
      const btn = kit.button({ label: t('inspRemove'), kind: 'destructive', icon: 'trash', onClick: () => removeRow(row) });
      kit.disableForReadOnly(btn);
      actions.push(btn.el);
    }
    if (row.catalogName && entry) actions.push(kit.button({ label: t('inspShowInDiscover'), kind: 'plain', icon: 'chevron-right', onClick: () => onShowInDiscover?.(row.catalogName) }).el);
    const stateLabel = row.on ? t('statusOn') : (restartPending.has(pendingKey(row)) ? t('rowRestartPending') : row.neverEnabled ? t('rowNotEnabled') : t('statusOff'));
    const statusRows = [kit.row({ title: t('inspOnFor', { agent: profile }), subtitle: stateLabel, accessory: toggleFor(row) })];
    if (canUpdate(row)) statusRows.push(kit.row({ leading: 'download', title: t('inspUpdateInfo'), subtitle: row.catalogVersion && row.catalogVersion !== row.version ? t('cardVersion', { version: row.catalogVersion }) : '' }));
    const notes = [];
    if (row.hasDesktopHalf) notes.push(kit.notInStudio({ kind: 'desktop-half' }));
    if (row.bundled) notes.push(kit.infoCallout({ tone: 'neutral', icon: 'lock', text: t('inspBundled') }));
    if (row.pinnedSha) notes.push(kit.infoCallout({ tone: 'neutral', icon: 'lock', text: t('inspPinned') }));
    if (row.key === 'kanban') notes.push(kit.infoCallout({ tone: 'info', icon: 'kanban', text: t('inspKanban', { agent: profile }) }));
    const servers = row.servers.length ? kit.insetGroup({ title: t('inspServers'), count: row.servers.length, rows: row.servers.map((server) => kit.row({
      leading: h('span', { class: 'hs-market-server-dot' }, kit.statusDot({ tone: serverTone(server.state) })),
      title: server.name,
      subtitle: server.sentence || t(`serverState_${server.state}`),
      meta: t(`serverState_${server.state}`),
    })) }).el : null;
    const details = [kit.row({ kv: true, title: t('inspVersion'), meta: row.version || '—' }), kit.row({ kv: true, title: t('inspSource'), meta: originText(row) })];
    if (row.tools.length) details.push(kit.row({ kv: true, title: t('inspTools'), meta: h('span', { class: 'hs-market-mono', text: shortList(row.tools, 6), title: row.tools.join(', ') }) }));
    const description = row.description ? h('p', { class: 'hs-market-about', text: row.description }) : null;
    insp.top.replaceChildren(...[head,
      actions.length ? h('div', { class: 'hs-market-detail-actions' }, ...actions) : null,
      ...notes,
      kit.insetGroup({ title: t('inspStatus'), rows: statusRows }).el,
      description,
      servers,
      kit.insetGroup({ rows: details }).el].filter(Boolean));
  }

  function fillSettings(row) {
    const box = insp.settingsBox;
    const fields = settingsFields(row.settings);
    insp.fields = fields;
    insp.dirty = false;
    insp.form = null;
    insp.texts = [];
    const title = h('h3', { class: 'hs-market-section-title', text: t('inspSettings') });
    if (!fields.length) {
      box.replaceChildren(title, h('p', { class: 'hs-market-muted', text: t('inspSettingsNone') }));
      return;
    }
    const form = kit.schemaForm({ fields });
    insp.form = form;
    insp.texts = [...form.el.querySelectorAll('textarea')].map((ta) => [ta, ta.value]); // ADS-1: half-typed JSON counts
    registerDirty(displayName(row));
    const markDirty = () => { if (insp) insp.dirty = true; };
    form.el.addEventListener('input', markDirty);
    form.el.addEventListener('click', (event) => { if (event.target instanceof Element && event.target.closest('[role="switch"], .hs-k-popup, .hs-k-chip-remove')) markDirty(); });
    const save = kit.button({ label: t('inspSave'), kind: 'primary', onClick: () => saveSettings(row, form, fields, save) });
    kit.disableForReadOnly(save);
    if (ctx.api.readOnly) form.setDisabled(true, ctx.common('readOnlyReason'));
    const hasSecret = fields.some((f) => f.type === 'secret');
    box.replaceChildren(...[title,
      h('p', { class: 'hs-market-muted', text: t('inspSettingsHelp') }),
      form.el,
      hasSecret ? h('p', { class: 'hs-market-muted hs-market-secret-help' }, kit.icon('key', { size: 11 }), h('span', { text: t('inspSecretHelp') })) : null,
      h('div', { class: 'hs-market-settings-actions' }, save.el)].filter(Boolean));
  }

  async function saveSettings(row, form, fields, button) {
    if (!form.validate()) return;
    const owner = profile;
    const values = form.changedValues();
    const writes = secretWrites(fields, form.changedSecrets());
    if (!Object.keys(values).length && !writes.length) {
      ctx.toast({ kind: 'info', title: t('settingsNothing') });
      return;
    }
    button.setBusy(true);
    try {
      for (const write of writes) {
        await ctx.api.rest('/api/env', { method: 'PUT', body: { key: write.env, value: write.value }, profile: owner });
      }
      let updated = null;
      if (Object.keys(values).length) {
        const result = await ctx.api.rpc('plugins.manage', { action: 'settings', key: row.key, values }, { profile: owner });
        updated = result?.plugin || null;
      }
      if (insp) insp.dirty = false;
      if (updated && !writes.length) data.putRow(owner, updated);
      else await data.loadInstalled(owner, { force: true, quiet: true });
      ctx.toast({ kind: 'success', title: t('settingsSaved', { name: displayName(row) }) });
    } catch (error) {
      if (error?.name !== 'AbortError') ctx.toast({ kind: 'error', title: t('settingsFailed'), detail: error?.message || '' });
    } finally {
      button.setBusy(false);
    }
  }

  return {
    el,
    toolbar,
    search,
    async activate(name) {
      if (name !== profile || !renderedFor) {
        profile = name;
        selectedKey = null;
        insp = null;
        query = '';
        search.set('');
      }
      render();
      const loads = [data.loadAuto(profile)];
      if (data.installed(profile).status !== 'ready') loads.push(data.loadInstalled(profile));
      await Promise.allSettled(loads);
    },
    render,
    renderAuto,
    select,
    clearSelection() {
      if (selectedKey) rowHandles.get(selectedKey)?.setSelected(false);
      selectedKey = null;
      insp = null;
      onClearSelection?.();
    },
    selected: () => selectedKey,
    focusSearch() { search.focus(); },
    counts() {
      const rows = data.rows(profile) || [];
      return { installed: rows.length, yours: rows.filter((r) => !r.bundled).length, builtIn: rows.filter((r) => r.bundled).length, updates: rows.filter(canUpdate).length, on: rows.filter((r) => r.on).length };
    },
    restartPending: () => [...restartPending],
    dispose() { clearTimeout(skeletonTimer); unregisterDirty(); },
  };
}
