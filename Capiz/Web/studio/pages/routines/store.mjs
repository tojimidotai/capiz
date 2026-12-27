// Capiz › Routines: the routine model (pure; no DOM, no gateway). routines-agents §2.2, §2.4.3, §2.6.
//   - normaliseJob: one row of GET /api/cron/jobs?profile= → the page's routine object;
//   - mergeProfiles: the per-agent lists (the native seam refuses profile=all, K1) → one list, merged by id preferring
//     the default agent's copy, rows without an id kept as they are (Desktop's mergeProfileCronJobs);
//   - statusOf: running / failed / not delivered / overdue (> 15 min) → attention and the list group;
//   - groupJobs, filterJobs, attentionCount (the Routines badge), runOutcome (the Runs tab chips), delivery tokens.
// Times are epoch milliseconds; `now` is passed in so tests are deterministic.

export const OVERDUE_MS = 15 * 60 * 1000;
export const GROUP_ORDER = Object.freeze(['attention', 'scheduled', 'paused', 'finished']);
export const STATUS_FILTERS = Object.freeze(['all', 'attention', 'running', 'scheduled', 'paused', 'finished']);
const RUNNING_EXEC = new Set(['claimed', 'running']);

/** Epoch ms from an ISO string, epoch seconds or ms; NaN when unreadable. */
export function toMs(value) {
  if (value === null || value === undefined || value === '') return Number.NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? (Math.abs(value) < 1e11 ? value * 1000 : value) : Number.NaN;
  const text = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return toMs(Number(text));
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

const text = (value) => (value === null || value === undefined ? '' : String(value));

/** A routine's name as people read it: a leading "[bot:<x>]" tag dropped; else the first words of the job. */
export function displayName(raw = {}) {
  const name = text(raw.name).replace(/^\s*\[bot:[^\]]*\]\s*/i, '').trim();
  if (name) return name;
  const prompt = text(raw.prompt).trim();
  if (prompt) return prompt.length > 50 ? `${prompt.slice(0, 50).trim()}…` : prompt;
  const skills = Array.isArray(raw.skills) ? raw.skills.filter(Boolean) : [];
  if (skills.length) return String(skills[0]);
  if (raw.skill) return String(raw.skill);
  if (raw.script) return String(raw.script);
  return '';
}

/** The comma-joined `deliver` tokens as a clean list ("inbox,telegram" → ['inbox', 'telegram']). */
export function deliverTokens(value) {
  const list = Array.isArray(value) ? value : text(value).split(',');
  const out = [];
  for (const item of list) {
    const token = text(item).trim();
    if (token && !out.includes(token)) out.push(token);
  }
  return out.length ? out : ['local'];
}

/** The `deliver` value to send for a list of tokens (local alone when nothing else is picked). */
export function deliverValue(tokens) {
  const list = deliverTokens(tokens).filter((token) => token !== 'local');
  return list.length ? list.join(',') : 'local';
}

function execOf(value) {
  return value && typeof value === 'object' ? value : null;
}

