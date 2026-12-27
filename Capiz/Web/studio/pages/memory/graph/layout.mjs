// Capiz › Memory › Graph: the map layout (pure and deterministic, no DOM; node tests import it).
//
// Capiz's own layout (DESIGN §6.6, §8: no time rings, no diamonds):
//   1. Each skill category is laid out on its own: skills are dropped onto a golden-angle spiral, most used first
//      (so busy skills sit in the middle), each at the first spot where it doesn't touch a placed one; a short
//      relaxation then pulls related skills together and pushes overlaps apart.
//   2. The category discs are packed around the largest one, preferring spots close to the centre (an elliptical
//      measure, so the pack is wider than tall like the window) and close to categories they share links with.
//   3. Memories sit on two outer arcs: MEMORY.md entries on the right, USER.md entries on the left, ordered so their
//      dotted mention lines run roughly level; extra rings open further out when an arc is full.
// The same input always gives the same coordinates: no randomness, ties broken by id, positions rounded to 0.01.

import { compareSkills, shortLabel } from './model.mjs';

export const SKILL_MIN_R = 6;
export const SKILL_MAX_R = 26;
export const MEMORY_SIZE = 12;          // the side of a memory's rounded square
const NODE_GAP = 7;                     // free space between two skills on a big map (labels by zoom level)
const LABEL_GAP = 24;                   // …and on a small map, where every skill shows its name underneath
const LABEL_ROOM_MAX = 60;              // up to this many skills, keep room for every label
const LABEL_HEIGHT = 16;                // a label line under a skill (11 px text and its offset)
const SPIRAL_STEP = 2.4;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const HULL_PAD = 15;                    // a category's soft outline sits this far outside its skills
const CLUSTER_GAP = 30;
const CLUSTER_GAP_LABELS = 44;
const ARC_MARGIN = 44;                  // from the cluster pack to the memory arcs
const ARC_SPACING = 26;                 // between two memories on an arc (at least)
const ARC_SPACING_MAX = 36;             // …and at most, when a short arc has room to spread
const ARC_RING = 34;                    // between two memory rings
const ARC_MAX_ANGLE = (68 * Math.PI) / 180;
const ARC_MIN_A = 160;                  // the arcs keep at least this far from the middle
const ARC_WINDOW = 40;                  // vertical window when an arc looks for the pack's edge
export const MEMORY_LABEL_CHARS = 26;   // memory labels on the map are cut to this many characters

/** 32-bit FNV-1a of a string (stable seed). */
export function hashString(value) {
  let hash = 2166136261;
  const text = String(value ?? '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const round = (value) => Math.round(value * 100) / 100;

/** A skill's radius grows with use (square root, capped); stale or archived skills are drawn smaller. */
export function nodeRadius(node) {
  if (!node || node.kind === 'memory') return MEMORY_SIZE / 2;
  const uses = Math.max(0, Math.min(400, Number(node.useCount) || 0));
  let r = SKILL_MIN_R + 2.5 * Math.sqrt(uses);
  r = Math.min(SKILL_MAX_R, r);
  if (node.state === 'stale' || node.state === 'archived') r = Math.max(4.5, r * 0.76);
  return round(r);
}

/** A uniform grid for neighbour lookups (collision checks stay O(n)). */
function createGrid(cell) {
  const cells = new Map();
  const key = (cx, cy) => `${cx},${cy}`;
  return {
    add(item) {
      const k = key(Math.floor(item.x / cell), Math.floor(item.y / cell));
      let list = cells.get(k);
      if (!list) { list = []; cells.set(k, list); }
      list.push(item);
    },
    near(x, y, fn) {
      const cx = Math.floor(x / cell);
      const cy = Math.floor(y / cell);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const list = cells.get(key(cx + dx, cy + dy));
          if (!list) continue;
          for (const item of list) if (fn(item) === true) return true;
        }
      }
      return false;
    },
  };
}

/** The width a label needs at zoom 1 (11 px system font, about 6.1 px a character), for the roomy layout. */
export function labelWidth(label) {
  return Math.round(shortLabel(label, 28).length * 6.1 + 6);
}

/**
 * A node's footprint. Roomy maps reserve the label under each skill, so the footprint is a box (circle plus label);
 * big maps use the circle alone (labels follow the zoom level there).
 */
function footprint(node, roomy) {
  const r = nodeRadius(node);
  if (!roomy) return { r, hw: r, top: r, bottom: r, box: false };
  const hw = Math.max(r, labelWidth(node.label) / 2);
  return { r, hw, top: r, bottom: r + LABEL_HEIGHT, box: true };
}

