// Capiz › Chat: where the boxes, lines and frames of a flowchart stand. Pure: sizes in, places out, always the same for the same graph.
//
// The boxes stand in rows, and lines go from row to row. Everything is computed as if the graph ran downwards and is turned at the end.
// A group (a subgraph, a composite state) is laid out by itself and is then one box in the row around it, so its frame can hold nothing that is
// not in it. A line that goes in or out has a port on the frame. A line over several rows has a place of its own in every row that it passes,
// and so has a label: therefore neither can ever lie on a box. What leads back up goes around at the side of the boxes.
//
//   layout({ direction: 'TD' | 'BT' | 'LR' | 'RL',
//            nodes:  [{ id, w, h, group, inset?(side, offset), pointed?, notes?: [{ w, h, side: 'left' | 'right' }] }],
//            groups: [{ id, group, direction?, title?: { w, h } }],                          `group`: the one around it, or null. Ids are used once
//            edges:  [{ from, to, label?: { w, h }, sort? }] },                              `sort`: lines of one sort may run into each other
//          { width, tight })
//   → { w, h, nodes: Map id → { x, y, w, h, notes: [{ x, y, w, h }] }, groups: Map id → { x, y, w, h, title: { x, y } | null },
//       edges: [{ parts: [[[x, y], …], …], label: { x, y, w, h } | null } | null], crossings }
//
// x and y are left upper corners. The parts of a line go from `from` to `to`, with a gap where the label stands. null: a line that can't be
// drawn (from a group into itself). `inset` says how far the outline of a shape lies inside its box at that place.

const TOP = '';                                  // the level around everything
const LINES = 12;                                // between two lines side by side
const LANE = 18;                                 // a line that goes around a box keeps this far away from it
const PAD = 16;                                  // from a frame to what is in it
const SMALL = 14;                                // a step aside that looks like a mistake
const SIDES = {
  TD: { top: 'top', bottom: 'bottom', left: 'left', right: 'right' }, BT: { top: 'bottom', bottom: 'top', left: 'left', right: 'right' },
  LR: { top: 'left', bottom: 'right', left: 'top', right: 'bottom' }, RL: { top: 'right', bottom: 'left', left: 'top', right: 'bottom' },
};
const flat = (direction) => direction === 'LR' || direction === 'RL';
const sum = (list) => list.reduce((all, value) => all + value, 0);

export function layout(graph, { width = Infinity, tight = false } = {}) {
  const levels = structure(graph);
  const once = (hints) => {
    const placed = place(levels, TOP, { width, tight, hints });
    return finish(graph, levels, placed);
  };
  let best = once(null);
  // The order inside a group can only be right once it is known where the others stand that it talks to. So: look, and arrange again.
  if (graph.nodes.length <= 80 && [...levels.values()].some((level) => level.id !== TOP && level.ports.size > 1)) {
    for (let i = 0; i < 2 && best.crossings > 0; i += 1) {
      const next = once(hintsOf(levels, best));
      if (next.crossings >= best.crossings) break;
      best = next;
    }
  }
  return best;
}

// ---------- which boxes and lines belong to which level ----------
function structure(graph) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const fresh = (id, more) => [id, { id, nodes, items: [], links: [], loops: new Map(), ports: new Map(), touched: false, ...more }];
  const levels = new Map([fresh(TOP, { direction: graph.direction }), ...graph.groups.map((group) => fresh(group.id, { group }))]);
  const above = (id) => (nodes.get(id) ?? levels.get(id).group).group ?? TOP;
  const paths = new Map();
  const path = (id) => {
    if (!paths.has(id)) { const up = above(id); paths.set(id, up === TOP ? [id] : [...path(up), id]); }
    return paths.get(id);
  };
  // A group stands in the order of its first box.
  const seen = new Set();
  for (const id of [...nodes.keys(), ...graph.groups.map((group) => group.id)]) {
    for (const step of path(id)) if (!seen.has(step)) { seen.add(step); levels.get(above(step)).items.push(step); }
  }
  graph.edges.forEach((edge, index) => {
    const from = path(edge.from);
    const to = path(edge.to);
    let at = 0;
    while (at < from.length && from[at] === to[at]) at += 1;
    const level = levels.get(at ? from[at - 1] : TOP);
    if (edge.from === edge.to) { const { loops } = levels.get(above(edge.from)); if (!loops.has(edge.from)) loops.set(edge.from, { index, label: edge.label }); }
    else if (at < from.length && at < to.length) level.links.push({ index, edge, upper: from[at], lower: to[at], back: false, inner: [from.slice(at), to.slice(at)] });
  });
  for (const level of levels.values()) turnBack(level);
  for (const level of levels.values()) {
    for (const link of level.links) {
      const [from, to] = link.inner;
      // Which way a line goes through a frame: the upper end leaves its group at the bottom, the lower one is reached from the top.
      link.upperPort = ports(levels, link.back ? to : from, 'out', link);
      link.lowerPort = ports(levels, link.back ? from : to, 'in', link);
    }
  }
  return levels;
}

/** Lines that close a circle are turned around for the rows. Which ones, is told by a walk that begins where the author began. */
function turnBack(level) {
  const out = new Map(level.items.map((id) => [id, []]));
  const into = new Map(level.items.map((id) => [id, 0]));
  for (const link of level.links) { out.get(link.upper).push(link); into.set(link.lower, into.get(link.lower) + 1); }
  const state = new Map();
  for (const start of [...level.items.filter((id) => !into.get(id)), ...level.items]) {
    if (state.has(start)) continue;
    const stack = [[start, 0]];
    state.set(start, 'open');
    while (stack.length) {
      const top = stack.at(-1);
      const link = out.get(top[0])[top[1]];
      top[1] += 1;
      if (!link) { state.set(top[0], 'done'); stack.pop(); continue; }
      if (state.get(link.lower) === 'open') link.back = true;
      else if (!state.has(link.lower)) { state.set(link.lower, 'open'); stack.push([link.lower, 0]); }
    }
  }
  for (const link of level.links) if (link.back) [link.upper, link.lower] = [link.lower, link.upper];
}

/** The ports of one end of a line on every frame around it. Lines of one sort to the same box share theirs. */
function ports(levels, path, side, link) {
  if (path.length < 2) return null;
  const key = `${side} ${link.back ? 'back ' : ''}${link.edge.sort ?? ''} ${path.at(-1)}`;
  path.slice(0, -1).forEach((id, i) => {
    const level = levels.get(id);
    level.touched = true;
    if (!level.ports.has(key)) level.ports.set(key, { key, side, back: link.back, item: path[i + 1], links: [] });
    level.ports.get(key).links.push(link);
  });
  return key;
}

/** Where the others stand that a port leads to, across the direction of the graph. */
function hintsOf(levels, done) {
  const hints = new Map();
  const across = flat(levels.get(TOP).direction) ? (box) => box.y + box.h / 2 : (box) => box.x + box.w / 2;
  for (const level of levels.values()) {
    for (const port of level.ports.values()) {
      const others = port.links.map((link) => { const [from, to] = link.inner; return ((port.side === 'out') === link.back ? from : to).at(-1); });
      hints.set(`${level.id} ${port.key}`, sum(others.map((id) => across(done.nodes.get(id) ?? done.groups.get(id)))) / others.length);
    }
  }
  return hints;
}

