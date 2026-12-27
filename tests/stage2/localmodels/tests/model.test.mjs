// P-localmodels: pure logic tests (node --test). Fit pill mapping, the job view model (percent, rate, ETA, phases),
// polling cadence, settle/vanish detection, row matching, filters, memory, engine state, read-only tiers, hub helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../../../../Capiz/Web/studio/pages/local-models/model.mjs';
import strings from '../../../../Capiz/Web/studio/pages/local-models/strings.mjs';

const GIB = 1024 ** 3;

// Rows shaped like LM 633-678 (the mock's fixtures).
const kestrel = {
  id: 'kestrel-14b', display_name: 'Kestrel 14B', description: 'Steady all-rounder', native_context: 262144, native_context_label: '256K',
  recommended: false, recommended_reason: null, downloaded: true, downloaded_model_id: 'Kestrel-14B-Q6_K', downloaded_quant: 'Q6_K',
  mtp: true, vision: false, needs_engine: false, min_engine: null, fits: true, model_id: 'Kestrel-14B-Q6_K', quant: 'Q6_K',
  quant_validated: true, size_bytes: 12120000000, size_label: '11.3 GB', variant_count: 2, quant_reason: 'Recommended build (Q6_K)',
  start_window: 131072, start_window_label: '128K', spilled: false, fit_summary: 'starts at 128K and grows toward 256K as you use it',
};
const tern = { id: 'tern-4b', display_name: 'Tern 4B', native_context: 131072, native_context_label: '128K', recommended: false, downloaded: false,
  downloaded_model_id: null, needs_engine: false, min_engine: null, fits: true, model_id: 'Tern-4B-Q8_0', quant: 'Q8_0', size_label: '4.0 GB',
  start_window: 131072, start_window_label: '128K', fit_summary: 'runs at its full 128K context' };
const condor = { id: 'condor-70b', display_name: 'Condor 70B', native_context: 131072, native_context_label: '128K', downloaded: false,
  needs_engine: false, fits: false, size_label: '39.6 GB', fit_summary: 'Needs more memory than this machine has', fit_detail: 'even the most compact…' };
const petrel = { id: 'petrel-9b', display_name: 'Petrel 9B', native_context: 1048576, native_context_label: '1024K', downloaded: false,
  needs_engine: true, min_engine: 'b13020', fits: true, start_window: 65536, start_window_label: '64K' };
const osprey = { id: 'osprey-30b-a3b', display_name: 'Osprey 30B-A3B', recommended: true, recommended_reason: 'speed-gated-quality', native_context: 262144,
  native_context_label: '256K', downloaded: false, fits: true, needs_engine: false, start_window: 262144, start_window_label: '256K', model_id: 'Osprey-30B-A3B-UD-Q4_K_XL', quant: 'UD-Q4_K_XL' };

const status = {
  enabled: true, tag: 'b12940', configured_tag: 'b12940', update_available: false, runtime_installed: true, runtime_backend: 'metal',
  server_running: true, active_model_id: 'Kestrel-14B-Q6_K',
  loaded_models: { 'Kestrel-14B-Q6_K': 'loaded' }, loading: {},
  placement: { 'Kestrel-14B-Q6_K': { window: 131072, window_label: '128K', spilled: false, granted_window: 131072, granted_window_label: '128K' } },
  models: [
    { id: 'Garden-Notes-3B-Q8_0', size_bytes: 3410000000, size_label: '3.2 GB' },
    { id: 'Heron-12B-Vision-Q5_K_M', size_bytes: 8730000000, size_label: '8.1 GB' },
    { id: 'Kestrel-14B-Q6_K', size_bytes: 12120000000, size_label: '11.3 GB' },
  ],
};

// ---------- fit pills ----------
test('fit pill: loaded model shows its granted window, pulses, ok tone', () => {
  const pill = m.fitPill(kestrel, status);
  assert.deepEqual(pill, { key: 'fitLoadedWindow', tone: 'ok', pulse: true, params: { window: '128K' } });
});

