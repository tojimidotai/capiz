// Capiz › Local models (DESIGN §6.16, BUILD-PLAN §7 P-localmodels; research: system-usage-localmodels-backups
// §1.5, §4). Models run on this Mac through Hermes' managed llama.cpp engine. Engine, models, jobs, catalog and
// hardware are machine-wide; the agent scope picks whose model "Use for <agent>…" sets (and whose `enabled` /
// `active_model_id` /status reports), so every call still names the agent (?profile=).
//   Reads  — GET /api/local-models/status (polled 2 s while visible), /hardware, /catalog (B1: Hermes refreshes it from
//            raw.githubusercontent.com), /jobs (jobs.mjs). Hugging Face search is opt-in (hf-search.mjs).
//   Writes — runtime/install, server start/stop, quickstart, sideload here; download/pause/resume/activate/eject/delete
//            in catalog.mjs and jobs.mjs. All refused in the read-only test, where writes are disabled with the reason.
//   Read-only test (BUILD-PLAN §8.1-8.3): /status first; /hardware only when /status says no engine is installed (with
//   an engine, Hermes may run the engine binary's --list-devices); /jobs; no /catalog below B1; no search ever; no
//   status polling. Pages never import each other (BUILD-PLAN §1 rule 8).

import { isAbort } from '../../api.mjs';
import * as model from './model.mjs';
import { createJobs } from './jobs.mjs';
import { createCatalog } from './catalog.mjs';
import { createHub } from './hf-search.mjs';

export const page = Object.freeze({
  id: 'local-models',
  title: 'Models for Hermes',
  icon: 'local-models',
  // rev-ux-7 (DESIGN §2.7): models and the engine are shared by every agent, so the header says "On this Mac" instead of
  // showing a picker. Which agent a model is for is chosen on the "Use for…" sheet (an Agent pop-up); the shared
  // agent scope still says whose model the page marks as in use.
  scope: 'machine',
});

// /status cadence: Desktop's 2 s while a job moves (staging shows up there), 15 s otherwise. Live, every /status also runs
// Hermes' legacy-model adoption, and nothing changes there on its own while idle (integ-runtime F1: ~1 request/s idle).
const STATUS_POLL_MS = 2000;
const STATUS_IDLE_POLL_MS = 15000;
const STALE_MS = 5 * 60 * 1000;
const REFRESH_SOON_MS = 400;

// Page-local glyph (16×16, stroke = currentColor, same style as icons.mjs). Own artwork.
const ICONS = {
  'local-models:eject': '<path d="M8 3.25 3.5 8.75h9z"/><path d="M3.5 12h9"/>',
};

