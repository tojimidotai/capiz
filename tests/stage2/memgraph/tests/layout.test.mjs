// P-memgraph: layout.mjs (deterministic force layout) and the pure helpers of render.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGraph } from '../../../../Capiz/Web/studio/pages/memory/graph/model.mjs';
import { computeLayout, nodeRadius, convexHull, hashString, labelWidth, MEMORY_SIZE } from '../../../../Capiz/Web/studio/pages/memory/graph/layout.mjs';
import { labelLevel, sizeBucket, paletteIndex, smoothHullPath, placeLabelBoxes } from '../../../../Capiz/Web/studio/pages/memory/graph/render.mjs';
import { makePayload } from './fixtures.mjs';

const snapshot = (layout) => JSON.stringify({ p: [...layout.positions.entries()], c: layout.clusters, a: layout.arcs, b: layout.bounds, m: layout.margins });

function overlaps(layout) {
  const skills = [...layout.positions.entries()].filter(([, p]) => p.kind === 'skill');
  let n = 0;
  for (let i = 0; i < skills.length; i += 1) {
    for (let j = i + 1; j < skills.length; j += 1) {
      const a = skills[i][1];
      const b = skills[j][1];
      if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r) n += 1;
    }
  }
  return n;
}

test('same input → same coordinates (also from a fresh copy and with nodes shuffled)', () => {
  for (const shape of [{ skills: 9, cats: 5, memories: 18 }, { skills: 120, cats: 9, memories: 30 }, { skills: 480, cats: 13, memories: 20 }]) {
    const payload = makePayload(shape);
    const a = computeLayout(normalizeGraph(payload));
    const b = computeLayout(normalizeGraph(structuredClone(payload)));
    assert.equal(snapshot(a), snapshot(b));
    const shuffled = structuredClone(payload);
    shuffled.nodes.reverse();
    const c = computeLayout(normalizeGraph(shuffled));
    assert.equal(snapshot(c), snapshot(a), 'node order in the payload does not move anything');
  }
});

test('different input moves things (the layout is not a constant)', () => {
  const a = computeLayout(normalizeGraph(makePayload({ skills: 30, cats: 6, memories: 8, seed: 3 })));
  const b = computeLayout(normalizeGraph(makePayload({ skills: 30, cats: 6, memories: 8, seed: 4 })));
  assert.notEqual(snapshot(a), snapshot(b));
});

test('cluster assignment: every skill sits in its own category disc, discs do not overlap', () => {
  const model = normalizeGraph(makePayload({ skills: 200, cats: 11, memories: 24 }));
  const layout = computeLayout(model);
  assert.equal(layout.clusters.length, 11);
  assert.deepEqual(layout.clusters.map((c) => c.category), model.categories.map((c) => c.category), 'clusters follow category order');
  const byCat = new Map(layout.clusters.map((c) => [c.category, c]));
  for (const node of model.nodes) {
    const p = layout.positions.get(node.id);
    assert.ok(p, `${node.id} placed`);
    if (node.kind === 'skill') {
      assert.equal(p.cluster, node.category);
      const c = byCat.get(node.category);
      assert.ok(Math.hypot(p.x - c.x, p.y - c.y) + p.r <= c.radius + 0.5, `${node.id} inside ${node.category}`);
    } else {
      assert.equal(p.cluster, null);
      assert.equal(p.side, node.source === 'memory' ? 'right' : 'left');
      assert.ok(node.source === 'memory' ? p.x > 0 : p.x < 0, `${node.id} on its side`);
    }
  }
  for (let i = 0; i < layout.clusters.length; i += 1) {
    for (let j = i + 1; j < layout.clusters.length; j += 1) {
      const a = layout.clusters[i];
      const b = layout.clusters[j];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius - 0.5, `${a.category} / ${b.category} apart`);
    }
  }
  assert.equal(overlaps(layout), 0);
  for (const c of layout.clusters) assert.ok(c.hull.length >= 3, 'each category gets an outline');
});

