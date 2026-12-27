// P-memgraph test fixtures: invented graph payloads shaped like GET /api/learning/graph.
const CATS = ['research', 'software', 'household', 'cooking', 'family', 'finance', 'travel', 'health', 'writing',
  'music', 'garden', 'school', 'skills'];

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** A payload with `skills` skill nodes over `cats` categories, `memories` memory cards and related/mention edges. */
export function makePayload({ skills = 30, cats = 6, memories = 12, seed = 7 } = {}) {
  const rand = lcg(seed);
  const nodes = [];
  const edges = [];
  const memory = [];
  for (let i = 0; i < skills; i += 1) {
    const category = CATS[i % Math.min(cats, CATS.length)];
    nodes.push({
      id: `skill-${String(i).padStart(3, '0')}`, label: `skill-${i}`, kind: 'skill', timestamp: 1797000000 + i * 3600,
      category, useCount: Math.floor(rand() * rand() * 40), state: i % 11 === 5 ? 'stale' : 'active',
      createdBy: ['agent', 'learn', 'user', null][i % 4], pinned: i % 17 === 3,
    });
  }
  for (let i = 0; i < skills; i += 1) {
    const j = Math.floor(rand() * skills);
    if (j !== i) edges.push({ source: nodes[i].id, target: nodes[j].id });
  }
  for (let m = 0; m < memories; m += 1) {
    const source = m < Math.ceil(memories * 0.6) ? 'memory' : 'profile';
    const fp = (0x100000000000 + m * 7919).toString(16).slice(-12);
    const id = `memory:${source}:${m}:${fp}`;
    const body = `Entry ${m} about ${CATS[m % CATS.length]} and a few words more.`;
    memory.push({ source, timestamp: 1797777000 + m, title: body.slice(0, 80), body, fingerprint: fp });
    nodes.push({ id, label: body.slice(0, 80), kind: 'memory', memorySource: source, timestamp: 1797777000 + m,
      category: 'memory', useCount: 0, state: 'active', createdBy: 'memory', pinned: false });
    if (skills) {
      edges.push({ source: id, target: nodes[Math.floor(rand() * skills)].id });
      if (m % 2) edges.push({ source: id, target: nodes[Math.floor(rand() * skills)].id });
    }
  }
  return { nodes, edges, clusters: [], memory, stats: { nodes: skills, memory_nodes: memories } };
}
