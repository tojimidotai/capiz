// P-routines: the routine model (Web/studio/pages/routines/store.mjs, words.mjs, editor.mjs diffUpdates).
// Merge by id preferring default, attention rules (failed, delivery, overdue > 15 min, running never), groups, the
// badge count, run outcome chips, delivery tokens, server-error → field mapping, row words.
// Run: node --test tests/stage2/routines/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/routines/store.mjs', WEB).href);
const w = await import(new URL('studio/pages/routines/words.mjs', WEB).href);
const { diffUpdates } = await import(new URL('studio/pages/routines/editor.mjs', WEB).href);
const { normaliseBlueprints, templateMatches, categoryLabel } = await import(new URL('studio/pages/routines/templates.mjs', WEB).href);
const STRINGS = (await import(new URL('studio/pages/routines/strings.mjs', WEB).href)).default;
const { pageStrings } = await import(new URL('studio/i18n.mjs', WEB).href);
const t = pageStrings('routines', STRINGS);
const FIXTURE = JSON.parse(readFileSync(new URL('./fixture-mock.json', import.meta.url), 'utf8'));

const NOW = Date.parse('2026-12-20T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const job = (over = {}, profile = 'default') => m.normaliseJob({ id: 'j1', name: 'Job', state: 'scheduled', enabled: true, schedule: { kind: 'cron', expr: '0 8 * * *' }, deliver: 'local', next_run_at: iso(NOW + 3600_000), ...over }, profile);

test('merging the per-agent lists keeps one row per id, the default agent’s copy winning in either order', () => {
  const a = { id: 'shared', name: 'Default copy', profile: 'default', is_default_profile: true };
  const b = { id: 'shared', name: 'Bumble copy', profile: 'bumble', is_default_profile: false };
  const solo = { id: 'solo', name: 'Only bumble', profile: 'bumble' };
  for (const order of [[{ profile: 'default', rows: [a] }, { profile: 'bumble', rows: [b, solo] }], [{ profile: 'bumble', rows: [b, solo] }, { profile: 'default', rows: [a] }]]) {
    const merged = m.mergeProfiles(order);
    const shared = merged.jobs.filter((row) => row.id === 'shared');
    assert.equal(shared.length, 1);
    assert.equal(shared[0].name, 'Default copy');
    assert.equal(shared[0].profile, 'default');
    assert.ok(merged.jobs.some((row) => row.id === 'solo'));
    assert.equal(merged.byProfile.bumble.length, 2, 'the per-agent view still has the bumble copy');
  }
});

test('rows without a real id are kept as they are and cannot be acted on', () => {
  const merged = m.mergeProfiles([
    { profile: 'default', rows: [{ id: 'unknown', name: 'Legacy A' }] },
    { profile: 'bumble', rows: [{ id: 'unknown', name: 'Legacy B' }, { name: 'No id at all' }] },
  ]);
  assert.equal(merged.jobs.length, 3);
  assert.ok(merged.jobs.every((row) => !row.actionable));
  assert.equal(new Set(merged.jobs.map((row) => row.key)).size, 3);
});

test('a failed agent is reported without hiding the others', () => {
  const error = Object.assign(new Error('down'), { kind: 'offline' });
  const merged = m.mergeProfiles([{ profile: 'default', rows: [{ id: 'a', name: 'A' }] }, { profile: 'bumble', error }]);
  assert.equal(merged.jobs.length, 1);
  assert.equal(merged.errors.bumble, error);
});

test('the real mock fixture: 17 merged rows, job_shared from default, 3 need attention, research is running', () => {
  const now = FIXTURE.captured_at_ms;
  const merged = m.mergeProfiles([{ profile: 'default', rows: FIXTURE.default }, { profile: 'bumble', rows: FIXTURE.bumble }]);
  assert.equal(merged.jobs.length, 17);
  assert.equal(merged.jobs.find((row) => row.id === 'job_shared').profile, 'default');
  const attention = merged.jobs.filter((row) => m.statusOf(row, now).attention).map((row) => [row.id, m.statusOf(row, now).attention]).sort();
  assert.deepEqual(attention, [['job_espresso', 'failed'], ['job_plants', 'overdue'], ['job_recycling', 'delivery']]);
  assert.equal(m.badgeFor(merged.jobs, now).count, 3);
  assert.equal(m.badgeFor(merged.jobs, now).tone, 'danger');
  const research = merged.jobs.find((row) => row.id === 'job_research');
  assert.equal(m.statusOf(research, now).running, true);
  assert.equal(m.statusOf(research, now).attention, null);
  const visa = merged.jobs.find((row) => row.id === 'job_visa');
  assert.equal(m.statusOf(visa, now).group, 'finished');
  assert.equal(m.statusOf(visa, now).paused, false);
  const groups = m.groupJobs(merged.jobs, { now }).map((group) => [group.id, group.jobs.length]);
  assert.deepEqual(groups, [['attention', 3], ['scheduled', 10], ['paused', 3], ['finished', 1]]);
  const triage = merged.jobs.find((row) => row.id === 'job_triage');
  assert.equal(triage.name, 'meeting-notes');
  assert.deepEqual(triage.enabledToolsets, []);
  assert.equal(triage.catchUp, false);
});

test('attention rules: failed, not delivered, overdue after 15 minutes, never while running', () => {
  const failedByExec = job({ latest_execution: { status: 'failed', error: 'boom' } });
  assert.equal(m.statusOf(failedByExec, NOW).attention, 'failed');
  assert.equal(m.attentionDetail(failedByExec, 'failed'), 'boom');
  // The execution wins over the stored status: a completed latest run clears an older last_error.
  assert.equal(m.statusOf(job({ last_error: 'old', latest_execution: { status: 'completed', delivery_outcome: 'delivered' } }), NOW).attention, null);
  assert.equal(m.statusOf(job({ last_status: 'error' }), NOW).attention, 'failed');
  assert.equal(m.statusOf(job({ last_error: 'x' }), NOW).attention, 'failed');
  assert.equal(m.statusOf(job({ latest_execution: { status: 'completed', delivery_outcome: 'failed' } }), NOW).attention, 'delivery');
  assert.equal(m.statusOf(job({ last_status: 'delivery_failed', latest_execution: { status: 'completed', delivery_outcome: null } }), NOW).attention, 'delivery');
  assert.equal(m.statusOf(job({ last_delivery_error: 'no home channel' }), NOW).attention, 'delivery');
  assert.equal(m.statusOf(job({ next_run_at: iso(NOW - 14 * 60_000) }), NOW).attention, null);
  assert.equal(m.statusOf(job({ next_run_at: iso(NOW - 16 * 60_000) }), NOW).attention, 'overdue');
  assert.equal(m.statusOf(job({ next_run_at: iso(NOW - 3600_000), state: 'paused', enabled: false }), NOW).attention, null);
  assert.equal(m.statusOf(job({ next_run_at: iso(NOW - 3600_000), state: 'completed', enabled: false }), NOW).attention, null);
  // Order: failed before delivery before overdue.
  assert.equal(m.statusOf(job({ last_status: 'error', last_delivery_error: 'x', next_run_at: iso(NOW - 3600_000) }), NOW).attention, 'failed');
  // Running is never attention, even with a failed earlier run or an overdue slot.
  const running = job({ live_execution: { status: 'running' }, last_status: 'error', next_run_at: iso(NOW - 3600_000) });
  assert.equal(m.statusOf(running, NOW).running, true);
  assert.equal(m.statusOf(running, NOW).attention, null);
  assert.equal(m.statusOf(job({ latest_execution: { status: 'claimed' } }), NOW).running, true);
  assert.equal(m.statusOf(job({ latest_execution: { status: 'claimed' } }), NOW).group, 'scheduled');
});

test('groups, sorting, search and status filters', () => {
  const jobs = [
    job({ id: 'b', name: 'Bravo' }),
    job({ id: 'a', name: 'alpha', prompt: 'Find train delays' }, 'bumble'),
    job({ id: 'p', name: 'Paused one', state: 'paused', enabled: false }),
    job({ id: 'f', name: 'Done', state: 'completed', enabled: false }),
    job({ id: 'x', name: 'Broken', last_status: 'error' }),
    job({ id: 'r', name: 'Runner', live_execution: { status: 'running' } }),
  ];
  const groups = m.groupJobs(jobs, { now: NOW });
  assert.deepEqual(groups.map((group) => [group.id, group.jobs.map((row) => row.id)]), [
    ['attention', ['x']], ['scheduled', ['a', 'b', 'r']], ['paused', ['p']], ['finished', ['f']],
  ]);
  assert.deepEqual(m.groupJobs(jobs, { now: NOW, query: 'train' }).flatMap((g) => g.jobs.map((row) => row.id)), ['a']);
  assert.deepEqual(m.groupJobs(jobs, { now: NOW, query: 'bumble' }).flatMap((g) => g.jobs.map((row) => row.id)), ['a']);
  assert.deepEqual(m.groupJobs(jobs, { now: NOW, status: 'running' }).flatMap((g) => g.jobs.map((row) => row.id)), ['r']);
  assert.deepEqual(m.groupJobs(jobs, { now: NOW, status: 'paused' }).flatMap((g) => g.jobs.map((row) => row.id)), ['p']);
  assert.deepEqual(m.groupJobs(jobs, { now: NOW, profile: 'bumble' }).flatMap((g) => g.jobs.map((row) => row.id)), ['a']);
  assert.deepEqual(m.countJobs(jobs, NOW), { total: 6, attention: 1, running: 1, scheduled: 3, paused: 1, finished: 1 });
  assert.equal(m.attentionCount(jobs, NOW), 1);
  assert.deepEqual(m.badgeFor(null), { count: null, tone: 'danger', dot: false });
});

test('names: a [bot:x] tag is dropped and empty names fall back to the job', () => {
  assert.equal(m.displayName({ name: '[bot:bumble] Morning news' }), 'Morning news');
  assert.equal(m.displayName({ name: '', prompt: 'Check the weather for the weekend and suggest one outdoor plan please' }), 'Check the weather for the weekend and suggest one…');
  assert.equal(m.displayName({ name: '', prompt: '', skills: ['meeting-notes'] }), 'meeting-notes');
  assert.equal(m.displayName({ script: 'backup.sh' }), 'backup.sh');
});

test('run outcome chips follow the ledger, then the title', () => {
  const runs = FIXTURE.runs_inbox_sweep.runs;
  assert.deepEqual(runs.map((run) => m.runOutcome(run)), ['succeeded', 'stopped']);
  assert.equal(m.runReason(runs[1]), 'cancelled on request (Stop)');
  const research = FIXTURE.runs_research.runs;
  assert.equal(m.runOutcome(research[0]), 'running');
  const cases = [
    [{ source: 'cron', ended_at: null, scheduler_owned: true }, 'running'],
    [{ source: 'cron', ended_at: 5, execution_outcome: { status: 'completed', delivery_outcome: 'delivered' } }, 'succeeded'],
    [{ source: 'cron', ended_at: 5, execution_outcome: { status: 'completed', delivery_outcome: 'failed' } }, 'delivery'],
    [{ source: 'cron', ended_at: 5, execution_outcome: { status: 'failed' } }, 'failed'],
    [{ source: 'cron', ended_at: 5, execution_outcome: { status: 'cancelled' } }, 'stopped'],
    [{ source: 'cron', ended_at: 5, execution_outcome: { status: 'missed' } }, 'missed'],
    [{ source: 'cron_output', title: 'OK · fine' }, 'succeeded'],
    [{ source: 'cron_output', title: 'COMPLETED · Backup OK' }, 'succeeded'],
    [{ source: 'cron_output', title: 'FAILED · check_backup.sh exited with status 2' }, 'failed'],
    [{ source: 'cron_output', title: 'CANCELLED · cancelled on request (Stop)' }, 'stopped'],
    [{ source: 'cron_output', title: 'MISSED · Hermes was not running' }, 'missed'],
    [{ source: 'cron_output', title: 'DELIVERY FAILED · no home channel' }, 'delivery'],
    [{ source: 'cron_output', title: 'Script-only run' }, 'succeeded'],
    [{ source: 'cron', ended_at: 5, title: 'Daily digest' }, 'unknown'],
  ];
  for (const [run, expected] of cases) assert.equal(m.runOutcome(run), expected, JSON.stringify(run));
  assert.equal(m.outcomeTone('failed'), 'danger');
  assert.equal(m.outcomeTone('delivery'), 'warn');
  const output = m.normaliseRun({ id: 'cron_output:job_backup_check:exec:2', source: 'cron_output', title: 'FAILED · exit 2', started_at: 1797582452, ended_at: 1797582452, preview: 'exit 2' }, 'bumble');
  assert.deepEqual([output.kind, output.outcome, output.reason, output.profile, output.durationS], ['output', 'failed', 'exit 2', 'bumble', 0]);
  const list = m.normaliseRuns({ runs: [{ id: 'a', started_at: 10 }, { id: 'b', started_at: 30 }] });
  assert.deepEqual(list.map((run) => run.id), ['b', 'a']);
});

test('last run outcome for the inspector', () => {
  assert.equal(m.lastOutcome(job({ latest_execution: { status: 'completed', delivery_outcome: 'failed' } })), 'delivery');
  assert.equal(m.lastOutcome(job({ last_status: 'ok' })), 'succeeded');
  assert.equal(m.lastOutcome(job({ last_status: 'cancelled' })), 'stopped');
  assert.equal(m.lastOutcome(job({})), '');
});

test('delivery tokens: comma lists, This Mac only stands alone', () => {
  assert.deepEqual(m.deliverTokens('inbox, telegram'), ['inbox', 'telegram']);
  assert.deepEqual(m.deliverTokens(''), ['local']);
  assert.deepEqual(m.deliverTokens(null), ['local']);
  assert.equal(m.deliverValue(['local', 'inbox']), 'inbox');
  assert.equal(m.deliverValue([]), 'local');
  assert.equal(m.deliverValue(['inbox', 'bot-chat:bumble']), 'inbox,bot-chat:bumble');
  const targets = [{ id: 'telegram', name: 'Telegram' }];
  assert.equal(w.deliverLabel('inbox', { t }), 'Inbox');
  assert.equal(w.deliverLabel('local', { t }), 'This Mac only');
  assert.equal(w.deliverLabel('bot-chat:bumble', { t }), 'Direct chat (bumble)');
  assert.equal(w.deliverLabel('telegram', { t, targets }), 'Telegram');
  assert.equal(w.deliverLabel('discord', { t }), 'Discord');
  assert.equal(w.deliverSummary('inbox,telegram', { t, targets, locale: 'en-GB' }), 'Inbox and Telegram');
});

test('Hermes’ validation messages find their field', () => {
  assert.equal(m.fieldForError("Invalid schedule 'sometimes'. Use:\n  - Interval: '30m'"), 'schedule');
  assert.equal(m.fieldForError('One-shot time 2026-12-01 09:00 is in the past'), 'schedule');
  assert.equal(m.fieldForError('Cron job has nothing to run: the prompt is blank and no script or skill(s) are set.'), 'instruction');
  assert.equal(m.fieldForError('Blocked: prompt matches threat pattern prompt_injection'), 'instruction');
  assert.equal(m.fieldForError("Unknown timezone 'Mars/Base'"), 'timezone');
  assert.equal(m.fieldForError("bot-chat target 'bot-chat:ghost' names no local profile"), 'deliver');
  assert.equal(m.fieldForError('Something else entirely'), null);
  const names = ['store', 'time', 'day'];
  assert.equal(m.templateFieldForError('missing required value: store (Which shop?)', names), 'store');
  assert.equal(m.templateFieldForError("invalid time '25:00' — use HH:MM (24h)", names), 'time');
  assert.equal(m.templateFieldForError("day='someday' not allowed — one of thursday, friday", names), 'day');
  assert.equal(m.templateFieldForError('unknown slot: colour — valid: store, time, day', names), null);
});

test('row words: what happens next or what went wrong', () => {
  const opts = { t, locale: 'en-GB', now: NOW };
  assert.equal(w.whenText(Date.parse('2026-12-20T15:30:00Z'), { ...opts, zone: 'UTC' }), 'today 15:30');
  assert.equal(w.whenText(Date.parse('2026-12-21T08:00:00Z'), { ...opts, zone: 'UTC' }), 'tomorrow 08:00');
  assert.equal(w.whenText(Date.parse('2026-12-19T08:00:00Z'), { ...opts, zone: 'UTC' }), 'yesterday 08:00');
  assert.equal(w.whenText(Date.parse('2026-12-24T09:00:00Z'), { ...opts, zone: 'UTC' }), 'Thu 09:00');
  assert.equal(w.whenText(Date.parse('2027-01-08T09:00:00Z'), { ...opts, zone: 'UTC' }), '8 Jan 2027, 09:00');
  assert.equal(w.whenText(Number.NaN, opts), '');
  const meta = (over, pending) => w.rowMeta(job(over), { ...opts, pending });
  assert.equal(meta({ live_execution: { status: 'running' } }).text, 'Running now');
  assert.equal(meta({ live_execution: { status: 'running' } }, { phase: 'stopping' }).text, 'Stopping…');
  assert.equal(meta({}, { phase: 'starting' }).text, 'Starting…');
  assert.match(meta({ last_status: 'error', last_run_at: iso(NOW - 3600_000) }).text, /^Failed · /);
  assert.equal(meta({ last_status: 'error' }).tone, 'danger');
  assert.match(meta({ last_status: 'delivery_failed', last_run_at: iso(NOW - 3600_000) }).text, /^Not delivered · /);
  assert.match(meta({ next_run_at: iso(NOW - 20 * 60_000) }).text, /^Overdue · due /);
  assert.equal(meta({ state: 'paused', enabled: false }).text, 'Paused');
  assert.equal(meta({ state: 'completed', enabled: false }).text, 'Finished');
  assert.match(meta({}).text, /^Next: /);
  assert.equal(meta({ next_run_at: null }).text, 'Not scheduled');
  assert.equal(w.outcomeLabel('delivery', t), 'Not delivered');
  assert.equal(w.outcomeLabel('nonsense', t), 'Ran');
});

test('edit sends only what changed', () => {
  const original = job({ name: 'Morning', prompt: 'Say hi', deliver: 'inbox,telegram', catch_up: null, timezone: null, model: 'claude-sonnet-4-5', provider: 'anthropic' });
  const base = { name: 'Morning', prompt: 'Say hi', schedule: '0 8 * * *', originalSchedule: '0 8 * * *', deliver: 'telegram,inbox', catchUp: null, timezone: '', model: 'keep' };
  assert.deepEqual(diffUpdates(original, base), {});
  assert.deepEqual(diffUpdates(original, { ...base, schedule: '0 9 * * *' }), { schedule: '0 9 * * *' });
  assert.deepEqual(diffUpdates(original, { ...base, name: 'Evening', deliver: 'local' }), { name: 'Evening', deliver: 'local' });
  assert.deepEqual(diffUpdates(original, { ...base, catchUp: false, timezone: 'Europe/Berlin' }), { catch_up: false, timezone: 'Europe/Berlin' });
  assert.deepEqual(diffUpdates(original, { ...base, model: 'default' }), { model: null, provider: null });
  const zoned = job({ timezone: 'Europe/Berlin', name: 'Z', prompt: 'p' });
  assert.deepEqual(diffUpdates(zoned, { name: 'Z', prompt: 'p', schedule: '0 8 * * *', originalSchedule: '0 8 * * *', deliver: 'local', catchUp: null, timezone: '', model: 'default' }), { timezone: null });
  const script = job({ no_agent: true, script: 'x.sh', prompt: '', name: 'S' });
  assert.deepEqual(diffUpdates(script, { name: 'S', prompt: 'ignored', schedule: '', originalSchedule: '0 8 * * *', deliver: 'local', catchUp: null, timezone: '', model: 'default' }), {});
});

test('templates: normalised, searchable, categories in words', () => {
  const list = normaliseBlueprints({ blueprints: [
    { key: 'sunrise-summary', title: 'Sunrise summary', category: 'daily', description: 'A short start to the day', tags: ['summary'], fields: [{ name: 'time', type: 'time', default: '07:00' }], prefill: { schedule: '0 7 * * *' } },
    { key: 'pantry-pal:restock-check', title: 'Pantry restock check', category: 'weekly', plugin: 'pantry-pal', source: 'plugin', fields: [{ name: 'store', type: 'text', default: null }], prefill: null },
    { title: 'no key' },
  ] });
  assert.equal(list.length, 2);
  assert.equal(list[1].source, 'plugin');
  assert.equal(list[1].prefill, null);
  assert.equal(templateMatches(list[0], { category: 'daily' }), true);
  assert.equal(templateMatches(list[0], { category: 'weekly' }), false);
  assert.equal(templateMatches(list[1], { query: 'pantry' }), true);
  assert.equal(templateMatches(list[0], { query: 'summary start' }), true);
  assert.equal(categoryLabel('email', t), 'Email');
  assert.equal(categoryLabel('home', t), 'Home');
});
