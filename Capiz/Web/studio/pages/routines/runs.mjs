// Capiz › Routines: a routine's run history (DESIGN §6.7 Runs tab). GET /api/cron/jobs/{id}/runs?profile=
// &limit=20 ("Show more" raises it to 100). Rows: when, outcome chip (Succeeded, Failed, Not delivered, Stopped,
// Missed, Running), duration, the reason Hermes folded into the title. A chat-backed run opens as a chat
// (ctx.app.openSession with the owner agent); a script-only run shows its output in a sheet.

import { isAbort } from '../../api.mjs';
import { normaliseRuns, outcomeTone } from './store.mjs';
import { whenText, outcomeLabel } from './words.mjs';

export const RUNS_LIMIT = 20;
export const RUNS_LIMIT_MORE = 100;

/** GET the runs of one routine (owner agent). Returns normalised rows. */
export async function fetchRuns(api, job, { limit = RUNS_LIMIT, signal } = {}) {
  const payload = await api.rest(`/api/cron/jobs/${encodeURIComponent(job.id)}/runs`, { profile: job.profile, query: { limit }, signal });
  return normaliseRuns(payload, job.profile);
}

/** The script-only run's output, in a sheet (read-only). */
export function openRunOutput(ctx, t, run) {
  const { kit } = ctx;
  const h = kit.h;
  const when = whenText(run.startedAt, { t });
  const body = run.preview
    ? kit.monoViewer({ lines: run.preview.split('\n'), wrap: true, maxLines: 400 }).el
    : h('p', { class: 'hs-rt-note', text: t('runNoOutput') });
  const sheet = kit.sheet({
    title: t('runOutputTitle'),
    subtitle: t('runOutputSubtitle', { when, outcome: outcomeLabel(run.outcome, t) }),
    size: 'medium',
    body: [run.reason && run.outcome !== 'succeeded' && run.reason.trim() !== run.preview.trim()
      ? kit.infoCallout({ tone: run.outcome === 'failed' ? 'danger' : 'warn', title: outcomeLabel(run.outcome, t), text: run.reason }) : null, body].filter(Boolean),
    actions: [{ id: 'done', label: ctx.common('done'), kind: 'primary' }],
  });
  return sheet.result;
}

/**
 * The Runs pane for one routine. createRuns({ ctx, t, job, cache }) → { el, load({ force, limit }), update(job), dispose }.
 * cache: a Map shared by the page (key → { rows, limit, at }) so switching tabs or routines keeps what was loaded.
 */
export function createRuns({ ctx, t, job: initialJob, cache }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  let job = initialJob;
  let controller = null;
  let generation = 0;
  const el = h('div', { class: 'hs-rt-runs' });

  function rowFor(run) {
    const when = whenText(run.startedAt, { t });
    const chip = run.outcome === 'running'
      ? h('span', { class: 'hs-rt-chip-running' }, kit.spinner({ size: 11 }), kit.badge({ text: outcomeLabel('running', t), tone: 'accent' }))
      : kit.badge({ text: outcomeLabel(run.outcome, t), tone: outcomeTone(run.outcome) });
    const detail = run.reason || (run.kind === 'output' ? run.preview : '');
    // Script-only output rows carry one timestamp (start = end), so they have no duration to show.
    const meta = run.durationS !== null && !(run.kind === 'output' && run.durationS === 0) ? fmt.duration(run.durationS) : '';
    const handle = kit.row({
      id: run.id,
      leading: run.kind === 'output' ? 'terminal' : 'chats',
      title: when || run.title,
      subtitle: detail ? detail.split('\n')[0] : '',
      meta,
      accessory: chip,
      onOpen: () => openRun(run),
      ariaLabel: t('runLabel', { when, outcome: outcomeLabel(run.outcome, t) }),
    });
    handle.el.classList.add('hs-rt-run');
    return handle;
  }

  function openRun(run) {
    if (run.kind === 'session') {
      void ctx.app.openSession(run.id, { profile: run.profile || job.profile });
      return;
    }
    void openRunOutput(ctx, t, run);
  }

  function paint(entry) {
    if (!job.actionable) {
      el.replaceChildren(h('p', { class: 'hs-rt-note', text: t('runsUnavailable') }));
      return;
    }
    if (!entry || (!entry.rows && entry.loading)) {
      el.replaceChildren(kit.skeleton({ kind: 'rows', count: 4 }));
      return;
    }
    if (entry.error && !entry.rows) {
      el.replaceChildren(kit.errorState({ error: entry.error, onRetry: () => load({ force: true }) }));
      return;
    }
    const rows = entry.rows || [];
    if (!rows.length) {
      el.replaceChildren(kit.emptyState({ icon: 'clock', title: t('runsEmptyTitle'), message: t('runsEmptyMessage') }));
      return;
    }
    const group = kit.insetGroup({ rows: rows.map(rowFor), footer: t('runsFooter') });
    const parts = [group.el];
    if (rows.length >= entry.limit && entry.limit < RUNS_LIMIT_MORE) {
      parts.push(h('div', { class: 'hs-rt-more' }, kit.button({ label: t('runsShowMore'), kind: 'secondary', size: 'small', busy: Boolean(entry.loading), onClick: () => load({ force: true, limit: RUNS_LIMIT_MORE }) }).el));
    }
    el.replaceChildren(...parts);
  }

  async function load({ force = false, limit } = {}) {
    if (!job.actionable) { paint(null); return; }
    const key = job.key;
    const entry = cache.get(key) || { rows: null, limit: RUNS_LIMIT, at: 0, loading: false, error: null };
    const wanted = Math.max(limit || entry.limit || RUNS_LIMIT, RUNS_LIMIT);
    if (!force && entry.rows && Date.now() - entry.at < 15_000 && wanted <= entry.limit) { paint(entry); return; }
    controller?.abort();
    controller = new AbortController();
    const mine = ++generation;
    entry.loading = true;
    entry.limit = wanted;
    cache.set(key, entry);
    paint(entry);
    try {
      const rows = await fetchRuns(ctx.api, job, { limit: wanted, signal: controller.signal });
      if (mine !== generation) return;
      Object.assign(entry, { rows, at: Date.now(), error: null, loading: false });
    } catch (error) {
      if (isAbort(error) || mine !== generation) return;
      Object.assign(entry, { error, loading: false });
    }
    cache.set(key, entry);
    if (job.key === key) paint(entry);
  }

  return {
    el,
    load,
    update(next) {
      const changed = next.key !== job.key;
      job = next;
      if (changed) { generation += 1; controller?.abort(); }
      paint(cache.get(job.key));
    },
    dispose() { controller?.abort(); generation += 1; },
  };
}