// ---------- one level ----------
/** Lays out a level and, before it, everything inside it. Places are relative to its left upper corner. */
function place(levels, id, options) {
  const level = levels.get(id);
  // Lines from outside come in the direction of the figure, so a group with such lines can't have one of its own (as in mermaid).
  const direction = id === TOP ? level.direction : level.group.direction && !level.touched ? level.group.direction : options.direction;
  const inner = { ...options, direction, width: options.width - (id === TOP ? 0 : 2 * PAD) };
  const children = new Map(level.items.filter((item) => levels.has(item)).map((item) => [item, place(levels, item, inner)]));
  const items = new Map(level.items.map((item) => [item, boxOf(level, item, children.get(item), direction)]));
  const ranks = ranksOf(level, items, flat(direction) ? Infinity : inner.width, inner.tight);
  const net = rowsOf(level, items, ranks, direction, options.hints);
  const crossings = goAround(net, arrange(net));
  columns(net, gaps(direction, options.tight));
  straighten(net);
  channels(net, direction);
  return { ...turned(level, items, net, children, direction), children, crossings: crossings + sum([...children.values()].map((child) => child.crossings)) };
}

/** What a row knows of a box: `w` along the row, `h` across it, how far everything around it reaches to the left and right of its middle. */
function boxOf(level, id, child, direction) {
  const node = level.nodes.get(id);
  const lying = flat(direction);
  const [w, h] = lying ? [(child ?? node).h, (child ?? node).w] : [(child ?? node).w, (child ?? node).h];
  const box = { id, w, h, tall: h, left: w / 2, right: w / 2, blocked: { left: false, right: false }, notes: [], inset: () => 0, pointed: Boolean(node?.pointed) };
  if (node?.inset) box.inset = (side, offset) => node.inset(SIDES[direction][side], offset);
  if (child) box.ports = new Map([...child.ports].map(([key, port]) => [key, lying ? port.y - child.h / 2 : port.x - child.w / 2]));
  for (const note of node?.notes ?? []) {
    const side = box.blocked[note.side] ? other(note.side) : note.side;
    const [along, deep] = lying ? [note.h, note.w] : [note.w, note.h];
    box.notes.push({ side, at: box[side] + LANE, w: along, h: deep });
    box[side] += LANE + along;
    box.tall = Math.max(box.tall, deep);
    box.blocked[side] = true;
  }
  const loop = level.loops.get(id);
  if (loop) {
    // A line from a box to itself is a bow at its side, and the label stands behind the bow.
    const side = box.blocked.right && !box.blocked.left ? 'left' : 'right';
    box.loop = { index: loop.index, side, out: box[side] + 22, label: null };
    box[side] += 22;
    if (loop.label) {
      box.loop.label = lying ? { w: loop.label.h, h: loop.label.w } : { ...loop.label };
      box[side] += box.loop.label.w + 6;
      box.tall = Math.max(box.tall, box.loop.label.h);
    }
    box.blocked[side] = true;
  }
  return box;
}

// ---------- rows ----------
function ranksOf(level, items, most, tight) {
  const out = new Map(level.items.map((id) => [id, []]));
  const into = new Map(level.items.map((id) => [id, []]));
  for (const link of level.links) { out.get(link.upper).push(link); into.get(link.lower).push(link); }
  const waiting = new Map(level.items.map((id) => [id, into.get(id).length]));
  const order = level.items.filter((id) => !waiting.get(id));
  for (let i = 0; i < order.length; i += 1) for (const { lower } of out.get(order[i])) { waiting.set(lower, waiting.get(lower) - 1); if (!waiting.get(lower)) order.push(lower); }
  const rank = new Map();
  for (const id of order) rank.set(id, Math.max(0, ...into.get(id).map((link) => rank.get(link.upper) + 1)));
  // What nothing leads to stands just above the box that it leads to, not at the very top.
  const free = new Set();
  for (const id of order) if (into.get(id).every(({ upper }) => free.has(upper) && out.get(upper).length === 1)) free.add(id);
  for (const id of [...order].reverse()) {
    if (out.get(id).length && (free.has(id) || out.get(id).length > into.get(id).length)) rank.set(id, Math.max(rank.get(id), Math.min(...out.get(id).map((link) => rank.get(link.lower))) - 1));
  }
  // How far it goes on below a box and above it: tells the main way through the figure.
  const below = new Map();
  for (const id of [...order].reverse()) below.set(id, Math.max(0, ...out.get(id).map((link) => below.get(link.lower) + 1)));
  const over = new Map();
  for (const id of order) over.set(id, Math.max(0, ...into.get(id).map((link) => over.get(link.upper) + 1)));

  // Parts that have nothing to do with each other stand side by side as long as there is room, then below each other.
  const part = new Map();
  for (const id of level.items) {
    if (part.has(id)) continue;
    const mine = [id];
    part.set(id, mine);
    for (let i = 0; i < mine.length; i += 1) for (const link of [...out.get(mine[i]), ...into.get(mine[i])]) for (const next of [link.upper, link.lower]) if (!part.has(next)) { part.set(next, mine); mine.push(next); }
  }
  const parts = [...new Set(part.values())].map((mine) => {
    const first = Math.min(...mine.map((id) => rank.get(id)));
    const wide = [];
    for (const id of mine) { rank.set(id, rank.get(id) - first); wide[rank.get(id)] = (wide[rank.get(id)] ?? 0) + items.get(id).left + items.get(id).right + (tight ? 20 : 28); }
    return { mine, w: Math.max(...wide), deep: wide.length };
  });
  const single = parts.every((entry) => entry.deep === 1);
  // Rows of single boxes get about the same number of them, not four and then one.
  const share = single && sum(parts.map((entry) => entry.w)) > most ? Math.ceil(parts.length / Math.ceil(sum(parts.map((entry) => entry.w)) / most)) : Infinity;
  let base = 0;
  let shelf = { w: 0, deep: 0, count: 0 };
  for (const { mine, w, deep } of parts) {
    if (shelf.count && (shelf.w + w > most + 28 || shelf.count >= share)) { base += shelf.deep; shelf = { w: 0, deep: 0, count: 0 }; }
    for (const id of mine) rank.set(id, rank.get(id) + base);
    shelf = { w: shelf.w + w, deep: Math.max(shelf.deep, deep), count: shelf.count + 1 };
  }
  return { rank, below, over };
}

/**
 * Everything that has a place in a row, and the short pieces of line between a row and the next one.
 *   spot   { row, kind: 'box' | 'line' | 'label' | 'port', left, right, h, x }
 *   piece  { a, b: spots, ao, bo: where it meets them, from their middles, chain }
 *   chain  a whole line on this level: { link?, port?, back, open: { upper, lower }: whether that end is a box itself, spots, pieces }
 */
