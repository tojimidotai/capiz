// Capiz › Inbox (DESIGN §6.10, BUILD-PLAN §7 P-inbox). Results routines delivered to the Inbox, for every
// agent at once ("All agents", the default) or one agent; a list beside a read-only reader (L3 split).
//   Read:  RPC inbox.list {profile, limit:200} for EACH served agent in parallel (canonical; HA/gateway/
//          session_inbox.py 76-94), merged newest delivery first; per-agent failures show a banner and the rest renders;
//          -32601 everywhere → "This needs a newer Hermes" (toolbar hidden, badge hidden). Refresh 1.5 s after a
//          sessions.changed naming an agent, every 60 s while visible, on show and on Refresh.
//   Open:  selecting a row shows it in the reader and marks it read: inbox.read {profile, session_id} (optimistic,
//          rolled back with a toast on failure; it writes the shared read watermark, so Desktop and other Hermes apps see
//          it). "Mark as unread" → inbox.read {read:false}. A refresh already under way can't flip a fresh mark back.
//   New results: shared with the badge (watch.mjs): a native notification while the window isn't key, an in-app toast
//          when it is and the Inbox isn't on screen; never on an agent's first load.
// Read-only test: inbox.list is Tier A; opening an item never sends inbox.read (it writes) and Mark as unread/read is
// disabled with the reason. Deep link: router.go('inbox', {tab:'unread', params:{select:'<profile>/<session_id>'}}).

import { isAbort } from '../../api.mjs';
import { getLocale } from '../../i18n.mjs';
import * as model from './model.mjs';
import * as watch from './watch.mjs';
import { createReader } from './reader.mjs';

export const page = Object.freeze({
  id: 'inbox',
  title: 'Inbox',
  icon: 'inbox',
  scope: 'profile-or-all',
  tabs: Object.freeze([{ id: 'all', title: 'All' }, { id: 'unread', title: 'Unread' }]),
  defaultTab: 'all',
});

const POLL_MS = 60_000;
const EVENT_DEBOUNCE_MS = 1_500;
const LIST_TIMEOUT_MS = 20_000;
const OFFLINE_KINDS = ['offline', 'timeout', 'unavailable'];