test('fit pill: loading model shows percent from Hermes (percent first, value as fallback)', () => {
  const st = { ...status, loaded_models: { 'Kestrel-14B-Q6_K': 'loading' }, loading: { 'Kestrel-14B-Q6_K': { stage: 'load', value: 0.4, percent: 40 } } };
  assert.deepEqual(m.fitPill(kestrel, st), { key: 'fitLoadingPct', tone: 'accent', pulse: true, params: { percent: 40 } });
  const st2 = { ...status, loaded_models: {}, loading: { 'Kestrel-14B-Q6_K': { stage: 'load', value: 0.25 } } };
  assert.equal(m.fitPill(kestrel, st2).params.percent, 25);
  const st3 = { ...status, loaded_models: { 'Kestrel-14B-Q6_K': 'loading' }, loading: {} };
  assert.equal(m.fitPill(kestrel, st3).key, 'fitLoading');
});

test('fit pill: downloaded but not resident → On this Mac; server off hides residency', () => {
  const st = { ...status, loaded_models: {}, placement: {} };
  assert.equal(m.fitPill(kestrel, st).key, 'fitOnMac');
  assert.equal(m.fitPill(kestrel, null).key, 'fitOnMac');
});

test('fit pill: not downloaded rows map fits / grows / too big / needs engine / unknown', () => {
  assert.deepEqual(m.fitPill(tern, status), { key: 'fitFull', tone: 'ok', pulse: false, params: { full: '128K' } });
  assert.deepEqual(m.fitPill(condor, status), { key: 'fitTooBig', tone: 'warn', pulse: false, params: {} });
  assert.deepEqual(m.fitPill(petrel, status), { key: 'fitNeedsEngine', tone: 'warn', pulse: false, params: { engine: 'b13020' } });
  const grows = { ...tern, native_context: 262144, native_context_label: '256K', start_window: 65536, start_window_label: '64K' };
  assert.deepEqual(m.fitPill(grows, status), { key: 'fitGrows', tone: 'ok', pulse: false, params: { start: '64K', full: '256K' } });
  assert.equal(m.fitPill({ id: 'x', fits: true }, status).key, 'fitYes');
  assert.equal(m.fitPill({ id: 'x' }, status).key, 'fitUnknown');
  // needs_engine wins over a fitting row
  assert.equal(m.fitPill({ ...tern, needs_engine: true }, status).key, 'fitNeedsEngine');
});

test('fit pill: staged-only models (no catalog row)', () => {
  assert.equal(m.fitPill(null, status, { variantId: 'Garden-Notes-3B-Q8_0' }).key, 'fitOnMac');
  assert.equal(m.fitPill(null, status, { variantId: 'Kestrel-14B-Q6_K' }).key, 'fitLoadedWindow');
  assert.equal(m.fitPill(null, status).key, 'fitUnknown');
});

test('every fit, hub, phase and recommendation key has an English string', () => {
  const keys = ['fitLoaded', 'fitLoadedWindow', 'fitLoading', 'fitLoadingPct', 'fitOnMac', 'fitNeedsEngine', 'fitTooBig', 'fitGrows', 'fitFull', 'fitYes', 'fitUnknown',
    'hubFits', 'hubNeedsRam', 'hubTooBig', 'hubUnknown', 'recDefault', 'recBestResident', 'recSpeedGated', 'recGeneric',
    'progressRateEta', 'progressRate', 'progressBytes', 'progressIndeterminate', 'progressPaused', 'progressPausedNoTotal', 'progressPausing', 'progressFailed',
    ...Object.values(m.PHASE_KEYS)];
  for (const key of keys) assert.ok(typeof strings[key] === 'string' && strings[key].length, `missing string ${key}`);
});