function rowsOf(level, items, { rank, below, over }, direction, hints) {
  const rows = [];
  const add = (kind) => { rows.push({ kind, spots: [] }); return rows.length - 1; };
  const most = Math.max(-1, ...rank.values());
  // A label stands behind the first box of its line. One that comes along anyway has a place in a row of boxes, so it needs no row of its own.
  const lying = flat(direction);
  const named = level.links.filter((link) => link.edge.label).map((link) => ({ link, from: rank.get(link.upper), to: rank.get(link.lower) }));
  const needed = new Set(named.filter(({ from, to }) => to - from === 1).map(({ from }) => from));
  const labels = new Map(named.map(({ link, from, to }) => {
    const ways = Array.from({ length: to - from }, (_, i) => (link.back ? to - 1 - i : from + i));
    const found = ways.find((r) => needed.has(r));
    return [link, found !== undefined ? { behind: found } : { beside: link.back ? to - 1 : from + 1 }];
  }));
  const has = (side) => [...level.ports.values()].some((port) => port.side === side);
  const title = level.group?.title && !lying ? level.group.title : null;
  const top = has('in') ? add('port') : -1;
  const heading = title && direction !== 'BT' ? add('title') : -1;
  const at = [];
  const labelAt = [];
  for (let r = 0; r <= most; r += 1) { at.push(add('box')); if (needed.has(r)) labelAt[r] = add('label'); }
  const heading2 = title && direction === 'BT' ? add('title') : -1;
  const bottom = has('out') ? add('port') : -1;

  const net = { rows, spots: [], pieces: [], chains: [], items: new Map(), title: null };
  const spot = (row, kind, left, right, h, more = {}) => { const one = { n: net.spots.length, row, kind, left, right, h, x: 0, up: [], down: [], ...more }; net.spots.push(one); rows[row].spots.push(one); return one; };
  if (title) net.title = { ...title, row: Math.max(heading, heading2) };
  for (const id of level.items) {
    const box = items.get(id);
    net.items.set(id, spot(at[rank.get(id)], 'box', box.left, box.right, box.tall, { box, below: below.get(id), over: over.get(id) }));
  }
  const chain = (start, end, more) => {
    const one = { ...more, spots: [start], pieces: [] };
    const place = more.link && labels.get(more.link);
    const labelRow = place ? (place.beside === undefined ? labelAt[place.behind] : at[place.beside]) : -1;
    for (let row = start.row + 1; row <= end.row; row += 1) {
      const label = row === labelRow ? more.link.edge.label : null;
      const [w, h] = label ? (lying ? [label.h, label.w] : [label.w, label.h]) : [0, 0];
      one.spots.push(row === end.row ? end : spot(row, label ? 'label' : 'line', w / 2, w / 2, h));
      if (label) one.label = one.spots.at(-1);
    }
    for (let i = 1; i < one.spots.length; i += 1) {
      const piece = { a: one.spots[i - 1], b: one.spots[i], ao: 0, bo: 0, chain: one, first: i === 1, last: i === one.spots.length - 1 };
      one.pieces.push(piece);
      net.pieces.push(piece);
      piece.a.down.push(piece);
      piece.b.up.push(piece);
    }
    net.chains.push(one);
    return one;
  };
  const meets = (id, key) => (key ? items.get(id).ports.get(key) : 0);
  for (const link of level.links) {
    const one = chain(net.items.get(link.upper), net.items.get(link.lower), { link, back: link.back, open: { upper: !link.upperPort, lower: !link.lowerPort } });
    one.pieces[0].ao = meets(link.upper, link.upperPort);
    one.pieces.at(-1).bo = meets(link.lower, link.lowerPort);
  }
  for (const port of level.ports.values()) {
    const mine = spot(port.side === 'in' ? top : bottom, 'port', 0, 0, 0, { port, hint: hints?.get(`${level.id} ${port.key}`) });
    const item = net.items.get(port.item);
    const inner = items.get(port.item).ports?.get(port.key);
    const offset = inner ?? 0;
    const more = { port, back: port.back, open: { upper: port.side === 'out' && inner === undefined, lower: port.side === 'in' && inner === undefined } };
    const one = port.side === 'in' ? chain(mine, item, more) : chain(item, mine, more);
    if (port.side === 'in') one.pieces.at(-1).bo = offset;
    else one.pieces[0].ao = offset;
  }
  return net;
}

// ---------- the order in the rows: few crossings ----------
const share = (spot, offset) => offset / Math.max(1, spot.left + spot.right) * 0.98;
function crossingsAt(row, at) {
  const lines = row.spots.flatMap((spot) => spot.down.map((piece) => [at[spot.n] + share(spot, piece.ao), at[piece.b.n] + share(piece.b, piece.bo)]));
  if (lines.length < 2) return 0;
  lines.sort((one, two) => one[0] - two[0] || one[1] - two[1]);
  const places = new Map([...new Set(lines.map((line) => line[1]))].sort((one, two) => one - two).map((value, i) => [value, i + 1]));
  const tree = new Uint32Array(places.size + 1);
  let count = 0;
  lines.forEach(([, to], done) => {
    let before = 0;
    for (let i = places.get(to); i > 0; i -= i & -i) before += tree[i];
    count += done - before;
    for (let i = places.get(to); i <= places.size; i += i & -i) tree[i] += 1;
  });
  return count;
}

/** Puts the spots of every row into a good order and gives back how many crossings are left. */
function arrange(net) {
  const { rows, spots } = net;
  const at = new Float64Array(spots.length);
  const number = (row) => row.spots.forEach((spot, i) => { at[spot.n] = i; });
  if (!net.ordered) {
    // The first order: from box to box along the lines, as somebody would read them.
    const seen = new Set();
    const fresh = rows.map(() => []);
    for (const row of rows) {
      for (const start of row.spots) {
        const stack = [start];
        while (stack.length) {
          const spot = stack.pop();
          if (seen.has(spot)) continue;
          seen.add(spot);
          fresh[spot.row].push(spot);
          for (let i = spot.down.length - 1; i >= 0; i -= 1) stack.push(spot.down[i].b);
        }
      }
    }
    rows.forEach((row, i) => { row.spots = fresh[i]; });
    // Ports whose other end is known stand in that order and stay there.
    for (const row of rows) if (row.kind === 'port' && row.spots.every((spot) => spot.hint !== undefined)) { row.spots.sort((one, two) => one.hint - two.hint); row.still = true; }
    net.ordered = true;
  }
  rows.forEach(number);
  const total = () => sum(rows.map((row) => crossingsAt(row, at)));
  let best = { count: total(), order: rows.map((row) => [...row.spots]) };
  const keep = () => { const count = total(); if (count < best.count) best = { count, order: rows.map((row) => [...row.spots]) }; };

  const sweep = (row, down) => {
    if (row.still || row.spots.length < 2) return;
    const heavy = new Map();
    for (const spot of row.spots) {
      const pieces = down ? spot.up : spot.down;
      if (!pieces.length) continue;
      heavy.set(spot, sum(pieces.map((piece) => (down ? at[piece.a.n] + share(piece.a, piece.ao) - share(spot, piece.bo) : at[piece.b.n] + share(piece.b, piece.bo) - share(spot, piece.ao)))) / pieces.length);
    }
    // What has no line there keeps its place in the row.
    const moving = row.spots.filter((spot) => heavy.has(spot)).sort((one, two) => heavy.get(one) - heavy.get(two) || at[one.n] - at[two.n]);
    row.spots = row.spots.map((spot) => (heavy.has(spot) ? moving.shift() : spot));
    number(row);
  };
  /** How many crossings go when two neighbours change places. */
  const gain = (one, two) => {
    let count = 0;
    for (const [list, end, offset] of [['up', 'a', 'ao'], ['down', 'b', 'bo']]) {
      for (const first of one[list]) {
        const from = at[first[end].n] + share(first[end], first[offset]);
        for (const second of two[list]) count += Math.sign(from - at[second[end].n] - share(second[end], second[offset]));
      }
    }
    return count;
  };
  const swap = () => {
    let better = false;
    for (const row of rows) {
      if (row.still) continue;
      for (let i = 0; i + 1 < row.spots.length; i += 1) {
        const [one, two] = [row.spots[i], row.spots[i + 1]];
        if (gain(one, two) <= 0) continue;
        row.spots[i] = two;
        row.spots[i + 1] = one;
        at[two.n] = i;
        at[one.n] = i + 1;
        better = true;
      }
    }
    return better;
  };
  const small = spots.length < 260;
  for (let i = 0; i < (small ? 12 : spots.length < 1500 ? 6 : 3) && best.count > 0; i += 1) {
    if (i % 2) for (let r = rows.length - 2; r >= 0; r -= 1) sweep(rows[r], false);
    else for (let r = 1; r < rows.length; r += 1) sweep(rows[r], true);
    for (let n = 0; n < (small ? 6 : 1) && swap(); n += 1);
    keep();
  }
  rows.forEach((row, i) => { row.spots = best.order[i]; number(row); });
  // Lines pass a title straight, so the ports before it stand in the same order as the places beside it.
  if (net.title && rows[net.title.row].spots.length) {
    const row = rows[net.title.row];
    const gate = rows[net.title.row + (net.title.row ? (rows[net.title.row - 1].kind === 'port' ? -1 : 1) : 1)];
    const beside = (port) => { const [piece] = [...port.up, ...port.down]; return piece.a === port ? piece.b : piece.a; };
    if (gate.still) row.spots = gate.spots.map(beside);
    else gate.spots.sort((one, two) => at[beside(one).n] - at[beside(two).n]);
    number(row);
    number(gate);
    return total();
  }
  return best.count;
}

