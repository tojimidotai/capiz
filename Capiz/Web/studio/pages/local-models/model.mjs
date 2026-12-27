// Capiz › Local models: pure logic (no DOM, no imports), so node tests cover it
// (tests/stage2/localmodels/tests). Shapes: analysis/stage2/system-usage-localmodels-backups.md §1.5 and §4
// (HA/hermes_cli/web_routers/local_models.py: status 548-581, catalog rows 633-678, job view 188-206,
// search 1025-1040). Sizes follow Hermes' own labels: binary gigabytes written "GB" (local_models.py 101-102), so a
// row's size reads the same as Hermes' `size_label`.

export const GIB = 1024 ** 3;
export const MIB = 1024 ** 2;

const QUANT_RE = /(?:^|[-_.])((?:UD-)?(?:IQ|Q)\d[_A-Z0-9]*|F16|BF16|F32)$/i;   // after hf_browse.py 65
const SETUP_KINDS = new Set(['runtime-install', 'quickstart', 'model-activate']);
const ACTIVE = new Set(['running', 'paused']);

/** Read-only tiers (copied from pages/tools/model.mjs tierAllows; pages never import each other, BUILD-PLAN §1 rule 8). */
const TIER_ORDER = { A: 1, B1: 2, B2: 3 };
export function tierAllows(readOnly, tier, need) {
  if (!readOnly) return true;
  if (need === 'write' || need === 'never') return false;
  return (TIER_ORDER[tier] ?? 0) >= (TIER_ORDER[need] ?? 0);
}

/** Hosts Hermes contacts for each outbound action (shown in effect lines and read-only states). */
export const HOSTS = Object.freeze({
  catalog: 'raw.githubusercontent.com',     // catalog.py 348 (background refresh of the curated list)
  models: 'huggingface.co',                 // local_models.py 404-405 (model downloads), hf_browse.py 21 (search)
  engine: 'github.com',                     // pm/lock.json (llama.cpp release archives)
});

// ---------------------------------------------------------------------------------------------------------------
// Numbers

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** "11.3 GB" / "640 MB" / "12 KB" in binary units, like Hermes' labels. `num` formats a number (locale). */
export function sizeText(bytes, num = defaultNum) {
  if (bytes === null || bytes === undefined || bytes === '') return '';
  const n = finite(Number(bytes));
  if (n === null || n < 0) return '';
  if (n >= GIB) return `${num(n / GIB, 1)} GB`;
  if (n >= MIB) return `${num(n / MIB, n >= 100 * MIB ? 0 : 1)} MB`;
  if (n >= 1024) return `${num(n / 1024, 0)} KB`;
  return `${num(n, 0)} B`;
}

function defaultNum(value, digits) {
  return Number(value).toFixed(digits);
}

/** A transfer rate ("46 MB/s"); null for missing or zero rates. */
export function rateText(bytesPerSec, num = defaultNum) {
  if (bytesPerSec === null || bytesPerSec === undefined) return null;
  const n = finite(Number(bytesPerSec));
  if (n === null || n <= 0) return null;
  return `${sizeText(n, num)}/s`;
}

