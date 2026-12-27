// Capiz › System (DESIGN §6.12-6.15, BUILD-PLAN §7 P-system). One page frame, four tabs:
//   Overview     — overview.mjs: Hermes state, This Mac, health, chat apps, updates note (polls /api/status 10 s)
//   Usage        — usage.mjs + charts.mjs: 7/30/90-day totals, daily chart, models, background tasks, top skills/tools
//   Logs         — logs.mjs: Hermes' log files for the agent in scope, filtered by Hermes (level, part, search)
//   Maintenance  — maintenance.mjs: Doctor, Security audit, backups (create, list, Save a copy), restore how-to,
//                  file snapshots. No debug report upload (product decision). Restore stays in the CLI.
// "Restart Hermes…" (restart.mjs) is the page's primary action on every tab, behind the confirm sheet.
// Every call names the agent in scope (?profile=, default included); machine-wide reads (/api/system/stats) send none.
//
// Tab modules are mounted with an `env` (live getters for the page context, the frame, the shared /api/status read,
// the restart state and the header Activity chip). The page keeps its own AbortController per show (written when
// the shell still renewed ctx.signal on every show, carry-forward note 2b; it now renews it only after a hide).

import { isAbort } from '../../api.mjs';
import { IS_CAPIZ, nativeCall } from '../../../lib/studio-native.mjs';
import { restartHermes } from './restart.mjs';
import { gatewayState } from './model.mjs';
import { mountOverview } from './overview.mjs';
import { mountUsage } from './usage.mjs';
import { mountLogs } from './logs.mjs';
import { mountMaintenance } from './maintenance.mjs';

export const page = Object.freeze({
  id: 'system',
  title: 'System',
  icon: 'system',
  // rev-ux-7 (DESIGN §2.7): one Hermes on this Mac, so the header says "On this Mac" instead of showing a picker; the
  // per-agent tabs (Usage, Logs) carry an Agent pop-up in their toolbar, bound to the shared agent scope.
  scope: 'machine',
  tabs: Object.freeze([
    Object.freeze({ id: 'overview', title: 'Overview' }),
    Object.freeze({ id: 'usage', title: 'Usage' }),
    Object.freeze({ id: 'logs', title: 'Logs' }),
    Object.freeze({ id: 'maintenance', title: 'Maintenance' }),
  ]),
  defaultTab: 'overview',
});

const TAB_IDS = page.tabs.map((tab) => tab.id);
const STATUS_FRESH_MS = 10_000;