/** A line that leads back leaves its boxes at one side of them, best where it runs anyway. Gives back how many crossings are left. */
function goAround(net, crossings) {
  const chains = net.chains.filter((chain) => chain.back && (chain.open.upper || chain.open.lower));
  if (!chains.length) return crossings;
  /** Its own way out of a box, or null if notes and bows are at both sides: then it goes through the top or the bottom like the others. */
  const free = (spot, wish) => (!spot.box.blocked[wish] ? wish : !spot.box.blocked[other(wish)] ? other(wish) : null);
  const set = (chain, wish) => { const { open, spots } = chain; chain.sides = { upper: open.upper ? free(spots[0], wish) : null, lower: open.lower ? free(spots.at(-1), wish) : null }; };
  const dress = () => {
    const lanes = new Map();
    for (const spot of net.items.values()) { spot.box.lanes = {}; spot.left = spot.box.left; spot.right = spot.box.right; }
    for (const { sides, pieces } of chains) {
      for (const [side, spot, piece, key, way] of [[sides.upper, pieces[0].a, pieces[0], 'ao', 'down'], [sides.lower, pieces.at(-1).b, pieces.at(-1), 'bo', 'up']]) {
        if (!side) continue;
        const name = `${spot.n} ${side} ${way}`;
        if (!lanes.has(name)) lanes.set(name, { spot, side, way, list: [] });
        lanes.get(name).list.push({ piece, key, near: way === 'down' ? piece.b : piece.a });
      }
    }
    for (const { spot, side, way, list } of lanes.values()) {
      const sign = side === 'left' ? -1 : 1;
      const row = net.rows[list[0].near.row].spots;
      // Several lines at one side lie in lanes beside each other, the one that stays closest inside.
      list.sort((one, two) => sign * (row.indexOf(one.near) - row.indexOf(two.near))).forEach(({ piece, key }, i) => {
        piece[key] = sign * (spot.box[side] + LANE + Math.min(i, 3) * LINES);
        spot[side] = Math.max(spot[side], Math.abs(piece[key]));
      });
      (spot.box.lanes[side] ??= {})[way] = true;
    }
  };
  for (const chain of chains) {
    const { pieces, open } = chain;
    const [mine, list, end] = open.upper ? [pieces[0], pieces[0].a.down, 'b'] : [pieces.at(-1), pieces.at(-1).b.up, 'a'];
    const row = net.rows[mine[end].row].spots;
    const rest = list.filter((piece) => !piece.chain.back).map((piece) => row.indexOf(piece[end]));
    set(chain, rest.length && row.indexOf(mine[end]) < Math.min(...rest) ? 'left' : 'right');
  }
  dress();
  let best = arrange(net);
  // In a small figure every one of them is tried at the other side too.
  if (chains.length <= 6 && net.spots.length <= 160) {
    for (const chain of chains) {
      if (!best) break;
      const [before, order] = [chain.sides, net.rows.map((row) => row.spots)];
      for (const wish of ['left', 'right']) {
        set(chain, wish);
        dress();
        const count = arrange(net);
        if (count < best) { best = count; break; }
        chain.sides = before;
        dress();
        net.rows.forEach((row, r) => { row.spots = order[r]; });
      }
    }
  }
  dress();
  return best;
}
const other = (side) => (side === 'left' ? 'right' : 'left');

// ---------- places along the rows ----------
function gaps(direction, tight) {
  const boxes = flat(direction) ? 20 : tight ? 20 : 28;
  return (one, two) => {
    const kinds = [one.kind, two.kind];
    if (kinds[0] === 'box' && kinds[1] === 'box') return boxes;
    if (kinds.includes('box')) return 16;
    return kinds.includes('label') ? 12 : 14;
  };
}

function columns(net, gap) {
  const { count, block, offset, order, into, out, links } = blocksOf(net, straight(net), gap) ?? blocksOf(net, new Set(), gap);
  const want = new Float64Array(count);
  const weight = new Float64Array(count);
  let x = settle(want, new Float64Array(count).fill(1), order, into, out);
  for (let round = 0; round < (count < 120 ? 60 : count < 400 ? 24 : 10); round += 1) {
    want.fill(0);
    weight.fill(0.0005);
    for (const { a, b, apart, heavy } of links) {
      want[a] += heavy * (x[b] + apart); weight[a] += heavy;
      want[b] += heavy * (x[a] - apart); weight[b] += heavy;
    }
    for (let i = 0; i < count; i += 1) want[i] = x[i] + 0.7 * (want[i] / weight[i] - x[i]);
    const next = settle(want, weight, order, into, out);
    let far = 0;
    for (let i = 0; i < count; i += 1) far = Math.max(far, Math.abs(next[i] - x[i]));
    x = next;
    if (far < 0.2) break;
  }
  // Whole pixels keep the lines sharp. Rounding may have moved two of them too close to each other.
  for (const i of order) { x[i] = Math.round(x[i]); for (const { from, gap: least } of into[i]) x[i] = Math.max(x[i], x[from] + Math.ceil(least - 1e-6)); }
  for (const spot of net.spots) spot.x = x[block[spot.n]] + offset[spot.n];
}

/**
 * The pieces that become straight: the long parts of lines, and the main way through the figure. It goes on straight below a box to where the most
 * still follows; branches of the same length stand evenly on both sides instead.
 */
