// Capiz › Memory › Graph: the data model (pure, no DOM; node tests import it).
//
// Input is GET /api/learning/graph?profile=<agent> (HA/agent/learning_graph.py 218-256, memory-graph-inbox-library §3.2):
//   { nodes: [{ id, label, kind: 'skill'|'memory', timestamp, category, useCount, state, createdBy, pinned,
//               memorySource? }], edges: [{ source, target }], clusters: [{ category, count }],
//     memory: [{ source: 'memory'|'profile', timestamp, title, body (≤ 1200 chars), fingerprint }], stats: {…} }
// Memory ids are 'memory:<memory|profile>:<index into memory[]>:<fingerprint>'. Skill↔skill edges come from
// related_skills; memory→skill edges are lexical mentions. Everything here is defensive: a missing or odd field never
// throws, it just drops that node or edge.

export const FILTERS = Object.freeze(['all', 'used', 'learned', 'memories']);
/** Above this many nodes the tab opens in the list view and offers the map (DESIGN §6.17). */
export const LARGE_GRAPH = 500;
/** The graph payload cuts memory bodies at this length (learning_graph.py 161-185). */
export const BODY_CAP = 1200;
/** Entries in MEMORY.md / USER.md are joined by "\n§\n" (HA/tools/memory_tool_store.py 25): 3 characters each. */
export const ENTRY_JOIN = 3;
export const DEFAULT_LIMITS = Object.freeze({ memory: 2200, profile: 1375 });

const MEMORY_ID = /^memory:(memory|profile):(\d+)(?::([0-9a-f]+))?$/;

/** { source, index, fingerprint } for a memory node id, else null. */
export function parseMemoryId(id) {
  const match = MEMORY_ID.exec(String(id || ''));
  if (!match) return null;
  return { source: match[1], index: Number(match[2]), fingerprint: match[3] || '' };
}

function str(value) {
  return typeof value === 'string' ? value : (value === null || value === undefined ? '' : String(value));
}

