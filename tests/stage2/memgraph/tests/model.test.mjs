// P-memgraph: model.mjs (normalising the learning graph, filters, search, list order, relations, budget pre-check).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGraph, parseMemoryId, matchesFilter, visibleSet, visibleEdges, searchMatches, searchTerms, listOrder,
  listGroups, summaryCounts, relationsOf, reselectId, budgetEstimate, categoryTitle, shortLabel, originKey,
  isStaleMessage, frontmatterDescription, toMillis, LARGE_GRAPH, FILTERS,
} from '../../../../Capiz/Web/studio/pages/memory/graph/model.mjs';
import { makePayload } from './fixtures.mjs';

const skill = (id, extra = {}) => ({ id, label: id, kind: 'skill', category: 'research', useCount: 0, state: 'active', createdBy: null, pinned: false, timestamp: 1797000000, ...extra });

function small() {
  const memory = [
    { source: 'memory', timestamp: 1797777000, title: 'Lab notes go in the lab log', body: 'Lab notes go in the lab log every evening.', fingerprint: 'aaaaaaaaaaaa' },
    { source: 'memory', timestamp: 1797777001, title: 'Budget review on the first', body: 'Budget review on the first Monday.', fingerprint: 'bbbbbbbbbbbb' },
    { source: 'profile', timestamp: 1797777002, title: 'Prefers short answers', body: 'Prefers short answers and lists.', fingerprint: 'cccccccccccc' },
  ];
  return {
    nodes: [
      skill('lab-log', { useCount: 3, createdBy: 'agent' }),
      skill('paper-notes', { useCount: 6, createdBy: 'learn' }),
      skill('reading-list', { useCount: 0, createdBy: 'agent' }),
      skill('budget-tracker', { category: 'finance', useCount: 11, createdBy: 'agent', pinned: true }),
      skill('pantry', { category: '', useCount: 7, createdBy: null }),
      skill('old-thing', { category: 'finance', useCount: 1, state: 'stale', createdBy: 'user' }),
      { id: 'memory:memory:0:aaaaaaaaaaaa', label: 'Lab notes go in the lab log', kind: 'memory', memorySource: 'memory', timestamp: 1797777000, category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false },
      { id: 'memory:memory:1:bbbbbbbbbbbb', label: 'Budget review on the first', kind: 'memory', memorySource: 'memory', timestamp: 1797777001, category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false },
      { id: 'memory:profile:2:cccccccccccc', label: 'Prefers short answers', kind: 'memory', memorySource: 'profile', timestamp: 1797777002, category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false },
      null, 'junk', { label: 'no id' }, skill('lab-log'),
    ],
    edges: [
      { source: 'paper-notes', target: 'lab-log' },
      { source: 'lab-log', target: 'paper-notes' },                // duplicate, other direction
      { source: 'lab-log', target: 'missing' },                    // unknown end
      { source: 'budget-tracker', target: 'old-thing' },
      { source: 'memory:memory:0:aaaaaaaaaaaa', target: 'lab-log' },
      { source: 'budget-tracker', target: 'memory:memory:1:bbbbbbbbbbbb' },   // memory second: flipped
      { source: 'memory:memory:0:aaaaaaaaaaaa', target: 'memory:profile:2:cccccccccccc' },   // memory↔memory: dropped
      { source: 'lab-log', target: 'lab-log' },
    ],
    clusters: [],
    memory,
    stats: { nodes: 6 },
  };
}

test('normalizeGraph keeps good nodes, binds memory cards and types edges', () => {
  const model = normalizeGraph(small());
  assert.equal(model.counts.nodes, 9);
  assert.equal(model.counts.skills, 6);
  assert.equal(model.counts.memories, 3);
  assert.equal(model.byId.get('pantry').category, 'skills', 'uncategorised skills fall in "skills" as on disk');
  assert.equal(model.byId.get('memory:profile:2:cccccccccccc').source, 'profile');
  assert.equal(model.byId.get('memory:memory:1:bbbbbbbbbbbb').index, 1);
  assert.equal(model.cards.get('memory:memory:0:aaaaaaaaaaaa').body, 'Lab notes go in the lab log every evening.');
  assert.equal(model.byId.get('lab-log').timestamp, 1797000000 * 1000);
  assert.deepEqual(model.edges.map((e) => [e.source, e.target, e.kind]), [
    ['lab-log', 'paper-notes', 'related'],
    ['budget-tracker', 'old-thing', 'related'],
    ['memory:memory:0:aaaaaaaaaaaa', 'lab-log', 'mention'],
    ['memory:memory:1:bbbbbbbbbbbb', 'budget-tracker', 'mention'],
  ]);
  assert.equal(model.counts.related, 2);
  assert.equal(model.counts.mentions, 2);
  assert.deepEqual(model.categories, [
    { category: 'research', count: 3 }, { category: 'finance', count: 2 }, { category: 'skills', count: 1 },
  ]);
  assert.ok(model.neighbors.get('lab-log').has('paper-notes'));
  assert.ok(model.neighbors.get('lab-log').has('memory:memory:0:aaaaaaaaaaaa'));
  assert.equal(model.empty, false);
});