/** How far two footprints overlap (gap included): null when they don't, else the push to apply to p. */
function overlapOf(p, q, gap) {
  if (!p.box) {
    let dx = p.x - q.x;
    let dy = p.y - q.y;
    let dist = Math.hypot(dx, dy);
    const need = p.r + q.r + gap;
    if (dist >= need - 0.05) return null;
    if (dist < 0.001) { const a = (hashString(p.id) % 628) / 100; dx = Math.cos(a); dy = Math.sin(a); dist = 1; }
    const push = (need - dist) / dist;
    return { x: dx * push, y: dy * push };
  }
  const gx = gap * 0.45;
  const gy = gap * 0.3;
  const ox = Math.min(p.x + p.hw, q.x + q.hw) - Math.max(p.x - p.hw, q.x - q.hw) + gx;
  const oy = Math.min(p.y + p.bottom, q.y + q.bottom) - Math.max(p.y - p.top, q.y - q.top) + gy;
  if (ox <= 0.05 || oy <= 0.05) return null;
  if (ox < oy) {
    const sign = p.x === q.x ? ((hashString(p.id) & 1) ? 1 : -1) : Math.sign(p.x - q.x);
    return { x: sign * ox, y: 0 };
  }
  const sign = p.y === q.y ? ((hashString(p.id) & 2) ? 1 : -1) : Math.sign(p.y - q.y);
  return { x: 0, y: sign * oy };
}

/** Lay out one category around (0, 0). → { points: [{ id, x, y, r, hw, top, bottom, box }], radius } */
function layoutCluster(members, edges, seed, roomy = false) {
  const points = [];
  if (!members.length) return { points, radius: 0 };
  const gap = roomy ? LABEL_GAP : NODE_GAP;
  const shapes = members.map((node) => footprint(node, roomy));
  const extent = shapes.reduce((m, f) => Math.max(m, 2 * f.hw, f.top + f.bottom), 2 * SKILL_MIN_R);
  const cell = extent + gap + 2;
  const grid = createGrid(cell);
  const phase = ((hashString(seed) % 3600) / 3600) * Math.PI * 2;
  const step = roomy ? SPIRAL_STEP * 1.6 : SPIRAL_STEP;
  let t = 0;
  members.forEach((node, i) => {
    const shape = shapes[i];
    for (let tt = Math.max(0, t - 30); ; tt += 1) {
      const angle = phase + tt * GOLDEN;
      const radius = step * Math.sqrt(tt);
      const candidate = { id: node.id, x: Math.cos(angle) * radius * (roomy ? 1.35 : 1), y: Math.sin(angle) * radius, ...shape };
      if (!grid.near(candidate.x, candidate.y, (other) => overlapOf(candidate, other, gap) !== null)) {
        points.push(candidate);
        grid.add(candidate);
        t = tt;
        break;
      }
    }
  });

  // Relaxation: related skills pull together, a soft pull to the centre, overlaps pushed apart; then collision-only
  // passes until nothing overlaps (capped), so springs never leave skills on top of each other.
  const index = new Map(points.map((point, i) => [point.id, i]));
  const links = edges.map((edge) => [index.get(edge.source), index.get(edge.target)]).filter(([a, b]) => a !== undefined && b !== undefined);
  const n = points.length;
  const iterations = n <= 1 ? 0 : (n > 250 ? 34 : n > 80 ? 50 : 70);
  const springScale = Math.min(1, 60 / n);   // big categories keep their spiral; springs only nudge
  const maxPasses = n <= 1 ? 0 : iterations + (n > 150 ? 160 : 60);
  for (let it = 0; it < maxPasses; it += 1) {
    const springs = it < iterations;
    const alpha = springs ? 0.15 + 0.85 * (1 - it / iterations) : 0;
    if (springs) for (const [a, b] of links) {
      const p = points[a];
      const q = points[b];
      let dx = q.x - p.x;
      let dy = q.y - p.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const target = (roomy ? p.hw + q.hw : p.r + q.r) + gap * 1.6;
      if (dist <= target) continue;
      const pull = ((dist - target) / dist) * 0.06 * alpha * springScale;
      dx *= pull; dy *= pull;
      p.x += dx; p.y += dy;
      q.x -= dx; q.y -= dy;
    }
    if (springs) for (const p of points) { p.x -= p.x * 0.01 * alpha * springScale; p.y -= p.y * 0.01 * alpha * springScale; }
    const live = createGrid(cell);
    let overlaps = 0;
    for (let i = 0; i < n; i += 1) {
      const p = points[i];
      live.near(p.x, p.y, (q) => {
        const push = overlapOf(p, q, gap);
        if (!push) return false;
        overlaps += 1;
        p.x += push.x * 0.55; p.y += push.y * 0.55;
        q.x -= push.x * 0.55; q.y -= push.y * 0.55;
        return false;
      });
      live.add(p);
    }
    if (!springs && !overlaps) break;
  }
  let cx = 0;
  let cy = 0;
  for (const p of points) { cx += p.x; cy += p.y; }
  cx /= n; cy /= n;
  let radius = 0;
  for (const p of points) {
    p.x -= cx; p.y -= cy;
    const far = p.box
      ? Math.hypot(Math.abs(p.x) + p.hw, Math.max(Math.abs(p.y - p.top), Math.abs(p.y + p.bottom)))
      : Math.hypot(p.x, p.y) + p.r;
    radius = Math.max(radius, far);
  }
  return { points, radius: radius + HULL_PAD };
}