function straight(net) {
  const far = (piece, down) => { const { spots } = piece.chain; return down ? spots.at(-1).below ?? -1 : spots[0].over ?? -1; };
  const main = (pieces, down) => {
    const ahead = pieces.filter((piece) => !piece.chain.back);
    const list = ahead.length ? ahead : pieces.filter((piece) => !piece.chain.sides);
    if (list.length < 2) return list[0];
    const most = Math.max(...list.map((piece) => far(piece, down)));
    const longest = list.filter((piece) => far(piece, down) === most);
    if (longest.length === 1) return longest[0];
    if (longest.length < list.length || list.length % 2 === 0) return undefined;
    const row = net.rows[down ? list[0].b.row : list[0].a.row].spots;
    return [...list].sort((one, two) => row.indexOf(down ? one.b : one.a) - row.indexOf(down ? two.b : two.a))[(list.length - 1) / 2];
  };
  const chosen = new Map(net.spots.map((spot) => [spot, { up: main(spot.up, false), down: main(spot.down, true) }]));
  const long = (piece) => piece.a.kind !== 'box' && piece.b.kind !== 'box' && piece.a.kind !== 'port' && piece.b.kind !== 'port';
  const passing = (piece) => net.title && [piece.a, piece.b].some((spot) => spot.kind === 'port') && [piece.a, piece.b].some((spot) => spot.row === net.title.row);
  const candidates = [...net.pieces.filter(passing), ...net.pieces.filter(long), ...net.pieces.filter((piece) => !long(piece) && !piece.chain.sides && chosen.get(piece.a).down === piece && chosen.get(piece.b).up === piece)];
  const index = new Map();
  for (const row of net.rows) row.spots.forEach((spot, i) => index.set(spot, i));
  const taken = net.rows.map(() => []);
  const out = new Set();
  for (const piece of candidates) {
    const [a, b] = [index.get(piece.a), index.get(piece.b)];
    // Two that cross can't both be straight.
    if (taken[piece.a.row].some(([c, d]) => (a - c) * (b - d) <= 0)) continue;
    taken[piece.a.row].push([a, b]);
    out.add(piece);
  }
  return out;
}

/**
 * What hangs together by straight pieces moves as one block. `into` and `out`: { from, to, gap }, which blocks stand left and right of it, and how
 * far away at least. null: two pieces pull a block through itself.
 */
function blocksOf(net, lines, gap) {
  const block = new Int32Array(net.spots.length).fill(-1);
  const offset = new Float64Array(net.spots.length);
  let count = 0;
  for (const row of net.rows) {
    for (const spot of row.spots) {
      const piece = spot.up.find((one) => lines.has(one));
      if (piece) { block[spot.n] = block[piece.a.n]; offset[spot.n] = offset[piece.a.n] + piece.ao - piece.bo; } else { block[spot.n] = count; count += 1; }
    }
  }
  const pairs = new Map();
  for (const row of net.rows) {
    for (let i = 1; i < row.spots.length; i += 1) {
      const [one, two] = [row.spots[i - 1], row.spots[i]];
      const [from, to] = [block[one.n], block[two.n]];
      if (from === to) return null;
      const least = offset[one.n] + one.right + gap(one, two) + two.left - offset[two.n];
      const key = from * count + to;
      if (!(pairs.get(key) >= least)) pairs.set(key, least);
    }
  }
  const into = Array.from({ length: count }, () => []);
  const out = Array.from({ length: count }, () => []);
  for (const [key, least] of pairs) { const tie = { from: Math.floor(key / count), to: key % count, gap: least }; into[tie.to].push(tie); out[tie.from].push(tie); }
  const left = into.map((list) => list.length);
  const order = [];
  for (let i = 0; i < count; i += 1) if (!left[i]) order.push(i);
  for (let i = 0; i < order.length; i += 1) for (const { to } of out[order[i]]) { left[to] -= 1; if (!left[to]) order.push(to); }
  if (order.length < count) return null;
  const links = [];
  const settled = new Set([...lines].flatMap((piece) => [`${piece.a.n} down`, `${piece.b.n} up`]));
  for (const piece of net.pieces) {
    const [a, b] = [block[piece.a.n], block[piece.b.n]];
    if (a === b) continue;
    // One of many counts less, so that a box stands in the middle above its own ones and is not pulled aside by those around it. Where another
    // line goes on straight, this one hardly counts, and one that goes around may be where there is room.
    const many = Math.max(piece.a.kind === 'box' ? piece.a.down.length : 1, piece.b.kind === 'box' ? piece.b.up.length : 1);
    links.push({ a, b, apart: offset[piece.b.n] + piece.bo - offset[piece.a.n] - piece.ao, heavy: (piece.chain.back ? 0.3 : 1) * (settled.has(`${piece.a.n} down`) || settled.has(`${piece.b.n} up`) ? 0.1 : 1) / many ** 2 });
  }
  return { count, block, offset, order, into, out, links };
}

/**
 * Everything as near as possible to where it wants to be, and never closer together than allowed (`into` and `out`: { from, to, gap } per piece).
 * What gets too close sticks together and moves as one. Where the two halves of such a group pull apart, it comes loose again.
 */
function settle(want, weight, order, into, out) {
  const count = want.length;
  const group = new Array(count);
  const offset = new Float64Array(count);
  const place = (v) => group[v].at + offset[v];
  const make = (all, ties) => {
    const mine = { all, ties, weight: 0, pull: 0, at: 0 };
    for (const v of all) { group[v] = mine; mine.weight += weight[v]; mine.pull += weight[v] * (want[v] - offset[v]); }
    mine.at = mine.pull / mine.weight;
    return mine;
  };
  const join = (tie) => {
    const [a, b] = [group[tie.from], group[tie.to]];
    const shift = offset[tie.from] + tie.gap - offset[tie.to];
    // The smaller one joins the larger one.
    const [large, small, by] = a.all.length >= b.all.length ? [a, b, shift] : [b, a, -shift];
    for (const v of small.all) { offset[v] += by; group[v] = large; large.all.push(v); large.pull += weight[v] * (want[v] - offset[v]); }
    large.ties.push(...small.ties, tie);
    large.weight += small.weight;
    large.at = large.pull / large.weight;
    return large;
  };
  /** Takes along whatever is in the way at one side of a group. */
  const push = (first, ties) => {
    for (let mine = first; ;) {
      let worst = null;
      let most = 1e-7;
      for (const v of mine.all) {
        for (const tie of ties[v]) {
          if (group[tie.from] === group[tie.to]) continue;
          const short = place(tie.from) + tie.gap - place(tie.to);
          if (short > most) { most = short; worst = tie; }
        }
      }
      if (!worst) return;
      mine = join(worst);
    }
  };
  const beside = Array.from({ length: count }, () => []);
  const force = new Float64Array(count);
  /** The place where a group should come apart: { tie, far: whether a piece is behind it }. */
  const weakest = (mine) => {
    for (const v of mine.all) { beside[v].length = 0; force[v] = weight[v] * (place(v) - want[v]); }
    for (const tie of mine.ties) { beside[tie.from].push(tie); beside[tie.to].push(tie); }
    const way = [mine.all[0]];
    const by = [null];
    for (let i = 0; i < way.length; i += 1) for (const tie of beside[way[i]]) if (tie !== by[i]) { way.push(tie.from === way[i] ? tie.to : tie.from); by.push(tie); }
    let [tie, least] = [null, -0.05 * mine.weight / mine.all.length];
    for (let i = way.length - 1; i > 0; i -= 1) {
      const holds = by[i].to === way[i] ? force[way[i]] : -force[way[i]];
      if (holds < least) { least = holds; tie = by[i]; }
      force[by[i].to === way[i] ? by[i].from : by[i].to] += force[way[i]];
    }
    if (!tie) return null;
    const far = new Set([tie.to]);
    for (const v of far) for (const one of beside[v]) if (one !== tie) { far.add(one.from); far.add(one.to); }
    return { tie, far };
  };
  for (const i of order) push(make([i], []), into);
  const open = [...new Set(group)];
  for (let left = 2 * count; open.length && left > 0; left -= 1) {
    const mine = open.pop();
    if (mine.ties.length === 0 || group[mine.all[0]] !== mine) continue;
    const found = weakest(mine);
    if (!found) continue;
    const { tie, far } = found;
    const parts = [false, true].map((side) => make(mine.all.filter((v) => far.has(v) === side), mine.ties.filter((one) => one !== tie && far.has(one.to) === side)));
    push(parts[0], into);
    push(group[tie.to], out);
    open.push(group[tie.from], group[tie.to]);
  }
  return Float64Array.from({ length: count }, (_, v) => place(v));
}

