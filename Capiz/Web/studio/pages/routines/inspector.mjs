// Capiz › Routines: the inspector (DESIGN §6.7): what a routine does, when it runs, where results go and what
// went wrong, with Run now / Stop, Pause / Resume, Edit… and Delete…, plus its Runs. Docked at ≥ 880 px, an overlay
// with Back below (kit.inspector). Rebuilt only when the routine's data changes, so polling never steals focus.

import { statusOf, attentionDetail, agentUnavailable, lastOutcome } from './store.mjs';
import { whenText, scheduleWords, deliverSummary, outcomeLabel } from './words.mjs';
import { intervalText } from './schedule.mjs';
import { createRuns } from './runs.mjs';

function expressionOf(job) {
  const s = job.schedule || {};
  if (s.kind === 'cron') return String(s.expr || '');
  if (s.kind === 'interval') return intervalText(s.minutes);
  if (s.kind === 'once') return String(s.run_at || s.display || '');
  return String(s.display || job.scheduleDisplay || '');
}

/**
 * createInspector({ ctx, t, frame, cache, actions, onClose }) → { open(job, opts), update(job, opts), close(), isOpen(),
 * key(), tab(), showTab(id) }. actions: { runNow, stop, pause, resume, edit, remove } (each takes the routine).
 * opts: { tab: 'overview'|'runs', pending: {phase}|null, targets: [...], now }.
 */
