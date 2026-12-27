// Capiz › Skills › install (DESIGN §6.3 and §4.12-4.13; skills-tools §3.4): scan before install, stricter
// than Desktop. The sheet reads the skill without installing it (GET /api/skills/hub/scan and /preview in parallel),
// shows Hermes' verdict, policy and findings, and enables Install only when the policy is "allow". Install sends
// POST /api/skills/hub/install {identifier} (?profile= always), then the Activity sheet polls
// /api/actions/<name>/status every 1.2 s; a block found by the install child itself is parsed from the log and shown as
// a scan report. createTasks() also runs uninstall and update actions and drives the header Activity chip.

const INSTALL_PHASES = (t) => [
  { afterMs: 0, text: t('installPhaseFetch') },
  { afterMs: 2500, text: t('installPhaseScan') },
  { afterMs: 5000, text: t('installPhaseCopy') },
];

function scanRawText(scan, t) {
  const lines = [];
  if (scan.summary) lines.push(scan.summary);
  if (scan.policy_reason) lines.push(scan.policy_reason);
  const counts = scan.severity_counts && typeof scan.severity_counts === 'object' ? Object.entries(scan.severity_counts).filter(([, n]) => n) : [];
  if (counts.length) lines.push(counts.map(([level, n]) => `${level}: ${n}`).join(' · '));
  for (const f of Array.isArray(scan.findings) ? scan.findings : []) {
    lines.push(`${String(f.severity || '').toUpperCase().padEnd(8)} ${String(f.category || '').padEnd(14)} ${[f.file, f.line].filter((x) => x !== undefined && x !== null && x !== '').join(':')}  ${f.description || ''}`);
  }
  const tier1 = scan.tier1;
  if (tier1 && typeof tier1 === 'object') {
    const incomplete = Array.isArray(tier1.incomplete_checks) && tier1.incomplete_checks.length ? t('rawIncomplete', { list: tier1.incomplete_checks.join(', ') }) : '';
    lines.push('', [t(tier1.passed ? 'rawExtraPassed' : 'rawExtraNotPassed'), incomplete].filter(Boolean).join(' '));
    for (const f of Array.isArray(tier1.findings) ? tier1.findings : []) lines.push(`${String(f.severity || '').toUpperCase().padEnd(8)} ${f.check || ''} ${[f.file, f.line].filter(Boolean).join(':')}  ${f.message || ''}`);
  }
  return lines.join('\n');
}