test('hub fit and recommendation keys', () => {
  assert.deepEqual(m.hubFit('fits-gpu'), { key: 'hubFits', tone: 'ok' });
  assert.deepEqual(m.hubFit('needs-ram'), { key: 'hubNeedsRam', tone: 'warn' });
  assert.deepEqual(m.hubFit('too-big'), { key: 'hubTooBig', tone: 'danger' });
  assert.deepEqual(m.hubFit('unknown'), { key: 'hubUnknown', tone: 'neutral' });
  assert.equal(m.recommendedKey('speed-gated-quality'), 'recSpeedGated');
  assert.equal(m.recommendedKey('best-quality-resident'), 'recBestResident');
  assert.equal(m.recommendedKey('product-default'), 'recDefault');
  assert.equal(m.recommendedKey(null), 'recGeneric');
});

// ---------- job view model ----------
const running = { job_id: '3f9a1c2b7d10', kind: 'model-download', target: 'Basalt 32B (Q4_K_M)', model_id: 'basalt-32b', status: 'running',
  phase: 'downloading', detail: 'Downloading Basalt 32B', total_bytes: 19850000000, done_bytes: 8735000000, started_at: 1766220000.5,
  error: null, ranges: {}, bytes_per_sec: 48496640.0, eta_seconds: 229.4, pause_requested: false, can_pause: true, can_resume: false, percent: 44 };

test('job view: running download with rate and ETA from Hermes', () => {
  const v = m.jobView(running);
  assert.equal(v.id, '3f9a1c2b7d10');
  assert.equal(v.percent, 44);
  assert.equal(v.rate, 48496640);
  assert.equal(v.eta, 229);
  assert.equal(v.phaseKey, 'phaseDownloading');
  assert.equal(v.startedAt, 1766220000500);
  assert.ok(v.running && v.active && v.canPause && !v.canResume && v.isDownload && !v.isSetup && v.determinate);
});

test('job view: percent from bytes when Hermes leaves it out; none without a total', () => {
  const v = m.jobView({ ...running, percent: undefined, done_bytes: 5, total_bytes: 20 });
  assert.equal(v.percent, 25);
  const w = m.jobView({ ...running, percent: undefined, total_bytes: null });
  assert.equal(w.percent, null);
  assert.equal(w.determinate, false);
  assert.equal(m.percentOf({ percent: 140 }), 100);
});

test('job view: paused and settled jobs never show a stale rate or ETA', () => {
  const p = m.jobView({ ...running, status: 'paused', can_pause: false, can_resume: true });
  assert.equal(p.rate, null);
  assert.equal(p.eta, null);
  assert.ok(p.paused && p.active && p.canResume && !p.canPause);
  const d = m.jobView({ ...running, status: 'done', phase: 'done', percent: 100 });
  assert.ok(d.finished && !d.active);
  assert.equal(d.rate, null);
  const e = m.jobView({ ...running, status: 'error', error: 'connection reset' });
  assert.ok(e.failed && !e.active);
  assert.equal(e.error, 'connection reset');
});

test('job view: pause requested → pausing, cannot pause again; zero rate is unknown', () => {
  const v = m.jobView({ ...running, pause_requested: true, can_pause: false });
  assert.ok(v.pausing && !v.canPause);
  assert.equal(m.jobView({ ...running, bytes_per_sec: 0 }).rate, null);
  assert.equal(m.jobView({ ...running, eta_seconds: undefined }).eta, null);
});

