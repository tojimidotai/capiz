// fix3 (recheck2-3): the profile-or-all pages (Routines, Inbox, Library) drop a gone agent at once through
// PageHandle.forgetAgents, which the shell calls on hs:gateway-rediscovered {removed}. Source-contract checks (the pages
// need the full kit + DOM to mount; the behaviour itself was checked in the app against the mock, see NOTES.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web/studio', import.meta.url).pathname);
const read = (rel) => readFileSync(`${WEB}/${rel}`, 'utf8');

function handleBody(src) {
  const start = src.lastIndexOf('\n  return {');
  assert.ok(start > 0, 'page returns a handle');
  return src.slice(start);
}

function forgetBody(src) {
  const handle = handleBody(src);
  const at = handle.indexOf('forgetAgents(names = [])');
  assert.ok(at > 0, 'handle has forgetAgents(names = [])');
  const end = handle.indexOf('\n    debugState()', at);
  assert.ok(end > at, 'forgetAgents sits before debugState');
  return handle.slice(at, end);
}

test('shell still calls forgetAgents on every mounted page when agents are removed', () => {
  const shell = read('shell.mjs');
  assert.match(shell, /addEventListener\('hs:gateway-rediscovered'/);
  assert.match(shell, /typeof mounted\?\.handle\?\.forgetAgents === 'function'/);
  assert.match(shell, /mounted\.handle\.forgetAgents\(removed\)/);
});

test('Routines forgets the agent: results, request ids, editor caches, marks, runs, open inspector; re-merges and renders', () => {
  const body = forgetBody(read('pages/routines/index.mjs'));
  for (const needle of ['state.results.delete(name)', 'state.req.delete(name)', 'state.targets.delete(name)',
    'state.blueprints.delete(name)', 'state.pending.delete(key)', 'state.triggers.delete(key)', 'runsCache.delete(key)',
    'inspector.close()', 'remerge()', 'render()', 'pushBadge()']) {
    assert.ok(body.includes(needle), `routines forgetAgents: ${needle}`);
  }
});

test('Inbox forgets the agent: results, request ids, an open item of theirs; re-merges, renders, badge', () => {
  const body = forgetBody(read('pages/inbox/index.mjs'));
  for (const needle of ['state.results.delete(name)', 'state.req.delete(name)', 'closeReader({ focusRow: false, draw: false })',
    'remerge()', 'render()', 'pushBadge()']) {
    assert.ok(body.includes(needle), `inbox forgetAgents: ${needle}`);
  }
});

test('Library forgets the agent: errors, pending work, a run naming it, an open item; rebuilds the grid', () => {
  const body = forgetBody(read('pages/library/index.mjs'));
  for (const needle of ['state.errors.delete(name)', 'state.pending.profiles.delete(name)', 'stopRun({ quiet: true })',
    'inspector.close()', 'changed()', 'render()']) {
    assert.ok(body.includes(needle), `library forgetAgents: ${needle}`);
  }
});

test('the per-agent pages from fix2 keep theirs', () => {
  for (const rel of ['pages/skills/index.mjs', 'pages/memory/index.mjs', 'pages/agents/index.mjs']) {
    assert.match(read(rel), /forgetAgents\(names = \[\]\)/, rel);
  }
});