/** One row of GET /api/cron/jobs → the page's routine object. `fetchedFrom` is the agent whose list held it. */
export function normaliseJob(raw = {}, fetchedFrom = '') {
  const profile = text(raw.profile || raw.profile_name || fetchedFrom).trim() || 'default';
  const id = text(raw.id).trim();
  const actionable = Boolean(id) && id !== 'unknown';
  const skills = Array.isArray(raw.skills) ? raw.skills.filter(Boolean).map(String) : (raw.skill ? [String(raw.skill)] : []);
  return {
    key: `${profile}/${id || `row-${text(raw.name || raw.prompt).slice(0, 24)}`}`,
    id,
    profile,
    isDefaultProfile: raw.is_default_profile === true || profile === 'default',
    actionable,
    name: displayName(raw),
    rawName: text(raw.name),
    prompt: text(raw.prompt),
    skills,
    script: raw.script ? String(raw.script) : '',
    noAgent: raw.no_agent === true,
    schedule: raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : { kind: '', display: text(raw.schedule_display || raw.schedule) },
    scheduleDisplay: text(raw.schedule_display || raw.schedule?.display),
    repeat: raw.repeat && typeof raw.repeat === 'object' ? raw.repeat : { times: null, completed: 0 },
    enabled: raw.enabled !== false,
    state: text(raw.state) || (raw.enabled === false ? 'paused' : 'scheduled'),
    pausedAt: toMs(raw.paused_at),
    pausedReason: text(raw.paused_reason),
    createdAt: toMs(raw.created_at),
    nextRunAt: toMs(raw.next_run_at),
    lastRunAt: toMs(raw.last_run_at),
    lastStatus: text(raw.last_status),
    lastError: text(raw.last_error),
    lastDeliveryError: text(raw.last_delivery_error),
    lastFailure: raw.last_failure && typeof raw.last_failure === 'object' ? { at: toMs(raw.last_failure.at), detail: text(raw.last_failure.detail) } : null,
    failureStreak: Number(raw.failure_streak) || 0,
    deliver: deliverTokens(raw.deliver),
    model: raw.model ? String(raw.model) : '',
    provider: raw.provider ? String(raw.provider) : '',
    timezone: raw.timezone ? String(raw.timezone) : '',
    graceMinutes: Number.isFinite(Number(raw.grace_minutes)) && raw.grace_minutes !== null && raw.grace_minutes !== undefined ? Number(raw.grace_minutes) : null,
    catchUp: raw.catch_up === true ? true : raw.catch_up === false ? false : null,
    enabledToolsets: Array.isArray(raw.enabled_toolsets) ? raw.enabled_toolsets.map(String) : null,
    contextFrom: raw.context_from ?? null,
    pausedDraft: Boolean(raw.paused_draft),
    latest: execOf(raw.latest_execution),
    live: execOf(raw.live_execution),
    heartbeatAge: Number.isFinite(Number(raw.scheduler_heartbeat_age_s)) && raw.scheduler_heartbeat_age_s !== null ? Number(raw.scheduler_heartbeat_age_s) : null,
  };
}

/**
 * Merge the per-agent lists. results: [{ profile, rows } | { profile, error }]. Rows with the same id merge into one,
 * the default agent's copy winning (else the first seen); rows with no id or the id "unknown" are kept as they are.
 * Returns { jobs, byProfile: {name: jobs}, errors: {name: error} }.
 */
export function mergeProfiles(results = []) {
  const byProfile = {};
  const errors = {};
  const merged = [];
  const index = new Map();
  for (const result of results) {
    const name = text(result?.profile).trim();
    if (!name) continue;
    if (result.error) { errors[name] = result.error; continue; }
    const rows = (Array.isArray(result.rows) ? result.rows : []).map((raw) => normaliseJob(raw, name));
    byProfile[name] = rows;
    for (const job of rows) {
      if (!job.actionable) { merged.push(job); continue; }
      const at = index.get(job.id);
      if (at === undefined) { index.set(job.id, merged.length); merged.push(job); continue; }
      if (job.isDefaultProfile && !merged[at].isDefaultProfile) merged[at] = job;
    }
  }
  return { jobs: merged, byProfile, errors };
}

/** Running, failure, delivery and overdue flags, the attention reason and the list group (routines-agents §2.6). */
export function statusOf(job, now = Date.now()) {
  const latest = job.latest;
  const running = Boolean(job.live) || (latest ? RUNNING_EXEC.has(text(latest.status)) : false);
  const failed = latest ? text(latest.status) === 'failed' : (job.lastStatus === 'error' || Boolean(job.lastError));
  const outcome = latest ? latest.delivery_outcome : undefined;
  const delivery = outcome === null || outcome === undefined
    ? (job.lastStatus === 'delivery_failed' || Boolean(job.lastDeliveryError))
    : outcome === 'failed';
  const finished = job.state === 'completed';
  const paused = !finished && (job.state === 'paused' || job.enabled === false);
  const overdue = !paused && !finished && Number.isFinite(job.nextRunAt) && now - job.nextRunAt > OVERDUE_MS;
  let attention = null;
  if (!running) attention = failed ? 'failed' : delivery ? 'delivery' : overdue ? 'overdue' : null;
  const group = attention ? 'attention' : finished ? 'finished' : paused ? 'paused' : 'scheduled';
  return { running, failed, delivery, overdue, paused, finished, attention, group };
}

/** How many routines need attention (the Routines badge, all agents). */
export function attentionCount(jobs, now = Date.now()) {
  return (Array.isArray(jobs) ? jobs : []).reduce((n, job) => n + (statusOf(job, now).attention ? 1 : 0), 0);
}

/** The badge for a merged list: { count, tone: 'danger', dot: false } (count null when nothing could be read). */
export function badgeFor(jobs, now = Date.now()) {
  if (!Array.isArray(jobs)) return { count: null, tone: 'danger', dot: false };
  return { count: attentionCount(jobs, now), tone: 'danger', dot: false };
}