/** Andrew's monotone chain; points [[x, y]] → hull counter-clockwise without the closing point. */
export function convexHull(points) {
  const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length <= 2) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function hullFor(points) {
  const samples = [];
  const steps = 12;
  for (const p of points) {
    for (let k = 0; k < steps; k += 1) {
      const angle = (k / steps) * Math.PI * 2;
      samples.push([p.x + Math.cos(angle) * (p.r + HULL_PAD), p.y + Math.sin(angle) * (p.r + HULL_PAD)]);
    }
    if (p.box) {                       // the outline also wraps the name under the skill
      const half = p.hw + HULL_PAD * 0.55;
      const low = p.y + p.bottom + HULL_PAD * 0.45;
      const high = p.y - p.r - HULL_PAD * 0.55;
      samples.push([p.x - half, low], [p.x + half, low], [p.x - half, high], [p.x + half, high]);
    }
  }
  return convexHull(samples).map(([x, y]) => [round(x), round(y)]);
}

/** Pack the category discs (largest first) close to the centre and to linked categories. Mutates cx, cy. */
function packClusters(clusters, linkWeight, aspect, clusterGap = CLUSTER_GAP) {
  const placed = [];
  for (const cluster of clusters) {
    if (!placed.length) {
      cluster.cx = 0; cluster.cy = 0;
      placed.push(cluster);
      continue;
    }
    let best = null;
    for (const anchor of placed) {
      const distance = anchor.radius + cluster.radius + clusterGap;
      for (let k = 0; k < 36; k += 1) {
        const angle = (k / 36) * Math.PI * 2 + 0.087;
        const x = anchor.cx + Math.cos(angle) * distance;
        const y = anchor.cy + Math.sin(angle) * distance;
        let ok = true;
        for (const other of placed) {
          const need = other.radius + cluster.radius + clusterGap - 0.01;
          const dx = other.cx - x;
          const dy = other.cy - y;
          if (dx * dx + dy * dy < need * need) { ok = false; break; }
        }
        if (!ok) continue;
        let score = Math.hypot(x / aspect, y);
        let weight = 0;
        let pull = 0;
        for (const other of placed) {
          const w = linkWeight(cluster.category, other.category);
          if (!w) continue;
          weight += w;
          pull += w * Math.hypot(other.cx - x, other.cy - y);
        }
        if (weight) score += 0.6 * (pull / weight);
        if (!best || score < best.score - 1e-9) best = { x, y, score };
      }
    }
    cluster.cx = best ? best.x : 0;
    cluster.cy = best ? best.y : 0;
    placed.push(cluster);
  }
  if (!clusters.length) return;
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const c of clusters) {
    minX = Math.min(minX, c.cx - c.radius); maxX = Math.max(maxX, c.cx + c.radius);
    minY = Math.min(minY, c.cy - c.radius); maxY = Math.max(maxY, c.cy + c.radius);
  }
  const ox = (minX + maxX) / 2;
  const oy = (minY + maxY) / 2;
  for (const c of clusters) { c.cx -= ox; c.cy -= oy; }
}

/**
 * Memories on the outer arcs, hugging the category pack: each memory sits just outside the pack at its own height
 * (a gentle bow when the pack is narrow there), with a smoothing pass so the arc has no dents.
 * → arcs [{ source, side, count, rings, label: { x, y, anchor } }]
 */