/** A line around the side runs straight if there is room for it, further outside than it has to. */
function straighten(net) {
  const out = ({ pieces }) => Math.max(Math.abs(pieces[0].ao), Math.abs(pieces.at(-1).bo));
  for (const chain of net.chains.filter((one) => one.sides).sort((one, two) => out(two) - out(one))) {
    const { sides, pieces } = chain;
    if (!(sides.upper ?? sides.lower) || (sides.upper && sides.lower && sides.upper !== sides.lower)) continue;
    const sign = (sides.upper ?? sides.lower) === 'left' ? -1 : 1;
    const inner = chain.spots.filter((spot) => spot.kind !== 'box');
    const [first, last] = [pieces[0], pieces.at(-1)];
    const ends = [...(sides.upper ? [[first.a, 'ao', first]] : []), ...(sides.lower ? [[last.b, 'bo', last]] : [])];
    const places = [...inner.map((spot) => spot.x), ...ends.map(([spot, key, piece]) => spot.x + piece[key])];
    const x = sign * Math.max(...places.map((place) => sign * place));
    const free = (spot, reach) => {
      const row = net.rows[spot.row].spots;
      const next = row[row.indexOf(spot) + sign];
      return !next || sign * (next.x - sign * (sign > 0 ? next.left : next.right)) >= sign * x + reach + 12;
    };
    // It must not get into or behind the lane of another one at the same side.
    const alone = ends.every(([spot, key, piece]) => (key === 'ao' ? spot.down : spot.up).every((next) => next === piece || !next.chain.sides || sign * next[key] < sign * piece[key] || sign * (spot.x + next[key]) >= sign * x + 10));
    if (!alone || !inner.every((spot) => free(spot, spot.right)) || !ends.every(([spot]) => free(spot, 0))) continue;
    for (const spot of inner) spot.x = x;
    for (const [spot, key, piece] of ends) { piece[key] = x - spot.x; const side = sign < 0 ? 'left' : 'right'; spot[side] = Math.max(spot[side], Math.abs(x - spot.x)); }
  }
}

// ---------- places across the rows, and the ways between them ----------
/** Between two rows every line that has to go sideways gets a height of its own. Lines from one box, or into one box, share it. */
function channels(net, direction) {
  const { rows } = net;
  let y = 0;
  rows.forEach((row, r) => {
    row.y = y;
    row.h = Math.max(row.kind === 'title' ? net.title.h : 0, ...row.spots.map((spot) => spot.h));
    y += row.h;
    if (r === rows.length - 1) return;
    const pieces = row.spots.flatMap((spot) => spot.down);
    let tracks = tracksOf(pieces);
    for (let i = 0; i < 6 && tracks.clash && spreadPorts(tracks.clash); i += 1) tracks = tracksOf(pieces);
    const next = rows[r + 1];
    const lying = flat(direction);
    const lines = pieces.length > 0;
    const after = row.kind === 'port' ? (next.kind === 'title' ? 9 : lines ? 14 : PAD) : row.kind === 'title' ? (lines ? 4 : 10) : row.kind === 'label' ? 10 : 14;
    // An arrow needs a straight end. Rows without a line between them only need a little air.
    const before = next.kind === 'title' ? (tracks.count ? 10 : 0) : !lines ? (row.kind === 'title' ? 0 : 14) : next.kind === 'box' ? 22 : 12;
    const start = y + after;
    for (const piece of pieces) piece.y = start + (tracks.at.get(piece) ?? 0) * LINES;
    y = start + Math.max(0, tracks.count - 1) * LINES + before + (lying && lines && row.kind === 'box' ? 4 : 0);
  });
  net.h = y;
}

function tracksOf(pieces) {
  const key = (side, spot, offset) => `${side} ${spot.n} ${offset}`;
  const uses = new Map();
  const ends = new Map(pieces.map((piece) => [piece, [key('a', piece.a, piece.ao), key('b', piece.b, piece.bo)]]));
  for (const pair of ends.values()) for (const end of pair) uses.set(end, (uses.get(end) ?? 0) + 1);
  const nets = new Map();
  for (const piece of pieces) {
    const [from, to] = [piece.a.x + piece.ao, piece.b.x + piece.bo];
    const [one, two] = ends.get(piece);
    const name = uses.get(one) > 1 ? one : uses.get(two) > 1 ? two : `${one} ${two}`;
    if (!nets.has(name)) nets.set(name, { pieces: [], ups: new Set(), downs: new Set(), bent: false });
    const net = nets.get(name);
    net.pieces.push(piece);
    net.ups.add(from);
    net.downs.add(to);
    net.bent ||= from !== to;
  }
  const list = [...nets.values()].filter((net) => net.bent);
  for (const net of list) { const all = [...net.ups, ...net.downs]; net.lo = Math.min(...all); net.hi = Math.max(...all); }
  const touch = (one, two) => one.lo < two.hi + LINES && two.lo < one.hi + LINES;
  const inside = (places, net) => { let n = 0; for (const x of places) if (x > net.lo && x < net.hi) n += 1; return n; };
  const same = (one, two) => { for (const x of one) for (const z of two) if (Math.abs(x - z) < 6) return true; return false; };
  /** What it costs when `one` turns aside above `two`: crossings, and much more if two different lines would run into each other. */
  const cost = (one, two) => inside(two.ups, one) + inside(one.downs, two) + (same(one.downs, two.ups) ? 1000 : 0);
  const score = new Map(list.map((net) => [net, 0]));
  const near = new Map(list.map((net) => [net, []]));
  for (let i = 0; i < list.length; i += 1) {
    for (let k = i + 1; k < list.length; k += 1) {
      const [one, two] = [list[i], list[k]];
      if (!touch(one, two)) continue;
      const apart = cost(one, two) - cost(two, one);
      near.get(one).push([two, apart]);
      near.get(two).push([one, -apart]);
      score.set(one, score.get(one) + apart);
      score.set(two, score.get(two) - apart);
    }
  }
  const at = new Map();
  let count = 0;
  let clash = null;
  const left = new Set(list);
  while (left.size) {
    let next = null;
    for (const net of left) if (!next || score.get(net) < score.get(next)) next = net;
    left.delete(next);
    next.track = Math.max(0, ...near.get(next).filter(([other]) => !left.has(other)).map(([other]) => other.track + 1));
    for (const [other, apart] of near.get(next)) {
      if (left.has(other)) score.set(other, score.get(other) + apart);
      else if (!clash && same(other.downs, next.ups)) clash = [other, next];
    }
    for (const piece of next.pieces) at.set(piece, next.track);
    count = Math.max(count, next.track + 1);
  }
  return { at, count, clash };
}