const collator = (() => { try { return new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }); } catch { return null; } })();
function compareText(a, b) {
  return collator ? collator.compare(a, b) : (a < b ? -1 : a > b ? 1 : 0);
}

/** Sorted by name, then agent (Desktop's order). */
export function sortJobs(jobs) {
  return [...jobs].sort((a, b) => compareText(a.name, b.name) || compareText(a.profile, b.profile) || compareText(a.id, b.id));
}

/** True when a routine matches the search text (name, instruction, agent, schedule words, skills). */
export function matchesSearch(job, query, scheduleText = '') {
  const needle = text(query).trim().toLowerCase();
  if (!needle) return true;
  const hay = [job.name, job.prompt, job.profile, scheduleText, job.scheduleDisplay, ...job.skills, job.script].join('\n').toLowerCase();
  return needle.split(/\s+/).every((word) => hay.includes(word));
}

/** The status filter: all | attention | running | scheduled | paused | finished. */
export function matchesStatus(job, filter, now = Date.now()) {
  if (!filter || filter === 'all') return true;
  const status = statusOf(job, now);
  if (filter === 'running') return status.running;
  return status.group === filter;
}

/** Filter and group: [{ id, jobs }] in GROUP_ORDER, empty groups left out. opts: { query, status, profile, now, describe }. */
export function groupJobs(jobs, { query = '', status = 'all', profile = 'all', now = Date.now(), describe = () => '' } = {}) {
  const groups = new Map(GROUP_ORDER.map((id) => [id, []]));
  for (const job of sortJobs(jobs)) {
    if (profile && profile !== 'all' && job.profile !== profile) continue;
    if (!matchesStatus(job, status, now)) continue;
    if (!matchesSearch(job, query, describe(job))) continue;
    groups.get(statusOf(job, now).group).push(job);
  }
  return GROUP_ORDER.map((id) => ({ id, jobs: groups.get(id) })).filter((group) => group.jobs.length);
}

/** Counts for the subtitle and harness: { total, attention, running, scheduled, paused, finished }. */
export function countJobs(jobs, now = Date.now()) {
  const out = { total: 0, attention: 0, running: 0, scheduled: 0, paused: 0, finished: 0 };
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const status = statusOf(job, now);
    out.total += 1;
    out[status.group] += 1;
    if (status.running) out.running += 1;
  }
  return out;
}

/** The outcome of a routine's last finished run (for "Last run"): succeeded | failed | delivery | stopped | missed | ''. */
export function lastOutcome(job) {
  // While a run is going, "Last run" is the one before it: the stored status still describes that one.
  const latest = job.latest && !RUNNING_EXEC.has(text(job.latest.status)) ? job.latest : null;
  if (latest) {
    const status = text(latest.status);
    if (status === 'completed') return latest.delivery_outcome === 'failed' ? 'delivery' : 'succeeded';
    if (status === 'failed') return 'failed';
    if (status === 'cancelled') return 'stopped';
    if (status === 'missed') return 'missed';
  }
  return ({ ok: 'succeeded', error: 'failed', delivery_failed: 'delivery', cancelled: 'stopped', blocked_config: 'failed', delivery_queued: 'succeeded' })[job.lastStatus] || '';
}

/** The error text for an attention banner: the execution's error, else the stored one. */
export function attentionDetail(job, reason) {
  if (reason === 'failed') return text(job.latest?.error || job.lastError || job.lastFailure?.detail).trim();
  if (reason === 'delivery') return text(job.lastDeliveryError).trim();
  return '';
}

/** True when the stored error says the agent isn't served here (Desktop's "agent isn't running here" variant). */
export function agentUnavailable(job) {
  return /profile_(parked|unserved|unavailable)/.test(`${job.lastError} ${job.latest?.error || ''}`);
}

// ---------------------------------------------------------------------------------------------------------------
// Runs (GET /api/cron/jobs/{id}/runs)

const TITLE_OUTCOMES = [
  [/^delivery failed\b/i, 'delivery'],
  [/^(ok|completed|success|succeeded)\b/i, 'succeeded'],
  [/^(failed|error|errored)\b/i, 'failed'],
  [/^(cancelled|canceled|stopped)\b/i, 'stopped'],
  [/^missed\b/i, 'missed'],
];

/**
 * A run's outcome chip: running | succeeded | failed | delivery | stopped | missed | unknown (Desktop routines-store
 * rules): running = an open cron session a live scheduler owns; else the ledger outcome; else the title's prefix.
 */
