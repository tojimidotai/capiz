// Capiz › Local models › jobs (long-running pattern B, system-usage-localmodels-backups §1.5): engine installs,
// model downloads, quick setup and activations run as Hermes jobs in gateway memory. This tracker reads
// GET /api/local-models/jobs (Tier A) on show, then polls it 700 ms while a job runs and 3 s while one is paused, and
// stops when nothing is active (Desktop's cadence). While the page is hidden it checks every 5 s only while a job
// moves (w4check: the nav dot and the end toast). A job that settles gets a toast and the page refreshes what it
// changed (at once, or on the next show when hidden); setup jobs (engine, quick setup) get an Activity sheet that
// can be hidden (the header Activity chip tracks them). Pause and resume are POSTs (writes: never in the read-only
// test). A gateway restart forgets every job (local_models.py 51-53): a tracked job that vanishes says so.

const BACKGROUND_POLL_MS = 5000;

export function createJobs(env) {
  const { ctx, kit, t, model } = env;
  const state = {
    views: [],
    loaded: false,
    error: null,
    loading: null,
    timer: 0,
    started: new Set(),          // job ids this page started (a job may settle before the first poll sees it running)
    dismissed: new Set(),        // failed jobs the user dismissed (memory only: jobs vanish with the gateway anyway)
    meta: new Map(),             // job id → { name, agent, kind, sheet, title }
    gen: 0,
  };

  function list() { return state.views; }
  function active() { return state.views.filter((v) => v.active); }
  function byId(id) { return state.views.find((v) => v.id === id) || null; }

  async function load() {
    if (state.loading) return state.loading;
    const gen = ++state.gen;
    const promise = (async () => {
      try {
        // Hidden page (w4check): the page's own signal is aborted on hide, so the slow background poll uses its own.
        const payload = await env.read('/api/local-models/jobs', env.isVisible() ? {} : { signal: env.backgroundSignal() });
        if (gen !== state.gen) return;
        const next = model.normaliseJobs(payload);
        const previous = state.views;
        state.views = next;
        state.loaded = true;
        state.error = null;
        for (const view of next) syncSheet(view);
        for (const view of model.settledJobs(previous, next, state.started)) settled(view);
        for (const view of model.vanishedJobs(previous, next)) vanished(view);
      } catch (error) {
        if (gen !== state.gen) return;
        if (env.isAbort(error)) return;
        state.error = error;
      } finally {
        if (gen === state.gen) state.loading = null;
      }
      env.onJobs();
      schedule();
    })();
    state.loading = promise;
    return promise;
  }

  function schedule() {
    clearTimeout(state.timer);
    state.timer = 0;
    // A hidden window counts as a hidden page (integ-runtime F1): only a moving job keeps a slow check.
    if (!env.isVisible() || env.windowVisible?.() === false) {
      // w4check: while the page is hidden and a job still moves, check every 5 s (Tier A, memory-only read) so the
      // nav dot (DESIGN §2.2) clears and the end toast (DESIGN §4.13) arrives without coming back. Paused jobs wait.
      if (state.views.some((v) => v.running)) state.timer = setTimeout(() => { state.timer = 0; void load(); }, BACKGROUND_POLL_MS);
      return;
    }
    const waiting = [...state.started].some((id) => !byId(id));
    const delay = model.jobPollDelay(state.views) || (waiting ? 700 : 0);
    if (delay) state.timer = setTimeout(() => { state.timer = 0; void load(); }, delay);
  }

  /** A POST answered with a job id: watch it (and optionally show its Activity sheet). */
  function track(jobId, meta = {}) {
    if (!jobId) return;
    const id = String(jobId);
    state.started.add(id);
    state.meta.set(id, { ...meta });
    if (meta.sheet) openSheet(id);
    void load();
  }

  // ---------- Activity sheets (setup jobs) ----------
  function openSheet(id) {
    const meta = state.meta.get(id) || {};
    if (meta.handle) return;
    const view = byId(id);
    const handle = kit.activity({
      title: meta.title || view?.target || t('installActivity'),
      phases: [{ afterMs: 0, text: t('phaseStarting') }],
      determinate: false,
      onHide: () => { meta.handle = null; },
    });
    meta.handle = handle;
    state.meta.set(id, meta);
    handle.result.then(() => { if (meta.handle === handle) meta.handle = null; });
    if (view) syncSheet(view);
  }

  function phaseText(view) {
    return view.phaseKey ? t(view.phaseKey) : (view.detail || view.phase || t('phaseStarting'));
  }

  function syncSheet(view) {
    const meta = state.meta.get(view.id);
    const handle = meta?.handle;
    if (!handle) return;
    if (view.active) {
      handle.setPhase(view.paused ? t('progressPausedNoTotal') : phaseText(view));
      // Bytes, speed and time left only while bytes move; other phases keep the bar but drop a stale speed.
      const moving = view.phase === 'downloading' || view.phase === 'downloading-runtime';
      if (view.determinate) handle.setProgress(moving ? { done: view.done, total: view.total, rate: view.rate, eta: view.eta } : { done: view.done, total: view.total });
    }
  }

  // ---------- settling ----------
  function nameOf(view) {
    return state.meta.get(view.id)?.name || view.target || view.modelId || '';
  }

  function settled(view) {
    const meta = state.meta.get(view.id) || {};
    const name = nameOf(view);
    const agent = meta.agent || env.profile();
    const ok = view.finished;
    const detail = view.error ? env.message(view.error) : '';
    let title = '';
    let body = '';
    let action = null;
    if (view.kind === 'runtime-install') {
      title = ok ? t('engineReadyToast') : t('engineFailedToast');
      body = ok ? '' : detail;
    } else if (view.kind === 'model-activate') {
      title = ok ? t('activatedToast', { agent, name: env.displayName(view.modelId) || name }) : t('activateFailedToast', { agent });
      body = ok ? t('activatedDetail', { agent }) : detail;
    } else if (view.kind === 'quickstart') {
      title = ok ? t('quickDoneToast', { name, agent }) : t('quickFailedToast');
      body = ok ? t('activatedDetail', { agent }) : detail;
    } else {
      title = ok ? t('downloadDoneToast', { name }) : t('downloadFailedToast', { name });
      body = ok ? t('downloadDoneDetail') : detail;
      if (!ok && view.modelId && !ctx.readOnly) action = { label: t('retry'), onClick: () => env.retryDownload(view) };
    }
    if (meta.handle) {
      if (ok) meta.handle.done({ ok: true, title, detail: body });
      else meta.handle.done({ ok: false, title, detail: body });
      meta.handle = null;
    } else {
      ctx.toast({ kind: ok ? 'success' : 'error', title, detail: body, action });
    }
    state.started.delete(view.id);
    env.afterJob(view, { ...meta, agent, name });
  }

  function vanished(view) {
    const meta = state.meta.get(view.id) || {};
    if (meta.handle) { meta.handle.done({ ok: false, title: t('jobGoneToast'), detail: nameOf(view) }); meta.handle = null; }
    else ctx.toast({ kind: 'warning', title: t('jobGoneToast'), detail: nameOf(view) });
    state.started.delete(view.id);
    env.afterJob(view, { ...meta, gone: true });
  }

  // ---------- pause / resume (writes) ----------
  async function pause(view) {
    if (ctx.readOnly || !view?.canPause) return;
    try {
      const res = await ctx.api.rest('/api/local-models/download/pause', { method: 'POST', body: { job_id: view.id } });
      if (res && res.paused === false) ctx.toast({ kind: 'warning', title: t('pauseFailed') });
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
    }
    await load();
  }

  async function resume(view) {
    if (ctx.readOnly || !view?.canResume) return;
    try {
      const res = await ctx.api.rest('/api/local-models/download/resume', { method: 'POST', body: { job_id: view.id } });
      if (res && res.resumed === false) ctx.toast({ kind: 'warning', title: t('resumeFailed') });
      else state.started.add(view.id);
    } catch (error) {
      if (!env.isAbort(error)) env.toastError(error);
    }
    await load();
  }

  function dismiss(view) {
    if (!view) return;
    state.dismissed.add(view.id);
    env.onJobs();
  }

  /** The header Activity chip: running/paused jobs; a click reopens a setup job's sheet or shows the first download. */
  function chip() {
    // Only work that is moving counts (DESIGN §3.2: the chip shows while a long task runs); a paused download waits.
    const list = state.views.filter((v) => v.running);
    const downloads = list.filter((v) => v.isDownload);
    const label = list.length && downloads.length === list.length
      ? t('downloadingChip', { count: downloads.length })
      : t('activityChip', { count: list.length });
    const setup = list.find((v) => v.isSetup && v.kind !== 'model-activate');
    return {
      count: list.length,
      label,
      onClick: () => {
        if (setup) {
          if (!state.meta.has(setup.id)) state.meta.set(setup.id, { title: setup.target });
          openSheet(setup.id);
        } else if (list[0]) env.reveal(list[0]);
      },
    };
  }

  return {
    load,
    schedule,
    track,
    pause,
    resume,
    dismiss,
    chip,
    list,
    active,
    byId,
    phaseText,
    dismissed: () => state.dismissed,
    get loaded() { return state.loaded; },
    get error() { return state.error; },
    stop() { clearTimeout(state.timer); state.timer = 0; state.gen += 1; state.loading = null; },
    debug() {
      return {
        loaded: state.loaded,
        total: state.views.length,
        running: state.views.filter((v) => v.running).length,
        paused: state.views.filter((v) => v.paused).length,
        failed: state.views.filter((v) => v.failed).length,
        polling: Boolean(state.timer),
        started: [...state.started],
        error: state.error ? state.error.kind || 'error' : null,
      };
    },
  };
}