test('job view: phases of setup jobs map to keys; unknown phases fall back to detail', () => {
  for (const [phase, key] of Object.entries({ starting: 'phaseStarting', 'installing-runtime': 'phaseInstallingRuntime', 'downloading-runtime': 'phaseDownloadingRuntime',
    'unpacking-runtime': 'phaseUnpackingRuntime', 'verifying-runtime': 'phaseVerifyingRuntime', restarting: 'phaseRestarting',
    'starting-server': 'phaseStartingServer', 'setting-default': 'phaseSettingDefault', done: 'phaseDone' })) {
    assert.equal(m.jobView({ job_id: 'a', kind: 'runtime-install', phase }).phaseKey, key);
  }
  const odd = m.jobView({ job_id: 'a', kind: 'quickstart', phase: 'warming-up', detail: 'Warming up' });
  assert.equal(odd.phaseKey, null);
  assert.equal(odd.detail, 'Warming up');
  assert.ok(odd.isSetup);
  assert.equal(m.jobView({ job_id: 'a', kind: 'model-activate' }).isSetup, true);
  assert.equal(m.jobView(null), null);
});

test('progress parts pick the right line for each state', () => {
  const size = (n) => `${n}B`;
  const rate = (n) => `${n}B/s`;
  assert.equal(m.progressParts(m.jobView(running), { size, rate }).key, 'progressRateEta');
  assert.equal(m.progressParts(m.jobView({ ...running, eta_seconds: null }), { size, rate }).key, 'progressRate');
  assert.equal(m.progressParts(m.jobView({ ...running, bytes_per_sec: null, eta_seconds: null }), { size, rate }).key, 'progressBytes');
  assert.equal(m.progressParts(m.jobView({ ...running, total_bytes: null, percent: undefined }), { size, rate }).key, 'progressIndeterminate');
  assert.equal(m.progressParts(m.jobView({ ...running, status: 'paused' }), { size, rate }).key, 'progressPaused');
  assert.equal(m.progressParts(m.jobView({ ...running, pause_requested: true }), { size, rate }).key, 'progressPausing');
  assert.equal(m.progressParts(m.jobView({ ...running, status: 'error' }), { size, rate }).key, 'progressFailed');
  const p = m.progressParts(m.jobView(running), { size, rate });
  assert.deepEqual(p.params, { percent: 44, done: '8735000000B', total: '19850000000B', rate: '48496640B/s', eta: 229 });
});

test('job list: active first (newest first), then finished (newest first)', () => {
  const list = m.normaliseJobs({ jobs: [
    { job_id: 'old-done', kind: 'runtime-install', status: 'done', started_at: 100 },
    { job_id: 'paused', kind: 'model-download', status: 'paused', started_at: 200 },
    { job_id: 'new-err', kind: 'model-download', status: 'error', started_at: 300 },
    { job_id: 'run', kind: 'model-download', status: 'running', started_at: 250 },
    { kind: 'no-id' },
  ] });
  assert.deepEqual(list.map((v) => v.id), ['run', 'paused', 'new-err', 'old-done']);
});

test('poll cadence: 700 ms while running, 3 s while paused, stop otherwise', () => {
  const v = (status) => m.jobView({ job_id: status, status });
  assert.equal(m.jobPollDelay([v('done'), v('running'), v('paused')]), 700);
  assert.equal(m.jobPollDelay([v('done'), v('paused')]), 15000); // integ-fix: paused-only jobs poll slowly (integ-runtime F1)
  assert.equal(m.jobPollDelay([v('done'), v('error')]), 0);
  assert.equal(m.jobPollDelay([]), 0);
});

test('settled jobs: only those seen active or started here; vanished = active then missing', () => {
  const v = (id, status) => m.jobView({ job_id: id, status });
  const prev = [v('a', 'running'), v('b', 'paused'), v('c', 'done'), v('g', 'running')];
  const next = [v('a', 'done'), v('b', 'paused'), v('c', 'done'), v('d', 'error'), v('e', 'done')];
  assert.deepEqual(m.settledJobs(prev, next, new Set(['e'])).map((x) => x.id), ['a', 'e']);
  assert.deepEqual(m.settledJobs([], next).map((x) => x.id), []);
  assert.deepEqual(m.vanishedJobs(prev, next).map((x) => x.id), ['g']);
});

