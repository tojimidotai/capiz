// Capiz › Routines (DESIGN §6.7, BUILD-PLAN §7 P-routines). Prompts Hermes runs on a schedule, for every
// agent at once ("All agents", the default) or one agent.
//   Read:  GET /api/cron/jobs?profile=<p> for EACH served agent in parallel (the native seam refuses profile=all,
//          routines-agents K1), merged by id preferring the default agent's copy; per-agent failures show a banner and
//          the rest renders. Refresh on cron.changed (default agent only, K4), sessions.changed naming an agent
//          (debounced 1 s), every 20 s while visible and every 3 s while a run is going.
//   Run now: a paused routine asks first (Run now also resumes it, K3) → POST …/{id}/trigger?profile=<owner> with a
//          65 min timeout (it answers when the run ends, K2); never retried; 409 → "Already running". Stop → …/cancel.
//   Pause / Resume / Delete… (confirm) with the owner agent from the row; Edit… and New routine open the editor.
// Read-only test: every read here is Tier A; writes are disabled with the reason; the editor still opens.

import { isAbort } from '../../api.mjs';
import * as model from './store.mjs';
import { scheduleWords, deliverSummary } from './words.mjs';
import { createList } from './list.mjs';
import { createInspector } from './inspector.mjs';
import { openEditor } from './editor.mjs';
import { normaliseBlueprints } from './templates.mjs';

export const page = Object.freeze({
  id: 'routines',
  title: 'Routines',
  icon: 'routines',
  scope: 'profile-or-all',
});