export function runOutcome(run = {}) {
  const ended = run.ended_at !== null && run.ended_at !== undefined && run.ended_at !== '';
  if (run.source === 'cron' && !ended && run.scheduler_owned) return 'running';
  const outcome = run.execution_outcome && typeof run.execution_outcome === 'object' ? run.execution_outcome : null;
  if (outcome) {
    const status = text(outcome.status);
    if (RUNNING_EXEC.has(status)) return 'running';
    if (status === 'completed') return outcome.delivery_outcome === 'failed' ? 'delivery' : 'succeeded';
    if (status === 'cancelled') return 'stopped';
    if (status === 'failed') return 'failed';
    if (status === 'missed') return 'missed';
  }
  const title = text(run.title).trim();
  for (const [pattern, id] of TITLE_OUTCOMES) if (pattern.test(title)) return id;
  if (/^script-only run$/i.test(title)) return 'succeeded';
  return 'unknown';
}

/** The tone of an outcome chip. */
export function outcomeTone(outcome) {
  return ({ succeeded: 'ok', failed: 'danger', delivery: 'warn', stopped: 'neutral', missed: 'warn', running: 'accent' })[outcome] || 'neutral';
}

/** The reason folded into a run's title ("CANCELLED · cancelled on request (Stop)" → "cancelled on request (Stop)"). */
export function runReason(run = {}) {
  const title = text(run.title);
  const at = title.indexOf(' · ');
  if (at < 0) return '';
  const head = title.slice(0, at).trim();
  return /^[A-Z][A-Z ]+$/.test(head) ? title.slice(at + 3).trim() : '';
}

/** A run row → { id, kind: 'session'|'output', profile, outcome, startedAt, endedAt, durationS, reason, preview, title }. */
export function normaliseRun(run = {}, fallbackProfile = '') {
  const outcome = runOutcome(run);
  const startedAt = toMs(run.started_at);
  const endedAt = toMs(run.ended_at);
  const id = text(run.id);
  const kind = run.source === 'cron_output' || id.startsWith('cron_output:') ? 'output' : 'session';
  const durationS = Number.isFinite(startedAt) && Number.isFinite(endedAt) && endedAt >= startedAt ? (endedAt - startedAt) / 1000 : null;
  return {
    id,
    kind,
    profile: text(run.profile || run.profile_name || fallbackProfile),
    outcome,
    startedAt,
    endedAt,
    durationS,
    reason: runReason(run),
    preview: text(run.preview),
    title: text(run.title),
    messageCount: Number(run.message_count) || 0,
  };
}

/** The runs payload ({runs, limit} or a bare array) → normalised rows, newest first. */
export function normaliseRuns(payload, fallbackProfile = '') {
  const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.runs) ? payload.runs : []);
  return list.map((run) => normaliseRun(run, fallbackProfile)).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}

// ---------------------------------------------------------------------------------------------------------------
// Server validation errors → editor fields (routines-agents §2.5.1, §2.5.8)

/** Which editor field a create/edit 400 belongs to: schedule | instruction | deliver | timezone | name | model | null. */
export function fieldForError(message) {
  const value = text(message);
  if (/schedule|cron expression|timestamp|duration|one-shot|in the past|grace/i.test(value)) return 'schedule';
  if (/time ?zone|timezone/i.test(value)) return 'timezone';
  if (/deliver|bot-chat|inbox|platform|home channel/i.test(value)) return 'deliver';
  if (/prompt|instruction|nothing to run|blocked|injection|lifecycle|threat|skill/i.test(value)) return 'instruction';
  if (/provider|base_url|model/i.test(value)) return 'model';
  if (/\bname\b/i.test(value)) return 'name';
  return null;
}

/** Which template field a 422 names ("missing required value: store (Which shop?)" → 'store'), or null. */
export function templateFieldForError(message, fieldNames = []) {
  const value = text(message);
  const names = (Array.isArray(fieldNames) ? fieldNames : []).map(String);
  const patterns = [
    /missing required value:\s*([\w-]+)/i,
    /^([\w-]+)=/,
    /unknown (?:recurrence|day)\s/i,
    /invalid time\b/i,
    /invalid interval\b/i,
    /a time is required/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (!match) continue;
    if (match[1] && names.includes(match[1])) return match[1];
    if (/time/i.test(match[0]) && names.includes('time')) return 'time';
    if (/recurrence/i.test(match[0]) && names.includes('recurrence')) return 'recurrence';
    if (/\bday\b/i.test(match[0]) && names.includes('day')) return 'day';
    if (/interval/i.test(match[0])) return names.find((name) => /interval/.test(name)) || null;
  }
  return null;
}