test('memories sit outside every category outline, on arcs with labels named', () => {
  const model = normalizeGraph(makePayload({ skills: 40, cats: 6, memories: 20 }));
  const layout = computeLayout(model);
  const hullPoints = layout.clusters.flatMap((c) => c.hull);
  for (const node of model.nodes.filter((n) => n.kind === 'memory')) {
    const p = layout.positions.get(node.id);
    const near = hullPoints.filter(([, y]) => Math.abs(y - p.y) <= 20);
    for (const [x] of near) assert.ok(p.side === 'right' ? p.x > x : p.x < x, `${node.id} clear of the pack`);
    assert.ok(p.labelPx > 0);
  }
  assert.deepEqual(layout.arcs.map((a) => [a.source, a.side]).sort(), [['memory', 'right'], ['profile', 'left']]);
  assert.ok(layout.margins.left > 0 && layout.margins.right > 0);
});

test('no overlaps and bounded size across shapes, empty and one-node maps', () => {
  for (const shape of [{ skills: 1, cats: 1, memories: 0 }, { skills: 0, cats: 0, memories: 18 }, { skills: 60, cats: 1, memories: 4 }, { skills: 500, cats: 1, memories: 0 }, { skills: 450, cats: 13, memories: 50 }]) {
    const model = normalizeGraph(makePayload(shape));
    const layout = computeLayout(model);
    assert.equal(layout.positions.size, model.counts.nodes);
    assert.equal(overlaps(layout), 0, JSON.stringify(shape));
    for (const key of ['minX', 'minY', 'maxX', 'maxY']) assert.ok(Number.isFinite(layout.bounds[key]));
  }
  const empty = computeLayout(normalizeGraph({}));
  assert.equal(empty.positions.size, 0);
  assert.deepEqual(empty.bounds, { minX: -100, minY: -80, maxX: 100, maxY: 80 });
});

test('performance: up to 500 nodes lay out in under 300 ms', () => {
  for (const shape of [{ skills: 450, cats: 13, memories: 50 }, { skills: 500, cats: 13, memories: 0 }, { skills: 500, cats: 1, memories: 0 }, { skills: 400, cats: 4, memories: 50 }]) {
    const model = normalizeGraph(makePayload(shape));
    computeLayout(model);                       // warm the JIT once, as a page that is used twice would be
    const started = performance.now();
    const layout = computeLayout(model);
    const ms = performance.now() - started;
    assert.ok(ms < 300, `${JSON.stringify(shape)} took ${ms.toFixed(1)} ms`);
    assert.ok(layout.ms < 300);
  }
});

test('performance: a cold first layout of 500 nodes is also under 300 ms', () => {
  const model = normalizeGraph(makePayload({ skills: 470, cats: 12, memories: 30, seed: 99 }));
  const started = performance.now();
  computeLayout(model);
  assert.ok(performance.now() - started < 300);
});

test('node sizes: grow with use, capped; stale smaller; memories fixed', () => {
  const r0 = nodeRadius({ kind: 'skill', useCount: 0 });
  const r9 = nodeRadius({ kind: 'skill', useCount: 9 });
  const rBig = nodeRadius({ kind: 'skill', useCount: 100000 });
  assert.ok(r0 < r9 && r9 < rBig);
  assert.equal(rBig, 26);
  assert.ok(nodeRadius({ kind: 'skill', useCount: 9, state: 'stale' }) < r9);
  assert.ok(nodeRadius({ kind: 'skill', useCount: 9, state: 'archived' }) < r9);
  assert.equal(nodeRadius({ kind: 'memory' }), MEMORY_SIZE / 2);
  assert.ok(labelWidth('school-calendar') > labelWidth('bin-day'));
});

test('small maps keep room for every label; big maps pack tight', () => {
  const small = computeLayout(normalizeGraph(makePayload({ skills: 30, cats: 1, memories: 0 })));
  const tight = computeLayout(normalizeGraph(makePayload({ skills: 30, cats: 1, memories: 0 })), { labelRoom: false });
  const area = (l) => (l.bounds.maxX - l.bounds.minX) * (l.bounds.maxY - l.bounds.minY);
  assert.ok(area(small) > area(tight) * 1.5);
});

