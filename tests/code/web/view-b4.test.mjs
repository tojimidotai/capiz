// What the side panel decides without drawing (Capiz/Web/studio/pages/code/side-model.mjs): which request it shows, which page
// opens by itself, how checks and long notes are told, and above all the line of saved copies: where the project is now, what is
// set aside, and when going back or forward is possible. A mistake there would offer the wrong copy.
// Run: zsh tests/code/kit/js-run.sh tests/code/web/view-b4.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as side from '../../../Capiz/Web/studio/pages/code/side-model.mjs';
import strings from '../../../Capiz/Web/studio/pages/code/strings-side.mjs';

const NOON = new Date(2026, 5, 15, 12).getTime();
const at = (request) => NOON + request * 60000;
const user = (request, set = {}) => ({ id: `u${request}`, kind: 'user', request, at: at(request), text: `Request ${request}`, ...set });
const step = (id, request, set = {}) => ({ id, kind: 'step', request, at: at(request), tool: 'edit', target: 'a.js', state: 'done', ...set });
const result = (request, set = {}) => ({ id: `r${request}`, kind: 'result', request, at: at(request) + 30000, state: 'completed', files: 2, checks: [], point: true, ...set });
const talk = (phase, items, id = 's1') => ({ id, session: { id, project: 'p1', phase }, items });
const point = (request, set = {}) => ({ request, session: 's1', at: at(request) - 1000, text: `Request ${request}`, files: 2, undo: false, ...set });
const done = (...requests) => requests.flatMap((request) => [user(request), result(request)]);
/** The line in short: "copy 1", "copy 2 here", "request 2 aside", "here". Days are left out. */
const line = (points, open, set) => side.historyRows(points, { open, ...set }).rows.filter((row) => row.type !== 'day')
  .map((row) => [row.type, row.request, row.undo && 'undo', row.aside && 'aside', row.here && 'here', row.now && 'now', row.copied === false && 'uncopied'].filter(Boolean).join(' '));

test('the panel shows the wanted request, else the running one, else the newest result', () => {
  const quiet = talk('idle', done(1, 2));
  assert.deepEqual([side.shownRequest(quiet).request, side.shownRequest(quiet).older], [2, false]);
  assert.deepEqual([side.shownRequest(quiet, 1).request, side.shownRequest(quiet, 1).older, side.shownRequest(quiet, 1).result.id], [1, true, 'r1']);
  const busy = side.shownRequest(talk('working', [...done(1, 2), user(3)]));
  assert.deepEqual([busy.request, busy.running, busy.result], [3, true, null]);
  assert.equal(side.shownRequest(talk('working', [...done(1, 2), user(3)]), 2).older, true);
  assert.equal(side.shownRequest(talk('idle', [user(1), result(1, { gone: true })])).gone, true);
  assert.equal(side.shownRequest(talk('restoring', done(1))).running, false, 'going back is not a request');
  assert.equal(side.shownRequest(talk('idle', [])).result, null);
  assert.equal(side.shownRequest(null).running, false);
});

test('files written so far come from the finished steps of this request only', () => {
  const items = [user(1), step('a', 1, { target: 'old.js', add: 9 }), user(2), step('b', 2, { add: 2, del: 1 }), step('c', 2, { add: 3 }), step('d', 2, { target: 'b.css', state: 'running', add: 5 }), step('e', 2, { tool: 'read', target: 'c.md' })];
  assert.deepEqual(side.writtenSoFar(items, 2), [{ path: 'a.js', add: 5, del: 1 }]);
  assert.deepEqual(side.writtenSoFar([], 1), []);
});

test('the mark for the preview changes with every write, with the end, and when going back', () => {
  const items = [user(1), step('a', 1)];
  const marks = [items, [...items, step('b', 1)], [...items, result(1)], [...items, result(1, { gone: true })]].map((list) => side.lastWrite({ items: list }));
  assert.equal(new Set(marks).size, 4);
  assert.equal(side.lastWrite({ items: [...items, step('c', 1, { tool: 'read' })] }), marks[0], 'reading a file changes nothing');
  assert.equal(side.lastWrite(null), '');
});