/** The shared /api/status read (per agent), used by the subtitle, the Overview, Maintenance and the restart sheet. */
function createStatus(env) {
  const entries = new Map();
  const listeners = new Set();
  const emit = (profile) => { for (const fn of [...listeners]) { try { fn(profile); } catch (error) { console.warn('Capiz system: status listener failed', error); } } };
  async function read(profile) {
    const entry = entries.get(profile) || {};
    try {
      const value = await env.api.rest('/api/status', { profile, timeoutMs: 8000, signal: env.signal() });
      entries.set(profile, { value, at: Date.now(), error: null });
    } catch (error) {
      if (isAbort(error)) { entries.set(profile, { ...entry, promise: null }); throw error; }
      // Keep the time of the last good answer (the "showing the last answer" note names it).
      entries.set(profile, { value: entry.value || null, at: entry.value ? entry.at : Date.now(), error, stale: Boolean(entry.value) });
    }
    emit(profile);
    return entries.get(profile);
  }
  return {
    get({ force = false, maxAgeMs = STATUS_FRESH_MS } = {}) {
      const profile = env.profile();
      const entry = entries.get(profile);
      if (entry?.promise) return entry.promise;
      if (!force && entry && entry.at && Date.now() - entry.at < maxAgeMs && !entry.error) return Promise.resolve(entry);
      const promise = read(profile).finally(() => { const now = entries.get(profile); if (now?.promise === promise) delete now.promise; });
      entries.set(profile, { ...(entry || {}), promise });
      return promise;
    },
    peek() { const entry = entries.get(env.profile()); return entry ? { value: entry.value || null, at: entry.at || 0, error: entry.error || null, stale: Boolean(entry.stale) } : null; },
    invalidate() { entries.clear(); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** The header Activity chip: one entry per running task (restart, doctor, backup …). */
function createActivity(frame, t) {
  const items = new Map();
  const sync = () => {
    const list = [...items.values()];
    const last = list[list.length - 1];
    frame.setActivity(list.length, last?.onClick || null, list.length > 1 ? t('activityMany', { count: list.length }) : (last?.label || ''));
  };
  return {
    set(id, label, onClick = null) { items.set(id, { label, onClick }); sync(); },
    clear(id) { if (items.delete(id)) sync(); },
    has(id) { return items.has(id); },
    get count() { return items.size; },
  };
}

export async function mount(root, ctx) {
  const { kit, api, t } = ctx;
  let current = page.defaultTab;
  let visible = false;
  let offlineClose = null;
  let controller = new AbortController();
  let restarting = false;
  let restartReopen = null;
  let lastNative = null;

  const tabTitles = { overview: t('tabOverview'), usage: t('tabUsage'), logs: t('tabLogs'), maintenance: t('tabMaintenance') };
  const frame = kit.pageFrame({
    page: 'system',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'system',
    scope: ctx.scope,
    tabs: TAB_IDS.map((id) => ({ id, title: tabTitles[id] })),
    tab: page.defaultTab,
    onTab: (id) => { void showTab(id); ctx.noteTab?.(id); },
    primary: { label: t('restartAction'), icon: 'restart', onClick: () => { void env.restart(); } },
    overflow: () => [
      { id: 'refresh', title: t('menuRefresh') },
      { id: 'logs-folder', title: t('menuLogsFolder'), enabled: !api.readOnly },   // recheck3-4
      { separator: true },
      { id: 'restart', title: t('restartAction'), enabled: !api.readOnly && !restarting },
    ],
    onOverflow: (id) => {
      if (id === 'refresh') void refresh({ reason: 'manual' });
      else if (id === 'logs-folder') void env.revealLogsFolder();
      else if (id === 'restart') void env.restart();
    },
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l1',
  });
  frame.root.classList.add('hs-sys-frame');
  root.append(frame.root);

  const activity = createActivity(frame, t);
  const agentPicker = kit.scopePicker(ctx.scope);

  const env = {
    ctx, kit, api, t, c: ctx.common, fmt: ctx.fmt, frame, activity,
    store: ctx.store,
    get readOnly() { return api.readOnly; },
    profile: () => ctx.scope.get(),
    /** The Agent pop-up a per-agent tab puts first in its toolbar (rev-ux-7). */
    agentPicker: () => agentPicker.el,
    launch: () => api.launch?.() || 'default',
    visible: () => visible,
    currentTab: () => current,
    signal() { if (controller.signal.aborted) controller = new AbortController(); return controller.signal; },
    showTab: (id, params = {}) => { void showTab(id, params); ctx.noteTab?.(id); },
    offline: () => api.status() === 'down',
    native(op, args = {}) { return IS_CAPIZ ? nativeCall(op, args) : Promise.reject(Object.assign(new Error('Unknown bridge op'), { kind: 'unknown_method' })); },
    async nativeStatus() {
      try { lastNative = await env.native('gateway.status', { refresh: true }); } catch { lastNative = null; }
      return lastNative;
    },
    lastNative: () => lastNative,
    isRestarting: () => restarting,
    setRestarting(on, { reopen = null } = {}) {
      restarting = Boolean(on);
      restartReopen = on ? reopen : null;
      if (restarting) activity.set('restart', t('restartChip'), () => restartReopen?.());
      else activity.clear('restart');
      frame.primary?.setDisabled?.(restarting || api.readOnly, restarting ? t('restartInProgress') : kit.readOnlyReason());
      for (const id of TAB_IDS) handleOf(id)?.onRestartState?.(restarting);
    },
    openRestartActivity: () => restartReopen?.(),
    afterRestart() {
      status.invalidate();
      void refresh({ reason: 'restart' });
    },
    restart: () => restartHermes(env, { status: status.peek()?.value || null }),
    async revealLogsFolder() {
      const value = status.peek()?.value || (await status.get().catch(() => null))?.value;
      const home = String(value?.hermes_home || '');
      if (!home) { kit.toast({ kind: 'warning', title: t('logsFolderUnknown') }); return; }
      try {
        const ok = await env.native('shell.reveal', { path: `${home}/logs` });
        if (ok === false) throw new Error(t('logsFolderMissing'));
      } catch (error) {
        kit.toast({ kind: 'warning', title: t('logsFolderMissing'), detail: /not found/i.test(String(error?.message || '')) ? '' : String(error?.message || '') });
      }
    },
    setBadgeFrom(statusValue) {
      // Keep the nav dot in step with what the page just read (the shell's badge module runs every 2 min).
      if (!statusValue && !lastNative) return;
      const key = statusValue ? gatewayState(statusValue).key : (String(lastNative?.state || '') === 'ready' ? 'running' : 'stopped');
      const attention = key !== 'running';
      ctx.badge.set({ count: null, tone: 'danger', dot: attention, label: attention ? t('badgeLabel') : '' });
    },
  };
  const status = createStatus(env);
  env.status = status;

  const offStatusChange = status.onChange(() => renderSubtitle());

  function renderSubtitle() {
    const entry = status.peek();
    const value = entry?.value;
    if (!value) {
      frame.setSubtitle(entry?.error ? t('subtitleDown') : t('loadingSubtitle'));
      return;
    }
    const agents = Array.isArray(value.gateway_shared_with) && value.gateway_shared_with.length ? value.gateway_shared_with : (value.profiles || api.profiles());
    const version = String(value.version || '').trim();
    frame.setSubtitle(t('subtitle', { version: version || '–', agents: ctx.fmt.list(agents) }));
  }

  const handleOf = (id) => tabs?.handles?.[id] || null;
  // Each tab mounts with env (the page's own helpers on top of the live ctx).
  const tabs = kit.tabHost({
    frame,
    ctx: {},
    tabs: [
      { id: 'overview', title: tabTitles.overview, mount: (pane) => mountOverview(pane, env) },
      { id: 'usage', title: tabTitles.usage, mount: (pane) => mountUsage(pane, env) },
      { id: 'logs', title: tabTitles.logs, mount: (pane) => mountLogs(pane, env) },
      { id: 'maintenance', title: tabTitles.maintenance, mount: (pane) => mountMaintenance(pane, env) },
    ],
  });

  function resetChrome() {
    frame.setToolbar([]);
    frame.setFreshness(null);
  }

  async function showTab(id, params = {}) {
    const tabId = TAB_IDS.includes(id) ? id : page.defaultTab;
    if (tabId !== current || !visible) resetChrome();
    current = tabId;
    frame.setTab(tabId);
    return tabs.show(tabId, params || {});
  }

  async function refresh({ reason = 'manual' } = {}) {
    try {
      if (reason !== 'scope') await status.get({ force: true }).catch(() => null);
      await handleOf(current)?.refresh?.({ reason });
    } catch (error) {
      if (!isAbort(error)) console.warn('Capiz system: refresh failed', error);
    }
  }

  const offScope = ctx.scope.onChange(() => {
    renderSubtitle();
    for (const id of TAB_IDS) handleOf(id)?.onScope?.();
    if (visible) {
      resetChrome();
      void status.get().catch(() => null);
      void showTab(current, {});
    }
  });

  const offStatus = api.onStatus((value) => {
    if (!visible) return;
    if (value === 'down' && !offlineClose && !restarting) {
      offlineClose = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh({ reason: 'manual' }); } } });
    } else if (value === 'ready' && offlineClose) {
      offlineClose();
      offlineClose = null;
      void refresh({ reason: 'reconnect' });
    }
  });

  return {
    async show({ tab, params = {} } = {}) {
      visible = true;
      if (controller.signal.aborted) controller = new AbortController();
      void status.get().catch(() => null);
      renderSubtitle();
      if (api.readOnly) frame.primary?.setDisabled?.(true, kit.readOnlyReason());
      await showTab(tab || current || page.defaultTab, params || {});
    },
    hide() {
      visible = false;
      tabs.hide();
      controller.abort();
      offlineClose?.();
      offlineClose = null;
    },
    async refresh(opts = {}) { await refresh({ reason: opts.reason || 'manual' }); },
    get ready() { return handleOf(current)?.ready || Promise.resolve(); },
    debugState() {
      const inner = {};
      for (const id of TAB_IDS) {
        try { const handle = handleOf(id); if (handle?.debugState) inner[id] = handle.debugState(); } catch (error) { inner[id] = { errors: [String(error?.message || error)] }; }
      }
      const mine = inner[current] || {};
      const st = status.peek();
      return {
        profile: ctx.scope.get(),
        tab: current,
        loaded: Boolean(mine.loaded),
        counts: mine.counts || {},
        selected: mine.selected ?? null,
        errors: mine.errors || [],
        readOnlySkipped: Object.values(inner).flatMap((item) => item?.readOnlySkipped || []),
        restarting,
        activity: activity.count,
        status: st?.value ? { state: st.value.gateway_state, overall: st.value.overall, bootId: st.value.memory?.boot_id || st.value.boot_id || '', version: st.value.version } : (st?.error ? { error: st.error.kind || 'error' } : null),
        tabs: inner,
      };
    },
    unmount() {
      offScope();
      offStatus();
      offStatusChange();
      controller.abort();
      tabs.unmount();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
