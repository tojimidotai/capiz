// Capiz › System: pure logic (no DOM, no network), node-tested in tests/stage2/system/tests/.
// Shapes: analysis/stage2/system-usage-localmodels-backups.md §1.4 (actions), §2.2 (status, stats, logs), §3 (usage),
// §5 (backups). Everything here takes plain data and returns plain data, so the tab modules stay thin.

import { actionOutcome } from '../../api.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Numbers

/** A finite number or 0 (Hermes sends null for SUM() over an empty window; never show NaN). */
export function n0(value) {
  const number = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(number) ? 0 : number;
}

/** A finite number or null. */
export function numOrNull(value) {
  const number = Number(value);
  return value === null || value === undefined || value === '' || !Number.isFinite(number) ? null : number;
}

// ---------------------------------------------------------------------------------------------------------------
// Usage (§3.2, §3.3, §3.6)

export const PERIODS = Object.freeze([7, 30, 90]);
export const DEFAULT_PERIOD = 30;

/** A period from storage or a param: one of 7 / 30 / 90, else 30. */
export function normalisePeriod(value) {
  const days = Number(value);
  return PERIODS.includes(days) ? days : DEFAULT_PERIOD;
}

/** 'YYYY-MM-DD' for a Date in local time (Hermes groups usage by local calendar day). */
export function localDay(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayToDate(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0, 0);
  return Number.isFinite(date.getTime()) ? date : null;
}

function addDays(date, count) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + count);
  return next;
}

/**
 * Fill the days Hermes left out (it only sends days with chats) for the chosen period, ending today.
 * The SQL window is "now minus N × 24 h", so a row from one day earlier can appear: it is kept (the range grows).
 * Each slot: { day, input, output, cacheRead, reasoning, cost, actualCost, sessions, apiCalls, empty }.
 */
export function fillDays(daily, days, now = new Date()) {
  const period = Math.max(1, Math.min(365, Math.round(Number(days)) || DEFAULT_PERIOD));
  const today = dayToDate(localDay(now)) || new Date();
  const byDay = new Map();
  for (const row of Array.isArray(daily) ? daily : []) {
    const key = String(row?.day || '');
    if (!dayToDate(key)) continue;
    const prev = byDay.get(key);
    const slot = {
      day: key,
      input: n0(row.input_tokens) + (prev?.input || 0),
      output: n0(row.output_tokens) + (prev?.output || 0),
      cacheRead: n0(row.cache_read_tokens) + (prev?.cacheRead || 0),
      reasoning: n0(row.reasoning_tokens) + (prev?.reasoning || 0),
      cost: n0(row.estimated_cost) + (prev?.cost || 0),
      actualCost: n0(row.actual_cost) + (prev?.actualCost || 0),
      sessions: n0(row.sessions) + (prev?.sessions || 0),
      apiCalls: n0(row.api_calls) + (prev?.apiCalls || 0),
      empty: false,
    };
    byDay.set(key, slot);
  }
  let start = addDays(today, -(period - 1));
  let end = today;
  for (const key of byDay.keys()) {
    const date = dayToDate(key);
    if (date < start && date >= addDays(today, -period)) start = date;
    if (date > end && date <= addDays(today, 1)) end = date;
  }
  const slots = [];
  for (let date = start; date <= end && slots.length < 400; date = addDays(date, 1)) {
    const key = localDay(date);
    slots.push(byDay.get(key) || { day: key, input: 0, output: 0, cacheRead: 0, reasoning: 0, cost: 0, actualCost: 0, sessions: 0, apiCalls: 0, empty: true });
  }
  return slots;
}

/** The KPI totals with nulls read as 0, plus `empty` (nothing happened in the period). */
export function usageTotals(payload) {
  const totals = payload && typeof payload.totals === 'object' && payload.totals ? payload.totals : {};
  const out = {
    sessions: n0(totals.total_sessions),
    apiCalls: n0(totals.total_api_calls),
    input: n0(totals.total_input),
    output: n0(totals.total_output),
    cacheRead: n0(totals.total_cache_read),
    reasoning: n0(totals.total_reasoning),
    cost: n0(totals.total_estimated_cost),
    actualCost: n0(totals.total_actual_cost),
  };
  const daily = Array.isArray(payload?.daily) ? payload.daily : [];
  out.empty = !daily.length && !out.sessions && !out.apiCalls && !out.input && !out.output;
  return out;
}