test('job for a model row: active first, newest failure otherwise, hidden by a later success, dismissal or a download', () => {
  const views = m.normaliseJobs({ jobs: [
    { job_id: 'f1', kind: 'model-download', model_id: 'tern-4b', status: 'error', started_at: 10 },
    { job_id: 'f2', kind: 'model-download', model_id: 'tern-4b', status: 'error', started_at: 20 },
    { job_id: 'act', kind: 'model-activate', model_id: 'Kestrel-14B-Q6_K', status: 'running', started_at: 30 },
    { job_id: 'eng', kind: 'runtime-install', status: 'running', started_at: 40 },
    { job_id: 'b', kind: 'model-download', model_id: 'basalt-32b', status: 'paused', started_at: 5 },
  ] });
  assert.equal(m.jobForModel(views, ['tern-4b', 'Tern-4B-Q8_0']).id, 'f2');
  assert.equal(m.jobForModel(views, ['tern-4b'], { dismissed: new Set(['f2']) }).id, 'f1');
  assert.equal(m.jobForModel(views, ['tern-4b'], { downloaded: true }), null);
  assert.equal(m.jobForModel(views, ['kestrel-14b', 'Kestrel-14B-Q6_K'], { downloaded: true }).id, 'act');
  assert.equal(m.jobForModel(views, ['BASALT-32B']).id, 'b');
  assert.equal(m.jobForModel(views, []), null);
  const later = [...views, m.jobView({ job_id: 'ok', kind: 'model-download', model_id: 'tern-4b', status: 'done', started_at: 25 })];
  assert.equal(m.jobForModel(later, ['tern-4b']), null);
});

// ---------- rows, filters, actions ----------
test('catalog order: recommended first, then server order; staged-only = what no row claims', () => {
  const rows = m.normaliseCatalog({ models: [tern, kestrel, osprey, condor, { nope: true }] });
  assert.deepEqual(rows.map((r) => r.id), ['osprey-30b-a3b', 'tern-4b', 'kestrel-14b', 'condor-70b']);
  assert.deepEqual(m.stagedOnly(rows, status).map((s) => s.id), ['Garden-Notes-3B-Q8_0', 'Heron-12B-Vision-Q5_K_M']);
  assert.deepEqual(m.stagedOnly(null, status).length, 3);
  assert.deepEqual(m.stagedIds(null), []);
  assert.equal(m.stagedSize(status, 'Kestrel-14B-Q6_K'), 12120000000);
});

test('filters: show fits / on this Mac and search over names, ids and builds', () => {
  const rows = [tern, kestrel, condor, petrel, osprey];
  assert.deepEqual(m.filterCatalog(rows, { show: 'fits' }).map((r) => r.id), ['tern-4b', 'kestrel-14b', 'osprey-30b-a3b']);
  assert.deepEqual(m.filterCatalog(rows, { show: 'downloaded' }).map((r) => r.id), ['kestrel-14b']);
  assert.deepEqual(m.filterCatalog(rows, { search: 'q6_k' }).map((r) => r.id), ['kestrel-14b']);
  assert.deepEqual(m.filterCatalog(rows, { search: 'condor 70' }).map((r) => r.id), ['condor-70b']);
  assert.equal(m.filterCatalog(rows, { search: '' }).length, 5);
});

test('row action: busy, use (engine noted), blocked by engine or memory, download / retry', () => {
  const active = m.jobView({ job_id: 'x', status: 'running' });
  const failed = m.jobView({ job_id: 'y', status: 'error' });
  assert.deepEqual(m.rowAction(tern, { job: active }), { kind: 'busy' });
  assert.deepEqual(m.rowAction(kestrel, { engineInstalled: true }), { kind: 'use', engineMissing: false });
  assert.deepEqual(m.rowAction(kestrel, {}), { kind: 'use', engineMissing: true });
  assert.deepEqual(m.rowAction(petrel), { kind: 'blocked', reason: 'blockedEngine' });
  assert.deepEqual(m.rowAction(condor), { kind: 'blocked', reason: 'blockedMemory' });
  assert.deepEqual(m.rowAction(tern), { kind: 'download' });
  assert.deepEqual(m.rowAction(tern, { job: failed }), { kind: 'retry' });
});

