// Capiz › Kanban (DESIGN §6.8, BUILD-PLAN §7 P-kanban; research market-plugins-kanban §5). The bundled Kanban
// plugin's boards: shared by every agent (one store, kanban_db.py 401-409), so the header says so instead of a picker;
// `?profile=` is the shared page scope and only changes Hermes' per-agent config reads and the plugin's on/off switch.
//   Read:  GET /api/plugins/kanban/{workflow, boards, config, profiles} then /board?board=<remembered>; the live event
//          socket /events?board=&since=<latest_event_id>&profile= (events.mjs). Frames refresh the board (300 ms debounce)
//          and an open card; worker outcomes notify (a toast while Capiz is in front, a macOS notification otherwise).
//   Write: moves PATCH /tasks/{id} {status} (optimistic, rolled back with Hermes' message), leaving Running asks first;
//          New card POST /tasks; assign PATCH {assignee} or, for a running card, POST /tasks/{id}/reassign with
//          ?profile=<assignee> so the body's profile matches the ticket (§0.9); reclaim, terminate, comments, archive,
//          delete; boards create / rename / archive. No automatic /dispatch nudge (product decision): Ready cards
//          start on Hermes' own minute tick; "Start ready cards now…" in the overflow asks first.
//   Off:   404 "Plugin not found" (or the socket closing 1008 while REST says so) → "Kanban is turned off" with
//          Turn on in Hermes Market (router.go('market', {tab:'installed', params:{select:'kanban'}})).
// Read-only test: every read here is Tier A (BUILD-PLAN §8.2/8.3); the socket is allowed and Capiz never sends on it;
// drag, the composer and every write are disabled with the reason.
// Stage 3 (D1 s3-adopt, EXTRAS §E4.2/§E4.3): the macOS notice is built with lib/notify-text.mjs and carries
// `kind: 'kanban'`: "Card done: <card>" or "Card blocked: <card>" (cleaned, secret-masked card title) with Capiz's own
// line for what happened; the in-app toast is unchanged.

import { buildNotification } from '../../../lib/notify-text.mjs';
import { isAbort } from '../../api.mjs';
import { studioListener, rediscoverStudioGateway } from '../../../lib/gateway-native.mjs';
import { normaliseWorkflow, canDrop, moveNeedsConfirm, moveBody, landedElsewhere, validTargets } from './dnd.mjs';
import * as model from './model.mjs';
import { createEventClient, socketUrl, planFrame, cursorAfterBoard } from './events.mjs';
import { createBoard } from './board.mjs';
import { createDrawer } from './drawer.mjs';
import { openNewCard } from './new-card.mjs';
import { openBoardSheet } from './boards.mjs';

export const page = Object.freeze({
  id: 'kanban',
  title: 'Kanban',
  icon: 'kanban',
  scope: 'shared',
});

const ICONS = {
  'kanban:triage': '<path d="M8 2.25 13.75 8 8 13.75 2.25 8z"/>',
  'kanban:todo': '<circle cx="8" cy="8" r="5.5"/>',
  'kanban:running': '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2.25" fill="currentColor" stroke="none"/>',
  'kanban:flag': '<path d="M4 14V2.75"/><path d="M4 3.25h7.75l-1.75 2.5 1.75 2.5H4"/>',
  'kanban:subtasks': '<path d="m2.5 4.25 1.25 1.25L6 3.25"/><path d="M8.25 4.25h5.25"/><path d="m2.5 10.75 1.25 1.25L6 9.75"/><path d="M8.25 10.75h5.25"/>',
};

const NOTIFY_KEY = { completed: 'notifyCompleted', blocked: 'notifyBlocked', crashed: 'notifyCrashed', gave_up: 'notifyGaveUp', timed_out: 'notifyTimedOut', block_loop_detected: 'notifyLoop' };

/**
 * The native notice text for a worker outcome (kind 'kanban'): a finished card reads "Card done: <card>", every other
 * outcome "Card blocked: <card>" with Capiz's own line for what happened (`line`, e.g. "A worker crashed"). Never the
 * worker's output. Exported for the node tests.
 */