test('normalizeGraph survives empty and odd payloads', () => {
  for (const payload of [null, undefined, {}, { nodes: 'x', edges: 5 }, { nodes: [], edges: [], memory: [] }]) {
    const model = normalizeGraph(payload);
    assert.equal(model.empty, true);
    assert.equal(model.counts.nodes, 0);
    assert.deepEqual(listOrder(model), []);
  }
});

test('parseMemoryId and toMillis', () => {
  assert.deepEqual(parseMemoryId('memory:profile:12:0123456789ab'), { source: 'profile', index: 12, fingerprint: '0123456789ab' });
  assert.deepEqual(parseMemoryId('memory:memory:3'), { source: 'memory', index: 3, fingerprint: '' });
  assert.equal(parseMemoryId('lab-log'), null);
  assert.equal(parseMemoryId('memory:other:1:ab'), null);
  assert.equal(toMillis(1797000000), 1797000000000);
  assert.equal(toMillis(1797000000000), 1797000000000);
  assert.equal(toMillis(null), null);
  assert.equal(toMillis('x'), null);
});

test('filters: all, used, learned, memories', () => {
  const model = normalizeGraph(small());
  assert.deepEqual(FILTERS, ['all', 'used', 'learned', 'memories']);
  assert.equal(visibleSet(model, 'all').size, 9);
  assert.deepEqual([...visibleSet(model, 'used')].sort(), ['budget-tracker', 'lab-log', 'old-thing', 'pantry', 'paper-notes']);
  assert.deepEqual([...visibleSet(model, 'learned')].sort(), ['budget-tracker', 'lab-log', 'paper-notes', 'reading-list']);
  assert.deepEqual([...visibleSet(model, 'memories')].sort(), ['memory:memory:0:aaaaaaaaaaaa', 'memory:memory:1:bbbbbbbbbbbb', 'memory:profile:2:cccccccccccc']);
  assert.equal(matchesFilter(null, 'all'), false);
  assert.equal(matchesFilter(model.byId.get('reading-list'), 'used'), false, 'an unused skill is not "used"');
  assert.equal(matchesFilter(model.byId.get('old-thing'), 'learned'), false, 'a user-made skill learned only by use is not "learned"');
  // An edge shows only when both ends show.
  assert.equal(visibleEdges(model, visibleSet(model, 'used')).length, 2);
  assert.equal(visibleEdges(model, visibleSet(model, 'memories')).length, 0);
  assert.deepEqual(summaryCounts(model, visibleSet(model, 'learned')), { skills: 4, categories: 2, memories: 0 });
  assert.deepEqual(summaryCounts(model, null), { skills: 6, categories: 3, memories: 3 });
});

test('search: every term, case-insensitive, memory text included, within the filter', () => {
  const model = normalizeGraph(small());
  assert.deepEqual(searchTerms('  Lab   LOG '), ['lab', 'log']);
  assert.equal(searchMatches(model, ''), null);
  assert.equal(searchMatches(model, '   '), null);
  assert.deepEqual([...searchMatches(model, 'lab log')].sort(), ['lab-log', 'memory:memory:0:aaaaaaaaaaaa']);
  assert.deepEqual([...searchMatches(model, 'EVENING')], ['memory:memory:0:aaaaaaaaaaaa'], 'memory body text is searched');
  assert.deepEqual([...searchMatches(model, 'finance')].sort(), ['budget-tracker', 'old-thing'], 'category matches');
  assert.deepEqual([...searchMatches(model, 'user profile')], ['memory:profile:2:cccccccccccc'], 'file name words match');
  assert.deepEqual([...searchMatches(model, 'lab', visibleSet(model, 'memories'))], ['memory:memory:0:aaaaaaaaaaaa']);
  assert.equal(searchMatches(model, 'nothing-like-this').size, 0);
});