/** Model rows for the Models card: /api/analytics/models when present, else usage.by_model. Sorted by tokens. */
export function modelRows(models, usage) {
  const fromModels = Array.isArray(models?.models) ? models.models : null;
  const source = fromModels || (Array.isArray(usage?.by_model) ? usage.by_model : []);
  return source.map((row) => {
    const caps = row && typeof row.capabilities === 'object' && row.capabilities ? row.capabilities : {};
    return {
      model: String(row?.model || ''),
      provider: String(row?.provider || ''),
      tokens: n0(row?.input_tokens) + n0(row?.output_tokens),
      input: n0(row?.input_tokens),
      output: n0(row?.output_tokens),
      cost: n0(row?.estimated_cost),
      sessions: n0(row?.sessions),
      apiCalls: n0(row?.api_calls),
      contextWindow: numOrNull(caps.context_window),
      tools: caps.supports_tools === true,
      vision: caps.supports_vision === true,
      reasoning: caps.supports_reasoning === true,
      lastUsed: numOrNull(row?.last_used_at),
    };
  }).filter((row) => row.model).sort((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
}

/** Background tasks (by_task): { task, tokens, cost, apiCalls, models } sorted by tokens. */
export function taskRows(usage) {
  return (Array.isArray(usage?.by_task) ? usage.by_task : []).map((row) => ({
    task: String(row?.task || ''),
    tokens: n0(row?.input_tokens) + n0(row?.output_tokens),
    cost: n0(row?.estimated_cost),
    apiCalls: n0(row?.api_calls),
    models: Array.isArray(row?.models) ? row.models.map(String) : [],
  })).filter((row) => row.task).sort((a, b) => b.tokens - a.tokens || a.task.localeCompare(b.task));
}

/** Top skills ({ name, count }) and top tools ({ name, count, share }) from the usage payload. */
export function topLists(usage, limit = 6) {
  const skills = (Array.isArray(usage?.skills?.top_skills) ? usage.skills.top_skills : [])
    .map((row) => ({ name: String(row?.skill || ''), count: n0(row?.total_count) }))
    .filter((row) => row.name).sort((a, b) => b.count - a.count).slice(0, limit);
  const tools = (Array.isArray(usage?.tools) ? usage.tools : [])
    .map((row) => ({ name: String(row?.tool || ''), count: n0(row?.count), share: n0(row?.percentage) / 100 }))
    .filter((row) => row.name).sort((a, b) => b.count - a.count).slice(0, limit);
  return { skills, tools };
}

/** Known background task names → string keys (unknown tasks show their own name, tidied). */
export const TASK_KEYS = Object.freeze({
  compression: 'taskCompression',
  title_generation: 'taskTitles',
  titles: 'taskTitles',
  vision: 'taskVision',
  approval: 'taskApproval',
  web_extract: 'taskWebExtract',
  session_search: 'taskSearch',
  skills_hub: 'taskSkills',
  mcp: 'taskMcp',
  flush_memories: 'taskMemory',
  memory: 'taskMemory',
  curator: 'taskCurator',
});

/** "web_extract" → "Web extract" (a fallback label for names Capiz doesn't know). */
export function tidyName(name) {
  const text = String(name || '').replace(/[_-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

// ---------------------------------------------------------------------------------------------------------------
// Logs (§2.2 GET /api/logs)

export const LOG_FILES = Object.freeze(['agent', 'errors', 'gateway', 'gui', 'mcp', 'desktop']);
export const LOG_LEVELS = Object.freeze(['ALL', 'INFO', 'WARNING', 'ERROR']);
export const LOG_COMPONENTS = Object.freeze(['all', 'gateway', 'agent', 'tools', 'cli', 'cron', 'gui']);
export const LOG_LINE_CHOICES = Object.freeze([100, 200, 500]);
export const LOG_FILE_NAMES = Object.freeze({ agent: 'agent.log', errors: 'errors.log', gateway: 'gateway.log', gui: 'gui.log', mcp: 'mcp-stderr.log', desktop: 'desktop.log' });

/** Line count for /api/logs: 1..500 (0 would return the whole file, §0.3). */
export function clampLines(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number) || number < 1) return 1;
  return Math.min(500, number);
}

/** Which log files to offer for an agent (Hermes Desktop's own log only lives in the launch home). */
export function logFilesFor(profile, launch = 'default') {
  return LOG_FILES.filter((file) => file !== 'desktop' || profile === launch);
}

/** Filters → the /api/logs query (level upper case: 1.0.7 compares it as sent; `search`, not `q`). */
export function logsQuery({ file = 'agent', lines = 200, level = 'ALL', component = 'all', search = '' } = {}) {
  const query = { file: String(file || 'agent'), lines: clampLines(lines) };
  const lvl = String(level || 'ALL').toUpperCase();
  if (lvl && lvl !== 'ALL') query.level = lvl;
  const comp = String(component || 'all').toLowerCase();
  if (comp && comp !== 'all') query.component = comp;
  const text = String(search || '').trim();
  if (text) query.search = text;
  return query;
}

/** Log lines without their trailing newline. */
export function logLines(payload) {
  return (Array.isArray(payload?.lines) ? payload.lines : []).map((line) => String(line ?? '').replace(/\r?\n$/, ''));
}

/** A 400 from /api/logs: which part was unknown ('file' | 'component' | null). */
export function logsRefusal(error) {
  const text = String(error?.fullMessage ?? error?.message ?? '');
  if (/unknown log file/i.test(text)) return 'file';
  if (/unknown component/i.test(text)) return 'component';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Actions (§1.4): doctor, security-audit, backup, checkpoints-prune, gateway-restart

export const MAINTENANCE_ACTIONS = Object.freeze(['doctor', 'security-audit', 'backup', 'checkpoints-prune']);

/** "=== doctor started 2026-12-20 10:00:00 abc ===" → epoch ms (local time), or null. */
export function headerTime(header) {
  const match = /started\s+(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(header || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
  return Number.isFinite(date.getTime()) ? date.getTime() : null;
}

/**
 * The state of one action for its row: { state, exitCode, lines, startedAt, pid }.
 * state: 'running' | 'passed' | 'issues' | 'failed' | 'busy' | 'unknown' | 'never'.
 *  - unknown (exit_code null, not running) with an older run in the tail → 'unknown' (Hermes restarted since);
 *    with no tail → 'never'. Lines are cut at the last "=== <name> started" header.
 *  - doctor / security-audit exit 1 = 'issues' (they finished and found something); backup exit 2 = 'busy'
 *    (another backup was running); any other non-zero = 'failed'.
 */
export function actionState(payload, name) {
  const outcome = actionOutcome(payload, name);
  const startedAt = headerTime(outcome.header);
  const base = { exitCode: outcome.exitCode, lines: outcome.lines, startedAt, pid: outcome.pid, header: outcome.header };
  if (outcome.status === 'running') return { state: 'running', ...base };
  if (outcome.status === 'unknown') {
    const hasTail = Boolean(outcome.header) || outcome.lines.some((line) => line.trim());
    return { state: hasTail ? 'unknown' : 'never', ...base };
  }
  return { state: outcomeState(name, outcome.status, outcome.exitCode), ...base };
}

/** Map a finished poll (pollAction status + exit code) to a row state. */
export function outcomeState(name, status, exitCode) {
  if (status === 'running') return 'running';
  if (status === 'ok') return 'passed';
  if (status === 'failed') {
    if ((name === 'doctor' || name === 'security-audit') && Number(exitCode) === 1) return 'issues';
    if (name === 'backup' && Number(exitCode) === 2) return 'busy';
    return 'failed';
  }
  if (status === 'gone') return 'failed';
  if (status === 'timeout') return 'timeout';
  return 'unknown';
}

/** The string key for a row's result line (state × action). */
export function outcomeKey(name, state) {
  const prefix = { doctor: 'doctor', 'security-audit': 'audit', backup: 'backup', 'checkpoints-prune': 'prune', 'gateway-restart': 'restart' }[name] || 'action';
  const suffix = { running: 'Running', passed: 'Passed', issues: 'Issues', failed: 'Failed', busy: 'Busy', unknown: 'Unknown', never: 'Never', timeout: 'Timeout' }[state] || 'Unknown';
  return `${prefix}${suffix}`;
}

/** The last useful line of an action log (for a failure detail), without the header or blank lines. */
export function lastLine(lines) {
  const list = (Array.isArray(lines) ? lines : []).map((line) => String(line ?? '').trim()).filter((line) => line && !/^=== .* ===$/.test(line));
  return list.length ? list[list.length - 1].slice(0, 300) : '';
}

/**
 * A one-paragraph summary of a finished check for its result line: Doctor's "Found N issue(s) to address:" with the
 * first two items, the audit's findings line, else the last useful line.
 */
export function failureSummary(lines) {
  const list = (Array.isArray(lines) ? lines : []).map((line) => String(line ?? '').trim());
  const found = list.findIndex((line) => /^found \d+ (known |critical |serious )?(issue|problem|finding|vulnerab)/i.test(line));
  if (found >= 0) {
    const items = [];
    for (let i = found + 1; i < list.length && items.length < 2; i += 1) {
      if (/^\d+[.)]\s+/.test(list[i])) items.push(list[i]);
      else if (items.length && !list[i]) break;
    }
    return [list[found].replace(/:\s*$/, '.'), ...items].join(' ').slice(0, 300);
  }
  const summary = [...list].reverse().find((line) => /\b(critical|high|vulnerab|advisor|finding)/i.test(line) && !/^=== .* ===$/.test(line));
  return (summary || lastLine(list)).slice(0, 300);
}

/** "Backup complete: /path/x.zip" in a backup log → the archive path (or ''). */
export function backupPathFromLines(lines) {
  for (const line of [...(Array.isArray(lines) ? lines : [])].reverse()) {
    const match = /Backup complete:\s*(\S.*\.zip)\s*$/i.exec(String(line || ''));
    if (match) return match[1].trim();
  }
  return '';
}

// ---------------------------------------------------------------------------------------------------------------
// Backups (§5.4, §5.5)

/** The file name of an archive path. */
export function baseName(path) {
  return String(path || '').split('/').filter(Boolean).pop() || '';
}

/**
 * The backup list: the native read-only listing (backups.list) merged with Capiz's own record of archives it
 * created (kept for when the native op is missing or the file sits elsewhere). Newest first, one row per path.
 * Item: { name, path, size: number|null, modified: ms|null, listed: boolean }.
 */
export function mergeBackups(listed, recorded) {
  const rows = new Map();
  for (const item of Array.isArray(listed) ? listed : []) {
    const path = String(item?.path || '');
    if (!path) continue;
    rows.set(path, { name: String(item.name || baseName(path)), path, size: numOrNull(item.size), modified: numOrNull(item.modified), listed: true });
  }
  for (const item of Array.isArray(recorded) ? recorded : []) {
    const path = String(item?.path || '');
    if (!path || rows.has(path)) continue;
    rows.set(path, { name: baseName(path), path, size: numOrNull(item.size), modified: numOrNull(item.created ?? item.modified), listed: false });
  }
  return [...rows.values()].sort((a, b) => (b.modified || 0) - (a.modified || 0) || b.name.localeCompare(a.name));
}

/** Add an archive to Capiz's record (newest first, at most 20, one entry per path). */
export function recordBackup(record, { path, created = Date.now(), profile = '' } = {}) {
  const list = (Array.isArray(record) ? record : []).filter((item) => item && item.path && item.path !== path);
  if (path) list.unshift({ path: String(path), created: Number(created) || Date.now(), profile: String(profile || '') });
  return list.slice(0, 20);
}

/** The restore command shown on the page (restore stays in the CLI; Capiz never runs it). */
export function restoreCommand(path = '') {
  const file = String(path || '').trim();
  if (!file) return 'hermes import <backup file>';
  return /^[\w@%+=:,./-]+$/.test(file) ? `hermes import ${file}` : `hermes import '${file.replace(/'/g, "'\\''")}'`;
}

// ---------------------------------------------------------------------------------------------------------------
// Overview (§2.2): status + native gateway.status + system stats

/** Gateway state for the Hermes card: { key, tone, pulse, running }. */
export function gatewayState(status, native = null, { restarting = false } = {}) {
  if (restarting) return { key: 'restarting', tone: 'warn', pulse: true, running: false };
  if (status && typeof status === 'object') {
    const state = String(status.gateway_state || '').toLowerCase();
    if (state === 'draining') return { key: 'restarting', tone: 'warn', pulse: true, running: true };
    if (status.gateway_running === true && (state === 'running' || !state)) {
      if (numOrNull(status.gateway_heartbeat_stale_s) !== null) return { key: 'stale', tone: 'warn', pulse: false, running: true };
      if (String(status.overall || 'ok') !== 'ok') return { key: 'degraded', tone: 'warn', pulse: false, running: true };
      return { key: 'running', tone: 'ok', pulse: true, running: true };
    }
    if (state === 'starting') return { key: 'starting', tone: 'warn', pulse: true, running: false };
    if (state === 'degraded') return { key: 'degraded', tone: 'warn', pulse: false, running: true };
    if (state === 'startup_failed') return { key: 'failed', tone: 'danger', pulse: false, running: false };
    if (state === 'stopped' || status.gateway_running === false) return { key: 'stopped', tone: 'danger', pulse: false, running: false };
  }
  const nativeState = String(native?.state || '').toLowerCase();
  if (nativeState === 'ready') return { key: 'unreachable', tone: 'warn', pulse: false, running: true };
  if (nativeState === 'stopped') return { key: 'stopped', tone: 'danger', pulse: false, running: false };
  if (nativeState) return { key: 'unreachable', tone: 'danger', pulse: false, running: false };
  return { key: 'unknown', tone: 'neutral', pulse: false, running: false };
}

/** Seconds Hermes has been up: native startTime (epoch s or ISO), else the stats process create_time. */
export function uptimeSeconds({ native = null, stats = null, now = Date.now() } = {}) {
  const raw = native?.startTime ?? native?.start_time ?? stats?.process?.create_time;
  if (raw === null || raw === undefined || raw === '') return null;
  let ms = Number.NaN;
  if (typeof raw === 'number' || /^-?\d+(\.\d+)?$/.test(String(raw).trim())) {
    const value = Number(raw);
    ms = Math.abs(value) < 1e11 ? value * 1000 : value;
  } else {
    ms = Date.parse(String(raw));
  }
  if (!Number.isFinite(ms) || ms > now + 60_000) return null;
  return Math.max(0, Math.round((now - ms) / 1000));
}

/** Platform rows for the Chat apps card, from gateway_platforms (this agent's view). Disabled entries are left out. */
export function platformRows(status) {
  const platforms = status && typeof status.gateway_platforms === 'object' && status.gateway_platforms ? status.gateway_platforms : {};
  return Object.entries(platforms).map(([id, entry]) => {
    const state = String(entry?.state || 'unknown').toLowerCase();
    return {
      id,
      state,
      tone: platformTone(state, entry),
      errorCode: entry?.error_code ? String(entry.error_code) : '',
      errorMessage: entry?.error_message ? String(entry.error_message) : '',
      since: entry?.retrying_since || entry?.updated_at || null,
      attention: entry?.needs_attention === true,
    };
  }).filter((row) => row.state !== 'disabled').sort((a, b) => (a.id === 'api_server' ? -1 : b.id === 'api_server' ? 1 : a.id.localeCompare(b.id)));
}

/** Tone for a platform runtime state. */
export function platformTone(state, entry = null) {
  const value = String(state || '').toLowerCase();
  if (value === 'connected' || value === 'running' || value === 'ready') return entry?.needs_attention ? 'warn' : 'ok';
  if (value === 'connecting' || value === 'starting' || value === 'retrying' || value === 'reconnecting' || value === 'paused' || value === 'pending_restart') return 'warn';
  if (value === 'fatal' || value === 'error' || value === 'failed' || value === 'startup_failed') return 'danger';
  return 'neutral';
}

/** Health component rows: [{ id, status, tone, detail }] for gateway, dashboard, storage, platforms. */
export function healthRows(status) {
  const components = status && typeof status.components === 'object' && status.components ? status.components : {};
  const order = ['gateway', 'dashboard', 'storage', 'platforms'];
  const ids = [...order.filter((id) => components[id]), ...Object.keys(components).filter((id) => !order.includes(id)).sort()];
  return ids.map((id) => {
    const entry = components[id] || {};
    const value = String(entry.status || 'unknown').toLowerCase();
    return {
      id,
      status: value,
      tone: value === 'ok' ? 'ok' : value === 'degraded' || value === 'warn' || value === 'warning' ? 'warn' : value === 'unknown' ? 'neutral' : 'danger',
      configured: numOrNull(entry.configured),
      connected: numOrNull(entry.connected),
      errors: numOrNull(entry.recent_unhandled_errors),
      reason: entry.reason ? String(entry.reason) : '',
    };
  });
}

/** Pressure tone: ok | elevated → warn | critical → danger | unknown → neutral. */
export function pressureTone(pressure) {
  const value = String(pressure || '').toLowerCase();
  if (value === 'ok') return 'ok';
  if (value === 'elevated') return 'warn';
  if (value === 'critical') return 'danger';
  return 'neutral';
}

/** The machine figures for the This Mac card from /api/system/stats (+ /api/status pressure). */
export function machineView(stats, status = null) {
  const s = stats && typeof stats === 'object' ? stats : {};
  const detailed = s.psutil !== false && s.memory && typeof s.memory === 'object';
  const release = String(s.platform || '').match(/macOS-(\d+(?:\.\d+)*)/i)?.[1] || '';
  const arch = String(s.arch || '').toLowerCase();
  const memPressure = String(status?.memory?.pressure || '');
  const diskPressure = String(status?.disk?.pressure || '');
  return {
    detailed: Boolean(detailed),
    macos: release,
    appleSilicon: arch === 'arm64' || arch === 'aarch64',
    arch,
    cores: numOrNull(s.cpu_count),
    cpu: detailed ? numOrNull(s.cpu_percent) : null,
    memoryPercent: detailed ? numOrNull(s.memory?.percent) : null,
    memoryTotal: detailed ? numOrNull(s.memory?.total) : null,
    diskPercent: detailed ? numOrNull(s.disk?.percent) : numOrNull(status?.disk?.used_percent),
    diskFree: detailed ? numOrNull(s.disk?.free) : (numOrNull(status?.disk?.free_mb) !== null ? numOrNull(status.disk.free_mb) * 1_000_000 : null),
    hermesRss: numOrNull(s.process?.rss) ?? (numOrNull(status?.memory?.gateway_rss_mb) !== null ? numOrNull(status.memory.gateway_rss_mb) * 1_048_576 : null),
    memoryPressure: memPressure,
    diskPressure,
    memoryTone: pressureTone(memPressure),
    diskTone: pressureTone(diskPressure),
  };
}

/** Does the System badge need its red dot? From native gateway.status and the /api/status bodies (one per agent). */
export function needsAttention(native, statuses) {
  const nativeState = String(native?.state || '').toLowerCase();
  if (native && nativeState && nativeState !== 'ready') return true;
  const list = (Array.isArray(statuses) ? statuses : []).filter((item) => item && typeof item === 'object');
  for (const status of list) {
    const key = gatewayState(status).key;
    if (key !== 'running') return true;
  }
  return false;
}

/** What a restart touches (for the confirm sheet): { agents, chatApps (ids), busy, bootId, ok }. */
export function restartPlan(status, fallbackProfiles = []) {
  const ok = Boolean(status && typeof status === 'object');
  const shared = Array.isArray(status?.gateway_shared_with) && status.gateway_shared_with.length ? status.gateway_shared_with
    : Array.isArray(status?.profiles) && status.profiles.length ? status.profiles : fallbackProfiles;
  const chatApps = platformRows(status).filter((row) => row.state !== 'not_configured').map((row) => row.id);
  const busy = n0(status?.active_agents) > 0 ? n0(status.active_agents) : (status?.gateway_busy ? 1 : 0);
  return {
    ok,
    agents: [...new Set((shared || []).map(String).filter(Boolean))],
    chatApps,
    busy,
    bootId: String(status?.memory?.boot_id || status?.boot_id || ''),
  };
}

/** Friendly names for chat-app ids (the rest are tidied: "home_assistant" → "Home assistant"). */
export const PLATFORM_NAMES = Object.freeze({
  api_server: 'API server',
  telegram: 'Telegram', whatsapp: 'WhatsApp', wechat: 'WeChat', weixin: 'WeChat', qq: 'QQ', qqbot: 'QQ', discord: 'Discord',
  slack: 'Slack', signal: 'Signal', matrix: 'Matrix', mattermost: 'Mattermost', email: 'Email', sms: 'SMS', webhook: 'Webhook',
  dingtalk: 'DingTalk', feishu: 'Feishu', lark: 'Lark', line: 'LINE', imessage: 'iMessage', bluebubbles: 'BlueBubbles',
  homeassistant: 'Home Assistant', home_assistant: 'Home Assistant', teams: 'Microsoft Teams', wecom: 'WeCom',
});

export function platformName(id) {
  return PLATFORM_NAMES[String(id || '').toLowerCase()] || tidyName(id);
}
