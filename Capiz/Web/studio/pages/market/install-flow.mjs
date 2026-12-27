// Capiz › Hermes Market: the install flow (one sheet: check → review → install → result), the update flow
// (update → consent / scan / result), Update all (summary) and Remove (confirm). DESIGN §6.1, §4.11-4.13;
// market-plugins-kanban §3-4. Single blocking RPCs: phases follow the elapsed time (never fake percentages); Hide
// keeps the work going (the header Activity chip tracks it and a toast reports the end); a client timeout is not a
// failure ("Still working in Hermes", then a re-list). Capiz never restarts Hermes from here and never sends
// install_desktop / remove_desktop.

import { classifyInspect, installParams, classifyInstallError, activationModel, classifyUpdate, updateAllSummary } from './flow-model.mjs';
import { shortList, prettyName } from './ui.mjs';

const isAbortError = (error) => Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');

export function createFlows({ ctx, data, onActivity, openInstalled, nameFor }) {
  const { kit, t } = ctx;
  const h = kit.h;
  const c = ctx.common;

  // ---------------------------------------------------------------------------------------------------------------
  // One sheet whose steps swap body, title and buttons. Buttons: cancel (left of the pair), secondary, primary.

  function flowSheet({ title, onClosed }) {
    let step = null;
    let ticker = 0;
    const handle = kit.sheet({
      title,
      size: 'medium',
      body: h('div'),
      actions: [
        { id: 'cancel', label: c('cancel'), kind: 'cancel' },
        { id: 'secondary', label: '…', kind: 'secondary' },
        { id: 'primary', label: '…', kind: 'primary' },
      ],
      onAction: (id) => {
        const fn = id === 'primary' ? step?.primary?.run : id === 'secondary' ? step?.secondary?.run : step?.cancel?.run;
        const answer = typeof fn === 'function' ? fn() : undefined;
        if (id === 'cancel') return answer !== false;
        return answer === true;
      },
    });
    handle.el.classList.add('hs-market-flow');
    handle.result.then((value) => { clearInterval(ticker); onClosed?.(value); });
    function set(next) {
      step = next;
      clearInterval(ticker);
      handle.setTitle(next.title || title);
      handle.setBody(next.body);
      for (const id of ['cancel', 'secondary', 'primary']) {
        const spec = next[id];
        const btn = handle.button(id);
        if (!btn) continue;
        btn.el.hidden = !spec;
        handle.setActionDisabled(id, !spec || spec.disabled === true, spec?.reason || '');
        if (spec) handle.setActionLabel(id, spec.label);
      }
      if (typeof next.tick === 'function') { next.tick(); ticker = setInterval(next.tick, 500); }
      setTimeout(() => {
        const target = next.primary && !next.primary.disabled ? handle.button('primary') : next.cancel ? handle.button('cancel') : null;
        if (target && !target.el.hidden && handle.el.isConnected) target.el.focus({ preventScroll: true });
      }, 40);
    }
    return { set, close: (value = null) => handle.close(value), handle, get step() { return step; } };
  }

  /** A progress body (spinner, phase by elapsed time, elapsed clock, indeterminate bar, hint) + its ticker. */
  function progress({ phases, hint, since }) {
    const phaseEl = h('p', { class: 'hs-k-act-phase', text: phases[0]?.text || c('loading') });
    const elapsedEl = h('span', { class: 'hs-k-act-elapsed', text: '0:00' });
    const body = h('div', { class: 'hs-market-progress hs-k-act-live' },
      h('div', { class: 'hs-k-act-row' }, kit.spinner({ size: 14 }), phaseEl, elapsedEl),
      h('div', { class: 'hs-k-progress is-indeterminate', role: 'progressbar', aria: { label: phases[0]?.text || '' } }, h('span', { class: 'hs-k-progress-fill' })),
      hint ? h('p', { class: 'hs-k-act-hint', text: hint }) : null);
    const tick = () => {
      const ms = Date.now() - since;
      elapsedEl.textContent = ctx.fmt.duration(ms / 1000, { style: 'clock' });
      const current = [...phases].reverse().find((phase) => ms >= (phase.afterMs || 0));
      if (current && phaseEl.textContent !== current.text) phaseEl.textContent = current.text;
    };
    return { body, tick };
  }

  const para = (text, cls = 'hs-market-flow-text') => h('p', { class: cls, text });
  /** The name people see for an installed plugin (catalog title, else a readable form of its id). */
  const display = (profile, row) => (typeof nameFor === 'function' ? nameFor(profile, row) : '') || prettyName(row?.name || '');

  // ---------------------------------------------------------------------------------------------------------------
  // Activation report (install, update)

  function report(model, { profile, onOpenSettings, onOpenInstalled }) {
    const sections = [];
    const section = (titleText, ...children) => h('section', { class: 'hs-market-report-section' }, h('h3', { class: 'hs-market-report-title', text: titleText }), ...children);
    const item = (glyph, text, detail = '', tone = '') => h('li', { class: ['hs-market-report-item', tone ? `is-${tone}` : ''] },
      kit.icon(glyph, { size: 13 }), h('div', null, h('span', { class: 'hs-market-report-main', text }), detail ? h('span', { class: 'hs-market-report-detail', text: detail }) : null));
    const ready = [];
    for (const server of model.servers) {
      if (server.connected) ready.push(item('bolt', t('reportServer', { name: server.name }), server.tools.length ? t('reportServerTools', { count: server.tools.length }) : t('reportServerNoTools')));
      else ready.push(item('warning', t('reportServerFailed', { name: server.name }), server.error, 'warn'));
    }
    for (const skill of model.skills) ready.push(item('skills', t('reportSkill', { name: skill.name }), skill.description));
    for (const command of model.commands) ready.push(item('terminal', t('reportCommand', { name: command })));
    for (const hook of model.hooks) ready.push(item('routines', t('reportHook', { name: hook })));
    if (ready.length) sections.push(section(t('reportReadyNow'), h('ul', { class: 'hs-market-report-list' }, ...ready)));
    const next = [];
    if (model.nextChat.tools.length) next.push(item('tools', t('reportNextTools', { count: model.nextChat.tools.length, list: shortList(model.nextChat.tools, 6) })));
    if (model.nextChat.prompt.length) next.push(item('chats', t('reportNextPrompt')));
    if (next.length && model.enabled) sections.push(section(t('reportNextChat'), h('ul', { class: 'hs-market-report-list' }, ...next)));
    if (model.missingEnv.length) {
      const open = kit.button({ label: t('openSettings'), kind: 'secondary', size: 'small', icon: 'key', onClick: () => onOpenSettings?.() });
      sections.push(section(t('reportNeedsSettings'), para(t('reportNeedsSettingsText'), 'hs-market-report-text'),
        h('div', { class: 'hs-market-report-keys' }, ...model.missingEnv.map((env) => h('code', { class: 'hs-market-key', text: env }))), h('div', { class: 'hs-market-report-actions' }, open.el)));
    }
    if (model.needsRestart) {
      const open = kit.button({ label: t('openSystem'), kind: 'secondary', size: 'small', icon: 'system', onClick: () => { flowCloseAll(); ctx.router.go('system'); } });
      sections.push(section(t('reportRestart'), para(t('reportRestartText'), 'hs-market-report-text'),
        model.missingDependencies.length ? para(t('reportRestartDeps', { list: model.missingDependencies.join(', ') }), 'hs-market-report-text hs-market-mono') : null,
        h('div', { class: 'hs-market-report-actions' }, open.el)));
    }
    if (model.loadError) sections.push(kit.infoCallout({ tone: 'danger', text: t('reportLoadError', { error: model.loadError }) }));
    if (model.keptDisabled) {
      const open = kit.button({ label: t('openInInstalled'), kind: 'secondary', size: 'small', icon: 'chevron-right', onClick: () => onOpenInstalled?.() });
      sections.push(section(t('statusOff'), para(t('reportKeptOff'), 'hs-market-report-text'), h('div', { class: 'hs-market-report-actions' }, open.el)));
    }
    if (model.platformsRestarted.length) sections.push(para(t('reportChatApps', { list: model.platformsRestarted.join(', ') }), 'hs-market-report-text'));
    if (model.pythonDependencies.length) sections.push(section(t('reportPackages'), para(model.pythonDependencies.join(', '), 'hs-market-report-text hs-market-mono')));
    if (model.knownIssues.length) sections.push(section(t('reportIssues'), h('ul', { class: 'hs-market-report-list' }, ...model.knownIssues.map((text) => item('warning', text, '', 'warn')))));
    if (model.warnings.length) sections.push(section(t('reportNotes'), h('ul', { class: 'hs-market-report-list is-notes' }, ...model.warnings.map((text) => item('info', text)))));
    if (!sections.length || (model.enabled && !ready.length && !model.missingEnv.length && !model.needsRestart && !model.keptDisabled && !next.length)) {
      sections.unshift(para(t('reportNothing'), 'hs-market-report-text'));
    }
    void profile;
    return h('div', { class: 'hs-market-report' }, ...sections);
  }

  const openSheets = new Set();
  function flowCloseAll() { for (const sheet of [...openSheets]) sheet.close(null); }

  // ---------------------------------------------------------------------------------------------------------------
  // Install

  function install(entry, { profile = ctx.scope.get() } = {}) {
    if (ctx.api.readOnly) { ctx.toast({ kind: 'info', title: c('readOnlyReason') }); return null; }
    const key = `install\n${profile}\n${entry.name}`;
    const existing = data.jobs.get(key);
    if (existing) { showInstall(existing); return existing; }
    const job = { key, kind: 'install', profile, entry, title: entry.title || entry.name, step: 'inspecting', running: true, phaseAt: Date.now(),
      inspect: null, consent: 'none', force: false, outcome: null, result: null, report: null, error: null, sheet: null, hidden: false, rechecks: 0, timer: 0 };
    data.addJob(job);
    onActivity?.();
    showInstall(job);
    void runInspect(job);
    return job;
  }

  function showInstall(job) {
    if (job.sheet) return;
    job.hidden = false;
    job.sheet = flowSheet({ title: t('installTitle', { title: job.title }), onClosed: (value) => installClosed(job, value) });
    openSheets.add(job.sheet);
    renderInstall(job);
  }

  function installClosed(job, value) {
    openSheets.delete(job.sheet);
    job.sheet = null;
    if (['inspecting', 'review', 'desktop-only', 'inspect-failed', 'exists', 'source_moved'].includes(job.step)) {
      job.cancelled = true;
      job.running = false;
      data.dropJob(job);
    } else if (job.step === 'installing') {
      job.hidden = true;
      ctx.toast({ kind: 'info', title: t('installHiddenToast', { title: job.title }), detail: t('installHiddenDetail') });
    } else if (job.step === 'timeout' || job.step === 'rechecking') {
      job.hidden = true;
    } else {
      data.dropJob(job);
    }
    void value;
    onActivity?.();
  }

  async function runInspect(job) {
    job.step = 'inspecting';
    job.running = true;
    job.phaseAt = Date.now();
    job.error = null;
    renderInstall(job);
    let result;
    try {
      result = await ctx.api.rpc('plugins.manage', { action: 'inspect', catalog_name: job.entry.name }, { profile: job.profile });
    } catch (error) {
      if (isAbortError(error)) return;
      if (job.cancelled) return;
      job.error = error;
      job.step = 'inspect-failed';
      job.running = false;
      renderInstall(job);
      onActivity?.();
      return;
    }
    const verdict = classifyInspect(result);
    data.rememberInspect(job.profile, job.entry.name, job.entry.sha, verdict);
    if (job.cancelled) return;
    job.inspect = verdict;
    job.running = false;
    job.step = verdict.kind === 'failed' ? 'inspect-failed' : verdict.kind === 'desktop-only' ? 'desktop-only' : 'review';
    renderInstall(job);
    onActivity?.();
  }

  async function runInstall(job) {
    job.step = 'installing';
    job.running = true;
    job.phaseAt = Date.now();
    job.error = null;
    renderInstall(job);
    onActivity?.();
    let result;
    try {
      result = await ctx.api.rpc('plugins.manage', installParams({ catalogName: job.entry.name, inspect: job.inspect, consent: job.consent, force: job.force }), { profile: job.profile });
    } catch (error) {
      if (isAbortError(error)) return;
      job.error = error;
      job.outcome = classifyInstallError(error);
      job.running = false;
      if (job.outcome.kind === 'timeout') {
        job.step = 'timeout';
        job.running = true;
        scheduleRecheck(job);
      } else {
        job.step = ['exists', 'source_moved', 'scan_blocked'].includes(job.outcome.kind) ? job.outcome.kind : 'refused';
        if (job.hidden) ctx.toast({ kind: 'error', title: t('installFailedToast', { title: job.title }), detail: job.outcome.message || '', action: { label: t('installOpen'), onClick: () => showInstall(job) } });
      }
      renderInstall(job);
      onActivity?.();
      return;
    }
    job.running = false;
    job.result = result;
    job.report = activationModel(result);
    job.step = 'done';
    afterInstall(job, job.report.enabled);
    renderInstall(job);
    onActivity?.();
  }

  function afterInstall(job, enabled) {
    data.patchEntry(job.profile, job.entry.name, { installed: true, updateAvailable: false, installedSha: job.inspect?.sha || null, runtimeStatus: enabled ? 'enabled' : 'inactive' });
    void data.loadInstalled(job.profile, { force: true, quiet: true });
    // The open sheet shows the result itself; a toast reports the end only when the sheet was hidden (DESIGN §4.13).
    if (!job.sheet) {
      const action = { label: t('installOpen'), onClick: () => openInstalled?.(job.profile, job.result?.plugin_name || job.inspect?.agentName || job.entry.name) };
      ctx.toast({ kind: 'success', title: enabled ? t('installedToast', { title: job.title, agent: job.profile }) : t('installedOffToast', { title: job.title, agent: job.profile }), action });
      data.dropJob(job);
    }
  }

  function scheduleRecheck(job) {
    clearTimeout(job.timer);
    job.timer = setTimeout(async () => {
      job.step = 'rechecking';
      renderInstall(job);
      const record = await data.loadInstalled(job.profile, { force: true, quiet: true });
      const agentName = job.inspect?.agentName || job.entry.name;
      const row = (record.data || []).find((item) => (item.catalogName === job.entry.name && (!job.inspect?.sha || !item.installedSha || item.installedSha === job.inspect.sha)) || item.name === agentName);
      if (row) {
        job.step = 'timeout-found';
        job.running = false;
        job.result = { plugin_name: row.name };
        afterInstall(job, row.on);
      } else if (++job.rechecks < 6) {
        job.step = 'timeout';
        scheduleRecheck(job);
      } else {
        job.step = 'timeout-unconfirmed';
        job.running = false;
        if (!job.sheet) data.dropJob(job);
      }
      renderInstall(job);
      onActivity?.();
    }, 10_000);
  }

  function renderInstall(job) {
    data.touchJob(job);
    const sheet = job.sheet;
    if (!sheet) return;
    const { entry } = job;
    const titleFor = t('installTitleFor', { title: job.title, agent: job.profile });
    const close = { label: t('close') };
    const openInInstalled = () => { const name = job.result?.plugin_name || job.inspect?.agentName || entry.name; sheet.close(null); openInstalled?.(job.profile, name); return true; };
    switch (job.step) {
      case 'inspecting': {
        const p = progress({ phases: [{ afterMs: 0, text: t('inspectPhaseRead', { sha: entry.shaShort || '…' }) }, { afterMs: 4000, text: t('inspectPhaseCheck') }, { afterMs: 20000, text: t('inspectPhaseSlow') }], hint: t('inspectHint'), since: job.phaseAt });
        sheet.set({ title: t('installTitle', { title: job.title }), body: p.body, tick: p.tick, cancel: { label: c('cancel') } });
        break;
      }
      case 'review': {
        const inspect = job.inspect;
        const parts = h('ul', { class: 'hs-market-parts' },
          h('li', { class: 'is-ok' }, kit.icon('check', { size: 13 }), h('span', { text: t('reviewAgentPart') })),
          inspect.kind === 'agent+desktop' ? h('li', { class: 'is-muted' }, kit.icon('puzzle-off', { size: 13 }), h('span', { text: t('reviewDesktopPart') })) : null);
        const blocks = [parts];
        if (inspect.capabilities.length) {
          blocks.push(para(t('reviewPermissions'), 'hs-market-flow-lead'),
            h('ul', { class: 'hs-k-consent-list' }, ...inspect.capabilities.map((cap) => h('li', { class: 'hs-k-consent-item' }, kit.icon('shield', { size: 14 }),
              h('div', null, h('strong', { text: cap.description || cap.id }), h('p', { class: 'hs-market-mono', text: cap.id }))))),
            para(t('reviewPermissionsWithoutHelp'), 'hs-market-flow-help'));
        }
        if (inspect.insecure) blocks.push(kit.infoCallout({ tone: 'warn', text: t('reviewInsecure') }));
        if (inspect.warnings.length) blocks.push(kit.infoCallout({ tone: 'warn', title: t('reviewWarnings'), text: inspect.warnings.join('\n') }));
        blocks.push(para(t('reviewEffect'), 'hs-market-flow-help'));
        blocks.push(h('p', { class: 'hs-k-consent-source', text: t('reviewSource', { repo: entry.repoLabel || entry.repo, sha: (inspect.sha || entry.sha).slice(0, 7) }) }));
        const caps = inspect.capabilities.length > 0;
        sheet.set({
          title: titleFor,
          body: h('div', { class: 'hs-market-review' }, ...blocks),
          cancel: { label: c('cancel') },
          secondary: caps ? { label: t('reviewWithout'), run: () => { job.consent = 'without'; void runInstall(job); return false; } } : null,
          primary: { label: caps ? t('reviewAllow') : t('reviewInstall'), run: () => { job.consent = caps ? 'allow' : 'none'; void runInstall(job); return false; } },
        });
        break;
      }
      case 'desktop-only':
        sheet.set({ title: t('installTitle', { title: job.title }), body: h('div', { class: 'hs-market-review' }, kit.notInStudio({ kind: 'desktop-only' }),
          h('p', { class: 'hs-k-consent-source', text: t('reviewSource', { repo: entry.repoLabel || entry.repo, sha: (job.inspect?.sha || entry.sha).slice(0, 7) }) })), cancel: close });
        break;
      case 'inspect-failed': {
        const error = job.error;
        const body = error
          ? (error.kind === 'readonly' ? kit.readOnlyState({ what: 'write' }) : kit.errorState({ error }))
          : kit.infoCallout({ tone: 'danger', title: t('inspectFailedTitle'), text: job.inspect?.error || '' });
        const extra = job.inspect?.warnings?.length ? kit.infoCallout({ tone: 'warn', title: t('reviewWarnings'), text: job.inspect.warnings.join('\n') }) : null;
        sheet.set({ title: t('installTitle', { title: job.title }), body: h('div', { class: 'hs-market-review' }, body, extra), cancel: close,
          primary: error?.kind === 'readonly' ? null : { label: c('retry'), run: () => { void runInspect(job); return false; } } });
        break;
      }
      case 'installing': {
        const p = progress({ phases: [{ afterMs: 0, text: t('installPhaseInstall') }, { afterMs: 6000, text: t('installPhaseLoad') }, { afterMs: 45000, text: t('installPhaseSlow') }], hint: t('installHint'), since: job.phaseAt });
        sheet.set({ title: titleFor, body: p.body, tick: p.tick, cancel: { label: c('hide') } });
        break;
      }
      case 'done': {
        const model = job.report;
        const head = h('div', { class: ['hs-market-outcome', model.enabled ? 'is-ok' : 'is-neutral'] }, kit.icon(model.enabled ? 'check' : 'info', { size: 18 }),
          h('div', null, h('strong', { text: model.enabled ? t('resultTitle', { title: job.title }) : t('resultTitleOff', { title: job.title }) }), h('p', { text: t('resultFor', { agent: job.profile }) })));
        const name = job.result?.plugin_name || job.inspect?.agentName || entry.name;
        sheet.set({
          title: t('installTitle', { title: job.title }),
          body: h('div', { class: 'hs-market-result' }, head, report(model, {
            profile: job.profile,
            onOpenSettings: () => { sheet.close(null); openInstalled?.(job.profile, name, { settings: true }); },
            onOpenInstalled: () => { sheet.close(null); openInstalled?.(job.profile, name); },
          })),
          primary: { label: t('done'), run: () => true },
        });
        break;
      }
      case 'exists':
        sheet.set({ title: t('existsTitle', { title: job.title }), body: h('div', { class: 'hs-market-review' }, para(t('existsText', { agent: job.profile }))),
          cancel: { label: c('cancel') }, primary: { label: t('replace'), run: () => { job.force = true; void runInstall(job); return false; } } });
        break;
      case 'source_moved':
        sheet.set({ title: t('movedTitle'), body: h('div', { class: 'hs-market-review' }, para(t('movedText')), para(job.outcome?.message || '', 'hs-market-flow-quote')),
          cancel: { label: c('cancel') }, primary: { label: t('checkAgain'), run: () => { job.force = false; job.consent = 'none'; void runInspect(job); return false; } } });
        break;
      case 'scan_blocked': {
        const outcome = job.outcome;
        const caution = outcome.verdict === 'caution';
        const scan = kit.scanReport({ verdict: outcome.verdict, policy: 'block', policyReason: caution ? t('blockedCaution') : t('blockedDangerous'), findings: outcome.findings });
        // Hermes sends the report as text inside the refusal: show it as given, findings table only when it parsed.
        if (!outcome.findings.length) scan.querySelector('.hs-k-findings-none')?.remove();
        const reportView = kit.monoViewer({ lines: String(outcome.report || outcome.message || '').split('\n'), wrap: true, maxLines: 400 });
        reportView.el.classList.add('hs-market-scan-text');
        sheet.set({ title: t('blockedTitle'), body: h('div', { class: 'hs-market-review' }, scan, h('h3', { class: 'hs-market-report-title', text: t('blockedReport') }), reportView.el),
          cancel: close, secondary: caution && outcome.retry ? { label: t('installAnyway'), run: () => { job.force = true; void runInstall(job); return false; } } : null });
        break;
      }
      case 'refused': {
        const error = job.error;
        const retryable = ['offline', 'unavailable'].includes(error?.kind);
        const body = error?.kind === 'readonly' ? kit.readOnlyState({ what: 'write' }) : kit.errorState({ error });
        sheet.set({ title: t('refusedTitle', { title: job.title }), body: h('div', { class: 'hs-market-review' }, body), cancel: close,
          primary: retryable ? { label: c('retry'), run: () => { void runInstall(job); return false; } } : null });
        break;
      }
      case 'timeout':
      case 'rechecking':
        sheet.set({ title: t('timeoutTitle'), body: h('div', { class: 'hs-market-review' }, para(t('timeoutText')),
          job.step === 'rechecking' ? h('p', { class: 'hs-market-flow-help hs-market-inline-busy' }, kit.spinner({ size: 12 }), h('span', { text: t('timeoutChecking') })) : null), cancel: close });
        break;
      case 'timeout-found':
        sheet.set({ title: t('timeoutFoundTitle', { title: job.title }), body: h('div', { class: 'hs-market-review' },
          h('div', { class: 'hs-market-outcome is-ok' }, kit.icon('check', { size: 18 }), h('div', null, h('strong', { text: t('timeoutFoundTitle', { title: job.title }) }), h('p', { text: t('timeoutFoundText') })))),
        cancel: close, primary: { label: t('openInInstalled'), run: openInInstalled } });
        break;
      case 'timeout-unconfirmed':
        sheet.set({ title: t('timeoutTitle'), body: h('div', { class: 'hs-market-review' }, para(t('timeoutGiveUp'))), cancel: close, primary: { label: t('openInInstalled'), run: openInInstalled } });
        break;
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Update (one plugin)

  function update(row, { profile = ctx.scope.get(), title } = {}) {
    if (ctx.api.readOnly) { ctx.toast({ kind: 'info', title: c('readOnlyReason') }); return null; }
    const key = `update\n${profile}\n${row.name}`;
    const existing = data.jobs.get(key);
    if (existing) { showUpdate(existing); return existing; }
    const job = { key, kind: 'update', profile, row, title: title || display(profile, row), step: 'updating', running: true, phaseAt: Date.now(), accept: false, force: false, outcome: null, sheet: null, hidden: false };
    data.addJob(job);
    onActivity?.();
    showUpdate(job);
    void runUpdate(job);
    return job;
  }

  function showUpdate(job) {
    if (job.sheet) return;
    job.hidden = false;
    job.sheet = flowSheet({ title: t('updateTitle', { name: job.title }), onClosed: () => {
      openSheets.delete(job.sheet);
      job.sheet = null;
      if (job.step === 'updating') {
        job.hidden = true;
      } else {
        job.running = false;
        data.dropJob(job);
      }
      onActivity?.();
    } });
    openSheets.add(job.sheet);
    renderUpdate(job);
  }

  async function runUpdate(job) {
    job.step = 'updating';
    job.running = true;
    job.phaseAt = Date.now();
    renderUpdate(job);
    onActivity?.();
    const params = { action: 'update', name: job.row.name };
    if (job.accept) params.accept_capabilities = true;
    if (job.force) params.force = true;
    try {
      job.outcome = classifyUpdate(await ctx.api.rpc('plugins.manage', params, { profile: job.profile }));
    } catch (error) {
      if (isAbortError(error)) return;
      job.outcome = { kind: error?.kind === 'timeout' ? 'timeout' : 'error', error, message: error?.message || '' };
    }
    job.running = false;
    const outcome = job.outcome;
    if (outcome.kind === 'unchanged') {
      ctx.toast({ kind: 'info', title: t('unchangedToast', { name: job.title }) });
      job.step = 'closed';
      job.sheet?.close(null);
      data.dropJob(job);
      void data.loadInstalled(job.profile, { force: true, quiet: true });
    } else if (outcome.kind === 'applied') {
      job.step = 'applied';
      if (job.row.catalogName) data.patchEntry(job.profile, job.row.catalogName, { updateAvailable: false });
      void data.loadInstalled(job.profile, { force: true, quiet: true });
      if (!job.sheet) {
        ctx.toast({ kind: 'success', title: t('updatedToast', { name: job.title, agent: job.profile }), action: { label: t('installOpen'), onClick: () => openInstalled?.(job.profile, job.row.name) } });
        data.dropJob(job);
      }
    } else if (outcome.kind === 'timeout') {
      job.step = 'timeout';
      setTimeout(() => { void data.loadInstalled(job.profile, { force: true, quiet: true }); }, 10_000);
      if (!job.sheet) data.dropJob(job);
    } else {
      job.step = outcome.kind; // consent | scan | failed | error
      if (!job.sheet) ctx.toast({ kind: outcome.kind === 'consent' || outcome.kind === 'scan' ? 'warning' : 'error', title: outcome.kind === 'consent' ? t('updateConsentTitle', { name: job.title }) : outcome.kind === 'scan' ? t('updateScanTitle') : t('updateFailedTitle', { name: job.title }),
        detail: outcome.message || '', action: { label: t('review'), onClick: () => showUpdate(job) } });
    }
    renderUpdate(job);
    onActivity?.();
  }

  function renderUpdate(job) {
    data.touchJob(job);
    const sheet = job.sheet;
    if (!sheet) return;
    const outcome = job.outcome;
    const close = { label: t('close') };
    switch (job.step) {
      case 'updating': {
        const p = progress({ phases: [{ afterMs: 0, text: t('updatePhaseFetch') }, { afterMs: 3000, text: t('updatePhaseCheck') }, { afterMs: 8000, text: t('updatePhaseLoad') }], hint: t('installHint'), since: job.phaseAt });
        sheet.set({ title: t('updateTitle', { name: job.title }), body: p.body, tick: p.tick, cancel: { label: c('hide') } });
        break;
      }
      case 'consent':
        sheet.set({ title: t('updateConsentTitle', { name: job.title }), body: h('div', { class: 'hs-market-review' }, para(t('updateConsentText'), 'hs-market-flow-lead'),
          h('ul', { class: 'hs-market-delta' }, ...outcome.deltaLines.map((line) => h('li', null, kit.icon('plus', { size: 12 }), h('span', { text: line })))),
          para(t('reviewEffect'), 'hs-market-flow-help')),
        cancel: { label: c('cancel') }, primary: { label: t('updateConsentAllow'), run: () => { job.accept = true; void runUpdate(job); return false; } } });
        break;
      case 'scan': {
        const caution = outcome.verdict === 'caution';
        sheet.set({ title: t('updateScanTitle'), body: h('div', { class: 'hs-market-review' },
          kit.scanReport({ verdict: outcome.verdict, policy: 'block', policyReason: caution ? t('updateScanCaution') : t('updateScanDangerous'), findings: outcome.findings, raw: outcome.message })),
        cancel: caution ? { label: c('cancel') } : close,
        secondary: caution ? { label: t('updateAnyway'), run: () => { job.force = true; void runUpdate(job); return false; } } : null });
        break;
      }
      case 'applied':
        sheet.set({ title: t('updateTitle', { name: job.title }), body: h('div', { class: 'hs-market-result' },
          h('div', { class: 'hs-market-outcome is-ok' }, kit.icon('check', { size: 18 }), h('div', null, h('strong', { text: t('updatedTitle', { name: job.title }) }), h('p', { text: t('resultFor', { agent: job.profile }) }))),
          report(outcome.activation, { profile: job.profile, onOpenSettings: () => { sheet.close(null); openInstalled?.(job.profile, job.row.name, { settings: true }); }, onOpenInstalled: () => { sheet.close(null); openInstalled?.(job.profile, job.row.name); } })),
        primary: { label: t('done'), run: () => true } });
        break;
      case 'timeout':
        sheet.set({ title: t('timeoutTitle'), body: h('div', { class: 'hs-market-review' }, para(c('stillWorking'))), cancel: close });
        break;
      case 'failed':
      case 'error': {
        const error = outcome.error;
        const body = error ? (error.kind === 'readonly' ? kit.readOnlyState({ what: 'write' }) : kit.errorState({ error })) : kit.infoCallout({ tone: 'danger', text: outcome.message || '' });
        sheet.set({ title: t('updateFailedTitle', { name: job.title }), body: h('div', { class: 'hs-market-review' }, body), cancel: close });
        break;
      }
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Update all

  async function updateAll(profile = ctx.scope.get()) {
    if (ctx.api.readOnly) return;
    const key = `update-all\n${profile}`;
    const existing = data.jobs.get(key);
    if (existing) { showUpdateAll(existing); return; }
    const ok = await kit.confirm({ title: t('updateAllConfirmTitle', { agent: profile }), message: t('updateAllConfirmMessage'),
      bullets: [t('updateAllBulletPackages'), t('updateAllBulletReview')], confirmLabel: t('updateAllConfirm'), tone: 'consequential' });
    if (!ok) return;
    const job = { key, kind: 'update-all', profile, title: profile, step: 'running', running: true, phaseAt: Date.now(), summary: null, error: null, sheet: null };
    data.addJob(job);
    onActivity?.();
    showUpdateAll(job);
    try {
      const result = await ctx.api.rpc('plugins.manage', { action: 'update_all' }, { profile });
      job.summary = updateAllSummary(result);
      job.step = 'summary';
    } catch (error) {
      if (isAbortError(error)) return;
      job.error = error;
      job.step = error?.kind === 'timeout' ? 'timeout' : 'failed';
    }
    job.running = false;
    void data.loadInstalled(profile, { force: true, quiet: true });
    data.markStale(profile);
    if (job.summary) {
      const rows = data.rows(profile) || [];
      for (const done of job.summary.updated) {
        const row = rows.find((item) => item.name === done.name);
        if (row?.catalogName) data.patchEntry(profile, row.catalogName, { updateAvailable: false });
      }
    }
    if (!job.sheet) {
      data.dropJob(job);
      ctx.toast({ kind: job.step === 'summary' ? 'success' : 'error', title: job.step === 'summary' ? t('updateAllDoneTitle') : t('checkFailed'), action: job.step === 'summary' ? { label: t('installOpen'), onClick: () => showUpdateAll(job) } : null });
    }
    renderUpdateAll(job);
    onActivity?.();
  }

  function showUpdateAll(job) {
    if (job.sheet) return;
    job.sheet = flowSheet({ title: t('updateAllTitle', { agent: job.profile }), onClosed: () => {
      openSheets.delete(job.sheet);
      job.sheet = null;
      if (!job.running) data.dropJob(job);
      onActivity?.();
    } });
    openSheets.add(job.sheet);
    renderUpdateAll(job);
  }

  function renderUpdateAll(job) {
    const sheet = job.sheet;
    if (!sheet) return;
    if (job.step === 'running') {
      const p = progress({ phases: [{ afterMs: 0, text: t('updateAllPhaseCheck') }, { afterMs: 10000, text: t('updateAllPhaseApply') }, { afterMs: 90000, text: t('updateAllPhaseSlow') }], hint: t('installHint'), since: job.phaseAt });
      sheet.set({ title: t('updateAllTitle', { agent: job.profile }), body: p.body, tick: p.tick, cancel: { label: c('hide') } });
      return;
    }
    if (job.step !== 'summary') {
      const body = job.error?.kind === 'timeout' ? para(c('stillWorking')) : kit.errorState({ error: job.error });
      sheet.set({ title: t('updateAllTitle', { agent: job.profile }), body: h('div', { class: 'hs-market-review' }, body), cancel: { label: t('close') } });
      return;
    }
    const s = job.summary;
    const groups = [];
    const group = (titleText, items, render) => {
      if (!items.length) return;
      groups.push(kit.insetGroup({ title: titleText, count: items.length, rows: items.map(render) }).el);
    };
    const rowOf = (name) => (data.rows(job.profile) || []).find((item) => item.name === name) || null;
    const label = (name) => display(job.profile, rowOf(name) || { name });
    group(t('updateAllUpdated'), s.updated, (r) => kit.row({ leading: 'check', title: label(r.name), subtitle: r.detail }));
    group(t('updateAllReview'), s.needsReview, (r) => {
      const row = rowOf(r.name);
      const btn = kit.button({ label: t('review'), size: 'small', onClick: () => { sheet.close(null); if (row) update(row, { profile: job.profile }); } });
      if (!row) btn.setDisabled(true);
      return kit.row({ leading: 'eye', title: label(r.name), subtitle: r.detail, accessory: btn });
    });
    group(t('updateAllFailed'), s.failed, (r) => kit.row({ leading: 'warning', title: label(r.name), subtitle: r.detail }));
    group(t('updateAllSkipped'), s.skipped, (r) => kit.row({ leading: 'slash-circle', title: label(r.name), subtitle: r.reason }));
    const lead = s.nothingToDo ? para(t('updateAllNothing'), 'hs-market-flow-lead') : null;
    const current = s.current ? para(t('updateAllCurrent', { count: s.current }), 'hs-market-flow-help') : null;
    sheet.set({ title: t('updateAllDoneTitle'), body: h('div', { class: 'hs-market-review hs-market-summary' }, lead, ...groups, current), primary: { label: t('done'), run: () => true } });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Remove

  async function remove(row, { profile = ctx.scope.get(), title } = {}) {
    if (ctx.api.readOnly || row.bundled) return false;
    const name = title || display(profile, row);
    const ok = await kit.confirm({ title: t('removeTitle', { name, agent: profile }), message: t('removeMessage'), bullets: [t('removeBulletTools'), t('removeBulletUndo')], confirmLabel: t('removeConfirm'), tone: 'destructive' });
    if (!ok) return false;
    try {
      const result = await ctx.api.rpc('plugins.manage', { action: 'remove', name: row.name }, { profile });
      data.dropRow(profile, row.name);
      if (row.catalogName) data.patchEntry(profile, row.catalogName, { installed: false, installedSha: null, updateAvailable: false, runtimeStatus: null });
      ctx.toast({ kind: 'success', title: t('removedToast', { name, agent: profile }), detail: result?.cleared_memory_provider ? t('removedMemory', { agent: profile }) : '' });
      void data.loadInstalled(profile, { force: true, quiet: true });
      return true;
    } catch (error) {
      if (!isAbortError(error)) ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
      return false;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** Re-open the sheet of the first running job (the header Activity chip). */
  function reopen() {
    const job = data.runningJobs()[0];
    if (!job) return;
    if (job.kind === 'install') showInstall(job);
    else if (job.kind === 'update') showUpdate(job);
    else showUpdateAll(job);
  }

  return {
    install,
    update,
    updateAll,
    remove,
    reopen,
    closeAll: flowCloseAll,
    debug() {
      return [...data.jobs.values()].map((job) => ({ kind: job.kind, profile: job.profile, name: job.entry?.name || job.row?.name || '', step: job.step, running: Boolean(job.running), hidden: Boolean(job.hidden) }));
    },
  };
}