/** Whole percent 0..100 from a job (Hermes' own `percent` first, else done/total), null without a total. */
export function percentOf(job) {
  if (!job) return null;
  const given = finite(job.percent);
  if (given !== null) return Math.max(0, Math.min(100, Math.round(given)));
  const total = finite(job.total_bytes);
  const done = finite(job.done_bytes) ?? 0;
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

/** Seconds left, rounded the way people read them: whole minutes from 90 s, 5 minutes from an hour. */
export function roundEta(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return null;
  const n = finite(Number(seconds));
  if (n === null || n < 0) return null;
  if (n >= 3600) return Math.round(n / 300) * 300;
  if (n >= 90) return Math.round(n / 60) * 60;
  return Math.max(1, Math.round(n));
}

/** "Wren-7B-Q4_K_M (from fieldlab/Wren-7B-GGUF)" → { model, repo } (download-browsed job targets, LM 1060). */
export function splitTarget(target) {
  const text = String(target || '');
  const match = text.match(/^(.*) \(from ([^()]+)\)$/);
  return match ? { model: match[1], repo: match[2] } : { model: text, repo: '' };
}

/** Epoch seconds or ms → ms (Hermes sends seconds with a fraction). */
export function toMs(value) {
  const n = finite(Number(value));
  if (n === null || n <= 0) return null;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

// ---------------------------------------------------------------------------------------------------------------
// Jobs (pattern B: runtime-install | model-download | quickstart | model-activate)

/** The phase → string key (strings.mjs); an unknown phase falls back to the job's own detail text. */
export const PHASE_KEYS = Object.freeze({
  starting: 'phaseStarting',
  'installing-runtime': 'phaseInstallingRuntime',
  'downloading-runtime': 'phaseDownloadingRuntime',
  'unpacking-runtime': 'phaseUnpackingRuntime',
  'verifying-runtime': 'phaseVerifyingRuntime',
  downloading: 'phaseDownloading',
  restarting: 'phaseRestarting',
  'starting-server': 'phaseStartingServer',
  'setting-default': 'phaseSettingDefault',
  done: 'phaseDone',
});

/** The view model the page draws a job from. Never invents numbers: rate/ETA only while Hermes reports them. */
export function jobView(job) {
  if (!job || typeof job !== 'object') return null;
  const status = ['running', 'paused', 'done', 'error'].includes(job.status) ? job.status : 'running';
  const running = status === 'running';
  const total = finite(job.total_bytes);
  const done = finite(job.done_bytes) ?? 0;
  const rate = running ? finite(job.bytes_per_sec) : null;
  const eta = running ? finite(job.eta_seconds) : null;
  const percent = percentOf(job);
  return {
    id: String(job.job_id || ''),
    kind: String(job.kind || ''),
    target: String(job.target || ''),
    modelId: job.model_id ? String(job.model_id) : null,
    status,
    phase: String(job.phase || ''),
    phaseKey: PHASE_KEYS[job.phase] || null,
    detail: String(job.detail || ''),
    error: job.error ? String(job.error) : null,
    running,
    paused: status === 'paused',
    failed: status === 'error',
    finished: status === 'done',
    active: ACTIVE.has(status),
    pausing: Boolean(job.pause_requested) && running,
    canPause: Boolean(job.can_pause) && running && !job.pause_requested,
    canResume: Boolean(job.can_resume) && status === 'paused',
    determinate: Boolean(total && total > 0),
    percent,
    done,
    total: total && total > 0 ? total : null,
    rate: rate !== null && rate > 0 ? rate : null,
    eta: eta !== null && eta >= 0 ? Math.round(eta) : null,
    startedAt: toMs(job.started_at),
    isDownload: job.kind === 'model-download',
    isSetup: SETUP_KINDS.has(job.kind),
  };
}

/** Normalise GET /jobs: views, active first (newest first), then finished (newest first). */
export function normaliseJobs(payload) {
  const list = Array.isArray(payload?.jobs) ? payload.jobs : (Array.isArray(payload) ? payload : []);
  const views = list.map(jobView).filter((view) => view && view.id);
  const byTime = (a, b) => (b.startedAt || 0) - (a.startedAt || 0);
  return [...views.filter((v) => v.active).sort(byTime), ...views.filter((v) => !v.active).sort(byTime)];
}

/** How often to poll /jobs: 700 ms while one runs (Desktop's cadence), 15 s while one is only paused (a paused job
 *  changes when someone resumes it, which this page does itself), else not at all (integ-runtime F1). */
export function jobPollDelay(views) {
  const list = Array.isArray(views) ? views : [];
  if (list.some((v) => v.running)) return 700;
  if (list.some((v) => v.paused)) return 15000;
  return 0;
}

/** Jobs that were active (or started by this page) before and have now settled: the page toasts and refreshes. */
export function settledJobs(previous, next, started = new Set()) {
  const before = new Map((previous || []).map((v) => [v.id, v]));
  const out = [];
  for (const view of next || []) {
    if (view.active) continue;
    const old = before.get(view.id);
    if ((old && old.active) || (!old && started.has(view.id))) out.push(view);
  }
  return out;
}

/** Jobs that were active and are no longer listed at all: the gateway restarted and forgot them (local_models.py 51-53). */
export function vanishedJobs(previous, next) {
  const ids = new Set((next || []).map((v) => v.id));
  return (previous || []).filter((v) => v.active && !ids.has(v.id));
}

/**
 * The one job a model row shows: an active download/quickstart/activate for it first, else its newest failed
 * download (unless dismissed or the model is on this Mac now). Matches the catalog family id (download jobs carry it,
 * local_models.py 136-138) or a variant id (activate jobs carry the staged id).
 */
export function jobForModel(views, ids, { downloaded = false, dismissed = new Set() } = {}) {
  const keys = new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean).map((id) => String(id).toLowerCase()));
  if (!keys.size) return null;
  const mine = (views || []).filter((v) => v.modelId && keys.has(v.modelId.toLowerCase()) && v.kind !== 'runtime-install');
  const active = mine.filter((v) => v.active).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
  if (active) return active;
  if (downloaded) return null;
  const failed = mine.filter((v) => v.failed && (v.isDownload || v.kind === 'quickstart') && !dismissed.has(v.id))
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];
  if (!failed) return null;
  // A later successful run for the same model hides an older failure.
  const later = mine.some((v) => v.finished && (v.startedAt || 0) > (failed.startedAt || 0));
  return later ? null : failed;
}