test('list order: biggest category first, most used first, then MEMORY.md then USER.md', () => {
  const model = normalizeGraph(small());
  assert.deepEqual(listOrder(model), [
    'paper-notes', 'lab-log', 'reading-list',
    'budget-tracker', 'old-thing',
    'pantry',
    'memory:memory:0:aaaaaaaaaaaa', 'memory:memory:1:bbbbbbbbbbbb',
    'memory:profile:2:cccccccccccc',
  ]);
  const groups = listGroups(model, visibleSet(model, 'used'), searchMatches(model, 'e'));
  assert.deepEqual(groups.map((g) => [g.key, g.nodes.length]), [['category:research', 2], ['category:finance', 2]], 'pantry (category skills) has no "e"');
  assert.deepEqual(listGroups(model, new Set()), []);
});

test('relations split into related, mentions and mentioned-by', () => {
  const model = normalizeGraph(small());
  const lab = relationsOf(model, 'lab-log');
  assert.deepEqual(lab.related.map((n) => n.id), ['paper-notes']);
  assert.deepEqual(lab.mentionedBy.map((n) => n.id), ['memory:memory:0:aaaaaaaaaaaa']);
  assert.deepEqual(lab.mentions, []);
  const mem = relationsOf(model, 'memory:memory:1:bbbbbbbbbbbb');
  assert.deepEqual(mem.mentions.map((n) => n.id), ['budget-tracker']);
  assert.deepEqual(relationsOf(model, 'nope'), { related: [], mentions: [], mentionedBy: [] });
});

test('reselect: same id, or the memory at the same place after its text changed', () => {
  const model = normalizeGraph(small());
  assert.equal(reselectId(model, 'lab-log'), 'lab-log');
  assert.equal(reselectId(model, 'memory:memory:1:ffffffffffff'), 'memory:memory:1:bbbbbbbbbbbb');
  assert.equal(reselectId(model, 'memory:profile:9:ffffffffffff'), null);
  assert.equal(reselectId(model, 'memory:memory:1:ffffffffffff', { positional: false }), null, 'after a delete or an outside change, no stand-in');
  assert.equal(reselectId(model, 'gone-skill'), null);
  assert.equal(reselectId(model, null), null);
});

test('budget pre-check: sum of entries + 3 per join, exact under the 1200 cap', () => {
  const model = normalizeGraph(small());
  const id = 'memory:memory:0:aaaaaaaaaaaa';
  const other = 'Budget review on the first Monday.'.length;
  const check = budgetEstimate(model, id, 'abc', 100);
  assert.equal(check.total, 3 + other + 3);
  assert.equal(check.exact, true);
  assert.equal(check.ok, true);
  const over = budgetEstimate(model, id, 'x'.repeat(80), 100);
  assert.equal(over.over, 80 + other + 3 - 100);
  assert.equal(over.ok, false);
  assert.equal(budgetEstimate(model, id, '   ', 100).empty, true);
  assert.equal(budgetEstimate(model, id, '  padded  ', 100).total, 'padded'.length + other + 3, 'the edit is stripped');
  // A body at the 1200 cap makes the figure approximate.
  const payload = small();
  payload.memory[1].body = 'y'.repeat(1200);
  const capped = budgetEstimate(normalizeGraph(payload), id, 'abc', 5000);
  assert.equal(capped.exact, false);
  // USER.md uses its own default limit.
  assert.equal(budgetEstimate(model, 'memory:profile:2:cccccccccccc', 'hi').limit, 1375);
});

test('display helpers', () => {
  assert.equal(categoryTitle('software-development'), 'Software development');
  assert.equal(categoryTitle('skills'), 'Skills');
  assert.equal(categoryTitle(''), '');
  assert.equal(shortLabel('short'), 'short');
  assert.equal(shortLabel('Bin day is Tuesday night: black bin every week', 26), 'Bin day is Tuesday night…');
  assert.ok(shortLabel('x'.repeat(50), 20).length <= 21);
  assert.equal(originKey('agent'), 'bySkillAgent');
  assert.equal(originKey('learn'), 'bySkillLearn');
  assert.equal(originKey('user'), 'bySkillUser');
  assert.equal(originKey(null), 'bySkillOther');
  assert.equal(isStaleMessage('memory node id is stale — refresh the graph'), true);
  assert.equal(isStaleMessage('MEMORY.md write failed'), false);
  assert.equal(frontmatterDescription('---\nname: a\ndescription: "Plan the week."\n---\n# A'), 'Plan the week.');
  assert.equal(frontmatterDescription('# No front matter'), '');
  assert.equal(LARGE_GRAPH, 500);
});

test('a big invented payload normalises quickly and keeps its counts', () => {
  const started = performance.now();
  const model = normalizeGraph(makePayload({ skills: 900, cats: 13, memories: 50 }));
  const ms = performance.now() - started;
  assert.equal(model.counts.nodes, 950);
  assert.equal(model.counts.categories, 13);
  assert.ok(ms < 150, `normalise took ${ms.toFixed(1)} ms`);
});
