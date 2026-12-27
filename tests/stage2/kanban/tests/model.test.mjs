// P-kanban: board data rules (Web/studio/pages/kanban/model.mjs): normalising the mock's /board, counts and the nav
// badge, filters, lanes, optimistic moves, heartbeat patches, event wording, error shapes, slugs, dispatch summary.
// Run: node --test tests/stage2/kanban/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const m = await import(new URL('studio/pages/kanban/model.mjs', WEB).href);
const d = await import(new URL('studio/pages/kanban/dnd.mjs', WEB).href);
const STRINGS = (await import(new URL('studio/pages/kanban/strings.mjs', WEB).href)).default;
const { pageStrings } = await import(new URL('studio/i18n.mjs', WEB).href);
const t = pageStrings('kanban', STRINGS);
const wf = d.normaliseWorkflow(JSON.parse(readFileSync(new URL('./workflow-mock.json', import.meta.url), 'utf8')));
const RAW = JSON.parse(readFileSync(new URL('./board-mock.json', import.meta.url), 'utf8'));

test('normaliseBoard keeps workflow order and indexes every card', () => {
  const board = m.normaliseBoard(RAW, wf);
  assert.deepEqual(board.columns.map((c) => c.key), wf.columns.map((c) => c.key));
  assert.equal(board.byId.size, 12);
  assert.equal(board.latestEventId, 62);
  assert.deepEqual(board.assignees, ['archivist', 'bumble', 'default']);
  const ready = board.columns.find((c) => c.key === 'ready');
  assert.deepEqual(ready.tasks.map((x) => x.id), ['t_7a1e0006', 't_7a1e0005'], 'server order kept (priority first)');
  const dentist = board.byId.get('t_7a1e0006');
  assert.equal(dentist.warnings.severity, 'critical');
  assert.equal(dentist.priority, 2);
  const blocked = board.byId.get('t_7a1e0008');
  assert.deepEqual(blocked.progress, { done: 0, total: 1 });
  const empty = m.normaliseBoard({ columns: [], latest_event_id: 0 }, wf);
  assert.equal(empty.columns.length, 8);
  assert.equal(empty.byId.size, 0);
  const archived = m.normaliseBoard({ columns: [...RAW.columns, { name: 'archived', tasks: [{ id: 't_x', title: 'Old', status: 'archived' }] }] }, wf);
  assert.equal(archived.columns.at(-1).key, 'archived');
  assert.equal(archived.columns.at(-1).dragTarget, false);
});

test('counts and the nav badge: running count, red dot for a critical diagnostic, nothing when quiet', () => {
  const board = m.normaliseBoard(RAW, wf);
  assert.deepEqual(m.boardCounts(board), { total: 12, running: 2, ready: 2, critical: 1 });
  assert.deepEqual(m.badgeFor(board), { count: null, tone: 'danger', dot: true, running: 2, critical: 1 });
  const calm = m.normaliseBoard({ ...RAW, columns: RAW.columns.map((c) => ({ ...c, tasks: c.tasks.map((x) => ({ ...x, warnings: undefined, diagnostics: undefined })) })) }, wf);
  assert.deepEqual(m.badgeFor(calm), { count: 2, tone: 'neutral', dot: false, running: 2, critical: 0 });
  assert.deepEqual(m.badgeFor(m.normaliseBoard({ columns: [] }, wf)), { count: null, tone: 'neutral', dot: false, running: 0, critical: 0 });
  const withArchived = m.normaliseBoard({ columns: [{ name: 'archived', tasks: [{ id: 'a', status: 'archived' }] }] }, wf);
  assert.equal(m.boardCounts(withArchived).total, 0, 'archived cards are not counted');
});

test('filters: words over title/body/id/agent, agent and unassigned', () => {
  const board = m.normaliseBoard(RAW, wf);
  assert.equal(m.filterBoard(board, { query: 'cake' }).shown, 1);
  assert.equal(m.filterBoard(board, { query: 'ORDER cake' }).shown, 1);
  assert.equal(m.filterBoard(board, { query: 't_7a1e0009' }).shown, 1);
  assert.equal(m.filterBoard(board, { agent: 'bumble' }).shown, 5);
  assert.equal(m.filterBoard(board, { agent: m.UNASSIGNED }).shown, 1);
  assert.equal(m.filterBoard(board, { query: 'zzz-nothing' }).shown, 0);
  assert.equal(m.filterBoard(board, {}).shown, 12);
});

test('lanes: served agents first in served order, others A-Z, unassigned last', () => {
  const board = m.normaliseBoard(RAW, wf);
  const lanes = m.laneGroups(board, ['default', 'bumble']);
  assert.deepEqual(lanes.map((l) => l.id), ['default', 'bumble', 'archivist', m.UNASSIGNED]);
  assert.equal(lanes[1].count, 5);
  assert.deepEqual(lanes[1].tasks.get('running').map((x) => x.id), ['t_7a1e0007']);
  assert.equal(lanes.reduce((n, l) => n + l.count, 0), 12);
});