/** Open the install sheet for a hub entry (official row or search result). */
export function openInstallSheet(env, entry) {
  const { ctx, kit, t, c, model } = env;
  const h = kit.h;
  if (ctx.readOnly) return null;
  const profile = env.profile();
  const info = model.trustInfo(entry);
  const verdictWord = (v) => ({ safe: c('verdictSafe'), caution: c('verdictCaution'), dangerous: c('verdictDangerous') }[v] || c('verdictUnknown')).toLowerCase();

  const statusIcon = h('span', { class: 'hs-skills-install-icon' }, kit.spinner({ size: 16 }));
  const statusTitle = h('strong', { text: t('installChecking', { name: entry.name }) });
  const statusText = h('p', { text: t('installCheckingHelp') });
  const status = h('div', { class: 'hs-skills-install-status', role: 'status' }, statusIcon, h('div', null, statusTitle, statusText));
  const third = info.kind === 'third-party' ? kit.infoCallout({ tone: 'warn', title: t('thirdPartyTitle'), text: t('thirdPartyText', { repo: info.repo }) }) : null;
  const panes = {
    scan: h('div', { class: 'hs-skills-install-pane', dataset: { pane: 'scan' } }, kit.skeleton({ kind: 'rows', count: 3 })),
    preview: h('div', { class: 'hs-skills-install-pane hs-skills-doc-body', dataset: { pane: 'preview' }, hidden: true }, kit.skeleton({ kind: 'mono', count: 8 })),
    files: h('div', { class: 'hs-skills-install-pane', dataset: { pane: 'files' }, hidden: true }, kit.skeleton({ kind: 'rows', count: 3 })),
  };
  const seg = kit.segmented({
    items: [{ id: 'scan', title: t('tabScan') }, { id: 'preview', title: t('tabPreview') }, { id: 'files', title: t('tabFiles') }],
    value: 'scan', role: 'tablist', ariaLabel: t('installTitle', { name: entry.name, agent: profile }),
    onChange: (id) => { for (const [key, pane] of Object.entries(panes)) pane.hidden = key !== id; },
  });
  const body = h('div', { class: 'hs-skills-install' }, status, third, seg.el, panes.scan, panes.preview, panes.files);
  const subtitle = info.kind === 'official' ? t('hubBylineOfficial') : info.kind === 'third-party' ? t('hubBylineThirdParty')
    : t('hubBylineOther', { source: model.sourceLabel(entry.source), trust: env.trustWord(entry.trust_level) });

  const controller = new AbortController();
  const sheet = kit.sheet({
    title: t('installTitle', { name: entry.name, agent: profile }),
    subtitle,
    size: 'large',
    body,
    actions: [
      { id: 'cancel', label: c('cancel'), kind: 'cancel' },
      { id: 'install', label: t('installAction'), kind: 'primary', disabled: true },
    ],
    onAction: async (id) => {
      if (id !== 'install') return true;
      try {
        const res = await ctx.api.rest('/api/skills/hub/install', { method: 'POST', profile, body: { identifier: entry.identifier } });
        env.tasks.start({ kind: 'install', action: String(res?.name || ''), profile, title: t('installing', { name: entry.name }), name: entry.name, entry });
        return true;
      } catch (error) {
        if (env.isAbort(error)) return false;
        ctx.toast({ kind: 'error', title: t('installFailed', { name: entry.name }), detail: error?.message || kit.errorTitle(error) });
        return false;
      }
    },
  });
  sheet.el.classList.add('hs-skills-install-sheet');
  sheet.setActionDisabled('install', true, t('installWaitReason'));
  sheet.result.then(() => controller.abort());

  const setStatus = (glyph, tone, title, text) => {
    statusIcon.replaceChildren(glyph ? kit.icon(glyph, { size: 16 }) : kit.spinner({ size: 16 }));
    status.dataset.tone = tone || '';
    statusTitle.textContent = title;
    statusText.textContent = text || '';
    statusText.hidden = !text;
  };

  (async () => {
    try {
      const scan = await ctx.api.rest('/api/skills/hub/scan', { profile, query: { identifier: entry.identifier }, timeoutMs: 60_000, signal: controller.signal });
      const verdict = String(scan?.verdict || '').toLowerCase();
      const allowed = scan?.policy === 'allow';
      const trust = String(scan?.trust_level || entry.trust_level || '');
      const sentence = t('installBlockedText', { trust: env.trustWord(trust), verdict: verdictWord(verdict) });
      // The report states Hermes' rule for this kind of source; the status card above states the outcome.
      const rule = trust === 'builtin' ? t('policyBuiltin') : trust === 'trusted' ? t('policyTrusted') : t('policyCommunity');
      panes.scan.replaceChildren(kit.scanReport({ verdict, policy: allowed ? 'allow' : 'block', policyReason: rule, findings: Array.isArray(scan?.findings) ? scan.findings : [], raw: scanRawText(scan || {}, t) }));
      if (allowed) {
        setStatus('check', verdict === 'safe' ? 'ok' : 'warn', c('policyAllows'), scan?.summary || '');
        sheet.setActionDisabled('install', false);
      } else {
        setStatus('slash-circle', 'danger', t('installBlockedTitle'), sentence);
        sheet.setActionDisabled('install', true, t('installBlockedReason'));
      }
    } catch (error) {
      if (env.isAbort(error)) return;
      panes.scan.replaceChildren(kit.errorState({ error }));
      setStatus('warning', 'danger', t('installScanFailed'), error?.message || kit.errorTitle(error));
      sheet.setActionDisabled('install', true, t('installScanFailed'));
    }
  })();

  (async () => {
    try {
      const res = await ctx.api.rest('/api/skills/hub/preview', { profile, query: { identifier: entry.identifier }, timeoutMs: 45_000, signal: controller.signal });
      panes.preview.replaceChildren(kit.markdown(model.stripFrontmatter(String(res?.skill_md || ''))));
      const files = Array.isArray(res?.files) ? res.files.map(String) : [];
      panes.files.replaceChildren(files.length
        ? h('ul', { class: 'hs-skills-files' }, ...files.map((name) => h('li', null, kit.icon('file', { size: 12 }), h('span', { text: name }))))
        : h('p', { class: 'hs-skills-note', text: t('previewNoFiles') }));
    } catch (error) {
      if (env.isAbort(error)) return;
      panes.preview.replaceChildren(kit.errorState({ error }));
      panes.files.replaceChildren(kit.errorState({ error }));
    }
  })();

  return sheet;
}