/** Two lines would run into each other whatever comes first: one of them meets its box a little beside the middle, on the side it comes from. */
function spreadPorts([upper, lower]) {
  const aside = (spot, key, piece) => (spot.kind === 'box' && !spot.box.pointed && !spot.box.ports && !piece.chain.sides && piece[key] === 0 ? Math.min(LINES, spot.box.w / 2 - 9) : 0);
  const places = [...lower.ups];
  let done = false;
  for (const piece of upper.pieces) {
    const by = piece.last ? aside(piece.b, 'bo', piece) : 0;
    if (by >= 7 && places.some((x) => Math.abs(x - piece.b.x) < 6)) { piece.bo = piece.a.x + piece.ao < piece.b.x ? -by : by; done = true; }
  }
  if (done) return true;
  for (const piece of lower.pieces) {
    const by = piece.first ? aside(piece.a, 'ao', piece) : 0;
    if (by >= 7 && piece.b.x + piece.bo !== piece.a.x) { piece.ao = piece.b.x + piece.bo < piece.a.x ? -by : by; done = true; }
  }
  return done;
}

// ---------- turned into the direction of the figure ----------
function turned(level, items, net, children, direction) {
  const lying = flat(direction);
  const title = level.group?.title;
  const framed = level.id !== TOP;
  const { rows } = net;
  const empty = !net.spots.length;
  const left = empty ? 0 : Math.min(...net.spots.map((spot) => spot.x - spot.left));
  const right = empty ? 0 : Math.max(...net.spots.map((spot) => spot.x + spot.right));
  // Room for the frame: a title above a lying group is beside its rows.
  const pad = framed ? { left: PAD + (lying && title ? title.h + 2 : 0), right: PAD, top: rows[0]?.kind === 'port' ? 0 : rows[0]?.kind === 'title' ? 9 : PAD, bottom: rows.at(-1)?.kind === 'port' ? 0 : rows.at(-1)?.kind === 'title' ? 9 : PAD } : { left: 0, right: 0, top: 0, bottom: 0 };
  if (net.title) {
    // The lines that pass a title stand right of it. What that takes on the left is given to the right too, so the frame stays even.
    const passing = rows[net.title.row].spots.map((spot) => spot.x);
    const more = Math.ceil(Math.max(0, passing.length ? left - Math.min(...passing) + 14 + title.w : (title.w - right + left) / 2));
    pad.left += more;
    pad.right += more;
  }
  const w = right - left + pad.left + pad.right;
  let h = net.h + pad.top + pad.bottom;
  let down = pad.top;
  if (lying && title && framed) { const more = Math.max(0, title.w + 2 * 14 - h); h += more; down += more / 2; }
  const [realW, realH] = lying ? [h, w] : [w, h];
  const point = (x, y) => {
    const [across, along] = [x - left + pad.left, y + down];
    return direction === 'TD' ? [across, along] : direction === 'BT' ? [across, h - along] : direction === 'LR' ? [along, across] : [h - along, across];
  };
  const rect = (x, y, width, height) => {
    const [[x1, y1], [x2, y2]] = [point(x, y), point(x + width, y + height)];
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  };
  // Side by side everything stands on one middle line. In a figure that runs across, boxes below each other begin at the same place, like a list.
  const listed = rows.map((row) => lying && row.kind === 'box' && !row.spots.some((spot) => spot.box?.ports));
  const middle = (spot) => rows[spot.row].y + (listed[spot.row] ? spot.h : rows[spot.row].h) / 2;

  const places = new Map();
  for (const [id, spot] of net.items) {
    const { box } = spot;
    const mid = middle(spot);
    const place_ = rect(spot.x - box.w / 2, mid - box.h / 2, box.w, box.h);
    place_.notes = box.notes.map((note) => rect(note.side === 'left' ? spot.x - note.at - note.w : spot.x + note.at, mid - note.h / 2, note.w, note.h));
    places.set(id, place_);
  }

  /** The way of a whole line on this level, from its upper to its lower end, in pieces around its label. */
  const way = (chain) => {
    const parts = [[]];
    const { spots, pieces, sides } = chain;
    const go = (x, y) => parts.at(-1).push([x, y]);
    const beside = (spot, piece, key, side, sign) => {
      const { box } = spot;
      const both = box.lanes[side].up && box.lanes[side].down;
      const y = both ? sign * Math.min(7, box.h / 5) : 0;
      const edge = spot.x + (side === 'left' ? -1 : 1) * (box.w / 2 - box.inset(side, y));
      return [[edge, middle(spot) + y], [spot.x + piece[key], middle(spot) + y]];
    };
    const [first, last] = [pieces[0], pieces.at(-1)];
    if (sides?.upper) for (const [x, y] of beside(first.a, first, 'ao', sides.upper, 1)) go(x, y);
    else go(first.a.x + first.ao, first.a.kind === 'box' ? middle(first.a) + first.a.box.h / 2 - first.a.box.inset('bottom', first.ao) : rows[first.a.row].y);
    for (const piece of pieces) {
      const [from, to] = [piece.a.x + piece.ao, piece.b.x + piece.bo];
      if (from !== to) { go(from, piece.y); go(to, piece.y); }
      if (piece.b === chain.label) {
        go(to, middle(piece.b) - piece.b.h / 2 - 3);
        parts.push([]);
        go(to, middle(piece.b) + piece.b.h / 2 + 3);
      }
    }
    if (sides?.lower) for (const [x, y] of beside(last.b, last, 'bo', sides.lower, -1).reverse()) go(x, y);
    else go(last.b.x + last.bo, last.b.kind === 'box' ? middle(last.b) - last.b.box.h / 2 + last.b.box.inset('top', last.bo) : rows[last.b.row].y);
    return parts.map((part) => part.map(([x, y]) => point(x, y)));
  };

  const links = new Map();
  const gates = new Map();
  for (const chain of net.chains) {
    const parts = way(chain);
    if (chain.link) links.set(chain.link, { parts, label: chain.label ? rect(chain.label.x - chain.label.left, middle(chain.label) - chain.label.h / 2, chain.label.left * 2, chain.label.h) : null });
    else {
      const inward = chain.port.side === 'in';
      const steps = inward ? parts[0].reverse() : parts[0];
      gates.set(chain.port.key, { x: steps.at(-1)[0], y: steps.at(-1)[1], steps });          // from the box to the frame
    }
  }
  const loops = new Map();
  for (const [id, spot] of net.items) {
    const { box } = spot;
    if (!box.loop) continue;
    const mid = middle(spot);
    const sign = box.loop.side === 'left' ? -1 : 1;
    const deep = Math.min(8, box.h / 4);
    const edge = (y) => spot.x + sign * (box.w / 2 - box.inset(box.loop.side, y));
    const out = spot.x + sign * box.loop.out;
    const { label } = box.loop;
    loops.set(box.loop.index, {
      parts: [[[edge(-deep), mid - deep], [out, mid - deep], [out, mid + deep], [edge(deep), mid + deep]].map(([x, y]) => point(x, y))],
      label: label ? rect(sign < 0 ? out - 6 - label.w : out + 6, mid - label.h / 2, label.w, label.h) : null,
    });
  }
  return { w: realW, h: realH, places, links, loops, ports: gates, title: title && framed ? { x: 14, y: lying ? 9 : rect(0, rows[net.title.row].y, 0, title.h).y } : null };
}

