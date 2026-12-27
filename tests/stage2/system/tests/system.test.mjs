// P-system logic tests (node --test). Pure modules only: model.mjs (day filling, null totals, actions, logs, overview
// view models, backups) and charts.mjs (geometry). BUILD-PLAN §7 P-system: "day filling, null totals, chart
// geometry; log header cutting; action outcome mapping".
import test from 'node:test';
import assert from 'node:assert/strict';

const R = decodeURIComponent(new URL('../../../../Capiz/Web/studio/pages/system', import.meta.url).pathname);
const m = await import(`${R}/model.mjs`);
const c = await import(`${R}/charts.mjs`);
const strings = (await import(`${R}/strings.mjs`)).default;

const NOW = new Date(2026, 11, 20, 10, 30); // Sun 20 Dec 2026, local time

// ---------------------------------------------------------------------------------------------------------------
// Day filling

test('fillDays fills missing days for the period, ending today', () => {
  const slots = m.fillDays([{ day: '2026-12-18', input_tokens: 100, output_tokens: 20, estimated_cost: 0.5, sessions: 2, api_calls: 7 }], 7, NOW);
  assert.equal(slots.length, 7);
  assert.equal(slots[0].day, '2026-12-14');
  assert.equal(slots[6].day, '2026-12-20');
  const filled = slots.find((s) => s.day === '2026-12-18');
  assert.deepEqual([filled.input, filled.output, filled.cost, filled.sessions, filled.apiCalls, filled.empty], [100, 20, 0.5, 2, 7, false]);
  assert.equal(slots.filter((s) => s.empty).length, 6);
  for (const s of slots.filter((x) => x.empty)) assert.deepEqual([s.input, s.output, s.cost], [0, 0, 0]);
});

test('fillDays keeps a row from one day before the window (Hermes uses now − N × 24 h)', () => {
  const slots = m.fillDays([{ day: '2026-12-13', input_tokens: 5 }, { day: '2026-12-20', input_tokens: 1 }], 7, NOW);
  assert.equal(slots[0].day, '2026-12-13');
  assert.equal(slots.length, 8);
  assert.equal(slots[0].input, 5);
});

test('fillDays ignores rows far outside the window and bad days, merges duplicate days, reads nulls as 0', () => {
  const slots = m.fillDays([
    { day: '2026-10-01', input_tokens: 999 },
    { day: 'nope', input_tokens: 1 },
    { day: '2026-12-19', input_tokens: null, output_tokens: undefined, estimated_cost: 'x' },
    { day: '2026-12-19', input_tokens: 3 },
  ], 7, NOW);
  assert.equal(slots.length, 7);
  assert.ok(!slots.some((s) => s.day === '2026-10-01'));
  const d = slots.find((s) => s.day === '2026-12-19');
  assert.equal(d.input, 3);
  assert.equal(d.output, 0);
  assert.equal(d.cost, 0);
  assert.ok(slots.every((s) => Number.isFinite(s.input) && Number.isFinite(s.output) && Number.isFinite(s.cost)));
});