export function createInspector({ ctx, t, frame, cache, actions, onClose }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  let job = null;
  let tab = 'overview';
  let signature = '';
  let runs = null;
  let lastRunsMark = '';
  const insp = kit.inspector(frame, {
    onClose: () => {
      runs?.dispose();
      runs = null;
      job = null;
      signature = '';
      onClose?.();
    },
  });

  function actionButtons(status, pending) {
    const readOnly = ctx.readOnly;
    const reason = !job.actionable ? t('noIdReason') : '';
    const list = [];
    if (status.running) {
      const stop = kit.button({ label: t('stop'), icon: 'stop', kind: 'secondary', busy: pending?.phase === 'stopping', onClick: () => actions.stop(job) });
      list.push(stop);
    } else {
      const run = kit.button({ label: t('runNow'), icon: 'play', kind: 'primary', busy: pending?.phase === 'starting', title: t('runNowHint'), onClick: () => actions.runNow(job) });
      if (status.finished && job.actionable) run.setDisabled(true, t('finishedReason'));
      list.push(run);
    }
    if (status.paused) list.push(kit.button({ label: t('resume'), icon: 'play', onClick: () => actions.resume(job) }));
    else if (!status.finished) list.push(kit.button({ label: t('pause'), icon: 'pause', onClick: () => actions.pause(job) }));
    for (const button of list) {
      if (reason) button.setDisabled(true, reason);
      else if (readOnly) kit.disableForReadOnly(button);
    }
    const edit = kit.button({ label: t('edit'), icon: 'edit', onClick: () => actions.edit(job) });
    if (reason) edit.setDisabled(true, reason);
    const remove = kit.button({ label: t('deleteAction'), kind: 'destructive', icon: 'trash', onClick: () => actions.remove(job) });
    if (reason) remove.setDisabled(true, reason); else if (readOnly) kit.disableForReadOnly(remove);
    return h('div', { class: 'hs-rt-actions', role: 'group', aria: { label: job.name } },
      h('div', { class: 'hs-rt-actions-row' }, ...list.map((b) => b.el)),
      h('div', { class: 'hs-rt-actions-row' }, edit.el, remove.el));
  }

  function banners(status, pending, now) {
    const when = (ms) => whenText(ms, { t, now });
    const out = [];
    if (!job.actionable) out.push(kit.infoCallout({ tone: 'neutral', icon: 'info', text: t('bannerNoId') }));
    if (status.running) {
      const started = Date.parse(job.live?.started_at || job.live?.claimed_at || job.latest?.started_at || '');
      out.push(kit.infoCallout({ tone: 'info', icon: 'bolt', title: pending?.phase === 'stopping' ? t('metaStopping') : t('bannerRunning'), text: Number.isFinite(started) ? t('bannerRunningSince', { when: when(started) }) : '' }));
    } else if (pending?.phase === 'starting') {
      out.push(kit.infoCallout({ tone: 'info', icon: 'bolt', title: t('bannerStarting') }));
    }
    if (status.attention === 'failed') {
      const title = job.failureStreak > 1 ? t('bannerFailedStreak', { count: job.failureStreak }) : t('bannerFailedOnce');
      out.push(kit.infoCallout({ tone: 'danger', title, text: agentUnavailable(job) ? t('bannerAgentAway') : attentionDetail(job, 'failed') }));
    } else if (status.attention === 'delivery') {
      out.push(kit.infoCallout({ tone: 'warn', title: t('bannerDelivery'), text: attentionDetail(job, 'delivery') }));
    } else if (status.attention === 'overdue') {
      const stale = job.heartbeatAge === null || job.heartbeatAge > 180;
      out.push(kit.infoCallout({ tone: 'warn', icon: 'clock', title: t('bannerOverdue', { when: whenText(job.nextRunAt, { t, now, zone: job.timezone || undefined }) }), text: stale ? t('bannerOverdueHint') : '' }));
    }
    return out;
  }

  function instruction() {
    const parts = [];
    if (job.noAgent) {
      parts.push(h('p', { class: 'hs-rt-note' }, kit.icon('terminal', { size: 13 }), h('span', { text: t('scriptOnly', { script: job.script || '—' }) })));
      return parts;
    }
    if (job.skills.length) parts.push(h('p', { class: 'hs-rt-skills' }, kit.icon('skills', { size: 13 }), h('span', { text: t('usesSkills', { skills: fmt.list(job.skills) }) })));
    if (job.prompt) parts.push(h('div', { class: 'hs-rt-instruction', text: job.prompt }));
    else if (job.skills.length) parts.push(h('p', { class: 'hs-rt-note', text: t('noInstruction') }));
    return parts;
  }

  function details(status, now, targets) {
    const when = (ms) => whenText(ms, { t, now });
    const words = scheduleWords(job, { t, now });
    const kv = (label, value, { mono = false } = {}) => kit.row({ kv: true, title: label, meta: mono ? h('span', { class: 'hs-rt-mono', text: value }) : value });
    const rows = [];
    rows.push(kv(t('kvAgent'), job.profile));
    rows.push(kv(t('kvSchedule'), words.text, { mono: words.mono }));
    const expr = expressionOf(job);
    if (!words.mono && expr) rows.push(kv(t('kvExpression'), expr, { mono: true }));
    if (job.timezone) rows.push(kv(t('kvTimezone'), job.timezone));
    const nextText = job.timezone ? t('inZone', { text: whenText(job.nextRunAt, { t, now, zone: job.timezone }), zone: job.timezone }) : when(job.nextRunAt);
    rows.push(kv(t('kvNext'), status.paused || status.finished || !Number.isFinite(job.nextRunAt) ? t('noneScheduled') : nextText));
    const outcome = lastOutcome(job);
    rows.push(kv(t('kvLast'), Number.isFinite(job.lastRunAt)
      ? (outcome ? t('lastOutcome', { when: when(job.lastRunAt), outcome: outcomeLabel(outcome, t) }) : when(job.lastRunAt))
      : t('notRunYet')));
    rows.push(kv(t('kvSendsTo'), deliverSummary(job.deliver, { t, targets })));
    rows.push(kv(t('kvModel'), job.model ? (job.provider ? t('modelPinned', { model: job.model, provider: job.provider }) : job.model) : t('modelDefault')));
    rows.push(kv(t('kvMissed'), job.catchUp === true ? t('missedRun') : job.catchUp === false ? t('missedSkip') : t('missedDefault')));
    if (job.graceMinutes !== null) rows.push(kv(t('kvGrace'), t('graceMinutes', { count: job.graceMinutes })));
    if (Array.isArray(job.enabledToolsets)) rows.push(kv(t('kvTools'), job.enabledToolsets.length ? fmt.list(job.enabledToolsets) : t('toolsNone')));
    if (job.repeat && Number(job.repeat.times) > 0) rows.push(kv(t('kvRepeat'), t('repeatTimes', { done: Number(job.repeat.completed) || 0, times: Number(job.repeat.times) })));
    if (status.paused && job.pausedReason) rows.push(kv(t('kvPausedReason'), job.pausedReason));
    if (Number.isFinite(job.createdAt)) rows.push(kv(t('kvCreated'), fmt.dateTime(job.createdAt, { style: 'medium' })));
    return kit.insetGroup({ title: t('details'), rows }).el;
  }

  function build(opts) {
    const now = opts.now || Date.now();
    const status = statusOf(job, now);
    const pending = opts.pending || null;
    const overview = h('div', { class: 'hs-rt-pane', dataset: { pane: 'overview' }, hidden: tab !== 'overview' },
      h('section', { class: 'hs-rt-section' }, h('h3', { class: 'hs-rt-caption', text: t('instruction') }), ...instruction()),
      details(status, now, opts.targets || []));
    if (!runs) runs = createRuns({ ctx, t, job, cache });
    else runs.update(job);
    const runsPane = h('div', { class: 'hs-rt-pane', dataset: { pane: 'runs' }, hidden: tab !== 'runs' }, runs.el);
    const seg = kit.segmented({
      items: [{ id: 'overview', title: t('tabOverview') }, { id: 'runs', title: t('tabRuns') }],
      value: tab,
      role: 'tablist',
      ariaLabel: job.name,
      onChange: (id) => showTab(id),
    });
    seg.el.classList.add('hs-rt-tabs');
    const words = scheduleWords(job, { t, now });
    const sub = h('div', { class: 'hs-rt-insp-sub' }, kit.monogram(job.profile, { shape: 'circle', size: 20 }),
      h('span', { class: 'hs-rt-agent', text: job.profile }), h('span', { class: 'hs-rt-dot', text: '·', attrs: { 'aria-hidden': 'true' } }),
      h('span', { class: ['hs-rt-sched', words.mono && 'is-mono'], text: words.text }));
    return h('div', { class: 'hs-rt-insp' }, sub, ...banners(status, pending, now), actionButtons(status, pending), seg.el, overview, runsPane);
  }

  function signatureOf(next, opts) {
    const minute = Math.floor((opts.now || Date.now()) / 60_000);
    return JSON.stringify([next, opts.pending?.phase || '', (opts.targets || []).length, minute, ctx.readOnly]);
  }

  function render(opts, { force = false } = {}) {
    const sig = signatureOf(job, opts);
    if (!force && sig === signature) return;
    signature = sig;
    const body = insp.body;
    const scroll = body?.scrollTop || 0;
    const active = globalThis.document?.activeElement;
    const focusLabel = active instanceof HTMLElement && body?.contains(active) ? active.textContent : null;
    const node = build(opts);
    if (insp.isOpen()) {
      insp.setTitle(job.name);
      body.replaceChildren(node);
      body.scrollTop = scroll;
      if (focusLabel) {
        const again = [...body.querySelectorAll('button')].find((button) => button.textContent === focusLabel && !button.disabled);
        again?.focus?.({ preventScroll: true });
      }
    } else {
      insp.open(node, { title: job.name });
    }
    const mark = `${job.key}|${job.lastRunAt}|${statusOf(job, opts.now || Date.now()).running}`;
    if (tab === 'runs' && mark !== lastRunsMark) {
      const force = Boolean(lastRunsMark) && lastRunsMark.split('|')[0] === job.key;
      lastRunsMark = mark;
      void runs.load({ force });
    }
  }

  let lastOpts = {};
  function showTab(id) {
    tab = id === 'runs' ? 'runs' : 'overview';
    const body = insp.body;
    for (const pane of body?.querySelectorAll('.hs-rt-pane') || []) pane.hidden = pane.dataset.pane !== tab;
    if (tab === 'runs' && runs) {
      lastRunsMark = `${job.key}|${job.lastRunAt}|${statusOf(job, Date.now()).running}`;
      void runs.load({});
    }
    signature = signatureOf(job, lastOpts);
  }

  return {
    open(next, opts = {}) {
      const switching = !job || job.key !== next.key;
      job = next;
      lastOpts = opts;
      if (opts.tab) tab = opts.tab === 'runs' ? 'runs' : 'overview';
      else if (switching) tab = 'overview';
      if (switching) lastRunsMark = '';
      render(opts, { force: true });
      if (tab === 'runs') showTab('runs');
    },
    update(next, opts = {}) {
      if (!job) return;
      job = next;
      lastOpts = opts;
      render(opts);
    },
    close() { insp.close(); },
    isOpen: () => insp.isOpen(),
    key: () => job?.key || null,
    job: () => job,
    tab: () => tab,
    showTab,
    reloadRuns() { if (runs && job) void runs.load({ force: true }); },
  };
}
