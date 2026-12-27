// Capiz › Kanban: board data rules (pure; no DOM). Shapes: GET /api/plugins/kanban/board, /tasks/{id}
// (plugin_api.py 222-456; market-plugins-kanban §5.2-5.3). Times from Hermes are epoch seconds.

/** Capiz's string key and glyph per workflow key; unknown keys keep Hermes' own label. */
export const COLUMN_LOOK = Object.freeze({
  triage: { key: 'colTriage', icon: 'kanban:triage' },
  todo: { key: 'colTodo', icon: 'kanban:todo' },
  scheduled: { key: 'colScheduled', icon: 'clock' },
  ready: { key: 'colReady', icon: 'play' },
  running: { key: 'colRunning', icon: 'kanban:running' },
  blocked: { key: 'colBlocked', icon: 'slash-circle' },
  review: { key: 'colReview', icon: 'eye' },
  done: { key: 'colDone', icon: 'check' },
  archived: { key: 'colArchived', icon: 'archive' },
});

/** The column title Capiz shows for a workflow key. */
export function columnTitle(key, t, fallback = '') {
  const look = COLUMN_LOOK[key];
  return look ? t(look.key) : (fallback || String(key || ''));
}

/** Priority: higher is more urgent (list_tasks orders by priority DESC, kanban_db.py 1394). */
export const PRIORITIES = Object.freeze([
  { value: -1, key: 'priorityLow' },
  { value: 0, key: 'priorityNormal' },
  { value: 1, key: 'priorityHigh' },
  { value: 2, key: 'priorityUrgent' },
]);

export function priorityLevel(value) {
  const n = Math.round(Number(value) || 0);
  if (n >= 2) return 2;
  if (n <= -1) return -1;
  return n;
}

export function priorityKey(value) {
  return PRIORITIES.find((entry) => entry.value === priorityLevel(value))?.key || 'priorityNormal';
}

function str(value) {
  return value === null || value === undefined ? '' : String(value);
}

function num(value) {
  const n = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? null : n;
}

/** One card from /board or /tasks/{id}, with the fields the page uses (unknown ones are kept on `raw`). */
export function normaliseTask(raw) {
  const t = raw && typeof raw === 'object' ? raw : {};
  const warnings = t.warnings && typeof t.warnings === 'object' ? t.warnings : null;
  const progress = t.progress && typeof t.progress === 'object' && Number(t.progress.total) > 0
    ? { done: Math.max(0, Number(t.progress.done) || 0), total: Number(t.progress.total) } : null;
  return {
    id: str(t.id),
    title: str(t.title) || str(t.id),
    body: str(t.body),
    assignee: str(t.assignee),
    status: str(t.status),
    priority: Number(t.priority) || 0,
    createdBy: str(t.created_by),
    createdAt: num(t.created_at),
    startedAt: num(t.started_at),
    completedAt: num(t.completed_at),
    workspaceKind: str(t.workspace_kind),
    tenant: str(t.tenant),
    result: str(t.result),
    latestSummary: str(t.latest_summary),
    currentRunId: num(t.current_run_id),
    currentRunStartedAt: num(t.current_run_started_at),
    lastHeartbeatAt: num(t.last_heartbeat_at),
    scheduledUntil: num(t.scheduled_until),
    blockKind: str(t.block_kind),
    lastFailure: str(t.last_failure_error),
    sessionId: str(t.session_id),
    parents: Math.max(0, Number(t.link_counts?.parents) || 0),
    children: Math.max(0, Number(t.link_counts?.children) || 0),
    comments: Math.max(0, Number(t.comment_count) || 0),
    progress,
    warnings: warnings ? { count: Math.max(0, Number(warnings.count) || 0), severity: str(warnings.highest_severity) || 'warning', kinds: warnings.kinds || {} } : null,
    diagnostics: Array.isArray(t.diagnostics) ? t.diagnostics : [],
    raw: t,
  };
}

/**
 * normaliseBoard(raw, workflow) → { columns: [{ key, label, dragTarget, tasks }], byId: Map, latestEventId, assignees,
 * tenants, now }. Columns follow the workflow order; a column Hermes sends that the workflow lacks (archived) is
 * appended; workflow columns Hermes left out stay as empty columns.
 */