/** Background hub actions (install, uninstall, update): polls, Activity sheets, the header chip, end toasts. */
export function createTasks(env) {
  const { ctx, kit, t, model } = env;
  const tasks = new Map();
  let seq = 0;
  let paused = true;

  function syncChip() {
    try { env.onTasksChanged?.(); } catch (error) { console.warn('Capiz skills: task listener failed', error); }
    const running = [...tasks.values()].filter((task) => task.status === 'running');
    if (!running.length) { env.activity.clear('tasks'); return; }
    const last = running[running.length - 1];
    const n = running.filter((task) => task.kind === last.kind).length;
    const label = last.kind === 'install' ? t('activityInstall', { count: n }) : last.kind === 'uninstall' ? t('activityUninstall', { count: n }) : t('activityUpdate', { count: n });
    env.activity.set('tasks', label, () => reopen(last));
  }

  function openSheet(task) {
    const act = kit.activity({
      title: task.title,
      phases: task.kind === 'install' ? INSTALL_PHASES(t) : [{ afterMs: 0, text: task.title }],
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
        profile: task.profile, lines: 200, intervalMs: 1200, signal: controller.signal,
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
    task.lines = res.lines?.length ? res.lines : task.lines;
    finish(task, res);
  }

  function report(task, { ok, title, detail, actions = [], tone }) {
    if (task.sheet) {
      task.sheet.done({ ok, title, detail, actions: actions.map((a) => ({ label: a.label, kind: a.kind || 'secondary', onClick: a.onClick })) });
    } else {
      ctx.toast({ kind: tone || (ok ? 'success' : 'error'), title, detail, action: actions[0] ? { label: actions[0].label, onClick: actions[0].onClick } : null });
    }
  }

  function showScanReport(name, scan) {
    if (!scan) return;
    kit.sheet({
      title: t('scanReportTitle', { name }),
      size: 'large',
      body: kit.scanReport({ verdict: scan.verdict, policy: scan.policy, policyReason: scan.policyReason, findings: scan.findings }),
      actions: [{ id: 'done', label: env.c('done'), kind: 'primary' }],
    });
  }

  function finish(task, res) {
    task.status = 'done';
    task.result = res.status;
    const agent = task.profile;
    const same = agent === env.profile();
    if (task.kind === 'install') {
      const r = model.installResult(res);
      const name = task.name;
      const scan = model.scanFromLog(r.parsed);
      const outcomes = {
        installed: { ok: true, title: t('installDone', { name }), detail: t('installDoneDetail', { agent }) },
        exists: { ok: true, title: t('installExists', { name }), detail: t('installExistsDetail') },
        blocked: { ok: false, title: t('installBlocked', { name }), detail: r.parsed.hard ? `${t('installBlockedDone')} ${t('installBlockedHard')}` : t('installBlockedDone'),
          actions: scan ? [{ label: t('showScan'), onClick: () => showScanReport(name, scan) }] : [] },
        fetch: { ok: false, title: t('installFetchFailed', { name }), detail: r.parsed.message },
        gone: { ok: false, title: t('installGone'), detail: t('installGoneDetail', { name }), tone: 'warning' },
        timeout: { ok: false, title: t('installTimeout'), detail: env.c('stillWorking'), tone: 'warning' },
        failed: { ok: false, title: t('installFailed', { name }), detail: res.error?.message || model.lastLine(res.lines) },
      };
      report(task, outcomes[r.key] || outcomes.failed);
      task.outcome = r.key;
      if (same) env.afterWrite({ official: true, delay: r.key === 'timeout' ? 10_000 : 0 });
    } else if (task.kind === 'uninstall') {
      const parsed = model.parseUninstallLog(res.lines);
      const ok = res.status === 'ok';
      task.outcome = ok ? 'uninstalled' : res.status;
      if (ok) {
        report(task, { ok: true, title: t('uninstalled', { name: task.name }), detail: parsed.message });
        if (same && env.skillInspector.current?.() === task.name) env.insp.close();
      } else {
        report(task, { ok: false, title: t('uninstallFailed', { name: task.name }), detail: res.status === 'gone' || res.status === 'unknown' ? t('installGoneDetail', { name: task.name }) : (parsed.message || res.error?.message || model.lastLine(res.lines)) });
      }
      if (same) env.afterWrite({ official: true, delay: 0 });
    } else if (task.kind === 'update') {
      const parsed = model.parseUpdateLog(res.lines);
      const parts = [];
      if (parsed.skipped.length) parts.push(t('updatedSkipped', { names: parsed.skipped.join(', ') }));
      if (parsed.failed.length) parts.push(t('updatedFailed', { names: parsed.failed.join(', ') }));
      const ok = res.status === 'ok';
      task.outcome = ok ? 'updated' : res.status;
      const title = ok
        ? (parsed.updated.length ? t('updatedDone', { count: parsed.updated.length }) : t('updatedNothing'))
        : (res.status === 'gone' || res.status === 'unknown' ? t('installGone') : t('updateFailed'));
      report(task, { ok, title, detail: parts.join(' ') || (ok ? '' : model.lastLine(res.lines)), tone: ok ? 'success' : (parsed.updated.length ? 'warning' : 'error') });
      try { task.onDone?.(parsed); } catch { /* the page refreshes anyway */ }
      if (same) env.afterWrite({ official: true, delay: 0 });
    }
    syncChip();
    // Keep a short history for the harness; drop finished tasks after a while.
    setTimeout(() => { if (tasks.get(task.id) === task && task.status === 'done') tasks.delete(task.id); }, 120_000);
  }

  return {
    start({ kind, action, profile, title, name, entry = null, sheet = true, onDone = null }) {
      const task = { id: ++seq, kind, action, profile, title, name, entry, lines: [], status: 'running', result: null, outcome: null, sheet: null, controller: null, onDone };
      tasks.set(task.id, task);
      if (!action) { finish(task, { status: 'failed', exitCode: null, lines: [] }); return task; }
      if (sheet) openSheet(task);
      syncChip();
      void poll(task);
      return task;
    },
    /** The page was hidden: stop polling (actions keep running in Hermes). */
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
      env.activity.clear('tasks');
    },
    /** The running install of this catalog entry for this agent, if any (rows show it inline). */
    installing(identifier, profile) {
      return [...tasks.values()].some((task) => task.kind === 'install' && task.status === 'running' && task.entry?.identifier === identifier && task.profile === profile);
    },
    list: () => [...tasks.values()].map((task) => ({ kind: task.kind, action: task.action, profile: task.profile, status: task.status, outcome: task.outcome, lines: task.lines.length })),
  };
}
