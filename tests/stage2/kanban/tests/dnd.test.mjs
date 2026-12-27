// P-kanban: valid drop targets from the workflow's `manual` map (Web/studio/pages/kanban/dnd.mjs).
// Fixture: the mock's GET /api/plugins/kanban/workflow (same as Hermes 1.0.7, kanban_workflow.py 114-139).
// Run: node --test tests/stage2/kanban/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const d = await import(new URL('studio/pages/kanban/dnd.mjs', WEB).href);
const RAW = JSON.parse(readFileSync(new URL('./workflow-mock.json', import.meta.url), 'utf8'));
const wf = d.normaliseWorkflow(RAW);

test('workflow normalises to 8 columns with three locked ones', () => {
  assert.deepEqual(wf.columns.map((c) => c.key), ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done']);
  assert.deepEqual(wf.columns.filter((c) => !c.dragTarget).map((c) => c.key), ['scheduled', 'running', 'review']);
  assert.equal(wf.archived, 'archived');
});

test('valid targets = manual[src] ∩ drag targets, board order, never src', () => {
  assert.deepEqual(d.validTargets(wf, 'triage'), ['todo', 'ready']);
  assert.deepEqual(d.validTargets(wf, 'todo'), ['triage', 'ready']);           // scheduled is locked
  assert.deepEqual(d.validTargets(wf, 'scheduled'), ['triage', 'todo', 'ready']);
  assert.deepEqual(d.validTargets(wf, 'ready'), ['triage', 'todo', 'blocked', 'done']);  // review + scheduled locked
  assert.deepEqual(d.validTargets(wf, 'running'), ['triage', 'todo', 'ready', 'blocked', 'done']);
  assert.deepEqual(d.validTargets(wf, 'blocked'), ['triage', 'todo', 'ready', 'done']);
  assert.deepEqual(d.validTargets(wf, 'review'), ['triage', 'todo', 'ready', 'done']);
  assert.deepEqual(d.validTargets(wf, 'done'), ['triage', 'todo', 'ready']);
  assert.deepEqual(d.validTargets(wf, 'archived'), ['triage', 'todo', 'ready']);
  assert.deepEqual(d.validTargets(wf, 'nonsense'), []);
  for (const column of wf.columns) {
    for (const key of d.validTargets(wf, column.key)) {
      assert.ok(wf.manual[column.key].includes(key), `${column.key} → ${key} must be in manual`);
      assert.notEqual(key, 'running', 'running is never a target');
    }
  }
});

test('canDrop explains refusals before anything is sent', () => {
  assert.deepEqual(d.canDrop(wf, 'triage', 'ready'), { ok: true });
  assert.deepEqual(d.canDrop(wf, 'triage', 'triage'), { ok: false, reason: 'same' });
  assert.deepEqual(d.canDrop(wf, 'triage', 'running'), { ok: false, reason: 'locked' });
  assert.deepEqual(d.canDrop(wf, 'ready', 'review'), { ok: false, reason: 'locked' });
  assert.deepEqual(d.canDrop(wf, 'triage', 'done'), { ok: false, reason: 'not_allowed' });
  assert.deepEqual(d.canDrop(wf, 'done', 'blocked'), { ok: false, reason: 'not_allowed' });
  assert.deepEqual(d.canDrop(wf, 'todo', 'archived'), { ok: false, reason: 'unknown' });
  assert.deepEqual(d.canDrop(wf, 'todo', ''), { ok: false, reason: 'same' });
});

test('a custom workflow is honoured; garbage falls back to 1.0.7', () => {
  const custom = d.normaliseWorkflow({ columns: [{ key: 'inbox', label: 'Inbox', drag_target: true }, { key: 'doing', label: 'Doing', drag_target: true }, { key: 'BAD KEY' }], manual: { inbox: ['doing', 'nope!'], doing: [] } });
  assert.deepEqual(custom.columns.map((c) => c.key), ['inbox', 'doing']);
  assert.deepEqual(d.validTargets(custom, 'inbox'), ['doing']);
  assert.deepEqual(d.validTargets(custom, 'doing'), []);
  const fallback = d.normaliseWorkflow(null);
  assert.equal(fallback.columns.length, 8);
  assert.deepEqual(d.validTargets(fallback, 'ready'), d.validTargets(wf, 'ready'));
  assert.equal(d.normaliseWorkflow({ columns: [] }).columns.length, 8);
});

test('leaving Running asks first; nothing else does', () => {
  assert.equal(d.moveNeedsConfirm('running', 'ready'), true);
  assert.equal(d.moveNeedsConfirm('running', 'done'), true);
  assert.equal(d.moveNeedsConfirm('ready', 'done'), false);
  assert.equal(d.moveNeedsConfirm('blocked', 'triage'), false);
});

test('move body: Done carries a summary unless the card came from Review or has a result', () => {
  const note = 'Marked done by hand in Capiz.';
  assert.deepEqual(d.moveBody({ status: 'ready', result: '' }, 'done', { summary: note }), { status: 'done', summary: note });
  assert.deepEqual(d.moveBody({ status: 'review', result: '' }, 'done', { summary: note }), { status: 'done' });
  assert.deepEqual(d.moveBody({ status: 'blocked', result: 'All set' }, 'done', { summary: note }), { status: 'done' });
  assert.deepEqual(d.moveBody({ status: 'triage' }, 'ready', { summary: note }), { status: 'ready' });
});

test('landedElsewhere names the 1.0.7 quirks', () => {
  assert.equal(d.landedElsewhere('review', 'todo', { status: 'ready' }), 'review');
  assert.equal(d.landedElsewhere('blocked', 'blocked', { status: 'triage' }), 'loop');
  assert.equal(d.landedElsewhere('ready', 'blocked', { status: 'triage' }), 'loop');
  assert.equal(d.landedElsewhere('triage', 'ready', { status: 'ready' }), '');
  assert.equal(d.landedElsewhere('triage', 'todo', { status: 'ready' }), 'other');
  assert.equal(d.landedElsewhere('triage', 'todo', null), '');
});