function placeMemories(model, positions, hullPoints, halfH, out) {
  const arcs = [];
  const baseB = Math.max(halfH + ARC_MARGIN * 0.5, 120);
  const extremeAt = (y, side) => {
    let best = 0;
    for (const [hx, hy] of hullPoints) {
      if (Math.abs(hy - y) > ARC_WINDOW) continue;
      const v = side * hx;
      if (v > best) best = v;
    }
    return best;
  };
  for (const [source, side] of [['memory', 1], ['profile', -1]]) {
    const nodes = model.nodes.filter((node) => node.kind === 'memory' && node.source === source);
    if (!nodes.length) continue;
    const keyed = nodes.map((node) => {
      let sum = 0;
      let n = 0;
      for (const otherId of model.neighbors.get(node.id) || []) {
        const p = positions.get(otherId);
        if (p && p.kind === 'skill') { sum += p.y; n += 1; }
      }
      return { node, key: n ? sum / n : Infinity };
    }).sort((a, b) => (a.key - b.key) || (a.node.index - b.node.index) || (a.node.id < b.node.id ? -1 : 1));
    let ring = 0;
    let offset = 0;
    let topmost = null;
    // One arc holds them all while it can grow to about twice its height; beyond that, more rings open outwards.
    const needB = ((keyed.length - 1) * ARC_SPACING) / (2 * Math.sin(ARC_MAX_ANGLE));
    const firstB = Math.max(baseB, Math.min(needB, baseB * 2.2));
    const spread = keyed.length > 1 ? (2 * firstB * Math.sin(ARC_MAX_ANGLE) * 0.92) / (keyed.length - 1) : ARC_SPACING;
    const spacing = Math.max(ARC_SPACING, Math.min(ARC_SPACING_MAX, spread));
    while (offset < keyed.length) {
      const b = firstB + ring * ARC_RING;
      const gapY = ring ? ARC_SPACING : spacing;
      const capacity = Math.max(1, Math.floor((2 * b * Math.sin(ARC_MAX_ANGLE)) / gapY) + 1);
      const slice = keyed.slice(offset, offset + capacity);
      const m = slice.length;
      const ys = slice.map((_, i) => (i - (m - 1) / 2) * gapY);
      const xs = ys.map((y) => Math.max(extremeAt(y, side) + ARC_MARGIN, ARC_MIN_A * (1 - 0.18 * (y / b) ** 2)) + ring * ARC_RING);
      for (let pass = 0; pass < 2; pass += 1) {
        for (let i = 0; i < m; i += 1) {
          const prev = xs[i - 1] ?? xs[i];
          const next = xs[i + 1] ?? xs[i];
          xs[i] = Math.max(xs[i], (prev + next) / 2 - 4);
        }
      }
      slice.forEach((entry, i) => {
        const labelPx = labelWidth(shortLabel(entry.node.label, MEMORY_LABEL_CHARS)) + 10;
        const point = { x: round(side * xs[i]), y: round(ys[i]), r: MEMORY_SIZE / 2, kind: 'memory', cluster: null, side: side > 0 ? 'right' : 'left', ring, labelPx };
        positions.set(entry.node.id, point);
        if (!topmost || point.y < topmost.y || (point.y === topmost.y && Math.abs(point.x) < Math.abs(topmost.x))) topmost = point;
        out.minX = Math.min(out.minX, point.x - 10);
        out.maxX = Math.max(out.maxX, point.x + 10);
        out.minY = Math.min(out.minY, point.y - 12);
        out.maxY = Math.max(out.maxY, point.y + 12);
        if (side < 0) out.marginLeft = Math.max(out.marginLeft || 0, labelPx); else out.marginRight = Math.max(out.marginRight || 0, labelPx);
      });
      offset += m;
      ring += 1;
    }
    arcs.push({
      source, side: side > 0 ? 'right' : 'left', count: nodes.length, rings: ring,
      label: { x: round(topmost.x - side * 6), y: round(topmost.y - 20), anchor: side > 0 ? 'start' : 'end' },
    });
  }
  return arcs;
}

/**
 * The whole map (labelRoom: keep room for every label; default when there are ≤ 60 skills). → {
 *   positions: Map id → { x, y, r, kind, cluster, side, hw? (skills), labelPx? (memories: label width on screen) },
 *   clusters: [{ category, x, y, radius, count, hull: [[x, y]], label: { x, y } }],
 *   arcs: [{ source, side, count, rings, label: { x, y, anchor } }],
 *   bounds: { minX, minY, maxX, maxY } (shapes only), margins: { left, right } (screen px for memory labels), ms }
 */
