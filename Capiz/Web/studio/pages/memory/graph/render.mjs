// Capiz › Memory › Graph: the SVG map (DESIGN §6.6). Draws a computed layout (layout.mjs) once, then changes
// only classes and one transform: filters hide nodes, the highlight dims the rest, hover lights a node's neighbours,
// zoom and pan move one group. Text is always set as text (never markup).
//
// Interaction: scroll or pinch zooms around the pointer (a sideways trackpad scroll pans), drag moves the map, a click
// selects (empty space clears), double-click zooms in, Enter or Space opens one, + / - / 0 zoom and fit, arrow keys
// pan when the map itself has focus. Keyboard (rev a11y-perf-3): the nodes are ONE Tab stop (roving tabindex: the
// selected node, else the last focused, else the first in list order); on a node the arrow keys move to the nearest
// visible node in that direction and Home / End to the first / last in list order. Labels appear by zoom level (big skills
// first) and always for the hovered, selected, focused or highlighted node. Reduced motion: no entrance or zoom
// animation (the layout is computed before anything is drawn either way).

import { categoryTitle, shortLabel } from './model.mjs';
import { hashString, MEMORY_SIZE, MEMORY_LABEL_CHARS } from './layout.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const MIN_ZOOM = 0.12;
export const MAX_ZOOM = 4;
const FIT_MAX_ZOOM = 1.5;
const FIT_PAD = 28;
const FIT_TOP = 52;        // below the count line
const FIT_BOTTOM = 56;     // above the legend
const PALETTE_SIZE = 10;
const BUCKET_MIN_R = [0, 0, 9, 14, 20];      // index = size bucket (1-4)

/** The palette slot (0-9) for a category: stable across refreshes. */
export function paletteIndex(category) {
  return hashString(String(category || '')) % PALETTE_SIZE;
}

/** Size bucket of a skill radius (1 small … 4 large). */
export function sizeBucket(r) {
  if (r >= BUCKET_MIN_R[4]) return 4;
  if (r >= BUCKET_MIN_R[3]) return 3;
  if (r >= BUCKET_MIN_R[2]) return 2;
  return 1;
}

/**
 * Which labels show at zoom k: skills in buckets ≥ the returned level (5 = none), memory labels on/off.
 * A small map (≤ 60 skills) is laid out with room for every name, so all show from about half size (names shrink to
 * 80 % below full size). A big map is packed tight: from DENSE_MIN_ZOOM on, names are placed one by one, biggest
 * skill first, and a name that would overlap one already placed waits for more zoom (placeLabels below).
 */
export const DENSE_MIN_ZOOM = 0.85;
export function labelLevel(k, { skills = 0, memories = 0 } = {}) {
  let level = 5;
  if (skills <= 60) {
    for (let bucket = 1; bucket <= 4; bucket += 1) {
      if (bucket === 1 ? k >= 0.95 : BUCKET_MIN_R[bucket] * k >= 7) { level = bucket; break; }
    }
    if (k >= 0.55) level = 1;
  } else if (k >= DENSE_MIN_ZOOM) {
    level = 1;
  }
  const memoryLabels = k >= 0.6 || (memories <= 12 && k >= 0.45);
  return { level, memoryLabels };
}

/**
 * Greedy, collision-free name placement for a dense map. items: [{ id, x, y, w, h, priority }] in screen pixels
 * (box centred on x, top at y). Returns the ids that get a name: highest priority first, skipping any box that
 * overlaps one already placed (with a small gap) or falls outside the viewport.
 */