export function normaliseBoard(raw, workflow) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const sent = new Map();
  for (const column of Array.isArray(data.columns) ? data.columns : []) {
    const key = str(column?.name || column?.key);
    if (!key) continue;
    sent.set(key, (Array.isArray(column?.tasks) ? column.tasks : []).map(normaliseTask).filter((task) => task.id));
  }
  const columns = [];
  for (const column of workflow?.columns || []) columns.push({ key: column.key, label: column.label, dragTarget: column.dragTarget, tasks: sent.get(column.key) || [] });
  for (const [key, tasks] of sent) {
    if (columns.some((column) => column.key === key)) continue;
    columns.push({ key, label: key, dragTarget: false, tasks });
  }
  const byId = new Map();
  for (const column of columns) for (const task of column.tasks) byId.set(task.id, task);
  return {
    columns,
    byId,
    latestEventId: num(data.latest_event_id),
    assignees: (Array.isArray(data.assignees) ? data.assignees : []).map(str).filter(Boolean),
    tenants: (Array.isArray(data.tenants) ? data.tenants : []).map(str).filter(Boolean),
    now: num(data.now),
  };
}

/** Counts over the non-archived columns: { total, running, ready, critical }. */
export function boardCounts(board) {
  const out = { total: 0, running: 0, ready: 0, critical: 0 };
  for (const column of board?.columns || []) {
    if (column.key === 'archived') continue;
    for (const task of column.tasks) {
      out.total += 1;
      if (column.key === 'running') out.running += 1;
      if (column.key === 'ready') out.ready += 1;
      if (task.warnings?.severity === 'critical' || task.diagnostics.some((d) => d?.severity === 'critical')) out.critical += 1;
    }
  }
  return out;
}

/**
 * The Kanban nav badge (DESIGN §2.2): running cards on the current board → neutral count; a critical diagnostic →
 * a red dot instead (the more urgent signal). Nothing when the board is quiet.
 */
export function badgeFor(board) {
  const counts = boardCounts(board);
  if (counts.critical > 0) return { count: null, tone: 'danger', dot: true, running: counts.running, critical: counts.critical };
  if (counts.running > 0) return { count: counts.running, tone: 'neutral', dot: false, running: counts.running, critical: 0 };
  return { count: null, tone: 'neutral', dot: false, running: 0, critical: 0 };
}