test('fillDays: 30 and 90 day periods, empty daily, month and year boundaries', () => {
  assert.equal(m.fillDays([], 30, NOW).length, 30);
  assert.equal(m.fillDays(null, 90, NOW).length, 90);
  const jan = m.fillDays([], 7, new Date(2027, 0, 2, 9));
  assert.deepEqual(jan.map((s) => s.day), ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  // DST change (spring forward in the US, 14 Mar 2027): still one slot per calendar day.
  const dst = m.fillDays([], 5, new Date(2027, 2, 16, 12));
  assert.deepEqual(dst.map((s) => s.day), ['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16']);
});

test('normalisePeriod accepts 7/30/90 only', () => {
  assert.equal(m.normalisePeriod(7), 7);
  assert.equal(m.normalisePeriod('90'), 90);
  assert.equal(m.normalisePeriod(14), 30);
  assert.equal(m.normalisePeriod(undefined), 30);
});

// ---------------------------------------------------------------------------------------------------------------
// Null totals

test('usageTotals reads the null sums of an empty window as 0 and flags it empty', () => {
  const empty = m.usageTotals({ daily: [], totals: { total_input: null, total_output: null, total_cache_read: null, total_reasoning: null, total_estimated_cost: 0, total_actual_cost: 0, total_sessions: 0, total_api_calls: null } });
  assert.deepEqual(empty, { sessions: 0, apiCalls: 0, input: 0, output: 0, cacheRead: 0, reasoning: 0, cost: 0, actualCost: 0, empty: true });
  assert.equal(m.usageTotals(null).empty, true);
  assert.equal(m.usageTotals({}).input, 0);
  const full = m.usageTotals({ daily: [{ day: '2026-12-20' }], totals: { total_input: 10, total_output: 2, total_sessions: 1, total_api_calls: 3, total_estimated_cost: 0.25 } });
  assert.equal(full.empty, false);
  assert.equal(full.input, 10);
  assert.equal(full.cost, 0.25);
});

test('modelRows / taskRows / topLists sort by tokens and tolerate missing fields', () => {
  const rows = m.modelRows({ models: [
    { model: 'small', provider: 'custom', input_tokens: 5, output_tokens: 1, capabilities: {} },
    { model: 'big', provider: 'anthropic', input_tokens: 50, output_tokens: 10, capabilities: { context_window: 200000, supports_tools: true, supports_vision: false, supports_reasoning: true } },
    { model: '', input_tokens: 9 },
  ] }, null);
  assert.deepEqual(rows.map((r) => r.model), ['big', 'small']);
  assert.equal(rows[0].contextWindow, 200000);
  assert.equal(rows[0].tools, true);
  assert.equal(rows[0].vision, false);
  assert.equal(rows[1].contextWindow, null);
  // Falls back to usage.by_model when /models failed.
  assert.deepEqual(m.modelRows(null, { by_model: [{ model: 'x', input_tokens: null, output_tokens: 3 }] }).map((r) => [r.model, r.tokens]), [['x', 3]]);
  assert.deepEqual(m.taskRows({ by_task: [{ task: 'a', input_tokens: 1 }, { task: 'compression', input_tokens: 9, output_tokens: 1, models: ['m'] }] }).map((r) => r.task), ['compression', 'a']);
  const top = m.topLists({ skills: { top_skills: [{ skill: 's1', total_count: 2 }, { skill: 's2', total_count: 5 }] }, tools: [{ tool: 'web', count: 3, percentage: 30 }] });
  assert.deepEqual(top.skills.map((s) => s.name), ['s2', 's1']);
  assert.equal(top.tools[0].share, 0.3);
  assert.deepEqual(m.topLists(null), { skills: [], tools: [] });
});

test('every known background task and the tidy fallback have labels', () => {
  for (const key of Object.values(m.TASK_KEYS)) assert.ok(strings[key], `missing string ${key}`);
  assert.equal(m.tidyName('web_extract'), 'Web extract');
  assert.equal(m.tidyName(''), '');
});

// ---------------------------------------------------------------------------------------------------------------
// Chart geometry

test('niceMax and ticks', () => {
  assert.equal(c.niceMax(0), 1);
  assert.equal(c.niceMax(-5), 1);
  assert.equal(c.niceMax(1), 1);
  assert.equal(c.niceMax(123), 200);
  assert.equal(c.niceMax(240000), 250000);
  assert.equal(c.niceMax(0.42), 0.5);
  assert.equal(c.niceMax(7.1), 10);
  assert.deepEqual(c.ticks(200, 4), [0, 50, 100, 150, 200]);
  assert.deepEqual(c.ticks(0, 2), [0, 0.5, 1]);
});

test('labelIndexes keeps the first and last label and at most maxLabels', () => {
  assert.deepEqual(c.labelIndexes(5, 8), [0, 1, 2, 3, 4]);
  for (const n of [7, 30, 90, 91]) {
    const idx = c.labelIndexes(n, 8);
    assert.equal(idx[0], 0);
    assert.equal(idx[idx.length - 1], n - 1);
    assert.ok(idx.length <= 8, `${n}: ${idx.length}`);
    assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  }
  assert.deepEqual(c.labelIndexes(0), []);
});

test('barGeometry stacks input under output, scales to the nice max and leaves zero days empty', () => {
  const slots = m.fillDays([{ day: '2026-12-19', input_tokens: 150, output_tokens: 50 }, { day: '2026-12-20', input_tokens: 100, output_tokens: 0 }], 4, NOW);
  const g = c.barGeometry(slots, { width: 400, height: 200, padLeft: 0, padRight: 0, padTop: 0, padBottom: 0, gap: 0.5 });
  assert.equal(g.max, 200);
  assert.equal(g.bars.length, 4);
  assert.deepEqual(g.bars[0].segments, []);
  const b = g.bars[2]; // 19 Dec: 150 + 50
  assert.deepEqual(b.segments.map((s) => s.kind), ['input', 'output']);
  assert.equal(b.segments[0].h, 150);           // 150 / 200 × 200 px
  assert.equal(b.segments[0].y, 50);
  assert.equal(b.segments[1].h, 50);
  assert.equal(b.segments[1].y, 0);             // the stack reaches the top
  assert.equal(b.w, 50);                         // 100 px slot × (1 − 0.5)
  assert.equal(b.x, 225);                        // slot 2 starts at 200, centred
  assert.deepEqual(g.bars[3].segments.map((s) => s.kind), ['input']);
  assert.equal(g.ticks[0].y, 200);
  assert.equal(g.ticks[g.ticks.length - 1].y, 0);
  assert.equal(g.labels[0].day, slots[0].day);
  assert.equal(g.labels[g.labels.length - 1].day, '2026-12-20');
});

test('barGeometry cost mode, a minimum visible height, and all-zero data', () => {
  const slots = [{ day: 'a', cost: 0.001 }, { day: 'b', cost: 1 }];
  const g = c.barGeometry(slots, { width: 100, height: 100, mode: 'cost', padLeft: 0, padRight: 0, padTop: 0, padBottom: 0 });
  assert.equal(g.max, 1);
  assert.deepEqual(g.bars[1].segments.map((s) => s.kind), ['cost']);
  assert.ok(g.bars[0].segments[0].h >= 1.5, 'tiny values stay visible');
  const zero = c.barGeometry(m.fillDays([], 7, NOW), { width: 100, height: 50 });
  assert.equal(zero.max, 1);
  assert.ok(zero.bars.every((bar) => bar.segments.length === 0));
  assert.ok(zero.bars.every((bar) => Number.isFinite(bar.x) && Number.isFinite(bar.w)));
});

// ---------------------------------------------------------------------------------------------------------------
// Log header cutting and action outcome mapping

test('actionState cuts at the last "=== <name> started" header and reads its time', () => {
  const payload = { name: 'doctor', running: false, exit_code: 0, pid: 42, lines: ['old line', '', '=== doctor started 2026-12-19 08:00:00 ===', 'older run', '', '=== doctor started 2026-12-20 10:00:05 abc123 ===', '✓ ok', 'done'] };
  const s = m.actionState(payload, 'doctor');
  assert.equal(s.state, 'passed');
  assert.deepEqual(s.lines, ['✓ ok', 'done']);
  assert.equal(s.startedAt, new Date(2026, 11, 20, 10, 0, 5).getTime());
  assert.equal(s.pid, 42);
});

test('actionState: running, never, unknown after a restart, issues, busy and failed', () => {
  assert.equal(m.actionState({ running: true, exit_code: null, pid: 7, lines: ['=== backup started 2026-12-20 10:00:00 ===', 'copying'] }, 'backup').state, 'running');
  assert.equal(m.actionState({ running: false, exit_code: null, pid: null, lines: [] }, 'doctor').state, 'never');
  const unknown = m.actionState({ running: false, exit_code: null, pid: null, lines: ['=== doctor started 2026-12-20 09:00:00 ===', 'x'] }, 'doctor');
  assert.equal(unknown.state, 'unknown');
  assert.deepEqual(unknown.lines, ['x']);
  assert.equal(m.actionState({ running: false, exit_code: 1, lines: [] }, 'doctor').state, 'issues');
  assert.equal(m.actionState({ running: false, exit_code: 1, lines: [] }, 'security-audit').state, 'issues');
  assert.equal(m.actionState({ running: false, exit_code: 2, lines: [] }, 'backup').state, 'busy');
  assert.equal(m.actionState({ running: false, exit_code: 1, lines: [] }, 'backup').state, 'failed');
  assert.equal(m.actionState({ running: false, exit_code: 3, lines: [] }, 'doctor').state, 'failed');
  // The header of another action does not cut this one's lines.
  assert.deepEqual(m.actionState({ running: false, exit_code: 0, lines: ['=== backup started 2026-12-20 10:00:00 ===', 'a'] }, 'doctor').lines, ['=== backup started 2026-12-20 10:00:00 ===', 'a']);
});

test('outcomeState maps poll results (ok, failed, gone, timeout, unknown)', () => {
  assert.equal(m.outcomeState('doctor', 'ok', 0), 'passed');
  assert.equal(m.outcomeState('doctor', 'failed', 1), 'issues');
  assert.equal(m.outcomeState('checkpoints-prune', 'failed', 1), 'failed');
  assert.equal(m.outcomeState('backup', 'failed', 2), 'busy');
  assert.equal(m.outcomeState('doctor', 'gone', null), 'failed');
  assert.equal(m.outcomeState('doctor', 'timeout', null), 'timeout');
  assert.equal(m.outcomeState('doctor', 'unknown', null), 'unknown');
});

test('outcomeKey names an existing string for every action × state', () => {
  for (const name of ['doctor', 'security-audit', 'backup', 'checkpoints-prune', 'something-else']) {
    for (const state of ['running', 'passed', 'issues', 'failed', 'busy', 'unknown', 'never', 'timeout']) {
      const key = m.outcomeKey(name, state);
      assert.ok(strings[key], `${name}/${state} → ${key}`);
    }
  }
});

test('headerTime, lastLine, failureSummary and backupPathFromLines', () => {
  assert.equal(m.headerTime('=== backup started 2026-01-02 03:04:05 ==='), new Date(2026, 0, 2, 3, 4, 5).getTime());
  assert.equal(m.headerTime('nothing'), null);
  assert.equal(m.lastLine(['a', ' b ', '', '=== doctor started 2026-12-20 10:00:00 ===']), 'b');
  assert.equal(m.lastLine([]), '');
  assert.equal(m.failureSummary(['◆ x', '  Found 2 issue(s) to address:', ' ', '  1. first', '  2. second', '  3. third', ' ', '  Tip: y']), 'Found 2 issue(s) to address. 1. first 2. second');
  assert.equal(m.failureSummary(['Found 212 component(s): venv 188', 'Found 4 known vulnerability finding(s) across 212 component(s):', '  CRITICAL x']), 'Found 4 known vulnerability finding(s) across 212 component(s).');
  assert.equal(m.failureSummary(['step', 'Error: disk full']), 'Error: disk full');
  assert.equal(m.backupPathFromLines(['Backup complete: /h/backups/hermes-backup-1.zip', 'Restore with: hermes import hermes-backup-1.zip']), '/h/backups/hermes-backup-1.zip');
  assert.equal(m.backupPathFromLines(['no']), '');
});

// ---------------------------------------------------------------------------------------------------------------
// Logs

test('logsQuery clamps lines, upper-cases the level, drops defaults, uses `search` (not `q`)', () => {
  assert.deepEqual(m.logsQuery({}), { file: 'agent', lines: 200 });
  assert.deepEqual(m.logsQuery({ file: 'errors', lines: 0, level: 'warning', component: 'Tools', search: '  browser ' }), { file: 'errors', lines: 1, level: 'WARNING', component: 'tools', search: 'browser' });
  assert.equal(m.logsQuery({ lines: 5000 }).lines, 500);
  assert.equal(m.clampLines('abc'), 1);
  assert.ok(!('q' in m.logsQuery({ search: 'x' })));
});

test('logLines strips trailing newlines; logFilesFor hides the Desktop log for other agents; logsRefusal', () => {
  assert.deepEqual(m.logLines({ lines: ['a\n', 'b\r\n', 'c'] }), ['a', 'b', 'c']);
  assert.deepEqual(m.logLines(null), []);
  assert.ok(m.logFilesFor('default', 'default').includes('desktop'));
  assert.ok(!m.logFilesFor('bumble', 'default').includes('desktop'));
  assert.equal(m.logsRefusal({ message: 'Unknown log file: nope' }), 'file');
  assert.equal(m.logsRefusal({ message: 'short', fullMessage: 'Unknown component: x. Available: all, gateway' }), 'component');
  assert.equal(m.logsRefusal({ message: 'boom' }), null);
});

// ---------------------------------------------------------------------------------------------------------------
// Overview view models

const STATUS = {
  version: '1.0.7', gateway_running: true, gateway_state: 'running', overall: 'ok', gateway_heartbeat_stale_s: null,
  gateway_shared_with: ['default', 'bumble'], active_agents: 0, gateway_busy: false,
  gateway_platforms: { telegram: { state: 'retrying', retrying_since: '2026-12-20T09:00:00Z' }, api_server: { state: 'connected' }, slack: { state: 'disabled' }, wx: { state: 'fatal', error_code: 'auth_failed', error_message: 'Token rejected\nmore' } },
  components: { platforms: { status: 'degraded', configured: 3, connected: 1 }, gateway: { status: 'ok' }, storage: { status: 'ok' }, dashboard: { status: 'ok', recent_unhandled_errors: 0 } },
  memory: { boot_id: 'b1', pressure: 'ok' }, disk: { pressure: 'elevated', used_percent: 91, free_mb: 3500 },
};

test('gatewayState covers running, stale, degraded, draining, stopped, startup_failed and native fallbacks', () => {
  assert.equal(m.gatewayState(STATUS).key, 'running');
  assert.equal(m.gatewayState({ ...STATUS, gateway_heartbeat_stale_s: 120 }).key, 'stale');
  assert.equal(m.gatewayState({ ...STATUS, overall: 'degraded' }).key, 'degraded');
  assert.equal(m.gatewayState({ ...STATUS, gateway_state: 'draining' }).key, 'restarting');
  assert.equal(m.gatewayState({ ...STATUS, gateway_running: false, gateway_state: 'stopped' }).key, 'stopped');
  assert.equal(m.gatewayState({ ...STATUS, gateway_running: false, gateway_state: 'startup_failed' }).key, 'failed');
  assert.equal(m.gatewayState(STATUS, null, { restarting: true }).key, 'restarting');
  assert.equal(m.gatewayState(null, { state: 'ready' }).key, 'unreachable');
  assert.equal(m.gatewayState(null, { state: 'stopped' }).key, 'stopped');
  assert.equal(m.gatewayState(null, null).key, 'unknown');
  for (const key of ['running', 'stale', 'degraded', 'restarting', 'starting', 'failed', 'stopped', 'unreachable', 'unknown']) assert.ok(strings[`state_${key}`], key);
});

test('needsAttention (System badge): native down, stopped, stale or degraded → dot', () => {
  assert.equal(m.needsAttention({ state: 'ready' }, [STATUS]), false);
  assert.equal(m.needsAttention({ state: 'stopped' }, []), true);
  assert.equal(m.needsAttention({ state: 'ready' }, [STATUS, { ...STATUS, overall: 'degraded' }]), true);
  assert.equal(m.needsAttention(null, [{ ...STATUS, gateway_heartbeat_stale_s: 90 }]), true);
  assert.equal(m.needsAttention(null, [{ ...STATUS, gateway_running: false, gateway_state: 'stopped' }]), true);
  assert.equal(m.needsAttention(null, []), false);
});

test('uptimeSeconds from native startTime (epoch s or ISO) or the process create_time', () => {
  const now = Date.UTC(2026, 11, 20, 12, 0, 0);
  assert.equal(m.uptimeSeconds({ native: { startTime: now / 1000 - 3600 }, now }), 3600);
  assert.equal(m.uptimeSeconds({ native: { startTime: new Date(now - 90_000).toISOString() }, now }), 90);
  assert.equal(m.uptimeSeconds({ stats: { process: { create_time: now / 1000 - 10 } }, now }), 10);
  assert.equal(m.uptimeSeconds({ native: { startTime: now / 1000 + 3600 }, now }), null);
  assert.equal(m.uptimeSeconds({}), null);
});

test('platformRows / healthRows / machineView', () => {
  const rows = m.platformRows(STATUS);
  assert.deepEqual(rows.map((r) => r.id), ['api_server', 'telegram', 'wx']);
  assert.deepEqual(rows.map((r) => r.tone), ['ok', 'warn', 'danger']);
  assert.equal(rows[2].errorMessage, 'Token rejected\nmore');
  assert.equal(m.platformName('api_server'), 'API server');
  assert.equal(m.platformName('home_assistant'), 'Home Assistant');
  assert.equal(m.platformName('my_bot'), 'My bot');
  const health = m.healthRows(STATUS);
  assert.deepEqual(health.map((r) => r.id), ['gateway', 'dashboard', 'storage', 'platforms']);
  assert.equal(health[3].tone, 'warn');
  assert.equal(health[3].connected, 1);
  const mac = m.machineView({ platform: 'macOS-27.2-arm64-arm-64bit', arch: 'arm64', cpu_count: 12, cpu_percent: 7.5, memory: { percent: 54.7, total: 1 }, disk: { percent: 59.8, free: 4e11 }, process: { rss: 851443712 }, psutil: true }, STATUS);
  assert.equal(mac.macos, '27.2');
  assert.equal(mac.appleSilicon, true);
  assert.equal(mac.cpu, 7.5);
  assert.equal(mac.diskTone, 'warn');
  const basic = m.machineView({ psutil: false, cpu_count: 8 }, STATUS);
  assert.equal(basic.detailed, false);
  assert.equal(basic.cpu, null);
  assert.equal(basic.diskPercent, 91);
  assert.equal(basic.diskFree, 3.5e9);
});

test('restartPlan lists agents, chat apps (not disabled ones), busy count and the boot id', () => {
  const plan = m.restartPlan({ ...STATUS, active_agents: 2 }, ['x']);
  assert.deepEqual(plan.agents, ['default', 'bumble']);
  assert.deepEqual(plan.chatApps, ['api_server', 'telegram', 'wx']);
  assert.equal(plan.busy, 2);
  assert.equal(plan.bootId, 'b1');
  assert.equal(m.restartPlan({ ...STATUS, active_agents: 0, gateway_busy: true }).busy, 1);
  const none = m.restartPlan(null, ['default']);
  assert.equal(none.ok, false);
  assert.deepEqual(none.agents, ['default']);
  assert.equal(none.busy, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// Backups

test('mergeBackups: native listing + Capiz record, newest first, one row per path', () => {
  const merged = m.mergeBackups(
    [{ name: 'hermes-backup-b.zip', path: '/h/backups/hermes-backup-b.zip', size: 10, modified: 2000 }],
    [{ path: '/h/backups/hermes-backup-b.zip', created: 1 }, { path: '/elsewhere/hermes-backup-c.zip', created: 3000 }],
  );
  assert.deepEqual(merged.map((r) => [r.name, r.listed]), [['hermes-backup-c.zip', false], ['hermes-backup-b.zip', true]]);
  assert.equal(merged[1].size, 10);
  assert.equal(merged[0].size, null);
  assert.deepEqual(m.mergeBackups(null, null), []);
});

test('recordBackup keeps at most 20, newest first, no duplicates', () => {
  let rec = [];
  for (let i = 0; i < 25; i += 1) rec = m.recordBackup(rec, { path: `/b/${i}.zip`, created: i });
  assert.equal(rec.length, 20);
  assert.equal(rec[0].path, '/b/24.zip');
  rec = m.recordBackup(rec, { path: '/b/10.zip', created: 99 });
  assert.equal(rec[0].path, '/b/10.zip');
  assert.equal(rec.filter((r) => r.path === '/b/10.zip').length, 1);
});

test('restoreCommand quotes paths with spaces (restore stays in the CLI)', () => {
  assert.equal(m.restoreCommand(''), 'hermes import <backup file>');
  assert.equal(m.restoreCommand('/Users/me/.hermes/backups/hermes-backup-1.zip'), 'hermes import /Users/me/.hermes/backups/hermes-backup-1.zip');
  assert.equal(m.restoreCommand('/Users/me/My project/b.zip'), "hermes import '/Users/me/My project/b.zip'");
  assert.equal(m.restoreCommand("/tmp/it's.zip"), "hermes import '/tmp/it'\\''s.zip'");
});

test('n0 / numOrNull never give NaN', () => {
  assert.equal(m.n0(null), 0);
  assert.equal(m.n0('x'), 0);
  assert.equal(m.n0('5'), 5);
  assert.equal(m.numOrNull(''), null);
  assert.equal(m.numOrNull(0), 0);
});