export function placeLabelBoxes(items, { width = Infinity, height = Infinity, gap = 4 } = {}) {
  const cell = 120;
  const grid = new Map();
  const placed = new Set();
  const sorted = items.slice().sort((a, b) => (b.priority - a.priority) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const item of sorted) {
    const box = { x0: item.x - item.w / 2 - gap, x1: item.x + item.w / 2 + gap, y0: item.y - gap, y1: item.y + item.h + gap };
    if (box.x1 < 0 || box.y1 < 0 || box.x0 > width || box.y0 > height) continue;
    let hit = false;
    const cx0 = Math.floor(box.x0 / cell); const cx1 = Math.floor(box.x1 / cell);
    const cy0 = Math.floor(box.y0 / cell); const cy1 = Math.floor(box.y1 / cell);
    for (let cx = cx0; cx <= cx1 && !hit; cx += 1) {
      for (let cy = cy0; cy <= cy1 && !hit; cy += 1) {
        for (const other of grid.get(`${cx},${cy}`) || []) {
          if (box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0) { hit = true; break; }
        }
      }
    }
    if (hit) continue;
    placed.add(item.id);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cy = cy0; cy <= cy1; cy += 1) {
        const key = `${cx},${cy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(box);
      }
    }
  }
  return placed;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    node.setAttribute(name, String(value));
  }
  return node;
}

/** A rounded closed path through a polygon (quadratic corners at each vertex). */
export function smoothHullPath(points) {
  if (!points || !points.length) return '';
  if (points.length < 3) {
    const [x, y] = points[0];
    return `M${x - 20},${y}a20,20 0 1,0 40,0a20,20 0 1,0 -40,0Z`;
  }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const f = (n) => Math.round(n * 10) / 10;
  const n = points.length;
  const start = mid(points[n - 1], points[0]);
  let d = `M${f(start[0])},${f(start[1])}`;
  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    const m = mid(p, points[(i + 1) % n]);
    d += `Q${f(p[0])},${f(p[1])} ${f(m[0])},${f(m[1])}`;
  }
  return `${d}Z`;
}

/**
 * Build the map inside `host`. opts: { model, layout, order (ids in list order), labels: { canvas, node(node),
 * arc(source) }, reducedMotion(): boolean, initialView ({k, x, y} to restore instead of fitting), onSelect(id | null),
 * onOpen(id), onView(view), onInteract() (the person zoomed or moved the map), autoFit(): boolean (refit on resize
 * while the person hasn't zoomed or moved the map and nothing is selected; with a selection the inspector is open,
 * so the zoom stays and the selected node is kept in view) }.
 */
export function createGraphView(host, { model, layout, order, labels, reducedMotion = () => false, initialView = null, autoFit = () => false, onSelect, onOpen, onView, onInteract } = {}) {
  const doc = host.ownerDocument || document;
  const root = svg('svg', { class: 'hs-mg-svg', role: 'group', 'aria-label': labels?.canvas || '', tabindex: '0', focusable: 'true' });
  const enter = svg('g', { class: 'hs-mg-enter' });
  const world = svg('g', { class: 'hs-mg-world' });
  const hullLayer = svg('g', { class: 'hs-mg-hulls', 'aria-hidden': 'true' });
  const arcLayer = svg('g', { class: 'hs-mg-arcs', 'aria-hidden': 'true' });
  const edgeLayer = svg('g', { class: 'hs-mg-edges', 'aria-hidden': 'true' });
  const nodeLayer = svg('g', { class: 'hs-mg-nodes' });
  // Names sit in their own layer above every node, so a name is never hidden under a neighbouring circle. Their state
  // classes (hover, selection, highlight, focus) mirror the node's.
  const labelLayer = svg('g', { class: 'hs-mg-labels', 'aria-hidden': 'true' });
  world.append(hullLayer, arcLayer, edgeLayer, nodeLayer, labelLayer);
  enter.append(world);
  root.append(enter);
  host.append(root);

  const nodeEls = new Map();
  const labelEls = new Map();
  /** Toggle a state class on a node and its name together. */
  const mirror = (id, name, on) => {
    nodeEls.get(id)?.classList.toggle(name, on);
    labelEls.get(id)?.classList.toggle(name, on);
  };
  const memoryLabels = [];
  let labelChars = MEMORY_LABEL_CHARS;
  const edgeEls = [];
  const hullEls = new Map();
  const arcEls = new Map();
  const counts = { skills: model.counts.skills, memories: model.counts.memories };

  for (const cluster of layout.clusters) {
    const g = svg('g', { class: `hs-mg-hull c${paletteIndex(cluster.category)}`, 'data-category': cluster.category });
    g.append(svg('path', { class: 'hs-mg-hull-shape', d: smoothHullPath(cluster.hull) }));
    const label = svg('text', { class: 'hs-mg-hull-label', x: cluster.label.x, y: cluster.label.y, 'text-anchor': 'middle' });
    label.textContent = categoryTitle(cluster.category);
    g.append(label);
    hullLayer.append(g);
    hullEls.set(cluster.category, g);
  }
  for (const arc of layout.arcs) {
    const label = svg('text', { class: `hs-mg-arc-label is-${arc.side}`, x: arc.label.x, y: arc.label.y, 'text-anchor': arc.label.anchor || 'middle' });
    label.textContent = labels?.arc?.(arc.source) || arc.source;
    arcLayer.append(label);
    arcEls.set(arc.source, label);
  }
  model.edges.forEach((edge, index) => {
    const a = layout.positions.get(edge.source);
    const b = layout.positions.get(edge.target);
    if (!a || !b) return;
    const line = svg('line', { class: `hs-mg-edge is-${edge.kind}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    edgeLayer.append(line);
    edgeEls[index] = line;
  });
  const ids = Array.isArray(order) && order.length ? order : model.nodes.map((node) => node.id);
  ids.forEach((id, i) => {
    const node = model.byId.get(id);
    const p = layout.positions.get(id);
    if (!node || !p) return;
    const classes = ['hs-mg-node', `is-${node.kind}`];
    const g = svg('g', { 'data-id': id, tabindex: '-1', role: 'button', 'aria-pressed': 'false', transform: `translate(${p.x} ${p.y})` });
    g.setAttribute('aria-label', labels?.node?.(node) || node.label);
    g.style.setProperty('--mg-i', String(Math.min(i, 120)));
    if (node.kind === 'skill') {
      classes.push(`c${paletteIndex(node.category)}`, `is-b${sizeBucket(p.r)}`);
      if (node.pinned) classes.push('is-pinned');
      if (node.state === 'stale' || node.state === 'archived') classes.push('is-stale');
      g.append(svg('circle', { class: 'hs-mg-halo', r: p.r + 6 }));
      if (node.pinned) g.append(svg('circle', { class: 'hs-mg-ring', r: p.r + 3.25 }));
      g.append(svg('circle', { class: 'hs-mg-dot', r: p.r }));
      const text = svg('text', { class: `hs-mg-label for-skill is-b${sizeBucket(p.r)}`, x: p.x, y: p.y + p.r, dy: '1.2em', 'text-anchor': 'middle' });
      text.textContent = shortLabel(node.label, 28);
      labelLayer.append(text);
      labelEls.set(id, text);
    } else {
      classes.push(`is-src-${node.source}`, `is-${p.side || 'right'}`);
      const half = MEMORY_SIZE / 2;
      g.append(svg('rect', { class: 'hs-mg-halo', x: -half - 5, y: -half - 5, width: MEMORY_SIZE + 10, height: MEMORY_SIZE + 10, rx: 7 }));
      g.append(svg('rect', { class: 'hs-mg-square', x: -half, y: -half, width: MEMORY_SIZE, height: MEMORY_SIZE, rx: 3.5 }));
      const left = p.side === 'left';
      const text = svg('text', { class: 'hs-mg-label for-memory', x: p.x + (left ? -half : half), y: p.y, dx: left ? '-0.55em' : '0.55em', dy: '0.35em', 'text-anchor': left ? 'end' : 'start' });
      text.textContent = shortLabel(node.label, MEMORY_LABEL_CHARS);
      memoryLabels.push({ el: text, label: node.label });
      labelLayer.append(text);
      labelEls.set(id, text);
    }
    g.setAttribute('class', classes.join(' '));
    nodeLayer.append(g);
    nodeEls.set(id, g);
  });

  // ---- view transform -------------------------------------------------------------------------------------------
  const view = { k: 1, x: 0, y: 0 };
  let size = { w: 0, h: 0 };
  let frame = 0;
  let anim = 0;
  let visible = new Set(model.nodes.map((node) => node.id));
  const clampK = (k) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
  function applyNow() {
    frame = 0;
    world.setAttribute('transform', `translate(${Math.round(view.x * 100) / 100} ${Math.round(view.y * 100) / 100}) scale(${Math.round(view.k * 10000) / 10000})`);
    root.style.setProperty('--mg-k', String(view.k));
    // Names shrink a little with the map below full size (to 80 %), so a small map can keep them on at 900 px.
    root.style.setProperty('--mg-ls', String(Math.max(0.8, Math.min(1, view.k))));
    const { level, memoryLabels } = labelLevel(view.k, counts);
    root.dataset.lod = String(level);
    root.dataset.mlabels = memoryLabels ? 'on' : 'off';
    if (dense) scheduleLabels(level < 5);
    let dot = 24 * view.k;
    while (dot < 14) dot *= 2;
    while (dot > 48) dot /= 2;
    host.style.backgroundSize = `${dot}px ${dot}px`;
    host.style.backgroundPosition = `${view.x}px ${view.y}px`;
    onView?.({ ...view });
  }
  // Dense maps: which skills get a name is decided after the view settles (120 ms), from screen-space boxes.
  const dense = counts.skills > 60;
  root.dataset.dense = dense ? '1' : '0';
  let labelTimer = 0;
  const labelled = new Set();
  function placeLabels(on) {
    labelTimer = 0;
    const next = new Set();
    if (on && size.w) {
      const ls = Math.max(0.8, Math.min(1, view.k));
      const items = [];
      for (const [id, el] of nodeEls) {
        if (!visible.has(id)) continue;
        const node = model.byId.get(id);
        const p = layout.positions.get(id);
        if (!node || !p || node.kind !== 'skill') continue;
        const text = shortLabel(node.label, 28);
        items.push({ id, x: p.x * view.k + view.x, y: (p.y + p.r) * view.k + view.y + 3, w: text.length * 6.1 * ls + 4, h: 13 * ls, priority: p.r * 1000 + Math.min(999, node.useCount) });
        void el;
      }
      for (const id of placeLabelBoxes(items, { width: size.w, height: size.h })) next.add(id);
    }
    for (const id of labelled) if (!next.has(id)) mirror(id, 'is-labelled', false);
    for (const id of next) if (!labelled.has(id)) mirror(id, 'is-labelled', true);
    labelled.clear();
    for (const id of next) labelled.add(id);
  }
  function scheduleLabels(on) {
    clearTimeout(labelTimer);
    if (!on) { placeLabels(false); return; }
    if (doc.visibilityState === 'hidden') { placeLabels(true); return; }
    labelTimer = setTimeout(() => placeLabels(true), 120);
  }
  // A hidden window gets no animation frames: apply at once there (also keeps harness screenshots true).
  const hidden = () => doc.visibilityState === 'hidden';
  const apply = () => { if (hidden()) { if (frame) cancelAnimationFrame(frame); applyNow(); } else if (!frame) frame = requestAnimationFrame(applyNow); };
  function stopAnim() { if (anim) cancelAnimationFrame(anim); anim = 0; }
  function animateTo(target, ms = 240) {
    stopAnim();
    if (reducedMotion() || ms <= 0 || hidden()) { Object.assign(view, target); applyNow(); return; }
    const from = { ...view };
    const started = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - started) / ms);
      const e = 1 - (1 - t) ** 3;
      view.k = from.k + (target.k - from.k) * e;
      view.x = from.x + (target.x - from.x) * e;
      view.y = from.y + (target.y - from.y) * e;
      applyNow();
      anim = t < 1 ? requestAnimationFrame(step) : 0;
    };
    anim = requestAnimationFrame(step);
  }
  function measure() {
    const rect = root.getBoundingClientRect();
    return { w: Math.max(0, rect.width), h: Math.max(0, rect.height) };
  }
  function setLabelChars(chars) {
    if (chars === labelChars) return;
    labelChars = chars;
    for (const item of memoryLabels) item.el.textContent = shortLabel(item.label, chars);
  }
  /** Shapes of the visible nodes in map units, plus the screen room their memory labels need on each side. */
  function extentOf(set) {
    const all = set.size === model.nodes.length;
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    let left = 0;
    let right = 0;
    for (const id of set) {
      const p = layout.positions.get(id);
      if (!p) continue;
      if (p.kind === 'memory') {
        if (p.side === 'left') left = Math.max(left, p.labelPx || 0); else right = Math.max(right, p.labelPx || 0);
      }
      if (all) continue;
      const hw = Math.max(p.r, p.hw || 0) + 8;
      minX = Math.min(minX, p.x - hw); maxX = Math.max(maxX, p.x + hw);
      minY = Math.min(minY, p.y - p.r - 8); maxY = Math.max(maxY, p.y + p.r + (p.kind === 'skill' ? 20 : 8));
    }
    if (all || !Number.isFinite(minX)) ({ minX, minY, maxX, maxY } = layout.bounds || { minX: -100, minY: -80, maxX: 100, maxY: 80 });
    return { minX, minY, maxX, maxY, left, right };
  }
  function fitTarget(set = visible) {
    const { w, h } = size.w ? size : measure();
    if (!w || !h) return { ...view };
    const b = extentOf(set);
    // Memory labels may take at most a fifth of the width on each side; narrower windows cut them shorter.
    const cap = Math.max(96, w * 0.2);
    const chars = Math.max(10, Math.min(MEMORY_LABEL_CHARS, Math.floor((cap - 16) / 6.1)));
    setLabelChars(chars);
    const left = Math.min(b.left, cap);
    const right = Math.min(b.right, cap);
    const bw = Math.max(40, b.maxX - b.minX);
    const bh = Math.max(40, b.maxY - b.minY);
    const availW = Math.max(80, w - FIT_PAD * 2 - left - right);
    const availH = Math.max(80, h - FIT_TOP - FIT_BOTTOM - 14);
    let k = clampK(Math.min(availW / bw, availH / bh, FIT_MAX_ZOOM));
    // Memory labels hide at this zoom anyway: give their room back to the map.
    if ((left || right) && !labelLevel(k, counts).memoryLabels) {
      const wide = Math.max(80, w - FIT_PAD * 2 - 24);
      const k2 = clampK(Math.min(wide / bw, availH / bh, FIT_MAX_ZOOM));
      if (!labelLevel(k2, counts).memoryLabels) {
        k = k2;
        return { k, x: FIT_PAD + 12 + (wide - bw * k) / 2 - b.minX * k, y: FIT_TOP + 14 + (availH - bh * k) / 2 - b.minY * k };
      }
    }
    return {
      k,
      x: FIT_PAD + left + (availW - bw * k) / 2 - b.minX * k,
      y: FIT_TOP + 14 + (availH - bh * k) / 2 - b.minY * k,
    };
  }
  function zoomAt(factor, px, py, animate = false) {
    const k = clampK(view.k * factor);
    if (k === view.k) return;
    const wx = (px - view.x) / view.k;
    const wy = (py - view.y) / view.k;
    const target = { k, x: px - wx * k, y: py - wy * k };
    if (animate) animateTo(target, 200);
    else { stopAnim(); Object.assign(view, target); apply(); }
  }
  function screenOf(id) {
    const p = layout.positions.get(id);
    if (!p) return null;
    return { x: p.x * view.k + view.x, y: p.y * view.k + view.y };
  }
  function centerOn(id, { animate = true, zoom = null } = {}) {
    const p = layout.positions.get(id);
    if (!p || !size.w) return;
    const k = zoom ? clampK(zoom) : view.k;
    animateTo({ k, x: size.w / 2 - p.x * k, y: size.h / 2 - p.y * k }, animate ? 260 : 0);
  }
  function ensureVisible(id) {
    const s = screenOf(id);
    if (!s || !size.w) return;
    // Pan just enough to bring it clear of the edges, the count line at the top and the legend at the bottom.
    const p = layout.positions.get(id);
    const pad = (p?.r || 6) * view.k;
    const box = { left: 56 + pad, top: FIT_TOP + 24 + pad, right: size.w - 56 - pad, bottom: size.h - FIT_BOTTOM - 50 - pad };
    if (box.right <= box.left || box.bottom <= box.top) { centerOn(id); return; }
    const dx = s.x < box.left ? box.left - s.x : (s.x > box.right ? box.right - s.x : 0);
    const dy = s.y < box.top ? box.top - s.y : (s.y > box.bottom ? box.bottom - s.y : 0);
    if (dx || dy) animateTo({ k: view.k, x: view.x + dx, y: view.y + dy }, 220);
  }

  // ---- states: filter, highlight, hover, selection -------------------------------------------------------------
  let hoverId = null;
  let selectedId = null;
  const nearNodes = new Set();
  const nearEdges = new Set();
  const linkedNodes = new Set();
  const linkedEdges = new Set();
  function mark(id, nodeSet, edgeSet, cls) {
    if (nodeEls.has(id)) { mirror(id, cls, true); nodeSet.add(id); }
    for (const index of model.edgesOf.get(id) || []) {
      const edge = model.edges[index];
      if (!visible.has(edge.source) || !visible.has(edge.target)) continue;
      const line = edgeEls[index];
      if (line) { line.classList.add(cls); edgeSet.add(line); }
      const other = edge.source === id ? edge.target : edge.source;
      if (nodeEls.has(other)) { mirror(other, cls, true); nodeSet.add(other); }
    }
  }
  function clear(nodeSet, edgeSet, cls) {
    for (const id of nodeSet) mirror(id, cls, false);
    for (const el of edgeSet) el.classList.remove(cls);
    nodeSet.clear();
    edgeSet.clear();
  }
  function setHover(id) {
    if (id === hoverId) return;
    clear(nearNodes, nearEdges, 'is-near');
    if (hoverId) mirror(hoverId, 'is-hover', false);
    hoverId = id && visible.has(id) ? id : null;
    root.classList.toggle('has-hover', Boolean(hoverId));
    if (hoverId) {
      mirror(hoverId, 'is-hover', true);
      mark(hoverId, nearNodes, nearEdges, 'is-near');
    }
  }
  // ---- roving tab stop (rev a11y-perf-3) ----------------------------------------------------------------------------
  let roverId = null;
  function setRover(id) {
    const next = id && nodeEls.has(id) && visible.has(id) ? id : ids.find((candidate) => nodeEls.has(candidate) && visible.has(candidate)) || null;
    if (next === roverId) return;
    if (roverId) nodeEls.get(roverId)?.setAttribute('tabindex', '-1');
    roverId = next;
    if (roverId) nodeEls.get(roverId)?.setAttribute('tabindex', '0');
  }
  /** The nearest visible node from `id` in an arrow direction (in map coordinates; the off-axis distance counts double). */
  function neighbourOf(id, key) {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
    const from = layout.positions.get(id);
    if (!dir || !from) return null;
    let best = null;
    let bestScore = Infinity;
    for (const other of visible) {
      if (other === id || !nodeEls.has(other)) continue;
      const p = layout.positions.get(other);
      if (!p) continue;
      const dx = p.x - from.x;
      const dy = p.y - from.y;
      const along = dx * dir[0] + dy * dir[1];
      if (along <= 0.5) continue;
      const across = Math.abs(dx * dir[1] - dy * dir[0]);
      const score = along + 2 * across;
      if (score < bestScore) { bestScore = score; best = other; }
    }
    return best;
  }
  function focusOn(id) {
    if (!id || !nodeEls.has(id)) return;
    setRover(id);
    nodeEls.get(id).focus({ preventScroll: true });
  }

  function setSelected(id) {
    if (selectedId) {
      mirror(selectedId, 'is-selected', false);
      nodeEls.get(selectedId)?.setAttribute('aria-pressed', 'false');
    }
    clear(linkedNodes, linkedEdges, 'is-linked');
    selectedId = id && nodeEls.has(id) ? id : null;
    root.classList.toggle('has-selection', Boolean(selectedId));
    if (selectedId) {
      mirror(selectedId, 'is-selected', true);
      nodeEls.get(selectedId).setAttribute('aria-pressed', 'true');
      mark(selectedId, linkedNodes, linkedEdges, 'is-linked');
      mirror(selectedId, 'is-linked', false);
      linkedNodes.delete(selectedId);
      setRover(selectedId);
    }
  }
  function setVisible(set) {
    visible = new Set(set);
    for (const id of nodeEls.keys()) mirror(id, 'is-hidden', !visible.has(id));
    model.edges.forEach((edge, index) => {
      const line = edgeEls[index];
      if (line) line.classList.toggle('is-hidden', !visible.has(edge.source) || !visible.has(edge.target));
    });
    const shownCats = new Set();
    const shownSources = new Set();
    for (const id of visible) {
      const node = model.byId.get(id);
      if (!node) continue;
      if (node.kind === 'skill') shownCats.add(node.category); else shownSources.add(node.source);
    }
    for (const [category, el] of hullEls) el.classList.toggle('is-hidden', !shownCats.has(category));
    for (const [source, el] of arcEls) el.classList.toggle('is-hidden', !shownSources.has(source));
    if (dense) scheduleLabels(root.dataset.lod !== '5');
    if (hoverId && !visible.has(hoverId)) setHover(null);
    if (selectedId) setSelected(selectedId);
    if (!roverId || !visible.has(roverId)) setRover(selectedId);
  }
  function setMatches(set) {
    root.classList.toggle('has-matches', Boolean(set));
    for (const id of nodeEls.keys()) mirror(id, 'is-match', Boolean(set && set.has(id)));
  }

  // ---- input ------------------------------------------------------------------------------------------------------
  let drag = null;
  const localPoint = (event) => {
    const rect = root.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const nodeIdOf = (target) => (target instanceof Element ? target.closest('.hs-mg-node')?.getAttribute('data-id') || null : null);
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    // No focus on click: focusing a node near the edge would make WebKit scroll the page's overflow-hidden
    // containers sideways to reveal it (keyboard focus still works; see keepUnscrolled in graph.mjs).
    event.preventDefault();
    stopAnim();
    drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x0: view.x, y0: view.y, node: nodeIdOf(event.target), moved: false };
    try { root.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  });
  root.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.sx;
    const dy = event.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > 4) { drag.moved = true; root.classList.add('is-panning'); setHover(null); onInteract?.(); }
    if (drag.moved) { view.x = drag.x0 + dx; view.y = drag.y0 + dy; apply(); }
  });
  const endDrag = (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const was = drag;
    drag = null;
    root.classList.remove('is-panning');
    try { root.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    if (event.type === 'pointerup' && !was.moved) onSelect?.(was.node && visible.has(was.node) ? was.node : null, { via: 'pointer' });
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);
  root.addEventListener('dblclick', (event) => {
    if (nodeIdOf(event.target)) return;
    const p = localPoint(event);
    onInteract?.();
    zoomAt(1.8, p.x, p.y, true);
  });
  root.addEventListener('wheel', (event) => {
    event.preventDefault();
    stopAnim();
    onInteract?.();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1;
    if (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      view.x -= event.deltaX * unit;
      apply();
      return;
    }
    const p = localPoint(event);
    const factor = Math.exp(-event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0022));
    zoomAt(factor, p.x, p.y);
  }, { passive: false });
  // WebKit pinch (GestureEvent): scale relative to where the pinch started.
  let gesture = null;
  root.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    const rect = root.getBoundingClientRect();
    const px = Number.isFinite(event.clientX) ? event.clientX - rect.left : size.w / 2;
    const py = Number.isFinite(event.clientY) ? event.clientY - rect.top : size.h / 2;
    gesture = { k: view.k, px, py };
    onInteract?.();
  });
  root.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    if (!gesture) return;
    zoomAt((gesture.k * (Number(event.scale) || 1)) / view.k, gesture.px, gesture.py);
  });
  root.addEventListener('gestureend', (event) => { event.preventDefault(); gesture = null; });

  nodeLayer.addEventListener('pointerover', (event) => { if (!drag) setHover(nodeIdOf(event.target)); });
  nodeLayer.addEventListener('pointerout', (event) => {
    if (drag) return;
    const from = nodeIdOf(event.target);
    const to = nodeIdOf(event.relatedTarget);
    if (from && from !== to) setHover(to);
  });
  let focusId = null;
  root.addEventListener('focusin', (event) => {
    const id = nodeIdOf(event.target);
    if (focusId && focusId !== id) labelEls.get(focusId)?.classList.remove('is-focus');
    focusId = id;
    if (id) { setRover(id); labelEls.get(id)?.classList.add('is-focus'); setHover(id); ensureVisible(id); }
  });
  root.addEventListener('focusout', (event) => {
    if (focusId) labelEls.get(focusId)?.classList.remove('is-focus');
    focusId = null;
    if (!nodeIdOf(event.relatedTarget)) setHover(null);
  });
  root.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const id = nodeIdOf(event.target);
    if (id && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onOpen?.(id);
      return;
    }
    if (id && (event.key === 'Home' || event.key === 'End')) {
      const shown = ids.filter((candidate) => nodeEls.has(candidate) && visible.has(candidate));
      const target = event.key === 'Home' ? shown[0] : shown[shown.length - 1];
      if (target) { event.preventDefault(); focusOn(target); }
      return;
    }
    if (id && event.key.startsWith('Arrow')) {
      event.preventDefault();
      const target = neighbourOf(id, event.key);
      if (target) focusOn(target);
      return;
    }
    const cx = size.w / 2;
    const cy = size.h / 2;
    if (event.key === '+' || event.key === '=') { event.preventDefault(); onInteract?.(); zoomAt(1.4, cx, cy, true); return; }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); onInteract?.(); zoomAt(1 / 1.4, cx, cy, true); return; }
    if (event.key === '0') { event.preventDefault(); animateTo(fitTarget()); return; }
    if (event.target === root) {
      const pan = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] }[event.key];
      if (pan) { event.preventDefault(); onInteract?.(); animateTo({ k: view.k, x: view.x + pan[0], y: view.y + pan[1] }, 140); }
    }
  });

  // ---- size ---------------------------------------------------------------------------------------------------------
  let fitted = false;
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const next = measure();
    if (!next.w || !next.h) return;
    if (!fitted) {
      size = next;
      fitted = true;
      const restore = initialView && Number.isFinite(initialView.k) && Number.isFinite(initialView.x) && Number.isFinite(initialView.y);
      Object.assign(view, restore ? { k: clampK(initialView.k), x: initialView.x, y: initialView.y } : fitTarget());
      applyNow();
      if (selectedId) ensureVisible(selectedId);
      return;
    }
    // Refit while the person hasn't zoomed or moved the map; otherwise keep its middle in the middle when the
    // inspector docks or the window changes.
    if (autoFit() && !selectedId) {
      size = next;
      Object.assign(view, fitTarget());
      apply();
      return;
    }
    view.x += (next.w - size.w) / 2;
    view.y += (next.h - size.h) / 2;
    size = next;
    apply();
    if (selectedId) ensureVisible(selectedId);
  }) : null;
  resizeObserver?.observe(root);
  setRover(selectedId); // the one node Tab reaches (rev a11y-perf-3)

  if (!reducedMotion()) {
    root.classList.add('is-entering');
    setTimeout(() => root.classList.remove('is-entering'), 900);
  }

  return {
    el: root,
    setVisible,
    setMatches,
    setSelected,
    setHover,
    zoomIn() { zoomAt(1.4, size.w / 2, size.h / 2, true); },
    zoomOut() { zoomAt(1 / 1.4, size.w / 2, size.h / 2, true); },
    fit({ animate = true } = {}) { if (!size.w) size = measure(); animateTo(fitTarget(), animate ? 260 : 0); fitted = Boolean(size.w); },
    centerOn,
    ensureVisible,
    focusNode(id) { const el = nodeEls.get(id); if (el) { setRover(id); el.focus({ preventScroll: true }); return true; } return false; },
    view: () => ({ ...view }),
    sized: () => Boolean(size.w),
    nodeCount: () => nodeEls.size,
    destroy() {
      stopAnim();
      clearTimeout(labelTimer);
      if (frame) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      root.remove();
      host.style.backgroundSize = '';
      host.style.backgroundPosition = '';
      void doc;
    },
  };
}