/** Text match over title, description, id and agent (case-insensitive, every word must match). */
export function matchesQuery(task, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${task.title}\n${task.body}\n${task.id}\n${task.assignee}\n${task.tenant}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

/** Agent filter: '' = all, '__none__' = unassigned, else that agent. */
export const UNASSIGNED = '__none__';
export function matchesAgent(task, agent) {
  if (!agent) return true;
  if (agent === UNASSIGNED) return !task.assignee;
  return task.assignee === agent;
}

/** The board with only the cards that match; `shown` counts them. */
export function filterBoard(board, { query = '', agent = '' } = {}) {
  let shown = 0;
  const columns = (board?.columns || []).map((column) => {
    const tasks = column.tasks.filter((task) => matchesQuery(task, query) && matchesAgent(task, agent));
    shown += tasks.length;
    return { ...column, tasks };
  });
  return { ...board, columns, shown };
}

/**
 * Lanes by agent: served agents first (in served order), then other agents A-Z, then Unassigned. Only agents with a
 * card on the (filtered) board get a lane. → [{ id, agent, tasks: Map<columnKey, task[]>, count }]
 */
export function laneGroups(board, served = []) {
  const lanes = new Map();
  for (const column of board?.columns || []) {
    for (const task of column.tasks) {
      const id = task.assignee || UNASSIGNED;
      if (!lanes.has(id)) lanes.set(id, { id, agent: task.assignee, tasks: new Map(), count: 0 });
      const lane = lanes.get(id);
      if (!lane.tasks.has(column.key)) lane.tasks.set(column.key, []);
      lane.tasks.get(column.key).push(task);
      lane.count += 1;
    }
  }
  const order = (lane) => {
    if (lane.id === UNASSIGNED) return [2, ''];
    const index = served.indexOf(lane.agent);
    return index >= 0 ? [0, String(index).padStart(4, '0')] : [1, lane.agent.toLowerCase()];
  };
  return [...lanes.values()].sort((a, b) => {
    const [ga, ka] = order(a);
    const [gb, kb] = order(b);
    return ga - gb || ka.localeCompare(kb);
  });
}

/** Move a card locally (optimistic UI): returns a new board with the card at the top of `dst` and status `dst`. */
export function moveLocally(board, taskId, dst) {
  const task = board?.byId?.get(taskId);
  if (!task) return board;
  const moved = { ...task, status: dst };
  const columns = board.columns.map((column) => {
    const tasks = column.tasks.filter((item) => item.id !== taskId);
    if (column.key === dst) tasks.unshift(moved);
    return { ...column, tasks };
  });
  const byId = new Map(board.byId);
  byId.set(taskId, moved);
  return { ...board, columns, byId };
}

/** Replace one card (after a PATCH answer) without moving others. A status change moves it to the top of its column. */
export function replaceTask(board, rawTask) {
  const next = normaliseTask(rawTask);
  const old = board?.byId?.get(next.id);
  if (!old) return board;
  const merged = { ...next, parents: next.parents || old.parents, children: next.children || old.children, comments: Math.max(next.comments, old.comments), progress: next.progress || old.progress, warnings: rawTask?.warnings ? next.warnings : old.warnings, diagnostics: Array.isArray(rawTask?.diagnostics) ? next.diagnostics : old.diagnostics };
  const columns = board.columns.map((column) => {
    if (old.status === merged.status) return column.key === merged.status ? { ...column, tasks: column.tasks.map((item) => (item.id === merged.id ? merged : item)) } : column;
    const tasks = column.tasks.filter((item) => item.id !== merged.id);
    if (column.key === merged.status) tasks.unshift(merged);
    return { ...column, tasks };
  });
  const byId = new Map(board.byId);
  byId.set(merged.id, merged);
  return { ...board, columns, byId };
}

/** Patch a running card's last heartbeat from a socket event (no fetch). */
export function patchHeartbeat(board, taskId, at) {
  const task = board?.byId?.get(taskId);
  if (!task || !Number.isFinite(Number(at))) return board;
  if (task.lastHeartbeatAt !== null && task.lastHeartbeatAt >= Number(at)) return board;
  return replaceTask(board, { ...task.raw, last_heartbeat_at: Number(at), status: task.status });
}

/** Seconds → a compact age ("2m", "3h", "4d"). */
export function shortAge(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

/** A running card's worker line: 'working' with time since the run started, or 'quiet' after 5 min without word. */
export function workerLine(task, nowSeconds) {
  if (task?.status !== 'running') return null;
  const now = Number(nowSeconds) || Math.floor(Date.now() / 1000);
  const beat = task.lastHeartbeatAt;
  const started = task.currentRunStartedAt ?? task.startedAt;
  if (beat !== null && now - beat > 300) return { state: 'quiet', age: shortAge(now - beat) };
  if (started !== null) return { state: 'working', age: shortAge(now - started) };
  return { state: 'working', age: '' };
}

/** A run's outcome → Capiz's string key. */
export function outcomeKey(run) {
  const value = String(run?.outcome || run?.status || '').toLowerCase();
  switch (value) {
    case 'completed': case 'done': case 'ok': return 'outcomeCompleted';
    case 'crashed': return 'outcomeCrashed';
    case 'reclaimed': return 'outcomeReclaimed';
    case 'timed_out': return 'outcomeTimedOut';
    case 'gave_up': return 'outcomeGaveUp';
    case 'blocked': return 'outcomeBlocked';
    case 'terminated': return 'outcomeTerminated';
    case 'failed': case 'error': return 'outcomeFailed';
    default: return 'outcomeOther';
  }
}

/** Event kind → Capiz's activity sentence. */
export function eventText(event, { t, columnName = (key) => key, priorityName = (value) => String(value) } = {}) {
  const kind = String(event?.kind || '');
  const p = event?.payload && typeof event.payload === 'object' ? event.payload : {};
  switch (kind) {
    case 'created': return t('evCreated');
    case 'edited': case 'specified': return t('evEdited');
    case 'status': return t('evStatus', { column: columnName(String(p.status || '')) });
    case 'assigned': return p.assignee ? t('evAssigned', { agent: String(p.assignee) }) : t('evUnassigned');
    case 'reprioritized': return t('evReprioritized', { priority: priorityName(p.priority) });
    case 'commented': return t('evCommented', { author: String(p.author || '—') });
    case 'attached': return t('evAttached');
    case 'linked': return t('evLinked');
    case 'unlinked': return t('evUnlinked');
    case 'claimed': return t('evClaimed');
    case 'spawned': return t('evSpawned');
    case 'worker_registered': return t('evWorkerRegistered');
    case 'heartbeat': return t('evHeartbeat');
    case 'completed': return t('evCompleted');
    case 'blocked': return p.reason ? t('evBlockedReason', { reason: String(p.reason).slice(0, 160) }) : t('evBlocked');
    case 'unblocked': return t('evUnblocked');
    case 'scheduled': return t('evScheduled');
    case 'review_requested': return t('evReviewRequested');
    case 'review_reopened': return t('evReviewReopened');
    case 'reclaimed': return t('evReclaimed');
    case 'crashed': return t('evCrashed');
    case 'timed_out': return t('evTimedOut');
    case 'gave_up': return t('evGaveUp');
    case 'stale': return t('evStale');
    case 'archived': return t('evArchived');
    case 'promoted': case 'promoted_manual': return t('evPromoted');
    case 'block_loop_detected': return t('evBlockLoop');
    case 'terminated': return t('evTerminated');
    case 'completion_blocked_empty_result': return t('evCompletionBlocked');
    case 'dependency_wait': return t('evDependencyWait');
    default: {
      const words = kind.replace(/_/g, ' ').trim();
      return t('evOther', { kind: words ? words.charAt(0).toUpperCase() + words.slice(1) : '—' });
    }
  }
}

/** Activity rows newest first, heartbeats folded into the latest one. */
export function activityRows(events) {
  const list = (Array.isArray(events) ? events : []).filter((event) => event && typeof event === 'object');
  const sorted = [...list].sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0));
  let heartbeatShown = false;
  return sorted.filter((event) => {
    if (event.kind !== 'heartbeat') return true;
    if (heartbeatShown) return false;
    heartbeatShown = true;
    return true;
  });
}