function count(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Epoch milliseconds from epoch seconds or milliseconds; null when unreadable. */
export function toMillis(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n < 1e11 ? Math.round(n * 1000) : Math.round(n);
}

function compareText(a, b) {
  const x = str(a).toLowerCase();
  const y = str(b).toLowerCase();
  if (x < y) return -1;
  if (x > y) return 1;
  return str(a) < str(b) ? -1 : (str(a) > str(b) ? 1 : 0);
}

/** Skills in a category, in "list order": most used first, then by name. */
export function compareSkills(a, b) {
  return (b.useCount - a.useCount) || compareText(a.label, b.label) || compareText(a.id, b.id);
}

/**
 * Normalise the graph payload. Returns
 *   { nodes, byId, edges, neighbors, edgesOf, categories: [{category, count}], cards, counts, stats, empty }.
 */
export function normalizeGraph(payload) {
  const doc = payload && typeof payload === 'object' ? payload : {};
  const rawNodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const rawEdges = Array.isArray(doc.edges) ? doc.edges : [];
  const rawCards = Array.isArray(doc.memory) ? doc.memory : [];
  const nodes = [];
  const byId = new Map();
  const cards = new Map();

  for (const raw of rawNodes) {
    if (!raw || typeof raw !== 'object') continue;
    const id = str(raw.id).trim();
    if (!id || byId.has(id)) continue;
    const parsed = parseMemoryId(id);
    const isMemory = raw.kind === 'memory' || (raw.kind !== 'skill' && Boolean(parsed));
    let node;
    if (isMemory) {
      const source = raw.memorySource === 'profile' || parsed?.source === 'profile' ? 'profile' : 'memory';
      const index = parsed ? parsed.index : nodes.filter((n) => n.kind === 'memory').length;
      const card = rawCards[index] && typeof rawCards[index] === 'object' ? rawCards[index] : null;
      const label = str(raw.label).trim() || str(card?.title).trim() || id;
      node = {
        id, kind: 'memory', label, category: 'memory', source, index,
        fingerprint: parsed?.fingerprint || str(card?.fingerprint),
        useCount: 0, state: 'active', createdBy: 'memory', pinned: false,
        timestamp: toMillis(raw.timestamp ?? card?.timestamp),
      };
      if (card) cards.set(id, { title: str(card.title), body: str(card.body), source: card.source === 'profile' ? 'profile' : source, fingerprint: str(card.fingerprint) });
    } else {
      const category = str(raw.category).trim() || 'skills';
      node = {
        id, kind: 'skill', label: str(raw.label).trim() || id, category,
        useCount: count(raw.useCount), state: str(raw.state).trim() || 'active',
        createdBy: raw.createdBy === null || raw.createdBy === undefined ? null : str(raw.createdBy),
        pinned: raw.pinned === true, timestamp: toMillis(raw.timestamp),
      };
    }
    nodes.push(node);
    byId.set(id, node);
  }

  const edges = [];
  const seen = new Set();
  const neighbors = new Map(nodes.map((node) => [node.id, new Set()]));
  const edgesOf = new Map(nodes.map((node) => [node.id, []]));
  for (const raw of rawEdges) {
    if (!raw || typeof raw !== 'object') continue;
    let source = str(raw.source);
    let target = str(raw.target);
    if (!source || !target || source === target || !byId.has(source) || !byId.has(target)) continue;
    const a = byId.get(source);
    const b = byId.get(target);
    if (a.kind === 'memory' && b.kind === 'memory') continue;
    let kind = 'related';
    if (a.kind === 'memory' || b.kind === 'memory') {
      kind = 'mention';
      if (b.kind === 'memory') [source, target] = [target, source];   // memory first
    } else if (target < source) {
      [source, target] = [target, source];                           // related links are undirected
    }
    const key = `${source}\u0000${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const edge = { id: key, source, target, kind };
    edgesOf.get(source).push(edges.length);
    edgesOf.get(target).push(edges.length);
    edges.push(edge);
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
  }

  const perCategory = new Map();
  for (const node of nodes) if (node.kind === 'skill') perCategory.set(node.category, (perCategory.get(node.category) || 0) + 1);
  const categories = [...perCategory.entries()]
    .map(([category, n]) => ({ category, count: n }))
    .sort((a, b) => (b.count - a.count) || compareText(a.category, b.category));

  const skills = nodes.filter((node) => node.kind === 'skill').length;
  const memories = nodes.length - skills;
  return {
    nodes,
    byId,
    edges,
    neighbors,
    edgesOf,
    categories,
    cards,
    counts: {
      nodes: nodes.length,
      skills,
      memories,
      categories: categories.length,
      related: edges.filter((edge) => edge.kind === 'related').length,
      mentions: edges.filter((edge) => edge.kind === 'mention').length,
    },
    stats: doc.stats && typeof doc.stats === 'object' ? doc.stats : {},
    empty: nodes.length === 0,
  };
}

/** Whether a node passes a filter: all | used (used skills) | learned (agent-made or taught skills) | memories. */
export function matchesFilter(node, filter) {
  if (!node) return false;
  switch (filter) {
    case 'used': return node.kind === 'skill' && node.useCount > 0;
    case 'learned': return node.kind === 'skill' && (node.createdBy === 'agent' || node.createdBy === 'learn');
    case 'memories': return node.kind === 'memory';
    default: return true;
  }
}

/** The ids that pass the filter. */
export function visibleSet(model, filter = 'all') {
  const out = new Set();
  for (const node of model?.nodes || []) if (matchesFilter(node, filter)) out.add(node.id);
  return out;
}

/** Edges whose two ends are both visible. */
export function visibleEdges(model, visible) {
  return (model?.edges || []).filter((edge) => visible.has(edge.source) && visible.has(edge.target));
}

/** Search terms: lower-case words (empty query → []). */
export function searchTerms(query) {
  return str(query).toLowerCase().split(/\s+/).map((term) => term.trim()).filter(Boolean);
}

function haystack(model, node) {
  const parts = [node.label, node.id, node.category];
  if (node.kind === 'memory') {
    parts.push(node.source === 'profile' ? 'user profile user.md' : 'memory memory.md');
    const card = model?.cards?.get(node.id);
    if (card) parts.push(card.title, card.body);
  }
  return parts.join('\n').toLowerCase();
}

/** True when every term occurs in the node's name, id, category or (memories) text. */
export function matchesSearch(model, node, terms) {
  if (!terms.length) return true;
  const text = haystack(model, node);
  return terms.every((term) => text.includes(term));
}

/** Ids among `within` (default: all) that match the query; null when the query is empty. */
export function searchMatches(model, query, within = null) {
  const terms = searchTerms(query);
  if (!terms.length) return null;
  const out = new Set();
  for (const node of model?.nodes || []) {
    if (within && !within.has(node.id)) continue;
    if (matchesSearch(model, node, terms)) out.add(node.id);
  }
  return out;
}

/** Every node id in list order: categories (largest first), skills most used first, then MEMORY.md, then USER.md. */
export function listOrder(model) {
  const order = [];
  for (const group of listGroups(model)) for (const node of group.nodes) order.push(node.id);
  return order;
}

/**
 * Groups for the list view (and the keyboard order of the map). `visible` and `matches` (Sets) narrow the nodes;
 * empty groups are dropped. → [{ key, kind: 'category'|'memory'|'profile', category, nodes }]
 */
export function listGroups(model, visible = null, matches = null) {
  const keep = (node) => (!visible || visible.has(node.id)) && (!matches || matches.has(node.id));
  const groups = [];
  for (const { category } of model?.categories || []) {
    const nodes = model.nodes.filter((node) => node.kind === 'skill' && node.category === category && keep(node)).sort(compareSkills);
    if (nodes.length) groups.push({ key: `category:${category}`, kind: 'category', category, nodes });
  }
  for (const source of ['memory', 'profile']) {
    const nodes = (model?.nodes || []).filter((node) => node.kind === 'memory' && node.source === source && keep(node))
      .sort((a, b) => (a.index - b.index) || compareText(a.id, b.id));
    if (nodes.length) groups.push({ key: `source:${source}`, kind: source, category: 'memory', nodes });
  }
  return groups;
}

/** Counts of what is visible: { skills, categories, memories }. */
export function summaryCounts(model, visible) {
  const cats = new Set();
  let skills = 0;
  let memories = 0;
  for (const node of model?.nodes || []) {
    if (visible && !visible.has(node.id)) continue;
    if (node.kind === 'skill') { skills += 1; cats.add(node.category); } else memories += 1;
  }
  return { skills, categories: cats.size, memories };
}

/** A category folder name for display: "software-development" → "Software development". */
export function categoryTitle(category) {
  const text = str(category).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Shorten a label to `max` characters on a word boundary when it can, with an ellipsis. */
export function shortLabel(label, max = 30) {
  const text = str(label).replace(/\s+/g, ' ').trim().replace(/…$/, '');
  if (text.length <= max) return str(label).trim();
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

/** The translation key for where a skill came from. */
export function originKey(createdBy) {
  if (createdBy === 'agent') return 'bySkillAgent';
  if (createdBy === 'learn') return 'bySkillLearn';
  if (createdBy === 'user') return 'bySkillUser';
  return 'bySkillOther';
}

/** Neighbours of a node split by relation: { related: [skill], mentions: [skill], mentionedBy: [memory] }. */
export function relationsOf(model, id) {
  const node = model?.byId?.get(id);
  const out = { related: [], mentions: [], mentionedBy: [] };
  if (!node) return out;
  for (const index of model.edgesOf.get(id) || []) {
    const edge = model.edges[index];
    const otherId = edge.source === id ? edge.target : edge.source;
    const other = model.byId.get(otherId);
    if (!other) continue;
    if (edge.kind === 'related') out.related.push(other);
    else if (node.kind === 'memory') out.mentions.push(other);
    else out.mentionedBy.push(other);
  }
  out.related.sort(compareSkills);
  out.mentions.sort(compareSkills);
  out.mentionedBy.sort((a, b) => (a.source === b.source ? a.index - b.index : (a.source === 'memory' ? -1 : 1)));
  return out;
}

/**
 * After a re-read: the same id, or (positional, right after this page edited that memory) the entry at the same place
 * in the same file, since an edit gives the memory a new fingerprint; null when it is gone.
 */
export function reselectId(model, oldId, { positional = true } = {}) {
  if (!oldId || !model?.byId) return null;
  if (model.byId.has(oldId)) return oldId;
  if (!positional) return null;
  const parsed = parseMemoryId(oldId);
  if (!parsed) return null;
  for (const node of model.nodes) {
    if (node.kind === 'memory' && node.source === parsed.source && node.index === parsed.index) return node.id;
  }
  return null;
}

/** Hermes' "memory node id is stale — refresh the graph" refusal (learning_mutations.py 27-82). */
export function isStaleMessage(message) {
  return /\bstale\b/i.test(str(message));
}

/**
 * The budget pre-check for a memory edit (HA/agent/learning_mutations.py 111-113): the file's entries joined by
 * "\n§\n" must stay within the limit. Uses the graph cards; exact while every body is under the 1200-character cap.
 * → { total, over, exact, empty, ok }
 */
export function budgetEstimate(model, id, text, limit) {
  const parsed = parseMemoryId(id);
  const source = parsed?.source || 'memory';
  const cap = Number(limit) > 0 ? Number(limit) : DEFAULT_LIMITS[source];
  const mine = str(text).trim();
  let total = 0;
  let n = 0;
  let exact = true;
  let found = false;
  for (const node of model?.nodes || []) {
    if (node.kind !== 'memory' || node.source !== source) continue;
    const card = model.cards.get(node.id);
    const body = node.id === id ? mine : str(card?.body);
    if (node.id === id) found = true;
    else if (!card || body.length >= BODY_CAP) exact = false;
    total += body.length;
    n += 1;
  }
  if (!found) { total += mine.length; n += 1; exact = false; }
  total += ENTRY_JOIN * Math.max(0, n - 1);
  const over = Math.max(0, total - cap);
  const empty = !mine;
  return { total, over, exact, empty, ok: !empty && over === 0, limit: cap };
}

/** The `description:` line of a SKILL.md front matter (plain text), or ''. */
export function frontmatterDescription(content) {
  const text = String(content || '');
  if (!text.startsWith('---')) return '';
  const end = text.indexOf('\n---', 3);
  if (end < 0) return '';
  const match = /^description:\s*(.+)$/m.exec(text.slice(3, end));
  if (!match) return '';
  return match[1].trim().replace(/^(['"])(.*)\1$/, '$2').slice(0, 400);
}