test('helpers: hull, hash, palette, buckets, label levels, hull path', () => {
  assert.deepEqual(convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0.5]]), [[0, 0], [2, 0], [2, 2], [0, 2]]);
  assert.equal(hashString('household'), hashString('household'));
  assert.notEqual(hashString('household'), hashString('cooking'));
  assert.equal(paletteIndex('household'), paletteIndex('household'));
  assert.ok(paletteIndex('x') >= 0 && paletteIndex('x') < 10);
  assert.deepEqual([sizeBucket(6), sizeBucket(9), sizeBucket(14), sizeBucket(20), sizeBucket(26)], [1, 2, 3, 4, 4]);
  assert.deepEqual(labelLevel(1, { skills: 30, memories: 10 }), { level: 1, memoryLabels: true });
  assert.equal(labelLevel(0.3, { skills: 30, memories: 10 }).level, 5, 'a far zoom hides names');
  assert.equal(labelLevel(0.5, { skills: 400, memories: 50 }).level, 5, 'a dense map names nothing when zoomed out');
  assert.equal(labelLevel(0.5, { skills: 400, memories: 50 }).memoryLabels, false);
  assert.equal(labelLevel(1.3, { skills: 400, memories: 50 }).level, 1, 'from DENSE_MIN_ZOOM on, names are placed without overlaps');
  assert.equal(labelLevel(0.6, { skills: 30, memories: 10 }).level, 1, 'a small map keeps every name down to about half size');
  assert.equal(labelLevel(0.5, { skills: 30, memories: 10 }).level, 3, 'below that only its bigger skills');
  assert.match(smoothHullPath([[0, 0], [10, 0], [10, 10], [0, 10]]), /^M[\d.,-]+(Q[\d.,-]+ [\d.,-]+){4}Z$/);
  assert.match(smoothHullPath([[5, 5]]), /a20,20/);
  assert.equal(smoothHullPath([]), '');
});

test('dense-map names: biggest first, no two boxes overlap, off-screen ones skipped', () => {
  const items = [
    { id: 'big', x: 100, y: 100, w: 80, h: 13, priority: 26000 },
    { id: 'touching-big', x: 120, y: 104, w: 80, h: 13, priority: 9000 },
    { id: 'clear', x: 300, y: 100, w: 80, h: 13, priority: 8000 },
    { id: 'below', x: 100, y: 130, w: 80, h: 13, priority: 7000 },
    { id: 'offscreen', x: 2000, y: 100, w: 80, h: 13, priority: 99999 },
  ];
  const placed = placeLabelBoxes(items, { width: 800, height: 600 });
  assert.deepEqual([...placed].sort(), ['below', 'big', 'clear']);
  // Deterministic and order-independent.
  assert.deepEqual([...placeLabelBoxes(items.slice().reverse(), { width: 800, height: 600 })].sort(), [...placed].sort());
  // A random crowd never yields overlapping boxes.
  const crowd = Array.from({ length: 400 }, (_, i) => ({ id: `n${i}`, x: (i * 37) % 900, y: (i * 53) % 700, w: 40 + (i % 50), h: 13, priority: i % 97 }));
  const kept = crowd.filter((item) => placeLabelBoxes(crowd, { width: 900, height: 700 }).has(item.id));
  for (let i = 0; i < kept.length; i += 1) {
    for (let j = i + 1; j < kept.length; j += 1) {
      const a = kept[i];
      const b = kept[j];
      const overlap = a.x - a.w / 2 < b.x + b.w / 2 && a.x + a.w / 2 > b.x - b.w / 2 && a.y < b.y + b.h && a.y + a.h > b.y;
      assert.equal(overlap, false, `${a.id} / ${b.id}`);
    }
  }
  assert.ok(kept.length > 20);
});
