// Capiz › Tools › long-running work (DESIGN §4.13; skills-tools §1.3). Two Hermes actions, each a single
// shared name: `tools-post-setup` (an install a provider needs: started by switching a toolset on, or by Install…) and
// `computer-use-grant` (the macOS permission prompt). Polls GET /api/actions/{name}/status?profile= (1.2 s for installs
// with a live log in the Activity sheet, 1.5 s for the grant, as Desktop does), keeps the header Activity chip, pauses
// while the page is hidden (the work keeps running in Hermes) and picks up where it is on the next show.

export function createTasks(env) {
  const { ctx, kit, t, model } = env;
  const tasks = new Map();
  let seq = 0;
  let paused = true;

  function syncChip() {
    const running = [...tasks.values()].filter((task) => task.status === 'running');
    const setup = running.filter((task) => task.kind === 'post-setup');
    const grant = running.find((task) => task.kind === 'grant');
    if (setup.length) {
      const last = setup[setup.length - 1];
      env.activity.set('setup', t('activitySetup', { count: setup.length }), () => reopen(last));
    } else env.activity.clear('setup');
    if (grant) env.activity.set('grant', t('activityGrant'), null);
    else env.activity.clear('grant');
  }

  const SETUP_PHASES = () => [
    { afterMs: 0, text: t('setupPhaseStart') },
    { afterMs: 2500, text: t('setupPhaseWork') },
    { afterMs: 45_000, text: t('setupPhaseLong') },
  ];

  function openSheet(task) {
    const act = kit.activity({
      title: t('setupTitle', { label: task.label }),
      phases: SETUP_PHASES(),
      log: true,
      onHide: () => { if (task.sheet === act) task.sheet = null; },
    });
    if (task.lines.length) act.replaceLines(task.lines);
    task.sheet = act;
    act.result.then(() => { if (task.sheet === act) task.sheet = null; });
    return act;
  }

  function reopen(task) {
    if (task.status !== 'running' || task.sheet) return;
    openSheet(task);
  }

  async function poll(task) {
    if (paused || task.status !== 'running' || task.controller) return;
    const controller = new AbortController();
    task.controller = controller;
    let res;
    try {
      res = await ctx.api.pollAction(task.action, {
        profile: task.profile,
        lines: task.kind === 'grant' ? 50 : 300,
        intervalMs: task.kind === 'grant' ? 1500 : 1200,
        maxPolls: 150,
        signal: controller.signal,
        onUpdate: (outcome) => {
          task.lines = outcome.lines;
          task.sheet?.replaceLines(outcome.lines);
        },
      });
    } catch (error) {
      if (env.isAbort(error)) { if (task.controller === controller) task.controller = null; return; }
      res = { status: 'failed', exitCode: null, lines: task.lines, error };
    }
    if (task.controller === controller) task.controller = null;
    if (res.lines?.length) task.lines = res.lines;
    finish(task, res);
  }

  function report(task, { ok, title, detail, actions = [], tone }) {
    if (task.sheet) {
      task.sheet.done({ ok, title, detail, actions });
    } else {
      ctx.toast({ kind: tone || (ok ? 'success' : 'error'), title, detail, action: actions[0] ? { label: actions[0].label, onClick: () => actions[0].onClick?.() } : null });
    }
  }

  function finish(task, res) {
    task.status = 'done';
    task.result = res.status;
    if (task.kind === 'grant') {
      syncChip();
      try { env.cards.afterGrant(res); } catch (error) { console.warn('Capiz tools: grant listener failed', error); }
    } else {
      const label = task.label;
      const retry = { label: t('tryAgain'), kind: 'secondary', onClick: (handle) => { handle?.close?.(); startPostSetup({ key: task.key, toolset: task.toolset, label, profile: task.profile }); } };
      const outcomes = {
        ok: task.key === 'cua_driver'
          ? { ok: true, title: t('setupDoneHelper'), detail: t('setupDoneHelperDetail') }
          : { ok: true, title: t('setupDone', { label }), detail: t('setupDoneDetail') },
        failed: { ok: false, title: t('setupFailed', { label }), detail: res.error ? (res.error.fullMessage ?? res.error.message ?? '') : model.lastLine(res.lines), actions: ctx.readOnly ? [] : [retry] },
        gone: { ok: false, title: t('setupGone'), detail: t('setupGoneDetail'), tone: 'warning' },
        unknown: { ok: false, title: t('setupGone'), detail: t('setupGoneDetail'), tone: 'warning' },
        timeout: { ok: false, title: t('setupTimeout', { label }), detail: ctx.common('stillWorking'), tone: 'warning' },
      };
      report(task, outcomes[res.status] || outcomes.failed);
      syncChip();
      if (task.profile === env.profile()) {
        env.afterWrite({ delay: res.status === 'timeout' ? 10_000 : 0 });
        env.inspector.afterSetup(task.toolset);
      }
      env.cards.afterSetup(task.key);
    }
    setTimeout(() => { if (tasks.get(task.id) === task && task.status === 'done') tasks.delete(task.id); }, 120_000);
  }

  function track({ kind, action, profile, key = '', toolset = '', label = '', sheet = true }) {
    // One shared action name: a new run replaces an older one in Hermes, so stop tracking the old one.
    for (const old of tasks.values()) {
      if (old.action === action && old.status === 'running') { try { old.controller?.abort(); } catch { /* ignore */ } old.status = 'replaced'; old.sheet?.close?.(); }
    }
    const task = { id: ++seq, kind, action, profile, key, toolset, label, lines: [], status: 'running', result: null, sheet: null, controller: null };
    tasks.set(task.id, task);
    if (sheet && kind === 'post-setup') openSheet(task);
    syncChip();
    void poll(task);
    return task;
  }

  /** A switch answered post_setup_started (or Install… spawned it): follow `tools-post-setup`. */
  function postSetup({ key, toolset, label, profile, action = 'tools-post-setup' }) {
    return track({ kind: 'post-setup', action, profile, key, toolset, label });
  }

  /** Install… for a provider or the Computer Use helper: POST …/{toolset}/post-setup {key}, then follow it. */
  async function startPostSetup({ key, toolset, label, profile }) {
    if (ctx.readOnly) return null;
    if (running('post-setup')) { reopen([...tasks.values()].find((task) => task.kind === 'post-setup' && task.status === 'running')); return null; }
    try {
      const res = await ctx.api.rest(`/api/tools/toolsets/${encodeURIComponent(toolset)}/post-setup`, { method: 'POST', profile, body: { key } });
      return postSetup({ key: String(res?.key || key), toolset, label, profile, action: String(res?.name || 'tools-post-setup') });
    } catch (error) {
      if (!env.isAbort(error)) ctx.toast({ kind: 'error', title: t('setupStartFailed', { label }), detail: String(error?.fullMessage ?? error?.message ?? '') || kit.errorTitle(error) });
      return null;
    }
  }

  function running(kind) {
    return [...tasks.values()].some((task) => task.status === 'running' && (!kind || task.kind === kind));
  }

  return {
    postSetup,
    startPostSetup,
    grant: ({ action, profile }) => track({ kind: 'grant', action, profile, sheet: false }),
    running,
    /** The page was hidden: stop polling (the work keeps running in Hermes). */
    pause() {
      paused = true;
      for (const task of tasks.values()) { try { task.controller?.abort(); } catch { /* ignore */ } task.controller = null; }
    },
    /** The page is shown again: pick up every running action where it is now. */
    resume() {
      paused = false;
      for (const task of tasks.values()) if (task.status === 'running') void poll(task);
    },
    stop() {
      this.pause();
      tasks.clear();
      env.activity.clear('setup');
      env.activity.clear('grant');
    },
    list: () => [...tasks.values()].map((task) => ({ kind: task.kind, action: task.action, key: task.key, toolset: task.toolset, profile: task.profile, status: task.status, result: task.result, lines: task.lines.length, sheet: Boolean(task.sheet) })),
  };
}