export async function mount(root, ctx) {
  const { kit, t } = ctx;
  const h = kit.h;
  kit.registerIcons(ICONS);

  const state = {
    visible: false,
    profile: null,
    status: null, statusError: null, statusAt: 0,
    hardware: null, hardwareError: null, hardwareSkipped: false,
    catalog: null, catalogError: null, catalogSkipped: false, catalogLoading: false,
    loadedOnce: false, loading: null, again: false,
    at: 0, gen: 0,
    stale: false,
    show: 'all',
    search: '',
    skipped: new Set(),
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  let controller = new AbortController();
  // w4check: the slow hidden-page jobs check (jobs.mjs) needs a signal that hide() does not abort; unmount does.
  const background = new AbortController();
  let stagedSig = null;
  let statusTimer = 0;
  let soonTimer = 0;
  let soonWhat = {};
  let bannerClose = null;
  let engineSig = '';
  let memorySig = '';
  let calloutSig = '';

  const num = (value, digits) => ctx.fmt.num(Number(Number(value).toFixed(digits)), { maximumFractionDigits: digits });
  const size = (bytes) => model.sizeText(bytes, num);
  const rate = (bps) => model.rateText(bps, num);
  const message = (text) => String(text || '').split(/\n\s*\n/)[0].slice(0, 600);

  // ---------- frame ----------
  const searchField = kit.searchField({ placeholder: t('searchPlaceholder'), ariaLabel: t('searchPlaceholder'), onInput: (text) => { state.search = text; renderAll(); } });
  const showPopup = kit.popup({
    label: t('showLabel'),
    prefix: `${t('showLabel')}:`,
    value: 'all',
    items: [{ id: 'all', title: t('showAll') }, { id: 'fits', title: t('showFits') }, { id: 'downloaded', title: t('showDownloaded') }],
    onChange: (id) => { state.show = id; renderAll(); },
  });
  const frame = kit.pageFrame({
    page: 'local-models',
    title: t('title'),
    subtitle: t('loadingSubtitle'),
    icon: 'local-models',
    scope: ctx.scope,
    primary: { label: t('addGguf'), icon: 'plus', onClick: () => { void sideload(); } },
    toolbar: [searchField, showPopup],
    overflow: () => overflowItems(),
    onOverflow: (id) => onOverflow(id),
    onRefresh: () => { void refresh(); },
    layout: 'l1',
  });
  root.append(frame.root);
  frame.root.classList.add('hs-lm');

  const panelsEl = h('div', { class: 'hs-lm-panels' });
  const engineEl = h('section', { class: 'hs-lm-panel', dataset: { panel: 'engine' }, aria: { label: t('engineTitle') } });
  const memoryEl = h('section', { class: 'hs-lm-panel', dataset: { panel: 'memory' }, aria: { label: t('memoryTitle') } });
  panelsEl.append(engineEl, memoryEl);
  const calloutEl = h('div', { class: 'hs-lm-callout-slot' });
  const pageError = h('div', { class: 'hs-lm-page-error' });
  const pane = h('div', { class: 'hs-lm-pane' });
  frame.body.append(pane);

  const insp = kit.inspector(frame, { onClose: () => env.catalog?.onInspectorClosed() });

  // ---------- env shared with the parts ----------
  const env = {
    ctx, kit, t, model, frame, insp, isAbort,
    data: state,
    size, rate, message,
    profile: () => ctx.scope.get(),
    isVisible: () => state.visible,
    windowVisible: () => kit.windowVisible(),
    filters: () => ({ show: state.show, search: state.search }),
    filtersActive: () => state.show !== 'all' || Boolean(state.search.trim()),
    clearFilters,
    // Unknown (a failed /status) counts as installed: Hermes itself refuses an activation without an engine.
    engineInstalled: () => (state.status ? Boolean(state.status.runtime_installed) : true),
    catalogState,
    skip(key) { state.skipped.add(key); },
    contacts: (what) => t('engineContacts', { host: model.HOSTS[what] || what }),
    /** GET with this page's own AbortController (the shell renews ctx.signal on every show; w1check hook 2). */
    async read(path, opts = {}) {
      return ctx.api.rest(path, { ...opts, signal: opts.signal || controller.signal });
    },
    backgroundSignal: () => background.signal,
    toastError,
    refreshSoon,
    reloadCatalog: () => { void loadCatalog(++state.gen, { force: true }).then(renderAll); },
    onJobs: () => renderAll(),
    afterJob,
    retryDownload,
    displayName,
    agentsUsing,
    reveal: (view) => { const key = env.catalog.keyFor(view.modelId); if (key) env.catalog.reveal(key); else env.catalog.downloadsEl.scrollIntoView?.({ block: 'center' }); },
  };
  env.jobs = createJobs(env);
  env.catalog = createCatalog(env);
  env.hub = createHub(env);
  pane.append(pageError, panelsEl, calloutEl, env.catalog.downloadsEl, env.catalog.catalogEl, env.catalog.stagedEl, env.hub.el);

  function toastError(error, { managed = false } = {}) {
    // Hermes' 409 "Cannot …: this Hermes installation is managed by …" (HA/hermes_cli/web_routers/_common.py 110-120)
    // arrives as a refusal (api.mjs classifyRestError); `managed` still files a bare 409 from a managed route as one.
    if (error && error.kind === 'conflict' && managed) error.kind = 'refused';
    ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: message(error?.fullMessage ?? error?.message ?? '') });
  }

  // ---------- data ----------
  function resetAgent() {
    state.status = null;
    state.statusError = null;
    state.statusAt = 0;
  }

  async function loadStatus() {
    const profile = env.profile();
    try {
      const payload = await env.read('/api/local-models/status', { profile });
      if (profile !== env.profile()) return; // the scope moved on while this was in flight
      state.status = payload && typeof payload === 'object' ? payload : null;
      state.statusError = null;
      state.statusFails = 0;
      state.statusAt = Date.now();
    } catch (error) {
      if (isAbort(error)) throw error;
      if (profile === env.profile()) { state.statusError = error; state.statusFails = (state.statusFails || 0) + 1; }
    }
  }

  async function loadHardware() {
    // Read-only test: only while no engine is installed (BUILD-PLAN §8.1 pre-flight: with an engine, /hardware may run
    // the engine binary's --list-devices).
    if (ctx.readOnly && !(state.status && state.status.runtime_installed === false)) {
      state.hardwareSkipped = true;
      state.skipped.add('hardware');
      return;
    }
    state.hardwareSkipped = false;
    state.skipped.delete('hardware');
    try {
      state.hardware = await env.read('/api/local-models/hardware');
      state.hardwareError = null;
    } catch (error) {
      if (isAbort(error)) throw error;
      state.hardwareError = error;
    }
  }

  async function loadCatalog(gen, { force = false } = {}) {
    void gen;
    if (!model.tierAllows(ctx.readOnly, ctx.readOnlyTier, 'B1')) {
      state.catalogSkipped = true;
      state.skipped.add('catalog');
      return;
    }
    state.catalogSkipped = false;
    if (force || !state.catalog) state.catalogLoading = true;
    try {
      const payload = await env.read('/api/local-models/catalog', { timeoutMs: 90_000 });
      state.catalog = model.normaliseCatalog(payload);
      state.catalogError = null;
    } catch (error) {
      if (isAbort(error)) throw error;
      state.catalogError = error;
    } finally {
      state.catalogLoading = false;
    }
  }

  function loadAll({ force = false } = {}) {
    const profile = env.profile();
    if (state.profile !== profile) { resetAgent(); state.profile = profile; }
    if (state.loading) {
      if (force) state.again = true;
      return state.loading;
    }
    if (state.loadedOnce && !force) return Promise.resolve();
    const gen = ++state.gen;
    if (state.loadedOnce) frame.setFreshness('updating');
    const promise = (async () => {
      let aborted = false;
      try {
        if (ctx.readOnly) {
          await loadStatus();
          await Promise.all([loadHardware(), loadCatalog(gen), env.jobs.load()]);
        } else {
          await Promise.all([loadStatus(), loadHardware(), loadCatalog(gen), env.jobs.load()]);
        }
        state.loadedOnce = true;
        state.at = Date.now();
        noteStaged();
      } catch (error) {
        if (isAbort(error)) aborted = true;
        else console.warn('Capiz › Local models: load failed', error);
      }
      state.loading = null;
      if (aborted) { state.stale = true; return; }
      renderAll();
      scheduleStatus();
      if (state.again) { state.again = false; await loadAll({ force: true }); }
    })();
    state.loading = promise;
    return promise;
  }

  /** /status while the page and the window are visible: every 2 s while a job runs, else every 15 s; never in the
   *  read-only test. A hidden window pauses it; coming back reads once and resumes (kit.onWindowVisible below). */
  function scheduleStatus() {
    clearTimeout(statusTimer);
    statusTimer = 0;
    if (!state.visible || ctx.readOnly || !kit.windowVisible()) return;
    const busy = env.jobs?.list?.().some((v) => v.running) === true;
    statusTimer = setTimeout(async () => {
      statusTimer = 0;
      if (!state.visible || !kit.windowVisible()) return;
      try {
        await loadStatus();
        // w4check: a model that appeared or went away (a download that finished while the page wasn't watching its
        // job, or one made outside Capiz) also changes the catalog rows: re-read them, else the row still offered
        // Download while "Also on this Mac" listed the same model.
        if (noteStaged() && state.catalog) refreshSoon({ catalog: true });
        renderAll();
      } catch (error) {
        if (!isAbort(error)) console.warn('Capiz › Local models: status poll failed', error);
      }
      scheduleStatus();
    }, busy ? STATUS_POLL_MS : STATUS_IDLE_POLL_MS);
  }
  kit.onWindowVisible(() => {
    if (!state.visible || ctx.readOnly) return;
    void loadStatus().then(() => { renderAll(); }, () => {}).finally(() => scheduleStatus());
    env.jobs?.load?.();
  });

  /** Remember which models /status lists; true when the set changed since the last read (not on the first). */
  function noteStaged() {
    if (!state.status) return false;
    const sig = model.stagedIds(state.status).map(String).sort().join('|');
    const changed = stagedSig !== null && sig !== stagedSig;
    stagedSig = sig;
    return changed;
  }

  /** After a write: re-read /status (and the catalog/hardware when the write changes them) soon, once. */
  function refreshSoon(what = {}) {
    soonWhat = { catalog: soonWhat.catalog || what.catalog, hardware: soonWhat.hardware || what.hardware };
    clearTimeout(soonTimer);
    soonTimer = setTimeout(async () => {
      soonTimer = 0;
      const w = soonWhat;
      soonWhat = {};
      try {
        if (ctx.readOnly) {
          // /hardware's read-only rule needs a fresh /status first (BUILD-PLAN §8.1).
          await loadStatus();
          await Promise.all([w.catalog ? loadCatalog(state.gen) : null, w.hardware ? loadHardware() : null, env.jobs.load()]);
        } else {
          await Promise.all([loadStatus(), w.catalog ? loadCatalog(state.gen) : null, w.hardware ? loadHardware() : null, env.jobs.load()]);
        }
        noteStaged();
      } catch (error) {
        // Cut short by hide() (w4check): read everything again on the next show.
        if (isAbort(error)) { state.stale = true; return; }
      }
      renderAll();
    }, REFRESH_SOON_MS);
  }

  /** A job settled: re-read what it changed; after an activation, ask Hermes which model the agent now lists. */
  async function afterJob(view, meta = {}) {
    // Hidden page (w4check): the reads would be aborted; read everything again on the next show instead.
    if (state.visible) refreshSoon({ catalog: true, hardware: true });
    else state.stale = true;
    if (!view.finished || (view.kind !== 'model-activate' && view.kind !== 'quickstart')) return;
    const agent = meta.agent || env.profile();
    // model.options is Tier B2 (it can warm provider catalogs): only outside the read-only test (BUILD-PLAN §8.3).
    if (!model.tierAllows(ctx.readOnly, ctx.readOnlyTier, 'B2')) return;
    try {
      const options = await ctx.api.rpc('model.options', {}, { profile: agent });
      const current = String(options?.model || '');
      const provider = String(options?.provider || '');
      // /status (active_model_id) is what this page shows; model.options is re-read so Hermes' model list (and the
      // chat's picker, once it listens for hs:models-changed) catches up. A mismatch is only recorded for the harness.
      const wanted = view.kind === 'model-activate' ? String(view.modelId || '') : String(state.status?.active_model_id || '');
      env.lastModelOptions = { agent, model: current, provider, matches: Boolean(wanted) && current === wanted };
      ctx.log?.('local-models: model.options after activation', env.lastModelOptions);
    } catch (error) {
      if (!isAbort(error)) env.lastModelOptions = { agent, error: error?.kind || 'error' };
    }
    // Lets the chat's model picker reload when a hook listens (none yet: NOTES "Hooks needed").
    globalThis.dispatchEvent?.(new CustomEvent('hs:models-changed', { detail: { profile: agent, source: 'local-models' } }));
  }

  function displayName(id) {
    if (!id) return '';
    const row = (state.catalog || []).find((r) => r.id === id || r.downloaded_model_id === id || r.model_id === id);
    return row ? row.display_name : model.splitModelId(id).name;
  }

  /** The agents whose new chats use a staged model (each agent's own /status; for the delete confirm). */
  async function agentsUsing(variantId) {
    const names = ctx.api.profiles();
    const out = [];
    await Promise.all(names.map(async (name) => {
      try {
        const st = name === env.profile() ? state.status : await ctx.api.rest('/api/local-models/status', { profile: name, signal: controller.signal });
        if (st?.active_model_id === variantId) out.push(name);
      } catch { /* an agent that can't answer is left out */ }
    }));
    return out.sort();
  }

  function catalogState() {
    if (state.catalogSkipped) return 'readonly';
    if (state.catalog) return 'ready';
    if (state.catalogError) return 'error';
    return 'loading';
  }

  // ---------- writes owned by the page ----------
  async function sideload() {
    if (ctx.readOnly) return;
    if (!globalThis.HSNative?.call) { ctx.toast({ kind: 'warning', title: t('sideloadNoPicker') }); return; }
    let files = [];
    try {
      files = await globalThis.HSNative.call('dialog.openFiles', { multiple: false, directories: false, extensions: ['gguf'], includeData: false });
    } catch (error) {
      ctx.toast({ kind: 'error', title: t('sideloadNoPicker'), detail: message(error?.message) });
      return;
    }
    const path = Array.isArray(files) && files[0] ? String(files[0].path || '') : '';
    if (!path) return; // cancelled
    try {
      const res = await ctx.api.rest('/api/local-models/sideload', { method: 'POST', body: { path } });
      const name = res?.model_id || path.split('/').pop();
      if (res?.already_present) ctx.toast({ kind: 'info', title: t('sideloadPresentToast', { name }) });
      else ctx.toast({ kind: 'success', title: t('sideloadedToast', { name }), detail: t('sideloadedDetail') });
    } catch (error) {
      if (!isAbort(error)) toastError(error);
    }
    refreshSoon({ catalog: true });
  }

  async function installEngine() {
    if (ctx.readOnly) return;
    const eng = model.engineState(state.status, env.jobs.list());
    const update = eng.state === 'running' || eng.state === 'stopped';
    const tag = state.status?.configured_tag || state.status?.tag || '';
    const bullets = [t('installBulletHost')];
    if (update && state.status?.server_running) bullets.push(t('installBulletRestart'));
    const ok = await kit.confirm({
      title: update ? t('updateTitle') : t('installTitle'),
      message: t('installMessage', { tag }),
      bullets,
      confirmLabel: update ? t('updateConfirm') : t('installConfirm'),
      tone: 'primary',
    });
    if (!ok) return;
    try {
      const res = await ctx.api.rest('/api/local-models/runtime/install', { method: 'POST', body: {} });
      if (res?.job_id) env.jobs.track(res.job_id, { kind: 'runtime-install', sheet: true, title: update ? t('updateActivity') : t('installActivity'), name: `llama.cpp ${res.tag || tag}` });
    } catch (error) {
      if (!isAbort(error)) toastError(error);
    }
    refreshSoon({});
  }

  async function setServer(action) {
    if (ctx.readOnly) return;
    const agent = env.profile();
    if (action === 'stop') {
      const ok = await kit.confirm({
        title: t('stopTitle'),
        message: t('stopMessage'),
        bullets: [t('stopBulletAgent', { agent })],
        confirmLabel: t('stopConfirm'),
        tone: 'primary',
      });
      if (!ok) return;
    }
    try {
      await ctx.api.rest('/api/local-models/server', { method: 'POST', profile: agent, body: { action } });
      ctx.toast({ kind: 'success', title: action === 'stop' ? t('stoppedToast') : t('startedToast') });
    } catch (error) {
      if (!isAbort(error)) toastError(error, { managed: true });
    }
    refreshSoon({ hardware: true });
  }

  async function quickstart() {
    if (ctx.readOnly) return;
    const agent = env.profile();
    const pick = (state.catalog || []).find((row) => row.recommended);
    if (!pick) { ctx.toast({ kind: 'warning', title: t('quickNoPick') }); return; }
    const bullets = [];
    if (!state.status?.runtime_installed) bullets.push(t('quickBulletEngine'));
    if (!pick.downloaded) bullets.push(t('quickBulletDownload', { size: pick.size_label || '' }));
    bullets.push(t('quickBulletApply'));
    const ok = await kit.confirm({
      title: t('quickTitle', { name: pick.display_name, agent }),
      message: t('quickMessage', { name: pick.display_name, agent }),
      bullets,
      confirmLabel: t('quickConfirm'),
      tone: 'primary',
    });
    if (!ok || agent !== env.profile()) return;
    try {
      const res = await ctx.api.rest('/api/local-models/quickstart', { method: 'POST', profile: agent, body: { model_id: pick.id } });
      if (res?.job_id) env.jobs.track(res.job_id, { kind: 'quickstart', sheet: true, title: t('quickActivity', { name: res.display_name || pick.display_name }), name: res.display_name || pick.display_name, agent });
    } catch (error) {
      if (!isAbort(error)) toastError(error, { managed: true });
    }
    refreshSoon({ catalog: true });
  }

  async function retryDownload(view) {
    if (ctx.readOnly || !view?.modelId) return;
    env.jobs.dismiss(view);
    const row = (state.catalog || []).find((r) => r.id === view.modelId);
    if (row) { await env.catalog.download({ type: 'catalog', row, name: row.display_name }); return; }
    // A Hugging Face build has no catalog row: download its variant id again (Hermes resolves exact ids).
    try {
      const res = await ctx.api.rest('/api/local-models/download', { method: 'POST', body: { model_id: view.modelId } });
      if (res?.job_id) env.jobs.track(res.job_id, { name: view.target || view.modelId, kind: 'model-download' });
    } catch (error) {
      if (!isAbort(error)) toastError(error);
    }
  }

  // ---------- panels ----------
  function engineButtons(eng, { hideInstall = false } = {}) {
    const list = [];
    const write = (opts) => { const b = kit.button({ size: 'regular', kind: 'secondary', ...opts }); if (ctx.readOnly) kit.disableForReadOnly(b); return b; };
    if (eng.state === 'missing' && !hideInstall) list.push(write({ label: t('engineInstall'), icon: 'download', kind: 'primary', onClick: () => { void installEngine(); } }));
    if (eng.state === 'running') list.push(write({ label: t('engineTurnOff'), icon: 'stop', onClick: () => { void setServer('stop'); } }));
    if (eng.state === 'stopped') list.push(write({ label: t('engineTurnOn'), icon: 'play', onClick: () => { void setServer('start'); } }));
    if ((eng.state === 'running' || eng.state === 'stopped') && eng.update) list.push(write({ label: t('engineUpdateButton'), icon: 'download', onClick: () => { void installEngine(); } }));
    return list;
  }

  function renderEngine() {
    const eng = model.engineState(state.status, env.jobs.list());
    const job = eng.job || null;
    const hideInstall = eng.state === 'missing' && calloutKind() === 'no-engine';
    const sig = JSON.stringify([hideInstall, eng.state, eng.tag, eng.backend, eng.update, eng.pinned, state.statusError?.message || '', job ? [job.status, job.phase, job.percent] : null, ctx.readOnly]);
    if (sig === engineSig) return;
    engineSig = sig;
    if (!state.loadedOnce && !state.status && !state.statusError) {
      engineEl.replaceChildren(h('div', { class: 'hs-lm-panel-head' }, h('h2', { class: 'hs-lm-panel-title', text: t('engineTitle') })), kit.skeleton({ kind: 'rows', count: 2 }));
      return;
    }
    const tone = { running: 'ok', stopped: 'neutral', missing: 'warn', installing: 'accent', unknown: 'neutral' }[eng.state] || 'neutral';
    const label = { running: t('engineRunning'), stopped: t('engineStopped'), missing: t('engineMissing'), installing: t('engineInstalling'), unknown: t('engineUnknown') }[eng.state];
    const backend = eng.backend === 'metal' ? t('backendMetal') : eng.backend;
    const build = eng.tag ? (backend ? t('engineBuildBackend', { tag: eng.tag, backend }) : t('engineBuild', { tag: eng.tag })) : '';
    const text = state.statusError && eng.state === 'unknown'
      ? ''
      : { running: t('engineRunningText'), stopped: t('engineStoppedText'), missing: t('engineMissingText') }[eng.state] || '';
    const parts = [
      h('div', { class: 'hs-lm-panel-head' }, h('h2', { class: 'hs-lm-panel-title', text: t('engineTitle') }), kit.statusDot({ tone, pulse: eng.state === 'running' || eng.state === 'installing', label })),
      build ? h('p', { class: 'hs-lm-panel-big', text: build }) : null,
      text ? h('p', { class: 'hs-lm-panel-text', text }) : null,
    ];
    if (eng.state === 'installing' && job) {
      const fill = h('span', { class: 'hs-lm-bar-fill', style: { width: `${Math.max(2, job.percent ?? 0)}%` } });
      parts.push(h('div', { class: 'hs-lm-panel-progress' },
        h('span', { class: ['hs-lm-bar', job.determinate ? null : 'is-indeterminate'], attrs: { 'aria-hidden': 'true' } }, fill),
        h('span', { class: 'hs-lm-progress-text', text: `${env.jobs.phaseText(job)}${job.determinate ? ` · ${job.percent ?? 0}%` : ''}` })));
    }
    if (eng.update && (eng.state === 'running' || eng.state === 'stopped')) parts.push(h('p', { class: 'hs-lm-panel-text is-note', text: t('engineUpdate', { tag: eng.pinned }) }));
    const buttons = engineButtons(eng, { hideInstall });
    if (buttons.length) parts.push(h('div', { class: 'hs-lm-panel-actions' }, ...buttons.map((b) => b.el)));
    if ((eng.state === 'missing' && !hideInstall) || eng.update) parts.push(h('p', { class: 'hs-lm-footnote', text: t('engineContacts', { host: model.HOSTS.engine }) }));
    if (state.statusError && eng.state === 'unknown') parts.push(kit.errorState({ error: state.statusError, onRetry: () => { void refresh(); } }));
    engineEl.replaceChildren(...parts.filter(Boolean));
    engineEl.dataset.state = eng.state;
  }

  function renderMemory() {
    const mem = model.memoryView(state.hardware, state.status);
    const unsupported = state.hardware && !mem;
    const sig = JSON.stringify([mem, unsupported, state.hardwareSkipped, state.hardwareError?.message || '', Boolean(state.hardware)]);
    if (sig === memorySig) return;
    memorySig = sig;
    const parts = [h('div', { class: 'hs-lm-panel-head' }, h('h2', { class: 'hs-lm-panel-title', text: t('memoryTitle') }))];
    if (mem) {
      parts.push(h('p', { class: 'hs-lm-panel-big', text: mem.uma ? t('memoryTotal', { total: size(mem.total) }) : t('memoryTotalPlain', { total: size(mem.total) }) }));
      const pct = (f) => `${Math.max(0, Math.min(100, f * 100)).toFixed(2)}%`;
      parts.push(h('div', {
        class: 'hs-lm-membar',
        role: 'img',
        aria: { label: t('memoryBarLabel', { models: size(mem.models), other: size(mem.other), free: size(mem.available) }) },
      },
      h('span', { class: 'hs-lm-membar-models', style: { width: pct(mem.fractions.models) } }),
      h('span', { class: 'hs-lm-membar-other', style: { width: pct(mem.fractions.other) } }),
      h('span', { class: 'hs-lm-membar-free', style: { width: pct(mem.fractions.free) } })));
      const legend = (cls, label, value) => h('span', { class: 'hs-lm-legend-item' }, h('span', { class: ['hs-lm-legend-dot', cls], attrs: { 'aria-hidden': 'true' } }), h('span', { text: label }), h('span', { class: 'hs-lm-legend-value', text: value }));
      parts.push(h('div', { class: 'hs-lm-legend' },
        legend('is-models', t('memoryModels'), size(mem.models)),
        legend('is-other', t('memoryOther'), size(mem.other)),
        legend('is-free', t('memoryFree'), size(mem.available))));
      if (mem.usableNow !== null) parts.push(h('p', { class: 'hs-lm-panel-text', text: t('memoryUsable', { size: size(mem.usableNow) }) }));
      parts.push(h('p', { class: 'hs-lm-footnote', text: t('memoryFooter') }));
    } else if (state.hardwareSkipped) {
      parts.push(h('p', { class: 'hs-lm-panel-text', text: t('memoryReadOnly') }));
    } else if (unsupported) {
      parts.push(h('p', { class: 'hs-lm-panel-text', text: t('memoryUnsupported') }));
    } else if (state.hardwareError) {
      parts.push(kit.errorState({ error: state.hardwareError, onRetry: () => { void refresh(); } }));
    } else if (!state.loadedOnce) {
      parts.push(kit.skeleton({ kind: 'rows', count: 2 }));
    } else {
      parts.push(h('p', { class: 'hs-lm-panel-text', text: t('memoryUnavailable') }));
    }
    memoryEl.replaceChildren(...parts);
  }

  /** The top callout: 'no-engine' (Install engine… lives there, not twice) | 'no-models' | ''. */
  function calloutKind() {
    const st = state.status;
    if (!st || env.filtersActive()) return '';
    const installing = env.jobs.list().some((v) => v.active && (v.kind === 'runtime-install' || v.kind === 'quickstart'));
    if (!st.runtime_installed && !installing) return 'no-engine';
    if (!model.stagedIds(st).length && !env.jobs.list().some((v) => v.active)) return 'no-models';
    return '';
  }

  function renderCallout() {
    const agent = env.profile();
    const kind = calloutKind();
    const sig = `${kind}|${agent}|${ctx.readOnly}|${Boolean(state.catalog)}`;
    if (sig === calloutSig) return;
    calloutSig = sig;
    if (!kind) { calloutEl.replaceChildren(); return; }
    const actions = [];
    if (kind === 'no-engine') {
      const install = kit.button({ label: t('engineInstall'), icon: 'download', kind: 'primary', onClick: () => { void installEngine(); } });
      if (ctx.readOnly) kit.disableForReadOnly(install);
      actions.push(install);
      if (state.catalog?.some((r) => r.recommended)) {
        const quick = kit.button({ label: t('quickstartButton', { agent }), kind: 'secondary', onClick: () => { void quickstart(); } });
        if (ctx.readOnly) kit.disableForReadOnly(quick);
        actions.push(quick);
      }
    } else if (state.catalog) {
      actions.push(kit.button({ label: t('browseModels'), kind: 'secondary', icon: 'chevron-down', onClick: () => env.catalog.catalogEl.scrollIntoView?.({ block: 'start', behavior: 'smooth' }) }));
    }
    calloutEl.replaceChildren(kit.emptyState({
      icon: 'local-models',
      title: kind === 'no-engine' ? t('emptyNoEngineTitle') : t('emptyNoModelsTitle'),
      message: kind === 'no-engine'
        ? (actions.length > 1 ? t('emptyNoEngineText', { agent }) : t('emptyNoEngineTextPlain'))
        : t('emptyNoModelsText'),
      actions,
    }));
    calloutEl.firstElementChild?.classList.add('hs-lm-empty');
    if (kind === 'no-engine') calloutEl.firstElementChild?.append(h('p', { class: 'hs-lm-footnote hs-lm-empty-note', text: t('engineContacts', { host: model.HOSTS.engine }) }));
  }

  function renderBanner() {
    // A refusal (e.g. 400 "no PM version pin") shows at once; a transient blip (offline, timeout, restart) only after
    // two failed reads in a row, so the 2 s poll never flickers a banner. The last good state stays, dimmed.
    const transient = ['offline', 'timeout', 'unavailable', 'unauthorized'].includes(state.statusError?.kind);
    const show = state.statusError && state.loadedOnce && (state.status === null || !transient || (state.statusFails || 0) >= 2);
    engineEl.classList.toggle('is-stale', Boolean(state.statusError && state.status));
    if (show) {
      if (!bannerClose) {
        bannerClose = frame.showBanner({
          tone: 'warn',
          text: t('statusErrorBanner', { message: message(state.statusError.fullMessage ?? state.statusError.message ?? '') }).trim(),
          action: { label: ctx.common('retry'), onClick: () => { bannerClose?.(); bannerClose = null; void refresh(); } },
        });
      }
    } else if (bannerClose) { bannerClose(); bannerClose = null; }
  }

  function renderHeader() {
    const mem = model.memoryView(state.hardware, state.status);
    frame.setSubtitle(state.loadedOnce ? (mem ? t('subtitleMemory', { memory: size(mem.total) }) : t('subtitle')) : t('loadingSubtitle'));
    frame.setFreshness(state.loading && state.loadedOnce ? 'updating' : (state.statusAt ? new Date(state.statusAt) : (state.at ? new Date(state.at) : null)));
    const chip = env.jobs.chip();
    frame.setActivity(chip.count, chip.onClick, chip.label);
    // Nav dot while a download or install moves (DESIGN §2.2 row 13; w4check): only from this page's own job reads.
    ctx.badge?.set?.({ count: null, tone: 'accent', dot: chip.count > 0, label: chip.count > 0 ? chip.label : '' });
  }

  function renderAll() {
    renderHeader();
    // Nothing answered at all (offline, Hermes down): one error card for the page.
    const nothing = state.loadedOnce && !state.status && !state.hardware && !state.catalog && state.statusError
      && (state.catalogError || state.catalogSkipped) && (state.hardwareError || state.hardwareSkipped);
    if (nothing && state.statusError.kind !== 'refused' && state.statusError.kind !== 'invalid') {
      pageError.replaceChildren(kit.errorState({ error: state.statusError, onRetry: () => { void refresh(); } }));
      for (const node of [panelsEl, calloutEl, env.catalog.downloadsEl, env.catalog.catalogEl, env.catalog.stagedEl, env.hub.el]) node.hidden = true;
      if (bannerClose) { bannerClose(); bannerClose = null; }
      return;
    }
    pageError.replaceChildren();
    for (const node of [panelsEl, calloutEl, env.catalog.downloadsEl, env.catalog.catalogEl, env.catalog.stagedEl, env.hub.el]) node.hidden = false;
    renderBanner();
    renderEngine();
    renderMemory();
    renderCallout();
    env.catalog.render();
  }

  function clearFilters() {
    state.search = '';
    state.show = 'all';
    searchField.set('');
    showPopup.set('all');
    renderAll();
  }

  // ---------- overflow ----------
  function overflowItems() {
    const eng = model.engineState(state.status, env.jobs.list());
    const ro = ctx.readOnly;
    const agent = env.profile();
    const items = [{ id: 'refresh', title: t('menuRefresh') }, { separator: true }];
    if (eng.state === 'missing') items.push({ id: 'install', title: t('menuInstallEngine'), enabled: !ro });
    if (eng.state === 'running') items.push({ id: 'stop', title: t('menuTurnOff'), enabled: !ro });
    if (eng.state === 'stopped') items.push({ id: 'start', title: t('menuTurnOn'), enabled: !ro });
    if ((eng.state === 'running' || eng.state === 'stopped')) items.push({ id: 'update', title: t('menuUpdateEngine'), enabled: !ro && Boolean(eng.update) });
    items.push({ id: 'quick', title: t('menuQuickstart', { agent }), enabled: !ro && Boolean(state.catalog?.some((r) => r.recommended)) });
    items.push({ separator: true }, { id: 'agent', title: t('menuAgentModel', { agent }) });
    return items;
  }

  function onOverflow(id) {
    if (id === 'refresh') void refresh();
    else if (id === 'install' || id === 'update') void installEngine();
    else if (id === 'stop') void setServer('stop');
    else if (id === 'start') void setServer('start');
    else if (id === 'quick') void quickstart();
    else if (id === 'agent') void ctx.router.go('agents', { tab: 'model', params: { select: env.profile() } });
  }

  async function refresh() {
    frame.setFreshness('updating');
    await loadAll({ force: true });
    renderHeader();
  }

  // ---------- scope ----------
  const offScope = ctx.scope.onChange(() => {
    resetAgent();
    state.profile = env.profile();
    engineSig = '';
    calloutSig = '';
    renderAll();
    if (state.visible) void loadAll({ force: true });
    else state.stale = true;
  });

  let firstShow = true;
  renderAll();
  return {
    async show({ params = {} } = {}) {
      // A re-show while already visible keeps the in-flight reads (the shell calls show() again then, w1check hook 2).
      if (!state.visible || controller.signal.aborted) controller = new AbortController();
      state.visible = true;
      const stale = state.stale || (state.loadedOnce && Date.now() - state.at > STALE_MS) || state.profile !== env.profile();
      state.stale = false;
      renderAll();
      try {
        await loadAll({ force: stale && state.loadedOnce });
        if (!state.loadedOnce && !state.loading) await loadAll({ force: true });
        env.jobs.schedule();
        scheduleStatus();
        env.hub.render();
        const wanted = params?.select || params?.id;
        if (wanted) {
          const key = env.catalog.keyFor(wanted);
          if (key) { env.catalog.select(key); env.catalog.reveal(key); }
        }
        if (params?.section === 'hub') env.hub.el.scrollIntoView?.({ block: 'start' });
      } finally {
        if (firstShow) { firstShow = false; resolveReady(); }
      }
    },
    hide() {
      state.visible = false;
      controller.abort();
      clearTimeout(statusTimer);
      statusTimer = 0;
      // w4check: a re-read still waiting (e.g. after a download that just finished) is dropped here; the next show
      // reads everything again instead of keeping a catalog that still offers Download for it.
      if (soonTimer) state.stale = true;
      clearTimeout(soonTimer);
      soonTimer = 0;
      soonWhat = {};
      env.jobs.stop();
      env.jobs.schedule(); // hidden: the slow 5 s check only while a job still moves
      env.hub.stop();
    },
    refresh,
    ready,
    debugState() {
      const items = env.catalog.items();
      const eng = model.engineState(state.status, env.jobs.list());
      const errors = [];
      if (state.statusError) errors.push(`status:${state.statusError.kind || 'error'}`);
      if (state.hardwareError) errors.push(`hardware:${state.hardwareError.kind || 'error'}`);
      if (state.catalogError) errors.push(`catalog:${state.catalogError.kind || 'error'}`);
      if (env.jobs.error) errors.push(`jobs:${env.jobs.error.kind || 'error'}`);
      const mem = model.memoryView(state.hardware, state.status);
      return {
        profile: env.profile(),
        tab: null,
        loaded: state.loadedOnce,
        counts: {
          catalog: state.catalog ? state.catalog.length : null,
          fits: state.catalog ? state.catalog.filter((r) => r.fits && !r.needs_engine).length : null,
          downloaded: state.catalog ? state.catalog.filter((r) => r.downloaded).length : null,
          staged: model.stagedIds(state.status).length,
          stagedOnly: items.staged.length,
          loaded: Object.values(state.status?.loaded_models || {}).filter((s) => s === 'loaded').length,
          downloadsGroup: items.downloads.length,
          shownCatalog: env.catalog.catalogEl.querySelectorAll('.hs-lm-row').length,
        },
        engine: { state: eng.state, tag: eng.tag || null, update: Boolean(eng.update) },
        agent: { enabled: state.status ? Boolean(state.status.enabled) : null, activeModel: state.status?.active_model_id ?? null },
        memory: mem ? { total: mem.total, free: mem.available, models: mem.models } : null,
        selected: env.catalog.selected,
        jobs: env.jobs.debug(),
        hub: env.hub.debug(),
        statusPolling: Boolean(statusTimer),
        lastModelOptions: env.lastModelOptions || null,
        filters: { show: state.show, search: state.search },
        errors,
        readOnlySkipped: [...state.skipped],
      };
    },
    unmount() {
      offScope();
      controller.abort();
      background.abort();
      clearTimeout(statusTimer);
      clearTimeout(soonTimer);
      env.jobs.stop();
      env.hub.stop();
      frame.dispose();
      root.replaceChildren();
    },
  };
}