/** Progress line parts for a job, formatted by the page: { key, params } for strings.mjs. */
export function progressParts(view, { size = sizeText, rate = rateText } = {}) {
  if (!view) return null;
  const params = {
    percent: view.percent ?? 0,
    done: size(view.done),
    total: view.total ? size(view.total) : '',
    rate: view.rate ? rate(view.rate) : '',
    eta: view.eta,
  };
  if (view.failed) return { key: 'progressFailed', params };
  if (view.paused) return { key: view.determinate ? 'progressPaused' : 'progressPausedNoTotal', params };
  if (view.pausing) return { key: 'progressPausing', params };
  if (!view.determinate) return { key: 'progressIndeterminate', params };
  if (view.rate && view.eta !== null) return { key: 'progressRateEta', params };
  if (view.rate) return { key: 'progressRate', params };
  return { key: 'progressBytes', params };
}

// ---------------------------------------------------------------------------------------------------------------
// Fit pills (DESIGN §6.16: "● Fits with full 128K context", "⚠ Needs more memory", "● Loaded")

/** Hermes' status for one staged variant id: 'loaded' | 'loading' | null, with the load percent and window. */
export function residency(status, variantId) {
  if (!status || !variantId) return { state: null };
  const state = status.loaded_models?.[variantId] || null;
  const loading = status.loading?.[variantId];
  const placement = status.placement?.[variantId];
  const window = placement?.granted_window_label || placement?.window_label || null;
  if (loading && state !== 'loaded') {
    const pct = finite(loading.percent) ?? (finite(loading.value) !== null ? Math.round(loading.value * 100) : null);
    return { state: 'loading', percent: pct, window };
  }
  if (state === 'loaded') return { state: 'loaded', window };
  if (state === 'loading') return { state: 'loading', percent: null, window };
  return { state: null, window };
}

/**
 * The fit pill for a catalog row (or a staged model when `row` is null): { key, tone, pulse, params }.
 * key → strings.mjs ('fitLoaded', 'fitLoading', 'fitOnMac', 'fitNeedsEngine', 'fitTooBig', 'fitGrows', 'fitFull',
 * 'fitYes', 'fitUnknown').
 */