test('staged ids split into a readable name and build', () => {
  assert.deepEqual(m.splitModelId('Garden-Notes-3B-Q8_0'), { name: 'Garden Notes 3B', quant: 'Q8_0' });
  assert.deepEqual(m.splitModelId('Kestrel-14B-Abliterated-Q4_K_M'), { name: 'Kestrel 14B Abliterated', quant: 'Q4_K_M' });
  assert.deepEqual(m.splitModelId('Lark-1B-F16'), { name: 'Lark 1B', quant: 'F16' });
  assert.deepEqual(m.splitModelId('Osprey-30B-A3B-UD-Q4_K_XL'), { name: 'Osprey 30B A3B', quant: 'UD-Q4_K_XL' });
  assert.deepEqual(m.splitModelId('my_model'), { name: 'my model', quant: '' });
});

// ---------- numbers ----------
test('sizes use binary units like Hermes labels; rates; ms', () => {
  assert.equal(m.sizeText(12120000000), '11.3 GB');
  assert.equal(m.sizeText(32 * GIB), '32.0 GB');
  assert.equal(m.sizeText(639000000), '609 MB');
  assert.equal(m.sizeText(41943040), '40.0 MB');
  assert.equal(m.sizeText(2048), '2 KB');
  assert.equal(m.sizeText(-1), '');
  assert.equal(m.sizeText(null), '');
  assert.equal(m.rateText(48496640), '46.3 MB/s');
  assert.equal(m.rateText(0), null);
  assert.equal(m.toMs(1766220000.5), 1766220000500);
  assert.equal(m.toMs(1766220000500), 1766220000500);
  assert.equal(m.toMs(null), null);
});

// ---------- memory and engine ----------
test('memory view: loaded models, everything else and free add up to the total', () => {
  const hw = { uma: true, vram_total_bytes: 32 * GIB, vram_usable_bytes: 7_826_000_000, ram_total_bytes: 32 * GIB, ram_available_bytes: 9_784_333_619 };
  const mem = m.memoryView(hw, status);
  assert.equal(mem.total, 32 * GIB);
  assert.equal(mem.models, 12120000000);
  assert.equal(mem.available, 9_784_333_619);
  assert.equal(mem.other, 32 * GIB - 9_784_333_619 - 12120000000);
  assert.equal(mem.usableNow, 7_826_000_000);
  const sum = mem.fractions.models + mem.fractions.other + mem.fractions.free;
  assert.ok(Math.abs(sum - 1) < 1e-9);
  assert.equal(m.memoryView({ ram_total_bytes: 0 }, status), null);
  assert.equal(m.memoryView(null, status), null);
  // models never exceed what isn't free
  const tight = m.memoryView({ ram_total_bytes: 16 * GIB, ram_available_bytes: 15 * GIB }, status);
  assert.equal(tight.models, GIB);
  assert.equal(tight.other, 0);
});

test('engine state: unknown / missing / installing / running / stopped / update', () => {
  assert.equal(m.engineState(null).state, 'unknown');
  assert.deepEqual(m.engineState({ runtime_installed: false, configured_tag: 'b12940', tag: 'b12940' }), { state: 'missing', tag: 'b12940' });
  const run = m.engineState(status);
  assert.equal(run.state, 'running');
  assert.equal(run.update, false);
  assert.equal(m.engineState({ ...status, server_running: false }).state, 'stopped');
  assert.equal(m.engineState({ ...status, tag: 'b12862', update_available: true }).update, true);
  assert.equal(m.engineState({ ...status, tag: 'b12862', update_available: false }).update, true, 'an older tag than the pin also counts');
  const views = [m.jobView({ job_id: 'i', kind: 'runtime-install', status: 'running', phase: 'downloading-runtime', total_bytes: 10, done_bytes: 5 })];
  const inst = m.engineState({ runtime_installed: false, configured_tag: 'b12940' }, views);
  assert.equal(inst.state, 'installing');
  assert.equal(inst.job.percent, 50);
});

