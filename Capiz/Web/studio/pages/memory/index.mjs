// Capiz › Memory (DESIGN §6.5-6.6, BUILD-PLAN §7 P-memory). One page frame for one agent with three tabs:
//   Notes    — notes.mjs: MEMORY.md / USER.md entries with usage bars, Edit, Delete, Reset; "Ask Hermes to remember…"
//   Graph    — ./graph/graph.mjs (P-memgraph), loaded lazily with a live ctx; a calm placeholder if it is missing
//   Settings — settings.mjs: layer switches, the memory provider (declared settings, dependencies, OAuth), the curator
// Every call names the agent (?profile=, default included). There is no gateway event for memory, the curator or
// provider settings (memory-graph-inbox-library §1), so the page re-reads on show, after its own writes, on window
// focus when older than 30 s, and (Notes, debounced) after a sessions.changed that names this agent.
//
// Graph tab contract (see tests/stage2/memory/NOTES.md): mountTab(root, ctx) gets Object.create(pageCtx, { frame,
// inspector, host }); before each tab's show() the parent clears the toolbar, primary, freshness and subtitle and sets
// the layout (l4 for the graph, l1 otherwise). host: changed(what), onChanged(fn), editMemory(id, opts),
// deleteMemory(id, opts), limits().

import { isAbort } from '../../api.mjs';
import { mountNotes, openMemoryEditor, deleteMemory, readLimits, providerLabel } from './notes.mjs';
import { mountSettings } from './settings.mjs';

export const page = Object.freeze({
  id: 'memory',
  title: 'Memory',
  icon: 'memory',
  scope: 'profile',
  tabs: Object.freeze([
    Object.freeze({ id: 'notes', title: 'Notes' }),
    Object.freeze({ id: 'graph', title: 'Graph' }),
    Object.freeze({ id: 'settings', title: 'Settings' }),
  ]),
  defaultTab: 'notes',
});

const TAB_IDS = page.tabs.map((tab) => tab.id);
const FOCUS_STALE_MS = 30_000;
const SESSIONS_DEBOUNCE_MS = 4000;

/**
 * Per-agent read cache shared by the tabs. get(name) shares an in-flight read; invalidate(names) makes the next get
 * re-read. A read aborted because the page signal was renewed (after a hide) is retried once with the new signal.
 */
function createData(ctx) {
  const entries = new Map();
  const versions = new Map();
  const keyOf = (name, profile) => `${profile}\u0000${name}`;
  const rest = (path, opts) => ctx.api.rest(path, opts);
  const fetchers = {
    graph: (profile, signal) => rest('/api/learning/graph', { profile, signal }),
    memory: (profile, signal) => rest('/api/memory', { profile, signal }),
    // The merged config is secret-bearing: keep only the two sections this page reads, never log it.
    config: (profile, signal) => rest('/api/config', { profile, signal }).then((doc) => ({
      memory: doc && typeof doc.memory === 'object' && doc.memory ? { ...doc.memory } : {},
      curator: doc && typeof doc.curator === 'object' && doc.curator ? { consolidate: doc.curator.consolidate === true, enabled: doc.curator.enabled !== false } : {},
    })),
    curator: (profile, signal) => rest('/api/curator', { profile, signal }),
    action: (profile, signal) => rest('/api/actions/curator-run/status', { profile, query: { lines: 50 }, signal }),
  };
  function fetcherFor(name) {
    if (fetchers[name]) return fetchers[name];
    const [kind, provider] = String(name).split(':');
    const base = `/api/memory/providers/${encodeURIComponent(provider || '')}`;
    if (kind === 'provider') return (profile, signal) => rest(`${base}/config`, { profile, query: { surface: 'declared' }, signal });
    if (kind === 'oauth') {
      return (profile, signal) => rest(`${base}/oauth/status`, { profile, signal }).catch((error) => {
        if (error?.kind === 'not_found' || error?.kind === 'unknown_method') return { unsupported: true };
        throw error;
      });
    }
    return () => Promise.reject(new Error(`Unknown memory read: ${name}`));
  }
  function start(name, profile, attempt) {
    const key = keyOf(name, profile);
    const version = versions.get(key) || 0;
    const previous = entries.get(key);
    const promise = fetcherFor(name)(profile, ctx.signal).then((value) => {
      if (entries.get(key)?.promise === promise) entries.set(key, { value, at: Date.now(), version });
      return value;
    }, (error) => {
      if (entries.get(key)?.promise === promise) {
        if (previous && previous.value !== undefined) entries.set(key, { value: previous.value, at: previous.at, version: -1 });
        else entries.delete(key);
      }
      if (isAbort(error) && attempt === 0 && !ctx.signal.aborted) return start(name, profile, 1);
      throw error;
    });
    entries.set(key, { promise, version, value: previous?.value, at: previous?.at || 0 });
    return promise;
  }
  return {
    get(name, { force = false } = {}) {
      const profile = ctx.scope.get();
      const key = keyOf(name, profile);
      const entry = entries.get(key);
      const version = versions.get(key) || 0;
      if (entry?.promise && entry.version === version) return entry.promise;
      if (!force && entry && !entry.promise && entry.version === version && entry.value !== undefined) return Promise.resolve(entry.value);
      return start(name, profile, 0);
    },
    peek(name) { return entries.get(keyOf(name, ctx.scope.get()))?.value; },
    at(name) { return entries.get(keyOf(name, ctx.scope.get()))?.at || 0; },
    invalidate(...names) {
      const profile = ctx.scope.get();
      for (const name of names.flat()) {
        const key = keyOf(name, profile);
        versions.set(key, (versions.get(key) || 0) + 1);
        const entry = entries.get(key);
        if (entry && !entry.promise) entry.version = -1;
      }
    },
    /** fix2 (recheck-2): drop every read held for these agents (Hermes stopped serving them). */
    forgetProfiles(profiles = []) {
      const gone = new Set(profiles.map((name) => String(name || '').trim()).filter(Boolean));
      let dropped = 0;
      for (const key of [...entries.keys()]) {
        if (!gone.has(key.split('\u0000')[0])) continue;
        entries.delete(key);
        versions.set(key, (versions.get(key) || 0) + 1);
        dropped += 1;
      }
      return dropped;
    },
  };
}