export async function mount(root, ctx) {
  const { kit, t, fmt } = ctx;
  const h = kit.h;
  const state = {
    visible: false,
    loaded: false,
    at: 0,
    results: new Map(),          // profile → { items, error, at }
    req: new Map(),              // profile → latest request id
    reqId: 0,
    merged: model.mergeLists([]),
    unsupported: false,
    tab: 'all',
    query: '',
    selectedKey: null,
    keepKey: null,               // the open row stays in the Unread tab after it was read
    controller: null,            // own AbortController, renewed only after a hide (as the shell now does for ctx.signal)
    pollTimer: 0,
    eventTimer: 0,
    eventProfiles: new Set(),
    eventAll: false,
    stale: false,
    offlineBanner: null,
    readOnlySkipped: 0,
    markToken: 0,
    shown: 0,
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  // ---------- frame ----------
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), onInput: (value) => { state.query = value; renderList(); } });
  const frame = kit.pageFrame({
    page: 'inbox',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'inbox',
    scope: ctx.scope,
    tabs: [{ id: 'all', title: t('tabAll') }, { id: 'unread', title: t('tabUnread') }],
    tab: 'all',
    onTab: (id) => { setTab(id); ctx.noteTab(id); },
    overflow: () => [{ id: 'routines', title: t('openRoutines') }, { separator: true }, { id: 'refresh', title: t('refreshList') }],
    onOverflow: (id) => {
      if (id === 'routines') void ctx.router.go('routines');
      else if (id === 'refresh') void refresh({ reason: 'manual' });
    },
    toolbar: [search],
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l3',
  });
  frame.root.classList.add('hs-ib-frame');
  root.append(frame.root);

  const listEl = h('div', { class: 'hs-ib-list', role: 'list', aria: { label: t('listLabel') } });
  const listBanners = h('div', { class: 'hs-ib-banners' });
  const listBody = h('div', { class: 'hs-ib-listbody' });
  const listCol = h('div', { class: 'hs-ib-listcol' }, listBanners, listBody);
  const reader = createReader({
    ctx, t,
    actions: {
      back: () => closeReader({ focusRow: true }),
      openChat: (item) => openChat(item),
      newChat: (item, reply) => newChat(item, reply),
      toggleUnread: (item) => { void setUnread(item, !item.unread); },
      openRoutine: (item) => { void openRoutine(item); },
      refresh: () => { void refresh({ reason: 'manual' }); },
    },
  });
  const split = h('div', { class: 'hs-ib-split' }, listCol, reader.el);
  const full = h('div', { class: 'hs-ib-full' });
  frame.body.append(split);
  frame.watchScroll(listCol);
  frame.watchScroll(reader.scroller);

  // ---------- data ----------
  const served = () => {
    const names = ctx.api.profiles();
    return Array.isArray(names) && names.length ? names : ['default'];
  };

  function scopeName() {
    const value = ctx.scope.get();
    return value && value !== 'all' ? value : 'all';
  }

  function findItem(key) {
    return key ? state.merged.items.find((item) => item.key === key) || null : null;
  }

  async function fetchProfile(profile, signal) {
    const id = ++state.reqId;
    state.req.set(profile, id);
    const startedAt = Date.now();
    try {
      const payload = await ctx.api.rpc('inbox.list', { limit: model.LIST_LIMIT }, { profile, signal, timeoutMs: LIST_TIMEOUT_MS });
      return { profile, id, startedAt, ...model.normaliseList(payload, profile) };
    } catch (error) {
      if (isAbort(error)) return { profile, id, aborted: true };
      return { profile, id, startedAt, error };
    }
  }

  function remerge() {
    const names = served();
    for (const name of [...state.results.keys()]) if (!names.includes(name)) state.results.delete(name);
    watch.keepProfiles(names);
    const inputs = [];
    for (const name of names) {
      const entry = state.results.get(name);
      if (!entry) continue;
      inputs.push({ profile: name, items: entry.items ? model.applyPending(entry.items, watch.pending) : undefined, error: entry.error || null });
    }
    state.unsupported = model.allUnsupported(inputs);
    state.merged = model.mergeLists(inputs);
  }

  /** Load every served agent's Inbox (or only `only`), merge, render, badge. */
  async function loadAll({ only = null } = {}) {
    const names = served();
    const targets = only ? names.filter((name) => only.includes(name)) : names;
    if (!targets.length) return;
    if (!state.controller || state.controller.signal.aborted) state.controller = new AbortController();
    const signal = state.controller.signal;
    if (state.loaded) frame.setFreshness('updating');
    const results = await Promise.all(targets.map((profile) => fetchProfile(profile, signal)));
    let any = false;
    for (const result of results) {
      if (result.aborted || state.req.get(result.profile) !== result.id) continue;
      any = true;
      const previous = state.results.get(result.profile);
      if (result.error) {
        state.results.set(result.profile, { items: previous?.items || null, error: result.error, at: Date.now() });
      } else {
        state.results.set(result.profile, { items: result.items, error: null, at: Date.now() });
        model.prunePending(watch.pending, result.startedAt, [result.profile]);
        watch.observe(result.profile, result.items);
      }
    }
    if (!any) {
      if (state.loaded) frame.setFreshness(state.at ? new Date(state.at) : null);
      return;
    }
    remerge();
    state.loaded = true;
    state.stale = false;
    if (state.merged.loaded.length) state.at = Date.now();
    frame.setFreshness(state.at ? new Date(state.at) : null);
    render();
    pushBadge();
    resolveReady();
  }

  function unreadAll() {
    return state.merged.items.reduce((n, item) => n + (item.unread ? 1 : 0), 0);
  }

  function pushBadge() {
    if (state.unsupported) { ctx.badge.set({ count: null, tone: 'accent', dot: false, label: '' }); return; }
    if (!state.merged.loaded.length) return;
    const total = unreadAll();
    ctx.badge.set({ ...model.badgeFor(total), label: total ? t('badgeLabel', { count: total }) : '' });
  }

  function schedulePoll() {
    clearTimeout(state.pollTimer);
    // Paused while the window is hidden (integ-runtime F2); coming back reloads once and resumes.
    if (!state.visible || !kit.windowVisible()) return;
    state.pollTimer = setTimeout(async () => {
      if (!state.visible || !kit.windowVisible()) return;
      await loadAll();
      schedulePoll();
    }, POLL_MS);
  }
  kit.onWindowVisible(() => {
    if (!state.visible) return;
    void loadAll().then(() => schedulePoll(), () => schedulePoll());
  });

  function queueReload(profiles) {
    if (!state.visible) { state.stale = true; return; }
    if (Array.isArray(profiles) && profiles.length) for (const name of profiles) state.eventProfiles.add(String(name));
    else state.eventAll = true;
    clearTimeout(state.eventTimer);
    state.eventTimer = setTimeout(() => {
      const only = state.eventAll ? null : [...state.eventProfiles];
      state.eventProfiles.clear();
      state.eventAll = false;
      void loadAll({ only });
    }, EVENT_DEBOUNCE_MS);
  }

  ctx.events.on('sessions.changed', (event) => {
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : event;
    const profiles = Array.isArray(payload?.profiles) ? payload.profiles.filter((name) => typeof name === 'string' && name) : null;
    const mine = profiles && profiles.length ? profiles.filter((name) => served().includes(name)) : null;
    if (mine && !mine.length) return;
    queueReload(mine);
  });
  ctx.scope.onChange(() => {
    const scope = scopeName();
    if (scope !== 'all' && state.selectedKey && !state.selectedKey.startsWith(`${scope}/`)) closeReader({ focusRow: false });
    render();
  });

  // ---------- rendering ----------
  function setTab(id, { render: draw = true } = {}) {
    if (!model.TABS.includes(id)) return;
    state.tab = id;
    frame.setTab(id);
    if (draw) renderList();
  }

  function subtitleFor(counts) {
    if (!counts.total) return t('subtitleBase');
    return [t('subtitleBase'), counts.unread ? t('countUnread', { count: counts.unread }) : t('allRead')].join(' · ');
  }

  const rowCache = new Map(); // key → { sig, el }

  function rowLabel(item, when) {
    if (item.running) return t('rowLabelRunning', { name: item.jobName, agent: item.profile });
    return t(item.unread ? 'rowLabelUnread' : 'rowLabel', { name: item.jobName, agent: item.profile, time: when });
  }

  function rowFor(item, { scopeAll, now }) {
    const when = model.shortWhen(item.deliveredAt, { now, locale: getLocale() || undefined, yesterday: t('yesterday') });
    const selected = item.key === state.selectedKey;
    const sig = [item.jobName, item.preview, item.unread, item.running, item.deliveredAt, when, selected, scopeAll].join('\u0001');
    const cached = rowCache.get(item.key);
    if (cached && cached.sig === sig) return cached.el;
    const lead = item.running ? kit.spinner({ size: 10 }) : h('span', { class: 'hs-ib-dot', attrs: { 'aria-hidden': 'true' } });
    const top = h('span', { class: 'hs-ib-top' },
      h('span', { class: 'hs-ib-name', text: item.jobName || item.jobId || t('title') }),
      scopeAll ? h('span', { class: 'hs-ib-agent', text: item.profile }) : null,
      h('span', { class: 'hs-ib-time', text: when, title: item.deliveredAt ? fmt.dateTime(item.deliveredAt) : undefined }));
    const preview = item.running
      ? h('span', { class: 'hs-ib-preview is-running', text: t('running') })
      : h('span', { class: ['hs-ib-preview', !item.preview && 'is-empty'], text: model.plainPreview(item.preview) || t('noPreview') });
    const button = h('button', {
      class: ['hs-ib-row', item.unread && 'is-unread', item.running && 'is-running', selected && 'is-selected'],
      dataset: { key: item.key },
      aria: { current: selected ? 'true' : 'false', label: rowLabel(item, when) },
      on: { click: () => select(item.key) },
    }, h('span', { class: 'hs-ib-lead' }, lead), h('span', { class: 'hs-ib-text' }, top, preview));
    const el = h('div', { class: 'hs-ib-item', role: 'listitem' }, button);
    kit.contextMenu(el, () => menuFor(findItem(item.key) || item));
    rowCache.set(item.key, { sig, el });
    return el;
  }

  function renderBanners(scope) {
    const scopeAll = scope === 'all';
    const failures = Object.entries(state.merged.errors).filter(([profile, error]) => (scopeAll || profile === scope) && error?.kind !== 'unknown_method');
    listBanners.replaceChildren(...failures.map(([profile, error]) => {
      const retry = kit.button({ label: ctx.common('retry'), size: 'small', onClick: () => { void loadAll({ only: [profile] }); } });
      const reason = [kit.errorTitle(error), String(error?.fullMessage ?? error?.message ?? '')].filter(Boolean).join(': ');
      return h('div', { class: 'hs-ib-banner', role: 'alert', title: reason }, kit.icon('warning', { size: 14 }),
        h('span', { class: 'hs-ib-banner-text', text: t('agentFailed', { agent: profile }) }), retry);
    }));
    listBanners.hidden = !failures.length;
  }

  function emptyFor(kind, scope) {
    if (kind === 'nomatch') {
      return kit.emptyState({ icon: 'search', title: t('noMatchTitle', { query: state.query.trim() }), message: t('noMatchMessage'),
        actions: [{ label: t('clearSearch'), onClick: () => { search.clear(); state.query = ''; renderList(); } }] });
    }
    if (kind === 'caughtup') {
      return kit.emptyState({ icon: 'check', title: t('caughtUpTitle'), message: t('caughtUpMessage'),
        actions: [{ label: t('showAll'), onClick: () => { setTab('all'); ctx.noteTab('all'); } }] });
    }
    return kit.emptyState({
      icon: 'inbox',
      title: scope === 'all' ? t('emptyTitle') : t('emptyAgentTitle', { agent: scope }),
      message: t('emptyMessage'),
      actions: [{ label: t('openRoutines'), icon: 'routines', onClick: () => { void ctx.router.go('routines'); } }],
    });
  }

  function showFull(node) {
    full.replaceChildren(node);
    if (frame.body.firstChild !== full || frame.body.childNodes.length !== 1) frame.body.replaceChildren(full);
    frame.watchScroll(full);
  }

  function showSplit() {
    if (frame.body.firstChild !== split || frame.body.childNodes.length !== 1) frame.body.replaceChildren(split);
  }

  // rev a11y-perf-1: the 60 s refresh rebuilds the list or its empty state ("Open Routines"); a control with keyboard
  // focus gets it back in the new markup.
  function renderList() {
    kit.keepFocus(frame.body, renderListNow);
  }

  function renderListNow() {
    const scope = scopeName();
    const scopeAll = scope === 'all';
    const now = Date.now();
    const inScope = model.scopeItems(state.merged.items, scope);
    const rows = model.visibleItems(state.merged.items, { scope, tab: state.tab, query: state.query, keep: state.keepKey });
    state.shown = rows.length;
    if (!state.loaded) {
      showSplit();
      listBody.replaceChildren(kit.skeleton({ kind: 'rows', count: 6 }));
      listBanners.hidden = true;
      return;
    }
    if (state.unsupported) {
      showFull(kit.emptyState({ icon: 'puzzle', title: t('unsupportedTitle'), message: t('unsupportedMessage') }));
      return;
    }
    const relevant = Object.entries(state.merged.errors).filter(([profile]) => scopeAll || profile === scope);
    const expected = scopeAll ? served().length : 1;
    const failedAll = relevant.length >= expected && !inScope.length && !state.merged.loaded.some((profile) => scopeAll || profile === scope);
    if (failedAll) {
      const [, error] = relevant[0];
      showFull(kit.errorState({ error, onRetry: () => { void refresh({ reason: 'retry' }); } }));
      return;
    }
    if (!inScope.length && !state.query.trim()) {
      renderBanners(scope);
      if (!listBanners.hidden) {
        showSplit();
        listBody.replaceChildren(emptyFor('empty', scope));
      } else {
        showFull(emptyFor('empty', scope));
      }
      return;
    }
    showSplit();
    renderBanners(scope);
    if (!rows.length) {
      listBody.replaceChildren(emptyFor(state.query.trim() ? 'nomatch' : 'caughtup', scope));
      return;
    }
    const focusedKey = document.activeElement?.closest?.('.hs-ib-row')?.dataset?.key || null;
    const keep = new Set(rows.map((item) => item.key));
    for (const key of [...rowCache.keys()]) if (!keep.has(key)) rowCache.delete(key);
    listEl.replaceChildren(...rows.map((item) => rowFor(item, { scopeAll, now })));
    if (listBody.firstChild !== listEl) listBody.replaceChildren(listEl);
    if (focusedKey) rowButton(focusedKey)?.focus({ preventScroll: true });
  }

  function rowButton(key) {
    return key ? listEl.querySelector(`.hs-ib-row[data-key="${CSS.escape(key)}"]`) : null;
  }

  function renderReader() {
    const scope = scopeName();
    const item = findItem(state.selectedKey);
    if (state.selectedKey && !item && state.loaded) {
      // The open result left the list (deleted, or past the newest 200): close it.
      closeReader({ focusRow: false, draw: false });
    }
    split.classList.toggle('has-open', Boolean(item));
    if (!item) {
      // "N results are waiting" counts finished results only: a run still going is not waiting yet (w3check gap).
      const scoped = model.scopeItems(state.merged.items, scope);
      reader.clear({
        unread: scoped.filter((item) => item.unread && !item.running).length,
        running: scoped.filter((item) => item.unread && item.running).length,
        blank: !state.loaded,
      });
      return;
    }
    if (reader.key() === item.key) reader.update(item, { scopeAll: scope === 'all' });
    else reader.show(item, { scopeAll: scope === 'all' });
  }

  function renderOffline() {
    const entries = [...state.results.values()];
    const offline = entries.length > 0 && entries.every((entry) => entry.error && OFFLINE_KINDS.includes(entry.error.kind)) && entries.some((entry) => entry.items);
    frame.root.classList.toggle('hs-ib-offline', offline);
    if (offline && !state.offlineBanner) {
      state.offlineBanner = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh({ reason: 'retry' }); } } });
    } else if (!offline && state.offlineBanner) {
      state.offlineBanner();
      state.offlineBanner = null;
    }
  }

  function render() {
    const scope = scopeName();
    frame.root.classList.toggle('is-unsupported', state.loaded && state.unsupported);
    if (state.loaded) {
      if (state.unsupported) {
        frame.setSubtitle(t('subtitleUnsupported'));
        frame.setTabCount('unread', null);
      } else {
        const counts = model.countItems(model.scopeItems(state.merged.items, scope));
        frame.setSubtitle(subtitleFor(counts));
        frame.setTabCount('unread', counts.unread || null);
      }
    }
    renderList();
    if (!state.unsupported) renderReader();
    renderOffline();
  }

  // ---------- selection, read state ----------
  function select(key, { user = true } = {}) {
    const item = findItem(key);
    if (!item) return;
    const changed = state.selectedKey !== key;
    state.selectedKey = key;
    if (changed) state.keepKey = key;
    renderList();
    renderReader();
    if (user && changed && frame.root.classList.contains('is-narrow')) setTimeout(() => reader.focusBack(), 30);
    if (user && item.unread) markOpened(item);
  }

  function closeReader({ focusRow = false, draw = true } = {}) {
    const key = state.selectedKey;
    state.selectedKey = null;
    state.keepKey = null;
    if (draw) {
      renderList();
      renderReader();
    }
    if (focusRow && key) setTimeout(() => rowButton(key)?.focus({ preventScroll: false }), 0);
  }

  function markOpened(item) {
    if (ctx.readOnly) { state.readOnlySkipped += 1; return; } // inbox.read writes the shared watermark (refused live)
    void setUnread(item, false);
  }

  async function setUnread(item, unread) {
    if (ctx.readOnly || !item) return;
    const token = ++state.markToken;
    model.beginMark(watch.pending, item.key, unread, token);
    remerge();
    render();
    pushBadge();
    try {
      await ctx.api.rpc('inbox.read', unread ? { session_id: item.sessionId, read: false } : { session_id: item.sessionId }, { profile: item.profile });
      model.settleMark(watch.pending, item.key, token, { ok: true, at: Date.now() });
    } catch (error) {
      const mine = model.settleMark(watch.pending, item.key, token, { ok: false });
      remerge();
      render();
      pushBadge();
      if (!mine || isAbort(error)) return;
      const name = item.jobName || item.jobId;
      if (error?.kind === 'not_found') {
        ctx.toast({ kind: 'info', title: t(unread ? 'markUnreadFailed' : 'markFailed', { name }), detail: t('goneMessage') });
        void loadAll({ only: [item.profile] });
        return;
      }
      ctx.toast({ kind: 'error', title: t(unread ? 'markUnreadFailed' : 'markFailed', { name }), detail: String(error?.fullMessage ?? error?.message ?? '') });
    }
  }

  function menuFor(item) {
    if (!item) return [];
    return [
      { id: 'open', title: t('openAsChat'), onSelect: () => openChat(item) },
      { id: 'new-chat', title: t('newChatAbout'), enabled: !(item.running && !item.preview), onSelect: () => newChat(item, reader.reply(item.key)) },
      { separator: true },
      { id: 'toggle-read', title: item.unread ? t('markRead') : t('markUnread'), enabled: !ctx.readOnly, onSelect: () => setUnread(item, !item.unread) },
      { id: 'routine', title: t('openRoutine'), enabled: Boolean(item.jobId), onSelect: () => openRoutine(item) },
    ];
  }

  // ---------- actions ----------
  function openChat(item) {
    return ctx.app.openSession(item.sessionId, { profile: item.profile });
  }

  function newChat(item, reply) {
    const when = item.deliveredAt ? fmt.dateTime(item.deliveredAt, { style: 'medium' }) : '';
    return ctx.app.newChat({ profile: item.profile, draft: model.chatDraft(item, reply, { t, when }) });
  }

  async function openRoutine(item) {
    if (!item?.jobId) return;
    try {
      // Tier A read (GET /api/cron/jobs/{id}): a deleted routine gets a note instead of an empty Routines page.
      await ctx.api.rest(`/api/cron/jobs/${encodeURIComponent(item.jobId)}`, { profile: item.profile });
    } catch (error) {
      if (isAbort(error)) return;
      if (error?.kind === 'not_found') {
        ctx.toast({ kind: 'info', title: t('routineGone'), detail: t('routineGoneDetail', { name: item.jobName || item.jobId }) });
        return;
      }
      // Anything else (offline, an older Hermes): go anyway; the Routines page explains its own state.
    }
    await ctx.router.go('routines', { params: { select: `${item.profile}/${item.jobId}` } });
  }

  async function refresh({ reason = 'manual' } = {}) {
    void reason;
    await loadAll();
  }

  async function handleParams(params = {}) {
    if (!params || typeof params !== 'object') return;
    if (typeof params.query === 'string') { state.query = params.query; search.set(params.query); renderList(); }
    let key = typeof params.select === 'string' ? params.select : null;
    if (!key && typeof params.session === 'string') key = model.itemKey(params.profile || ctx.api.active() || 'default', params.session);
    if (!key) return;
    let item = findItem(key);
    if (!item && state.loaded) {
      // A notification click can name a result newer than the list on screen: read the lists once more.
      await loadAll().catch(() => {});
      item = findItem(key);
    }
    if (!item) return;
    const scope = scopeName();
    if (scope !== 'all' && scope !== item.profile) ctx.scope.set('all');
    select(key);
    rowButton(key)?.scrollIntoView?.({ block: 'nearest' });
  }

  // Esc closes the reader (DESIGN §3.5): back to the list on a narrow window, and the split's reader at full width too,
  // with focus on the row (integ-matrix-a); the search field handles its own Esc first.
  frame.root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!split.classList.contains('has-open')) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select')) return;
    event.preventDefault();
    closeReader({ focusRow: true });
  });

  // Keyboard: ↑/↓ move between rows (and follow with the reader when one is open), Home/End.
  listEl.addEventListener('keydown', (event) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const rowsNow = [...listEl.querySelectorAll('.hs-ib-row')];
    const index = rowsNow.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? rowsNow[0] : event.key === 'End' ? rowsNow[rowsNow.length - 1]
      : rowsNow[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    next.focus();
    if (state.selectedKey && !frame.root.classList.contains('is-narrow')) select(next.dataset.key);
  });

  render();

  return {
    async show({ tab, params = {} } = {}) {
      state.visible = true;
      frame.refreshScope();
      if (tab && model.TABS.includes(tab) && tab !== state.tab) setTab(tab, { render: false });
      if (!state.controller || state.controller.signal.aborted) state.controller = new AbortController();
      const loading = loadAll();
      if (!state.loaded) await loading.catch(() => {});
      else render();
      await handleParams(params);
      schedulePoll();
    },
    hide() {
      state.visible = false;
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
      try { state.controller?.abort(); } catch { /* ignore */ }
      state.controller = null;
      reader.abort();
    },
    async refresh({ reason = 'manual' } = {}) { await refresh({ reason }); },
    ready,
    /**
     * fix3 (recheck2-3): agents Hermes stopped serving. Their items and load errors are dropped at once (the 'All
     * agents' list and the badge never show a gone agent's results until the next poll); an open item of theirs
     * closes. Returns whether anything was dropped.
     */
    forgetAgents(names = []) {
      const gone = new Set((Array.isArray(names) ? names : []).map((name) => String(name || '').trim()).filter(Boolean));
      if (!gone.size) return false;
      let dropped = false;
      for (const name of gone) {
        if (state.results.delete(name)) dropped = true;
        state.req.delete(name);
        state.eventProfiles.delete(name);
      }
      if (state.selectedKey && gone.has(String(state.selectedKey).split('/')[0])) {
        closeReader({ focusRow: false, draw: false });
        dropped = true;
      }
      if (!dropped) return false;
      remerge();
      render();
      pushBadge();
      return true;
    },
    debugState() {
      const scope = scopeName();
      const counts = model.countItems(model.scopeItems(state.merged.items, scope));
      return {
        profile: scope,
        tab: state.tab,
        loaded: state.loaded,
        counts: { ...counts, shown: state.shown, agents: state.merged.loaded.length, badge: state.unsupported ? null : unreadAll() },
        selected: state.selectedKey,
        errors: Object.keys(state.merged.errors),
        readOnlySkipped: state.readOnlySkipped ? ['inbox.read'] : [],
        readOnlySkippedCount: state.readOnlySkipped,
        unsupported: state.unsupported,
        reader: reader.state(),
        pending: [...watch.pending.keys()],
        query: state.query,
        notices: watch.recentNotices(),
      };
    },
    unmount() {
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
      state.visible = false;
      try { state.controller?.abort(); } catch { /* ignore */ }
      reader.abort();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