// ---------- read-only tiers and hub ----------
test('read-only tiers: catalog needs B1, model.options B2, search never, writes never', () => {
  assert.equal(m.tierAllows(false, null, 'never'), true);
  assert.equal(m.tierAllows(true, 'A', 'A'), true);
  assert.equal(m.tierAllows(true, 'A', 'B1'), false);
  assert.equal(m.tierAllows(true, 'B1', 'B1'), true);
  assert.equal(m.tierAllows(true, 'B1', 'B2'), false);
  assert.equal(m.tierAllows(true, 'B2', 'B2'), true);
  assert.equal(m.tierAllows(true, 'B2', 'never'), false);
  assert.equal(m.tierAllows(true, 'B2', 'write'), false);
  assert.equal(m.HOSTS.catalog, 'raw.githubusercontent.com');
  assert.equal(m.HOSTS.models, 'huggingface.co');
});

test('hub helpers: 2+ characters, repo split, hits and files normalised', () => {
  assert.equal(m.hubQueryOk(' k '), false);
  assert.equal(m.hubQueryOk('ke'), true);
  assert.equal(m.HUB_DEBOUNCE_MS, 350);
  assert.deepEqual(m.splitRepo('mockhub/Tern-4B-GGUF'), { org: 'mockhub', name: 'Tern-4B-GGUF' });
  assert.deepEqual(m.splitRepo('solo'), { org: '', name: 'solo' });
  const hits = m.normaliseHits({ hits: [{ repo: 'a/b', downloads: 5, likes: 2, updated: '2026-11-28T09:14:00.000Z', gated: false }, { repo: 'c/d', gated: true }, { nope: 1 }] });
  assert.equal(hits.length, 2);
  assert.equal(hits[1].gated, true);
  assert.equal(hits[1].downloads, 0);
  const files = m.normaliseFiles({ files: [{ label: 'Q4_K_M', paths: ['x.gguf'], total_bytes: 10, fit: 'fits-gpu' }, { label: 'none', paths: [] }] });
  assert.deepEqual(files, [{ label: 'Q4_K_M', paths: ['x.gguf'], total: 10, fit: 'fits-gpu' }]);
});

test('ETA rounding and hub job targets', () => {
  assert.equal(m.roundEta(45.4), 45);
  assert.equal(m.roundEta(0.2), 1);
  assert.equal(m.roundEta(1064), 1080);
  assert.equal(m.roundEta(4520), 4500);
  assert.equal(m.roundEta(null), null);
  assert.deepEqual(m.splitTarget('Wren-7B-Instruct-Q4_K_M (from fieldlab/Wren-7B-Instruct-GGUF)'), { model: 'Wren-7B-Instruct-Q4_K_M', repo: 'fieldlab/Wren-7B-Instruct-GGUF' });
  assert.deepEqual(m.splitTarget('Basalt 32B (Q4_K_M)'), { model: 'Basalt 32B (Q4_K_M)', repo: '' });
});

test('row progress strings exist for every compact form', () => {
  for (const key of ['progressRowRateEta', 'progressRowRate', 'progressRowBytes', 'progressRowPaused', 'etaShort', 'etaLeft', 'fromRepo', 'hubResults', 'hubBuilds', 'emptyNoEngineTextPlain']) {
    assert.ok(typeof strings[key] === 'string' && strings[key], `missing ${key}`);
  }
  assert.equal(typeof strings.hubParts, 'object');
  assert.equal(typeof strings.activityChip, 'object');
});