const POLL_MS = 20_000;
const FAST_POLL_MS = 3_000;
const EVENT_DEBOUNCE_MS = 1_000;
const TRIGGER_TIMEOUT_MS = 65 * 60 * 1000;
const TARGETS_TTL_MS = 60_000;
const BLUEPRINTS_TTL_MS = 5 * 60_000;
const STATUS_KEYS = { all: 'statusAll', attention: 'statusAttention', running: 'statusRunning', scheduled: 'statusScheduled', paused: 'statusPaused', finished: 'statusFinished' };

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  const state = {
    visible: false,
    loaded: false,
    loading: null,
    at: 0,
    results: new Map(),          // profile → { rows, error, at }
    req: new Map(),              // profile → latest request id
    reqId: 0,
    merged: { jobs: [], byProfile: {}, errors: {} },
    query: '',
    status: 'all',
    selectedKey: null,
    pending: new Map(),          // key → { phase: 'starting'|'stopping' }
    triggers: new Map(),         // key → { job, started }
    stale: false,
    pollTimer: 0,
    eventTimer: 0,
    eventProfiles: new Set(),
    eventAll: false,
    targets: new Map(),          // profile → { at, promise }
    blueprints: new Map(),       // profile → { at, promise }
    editor: null,
    offlineBanner: null,
    shownRows: 0,
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  // ---------- frame ----------
  const search = kit.searchField({ placeholder: t('searchPlaceholder'), onInput: (text) => { state.query = text; render(); } });
  const statusPopup = kit.popup({
    label: t('statusLabel'),
    prefix: `${t('statusLabel')}:`,
    items: model.STATUS_FILTERS.map((id) => ({ id, title: t(STATUS_KEYS[id]) })),
    value: 'all',
    onChange: (id) => { state.status = id; render(); },
  });
  const frame = kit.pageFrame({
    page: 'routines',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'routines',
    scope: ctx.scope,
    primary: { label: t('newRoutine'), icon: 'plus', write: false, onClick: () => openNew({}) },
    overflow: () => [{ id: 'templates', title: t('browseTemplates') }, { separator: true }, { id: 'refresh', title: t('refreshList') }],
    onOverflow: (id) => {
      if (id === 'templates') openNew({ start: 'template' });
      else if (id === 'refresh') void refresh({ reason: 'manual' });
    },
    toolbar: [search, statusPopup],
    onRefresh: () => { void refresh({ reason: 'manual' }); },
    layout: 'l1',
  });
  frame.root.classList.add('hs-rt-frame');
  root.append(frame.root);

  const runsCache = new Map();
  const actions = {
    runNow: (job) => runNow(job),
    stop: (job) => stop(job),
    pause: (job) => setPaused(job, true),
    resume: (job) => setPaused(job, false),
    edit: (job) => openEdit(job),
    remove: (job) => remove(job),
  };
  const inspector = createInspector({
    ctx, t, frame, cache: runsCache, actions,
    onClose: () => { state.selectedKey = null; renderList(); },
  });
  const list = createList({
    ctx, t,
    onOpen: (job) => select(job),
    onStop: (job) => stop(job),
    menuFor: (job) => menuFor(job),
  });
  const content = h('div', { class: 'hs-rt-content' }, list.el);
  frame.body.append(content);

  // ---------- data ----------
  const served = () => {
    const names = ctx.api.profiles();
    return Array.isArray(names) && names.length ? names : ['default'];
  };

  function allJobs() {
    return Object.values(state.merged.byProfile).flat();
  }

  function findJob(key) {
    if (!key) return null;
    return allJobs().find((job) => job.key === key) || null;
  }

  function scopeName() {
    const value = ctx.scope.get();
    return value && value !== 'all' ? value : 'all';
  }

  function visibleJobs() {
    const scope = scopeName();
    return scope === 'all' ? state.merged.jobs : (state.merged.byProfile[scope] || []);
  }

  async function fetchProfile(profile, signal) {
    const id = ++state.reqId;
    state.req.set(profile, id);
    try {
      const rows = await ctx.api.rest('/api/cron/jobs', { profile, signal });
      return { profile, id, rows: Array.isArray(rows) ? rows : [] };
    } catch (error) {
      if (isAbort(error)) return { profile, id, aborted: true };
      return { profile, id, error };
    }
  }

  function remerge() {
    const names = served();
    for (const name of [...state.results.keys()]) if (!names.includes(name)) state.results.delete(name);
    const inputs = [];
    const errors = {};
    for (const name of names) {
      const entry = state.results.get(name);
      if (!entry) continue;
      if (entry.error) errors[name] = entry.error;
      if (entry.rows) inputs.push({ profile: name, rows: entry.rows });
      else if (entry.error) inputs.push({ profile: name, error: entry.error });
    }
    const merged = model.mergeProfiles(inputs);
    merged.errors = errors;
    state.merged = merged;
  }

  /** Load every served agent's routines (or only `only`), merge, render, badge. */
  async function loadAll({ only = null } = {}) {
    const names = served();
    const targets = only ? names.filter((name) => only.includes(name)) : names;
    if (!targets.length) return;
    if (state.loaded) frame.setFreshness('updating');
    const signal = ctx.signal;
    const run = (async () => {
      const results = await Promise.all(targets.map((profile) => fetchProfile(profile, signal)));
      let any = false;
      for (const result of results) {
        if (result.aborted || state.req.get(result.profile) !== result.id) continue;
        any = true;
        const previous = state.results.get(result.profile);
        if (result.error) state.results.set(result.profile, { rows: previous?.rows || null, error: result.error, at: Date.now() });
        else state.results.set(result.profile, { rows: result.rows, error: null, at: Date.now() });
      }
      if (!any) { if (state.loaded) frame.setFreshness(state.at ? new Date(state.at) : null); return; }
      remerge();
      state.loaded = true;
      state.at = Date.now();
      state.stale = false;
      frame.setFreshness(new Date(state.at));
      render();
      pushBadge();
      resolveReady();
    })();
    state.loading = run;
    try { await run; } finally {
      if (state.loading === run) state.loading = null;
      schedulePoll();
    }
  }

  function pushBadge() {
    const loadedOk = [...state.results.values()].some((entry) => entry.rows);
    if (!loadedOk) return;
    const merged = model.mergeProfiles(served().filter((name) => state.results.get(name)?.rows).map((name) => ({ profile: name, rows: state.results.get(name).rows })));
    const badge = model.badgeFor(merged.jobs);
    ctx.badge.set({ ...badge, label: badge.count ? t('badgeLabel', { count: badge.count }) : '' });
  }

  // Fast polling (3 s) only while Capiz's own Run now or Stop is in flight: it shows the claim and the end of the
  // run. Runs Hermes starts by itself end with a sessions.changed event (their run chat is written) and the 20 s poll.
  function ownWork() {
    return state.triggers.size > 0 || state.pending.size > 0;
  }

  function schedulePoll() {
    clearTimeout(state.pollTimer);
    // Paused while the window is hidden (integ-runtime F2); coming back reloads once, which reschedules.
    if (!state.visible || !kit.windowVisible()) return;
    state.pollTimer = setTimeout(() => { if (state.visible && kit.windowVisible()) void loadAll(); }, ownWork() ? FAST_POLL_MS : POLL_MS);
  }
  kit.onWindowVisible(() => { if (state.visible && state.loaded) void loadAll(); });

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
      if (inspector.isOpen() && inspector.tab() === 'runs') inspector.reloadRuns();
    }, EVENT_DEBOUNCE_MS);
  }

  ctx.events.on('cron.changed', () => queueReload([ctx.api.launch()]));
  ctx.events.on('sessions.changed', (event) => {
    const payload = event?.payload && typeof event.payload === 'object' ? event.payload : event;
    const profiles = Array.isArray(payload?.profiles) ? payload.profiles.filter((name) => typeof name === 'string') : null;
    queueReload(profiles && profiles.length ? profiles : null);
  });
  ctx.scope.onChange(() => {
    const scope = scopeName();
    if (scope !== 'all' && state.selectedKey && !state.selectedKey.startsWith(`${scope}/`)) inspector.close();
    render();
  });

  // Loaders the editor shares (cached; Tier A reads).
  function loadTargets(profile) {
    const cached = state.targets.get(profile);
    if (cached && Date.now() - cached.at < TARGETS_TTL_MS) return cached.promise;
    const promise = ctx.api.rest('/api/cron/delivery-targets', { profile }).then((payload) => (Array.isArray(payload?.targets) ? payload.targets : []));
    state.targets.set(profile, { at: Date.now(), promise });
    promise.then((targets) => { state.targetsReady = { ...(state.targetsReady || {}), [profile]: targets }; if (inspector.isOpen()) renderInspector(); }, () => state.targets.delete(profile));
    return promise;
  }
  function loadBlueprints(profile) {
    const cached = state.blueprints.get(profile);
    if (cached && Date.now() - cached.at < BLUEPRINTS_TTL_MS) return cached.promise;
    const promise = ctx.api.rest('/api/cron/blueprints', { profile }).then(normaliseBlueprints);
    state.blueprints.set(profile, { at: Date.now(), promise });
    promise.catch(() => state.blueprints.delete(profile));
    return promise;
  }

  // ---------- rendering ----------
  function subtitleFor(jobs) {
    const counts = model.countJobs(jobs);
    const parts = [t('subtitleBase'), t('countRoutines', { count: counts.total })];
    if (counts.attention) parts.push(t('countAttention', { count: counts.attention }));
    return parts.join(' · ');
  }

  function renderList() {
    const now = Date.now();
    const scope = scopeName();
    const scopeAll = scope === 'all';
    const jobs = visibleJobs();
    const describe = (job) => scheduleWords(job, { t, now }).text;
    const groups = model.groupJobs(jobs, { query: state.query, status: state.status, now, describe });
    const relevant = Object.entries(state.merged.errors).filter(([profile]) => scopeAll || profile === scope);
    const failedAll = relevant.length && relevant.length === (scopeAll ? served().length : 1) && !jobs.length;
    state.shownRows = groups.reduce((n, group) => n + group.jobs.length, 0);
    if (!state.loaded) {
      content.replaceChildren(kit.skeleton({ kind: 'rows', count: 7 }));
      return;
    }
    if (failedAll) {
      const [, error] = relevant[0];
      content.replaceChildren(kit.errorState({ error, onRetry: () => { void refresh({ reason: 'retry' }); } }));
      return;
    }
    if (content.firstChild !== list.el) content.replaceChildren(list.el);
    const filtered = Boolean(state.query.trim()) || state.status !== 'all';
    list.render({
      groups,
      errors: failedAll ? [] : relevant.map(([profile, error]) => ({ profile, error })),
      selectedKey: state.selectedKey,
      pending: state.pending,
      now,
      scopeAll,
      scopeName: scope,
      empty: groups.length ? null : (jobs.length && filtered ? 'nomatch' : (filtered && !jobs.length ? 'empty' : 'empty')),
      onRetry: (profile) => { void loadAll({ only: [profile] }); },
      onNew: () => openNew({}),
      onTemplates: () => openNew({ start: 'template' }),
      onClearFilters: () => { state.query = ''; search.set(''); state.status = 'all'; statusPopup.set('all'); render(); },
    });
  }

  function renderInspector() {
    if (!inspector.isOpen() || !state.selectedKey) return;
    const job = findJob(state.selectedKey);
    if (!job) { if (state.loaded) inspector.close(); return; }
    inspector.update(job, { pending: state.pending.get(job.key) || null, targets: state.targetsReady?.[job.profile] || [], now: Date.now() });
  }

  function renderOffline() {
    const entries = [...state.results.values()];
    const offline = entries.length && entries.every((entry) => entry.error && ['offline', 'timeout', 'unavailable'].includes(entry.error.kind));
    frame.root.classList.toggle('hs-rt-offline', Boolean(offline && entries.some((entry) => entry.rows)));
    if (offline && !state.offlineBanner && entries.some((entry) => entry.rows)) {
      state.offlineBanner = frame.showBanner({ tone: 'warn', text: ctx.common('offlineBanner'), action: { label: ctx.common('tryNow'), onClick: () => { void refresh({ reason: 'retry' }); } } });
    } else if (!offline && state.offlineBanner) {
      state.offlineBanner();
      state.offlineBanner = null;
    }
  }

  function render() {
    const jobs = visibleJobs();
    const scope = scopeName();
    const anyRows = [...state.results.entries()].some(([name, entry]) => entry.rows && (scope === 'all' || name === scope));
    if (state.loaded) frame.setSubtitle(anyRows ? subtitleFor(jobs) : t('subtitleBase'));
    renderList();
    renderInspector();
    renderOffline();
    frame.setActivity(state.triggers.size, () => {
      const first = [...state.triggers.values()][0];
      const job = first ? findJob(first.job.key) || first.job : null;
      if (job) select(job);
    }, t('activityRunning', { count: state.triggers.size }));
  }

  // ---------- selection ----------
  function select(job, { tab } = {}) {
    state.selectedKey = job.key;
    if (job.actionable) void loadTargets(job.profile).catch(() => {});
    inspector.open(job, { tab, pending: state.pending.get(job.key) || null, targets: state.targetsReady?.[job.profile] || [], now: Date.now() });
    renderList();
  }

  function menuFor(job) {
    const status = model.statusOf(job, Date.now());
    const writable = job.actionable && !ctx.readOnly;
    const items = [];
    if (status.running) items.push({ id: 'stop', title: t('stop'), enabled: writable, onSelect: () => stop(job) });
    else items.push({ id: 'run', title: t('runNow'), enabled: writable && !status.finished, onSelect: () => runNow(job) });
    if (status.paused) items.push({ id: 'resume', title: t('resume'), enabled: writable, onSelect: () => setPaused(job, false) });
    else if (!status.finished) items.push({ id: 'pause', title: t('pause'), enabled: writable, onSelect: () => setPaused(job, true) });
    items.push({ separator: true });
    items.push({ id: 'edit', title: t('edit'), enabled: job.actionable, onSelect: () => openEdit(job) });
    items.push({ id: 'delete', title: t('deleteAction'), enabled: writable, onSelect: () => remove(job) });
    return items;
  }

  // ---------- actions ----------
  const enc = (value) => encodeURIComponent(value);

  function showRoutineAction(key) {
    return { label: t('showRoutine'), onClick: () => { void ctx.router.go('routines', { params: { select: key } }); } };
  }

  const stopToasts = new Map(); // job key → the "Stopping…" toast, closed when the run's result arrives (w1check)

  function reportRun(job, result) {
    const name = job.name;
    stopToasts.get(job.key)?.close?.();
    stopToasts.delete(job.key);
    const status = String(result?.last_status || '');
    const action = showRoutineAction(job.key);
    if (status === 'error' || status === 'blocked_config') {
      ctx.toast({ kind: 'error', title: t('toastRunFailed', { name }), detail: String(result?.last_error || ''), action });
    } else if (status === 'delivery_failed') {
      ctx.toast({ kind: 'warning', title: t('toastRunDelivery', { name }), detail: String(result?.last_delivery_error || ''), action });
    } else if (status === 'cancelled') {
      ctx.toast({ kind: 'info', title: t('toastRunStopped', { name }), action });
    } else {
      const tokens = model.deliverTokens(result?.deliver ?? job.deliver);
      const sent = tokens.filter((token) => token !== 'local' && token !== 'inbox');
      const detail = tokens.includes('inbox') && !sent.length ? t('toastRunInbox')
        : sent.length ? t('toastRunSent', { targets: deliverSummary(tokens.filter((token) => token !== 'local'), { t, targets: state.targetsReady?.[job.profile] || [] }) })
          : t('toastRunLocal');
      ctx.toast({ kind: 'success', title: t('toastRunDone', { name }), detail, action });
    }
  }

  async function runNow(job) {
    if (ctx.readOnly || !job.actionable || state.triggers.has(job.key)) return;
    const status = model.statusOf(job, Date.now());
    if (status.running) {
      ctx.toast({ kind: 'info', title: t('toastAlreadyRunning'), detail: t('toastAlreadyRunningDetail', { name: job.name }) });
      return;
    }
    if (status.paused) {
      const ok = await kit.confirm({ title: t('runPausedTitle', { name: job.name }), message: t('runPausedMessage'), confirmLabel: t('runPausedConfirm'), tone: 'consequential' });
      if (!ok) return;
    }
    state.pending.set(job.key, { phase: 'starting', at: Date.now() });
    state.triggers.set(job.key, { job, started: Date.now() });
    render();
    // The trigger answers when the run ends: it is not tied to the page's signal, so hiding the page doesn't cut it.
    const call = ctx.api.rest(`/api/cron/jobs/${enc(job.id)}/trigger`, { method: 'POST', profile: job.profile, timeoutMs: TRIGGER_TIMEOUT_MS });
    setTimeout(() => { if (state.triggers.has(job.key)) void loadAll({ only: [job.profile] }); }, 600);
    try {
      const result = await call;
      reportRun(job, result);
    } catch (error) {
      if (!isAbort(error)) {
        if (error?.kind === 'conflict') ctx.toast({ kind: 'info', title: t('toastAlreadyRunning'), detail: t('toastAlreadyRunningDetail', { name: job.name }) });
        else if (error?.kind === 'timeout' || (error?.kind === 'offline' && error?.code === 'fetch_failed')) ctx.toast({ kind: 'info', title: t('toastStillRunning'), detail: t('toastStillRunningDetail') });
        else ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
      }
    } finally {
      state.triggers.delete(job.key);
      state.pending.delete(job.key);
      runsCache.delete(job.key);
      if (state.visible) {
        await loadAll({ only: [job.profile] });
        if (inspector.key() === job.key) inspector.reloadRuns();
      } else {
        state.stale = true;
        render();
      }
    }
  }

  async function stop(job) {
    if (ctx.readOnly || !job.actionable) return;
    state.pending.set(job.key, { phase: 'stopping', at: Date.now() });
    render();
    const ours = state.triggers.has(job.key);
    try {
      const answer = await ctx.api.rest(`/api/cron/jobs/${enc(job.id)}/cancel`, { method: 'POST', profile: job.profile });
      if (answer?.cancelled) {
        // Our own Run now may already have reported "stopped" while the cancel was in flight: then say nothing more.
        if (!ours || state.triggers.has(job.key)) {
          stopToasts.get(job.key)?.close?.();
          stopToasts.set(job.key, ctx.toast({ kind: 'info', title: t('toastStopRequested', { name: job.name }), detail: t('toastStopRequestedDetail') }));
        }
      } else ctx.toast({ kind: 'info', title: t('toastNothingToStop'), detail: t('toastNothingToStopDetail', { name: job.name }) });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    } finally {
      if (state.pending.get(job.key)?.phase === 'stopping') state.pending.delete(job.key);
      if (state.triggers.has(job.key)) state.pending.set(job.key, { phase: 'stopping', at: Date.now() });
      await loadAll({ only: [job.profile] });
    }
  }

  async function setPaused(job, pause) {
    if (ctx.readOnly || !job.actionable) return;
    try {
      await ctx.api.rest(`/api/cron/jobs/${enc(job.id)}/${pause ? 'pause' : 'resume'}`, { method: 'POST', profile: job.profile });
      ctx.toast({ kind: 'success', title: t(pause ? 'toastPaused' : 'toastResumed', { name: job.name }) });
    } catch (error) {
      if (!isAbort(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    } finally {
      await loadAll({ only: [job.profile] });
    }
  }

  async function remove(job) {
    if (ctx.readOnly || !job.actionable) return;
    const running = model.statusOf(job, Date.now()).running;
    const ok = await kit.confirm({
      title: t('deleteTitle', { name: job.name }),
      message: t('deleteMessage', { agent: job.profile }),
      bullets: [running ? t('deleteRunning') : null, ctx.common('cantBeUndone')].filter(Boolean),
      confirmLabel: t('deleteConfirm'),
    });
    if (!ok) return;
    try {
      await ctx.api.rest(`/api/cron/jobs/${enc(job.id)}`, { method: 'DELETE', profile: job.profile });
    } catch (error) {
      if (isAbort(error)) return;
      if (error?.kind !== 'not_found') {
        ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
        await loadAll({ only: [job.profile] });
        return;
      }
    }
    ctx.toast({ kind: 'success', title: t('toastDeleted', { name: job.name }) });
    if (state.selectedKey === job.key) inspector.close();
    runsCache.delete(job.key);
    await loadAll({ only: [job.profile] });
  }

  function editorArgs() {
    return { ctx, t, loadTargets, loadBlueprints, onSaved };
  }

  function openNew({ start = 'blank', preset = null } = {}) {
    const scope = scopeName();
    const profile = scope !== 'all' ? scope : (ctx.api.scope.get() || ctx.api.active() || 'default');
    const editor = openEditor({ ...editorArgs(), mode: 'new', profile, start, preset });
    state.editor = editor;
    editor.result.then(() => { if (state.editor === editor) state.editor = null; });
    return editor;
  }

  function openEdit(job) {
    if (!job.actionable) return null;
    void loadTargets(job.profile).catch(() => {});
    const editor = openEditor({ ...editorArgs(), mode: 'edit', job });
    state.editor = editor;
    editor.result.then(() => { if (state.editor === editor) state.editor = null; });
    return editor;
  }

  async function onSaved(saved, info = {}) {
    const profile = String(saved?.profile || info.profile || 'default');
    const key = `${profile}/${saved?.id || ''}`;
    const name = model.displayName(saved || {}) || '';
    if (info.warning) ctx.toast({ kind: 'warning', title: t('toastCreated'), detail: String(info.warning) });
    else if (info.mode === 'edit') ctx.toast({ kind: 'success', title: t('toastSaved'), detail: t('toastSavedDetail', { name }) });
    else if (info.paused) ctx.toast({ kind: 'success', title: t('toastCreatedPaused'), detail: t('toastCreatedPausedDetail', { name }) });
    else ctx.toast({ kind: 'success', title: t('toastCreated'), detail: t('toastCreatedDetail', { name, agent: profile }) });
    runsCache.delete(key);
    await loadAll({ only: [profile] });
    const job = findJob(key);
    if (job) {
      if (scopeName() !== 'all' && scopeName() !== profile) ctx.scope.set('all');
      select(job);
    }
  }

  async function refresh({ reason = 'manual' } = {}) {
    if (reason === 'manual' || reason === 'retry') { state.targets.clear(); state.blueprints.clear(); }
    await loadAll();
    if (inspector.isOpen() && inspector.tab() === 'runs') inspector.reloadRuns();
  }

  async function handleParams(params = {}) {
    if (!params || typeof params !== 'object') return;
    if (params.status && model.STATUS_FILTERS.includes(params.status)) { state.status = params.status; statusPopup.set(params.status); }
    if (typeof params.query === 'string') { state.query = params.query; search.set(params.query); }
    if (params.status || typeof params.query === 'string') render();
    let key = params.select || (params.id ? `${params.profile || 'default'}/${params.id}` : null);
    if (key && !key.includes('/')) key = `default/${key}`;
    const job = key ? findJob(key) : null;
    if (job) {
      select(job, { tab: params.inspector === 'runs' || params.tab === 'runs' ? 'runs' : undefined });
      list.row(job.key)?.el.scrollIntoView?.({ block: 'nearest' });
    }
    if (params.editor === 'new' || params.editor === 'weekly' || params.editor === 'once') openNew({ preset: params.editor === 'new' ? null : { kind: params.editor } });
    else if (params.editor === 'template') openNew({ start: 'template', preset: params.template ? { template: String(params.template) } : null });
    else if (params.editor === 'edit' && job) openEdit(job);
  }

  render();

  return {
    async show({ params = {}, reason } = {}) {
      state.visible = true;
      frame.refreshScope();
      const loading = loadAll();
      if (!state.loaded) await loading.catch(() => {});
      else render();
      void reason;
      await handleParams(params);
    },
    hide() {
      state.visible = false;
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
    },
    async refresh({ reason = 'manual' } = {}) { await refresh({ reason }); },
    ready,
    /**
     * fix3 (recheck2-3): agents Hermes stopped serving (deleted or renamed, in Capiz or outside it). Their routines,
     * load errors and cached editor lists are dropped at once, so 'All agents' never lists a gone agent's routines
     * with live controls (or its "Couldn't load" callout) until the next poll. Returns whether anything was dropped.
     */
    forgetAgents(names = []) {
      const gone = new Set((Array.isArray(names) ? names : []).map((name) => String(name || '').trim()).filter(Boolean));
      if (!gone.size) return false;
      let dropped = false;
      for (const name of gone) {
        if (state.results.delete(name)) dropped = true;
        state.req.delete(name);
        state.targets.delete(name);
        state.blueprints.delete(name);
        state.eventProfiles.delete(name);
      }
      const owner = (key) => String(key || '').split('/')[0];
      for (const key of [...state.pending.keys()]) if (gone.has(owner(key))) state.pending.delete(key);
      for (const key of [...state.triggers.keys()]) if (gone.has(owner(key))) state.triggers.delete(key);
      for (const key of [...runsCache.keys()]) if (gone.has(owner(key))) runsCache.delete(key);
      if (state.selectedKey && gone.has(owner(state.selectedKey))) { inspector.close(); dropped = true; }
      if (!dropped) return false;
      remerge();
      render();
      pushBadge();
      return true;
    },
    debugState() {
      const counts = model.countJobs(state.merged.jobs);
      return {
        profile: scopeName(),
        tab: inspector.isOpen() ? inspector.tab() : null,
        loaded: state.loaded,
        counts: { ...counts, shown: state.shownRows, agents: [...state.results.values()].filter((entry) => entry.rows).length, badge: model.attentionCount(state.merged.jobs) },
        selected: state.selectedKey,
        errors: Object.keys(state.merged.errors),
        readOnlySkipped: [],
        pending: Object.fromEntries([...state.pending].map(([key, value]) => [key, value.phase])),
        triggers: [...state.triggers.keys()],
        editor: state.editor ? state.editor.currentView() : null,
        query: state.query,
        status: state.status,
      };
    },
    unmount() {
      clearTimeout(state.pollTimer);
      clearTimeout(state.eventTimer);
      state.visible = false;
      frame.dispose();
      root.replaceChildren();
    },
  };
}