// ---------- everything together ----------
function finish(graph, levels, root) {
  const nodes = new Map();
  const groups = new Map();
  const edges = graph.edges.map(() => null);
  const moved = (steps, x, y) => steps.map(([a, b]) => [a + x, b + y]);
  /** From a box out to the frame of `id`, through every frame in between. */
  const outward = (level, child, item, key, x, y) => {
    const box = child.places.get(item);
    const inner = child.children.get(item);
    // A line can also end at the frame itself, then there is no way inside.
    return inner?.ports.has(key) ? moved(wayOut(levels.get(item), inner, key), x + box.x, y + box.y) : [];
  };
  const wayOut = (level, placed, key) => {
    const { item } = level.ports.get(key);
    return [...outward(level, placed, item, key, 0, 0), ...placed.ports.get(key).steps];
  };
  const walk = (level, placed, x, y) => {
    for (const [id, box] of placed.places) {
      const mine = { ...box, x: box.x + x, y: box.y + y, notes: box.notes.map((note) => ({ ...note, x: note.x + x, y: note.y + y })) };
      const inner = placed.children.get(id);
      if (!inner) { nodes.set(id, mine); continue; }
      groups.set(id, { x: mine.x, y: mine.y, w: mine.w, h: mine.h, title: inner.title && { x: inner.title.x + mine.x, y: inner.title.y + mine.y } });
      walk(levels.get(id), inner, mine.x, mine.y);
    }
    const at = (box) => box && { ...box, x: box.x + x, y: box.y + y };
    for (const [index, { parts, label }] of placed.loops) edges[index] = { parts: parts.map((part) => moved(part, x, y)), label: at(label) };
    for (const [link, { parts, label }] of placed.links) {
      const all = parts.map((part) => moved(part, x, y));
      all[0].unshift(...outward(level, placed, link.upper, link.upperPort, x, y));
      all.at(-1).push(...outward(level, placed, link.lower, link.lowerPort, x, y).reverse());
      const clean = all.map(simple);
      edges[link.index] = { parts: link.back ? clean.reverse().map((part) => part.reverse()) : clean, label: at(label) };
    }
  };
  walk(levels.get(TOP), root, 0, 0);
  smooth(graph, { w: root.w, h: root.h, nodes, groups, edges });
  return { w: root.w, h: root.h, nodes, groups, edges, crossings: root.crossings };
}

/**
 * Takes small steps out of lines: rounding, and frames that were laid out one by one, leave steps of a few pixels. The pieces of a line on both
 * sides of such a step get one common place, if everything near them leaves the room for it.
 */
function smooth(graph, { w, h, nodes, groups, edges }) {
  const pointed = new Set(graph.nodes.filter((node) => node.pointed).map((node) => node.id));
  /** The straight pieces of a line: { index, axis: which number stays the same, points, label, from, to: how far it goes, boxes: where it ends }. */
  const runsOf = ({ parts, label }, index) => {
    const { from, to } = graph.edges[index];
    const runs = [];
    parts.forEach((part, p) => {
      for (let i = 1; i < part.length; i += 1) {
        const axis = part[i - 1][0] === part[i][0] ? 0 : 1;
        const last = runs.at(-1);
        if (last && last.axis === axis) { last.points.push(...(i === 1 ? [part[0]] : []), part[i]); if (i === 1 && p) last.label = label; } else runs.push({ index, axis, points: [part[i - 1], part[i]], label: null, boxes: [] });
      }
    });
    if (runs.length) { runs[0].boxes.push(from); runs.at(-1).boxes.push(to); }
    for (const run of runs) { const along = run.points.map((point) => point[1 - run.axis]); run.from = Math.min(...along); run.to = Math.max(...along); }
    return runs;
  };
  const all = edges.map((edge, index) => (edge && graph.edges[index].from !== graph.edges[index].to ? runsOf(edge, index) : []));
  const every = all.flat();
  const solid = [...[...nodes.values()].flatMap((box) => [[box, 9], ...box.notes.map((note) => [note, 9])]), ...graph.groups.filter((group) => group.title).map((group) => [{ ...groups.get(group.id).title, ...group.title }, 5])];
  /** From where to where a piece may move. */
  const roomOf = (run) => {
    const { axis, label } = run;
    const [place, size, start, length] = axis ? ['y', 'h', 'x', 'w'] : ['x', 'w', 'y', 'h'];
    const now = run.points[0][axis];
    const mid = label ? label[size] / 2 : 0;
    let [low, high] = [Math.max(now - SMALL, mid), Math.min(now + SMALL, (axis ? h : w) - mid)];
    const keep = (from, to, apart, half = 0) => { if ((from + to) / 2 > now) high = Math.min(high, from - apart - half); else low = Math.max(low, to + apart + half); };
    const beside = (from, to, by = 0) => from < run.to + by && run.from < to + by;
    for (const id of run.boxes) {
      const box = nodes.get(id) ?? groups.get(id);
      if (pointed.has(id)) return [now, now];
      low = Math.max(low, box[place] + 12);
      high = Math.min(high, box[place] + box[size] - 12);
    }
    const mine = new Set(run.boxes.map((id) => nodes.get(id)));
    const besideLabel = (from, to) => label && from < label[start] + label[length] + 4 && label[start] < to + 4;
    for (const [box, apart] of [...solid, ...edges.flatMap((edge) => (edge?.label && edge.label !== label ? [[edge.label, 5]] : []))]) {
      if (mine.has(box)) continue;
      if (beside(box[start], box[start] + box[length], 2)) keep(box[place], box[place] + box[size], apart);
      if (besideLabel(box[start], box[start] + box[length])) keep(box[place], box[place] + box[size], 6, label[size] / 2);
    }
    for (const box of groups.values()) if (beside(box[start], box[start] + box[length])) for (const side of [box[place], box[place] + box[size]]) keep(side, side, 7);
    for (const near of every) {
      if (near === run || near.index === run.index || near.axis !== axis || !beside(near.from, near.to)) continue;
      const there = near.points[0][axis];
      if (Math.abs(there - now) < 0.5) return [now, now];               // they run together
      keep(there, there, 9, besideLabel(near.from, near.to) ? label[size] / 2 - 4 : 0);
    }
    return [Math.min(low, now), Math.max(high, now)];
  };
  for (const runs of all) {
    const isStep = (run, i) => i > 0 && i < runs.length - 1 && run.points.length === 2 && !run.label && run.to - run.from <= SMALL && run.to > run.from;
    for (let i = 0; i < runs.length; i += 1) {
      if (!isStep(runs[i], i)) continue;
      const line = [runs[i - 1]];
      while (isStep(runs[i], i)) { line.push(runs[i + 1]); i += 2; }
      const rooms = line.map(roomOf);
      // As many of them as possible at one place, in the order of the line.
      for (let a = 0; a < line.length - 1; a += 1) {
        let [low, high] = rooms[a];
        let b = a;
        while (b + 1 < line.length && Math.max(low, rooms[b + 1][0]) <= Math.min(high, rooms[b + 1][1])) { b += 1; low = Math.max(low, rooms[b][0]); high = Math.min(high, rooms[b][1]); }
        if (b === a) continue;
        const { axis } = line[a];
        const places = line.slice(a, b + 1).map((run) => run.points[0][axis]).sort((one, two) => one - two);
        const place = Math.max(low, Math.min(high, places[places.length >> 1]));
        for (const run of line.slice(a, b + 1)) {
          if (run.label) run.label[axis ? 'y' : 'x'] = place - run.label[axis ? 'h' : 'w'] / 2;
          for (const point of run.points) point[axis] = place;
        }
        a = b;
      }
    }
  }
  for (const edge of edges) if (edge) edge.parts = edge.parts.map(simple);
}

/** Without points that change nothing. */
function simple(points) {
  const out = [];
  for (const point of points) {
    const [one, two] = [out.at(-2), out.at(-1)];
    if (two && two[0] === point[0] && two[1] === point[1]) continue;
    if (one && ((one[0] === two[0] && two[0] === point[0]) || (one[1] === two[1] && two[1] === point[1]))) out.pop();
    out.push(point);
  }
  return out;
}