export function kanbanNoticeText(kind, cardTitle, line = '') {
  const done = kind === 'completed';
  const shown = buildNotification('kanban', { card: String(cardTitle || ''), status: done ? 'done' : 'blocked', detail: done || kind === 'blocked' ? '' : String(line || '') });
  return { kind: 'kanban', title: shown.title, body: shown.body };
}
const BOARD_DEBOUNCE_MS = 300;
const STALE_MS = 60_000;
const TICK_MS = 30_000;
const BASE = '/api/plugins/kanban';

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  kit.registerIcons(ICONS);
  const store = ctx.store;
  const enc = encodeURIComponent;

  const state = {
    visible: false,
    loaded: false,
    mode: 'loading',          // loading | ready | off | error
    error: null,
    workflow: normaliseWorkflow(null),
    boards: [],
    serverCurrent: 'default',
    slug: String(await store.get('board', '').catch(() => '') || ''),
    board: null,
    roster: [],
    config: null,
    lanes: await store.get('lanes', null).catch(() => null),
    showArchived: Boolean(await store.get('showArchived', false).catch(() => false)),
    collapsed: new Set(await store.get('collapsedLanes', []).catch(() => []) || []),
    query: '',
    agent: '',
    selectedId: null,
    pending: new Set(),
    own: new Map(),
    loadCtl: null,
    boardCtl: null,
    boardTimer: 0,
    tickTimer: 0,
    stale: false,
    lastRefreshAt: 0,
    loadedProfile: null,
    liveBanner: null,
    offlineBanner: null,
    deferred: false,
    closedAt: 0,
    liveWasDown: false,
    notifications: [],
    lastRefusal: null,
    lastMove: null,
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  const served = () => {
    const names = ctx.api.profiles();
    return Array.isArray(names) && names.length ? names : ['default'];
  };
  const scopeName = () => ctx.scope.get() || ctx.api.active() || 'default';
  const statusName = (key) => model.columnTitle(key, t, state.workflow.columns.find((c) => c.key === key)?.label);
  const currentBoard = () => state.boards.find((b) => b.slug === state.slug) || null;
  const boardName = () => currentBoard()?.name || state.slug || 'default';

  // ---------- frame ----------
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), onInput: (text) => { state.query = text; render(); } });
  const agentPopup = kit.popup({ label: t('agentLabel'), prefix: `${t('agentLabel')}:`, items: agentItems(), value: '', onChange: (id) => { state.agent = id; render(); } });
  const lanesToggle = kit.toggle({ checked: false, label: t('lanesToggle'), showLabel: true, onChange: (next) => { state.lanes = next; store.set('lanes', next).catch(() => {}); render(); } });
  const archivedToggle = kit.toggle({ checked: state.showArchived, label: t('archivedToggle'), showLabel: true, onChange: (next) => {
    state.showArchived = next;
    store.set('showArchived', next).catch(() => {});
    void loadBoard({ quiet: true });
  } });
  const opts = h('div', { class: 'hs-kb-opts' }, lanesToggle.el, archivedToggle.el);
  const boardPopup = kit.popup({ label: t('boardLabel'), prefix: t('boardPrefix'), items: boardItems(), value: state.slug || 'default', icon: 'kanban', onChange: (id) => {
    if (id === '__new') { boardPopup.set(state.slug); void newBoard(); return; }
    void switchBoard(id);
  } });
  boardPopup.el.classList.add('hs-kb-boardpick');

  const frame = kit.pageFrame({
    page: 'kanban',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'kanban',
    scope: ctx.scope,
    primary: { label: t('newCard'), icon: 'plus', onClick: () => openNew() },
    actions: [boardPopup],
    overflow: () => overflowItems(),
    onOverflow: (id) => onOverflow(id),
    toolbar: [search, agentPopup, opts],
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l4',
  });
  frame.root.classList.add('hs-kb-frame');
  root.append(frame.root);

  const board = createBoard({
    ctx, t,
    onOpen: (task) => select(task.id),
    onMove: (task, to) => { void moveCard(task, to, { source: 'drag' }); },
    onRefused: (task, to, reason) => refused(task, to, reason),
    menuFor: (task) => cardMenu(task),
    onDragEnd: () => { if (state.deferred) { state.deferred = false; render(); } },
  });
  const notice = h('div', { class: 'hs-kb-notice', hidden: true });
  const overlay = h('div', { class: 'hs-kb-overlay', hidden: true });
  const stage = h('div', { class: 'hs-kb-stage' }, board.el, overlay);
  const content = h('div', { class: 'hs-kb-content' }, notice, stage);
  frame.body.append(content);
  frame.watchScroll(board.scroller);

  const drawer = createDrawer({
    ctx, t, frame,
    context: () => ({ board: state.slug, workflow: state.workflow, served: served(), roster: state.roster, boardName: boardName() }),
    actions: drawerActions(),
    onClose: () => { state.selectedId = null; renderBoard(); },
  });

  // ---------- live events ----------
  const client = createEventClient({
    WebSocketImpl: globalThis.WebSocket,
    urlFor: ({ board: slug, since, profile }) => socketUrl(studioListener(), { board: slug, since, profile }),
    onEvents: (fresh) => handleEvents(fresh),
    onStatus: (status, info) => onLiveStatus(status, info),
  });

  function onLiveStatus(status, info) {
    if (status === 'live') {
      closeLiveBanner();
      if (state.liveWasDown) { state.liveWasDown = false; scheduleBoardRefresh(0); }
      return;
    }
    if (status === 'retrying') {
      state.liveWasDown = true;
      if (info.attempt >= 2) {
        showLiveBanner(t('livePaused'));
        if (info.attempt === 2) void loadBoard({ quiet: true, probe: true });
        // Hermes may have restarted on another port: ask the control socket once (shared, rate-limited pass).
        void rediscoverStudioGateway({ reason: 'kanban-events' }).catch(() => {});
      }
      return;
    }
    if (status === 'closed') {
      state.liveWasDown = true;
      state.closedAt = Date.now();
      // 1008: the plugin went off for this agent, or the board was archived. A board read tells which.
      void loadAll({ reason: 'socket-closed', quiet: true }).then(() => {
        if (state.mode === 'ready' && client.status() === 'closed') showLiveBanner(t('liveClosed'));
      });
    }
  }

  function showLiveBanner(text) {
    if (state.mode !== 'ready') return;
    if (state.liveBanner?.text === text) return;
    closeLiveBanner();
    const close = frame.showBanner({ tone: 'warn', text, action: { label: t('liveReconnect'), onClick: () => { closeLiveBanner(); reconnect(); } } });
    state.liveBanner = { text, close };
  }

  function closeLiveBanner() {
    state.liveBanner?.close?.();
    state.liveBanner = null;
  }

  function reconnect() {
    const since = client.cursor() ?? state.board?.latestEventId ?? null;
    client.connect({ board: state.slug, profile: scopeName(), since });
  }

  function ensureSocket(cursor, force = false) {
    if (state.mode !== 'ready') return;
    const target = client.target();
    const profile = scopeName();
    const status = client.status();
    // A socket Hermes just closed (1008) for a board and agent that still read fine is not redialled in a loop: the
    // banner offers Reconnect instead. A new board or agent always dials.
    const closedNow = status === 'closed' && Date.now() - (state.closedAt || 0) < 15_000;
    if (force || !target || target.board !== state.slug || target.profile !== profile || status === 'idle' || (status === 'closed' && !closedNow)) {
      client.connect({ board: state.slug, profile, since: cursor });
    } else if (client.cursor() === null && cursor !== null) {
      client.setCursor(cursor);
    }
  }

  function handleEvents(fresh) {
    const plan = planFrame(fresh, { openTaskId: drawer.isOpen() ? drawer.taskId() : null, own: state.own, now: Date.now() });
    if (plan.heartbeats.length && state.board) {
      for (const beat of plan.heartbeats) {
        state.board = model.patchHeartbeat(state.board, beat.taskId, beat.at);
        if (state.visible && state.mode === 'ready') board.updateCard(state.board.byId.get(beat.taskId), Math.floor(Date.now() / 1000));
      }
    }
    for (const note of plan.notifications) notify(note);
    if (!state.visible) {
      if (plan.refreshBoard) state.stale = true;
      return;
    }
    if (plan.refreshBoard) scheduleBoardRefresh(BOARD_DEBOUNCE_MS);
    if (plan.refreshDrawer) scheduleDrawerRefresh();
  }

  let drawerTimer = 0;
  function scheduleDrawerRefresh() {
    clearTimeout(drawerTimer);
    drawerTimer = setTimeout(() => { if (drawer.isOpen()) void drawer.refresh({ quiet: true }); }, BOARD_DEBOUNCE_MS);
  }

  function notify({ kind, tone, taskId }) {
    const title = t(NOTIFY_KEY[kind] || 'notifyCompleted');
    const task = state.board?.byId?.get(taskId);
    const detail = task?.title || taskId;
    const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
    const via = focused ? 'toast' : 'native';
    state.notifications.unshift({ kind, taskId, via, at: Date.now() });
    state.notifications.length = Math.min(state.notifications.length, 20);
    if (focused) {
      ctx.toast({ kind: tone, title, detail, action: { label: t('notifyShow'), onClick: () => { void ctx.router.go('kanban', { params: { select: taskId } }); } } });
    } else {
      // A click opens this card on the Kanban page (NOTIFY CONTRACT: native answers with open-page {page, params,
      // profile}); the board rides along so the card shows even after a board switch.
      const shown = kanbanNoticeText(kind, detail, title);
      globalThis.HSNative?.call?.('notify', { title: shown.title, body: shown.body, kind: shown.kind, id: `kanban-${taskId}-${kind}`, page: 'kanban', params: { select: taskId, board: state.slug || 'default' }, profile: scopeName() })?.catch?.(() => {});
    }
  }

  // ---------- data ----------
  function rest(path, opts = {}) {
    return ctx.api.rest(`${BASE}${path}`, opts);
  }

  async function loadAll({ reason = 'open', quiet = false } = {}) {
    state.loadCtl?.abort();
    const controller = new AbortController();
    state.loadCtl = controller;
    const signal = controller.signal;
    if (state.loaded) frame.setFreshness('updating');
    const profile = scopeName();
    const results = await Promise.allSettled([
      rest('/workflow', { signal }),
      rest('/boards', { signal }),
      rest('/config', { signal }),
      rest('/profiles', { signal }),
    ]);
    if (signal.aborted || state.loadCtl !== controller) return;
    const [wf, boards, config, profiles] = results;
    const errors = results.filter((r) => r.status === 'rejected' && !isAbort(r.reason)).map((r) => r.reason);
    if (results.some((r) => r.status === 'rejected' && isAbort(r.reason))) return;
    if (errors.some(model.isPluginOff)) { setOff(); return; }
    if (wf.status === 'rejected' && boards.status === 'rejected') {
      failed(errors[0], { quiet });
      return;
    }
    if (wf.status === 'fulfilled') state.workflow = normaliseWorkflow(wf.value);
    if (boards.status === 'fulfilled') {
      state.boards = (Array.isArray(boards.value?.boards) ? boards.value.boards : []).filter((b) => b && b.slug && !b.archived);
      state.serverCurrent = String(boards.value?.current || 'default');
    }
    if (config.status === 'fulfilled' && config.value && typeof config.value === 'object') state.config = config.value;
    if (profiles.status === 'fulfilled') state.roster = (Array.isArray(profiles.value?.profiles) ? profiles.value.profiles : []).map((p) => String(p?.name || '')).filter(Boolean);
    state.loadedProfile = profile;
    if (!state.slug || !state.boards.some((b) => b.slug === state.slug)) {
      const fallback = state.boards.some((b) => b.slug === state.serverCurrent) ? state.serverCurrent : 'default';
      if (state.slug && state.slug !== fallback && boards.status === 'fulfilled' && reason !== 'open') toastBoardGone();
      state.slug = fallback;
      store.set('board', state.slug).catch(() => {});
    }
    boardPopup.setItems(boardItems());
    boardPopup.set(state.slug);
    await loadBoard({ quiet: quiet || state.loaded, signal });
    void reason;
  }

  async function loadBoard({ quiet = false, probe = false, signal = null } = {}) {
    if (!state.slug) state.slug = 'default';
    let controller = null;
    if (!signal) {
      state.boardCtl?.abort();
      controller = new AbortController();
      state.boardCtl = controller;
      signal = controller.signal;
    }
    if (state.loaded && !quiet) frame.setFreshness('updating');
    const slug = state.slug;
    const sentCursor = client.status() === 'live' ? client.cursor() : null;
    let raw;
    try {
      raw = await rest('/board', { query: { board: slug, include_archived: state.showArchived ? 'true' : undefined }, signal });
    } catch (error) {
      if (isAbort(error) || signal.aborted) return;
      if (model.isPluginOff(error)) { setOff(); return; }
      if (model.isBoardGone(error) && slug !== 'default') {
        toastBoardGone();
        state.slug = 'default';
        store.set('board', 'default').catch(() => {});
        boardPopup.set('default');
        drawer.close();
        await loadAll({ reason: 'board-gone', quiet: true });
        return;
      }
      if (probe) return;
      failed(error, { quiet: quiet && state.loaded });
      return;
    } finally {
      if (controller && state.boardCtl === controller) state.boardCtl = null;
    }
    if (signal.aborted || slug !== state.slug) return;
    const wasOff = state.mode === 'off';
    state.board = model.normaliseBoard(raw, state.workflow);
    state.loaded = true;
    state.mode = 'ready';
    state.error = null;
    state.stale = false;
    state.lastRefreshAt = Date.now();
    closeOffline();
    frame.setFreshness(new Date(state.lastRefreshAt));
    agentPopup.setItems(agentItems());
    if (!state.board.assignees.includes(state.agent) && state.agent && state.agent !== model.UNASSIGNED) { state.agent = ''; agentPopup.set(''); }
    const live = client.status() === 'live';
    const plan = cursorAfterBoard(client.cursor(), state.board.latestEventId, { live, sentCursor });
    ensureSocket(plan.cursor, plan.reconnect || wasOff);
    pushBadge();
    render();
    resolveReady();
  }

  function setOff() {
    state.mode = 'off';
    state.board = null;
    state.loaded = true;
    frame.setFreshness(null);
    client.close();
    closeLiveBanner();
    drawer.close();
    ctx.badge.set(null);
    render();
    resolveReady();
  }

  function failed(error, { quiet = false } = {}) {
    if (quiet && state.board) {
      // Keep the last board on screen; say Hermes isn't answering (offline) or show the problem once.
      if (['offline', 'timeout', 'unavailable'].includes(error?.kind)) showOffline();
      else ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
      frame.setFreshness(state.lastRefreshAt ? new Date(state.lastRefreshAt) : null);
      return;
    }
    state.mode = 'error';
    state.error = error;
    state.loaded = true;
    frame.setFreshness(null);
    render();
    resolveReady();
  }

  function showOffline() {
    frame.root.classList.add('hs-kb-offline');
    if (state.offlineBanner) return;
    state.offlineBanner = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { closeOffline(); void refresh({ reason: 'retry' }); } } });
  }

  function closeOffline() {
    frame.root.classList.remove('hs-kb-offline');
    state.offlineBanner?.();
    state.offlineBanner = null;
  }

  function scheduleBoardRefresh(ms = BOARD_DEBOUNCE_MS) {
    clearTimeout(state.boardTimer);
    state.boardTimer = setTimeout(() => {
      if (!state.visible) { state.stale = true; return; }
      void loadBoard({ quiet: true });
    }, ms);
  }

  function pushBadge() {
    if (!state.board) return;
    const badge = model.badgeFor(state.board);
    const label = badge.dot ? t('badgeCritical') : badge.count ? t('badgeRunning', { count: badge.count }) : '';
    ctx.badge.set({ count: badge.count, tone: badge.tone, dot: badge.dot, label });
  }

  function toastBoardGone() {
    ctx.toast({ kind: 'info', title: t('boardGoneToast'), detail: t('boardGoneDetail') });
  }

  async function refresh({ reason = 'manual' } = {}) {
    await loadAll({ reason, quiet: state.loaded });
    if (drawer.isOpen()) void drawer.refresh({ quiet: true });
  }

  // ---------- menus and items ----------
  function boardItems() {
    const list = state.boards.length ? state.boards : [{ slug: state.slug || 'default', name: 'Default' }];
    return [...list.map((b) => ({ id: b.slug, title: String(b.name || b.slug) })), { separator: true }, { id: '__new', title: t('newBoard'), enabled: !ctx.readOnly }];
  }

  function agentItems() {
    const names = state.board?.assignees?.length ? state.board.assignees : served();
    return [{ id: '', title: t('agentAll') }, { separator: true }, ...names.map((name) => ({ id: name, title: name })), { id: model.UNASSIGNED, title: t('unassigned') }];
  }

  function overflowItems() {
    const writable = !ctx.readOnly && state.mode === 'ready';
    return [
      { id: 'start', title: t('startReadyNow'), enabled: writable },
      { separator: true },
      { id: 'new-board', title: t('newBoard'), enabled: writable },
      { id: 'rename-board', title: t('renameBoard'), enabled: writable },
      { id: 'archive-board', title: t('archiveBoard'), enabled: writable && state.slug !== 'default', disabledReason: writable && state.slug === 'default' ? t('reasonDefaultBoard') : '' },
      { separator: true },
      { id: 'refresh', title: t('refreshBoard') },
    ];
  }

  function onOverflow(id) {
    if (id === 'start') void startReady();
    else if (id === 'new-board') void newBoard();
    else if (id === 'rename-board') void renameBoard();
    else if (id === 'archive-board') void archiveBoard();
    else if (id === 'refresh') void refresh({ reason: 'manual' });
  }

  function cardMenu(task) {
    const writable = !ctx.readOnly;
    const targets = validTargets(state.workflow, task.status);
    const items = [{ id: 'open', title: t('openCard'), onSelect: () => select(task.id) }, { separator: true }, { id: 'h-move', title: t('moveTo'), header: true }];
    if (targets.length) items.push(...targets.map((key) => ({ id: `move:${key}`, title: statusName(key), enabled: writable, onSelect: () => { void moveCard(task, key, { source: 'menu' }); } })));
    else items.push({ id: 'none', title: t('noMoves'), enabled: false });
    items.push({ separator: true });
    if (task.status === 'running') items.push({ id: 'reclaim', title: t('requeue'), enabled: writable, onSelect: () => { void reclaim(task); } });
    if (task.status !== 'archived') items.push({ id: 'archive', title: t('archiveCard'), enabled: writable, onSelect: () => { void archive(task); } });
    items.push({ id: 'delete', title: t('deleteCard'), enabled: writable && task.status !== 'running', disabledReason: writable && task.status === 'running' ? t('reasonRunningDelete') : '', onSelect: () => { void remove(task); } });
    return items;
  }

  // ---------- rendering ----------
  function subtitle() {
    if (state.mode !== 'ready' || !state.board) return state.mode === 'loading' ? t('loadingSubtitle') : '';
    const counts = model.boardCounts(state.board);
    const parts = [t('subtitleCards', { count: counts.total })];
    if (counts.running) parts.push(t('subtitleRunning', { count: counts.running }));
    parts.push(t('subtitleHint'));
    return parts.join(' · ');
  }

  function filtered() {
    return model.filterBoard(state.board, { query: state.query, agent: state.agent });
  }

  function lanesOn() {
    if (state.lanes === true || state.lanes === false) return state.lanes;
    return Boolean(state.config?.lane_by_profile);
  }

  function renderBoard() {
    if (state.mode !== 'ready' || !state.board) return;
    if (board.dragging()) { state.deferred = true; return; }
    const view = filtered();
    board.render({
      board: view,
      workflow: state.workflow,
      lanes: lanesOn(),
      served: served(),
      selectedId: state.selectedId,
      pending: state.pending,
      readOnly: ctx.readOnly,
      now: Math.floor(Date.now() / 1000),
      collapsed: state.collapsed,
      onToggleLane: (id) => {
        if (state.collapsed.has(id)) state.collapsed.delete(id); else state.collapsed.add(id);
        store.set('collapsedLanes', [...state.collapsed]).catch(() => {});
        renderBoard();
      },
    });
    const filtersOn = Boolean(state.query.trim()) || Boolean(state.agent);
    const total = model.boardCounts(state.board).total + (state.board.columns.find((c) => c.key === 'archived')?.tasks.length || 0);
    if (!total) {
      overlay.replaceChildren(kit.emptyState({ icon: 'kanban', title: t('emptyTitle'), message: t('emptyMessage'), actions: ctx.readOnly ? [] : [{ label: t('newCard'), kind: 'primary', icon: 'plus', onClick: () => openNew() }] }));
      overlay.hidden = false;
      notice.hidden = true;
    } else if (filtersOn && !view.shown) {
      overlay.hidden = true;
      notice.replaceChildren(kit.infoCallout({ tone: 'neutral', icon: 'search', title: t('noMatchTitle'), text: t('noMatchMessage'), action: { label: t('clearFilters'), onClick: clearFilters } }));
      notice.hidden = false;
    } else {
      overlay.hidden = true;
      notice.hidden = true;
    }
    stage.classList.toggle('is-empty', !total);
  }

  function render() {
    frame.root.classList.toggle('hs-kb-mode-off', state.mode === 'off');
    frame.root.classList.toggle('hs-kb-mode-error', state.mode === 'error');
    frame.setSubtitle(subtitle());
    frame.setActivity(state.pending.size, null, t('activityMoving', { count: state.pending.size }));
    lanesToggle.set(lanesOn());
    archivedToggle.set(state.showArchived);
    const writable = state.mode === 'ready';
    if (frame.primary && !ctx.readOnly) frame.primary.setDisabled(!writable, state.mode === 'off' ? t('offTitle') : ''); // w3check: say why when off
    boardPopup.setDisabled(state.mode !== 'ready');
    if (state.mode === 'loading') {
      content.replaceChildren(h('div', { class: 'hs-kb-skel' }, kit.skeleton({ kind: 'columns', count: 8 })));
      return;
    }
    if (state.mode === 'off') {
      content.replaceChildren(h('div', { class: 'hs-kb-state' }, kit.emptyState({
        icon: 'puzzle-off',
        title: t('offTitle'),
        message: t('offMessage', { agent: scopeName() }),
        actions: [{ label: t('offAction'), kind: 'primary', icon: 'market', onClick: () => { void ctx.router.go('market', { tab: 'installed', params: { select: 'kanban' } }); } }],
      })));
      frame.setSubtitle('');
      return;
    }
    if (state.mode === 'error') {
      content.replaceChildren(h('div', { class: 'hs-kb-state' }, kit.errorState({ error: state.error, onRetry: () => { state.mode = state.loaded && state.board ? 'ready' : 'loading'; render(); void refresh({ reason: 'retry' }); } })));
      return;
    }
    if (content.firstChild !== notice) content.replaceChildren(notice, stage);
    renderBoard();
  }

  function clearFilters() {
    state.query = '';
    search.set('');
    state.agent = '';
    agentPopup.set('');
    render();
  }

  // ---------- selection ----------
  function select(id) {
    if (!id) return;
    state.selectedId = id;
    renderBoard();
    board.revealCard(id);
    void drawer.open(id);
  }

  // ---------- writes ----------
  function actionErrorTitle(error) {
    return error?.kind === 'conflict' ? t('refusedTitle') : kit.errorTitle(error);
  }

  function markOwn(id) {
    state.own.set(id, Date.now());
    for (const [key, at] of state.own) if (Date.now() - at > 60_000) state.own.delete(key);
  }

  /** Run one write; Hermes' message on failure. → the answer, or false. */
  async function write(taskId, fn) {
    if (ctx.readOnly) return false;
    if (taskId) markOwn(taskId);
    try {
      const answer = await fn();
      if (taskId) markOwn(taskId);
      return answer ?? true;
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: actionErrorTitle(error), detail: error?.message || '' });
      return false;
    }
  }

  function refused(task, to, reason) {
    const from = statusName(task.status);
    const column = statusName(to);
    const detail = reason === 'locked' ? t('moveLocked', { column }) : reason === 'lane' ? t('moveLane') : reason === 'same' ? t('moveSame') : t('moveNotAllowed', { from, to: column });
    state.lastRefusal = { id: task.id, from: task.status, to, reason, at: Date.now() };
    ctx.toast({ kind: 'warning', title: t('refusedTitle'), detail });
  }

  async function moveCard(task, to, { source = 'drag' } = {}) {
    if (ctx.readOnly || !state.board) return false;
    const current = state.board.byId.get(task.id) || task;
    const verdict = canDrop(state.workflow, current.status, to);
    if (!verdict.ok) { refused(current, to, verdict.reason); return false; }
    if (moveNeedsConfirm(current.status, to)) {
      const ok = await kit.confirm({
        title: t('moveRunningTitle', { title: current.title }),
        message: t('moveRunningMessage'),
        bullets: [t('moveRunningBullet')],
        confirmLabel: t('moveRunningConfirm'),
      });
      if (!ok) return false;
    }
    const body = moveBody(current, to, { summary: t('doneByHandSummary') });
    const before = state.board;
    state.board = model.moveLocally(state.board, current.id, to);
    state.pending.add(current.id);
    state.lastMove = { id: current.id, from: current.status, to, source, body, at: Date.now(), result: 'pending' };
    render();
    const answer = await write(current.id, () => rest(`/tasks/${enc(current.id)}`, { method: 'PATCH', query: { board: state.slug }, body }));
    state.pending.delete(current.id);
    if (answer === false) {
      if (state.board && before) state.board = before;
      state.lastMove.result = 'failed';
      render();
      scheduleBoardRefresh(400);
      return false;
    }
    if (answer?.task) state.board = model.replaceTask(state.board, answer.task);
    state.lastMove.result = answer?.task?.status || to;
    const why = landedElsewhere(current.status, to, answer?.task);
    if (why) {
      const detail = why === 'review' ? t('movedElsewhereReview') : why === 'loop' ? t('movedElsewhereLoop') : '';
      ctx.toast({ kind: 'info', title: t('movedElsewhere', { title: current.title, column: statusName(answer.task.status) }), detail });
    }
    render();
    pushBadge();
    scheduleBoardRefresh(250);
    if (drawer.isOpen() && drawer.taskId() === current.id) void drawer.refresh({ quiet: true });
    return true;
  }

  async function setAssignee(task, name) {
    const running = task.status === 'running';
    if (running && name) {
      const ok = await kit.confirm({ title: t('reassignTitle', { title: task.title, agent: name }), message: t('reassignMessage', { agent: name }), confirmLabel: t('reassignConfirm'), tone: 'consequential' });
      if (!ok) return false;
      // The body names the agent, so ?profile= must name it too (the gateway checks both; §0.9).
      const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}/reassign`, { method: 'POST', profile: name, query: { board: state.slug }, body: { profile: name, reclaim_first: true, reason: t('reasonStudio') } }));
      if (answer === false) return false;
      ctx.toast({ kind: 'success', title: t('reassignedToast', { agent: name }) });
    } else {
      const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}`, { method: 'PATCH', query: { board: state.slug }, body: { assignee: name || '' } }));
      if (answer === false) return false;
      ctx.toast({ kind: 'success', title: name ? t('reassignedToast', { agent: name }) : t('unassignedToast') });
    }
    scheduleBoardRefresh(200);
    return true;
  }

  async function patchTask(task, body, toast) {
    const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}`, { method: 'PATCH', query: { board: state.slug }, body }));
    if (answer === false) return false;
    if (answer?.task && state.board) { state.board = model.replaceTask(state.board, answer.task); renderBoard(); }
    if (toast) ctx.toast({ kind: 'success', title: toast });
    scheduleBoardRefresh(200);
    return true;
  }

  async function comment(task, text) {
    const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}/comments`, { method: 'POST', query: { board: state.slug }, body: { body: text } }));
    if (answer === false) return false;
    ctx.toast({ kind: 'success', title: t('commentSent') });
    scheduleBoardRefresh(200);
    return true;
  }

  async function archive(task) {
    if (task.status === 'running') {
      const ok = await kit.confirm({ title: t('archiveRunningTitle', { title: task.title }), message: t('archiveRunningMessage'), bullets: [t('moveRunningBullet')], confirmLabel: t('archiveConfirm') });
      if (!ok) return false;
    }
    const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}`, { method: 'PATCH', query: { board: state.slug }, body: { status: 'archived' } }));
    if (answer === false) return false;
    ctx.toast({ kind: 'success', title: t('archivedToast') });
    if (!state.showArchived && drawer.taskId() === task.id) drawer.close();
    await loadBoard({ quiet: true });
    return !state.showArchived ? false : true;
  }

  async function remove(task) {
    if (ctx.readOnly) return false;
    if (task.status === 'running') { ctx.toast({ kind: 'info', title: t('refusedTitle'), detail: t('deleteRunningReason') }); return false; }
    const ok = await kit.confirm({ title: t('deleteTitle', { title: task.title }), message: t('deleteMessage'), bullets: [ctx.common('cantBeUndone')], confirmLabel: t('deleteConfirm') });
    if (!ok) return false;
    const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}`, { method: 'DELETE', query: { board: state.slug } }));
    if (answer === false) return false;
    ctx.toast({ kind: 'success', title: t('deletedToast') });
    if (drawer.taskId() === task.id) drawer.close();
    // Hermes sends no event for a delete (kanban_db.py 3803-3811): refresh now.
    await loadBoard({ quiet: true });
    return false;
  }

  async function reclaim(task) {
    const ok = await kit.confirm({ title: t('reclaimTitle', { title: task.title }), message: t('reclaimMessage'), confirmLabel: t('reclaimConfirm') });
    if (!ok) return false;
    const answer = await write(task.id, () => rest(`/tasks/${enc(task.id)}/reclaim`, { method: 'POST', query: { board: state.slug }, body: { reason: t('reasonStudio') } }));
    if (answer === false) return false;
    ctx.toast({ kind: 'success', title: t('reclaimedToast') });
    scheduleBoardRefresh(200);
    return true;
  }

  async function terminate(task, run) {
    const ok = await kit.confirm({ title: t('terminateTitle', { id: run.id }), message: t('terminateMessage', { title: task.title }), confirmLabel: t('terminateConfirm') });
    if (!ok) return false;
    const answer = await write(task.id, () => rest(`/runs/${enc(run.id)}/terminate`, { method: 'POST', query: { board: state.slug }, body: { reason: t('reasonStudio') } }));
    if (answer === false) return false;
    ctx.toast({ kind: 'success', title: t('terminatedToast') });
    scheduleBoardRefresh(200);
    return true;
  }

  async function download(item) {
    try {
      const result = await ctx.api.download(`${BASE}/attachments/${enc(item.id)}`, { query: { board: state.slug }, suggestedName: String(item.filename || 'attachment') });
      if (result?.saved) ctx.toast({ kind: 'success', title: t('savedCopy'), detail: String(item.filename || '') });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
  }

  function drawerActions() {
    return {
      move: (task, to) => moveCard(task, to, { source: 'drawer' }),
      setAssignee: (task, name) => setAssignee(task, name),
      setPriority: (task, value) => patchTask(task, { priority: value }, t('priorityToast', { priority: t(model.priorityKey(value)) })),
      saveTitle: (task, title) => patchTask(task, { title }, t('titleSaved')),
      saveBody: (task, text) => patchTask(task, { body: text }, t('descriptionSaved')),
      comment: (task, text) => comment(task, text),
      archive: (task) => archive(task),
      remove: (task) => remove(task),
      reclaim: (task) => reclaim(task),
      terminate: (task, run) => terminate(task, run),
      unblock: (task) => moveCard(task, 'ready', { source: 'diagnostic' }),
      download: (item) => download(item),
      openTask: (id) => select(id),
    };
  }

  function openNew(defaults = {}) {
    if (ctx.readOnly || state.mode !== 'ready') return null;
    const agent = state.agent && state.agent !== model.UNASSIGNED ? state.agent : '';
    const handle = openNewCard({
      ctx, t,
      boardName: boardName(),
      served: served(),
      roster: state.roster,
      defaults: { agent, ...defaults },
      create: async (body) => {
        if (ctx.readOnly) throw new Error(kit.readOnlyReason());
        return rest('/tasks', { method: 'POST', query: { board: state.slug }, body });
      },
    });
    state.sheet = 'new-card';
    handle.result.then(async (answer) => {
      state.sheet = null;
      if (!answer?.task) return;
      markOwn(answer.task.id);
      const column = statusName(String(answer.task.status || ''));
      if (answer.warning) ctx.toast({ kind: 'warning', title: t('createdToast'), detail: String(answer.warning) });
      else ctx.toast({ kind: 'success', title: t('createdToast'), detail: t('createdDetail', { title: answer.task.title, column }), action: { label: t('openCard'), onClick: () => select(answer.task.id) } });
      await loadBoard({ quiet: true });
      board.revealCard(answer.task.id);
    });
    return handle;
  }

  // ---------- boards ----------
  async function switchBoard(slug) {
    if (!slug || slug === state.slug) { boardPopup.set(state.slug); return; }
    state.slug = slug;
    store.set('board', slug).catch(() => {});
    boardPopup.set(slug);
    drawer.close();
    state.board = null;
    state.mode = 'loading';
    client.close();
    closeLiveBanner();
    render();
    await loadBoard();
  }

  async function newBoard() {
    if (ctx.readOnly) return;
    const answer = await openBoardSheet({ ctx, t, mode: 'new', save: (body) => rest('/boards', { method: 'POST', body }) });
    if (!answer?.board?.slug) return;
    ctx.toast({ kind: 'success', title: t('boardCreated', { name: answer.board.name || answer.board.slug }) });
    state.slug = answer.board.slug;
    store.set('board', state.slug).catch(() => {});
    drawer.close();
    client.close();
    await loadAll({ reason: 'board-created' });
  }

  async function renameBoard() {
    const current = currentBoard();
    if (ctx.readOnly || !current) return;
    const answer = await openBoardSheet({ ctx, t, mode: 'rename', board: current, save: (body) => rest(`/boards/${enc(current.slug)}`, { method: 'PATCH', body }) });
    if (!answer) return;
    ctx.toast({ kind: 'success', title: t('boardRenamed') });
    await loadAll({ reason: 'board-renamed', quiet: true });
  }

  async function archiveBoard() {
    const current = currentBoard();
    if (ctx.readOnly || !current || current.slug === 'default') return;
    const ok = await kit.confirm({ title: t('archiveBoardTitle', { name: current.name || current.slug }), message: t('archiveBoardMessage'), bullets: [t('archiveBoardBullet')], confirmLabel: t('archiveBoardConfirm') });
    if (!ok) return;
    const answer = await write(null, () => rest(`/boards/${enc(current.slug)}`, { method: 'DELETE', query: { delete: 'false' } }));
    if (answer === false) return;
    ctx.toast({ kind: 'success', title: t('boardArchived', { name: current.name || current.slug }) });
    state.slug = 'default';
    store.set('board', 'default').catch(() => {});
    drawer.close();
    client.close();
    await loadAll({ reason: 'board-archived' });
  }

  async function startReady() {
    if (ctx.readOnly) return;
    const ok = await kit.confirm({ title: t('dispatchTitle'), message: t('dispatchMessage'), confirmLabel: t('dispatchConfirm'), tone: 'consequential' });
    if (!ok) return;
    try {
      const result = await rest('/dispatch', { method: 'POST', query: { board: state.slug }, body: {} });
      const summary = model.dispatchSummary(result);
      const skipped = summary.skipped ? t('dispatchSkipped', { count: summary.skipped }) : '';
      if (summary.started) ctx.toast({ kind: 'success', title: t('dispatchDone', { count: summary.started }), detail: skipped });
      else ctx.toast({ kind: 'info', title: t('dispatchNone'), detail: skipped || t('dispatchNoneDetail') });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: t('dispatchFailed'), detail: error?.message || '' });
    }
    scheduleBoardRefresh(200);
  }

  // ---------- page events ----------
  let ownScopeLoad = false; // handleParams loads (and awaits) the board itself after it switches the scope
  ctx.scope.onChange?.(() => {
    if (ownScopeLoad) return;
    if (!state.visible) { state.stale = true; return; }
    void loadAll({ reason: 'scope', quiet: state.loaded });
  });

  function startTick() {
    clearInterval(state.tickTimer);
    state.tickTimer = setInterval(() => {
      if (!state.visible || state.mode !== 'ready' || !state.board) return;
      board.refreshTimes(Math.floor(Date.now() / 1000), state.board);
    }, TICK_MS);
  }

  async function handleParams(params = {}) {
    if (!params || typeof params !== 'object') return;
    // A notification names the agent Kanban was read through; the board is shared, so the scope only follows it when
    // the current agent cannot show the board (Kanban off or unreachable there).
    const named = typeof params.profile === 'string' ? params.profile.trim() : '';
    if (named && named !== scopeName() && state.mode !== 'ready' && ctx.api.profiles().includes(named)) {
      ownScopeLoad = true;
      ctx.scope.set(named);
      ownScopeLoad = false;
      await loadAll({ reason: 'scope', quiet: state.loaded });
    }
    if (typeof params.board === 'string' && params.board && params.board !== state.slug && state.boards.some((b) => b.slug === params.board)) await switchBoard(params.board);
    if (params.lanes !== undefined) { state.lanes = params.lanes === true || params.lanes === 'true' || params.lanes === 'on'; render(); }
    if (typeof params.query === 'string') { state.query = params.query; search.set(params.query); render(); }
    if (typeof params.select === 'string' && params.select) select(params.select);
    if (params.new === 'card' || params.new === 'ready') openNew(params.new === 'ready' ? { start: 'ready' } : {});
  }

  render();

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      frame.refreshScope?.();
      startTick();
      const profileChanged = state.loadedProfile && state.loadedProfile !== scopeName();
      if (!state.loaded || state.mode === 'error' || profileChanged) await loadAll({ reason: 'open', quiet: state.loaded });
      else if (state.mode === 'off' || state.stale || Date.now() - state.lastRefreshAt > STALE_MS) void loadAll({ reason: 'stale', quiet: true });
      else render();
      if (state.mode === 'ready' && ['idle', 'closed'].includes(client.status())) reconnect();
      await handleParams(params);
    },
    hide() {
      state.visible = false;
      clearInterval(state.tickTimer);
      clearTimeout(state.boardTimer);
      clearTimeout(drawerTimer);
    },
    async refresh({ reason = 'manual' } = {}) { await refresh({ reason }); },
    ready,
    debugState() {
      const counts = state.board ? model.boardCounts(state.board) : { total: 0, running: 0, ready: 0, critical: 0 };
      const view = state.board ? filtered() : null;
      return {
        profile: scopeName(),
        tab: null,
        loaded: state.loaded,
        mode: state.mode,
        board: state.slug,
        boards: state.boards.map((b) => b.slug),
        counts: { ...counts, shown: view?.shown ?? 0, columns: state.board?.columns.length ?? 0, byColumn: Object.fromEntries((state.board?.columns || []).map((c) => [c.key, c.tasks.length])) },
        selected: state.selectedId,
        errors: state.mode === 'error' ? [state.error?.kind || 'error'] : [],
        readOnlySkipped: [],
        live: client.status(),
        cursor: client.cursor(),
        latestEventId: state.board?.latestEventId ?? null,
        lanes: lanesOn(),
        showArchived: state.showArchived,
        query: state.query,
        agent: state.agent,
        pending: [...state.pending],
        notifications: state.notifications.slice(0, 10),
        lastRefusal: state.lastRefusal,
        lastMove: state.lastMove,
        drawer: drawer.debug(),
        dragging: board.dragInfo(),
        stale: state.stale,
      };
    },
    unmount() {
      state.visible = false;
      clearInterval(state.tickTimer);
      clearTimeout(state.boardTimer);
      clearTimeout(drawerTimer);
      state.loadCtl?.abort();
      state.boardCtl?.abort();
      client.close();
      board.dispose();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