/** The header Activity chip (curator run, dependency install), one entry per task. */
function createActivity(frame) {
  const items = new Map();
  const sync = () => {
    const list = [...items.values()];
    const last = list[list.length - 1];
    frame.setActivity(list.length, last?.onClick || null, last?.label || '');
  };
  return {
    set(id, label, onClick = null) { items.set(id, { label, onClick }); sync(); },
    clear(id) { if (items.delete(id)) sync(); },
    get count() { return items.size; },
  };
}

/** The Graph tab's stand-in while ./graph/graph.mjs is missing or fails to load. */
function graphPlaceholder(pane, env, reason) {
  const { kit, t } = env;
  const render = () => pane.replaceChildren(kit.emptyState({
    icon: 'memory',
    title: t('graphMissingTitle'),
    message: t('graphMissingMessage', { agent: env.profile() }),
    actions: [{ label: t('graphOpenNotes'), kind: 'secondary', onClick: () => env.showTab('notes') }],
  }));
  render();
  return {
    show() { render(); env.frame.setSubtitle(t('notesSubtitleEmpty', { agent: env.profile() })); },
    hide() {},
    refresh: async () => {},
    ready: Promise.resolve(),
    debugState: () => ({ tab: 'graph', loaded: false, errors: ['graph_unavailable'], reason: String(reason?.message || reason || '').slice(0, 200) }),
    unmount() { pane.replaceChildren(); },
  };
}

