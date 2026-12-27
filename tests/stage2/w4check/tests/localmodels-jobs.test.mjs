// w4check: the Local models job tracker while the page is hidden (jobs.mjs + model.mjs load in node: no imports).
// - visible: 700 ms while a job runs (unchanged);  hidden: one slow 5 s check only while a job runs, none when paused/idle
// - the hidden read uses the background signal (the page's own signal is aborted on hide)
// - a job that settles while hidden still toasts and calls afterJob (the page then reloads on the next show)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobs } from '../../../../Capiz/Web/studio/pages/local-models/jobs.mjs';
import * as model from '../../../../Capiz/Web/studio/pages/local-models/model.mjs';

function fakeEnv({ visible = true, payloads = [] } = {}) {
  const calls = { reads: [], toasts: [], afterJob: [], onJobs: 0 };
  const background = new AbortController();
  const env = {
    model,
    t: (key, params = {}) => `${key}${Object.keys(params).length ? JSON.stringify(params) : ''}`,
    kit: { activity: () => ({ result: Promise.resolve(), setPhase() {}, setProgress() {}, done() {} }) },
    ctx: { readOnly: false, toast: (data) => calls.toasts.push(data), api: { rest: async () => ({}) } },
    visible,
    isVisible: () => env.visible,
    backgroundSignal: () => background.signal,
    read: async (path, opts = {}) => { calls.reads.push({ path, signal: opts.signal || 'page' }); return payloads.length > 1 ? payloads.shift() : payloads[0]; },
    isAbort: () => false,
    onJobs: () => { calls.onJobs += 1; },
    afterJob: (view, meta) => calls.afterJob.push({ id: view.id, finished: view.finished, meta }),
    profile: () => 'bumble',
    message: (text) => String(text || ''),
    displayName: () => '',
    retryDownload() {},
    reveal() {},
    toastError() {},
  };
  return { env, calls, background };
}

const job = (status, extra = {}) => ({ job_id: 'abc123', kind: 'model-download', target: 'Tern 4B (Q8_0)', model_id: 'tern-4b', status, phase: status === 'done' ? 'done' : 'downloading', total_bytes: 100, done_bytes: status === 'done' ? 100 : 40, started_at: 1, ...extra });

test('visible page: 700 ms while a job runs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { env, calls } = fakeEnv({ visible: true, payloads: [{ jobs: [job('running')] }] });
  const jobs = createJobs(env);
  await jobs.load();
  assert.equal(calls.reads[0].signal, 'page');
  assert.equal(jobs.debug().polling, true);
  t.mock.timers.tick(699);
  assert.equal(calls.reads.length, 1);
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.reads.length, 2);
  jobs.stop();
});

test('hidden page: one slow 5 s check while a job runs, with the background signal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { env, calls, background } = fakeEnv({ visible: true, payloads: [{ jobs: [job('running')] }] });
  const jobs = createJobs(env);
  await jobs.load();
  env.visible = false;
  jobs.stop();
  jobs.schedule();
  assert.equal(jobs.debug().polling, true);
  t.mock.timers.tick(4999);
  assert.equal(calls.reads.length, 1);
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.reads.length, 2);
  assert.equal(calls.reads[1].signal, background.signal);
  jobs.stop();
});

test('hidden page: no polling when the only job is paused or nothing runs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const payload of [{ jobs: [job('paused')] }, { jobs: [] }]) {
    const { env } = fakeEnv({ visible: false, payloads: [payload] });
    const jobs = createJobs(env);
    await jobs.load();
    assert.equal(jobs.debug().polling, false, JSON.stringify(payload));
    jobs.stop();
  }
});

test('a job that finishes while the page is hidden still toasts and reports afterJob', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { env, calls } = fakeEnv({ visible: true, payloads: [{ jobs: [job('running')] }, { jobs: [job('done')] }] });
  const jobs = createJobs(env);
  await jobs.load();
  env.visible = false;
  jobs.stop();
  jobs.schedule();
  t.mock.timers.tick(5000);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.toasts.length, 1);
  assert.equal(calls.toasts[0].kind, 'success');
  assert.equal(calls.afterJob.length, 1);
  assert.equal(calls.afterJob[0].finished, true);
  assert.equal(jobs.debug().polling, false, 'stops once nothing runs');
  assert.equal(jobs.chip().count, 0, 'the nav dot source reads 0');
});
