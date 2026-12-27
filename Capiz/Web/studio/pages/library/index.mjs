// Capiz › Library (DESIGN §6.11, BUILD-PLAN §7 P-library, memory-graph-inbox-library §4.3-4.4). Every image,
// file and link Hermes made in your chats, for every agent at once ("All agents", the default) or one agent.
//
// Hermes 1.0.7 has no Library route, so Capiz builds the Library itself (indexer.mjs, extract.mjs): per agent the 30
// most recent chats (plus older ones after "Scan older chats"), each read again only when it changed. The index stays
// in Capiz's data folder (ctx.blob; never ~/Library or ~/.hermes, never sent anywhere).
//   Refresh: on open and on window focus when the last look is older than 30 s; on sessions.changed (the chats it names,
//   debounced 5 s; deleted ids leave the index); Refresh / Rebuild in the ⋯ menu. A scope change or hiding the page
//   stops a run between pages; finished chats are kept and the next run carries on.
// Read-only test: every call here is a Tier A read (session lists, transcripts, /api/fs/read-data-url), so the index
// runs; Save a copy is turned off.

import { isAbort } from '../../api.mjs';
import { createIndexer, emptyIndex, normalizeIndex, chatCount, olderRemain, PAGE_BYTES_MAX, RECENT_LIMIT } from './indexer.mjs';
import { buildItems, searchItems, filterTab, tabCounts, sortItems, groupItems, TABS, SORTS } from './model.mjs';
import { createGrid, createThumbs } from './grid.mjs';
import { createInspector } from './inspector.mjs';

export const page = Object.freeze({
  id: 'library',
  title: 'Library',
  icon: 'library',
  scope: 'profile-or-all',
  tabs: Object.freeze([
    Object.freeze({ id: 'all', title: 'All' }),
    Object.freeze({ id: 'images', title: 'Images' }),
    Object.freeze({ id: 'files', title: 'Files' }),
    Object.freeze({ id: 'links', title: 'Links' }),
  ]),
  defaultTab: 'all',
});