export async function mount(root, ctx) {
  const { kit, api, t } = ctx;
  let current = page.defaultTab;
  let visible = false;
  let offlineClose = null;
  let sessionsTimer = 0;

  const tabTitles = { notes: t('tabNotes'), graph: t('tabGraph'), settings: t('tabSettings') };
  const frame = kit.pageFrame({
    page: 'memory',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'memory',
    scope: ctx.scope,
    tabs: TAB_IDS.map((id) => ({ id, title: tabTitles[id] })),
    tab: page.defaultTab,
    onTab: (id) => { void showTab(id); ctx.noteTab?.(id); },
    overflow: () => {
      const handle = handleOf(current);
      const items = typeof handle?.overflow === 'function' ? handle.overflow() : null;
      return Array.isArray(items) && items.length ? items : [{ id: 'refresh', title: t('menuRefresh') }];
    },
    onOverflow: (id) => {
      const handle = handleOf(current);
      if (typeof handle?.onOverflow === 'function') handle.onOverflow(id);
      else if (id === 'refresh') void refresh({ reason: 'manual' });
    },
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l1',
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

  const data = createData(ctx);
  const activity = createActivity(frame);
  const changeListeners = new Set();
  const stale = new Set();
  const providerLabels = {};
  let graphListens = false;

  const env = {
    ctx, kit, t, c: ctx.common, fmt: ctx.fmt, frame, inspector, data, activity,
    profile: () => ctx.scope.get(),
    currentTab: () => current,
    showTab: (id, params = {}) => { void showTab(id, params); ctx.noteTab?.(id); },
    offline: () => api.status() === 'down',
    readLimits,
    providerLabel: (name) => providerLabels[name] || providerLabel(name),
    providerLabels,
    noteProviderLabel(name, label) { if (name && label) providerLabels[name] = String(label); },
    markStale(...ids) {
      for (const id of ids.flat()) {
        if (id === current && visible) continue;
        stale.add(id);
        handleOf(id)?.markStale?.();
      }
    },
    /** A tab wrote: re-read the current tab, mark the others stale, tell the Graph tab (unless it wrote). */
    changed(what, fromTab, { silentSelf = false } = {}) {
      for (const id of TAB_IDS) {
        if (id === 'graph') continue;
        if (id === fromTab && silentSelf) continue;
        if (id === current && visible) void handleOf(id)?.refresh?.({ reason: 'changed' });
        else { stale.add(id); handleOf(id)?.markStale?.(); }
      }
      if (fromTab === 'graph') return;
      if (!graphListens) stale.add('graph');
      for (const fn of [...changeListeners]) { try { fn(what); } catch (error) { console.warn('Capiz memory: graph listener failed', error); } }
    },
    refreshCurrent: (opts) => refresh(opts || { reason: 'manual' }),
  };

  const host = {
    changed(what = 'memory') {
      data.invalidate('graph', 'memory');
      if (what === 'skills') data.invalidate('curator');
      env.changed(what, 'graph');
    },
    onChanged(fn) {
      if (typeof fn !== 'function') return () => {};
      graphListens = true;
      changeListeners.add(fn);
      return () => changeListeners.delete(fn);
    },
    editMemory: (id, opts = {}) => openMemoryEditor(env, id, opts),
    deleteMemory: (id, opts = {}) => deleteMemory(env, id, opts),
    limits() {
      const config = data.peek('config');
      if (!config) return null;
      const limits = readLimits(config);
      return { memory: limits.memory, user: limits.user };
    },
  };

  // A context whose page fields stay live (prototype = the page ctx) for the Graph tab module.
  const liveCtx = Object.create(ctx, {
    frame: { value: frame, enumerable: true },
    inspector: { value: inspector, enumerable: true },
    host: { value: host, enumerable: true },
  });

  const handleOf = (id) => tabs?.handles?.[id] || null;

  // Every tab here mounts with its own context (Notes and Settings with env, Graph with liveCtx); the Graph keeps its
  // own placeholder when its module can't load.
  const tabs = kit.tabHost({
    frame,
    ctx: liveCtx,
    tabs: [
      { id: 'notes', title: tabTitles.notes, mount: (pane) => mountNotes(pane, env) },
      { id: 'graph', title: tabTitles.graph, mount: async (pane) => {
        try {
          const mod = await import('./graph/graph.mjs');
          const mountTab = mod?.mountTab || mod?.mount;
          if (typeof mountTab !== 'function') throw new Error('No mountTab export');
          const base = new URL('./graph/graph.mjs', import.meta.url);
          const sheets = [].concat(mod?.tab?.css || './graph.css').map((file) => new URL(file, base).href);
          await Promise.all(sheets.map((href) => kit.loadTabStylesheet(href))); // a failed sheet is retried on a later load
          const handle = await mountTab(pane, liveCtx);
          if (!handle || typeof handle !== 'object') throw new Error('mountTab returned no handle');
          return handle;
        } catch (error) {
          if (!/Importing a module script failed|Failed to fetch|404|Cannot find module/i.test(String(error?.message || error))) {
            console.warn('Capiz memory: the Graph tab could not load', error);
          }
          pane.replaceChildren();
          return graphPlaceholder(pane, env, error);
        }
      } },
      { id: 'settings', title: tabTitles.settings, mount: (pane) => mountSettings(pane, env) },
    ],
  });

  function resetChrome() {
    inspector.close();
    frame.setToolbar([]);
    frame.setPrimary(null);
    frame.setFreshness(null);
    frame.setSubtitle(t('loadingSubtitle'));
  }

  async function showTab(id, params = {}) {
    const tabId = TAB_IDS.includes(id) ? id : page.defaultTab;
    if (tabId !== current || !visible) resetChrome();
    current = tabId;
    frame.setLayout(tabId === 'graph' ? 'l4' : 'l1');
    frame.setTab(tabId);
    const wasStale = stale.delete(tabId);
    const handle = await tabs.show(tabId, params || {});
    if (wasStale && handle && current === tabId && tabId === 'graph') void handle.refresh?.({ reason: 'stale' });
    return handle;
  }

  async function refresh({ reason = 'manual' } = {}) {
    const handle = handleOf(current);
    if (current !== 'graph') {
      if (current === 'notes') data.invalidate('graph', 'memory', 'config');
      else data.invalidate('memory', 'config', 'curator', 'action');
    }
    try { await handle?.refresh?.({ reason }); } catch (error) { if (!isAbort(error)) console.warn('Capiz memory: refresh failed', error); }
  }

  const offScope = ctx.scope.onChange(() => {
    inspector.close();
    for (const id of TAB_IDS) {
      const handle = handleOf(id);
      handle?.onScope?.();
      if (id !== current || !visible) stale.add(id);
    }
    if (visible) {
      resetChrome();
      void showTab(current, {});
    }
  });

  // A turn of this agent may have written memory: re-read Notes quietly (debounced) while it is open.
  ctx.events.on('sessions.changed', (event) => {
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : event;
    const agent = ctx.scope.get();
    const names = new Set([
      ...(Array.isArray(payload?.profiles) ? payload.profiles : []),
      ...(Array.isArray(payload?.changes) ? payload.changes.map((change) => change?.profile) : []),
    ].filter((name) => typeof name === 'string'));
    if (names.size && !names.has(agent)) return;
    data.invalidate('graph', 'memory');
    if (!visible || current !== 'notes') { stale.add('notes'); handleOf('notes')?.markStale?.(); return; }
    clearTimeout(sessionsTimer);
    sessionsTimer = setTimeout(() => { if (visible && current === 'notes') void handleOf('notes')?.refresh?.({ reason: 'event' }); }, SESSIONS_DEBOUNCE_MS);
  });

  const onFocus = () => {
    if (!visible || current === 'graph') return;
    const handle = handleOf(current);
    const at = Number(handle?.at) || 0;
    if (at && Date.now() - at > FOCUS_STALE_MS) void refresh({ reason: 'focus' });
  };
  globalThis.addEventListener?.('focus', onFocus);

  const offStatus = api.onStatus((status) => {
    if (!visible) return;
    if (status === 'down' && !offlineClose) {
      offlineClose = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh({ reason: 'manual' }); } } });
    } else if (status === 'ready' && offlineClose) {
      offlineClose();
      offlineClose = null;
      void refresh({ reason: 'reconnect' });
    }
    handleOf(current)?.rerender?.();
  });

  return {
    /** fix2 (recheck-2): Hermes stopped serving these agents; their cached reads go (the scope moves on by itself). */
    forgetAgents(names = []) { return data.forgetProfiles(Array.isArray(names) ? names : []) > 0; },
    async show({ tab, params = {} } = {}) {
      const wasVisible = visible;
      visible = true;
      if (!wasVisible) handleOf('settings')?.resume?.();
      await showTab(tab || current || page.defaultTab, params || {});
    },
    hide() {
      visible = false;
      clearTimeout(sessionsTimer);
      tabs.hide();
      handleOf('settings')?.pause?.();
      inspector.close();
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
      return {
        profile: ctx.scope.get(),
        tab: current,
        loaded: Boolean(mine.loaded),
        counts: mine.counts || {},
        selected: mine.selected ?? null,
        inspector: inspector.isOpen(),
        activity: activity.count,
        errors: mine.errors || [],
        readOnlySkipped: Object.values(inner).flatMap((item) => item?.readOnlySkipped || []),
        stale: [...stale],
        tabs: inner,
      };
    },
    unmount() {
      offScope();
      offStatus();
      clearTimeout(sessionsTimer);
      globalThis.removeEventListener?.('focus', onFocus);
      tabs.unmount();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