test('a page opens by itself only when it is clear which one, never next to a running server', () => {
  assert.equal(side.pageToOpen({ pages: ['a.html', 'index.html'] }), 'index.html');
  assert.equal(side.pageToOpen({ pages: ['a.html', 'index.html'] }, 'a.html'), 'a.html');
  assert.equal(side.pageToOpen({ pages: ['index.html'] }, 'deleted.html'), 'index.html');
  assert.equal(side.pageToOpen({ pages: ['only.html'] }), 'only.html');
  assert.equal(side.pageToOpen({ pages: ['a.html', 'b.html'] }), null);
  assert.equal(side.pageToOpen({ pages: ['index.html'], ports: [{ port: 5173 }] }), null);
  assert.equal(side.pageToOpen(), null);
});

test('checks: late ones are added once, a long note is one line with the rest behind it', () => {
  const merged = side.mergeChecks([{ id: 'a', state: 'ok' }], [{ id: 'a', state: 'look' }, { id: 't', state: 'skipped', onClick: true }]);
  assert.deepEqual(merged.map(({ id, state }) => `${id} ${state}`), ['a ok', 't skipped']);
  assert.deepEqual([side.splitChecks(merged).own.length, side.splitChecks(merged).onClick.length], [1, 1]);
  assert.deepEqual(side.splitNote('All good.'), { line: 'All good.', more: '' });
  assert.deepEqual(side.splitNote('\n2 failed\nFAIL x'), { line: '2 failed', more: '2 failed\nFAIL x' });
  const long = side.splitNote('x'.repeat(500));
  assert.deepEqual([long.line.length, long.more.length], [220, 500]);
  assert.deepEqual(side.splitNote(undefined), { line: '', more: '' });
});

test('going back needs a quiet project', () => {
  const state = (phase, others = [], missing = false) => ({ open: talk(phase, []), projects: [{ id: 'p1', missing }], sessions: [{ id: 's1', project: 'p1', phase }, ...others] });
  assert.deepEqual(['idle', 'asleep', 'working', 'waiting', 'restoring', 'broken'].map((phase) => side.whyNotBack(state(phase))), ['', '', 'busy', 'busy', 'going', 'broken']);
  assert.equal(side.whyNotBack(state('idle', [{ id: 's2', project: 'p1', phase: 'working' }])), 'other');
  assert.equal(side.whyNotBack(state('idle', [{ id: 's2', project: 'p2', phase: 'working' }])), '');
  assert.equal(side.whyNotBack(state('idle', [], true)), 'gone');
  assert.equal(side.whyNotBack({ open: null, projects: [], sessions: [] }), 'busy');
});

test('the line: a copy stands before its request, the project is at the end', () => {
  assert.deepEqual(line([point(2), point(1)], talk('idle', done(1, 2))), ['copy 1', 'request 1', 'copy 2', 'request 2', 'here']);
  assert.deepEqual(line([point(1), point(2)], talk('working', [...done(1), user(2)])), ['copy 1', 'request 1', 'copy 2', 'request 2 now']);
  assert.deepEqual(line([], talk('idle', done(1))), []);
});

test('the line after going back, after bringing it back, and after going on from there', () => {
  const back = [user(1), result(1), user(2, { gone: true }), result(2, { gone: true })];
  const points = [point(1), point(2), point(3, { undo: true, to: 2, text: '' })];
  assert.deepEqual(line(points, talk('idle', back)), ['copy 1', 'request 1', 'copy 2 here', 'here', 'request 2 aside', 'copy 3 undo aside']);
  assert.equal(side.wayForward(points, talk('idle', back)).request, 3);
  // Only the files came back: the conversation stays set aside, but this is where the project is.
  const again = [...points, point(4, { undo: true, to: 3, text: '' })];
  assert.deepEqual(line(again, talk('idle', back)), ['copy 1', 'request 1', 'copy 2', 'request 2', 'here', 'copy 3 undo aside', 'copy 4 undo aside']);
  assert.equal(side.wayForward(again, talk('idle', back)), null, 'it is back already');
  const third = [...again, point(5, { undo: true, to: 4, text: '' })];
  assert.deepEqual(line(third, talk('idle', back)).slice(2, 5), ['copy 2 here', 'here', 'request 2 aside'], 'and set back once more');
  assert.deepEqual(line([point(2), ...points.slice(2), point(4, { undo: true, to: 1, text: '' })], talk('idle', back))[0], 'copy 2 here', 'a copy that is no longer kept');
  const on = [...points, point(4)];
  assert.deepEqual(line(on, talk('idle', [...back, ...done(4)])).slice(-3), ['copy 4', 'request 4', 'here']);
  assert.equal(side.wayForward(on, talk('idle', [...back, ...done(4)])), null, 'there is newer work now');
  assert.equal(side.wayForward([], null), null);
});