test('optimistic move, PATCH answer and heartbeat patch', () => {
  const board = m.normaliseBoard(RAW, wf);
  const moved = m.moveLocally(board, 't_7a1e0001', 'ready');
  assert.equal(moved.columns.find((c) => c.key === 'ready').tasks[0].id, 't_7a1e0001');
  assert.equal(moved.columns.find((c) => c.key === 'triage').tasks.length, 1);
  assert.equal(moved.byId.get('t_7a1e0001').status, 'ready');
  assert.equal(board.byId.get('t_7a1e0001').status, 'triage', 'the original is untouched (rollback)');
  const raw = { ...board.byId.get('t_7a1e0005').raw, status: 'blocked', priority: 2 };
  const replaced = m.replaceTask(board, raw);
  assert.equal(replaced.columns.find((c) => c.key === 'blocked').tasks[0].id, 't_7a1e0005');
  assert.equal(replaced.byId.get('t_7a1e0005').parents, 1, 'link counts survive a PATCH answer without them');
  const beat = m.patchHeartbeat(board, 't_7a1e0007', 1797799999);
  assert.equal(beat.byId.get('t_7a1e0007').lastHeartbeatAt, 1797799999);
  assert.equal(beat.columns.find((c) => c.key === 'running').tasks.map((x) => x.id).join(), 't_7a1e0009,t_7a1e0007', 'position kept');
  assert.equal(m.patchHeartbeat(board, 't_7a1e0007', 1).byId.get('t_7a1e0007').lastHeartbeatAt, board.byId.get('t_7a1e0007').lastHeartbeatAt, 'older beats ignored');
});

test('worker line, ages, priorities, outcomes', () => {
  const board = m.normaliseBoard(RAW, wf);
  const run = board.byId.get('t_7a1e0007');
  assert.deepEqual(m.workerLine(run, run.lastHeartbeatAt + 30), { state: 'working', age: m.shortAge(run.lastHeartbeatAt + 30 - run.currentRunStartedAt) });
  assert.equal(m.workerLine(run, run.lastHeartbeatAt + 900).state, 'quiet');
  assert.equal(m.workerLine(board.byId.get('t_7a1e0001'), 0), null);
  assert.deepEqual([5, 125, 7300, 200000].map(m.shortAge), ['5s', '2m', '2h', '2d']);
  assert.deepEqual([-5, -1, 0, 1, 2, 9].map(m.priorityKey), ['priorityLow', 'priorityLow', 'priorityNormal', 'priorityHigh', 'priorityUrgent', 'priorityUrgent']);
  assert.equal(m.outcomeKey({ outcome: 'crashed' }), 'outcomeCrashed');
  assert.equal(m.outcomeKey({ status: 'reclaimed' }), 'outcomeReclaimed');
  assert.equal(m.outcomeKey({}), 'outcomeOther');
});

test('event wording covers the common kinds and falls back to readable words', () => {
  const opts = { t, columnName: (key) => m.columnTitle(key, t), priorityName: (v) => t(m.priorityKey(v)) };
  assert.equal(m.eventText({ kind: 'status', payload: { status: 'ready' } }, opts), 'Moved to Ready');
  assert.equal(m.eventText({ kind: 'assigned', payload: { assignee: 'bumble' } }, opts), 'Given to bumble');
  assert.equal(m.eventText({ kind: 'assigned', payload: { assignee: null } }, opts), 'Unassigned');
  assert.equal(m.eventText({ kind: 'reprioritized', payload: { priority: 2 } }, opts), 'Priority set to Urgent');
  assert.equal(m.eventText({ kind: 'blocked', payload: { reason: 'Needs a part' } }, opts), 'Blocked: Needs a part');
  assert.equal(m.eventText({ kind: 'model_override_set', payload: {} }, opts), 'Model override set');
  const rows = m.activityRows([{ id: 1, kind: 'created' }, { id: 2, kind: 'heartbeat' }, { id: 3, kind: 'heartbeat' }, { id: 4, kind: 'status' }]);
  assert.deepEqual(rows.map((r) => r.id), [4, 3, 1], 'newest first, one heartbeat');
});

test('error shapes: plugin off, board gone, task gone', () => {
  const off = { status: 404, message: 'Plugin not found', kind: 'unknown_method', detail: { detail: 'Plugin not found' } };
  const board = { status: 404, message: "board 'old-chores' is archived", kind: 'not_found' };
  const task = { status: 404, message: 'task t_x not found', kind: 'not_found' };
  assert.equal(m.isPluginOff(off), true);
  assert.equal(m.isPluginOff(board), false);
  assert.equal(m.isBoardGone(board), true);
  assert.equal(m.isBoardGone(off), false);
  assert.equal(m.isTaskGone(task), true);
  assert.equal(m.isTaskGone(board), false);
  assert.equal(m.isPluginOff(null), false);
});

test('slugs and dispatch summary', () => {
  assert.equal(m.slugFromName('Garden project!'), 'garden-project');
  assert.equal(m.slugFromName('  Été 2027 '), 'ete-2027');
  assert.equal(m.slugFromName('***'), '');
  assert.ok(m.SLUG_RE.test('family-site'));
  assert.ok(!m.SLUG_RE.test('-bad'));
  assert.ok(!m.SLUG_RE.test('Bad'));
  assert.deepEqual(m.dispatchSummary({ spawned: [['t1', 'bumble', '/x']], skipped_unassigned: ['t2', 't3'] }), { started: 1, skipped: 2 });
  assert.deepEqual(m.dispatchSummary(null), { started: 0, skipped: 0 });
});