export function fitPill(row, status, { variantId = null } = {}) {
  const vid = variantId || row?.downloaded_model_id || null;
  const downloaded = row ? Boolean(row.downloaded) : Boolean(vid);
  if (downloaded) {
    const res = residency(status, vid);
    if (res.state === 'loaded') return { key: res.window ? 'fitLoadedWindow' : 'fitLoaded', tone: 'ok', pulse: true, params: { window: res.window || '' } };
    if (res.state === 'loading') return { key: res.percent !== null && res.percent !== undefined ? 'fitLoadingPct' : 'fitLoading', tone: 'accent', pulse: true, params: { percent: res.percent ?? 0 } };
    return { key: 'fitOnMac', tone: 'ok', pulse: false, params: {} };
  }
  if (!row) return { key: 'fitUnknown', tone: 'neutral', pulse: false, params: {} };
  if (row.needs_engine) return { key: 'fitNeedsEngine', tone: 'warn', pulse: false, params: { engine: row.min_engine || '' } };
  if (row.fits === false) return { key: 'fitTooBig', tone: 'warn', pulse: false, params: {} };
  if (row.fits !== true) return { key: 'fitUnknown', tone: 'neutral', pulse: false, params: {} };
  const full = row.native_context_label || '';
  const start = row.start_window_label || '';
  const grows = finite(row.start_window) !== null && finite(row.native_context) !== null && row.start_window < row.native_context;
  if (grows && start) return { key: 'fitGrows', tone: 'ok', pulse: false, params: { start, full } };
  if (full) return { key: 'fitFull', tone: 'ok', pulse: false, params: { full } };
  return { key: 'fitYes', tone: 'ok', pulse: false, params: {} };
}

/** The fit of one Hugging Face build (hf_browse.py 87-136). */
export function hubFit(fit) {
  switch (fit) {
    case 'fits-gpu': return { key: 'hubFits', tone: 'ok' };
    case 'needs-ram': return { key: 'hubNeedsRam', tone: 'warn' };
    case 'too-big': return { key: 'hubTooBig', tone: 'danger' };
    default: return { key: 'hubUnknown', tone: 'neutral' };
  }
}