const STALE_MS = 30_000;
const EVENT_DEBOUNCE_MS = 5_000;
const SAVE_DEBOUNCE_MS = 1_500;
const RENDER_THROTTLE_MS = 350;
const TAB_KEYS = { all: 'tabAll', images: 'tabImages', files: 'tabFiles', links: 'tabLinks' };
const SORT_KEYS = { newest: 'sortNewest', oldest: 'sortOldest', name: 'sortName', chat: 'sortChat' };
const EMPTY_KEYS = { images: ['emptyImagesTitle', 'emptyImagesMessage', 'image'], files: ['emptyFilesTitle', 'emptyFilesMessage', 'file'], links: ['emptyLinksTitle', 'emptyLinksMessage', 'link'] };

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  const state = {
    visible: false,
    loaded: false,
    index: emptyIndex(),
    version: 0,                // bumps when the index changes (cache key for the built item list)
    built: null,               // { key, items }
    tab: 'all',
    query: '',
    sort: 'newest',
    view: 'grid',
    selectedId: null,
    pendingSelect: null,
    run: null,                 // { controller, mode, profiles, phase, done, total, promise }
    pending: { profiles: new Set(), forceIds: new Map(), removeIds: new Map(), full: false },
    eventTimer: 0,
    saveTimer: 0,
    renderTimer: 0,
    lastRender: 0,
    errors: new Map(),         // profile → error (list failed)
    chatErrors: 0,
    firstRunDone: false,
    stoppedNote: false,
    saveWarned: false,
    shownItems: [],
    counts: { all: 0, images: 0, files: 0, links: 0 },
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => resolveReady?.();

  // ---------- frame ----------
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), onInput: (text) => { state.query = text; render(); afterFilterChange(); } });
  const sortPopup = kit.popup({
    label: t('sortLabel'),
    prefix: `${t('sortLabel')}:`,
    items: SORTS.map((id) => ({ id, title: t(SORT_KEYS[id]) })),
    value: 'newest',
    countsAsFilter: false,
    onChange: (id) => { state.sort = id; void ctx.store.set('sort', id).catch(() => {}); render(); afterFilterChange(); },
  });
  const viewButtons = {};
  const viewToggle = h('div', { class: 'hs-lib-viewtoggle', role: 'radiogroup', aria: { label: t('viewLabel') } },
    ...['grid', 'list'].map((id) => {
      const button = h('button', {
        class: 'hs-lib-viewbtn',
        role: 'radio',
        title: id === 'grid' ? t('viewGrid') : t('viewList'),
        aria: { label: id === 'grid' ? t('viewGrid') : t('viewList'), checked: 'false' },
        dataset: { view: id },
        on: { click: () => setView(id) },
      }, kit.icon(id === 'grid' ? 'grid' : 'list', { size: 14 }));
      viewButtons[id] = button;
      return button;
    }));
  const frame = kit.pageFrame({
    page: 'library',
    title: t('title'),
    subtitle: t('subtitleBase'),
    icon: 'library',
    scope: ctx.scope,
    primary: { label: t('scanOlder'), icon: 'clock', write: false, onClick: () => { void scanOlder(); } },
    overflow: () => [
      { id: 'refresh', title: t('refresh') },
      { id: 'rebuild', title: t('rebuild'), enabled: !state.run || state.run.mode !== 'rebuild' },
      { separator: true },
      { id: 'grid', title: t('showGrid'), checked: state.view === 'grid' },
      { id: 'list', title: t('showList'), checked: state.view === 'list' },
    ],
    onOverflow: (id) => {
      if (id === 'refresh') void refresh({ reason: 'manual' });
      else if (id === 'rebuild') void rebuild();
      else if (id === 'grid' || id === 'list') setView(id);
    },
    tabs: TABS.map((id) => ({ id, title: t(TAB_KEYS[id]) })),
    tab: 'all',
    onTab: (id) => { selectTab(id, { fromUser: true }); },
    toolbar: [search, sortPopup, viewToggle],
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l2',
  });
  frame.root.classList.add('hs-lib');
  root.append(frame.root);

  const progressText = h('span', { class: 'hs-lib-progress-text' });
  const progressBar = h('span', { class: 'hs-lib-progress-bar' }, h('span', { class: 'hs-lib-progress-fill' }));
  const stopButton = kit.button({ label: t('indexingStop'), kind: 'plain', size: 'small', onClick: () => stopRun() });
  const progress = h('div', { class: 'hs-lib-progress', role: 'status', hidden: true }, kit.spinner({ size: 12 }), progressText, progressBar, stopButton.el);
  const banners = h('div', { class: 'hs-lib-banners', hidden: true });
  const thumbs = createThumbs({ api: ctx.api, root: frame.body });
  const grid = createGrid({ ctx, t, thumbs, onOpen: (item) => select(item), sectionTitle });
  const stage = h('div', { class: 'hs-lib-stage' });
  const footnote = h('p', { class: 'hs-lib-footnote', text: t('storedHere') });
  const content = h('div', { class: 'hs-lib-content' }, progress, banners, stage, footnote);
  frame.body.append(content);
  const inspector = createInspector({
    ctx, t, frame,
    onClose: () => { state.selectedId = null; grid.setSelected(null); },
    onOpenChat: (item) => { void ctx.app.openSession(item.sessionId, { profile: item.profile }); },
  });

  // ---------- helpers ----------
  const served = () => {
    const names = ctx.api.profiles();
    return Array.isArray(names) && names.length ? names : ['default'];
  };
  const scopeName = () => {
    const value = ctx.scope.get();
    return value && value !== 'all' ? value : 'all';
  };
  const scopeProfiles = () => (scopeName() === 'all' ? served() : [scopeName()]);

  function sectionTitle(section) {
    if (section.kind === 'all') return t('groupAll');
    if (section.kind === 'chat') return scopeName() === 'all' ? `${section.chat.title || t('untitledChat')} · ${section.chat.profile}` : (section.chat.title || t('untitledChat'));
    switch (section.bucket) {
      case 'today': return t('groupToday');
      case 'yesterday': return t('groupYesterday');
      case 'week': return t('groupWeek');
      case 'month': return t('groupMonth');
      case 'unknown': return t('groupUnknown');
      default: {
        const [year, month] = String(section.bucket).slice(2).split('-').map(Number);
        const date = new Date(year, (month || 1) - 1, 1);
        const sameYear = year === new Date().getFullYear();
        try { return new Intl.DateTimeFormat(undefined, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }).format(date); } catch { return String(section.bucket).slice(2); }
      }
    }
  }

  function itemsForScope() {
    const profiles = scopeProfiles();
    const key = `${state.version}|${profiles.join(',')}`;
    if (state.built?.key !== key) state.built = { key, items: buildItems(state.index, { profiles }) };
    return state.built.items;
  }

  function changed() {
    state.version += 1;
    state.built = null;
  }

  function lastLook(profiles) {
    let latest = 0;
    for (const name of profiles) latest = Math.max(latest, state.index.profiles[name]?.listedAt || 0);
    return latest;
  }

  function staleProfiles(profiles, now = Date.now()) {
    return profiles.filter((name) => now - (state.index.profiles[name]?.listedAt || 0) > STALE_MS);
  }

  // ---------- storage ----------
  async function loadIndex() {
    try {
      state.index = normalizeIndex(await ctx.blob.read('index'));
    } catch {
      state.index = emptyIndex();
    }
    const prefs = await Promise.all([ctx.store.get('view', 'grid'), ctx.store.get('sort', 'newest')]).catch(() => ['grid', 'newest']);
    state.view = prefs[0] === 'list' ? 'list' : 'grid';
    state.sort = SORTS.includes(prefs[1]) ? prefs[1] : 'newest';
    sortPopup.set(state.sort);
    syncViewToggle();
    state.loaded = true;
    changed();
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => { void saveNow(); }, SAVE_DEBOUNCE_MS);
  }

  async function saveNow() {
    clearTimeout(state.saveTimer);
    state.saveTimer = 0;
    try {
      state.index.savedAt = Date.now();
      await ctx.blob.write('index', state.index);
    } catch (error) {
      if (!state.saveWarned) {
        state.saveWarned = true;
        ctx.toast({ kind: 'warning', title: t('saveFailedIndex'), detail: String(error?.message || '').slice(0, 300) });
      }
    }
  }

  // ---------- gateway reads ----------
  function listSessions({ profile, limit, offset, signal }) {
    return ctx.api.rest('/api/profiles/sessions', {
      profile,
      query: { limit: String(limit), offset: String(offset), min_messages: '1', archived: 'exclude', order: 'recent' },
      signal,
      timeoutMs: 30_000,
    });
  }

  async function fetchPage({ profile, sessionId, offset, limit, signal }) {
    const response = await ctx.api.rest(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
      profile,
      query: { limit: String(limit), offset: String(offset), order: 'oldest', include_compacted: 'true', inline_images: 'false' },
      raw: true,
      signal,
      timeoutMs: 60_000,
    });
    const length = Number(response.headers?.get?.('content-length') || 0);
    if (length > PAGE_BYTES_MAX) {
      try { await response.body?.cancel?.(); } catch { /* ignore */ }
      return { tooLarge: true };
    }
    const text = await response.text();
    if (text.length > PAGE_BYTES_MAX) return { tooLarge: true };
    try { return JSON.parse(text); } catch { return { messages: [] }; }
  }

  // ---------- indexing ----------
  function takePending(profiles) {
    const forceIds = {};
    const removeIds = {};
    for (const name of profiles) {
      if (state.pending.forceIds.has(name)) { forceIds[name] = [...state.pending.forceIds.get(name)]; state.pending.forceIds.delete(name); }
      if (state.pending.removeIds.has(name)) { removeIds[name] = [...state.pending.removeIds.get(name)]; state.pending.removeIds.delete(name); }
      state.pending.profiles.delete(name);
    }
    return { forceIds, removeIds };
  }

  function stopRun({ quiet = false } = {}) {
    const run = state.run;
    if (!run) return;
    run.controller.abort();
    if (!quiet) run.stoppedByUser = true;
  }

  /** Start a run (an active one is stopped first; its finished chats stay). */
  async function startRun({ mode = 'recent', profiles = scopeProfiles(), force = false } = {}) {
    if (!profiles.length) return null;
    if (state.run) stopRun({ quiet: true });
    const previous = state.run?.promise;
    if (previous) await previous.catch(() => {});
    const controller = new AbortController();
    const run = { controller, mode, profiles, phase: 'listing', done: 0, total: 0, promise: null, stoppedByUser: false };
    state.run = run;
    const { forceIds, removeIds } = takePending(profiles);
    renderProgress();
    frame.setFreshness('updating');
    const indexer = createIndexer({
      listSessions,
      fetchPage,
      onProgress: (p) => {
        if (state.run !== run) return;
        run.phase = p.phase;
        run.done = p.done;
        run.total = p.total;
        renderProgress();
      },
      onChat: () => {
        if (state.run !== run) return;
        changed();
        scheduleSave();
        throttledRender();
      },
    });
    run.promise = (async () => {
      let result = null;
      try {
        result = await indexer.run({ index: state.index, profiles, signal: controller.signal, mode: mode === 'rebuild' ? 'recent' : mode, force: force || mode === 'rebuild', forceIds, removeIds });
        for (const name of profiles) {
          if (result.errors[name]) state.errors.set(name, result.errors[name]);
          else state.errors.delete(name);
        }
        state.chatErrors = result.chatErrors.length;
        if (mode === 'older' && result.indexed === 0 && !Object.keys(result.errors).length) ctx.toast({ kind: 'info', title: t('scanOlderDone') });
      } catch (error) {
        if (isAbort(error)) {
          if (run.stoppedByUser) ctx.toast({ kind: 'info', title: t('indexingStopped') });
          else for (const name of profiles) state.pending.profiles.add(name);
        } else {
          console.warn('Capiz Library: indexing failed', error);
          for (const name of profiles) state.errors.set(name, error);
        }
      } finally {
        if (state.run === run) state.run = null;
        state.firstRunDone = true;
        changed();
        await saveNow();
        render();
        markReady();
        // Work queued by events during the run (other chats, other agents) goes next.
        if (state.visible && !state.run && state.pending.profiles.size) {
          const next = [...state.pending.profiles].filter((name) => scopeProfiles().includes(name));
          if (next.length) setTimeout(() => { if (state.visible && !state.run) void startRun({ profiles: next }); }, 50);
        }
      }
      return result;
    })();
    return run.promise;
  }

  function maybeRefresh(reason) {
    if (!state.visible || !state.loaded) return;
    const profiles = scopeProfiles();
    const due = new Set([...staleProfiles(profiles), ...[...state.pending.profiles].filter((name) => profiles.includes(name))]);
    if (state.run) return;
    if (due.size) void startRun({ profiles: [...due] });
    void reason;
  }

  async function scanOlder() {
    if (state.run) { ctx.toast({ kind: 'info', title: t('scanOlderBusy') }); return; }
    await startRun({ mode: 'older', profiles: scopeProfiles() });
  }

  async function rebuild() {
    for (const name of scopeProfiles()) {
      const entry = state.index.profiles[name];
      if (entry) { entry.chats = {}; entry.covered = 0; entry.listedAt = 0; }
    }
    thumbsReset();
    inspector.close();
    changed();
    render();
    await startRun({ mode: 'rebuild', profiles: scopeProfiles() });
  }

  function thumbsReset() {
    thumbs.pause();
    thumbs.clear();
    thumbs.resume();
  }

  async function refresh({ reason = 'manual' } = {}) {
    if (!state.loaded) return;
    const profiles = scopeProfiles();
    // A manual refresh also looks at the files again (one may have been moved or deleted since).
    if (reason === 'manual' || reason === 'retry') { thumbs.clear(); render(); }
    if (state.run && state.run.mode !== 'older') { await state.run.promise?.catch(() => {}); }
    await startRun({ profiles });
    void reason;
  }

  // ---------- events ----------
  function queueEvent(payload) {
    const changes = Array.isArray(payload?.changes) ? payload.changes : [];
    const named = new Set(Array.isArray(payload?.profiles) ? payload.profiles.filter((name) => typeof name === 'string') : []);
    for (const change of changes) {
      const name = typeof change?.profile === 'string' ? change.profile : '';
      if (!name) continue;
      named.add(name);
      for (const id of Array.isArray(change.session_ids) ? change.session_ids : []) {
        if (typeof id !== 'string') continue;
        if (!state.pending.forceIds.has(name)) state.pending.forceIds.set(name, new Set());
        state.pending.forceIds.get(name).add(id);
      }
      for (const id of Array.isArray(change.deleted_ids) ? change.deleted_ids : []) {
        if (typeof id !== 'string') continue;
        if (!state.pending.removeIds.has(name)) state.pending.removeIds.set(name, new Set());
        state.pending.removeIds.get(name).add(id);
      }
    }
    const profiles = named.size ? [...named] : served();
    for (const name of profiles) state.pending.profiles.add(name);
    if (!state.visible) return;
    clearTimeout(state.eventTimer);
    state.eventTimer = setTimeout(() => {
      state.eventTimer = 0;
      if (!state.visible) return;
      const due = [...state.pending.profiles].filter((name) => scopeProfiles().includes(name));
      if (!due.length) return;
      if (state.run) return; // the run's end picks the queue up
      void startRun({ profiles: due });
    }, EVENT_DEBOUNCE_MS);
  }

  ctx.events.on('sessions.changed', (event) => {
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : event;
    queueEvent(payload);
  });

  ctx.scope.onChange(() => {
    if (state.selectedId) {
      const scope = scopeName();
      const current = inspector.current();
      if (current && scope !== 'all' && current.profile !== scope) inspector.close();
    }
    const run = state.run;
    if (run && !scopeProfiles().every((name) => run.profiles.includes(name))) stopRun({ quiet: true });
    else if (run && scopeName() !== 'all') stopRun({ quiet: true });
    render();
    afterFilterChange();
    if (state.visible) setTimeout(() => maybeRefresh('scope'), 0);
  });

  const onFocus = () => { if (state.visible) maybeRefresh('focus'); };
  globalThis.addEventListener?.('focus', onFocus);

  // ---------- rendering ----------
  function syncViewToggle() {
    for (const [id, button] of Object.entries(viewButtons)) {
      const on = id === state.view;
      button.classList.toggle('is-selected', on);
      button.setAttribute('aria-checked', String(on));
    }
    frame.setLayout(state.view === 'list' ? 'l1' : 'l2');
  }

  function setView(id) {
    const next = id === 'list' ? 'list' : 'grid';
    if (next === state.view) return;
    state.view = next;
    void ctx.store.set('view', next).catch(() => {});
    syncViewToggle();
    render();
    frame.body.scrollTop = 0;
  }

  function selectTab(id, { fromUser = false } = {}) {
    const next = TABS.includes(id) ? id : 'all';
    if (next === state.tab && !fromUser) return;
    state.tab = next;
    frame.setTab(next);
    if (fromUser) ctx.noteTab(next);
    render();
    afterFilterChange();
  }

  /** After the user changes what is shown (tab, search, sort, agent): back to the top; an inspector whose item is no
   *  longer listed closes. Re-renders while indexing keep the scroll position instead. */
  function afterFilterChange() {
    frame.body.scrollTop = 0;
    if (state.selectedId && inspector.isOpen() && !state.shownItems.some((item) => item.id === state.selectedId)) inspector.close();
  }

  function throttledRender() {
    const wait = RENDER_THROTTLE_MS - (Date.now() - state.lastRender);
    if (wait <= 0) { render(); return; }
    if (state.renderTimer) return;
    state.renderTimer = setTimeout(() => { state.renderTimer = 0; render(); }, wait);
  }

  function renderProgress() {
    const run = state.run;
    const items = state.loaded ? itemsForScope() : [];
    const show = Boolean(run) && (run.phase === 'reading' ? run.total > 0 : (!items.length || run.mode !== 'recent'));
    progress.hidden = !show;
    if (!show) return;
    if (run.phase === 'listing') {
      progressText.textContent = t('indexingListing');
      progressBar.hidden = true;
    } else {
      progressText.textContent = t(run.mode === 'older' ? 'indexingOlder' : 'indexingReading', { done: ctx.fmt.num(Math.min(run.done + 1, run.total)), total: ctx.fmt.num(run.total) });
      progressBar.hidden = false;
      progressBar.firstChild.style.width = `${run.total ? Math.round((run.done / run.total) * 100) : 0}%`;
    }
  }

  function renderBanners() {
    const relevant = [...state.errors.entries()].filter(([name]) => scopeProfiles().includes(name));
    const nodes = relevant.map(([name, error]) => kit.infoCallout({
      tone: error?.kind === 'offline' ? 'neutral' : 'warn',
      text: error?.kind === 'offline' ? ctx.common('offlineBanner') : t('agentFailed', { agent: name, message: String(error?.fullMessage ?? error?.message ?? '').split(/\n\s*\n/)[0].slice(0, 300) }),
      action: { label: ctx.common('retry'), icon: 'refresh', onClick: () => { void startRun({ profiles: [name] }); } },
    }));
    if (state.chatErrors && !state.run) nodes.push(kit.infoCallout({ tone: 'neutral', text: t('chatsFailed', { count: state.chatErrors }) }));
    banners.replaceChildren(...nodes);
    banners.hidden = !nodes.length;
  }

  function subtitle(items) {
    const profiles = scopeProfiles();
    if (!items.length) return t('subtitleBase');
    const chats = new Set(items.map((item) => `${item.profile}/${item.sessionId}`)).size;
    const wider = profiles.some((name) => (state.index.profiles[name]?.covered || 0) > RECENT_LIMIT);
    const window = wider ? t('windowWider') : scopeName() === 'all' ? t('windowRecentAll', { count: RECENT_LIMIT }) : t('windowRecentOne', { count: RECENT_LIMIT });
    return t('subtitleCounts', { items: t('itemsCount', { count: items.length, value: ctx.fmt.num(items.length) }), chats: t('chatsCount', { count: chats }), window });
  }

  function renderPrimary() {
    const profiles = scopeProfiles();
    const remain = olderRemain(state.index, profiles);
    const busy = Boolean(state.run);
    const primary = frame.primary;
    if (!primary) return;
    if (busy) primary.set({ disabled: true, disabledReason: t('scanOlderBusy'), busy: state.run?.mode === 'older' });
    else if (!remain) primary.set({ disabled: true, disabledReason: t('scanOlderDone'), busy: false });
    else primary.set({ disabled: false, busy: false, title: t('scanOlderHint', { count: RECENT_LIMIT }) });
  }

  function emptyFor(all) {
    if (state.query.trim()) {
      return kit.emptyState({ icon: 'search', title: t('noMatchTitle', { query: state.query.trim() }), message: t('noMatchMessage'), actions: [{ label: t('clearSearch'), onClick: () => { search.clear(); } }] });
    }
    if (state.tab !== 'all' && all.length) {
      const [title, message, glyph] = EMPTY_KEYS[state.tab];
      return kit.emptyState({ icon: glyph, title: t(title), message: t(message) });
    }
    const actions = olderRemain(state.index, scopeProfiles()) ? [{ label: t('scanOlder'), icon: 'clock', onClick: () => { void scanOlder(); } }] : [];
    return kit.emptyState({ icon: 'library', title: t('emptyTitle'), message: t('emptyMessage'), actions });
  }

  function render() {
    state.lastRender = Date.now();
    clearTimeout(state.renderTimer);
    state.renderTimer = 0;
    renderProgress();
    renderBanners();
    renderPrimary();
    if (!state.loaded) {
      stage.replaceChildren(kit.skeleton({ kind: 'grid', count: 8 }));
      return;
    }
    const all = itemsForScope();
    const searched = searchItems(all, state.query);
    const counts = tabCounts(searched);
    state.counts = counts;
    for (const id of TABS) frame.setTabCount(id, state.loaded && (all.length || state.firstRunDone) ? counts[id] : null);
    const list = sortItems(filterTab(searched, state.tab), state.sort);
    state.shownItems = list;
    frame.setSubtitle(subtitle(all));
    const profiles = scopeProfiles();
    frame.setFreshness(state.run ? 'updating' : (lastLook(profiles) ? new Date(lastLook(profiles)) : null));
    if (!list.length) {
      const failedAll = !all.length && profiles.every((name) => state.errors.has(name));
      if (failedAll) {
        const error = state.errors.get(profiles[0]);
        for (const id of TABS) frame.setTabCount(id, null);
        banners.replaceChildren();
        banners.hidden = true;
        stage.replaceChildren(kit.errorState({ error, onRetry: () => { void startRun({ profiles }); } }));
        footnote.hidden = true;
        return;
      }
      if (!all.length && (state.run || !state.firstRunDone)) {
        stage.replaceChildren(kit.skeleton({ kind: 'grid', count: 8 }));
        footnote.hidden = true;
        return;
      }
      stage.replaceChildren(emptyFor(all));
      footnote.hidden = Boolean(state.query.trim());
      return;
    }
    footnote.hidden = false;
    if (stage.firstChild !== grid.el) stage.replaceChildren(grid.el);
    const keepScroll = frame.body.scrollTop;
    const focused = globalThis.document?.activeElement?.closest?.('.hs-lib-view [data-id]')?.dataset?.id || null;
    grid.render({ sections: groupItems(list, state.sort), view: state.view, selectedId: state.selectedId, scopeAll: scopeName() === 'all', root: frame.body });
    frame.body.scrollTop = keepScroll;
    if (focused) grid.focus(focused);
    if (state.pendingSelect) applySelect(state.pendingSelect);
    if (state.selectedId && inspector.isOpen()) {
      const fresh = all.find((item) => item.id === state.selectedId);
      if (!fresh) { /* keep the open inspector: the item may come back after the run */ }
    }
  }

  // ---------- selection ----------
  function select(item) {
    state.selectedId = item.id;
    state.pendingSelect = null;
    grid.setSelected(item.id);
    inspector.open(item);
  }

  function applySelect(id) {
    const all = itemsForScope();
    const item = all.find((entry) => entry.id === id) || all.find((entry) => entry.value === id);
    if (!item) { state.pendingSelect = id; return false; }
    state.pendingSelect = null;
    if (!filterTab([item], state.tab).length) selectTab('all');
    select(item);
    grid.node(item.id)?.scrollIntoView?.({ block: 'nearest' });
    return true;
  }

  async function handleParams(params = {}) {
    if (!params || typeof params !== 'object') return;
    if (typeof params.query === 'string') { state.query = params.query; search.set(params.query); }
    if (params.view === 'grid' || params.view === 'list') setView(params.view);
    if (SORTS.includes(params.sort)) { state.sort = params.sort; sortPopup.set(params.sort); }
    if (typeof params.query === 'string' || params.sort) render();
    const id = params.select || params.id;
    if (typeof id === 'string' && id) applySelect(id);
  }

  render();

  return {
    async show({ tab, params = {} } = {}) {
      state.visible = true;
      frame.refreshScope();
      if (!state.loaded) await loadIndex();
      if (tab && TABS.includes(tab)) { state.tab = tab; frame.setTab(tab); }
      thumbs.resume();
      render();
      await handleParams(params);
      const hadItems = itemsForScope().length > 0;
      if (hadItems) markReady();
      maybeRefresh('open');
      if (!state.run && !hadItems && !state.pending.profiles.size && !staleProfiles(scopeProfiles()).length) {
        state.firstRunDone = true;
        render();
        markReady();
      }
    },
    hide() {
      state.visible = false;
      clearTimeout(state.eventTimer);
      state.eventTimer = 0;
      if (state.run) stopRun({ quiet: true });
      thumbs.pause();
    },
    async refresh({ reason = 'manual' } = {}) { await refresh({ reason }); },
    ready,
    /**
     * fix3 (recheck2-3): agents Hermes stopped serving. The 'All agents' grid is rebuilt at once without them (it is
     * built from the served list, but only re-rendered on the next event), their list errors are dropped, an index
     * run that includes them stops quietly, and an open item of theirs closes. The saved index keeps their entries
     * (keyed by name, never shown while the name is not served). Returns whether anything changed.
     */
    forgetAgents(names = []) {
      const gone = new Set((Array.isArray(names) ? names : []).map((name) => String(name || '').trim()).filter(Boolean));
      if (!gone.size) return false;
      for (const name of gone) {
        state.errors.delete(name);
        state.pending.profiles.delete(name);
        state.pending.forceIds.delete(name);
        state.pending.removeIds.delete(name);
      }
      if (state.run && state.run.profiles?.some((name) => gone.has(name))) stopRun({ quiet: true });
      const current = inspector.isOpen() ? inspector.current() : null;
      if (current && gone.has(current.profile)) inspector.close();
      changed();
      if (state.loaded) render();
      return true;
    },
    debugState() {
      const all = state.loaded ? itemsForScope() : [];
      const run = state.run;
      return {
        profile: scopeName(),
        tab: state.tab,
        loaded: state.loaded,
        counts: {
          ...state.counts,
          total: all.length,
          shown: state.shownItems.length ? grid.shownCount() : 0, // an empty view leaves the grid as it was (w3check gap)
          rendered: state.shownItems.length,
          chats: chatCount(state.index, { profiles: scopeProfiles() }),
          chatErrors: state.chatErrors,
        },
        selected: state.selectedId,
        errors: [...state.errors.keys()],
        readOnlySkipped: [],
        indexing: run ? { mode: run.mode, phase: run.phase, done: run.done, total: run.total, profiles: run.profiles } : null,
        pending: [...state.pending.profiles],
        view: state.view,
        sort: state.sort,
        query: state.query,
        olderRemain: olderRemain(state.index, scopeProfiles()),
        lastLook: lastLook(scopeProfiles()),
        indexProfiles: Object.fromEntries(Object.entries(state.index.profiles).map(([name, entry]) => [name, { chats: Object.keys(entry.chats).length, covered: entry.covered, total: entry.total, listedAt: entry.listedAt }])),
        thumbs: thumbs.stats(),
        inspector: inspector.isOpen() ? inspector.currentId() : null,
      };
    },
    unmount() {
      state.visible = false;
      clearTimeout(state.eventTimer);
      clearTimeout(state.renderTimer);
      if (state.saveTimer) void saveNow();
      stopRun({ quiet: true });
      globalThis.removeEventListener?.('focus', onFocus);
      thumbs.dispose();
      grid.dispose();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
