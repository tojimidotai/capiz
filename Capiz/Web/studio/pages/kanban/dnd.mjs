// Capiz › Kanban: where a card may go (pure; no DOM). The rules come from Hermes' own workflow
// (GET /api/plugins/kanban/workflow, HA/hermes_cli/kanban_workflow.py 81-139; market-plugins-kanban §5.2):
//   - `manual[src]` lists the statuses a person may move a card to from `src` (sorted server-side);
//   - a column with `drag_target:false` (Scheduled, Running, Review in 1.0.7) is never a drop target: Hermes moves cards
//     there itself (schedule, claim, review request);
//   - `archived` is a filter, never a column; archiving goes through the card's Archive action, not a drop.
// The board refuses a drop before anything is sent when these rules say no (BUILD-PLAN §7 P-kanban scenario).

/** The 1.0.7 workflow, used only when /workflow could not be read (never invented beyond what Hermes ships). */
export const FALLBACK_WORKFLOW = Object.freeze({
  columns: [
    { key: 'triage', label: 'Triage', drag_target: true },
    { key: 'todo', label: 'Todo', drag_target: true },
    { key: 'scheduled', label: 'Scheduled', drag_target: false },
    { key: 'ready', label: 'Ready', drag_target: true },
    { key: 'running', label: 'Running', drag_target: false },
    { key: 'blocked', label: 'Blocked', drag_target: true },
    { key: 'review', label: 'Review', drag_target: false },
    { key: 'done', label: 'Done', drag_target: true },
  ],
  manual: {
    triage: ['ready', 'todo'],
    todo: ['ready', 'scheduled', 'triage'],
    scheduled: ['ready', 'todo', 'triage'],
    ready: ['blocked', 'done', 'review', 'scheduled', 'todo', 'triage'],
    running: ['blocked', 'done', 'ready', 'review', 'scheduled', 'todo', 'triage'],
    blocked: ['done', 'ready', 'scheduled', 'todo', 'triage'],
    review: ['done', 'ready', 'todo', 'triage'],
    done: ['ready', 'todo', 'triage'],
    archived: ['ready', 'todo', 'triage'],
  },
  archived: 'archived',
});

const KEY_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * normaliseWorkflow(raw) → { columns: [{ key, label, dragTarget }], manual: { src: [dst] }, archived }.
 * Unknown or malformed parts fall back to the 1.0.7 workflow so the board still draws.
 */
export function normaliseWorkflow(raw) {
  const source = raw && typeof raw === 'object' && Array.isArray(raw.columns) && raw.columns.length ? raw : FALLBACK_WORKFLOW;
  const seen = new Set();
  const columns = [];
  for (const column of source.columns) {
    const key = String(column?.key || '').trim();
    if (!KEY_RE.test(key) || seen.has(key)) continue;
    seen.add(key);
    columns.push({ key, label: String(column?.label || key), dragTarget: column?.drag_target !== false && column?.dragTarget !== false });
  }
  const manualSource = source.manual && typeof source.manual === 'object' ? source.manual : FALLBACK_WORKFLOW.manual;
  const manual = {};
  for (const [src, list] of Object.entries(manualSource)) {
    if (!Array.isArray(list)) continue;
    manual[src] = [...new Set(list.map((value) => String(value || '').trim()).filter((value) => KEY_RE.test(value)))];
  }
  const archived = typeof source.archived === 'string' && source.archived ? source.archived : 'archived';
  return { columns: columns.length ? columns : normaliseWorkflow(FALLBACK_WORKFLOW).columns, manual, archived };
}

function columnOf(workflow, key) {
  return (workflow?.columns || []).find((column) => column.key === key) || null;
}

/** The statuses a card in `src` may be dropped on, in board order (manual[src] ∩ drag targets, never src itself). */
export function validTargets(workflow, src) {
  const allowed = new Set(workflow?.manual?.[src] || []);
  return (workflow?.columns || []).filter((column) => column.dragTarget && column.key !== src && allowed.has(column.key)).map((column) => column.key);
}

/**
 * canDrop(workflow, src, dst) → { ok: true } | { ok: false, reason: 'same' | 'locked' | 'not_allowed' | 'unknown' }.
 * `locked`: the target column exists but Hermes fills it itself; `not_allowed`: not in manual[src].
 */
export function canDrop(workflow, src, dst) {
  if (!dst || dst === src) return { ok: false, reason: 'same' };
  const target = columnOf(workflow, dst);
  if (!target) return { ok: false, reason: 'unknown' };
  if (!target.dragTarget) return { ok: false, reason: 'locked' };
  if (!(workflow?.manual?.[src] || []).includes(dst)) return { ok: false, reason: 'not_allowed' };
  return { ok: true };
}

/** Leaving Running stops the worker (plugin_api.py 795-847): Capiz asks first. */
export function moveNeedsConfirm(src, dst) {
  return src === 'running' && dst !== 'running';
}

/**
 * The PATCH body for a move. Done from anywhere but Review needs a result or summary in 1.0.7
 * (kanban_db.py 2726-2757, "completion blocked"), so a card without a stored result carries Capiz's short note.
 */
export function moveBody(task, dst, { summary = '' } = {}) {
  const body = { status: dst };
  if (dst === 'done' && task?.status !== 'review' && !String(task?.result || '').trim() && summary) body.summary = summary;
  return body;
}

/**
 * Why Hermes put a card somewhere else than asked, or '' when it landed where asked:
 * 'review' (1.0.7 quirk: Review → Todo lands in Ready, reopen_review_task), 'loop' (blocked twice in a row lands in
 * Triage, kanban_db.py 3164-3191), 'other'.
 */
export function landedElsewhere(from, requested, task) {
  const actual = String(task?.status || '');
  if (!actual || actual === requested) return '';
  if (from === 'review' && actual === 'ready') return 'review';
  if (requested === 'blocked' && actual === 'triage') return 'loop';
  return 'other';
}