/** Why Hermes recommends a row (catalog.py 304-337) → string key. */
export function recommendedKey(reason) {
  switch (reason) {
    case 'product-default': return 'recDefault';
    case 'best-quality-resident': return 'recBestResident';
    case 'speed-gated-quality': return 'recSpeedGated';
    default: return 'recGeneric';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Rows

/** Split a staged id into a readable name and its build ("Garden-Notes-3B-Q8_0" → Garden Notes 3B, Q8_0). */
export function splitModelId(id) {
  const text = String(id || '').trim();
  const match = text.match(QUANT_RE);
  const quant = match ? match[1] : '';
  const base = match ? text.slice(0, match.index) : text;
  const name = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || text;
  return { name, quant };
}

/** Normalise GET /catalog: rows in server order, the recommended row first. */
export function normaliseCatalog(payload) {
  const list = (Array.isArray(payload?.models) ? payload.models : []).filter((row) => row && row.id);
  const rec = list.filter((row) => row.recommended);
  const rest = list.filter((row) => !row.recommended);
  return [...rec, ...rest];
}

/** Staged models (status.models) that no catalog row claims as its download: sideloads, hub downloads, extra builds. */
export function stagedOnly(catalog, status) {
  const claimed = new Set((catalog || []).map((row) => row.downloaded_model_id).filter(Boolean));
  return (Array.isArray(status?.models) ? status.models : []).filter((m) => m && m.id && !claimed.has(m.id));
}

/** Every staged id (for the "On this Mac" count). */
export function stagedIds(status) {
  return (Array.isArray(status?.models) ? status.models : []).map((m) => m?.id).filter(Boolean);
}

/** Size of a staged model in bytes, or null. */
export function stagedSize(status, id) {
  const hit = (Array.isArray(status?.models) ? status.models : []).find((m) => m?.id === id);
  return hit ? finite(hit.size_bytes) : null;
}

const norm = (text) => String(text || '').toLowerCase();

/** Search over a catalog row or staged model (name, ids, build, description). */
export function matchesSearch(item, query) {
  const q = norm(query).trim();
  if (!q) return true;
  const hay = [item.display_name, item.id, item.description, item.quant, item.model_id, item.downloaded_model_id, item.downloaded_quant]
    .map(norm).join(' ');
  return q.split(/\s+/).every((word) => hay.includes(word));
}

/** The Show filter: 'all' | 'fits' (runs here now) | 'downloaded' (on this Mac). */
export function catalogFilter(row, show) {
  if (show === 'downloaded') return Boolean(row.downloaded);
  if (show === 'fits') return Boolean(row.downloaded) || (row.fits === true && !row.needs_engine);
  return true;
}

export function filterCatalog(rows, { show = 'all', search = '' } = {}) {
  return (rows || []).filter((row) => catalogFilter(row, show) && matchesSearch(row, search));
}

export function filterStaged(models, { show = 'all', search = '' } = {}) {
  return (models || []).filter((m) => (show === 'all' || show === 'fits' || show === 'downloaded') && matchesSearch(m, search));
}

/** What a catalog row's main button does: 'use' | 'download' | 'blocked' (with a reason key) | 'busy'. */
export function rowAction(row, { job = null, engineInstalled = false } = {}) {
  if (job && job.active) return { kind: 'busy' };
  if (row.downloaded) return { kind: 'use', engineMissing: !engineInstalled };
  if (row.needs_engine) return { kind: 'blocked', reason: 'blockedEngine' };
  if (row.fits === false) return { kind: 'blocked', reason: 'blockedMemory' };
  return { kind: job && job.failed ? 'retry' : 'download' };
}

// ---------------------------------------------------------------------------------------------------------------
// Memory (DESIGN §6.16 "Memory budget")

/**
 * The memory panel: total unified memory, what loaded models hold, what is free now, the rest. Fractions are of the
 * total and add up to ≤ 1. Hermes' `vram_usable_bytes` is what a model could take right now.
 */
export function memoryView(hardware, status) {
  const total = finite(hardware?.ram_total_bytes) ?? finite(hardware?.vram_total_bytes);
  if (!total || total <= 0) return null;
  const available = Math.max(0, Math.min(total, finite(hardware?.ram_available_bytes) ?? 0));
  let models = 0;
  for (const [id, state] of Object.entries(status?.loaded_models || {})) {
    if (state !== 'loaded') continue;
    models += stagedSize(status, id) || 0;
  }
  models = Math.min(models, Math.max(0, total - available));
  const other = Math.max(0, total - available - models);
  const usableNow = finite(hardware?.vram_usable_bytes);
  return {
    uma: hardware?.uma !== false,
    total,
    available,
    models,
    other,
    usableNow: usableNow !== null && usableNow >= 0 ? usableNow : null,
    fractions: { models: models / total, other: other / total, free: available / total },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Engine (status → one state for the Engine panel)

/** 'unknown' | 'missing' | 'installing' | 'running' | 'stopped', plus update and tag facts. */
export function engineState(status, views = []) {
  const install = (views || []).find((v) => v.kind === 'runtime-install' && v.active) || null;
  if (install) return { state: 'installing', job: install, tag: status?.configured_tag || status?.tag || '' };
  if (!status) return { state: 'unknown' };
  if (!status.runtime_installed) return { state: 'missing', tag: status.configured_tag || status.tag || '' };
  return {
    state: status.server_running ? 'running' : 'stopped',
    tag: status.tag || '',
    pinned: status.configured_tag || '',
    backend: status.runtime_backend || '',
    update: Boolean(status.update_available) || Boolean(status.configured_tag && status.tag && status.configured_tag !== status.tag),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Hugging Face search (opt-in, outbound; never in the read-only test)

export const HUB_MIN_CHARS = 2;
export const HUB_DEBOUNCE_MS = 350;

export function hubQueryOk(query) {
  return String(query || '').trim().length >= HUB_MIN_CHARS;
}

export function splitRepo(repo) {
  const text = String(repo || '');
  const at = text.indexOf('/');
  return at > 0 ? { org: text.slice(0, at), name: text.slice(at + 1) } : { org: '', name: text };
}

export function normaliseHits(payload) {
  return (Array.isArray(payload?.hits) ? payload.hits : []).filter((hit) => hit && hit.repo).map((hit) => ({
    repo: String(hit.repo),
    downloads: finite(hit.downloads) ?? 0,
    likes: finite(hit.likes) ?? 0,
    updated: hit.updated ? String(hit.updated) : '',
    gated: Boolean(hit.gated) && hit.gated !== 'false',
  }));
}

export function normaliseFiles(payload) {
  return (Array.isArray(payload?.files) ? payload.files : []).filter((f) => f && Array.isArray(f.paths) && f.paths.length).map((f) => ({
    label: String(f.label || f.paths[0]),
    paths: f.paths.map(String),
    total: finite(f.total_bytes),
    fit: String(f.fit || 'unknown'),
  }));
}