test('going back to the very first copy sets everything aside', () => {
  const items = done(1, 2).map((item) => ({ ...item, gone: true }));
  assert.deepEqual(line([point(1), point(2), point(3, { undo: true, to: 1 })], talk('idle', items)).slice(0, 3), ['copy 1 here', 'here', 'request 1 aside']);
});

test('requests without a copy and of other conversations are on the line too', () => {
  assert.deepEqual(line([point(1), point(3)], talk('idle', done(1, 2, 3))), ['copy 1', 'request 1', 'request 2 uncopied', 'copy 3', 'request 3', 'here']);
  const { rows } = side.historyRows([point(1, { session: 's0' }), point(2)], { open: talk('idle', done(2)), sessions: [{ id: 's0', last: { request: 1, state: 'stopped', files: 7, ok: 3, look: 1, skipped: 0 } }] });
  const other = rows.find((row) => row.type === 'request' && row.request === 1);
  assert.deepEqual([other.session, other.state, other.files, other.checks.look], ['s0', 'stopped', 7, 1]);
});

test('days and the limit', () => {
  const { rows, hidden } = side.historyRows([point(1, { at: NOON - 3 * 86400000 }), point(2), point(3)], { open: talk('idle', done(2, 3)) });
  assert.deepEqual([rows.filter((row) => row.type === 'day').length, hidden], [2, 0]);
  const some = side.historyRows([point(1), point(2), point(3)], { open: talk('idle', done(1, 2, 3)), max: 2 });
  assert.deepEqual([some.hidden, some.rows.find((row) => row.type === 'copy').request], [1, 2]);
  const midnight = new Date(2026, 5, 15).getTime();
  assert.deepEqual([midnight, midnight - 1, new Date(2026, 5, 14).getTime(), new Date(2026, 5, 13, 23, 59).getTime()].map((time) => side.dayName(time, NOON)), ['today', 'yesterday', 'yesterday', '']);
});

test('what going back changes: own files stay unless the person wants them back too', () => {
  const plan = { back: [{ path: 'a.js', kind: 'changed' }, { path: 'b.css', kind: 'added' }], yours: ['b.css', 'c.md'] };
  assert.deepEqual(side.plannedFiles(plan).map((change) => change.path), ['a.js']);
  assert.deepEqual(side.plannedFiles(plan, true).map((change) => `${change.path} ${change.kind}`), ['a.js changed', 'b.css added', 'c.md changed']);
  assert.deepEqual(side.plannedFiles(), []);
});

test('the data of git is known by its name only', () => {
  assert.deepEqual(['.git', 'sub/.git', '.gitignore', 'a.git', '.git/HEAD'].map(side.isGitData), [true, true, false, false, false]);
});

test('names of files', () => {
  assert.deepEqual(side.fileParts('help/en/index.html'), { name: 'index.html', folder: 'help/en' });
  assert.deepEqual(side.fileParts(''), { name: '', folder: '' });
});

test('10,000 items stay fast', () => {
  const items = Array.from({ length: 2500 }, (_, i) => [user(i + 1), step(`a${i}`, i + 1), step(`b${i}`, i + 1), result(i + 1)]).flat();
  const open = talk('idle', items);
  const points = Array.from({ length: 20 }, (_, i) => point(2481 + i));
  const start = performance.now();
  for (let i = 0; i < 10; i += 1) { side.shownRequest(open); side.lastWrite(open); side.writtenSoFar(items, 2500); side.historyRows(points, { open }); side.wayForward(points, open); }
  assert.ok((performance.now() - start) / 10 < 30);
});

test('every text of the panel is there and speaks plainly', () => {
  for (const [key, value] of Object.entries(strings)) {
    assert.match(key, /^side[A-Z]/);
    for (const text of typeof value === 'string' ? [value] : Object.values(value)) { assert.ok(text.trim()); assert.doesNotMatch(text, /snapshot|commit|diff\b|git\b|repository|checkpoint|sandbox|secure|\p{Extended_Pictographic}/iu, `${key}: ${text}`); }
  }
});