/** Hermes' 404 for a plugin that is off for this agent (web_server_dashboard.py 1087-1101). */
export function isPluginOff(error) {
  if (!error) return false;
  const message = String(error.message || '');
  const detail = typeof error.detail?.detail === 'string' ? error.detail.detail : '';
  return error.status === 404 && /plugin not found/i.test(detail || message);
}

/** A board that was archived or never existed (404 "board 'x' does not exist" / "is archived"). */
export function isBoardGone(error) {
  if (!error || error.status !== 404) return false;
  return /\bboard\b/i.test(String(error.message || '')) && !isPluginOff(error);
}

/** A card that is gone (404 "task t_x not found"). */
export function isTaskGone(error) {
  return Boolean(error) && error.status === 404 && /\btask\b/i.test(String(error.message || ''));
}

/** Board slug rule (kanban_db.py 374-387). */
export const SLUG_RE = /^[a-z0-9][a-z0-9\-_]{0,63}$/;

/** A slug suggestion from a board name ("Garden project!" → "garden-project"). */
export function slugFromName(name) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64).replace(/-+$/g, '');
  return SLUG_RE.test(base) ? base : '';
}

/** The DispatchResult summary Capiz reports: { started, skipped }. */
export function dispatchSummary(result) {
  const spawned = Array.isArray(result?.spawned) ? result.spawned.length : 0;
  const skipped = Array.isArray(result?.skipped_unassigned) ? result.skipped_unassigned.length : 0;
  return { started: spawned, skipped };
}