export function computeLayout(model, { aspect = null, labelRoom = null, now = () => (globalThis.performance?.now?.() ?? Date.now()) } = {}) {
  const started = now();
  const positions = new Map();
  const nodes = Array.isArray(model?.nodes) ? model.nodes : [];
  const edges = Array.isArray(model?.edges) ? model.edges : [];
  const byCategory = new Map();
  for (const node of nodes) {
    if (node.kind !== 'skill') continue;
    let list = byCategory.get(node.category);
    if (!list) { list = []; byCategory.set(node.category, list); }
    list.push(node);
  }
  const skillCount = nodes.reduce((n, node) => n + (node.kind === 'skill' ? 1 : 0), 0);
  const roomy = labelRoom === null ? skillCount <= LABEL_ROOM_MAX : Boolean(labelRoom);
  const categoryOf = new Map(nodes.filter((node) => node.kind === 'skill').map((node) => [node.id, node.category]));
  const intra = new Map();
  const cross = new Map();
  for (const edge of edges) {
    if (edge.kind !== 'related') continue;
    const a = categoryOf.get(edge.source);
    const b = categoryOf.get(edge.target);
    if (a === undefined || b === undefined) continue;
    if (a === b) {
      if (!intra.has(a)) intra.set(a, []);
      intra.get(a).push(edge);
    } else {
      const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
      cross.set(key, (cross.get(key) || 0) + 1);
    }
  }
  const linkWeight = (a, b) => cross.get(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`) || 0;

  const order = (Array.isArray(model?.categories) && model.categories.length
    ? model.categories.map((entry) => entry.category)
    : [...byCategory.keys()].sort()).filter((category) => byCategory.has(category));
  const clusters = order.map((category) => {
    const members = byCategory.get(category).slice().sort(compareSkills);
    const local = layoutCluster(members, intra.get(category) || [], category, roomy);
    return { category, count: members.length, radius: local.radius, points: local.points, cx: 0, cy: 0 };
  });
  // Memory arcs and their labels already widen the map, so the categories pack rounder when there are memories.
  const packAspect = Number(aspect) > 0 ? Number(aspect) : (nodes.some((node) => node.kind === 'memory') ? 0.8 : 1.55);
  packClusters(clusters, linkWeight, packAspect, roomy ? CLUSTER_GAP_LABELS : CLUSTER_GAP);

  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  let halfW = 0;
  let halfH = 0;
  const outClusters = clusters.map((cluster) => {
    const absolute = cluster.points.map((p) => ({ id: p.id, x: round(p.x + cluster.cx), y: round(p.y + cluster.cy), r: p.r, hw: p.hw, top: p.top, bottom: p.bottom, box: p.box }));
    for (const p of absolute) positions.set(p.id, { x: p.x, y: p.y, r: p.r, hw: round(p.hw), kind: 'skill', cluster: cluster.category, side: null });
    const hull = hullFor(absolute);
    let top = Infinity;
    for (const [x, y] of hull) {
      bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
      halfW = Math.max(halfW, Math.abs(x));
      halfH = Math.max(halfH, Math.abs(y));
      top = Math.min(top, y);
    }
    for (const p of absolute) bounds.maxY = Math.max(bounds.maxY, p.y + p.r + 16);   // room for a label under the lowest skill
    return { category: cluster.category, x: round(cluster.cx), y: round(cluster.cy), radius: round(cluster.radius), count: cluster.count, hull, label: { x: round(cluster.cx), y: round(top - 7) } };
  });
  for (const c of outClusters) bounds.minY = Math.min(bounds.minY, c.label.y - 14);

  const hullPoints = outClusters.flatMap((cluster) => cluster.hull);
  const arcs = placeMemories({ nodes, neighbors: model?.neighbors || new Map() }, positions, hullPoints, halfH, bounds);
  for (const arc of arcs) bounds.minY = Math.min(bounds.minY, arc.label.y - 14);
  const margins = { left: bounds.marginLeft || 0, right: bounds.marginRight || 0 };
  delete bounds.marginLeft;
  delete bounds.marginRight;
  if (!Number.isFinite(bounds.minX)) Object.assign(bounds, { minX: -100, minY: -80, maxX: 100, maxY: 80 });
  for (const key of Object.keys(bounds)) bounds[key] = round(bounds[key]);
  return { positions, clusters: outClusters, arcs, bounds, margins, ms: Math.round((now() - started) * 10) / 10 };
}
