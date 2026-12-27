// Capiz › Chat: flowcharts and states of a mermaid block, read and drawn (layout.mjs says where everything stands).
//
// The reader takes what local models really write: labels with brackets and commas in them, a forgotten quotation mark or `end`, arrows of
// other languages, a chain that goes on in the next line. What it does not understand it skips. Colours of the block (`style`, `classDef`)
// become the nearest colour of ours, everything else in them is ignored, and so are links and clicks.
import { label, measure, svg, wrap } from './draw.mjs';
import { layout } from './layout.mjs';

export const kinds = ['flowchart', 'graph', 'flowchart-elk', 'flowchart-v2', 'stateDiagram', 'stateDiagram-v2'];
export const STRINGS = {
  flowName: 'Flowchart',
  flowStates: 'States',
  flowStart: 'Start',
  flowEnd: 'End',
  flowChoice: 'Choice',
  flowFork: 'Fork',
  flowJoin: 'Join',
  flowThen: '{from}, then {to}',
  flowWord: '{from} {word}: {to}',
  flowBeside: '{from} and {to}',
  flowGroup: '{name}: {list}',
  flowNote: 'Note at {name}: {text}',
};

const MOST_BOXES = 150;
const MOST_LINES = 300;
const LONGEST = 2000;                            // letters of one line; a real one is never longer
const OWN = '\n';                                // our own names begin with it: a name in the block never does, whatever it is

// ---------- words of the block ----------
const DIRECTIONS = { TD: 'TD', TB: 'TD', BT: 'BT', LR: 'LR', RL: 'RL' };
/** Where a line between two boxes may begin. It is tried at every letter, so nothing in it may run on for long. */
const LINK = /\s{0,9}(?:[\w-]{1,40}@)?(?:~~~|<?(?:--|==|-\.(?=[-.\s|"])|->|=>|\.{2,9}>)|<-|[→⟶➔➜➡⇒⟹←↔⇔]|[—–]{1,9}>)|\s{1,9}[xo](?:--|==|-\.)/y;
const SHAPES = [
  ['(((', ')))', 'ring'], ['((', '))', 'circle'], ['([', '])', 'pill'], ['[[', ']]', 'double'], ['[(', ')]', 'store'], ['[/', '/]', 'lean'], ['[/', '\\]', 'trapup'],
  ['[\\', '\\]', 'leanback'], ['[\\', '/]', 'trapdown'], ['{{', '}}', 'hex'], ['[', ']', 'box'], ['(', ')', 'round'], ['{', '}', 'choice'], ['>', ']', 'flag'],
];
/** The names in `A@{ shape: … }` and `<<…>>`. The others are boxes. */
const NAMED = {
  ring: 'dbl-circ double-circle framed-circle fr-circ stop', circle: 'circ circle', pill: 'stadium pill terminal delay half-rounded-rectangle', round: 'rounded event',
  double: 'fr-rect subproc subprocess subroutine framed-rectangle', store: 'cyl cylinder database db das h-cyl horizontal-cylinder lin-cyl disk lined-cylinder', dot: 'start sm-circ small-circle f-circ junction filled-circle',
  lean: 'lean-r lean-right in-out', leanback: 'lean-l lean-left out-in', trapup: 'trap-b trapezoid trapezoid-bottom priority', trapdown: 'trap-t trapezoid-top inv-trapezoid manual manual-operation',
  hex: 'hex hexagon prepare', choice: 'diam diamond decision question choice', flag: 'odd', bar: 'fork join', words: 'text',
};
const SHAPE_OF = new Map(Object.entries(NAMED).flatMap(([shape, names]) => names.split(' ').map((name) => [name, shape])));

/** What may follow behind the bracket that closes a box. A ")" of a smiley in the middle of a text has something else behind it. */
const BEHIND = /\s*(?:$|[-&,:@=~.<|→⟶➔➜➡⇒⟹←↔⇔—–]|[xo](?:--|==|-\.))|\s+[\p{L}\p{N}_"/#]/uy;
const at = (pattern, text, i) => { pattern.lastIndex = i; return pattern.exec(text); };
const blank = (text, i) => { while (i < text.length && /\s/.test(text[i])) i += 1; return i; };

/** The end of a label that begins at `from`, or -1. Brackets in pairs and in quotation marks belong to it. */
function closing(text, from, shut) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const opens = new Set([...shut].map((c) => pairs[c]).filter(Boolean));
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      // A quotation mark that somebody forgot to close would find its partner in the next box.
      if (end > 0 && (text.startsWith(shut, blank(text, end + 1)) || !/[\])}]\s*(?:-|=|<|~)/.test(text.slice(i, end)))) { i = end; continue; }
    }
    if (depth === 0 && text.startsWith(shut, i) && at(BEHIND, text, i + shut.length)) return i;
    if (opens.has(c)) depth += 1;
    else if (depth > 0 && shut.includes(c) && c in pairs) depth -= 1;
  }
  return -1;
}

/** The shape with its words that opens at `i`: { shape, text, end }. */
function shapeAt(text, i) {
  for (const [open, shut, shape] of SHAPES) {
    if (!text.startsWith(open, i)) continue;
    const end = closing(text, i + open.length, shut);
    if (end >= 0) return { shape, text: text.slice(i + open.length, end), end: end + shut.length };
  }
  if (text[i] === '>') return null;
  // Never closed: the label goes on until the next line between boxes.
  let end = i + 1;
  while (end < text.length && !at(LINK, text, end)) end += 1;
  return { shape: { '(': 'round', '{': 'choice' }[text[i]] ?? 'box', text: text.slice(i + 1, end).replace(/[\])}\s]+$/, ''), end };
}

const ARROWS = { '→': '>', '⟶': '>', '➔': '>', '➜': '>', '➡': '>', '⇒': '>', '⟹': '>', '←': '<', '↔': '<>', '⇔': '<>' };
const HEADS = { '>': 'arrow', x: 'cross', o: 'circle' };
/** The line that begins at `i`, with its words in both forms: { style, tail, head, text, end }, or null. */
function linkAt(text, start) {
  if (!at(LINK, text, start)) return null;
  let i = blank(text, start);
  i += at(/[\w-]+@(?=[-=~.<])/y, text, i)?.[0].length ?? 0;
  const link = { style: 'solid', tail: null, head: null, text: '', end: i };
  const sign = ARROWS[text[i]];
  if (sign) {
    link.head = sign.includes('>') ? 'arrow' : null;
    link.tail = sign.includes('<') ? 'arrow' : null;
    i += 1;
  } else {
    const [whole, tail, body, head] = at(/([<xo])?(~{3,}|-\.+-*|={2,}|-{2,}|\.{2,}|[-=—–]+)((?:>+|[xo](?=[\s|]|$)))?/y, text, i) ?? [''];
    if (!whole) return null;
    i += whole.length;
    link.style = body[0] === '~' ? 'none' : body.includes('.') ? 'dashed' : body[0] === '=' ? 'thick' : 'solid';
    link.tail = tail ? HEADS[tail] ?? 'arrow' : null;
    link.head = head ? HEADS[head[0]] : null;
    // "-- words -->": the words stand between the two halves.
    if (!head && (body === '--' || body === '==' || /^-\.+$/.test(body))) {
      const from = blank(text, i);
      const until = text[from] === '|' ? null : between(text, from);
      if (until) { link.text = until.text; link.head = until.head; if (until.dashed) link.style = 'dashed'; i = until.end; }
    }
  }
  // "-->|words|", "-- |words| -->" and what models make of it: "-->|words|>".
  const bar = blank(text, i);
  if (text[bar] === '|') {
    const from = blank(text, bar + 1);
    const quoted = text[from] === '"' ? text.indexOf('"', from + 1) : -1;
    const end = text.indexOf('|', Math.max(from, quoted));
    if (end > 0) {
      link.text = text.slice(bar + 1, end);
      i = end + 1;
      const rest = at(/\s*(?:-{1,3}|={1,3}|\.{1,2}-+)?>+|\s*(?:-{2,3}|={2,3})(?=\s)/y, text, i);
      if (rest) { i += rest[0].length; if (rest[0].includes('>')) link.head = 'arrow'; }
    } else {
      const words = at(/[^[({\s]+/y, text, from)?.[0] ?? '';
      link.text = words;
      i = from + words.length;
    }
  }
  link.end = i;
  return link;
}
/** The words from `from` up to the second half of a line, or null when there is none. */
function between(text, from) {
  const quoted = text[from] === '"' ? text.indexOf('"', from + 1) : -1;
  const half = /(?:(-?\.{1,9}-+)|-{2,}|={2,}|(?<=\s)-)([>]+|[xo](?=[\s|]|$))?/g;
  half.lastIndex = Math.max(from, quoted);
  const found = half.exec(text);
  const words = found ? text.slice(from, found.index).trim() : '';
  // "A -- B[Box] --> C" is a chain and no word.
  if (!words || (quoted < 0 && /[\p{L}\p{N}_]\s*[[{(].*[\])}]$/u.test(words) && /^\S+\s*[[{(]/.test(words))) return null;
  return { text: words, head: found[2] ? HEADS[found[2][0]] : null, dashed: Boolean(found[1]), end: found.index + found[0].length };
}

// ---------- colours ----------
const WORDS = {
  rose: 'red pink crimson salmon tomato coral lightcoral lightpink hotpink firebrick darkred indianred maroon mistyrose lavenderblush error danger', amber: 'orange yellow gold darkorange lightyellow khaki moccasin wheat peachpuff bisque lemonchiffon beige cornsilk brown chocolate warning',
  green: 'green lightgreen lime limegreen palegreen forestgreen seagreen darkgreen honeydew olive springgreen success', teal: 'teal cyan aqua turquoise lightcyan darkcyan aquamarine paleturquoise azure mintcream', blue: 'blue lightblue skyblue lightskyblue steelblue royalblue dodgerblue navy darkblue aliceblue cornflowerblue powderblue info',
  violet: 'purple violet indigo lavender plum orchid magenta fuchsia thistle mediumpurple rebeccapurple blueviolet darkviolet', gray: 'gray grey lightgray lightgrey silver darkgray darkgrey gainsboro slategray whitesmoke dimgray',
};
const COLOR_OF = new Map(Object.entries(WORDS).flatMap(([name, words]) => words.split(' ').map((word) => [word, name])));
/** The name of ours that is nearest to a CSS colour. null for white, black and what is no colour. */
export function nearest(css) {
  const text = String(css ?? '').trim().toLowerCase();
  if (COLOR_OF.has(text)) return COLOR_OF.get(text);
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  const hsl = /^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(text);
  let [hue, vivid, light] = [0, 0, 0];
  if (hsl) [hue, vivid, light] = [((Number(hsl[1]) % 360) + 360) % 360, Number(hsl[2]) / 100, Number(hsl[3]) / 100];
  else {
    const rgb = hex ? (hex.length < 6 ? [...hex].slice(0, 3).map((c) => parseInt(c + c, 16)) : [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)))
      : /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(text)?.slice(1, 4).map(Number);
    if (!rgb) return null;
    const [r, g, b] = rgb.map((value) => Math.min(255, value) / 255);
    const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
    const wide = most - least;
    light = (most + least) / 2;
    vivid = wide ? wide / (1 - Math.abs(2 * light - 1)) : 0;
    hue = !wide ? 0 : 60 * (most === r ? ((g - b) / wide + 6) % 6 : most === g ? (b - r) / wide + 2 : (r - g) / wide + 4);
  }
  if (light > 0.985 || light < 0.06) return null;
  if (vivid < 0.13) return 'gray';
  return hue < 16 || hue >= 312 ? 'rose' : hue < 66 ? 'amber' : hue < 160 ? 'green' : hue < 192 ? 'teal' : hue < 246 ? 'blue' : 'violet';
}
/** The colour of `fill:#f9f,stroke:#333`: the ground counts, and the edge if the ground is white or not there. */
function colorOf(style) {
  const value = (name) => new RegExp(`(?:^|[\\s,;])${name}\\s*:\\s*((?:rgb|hsl)a?\\([^)]*\\)|[^\\s,;]+)`, 'i').exec(style)?.[1];
  return nearest(value('fill') ?? value('background(?:-color)?')) ?? nearest(value('stroke'));
}

// ---------- the reader ----------
/**
 * A block as boxes, lines and frames, or null if nothing useful is in it or if it is too large:
 * { title, direction, states, nodes: [{ id, text, shape, color, group, notes }], groups: [{ id, text, color, group, direction }], edges: [{ from, to, text, style, tail, head }] }
 */
export function read(block) {
  const states = /^stateDiagram/i.test(block.head);
  const nodes = new Map();
  const groups = [];
  const edges = [];
  const colors = new Map();                      // of classDef
  const dressed = [];                            // [id, class or colour]
  const linkIds = new Set();
  const stack = [];
  let direction = 'TD';
  let last = [];                                 // the boxes that the next line can go on from
  let open = null;                               // an arrow at the end of a line
  let note = null;                               // a note of several lines
  let count = 0;
  let title = block.title;

  const mention = (id, more = {}) => {
    if (!nodes.has(id)) nodes.set(id, { id, text: '', shape: null, color: null, group: null, notes: [], joins: false });
    const node = nodes.get(id);
    if (more.shape) node.shape = more.shape;
    if (more.text) node.text = more.text;
    if (more.joins) node.joins = true;                                            // drawn like a fork, but called something else
    stack.at(-1)?.members.push({ id, defined: Boolean(more.text) });
    return id;
  };
  const enter = (id, text) => { const group = { key: id || `${OWN}${groups.length}`, text, color: null, members: [], group: stack.at(-1) ?? null, direction: null, closed: 0 }; groups.push(group); stack.push(group); last = []; };
  const leave = () => { const group = stack.pop(); if (group) { count += 1; group.closed = count; last = []; } };

  /** One box at `i`: { id, end }, or null. */
  const nodeAt = (text, start) => {
    let i = blank(text, start);
    if (text.startsWith('[*]', i)) return { id: '[*]', end: i + 3 };
    const from = i;
    let id = '';
    let said = '';
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      if (end > i) { id = label(text.slice(i, end + 1)); said = id; i = end + 1; }
    }
    if (!id) {
      while (i < text.length) {
        const c = text[i];
        if ('[({|,'.includes(c) || (c === '>' && i > from) || at(LINK, text, i)) break;
        if (c === ':' && !(/\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''))) break;
        if (c === '&' && !(/\p{L}/u.test(text[i - 1] ?? '') && /\p{L}/u.test(text[i + 1] ?? '') && !nodes.has(text.slice(from, i)))) break;
        if (c === '@' && text[i + 1] === '{') break;
        if (c === '/' && text[i + 1] === '/' && /\s/.test(text[i - 1] ?? ' ')) break;
        i += 1;
      }
      id = text.slice(from, i).trim();
      if (/^[-=<>.~]+$/.test(id)) id = '';
    }
    let shape = null;
    if ('[({>'.includes(text[i] ?? ' ')) {
      const found = shapeAt(text, i);
      if (found) { shape = found.shape; said = label(found.text); i = found.end; id ||= said; }
    }
    const more = at(/\s*@\{([^}]*)\}?/y, text, i);
    if (more) {
      i += more[0].length;
      const value = (name) => new RegExp(`(?:^|[\\s,{])${name}\\s*:\\s*("[^"]*"|'[^']*'|[^,\\n]+)`).exec(more[1])?.[1];
      const named = label(value('shape')).toLowerCase();
      if (!value('shape') && !value('label') && (linkIds.has(id) || /\b(?:animate|animation|curve)\b/.test(more[1]))) return { id: '', end: i };
      shape = SHAPE_OF.get(named) ?? shape ?? 'box';
      said = label(value('label')) || said;
    }
    // What is left of something else ("</style>") is no box.
    if (!id || /^[<>})\]\\|;=/]/.test(id) || !/[\p{L}\p{N}\p{S}?!]/u.test(id)) return null;
    if (states && /^\s*<<\s*\w+\s*>>/.test(text.slice(i, i + 20))) i = text.indexOf('>>', i) + 2;
    const dress = at(/\s*:::\s*([\w-]+)/y, text, i);
    if (dress) i += dress[0].length;
    if (dress) dressed.push([id, dress[1]]);
    mention(id, { shape, text: said });
    return { id, end: i };
  };
  /** Boxes with "&" or a comma between them. */
  const listAt = (text, start) => {
    const ids = [];
    let i = start;
    for (;;) {
      const node = nodeAt(text, i);
      if (!node) break;
      if (node.id) ids.push(node.id);
      i = node.end;
      const and = at(/\s*[&,]/y, text, i);
      if (!and) break;
      i += and[0].length;
    }
    return ids.length || i > start ? { ids, end: i } : null;
  };
  const connect = (from, to, link) => {
    for (const a of from) for (const b of to) {
      if (edges.length >= MOST_LINES) throw new RangeError('too many lines');
      const [x, y] = [a, b].map((id, i) => (id === '[*]' ? mention(`${OWN}${i ? 'end' : 'start'} ${stack.at(-1)?.key ?? ''}`, { shape: i ? 'end' : 'dot' }) : id));
      // An arrow that only points back is a line in the other direction.
      const back = link.tail && !link.head;
      edges.push({ from: back ? y : x, to: back ? x : y, text: label(link.text), style: link.style, tail: back ? null : link.tail, head: back ? link.tail : link.head });
    }
  };
  /** A line of the block with boxes and the lines between them. */
  const statement = (text) => {
    let i = blank(text, 0);
    let from = open?.from ?? null;
    let link = open?.link ?? null;
    open = null;
    if (!from && at(LINK, text, 0)) from = last;           // the chain of the line above goes on
    while (i < text.length) {
      if (from && !link) {
        link = linkAt(text, i);
        if (link) { const name = at(/\s*([\w-]+)@/y, text, i); if (name) linkIds.add(name[1]); i = link.end; }
      }
      const list = listAt(text, i);
      if (!list) break;
      i = list.end;
      if (from && link) connect(from, list.ids, link);
      const line = link;
      from = list.ids;
      link = null;
      // "A --> B : words" says something about the line, "A : words" about the box.
      const words = at(/\s*:(?!::)\s*(.*)$/y, text, i);
      if (words) {
        const said = words[1];
        if (line) for (let n = edges.length - 1, k = 0; n >= 0 && k < list.ids.length; n -= 1, k += 1) edges[n].text ||= label(said);
        else if (list.ids.length === 1 && list.ids[0] !== '[*]') { const node = nodes.get(list.ids[0]); node.text = node.text && states ? `${node.text}\n${label(said)}` : label(said); }
        i = text.length;
      }
      if (nodes.size > MOST_BOXES) throw new RangeError('too many boxes');
    }
    if (from && link) open = { from, link };
    last = from ?? [];
  };

  const row = (text) => {
    let match;
    if (note) {
      if (/^end\s*note\b/i.test(text)) { note.node.notes.push({ text: note.rows.join('\n'), side: note.side }); note = null; } else note.rows.push(label(text));
      return;
    }
    if ((match = /^note\s+(left|right|over|for)\s*(?:of)?\s+("[^"]+"|[^\s:]+)\s*(?::\s*(.*))?$/i.exec(text))) {
      const node = nodes.get(mention(label(match[2])));
      const side = match[1].toLowerCase() === 'left' ? 'left' : 'right';
      if (match[3]) node.notes.push({ text: label(match[3]), side });
      else note = { node, side, rows: [] };
      return;
    }
    if (/^(?:note|hide|scale|skinparam|accTitle|accDescr|linkStyle|click|callback|tooltip)\b(?!\s*(?:--|==|-\.|\[|\())/i.test(text) || /^(?:\/\/|#|```)/.test(text)) return;
    if ((match = /^direction\s+(TB|TD|BT|LR|RL)\s*$/i.exec(text))) { const to = DIRECTIONS[match[1].toUpperCase()]; if (stack.length) stack.at(-1).direction = to; else direction = to; return; }
    if ((match = /^classDef\s+([\w\s,-]+?)\s+([\w-]+\s*:.*)$/i.exec(text))) { for (const name of match[1].split(/[\s,]+/)) colors.set(name, colorOf(match[2])); return; }
    if ((match = /^style\s+([^:]+?)\s+([\w-]+\s*:.*)$/i.exec(text))) { for (const id of match[1].split(',')) dressed.push([id.trim(), { color: colorOf(match[2]) }]); return; }
    if (/^class\s/.test(text) && (match = /^class\s+(.+?)\s+([\w-]+)$/i.exec(text)) && !at(LINK, text, 5)) { for (const id of match[1].split(',')) dressed.push([id.trim(), match[2]]); return; }
    if (states) {
      if (text === '}') return void leave();
      if (text === '{') { if (last.length === 1) { const [id] = last; enter(id, nodes.get(id).text); } return; }
      if (/^(?:--+|\|\|)$/.test(text)) return;
      if ((match = /^state\s+(.*)$/i.exec(text)) && !/^(?:-->|->)/.test(match[1])) {
        let rest = match[1].trim();
        const opens = rest.endsWith('{');
        if (opens) rest = rest.slice(0, -1).trim();
        const kind = /<<\s*(\w+)\s*>>|\[\[\s*(fork|join|choice)\s*\]\]/i.exec(rest);
        if (kind) rest = rest.replace(kind[0], '').trim();
        const named = /^("[^"]*"|.+?)\s+as\s+("[^"]*"|\S+)$/i.exec(rest);
        // `state "Long name" as s1`, and the other way round.
        const [said, id] = named ? (named[2].startsWith('"') ? [named[2], named[1]] : [named[1], named[2]]) : [rest.startsWith('"') ? rest : '', rest];
        const colon = named || said ? null : /^([^\s:]+)\s*:\s+(.*)$/.exec(id);
        const key = label(colon ? colon[1] : id);
        if (!key) return;
        const words = label(colon ? colon[2] : said);
        if (opens) enter(key, words);
        else { const what = (kind?.[1] ?? kind?.[2])?.toLowerCase(); mention(key, { text: words, shape: SHAPE_OF.get(what) ?? null, joins: what === 'join' }); last = [key]; }
        return;
      }
    } else {
      if ((match = /^subgraph\b\s*(.*)$/i.exec(text))) {
        const rest = match[1].replace(/:$/, '').trim();
        const head = /^([^\s[("]*)\s*([[("].*)$/.exec(rest);
        const said = head ? (head[2][0] === '"' ? label(head[2]) : label(shapeAt(head[2], 0).text)) : label(rest);
        return void enter(head?.[1] || said, said);
      }
      if (/^end\s*$/i.test(text)) return void leave();
      if ((match = /^title\s*:?\s+([^[({]+)$/i.exec(text)) && !/--|==|-\.|->/.test(text)) { title ||= label(match[1]); return; }
    }
    statement(text);
  };

  const [, way = '', first = ''] = /^\S+\s*(?:(TB|TD|BT|LR|RL)\b)?\s*(.*)$/i.exec(block.head) ?? [];
  direction = DIRECTIONS[way.toUpperCase()] ?? 'TD';
  const rows = joined([...(first.replace(/^[:>]\s*/, '') ? [{ text: first }] : []), ...block.rest]);
  if (rows.length > MOST_LINES) return null;
  try { for (const text of rows) if (text.length <= LONGEST) row(text.replace(/([-=.])&gt;/g, '$1>').replace(/&lt;(?=[-=])/g, '<')); } catch (error) { if (error instanceof RangeError) return null; throw error; }
  if (note) note.node.notes.push({ text: note.rows.join('\n'), side: note.side });
  while (stack.length) leave();
  return sorted({ title, direction, states, nodes, groups, edges, colors, dressed });
}

/** Whether a line ends inside a label: "A[Pack" and no bracket, quotation mark or arrow behind it. */
function unfinished(text) {
  let i = text.length - 1;
  while (i >= 0 && !'"[](){}|'.includes(text[i])) i -= 1;
  if (i < 0 || !'[({'.includes(text[i]) || /--|==|-\./.test(text.slice(i))) return false;
  while (i >= 0 && /[[({\s]/.test(text[i])) i -= 1;
  return /[\p{L}\p{N}_]/u.test(text[i] ?? '');
}

/** Lines that belong together: a label or an `@{ … }` that goes over several of them. */
function joined(rest) {
  const out = [];
  for (let i = 0; i < rest.length; i += 1) {
    let { text } = rest[i];
    const quotes = (row) => row.split('"').length - 1;
    const isOpen = () => (quotes(text) % 2 === 1 && !/[\])}]/.test(text.slice(text.lastIndexOf('"')))) || /@\{[^}]*$/.test(text) || (!/^state\s/.test(text) && unfinished(text));
    const closes = (row) => /^[^"]*"\s*[\])}]|^[^"[({]*[\])}]/.test(row);
    for (let k = 1; k <= 6 && i + k < rest.length && isOpen(); k += 1) {
      if (!closes(rest[i + k].text) && !/@\{[^}]*$/.test(text)) continue;
      const more = rest.slice(i + 1, i + k + 1).map((row) => row.text);
      text = [text, ...more].join(/@\{[^}]*$/.test(text) ? ', ' : '\n');
      i += k;
      k = 0;
    }
    out.push(text);
  }
  return out;
}

/** The last step of reading: which box is in which frame, which names mean a frame, colours, and names for boxes without words. */
function sorted({ title, direction, states, nodes, groups, edges, colors, dressed }) {
  const inside = (group, other) => { for (let up = group; up; up = up.group) if (up === other) return true; return false; };
  // A box belongs where it gets its words, else to the first frame that names it. The inner one comes first.
  const order = [...groups].sort((one, two) => one.closed - two.closed);
  const home = new Map();
  for (const words of [true, false]) for (const group of order) for (const { id, defined } of group.members) if (defined === words && !home.has(id)) home.set(id, group);

  // A name can mean the frame. Inside of the frame itself it is a box that is only called the same.
  const frames = new Map();
  for (const group of groups) if (!frames.has(group.key)) frames.set(group.key, group);
  for (const [name, group] of [...frames]) if (group.text && !frames.has(group.text) && !nodes.has(name)) frames.set(group.text, group);
  const means = (id) => { const group = frames.get(id); return group && !inside(home.get(id), group) ? group : null; };
  const ids = new Map(groups.map((group, i) => [group, `${OWN}frame ${i}`]));
  const full = new Set();
  const fill = (group) => { for (let up = group; up && !full.has(up); up = up.group) full.add(up); };
  for (const id of nodes.keys()) if (!means(id)) fill(home.get(id));
  for (const group of groups) fill(group.group);

  const boxes = [];
  for (const node of nodes.values()) {
    const group = means(node.id);
    if (group) {
      group.text ||= node.text;
      group.notes = [...(group.notes ?? []), ...node.notes];
    } else boxes.push({ ...node, group: ids.get(home.get(node.id)) ?? null, text: node.text || (node.id.startsWith(OWN) || ['dot', 'end', 'bar', 'choice'].includes(node.shape) && states ? '' : label(node.id)) });
  }
  // A frame without anything in it is a box with its name.
  const parent = (group) => ids.get(group.group) ?? null;
  for (const group of groups) if (!full.has(group)) boxes.push({ id: ids.get(group), text: group.text || label(group.key), shape: null, color: null, group: parent(group), notes: group.notes ?? [] });
  const kept = groups.filter((group) => full.has(group)).map((group) => ({ id: ids.get(group), text: group.text || (group.key.startsWith(OWN) ? '' : label(group.key)), color: null, group: parent(group), direction: group.direction }));

  const all = new Map([...boxes, ...kept].map((entry) => [entry.id, entry]));
  const real = (id) => { const group = means(id); return group ? ids.get(group) : id; };
  for (const [id, style] of dressed) {
    const entry = all.get(real(id));
    const color = typeof style === 'string' ? (colors.has(style) ? colors.get(style) : COLOR_OF.get(style.toLowerCase())) : style.color;
    if (entry && color) entry.color = color;
  }
  if (boxes.length + kept.length > MOST_BOXES || !(edges.length || boxes.length > 1 || boxes.some((node) => node.shape))) return null;

  const lines = [];
  const own = new Map();
  for (const edge of edges) {
    const line = { ...edge, from: real(edge.from), to: real(edge.to) };
    // Several lines from a box to itself are one bow with all the words.
    if (line.from === line.to) {
      const before = own.get(line.from);
      if (before) { before.text = [before.text, line.text].filter(Boolean).join('\n'); continue; }
      own.set(line.from, line);
    }
    lines.push(line);
  }
  return { title, direction, states, nodes: boxes, groups: kept, edges: lines };
}

// ---------- shapes ----------
const FONT = { size: 13, weight: 500 };
const SMALL = { size: 11.5, weight: 500 };
const TITLE = { size: 11.5, weight: 600 };
const ROW = 18;                                  // from one line of words to the next in a box
const SMALL_ROW = 15;
const even = (value) => 2 * Math.ceil(value / 2);

/** Words in lines of about the same length: { rows, w, h }. */
function words(all, most, font) {
  // Only the beginning of a very long text is shown, so no more of it is measured.
  const text = all.length > 2.4 * most ? `${all.slice(0, 2.4 * most).toWellFormed()}…` : all;
  const cut = (list) => Boolean(list.at(-1)?.endsWith('…')) && !all.endsWith('…');
  let rows = wrap(text, most, font);
  if (cut(rows)) rows = wrap(text, most * 1.45, font);
  else if (rows.length > 1 && !text.includes('\n')) {
    let [low, high] = [most * 0.5, most];
    for (let i = 0; i < 4; i += 1) {
      const middle = (low + high) / 2;
      const next = wrap(text, middle, font);
      if (next.length > rows.length || cut(next)) low = middle;
      else { high = middle; rows = next; }
    }
  }
  return { rows, w: Math.max(0, ...rows.map((row) => measure(row, font).w)), h: rows.length * (font === FONT ? ROW : SMALL_ROW) };
}

/** A path around `points` with round corners. */
function soft(points, r) {
  const parts = points.map(([x, y], i) => {
    const toward = ([a, b]) => { const far = Math.hypot(a - x, b - y); const step = Math.min(r, far / 2) / far; return `${round(x + (a - x) * step)} ${round(y + (b - y) * step)}`; };
    return `${i ? 'L' : 'M'}${toward(points.at(i - 1))}Q${round(x)} ${round(y)} ${toward(points[(i + 1) % points.length])}`;
  });
  return `${parts.join('')}Z`;
}
const round = (value) => Math.round(value * 100) / 100;
const bow = (r, offset) => r - Math.sqrt(Math.max(0, r * r - offset * offset));

/**
 * The shapes. `size(text)` → [w, h], `path(w, h)` → the outline from the left upper corner, `inset(w, h, side, offset)`: how far the outline
 * lies inside the box there, so that every arrow ends on it.
 */
const slanted = (points, sides) => ({
  size: ({ w, h }) => [w + 46, h + 20],
  path: (w, h) => soft(points(w, h, 14), 7),
  inset: (w, h, side, offset) => (side === 'left' || side === 'right' ? 14 * (sides[side] > 0 ? 0.5 + offset / h : 0.5 - offset / h) : 0),
});
const SOFT = 9;                                  // the round corner of a diamond
const DRAWN = {
  box: { size: ({ w, h }) => [w + 28, h + 20], r: () => 9 },
  round: { size: ({ w, h }) => [w + 32, h + 20], r: (h) => Math.min(15, h / 2) },
  pill: { size: ({ w, h }) => [w + 36, h + 18], r: (h) => Math.min(20, h / 2) },
  double: { size: ({ w, h }) => [w + 42, h + 20], r: () => 7, more: (w, h) => `M7 0V${h}M${w - 7} 0V${h}` },
  store: {
    size: ({ w, h }) => [w + 30, h + 30],
    path: (w, h) => `M0 7A${w / 2} 7 0 0 1 ${w} 7V${h - 7}A${w / 2} 7 0 0 1 0 ${h - 7}Z`,
    more: (w) => `M0 7A${w / 2} 7 0 0 0 ${w} 7`,
    inset: (w, h, side, offset) => (side === 'top' || side === 'bottom' ? 7 * (1 - Math.sqrt(Math.max(0, 1 - (offset / (w / 2)) ** 2))) : 0),
    shift: 5,
  },
  circle: {
    size: ({ rows, w, h }) => { const r = Math.max(...rows.map((row, i) => Math.hypot(w / 2, Math.max(Math.abs(i * ROW - h / 2), Math.abs((i + 1) * ROW - h / 2)))), 20) + 9; return [2 * r, 2 * r]; },
    path: (w) => `M0 ${w / 2}A${w / 2} ${w / 2} 0 0 1 ${w} ${w / 2}A${w / 2} ${w / 2} 0 0 1 0 ${w / 2}Z`,
    inset: (w, h, side, offset) => bow(w / 2, offset),
    pointed: true, narrow: 0.7,
  },
  choice: {
    // As flat as the words allow: every line of them has to fit between the slants.
    size: ({ rows, h }) => {
      const wide = rows.map((row) => measure(row, FONT).w);
      let best = [48, 48];
      let least = Infinity;
      for (let tall = Math.max(52, h + 26); tall <= Math.max(52, h + 26) + 48; tall += 6) {
        const need = Math.max(64, ...wide.map((w, i) => (w + 10) / (1 - Math.max(Math.abs(i * ROW - h / 2), Math.abs((i + 1) * ROW - h / 2)) * 0.86 / (tall / 2))));
        const cost = need + 1.6 * tall;
        if (rows.length && cost < least) { least = cost; best = [need, tall]; }
      }
      return rows.length ? best : [34, 34];
    },
    path: (w, h) => soft([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], w < 40 ? 4 : SOFT),
    inset: (w, h, side, offset) => {
      const [half, deep] = side === 'top' || side === 'bottom' ? [w / 2, h / 2] : [h / 2, w / 2];
      const far = Math.hypot(half, deep);
      const corner = (w < 40 ? 4 : SOFT) / far;
      return Math.max(deep * corner / 2, deep * Math.abs(offset) / half);
    },
    pointed: true, narrow: 0.8,
  },
  hex: {
    size: ({ w, h }) => [w + 46, h + 22],
    path: (w, h) => soft([[13, 0], [w - 13, 0], [w, h / 2], [w - 13, h], [13, h], [0, h / 2]], 5),
    inset: (w, h, side, offset) => (side === 'left' || side === 'right' ? Math.max(1.4, 26 * Math.abs(offset) / h) : 0),
  },
  lean: slanted((w, h, s) => [[s, 0], [w, 0], [w - s, h], [0, h]], { left: -1, right: 1 }),
  leanback: slanted((w, h, s) => [[0, 0], [w - s, 0], [w, h], [s, h]], { left: 1, right: -1 }),
  trapup: slanted((w, h, s) => [[s, 0], [w - s, 0], [w, h], [0, h]], { left: -1, right: -1 }),
  trapdown: slanted((w, h, s) => [[0, 0], [w, 0], [w - s, h], [s, h]], { left: 1, right: 1 }),
  flag: {
    size: ({ w, h }) => [w + 42, h + 20],
    path: (w, h) => soft([[0, 0], [w, 0], [w, h], [0, h], [12, h / 2]], 6),
    inset: (w, h, side, offset) => (side === 'left' ? 12 * (1 - Math.abs(offset) / (h / 2)) - 2 : 0),
  },
  words: { size: ({ w, h }) => [w + 12, h + 8], r: () => 4 },
  dot: { size: () => [14, 14] },
  end: { size: () => [18, 18] },
  bar: { size: (text, lying) => (lying ? [6, 64] : [64, 6]), r: () => 3 },
};
DRAWN.ring = { ...DRAWN.circle, size: (text) => DRAWN.circle.size(text).map((value) => value + 8), more: (w) => { const r = w / 2 - 4; return `M4 ${w / 2}A${r} ${r} 0 0 1 ${w - 4} ${w / 2}A${r} ${r} 0 0 1 4 ${w / 2}Z`; } };
for (const name of ['dot', 'end']) DRAWN[name].inset = (w, h, side, offset) => bow(w / 2, offset);
DRAWN.pill.inset = (w, h, side, offset) => (side === 'left' || side === 'right' ? Math.max(0, bow(Math.min(20, h / 2), Math.max(0, Math.abs(offset) - (h / 2 - Math.min(20, h / 2))))) : 0);

// ---------- where everything stands ----------
const TURNED = { TD: 'LR', BT: 'RL', LR: 'TD', RL: 'BT' };
const LEAST = 11 / SMALL.size;                   // no letter gets smaller than 11 px

function planned(model, width, { wide, tight, direction, own }) {
  const lying = direction === 'LR' || direction === 'RL';
  const nodes = model.nodes.map((node) => {
    const shape = DRAWN[node.shape] ?? (model.states ? DRAWN.round : DRAWN.box);
    const text = words(node.text, wide * (shape.narrow ?? 1), FONT);
    const [w, h] = shape.size(text, lying).map(even);
    const least = shape.r && node.shape !== 'bar' && node.shape !== 'words' ? [Math.max(w, 56), Math.max(h, 36)] : [w, h];
    const notes = node.notes.map((note) => { const said = words(note.text, Math.min(wide, 140), SMALL); return { side: note.side, said, w: even(said.w + 20), h: even(said.h + 14) }; });
    return { id: node.id, group: node.group, node, shape, text, w: least[0], h: least[1], notes, pointed: shape.pointed, inset: (side, offset) => shape.inset?.(least[0], least[1], side, offset) ?? 0 };
  });
  const groups = model.groups.map((group) => {
    const text = words(group.text, 220, TITLE);
    return { id: group.id, group: group.group, node: group, text, direction: own ? group.direction ?? undefined : undefined, title: group.text ? { w: even(text.w), h: even(text.h) } : undefined };
  });
  const edges = model.edges.map((edge) => {
    const text = words(edge.text, lying ? 110 : Math.min(wide, 130), SMALL);
    return { from: edge.from, to: edge.to, edge, text, label: edge.text ? { w: even(text.w + 4), h: even(text.h) } : undefined, sort: `${edge.head}${edge.style === 'solid' ? '' : edge.style}` };
  });
  return { direction, nodes, groups, edges, place: layout({ direction, nodes, groups, edges }, { width, tight }) };
}

/** The plan that reads best in the room there is: as written, with narrower boxes, or turned from across to down (and back). */
export function best(model, width) {
  const large = model.nodes.length > 60 || model.edges.length > 90 || model.groups.length > 6;     // then fewer plans are tried: the page waits
  const given = model.direction;
  const some = [];
  for (const [turn, direction] of [given, TURNED[given]].entries()) {
    for (const [step, wide] of (large ? [136] : [172, 136, 108]).entries()) some.push({ direction, wide, tight: step > 0 || large, own: !turn, cost: 8 * turn + 2 * step });
  }
  if (!large && model.groups.some((group) => group.direction && group.direction !== given)) some.push({ direction: given, wide: 136, tight: true, own: false, cost: 5 });
  let found = null;
  for (const option of some.sort((one, two) => one.cost - two.cost)) {
    if (found && found.cost <= option.cost) break;
    const plan = planned(model, width, option);
    const { w, h } = plan.place;
    const scale = Math.min(1, width / w);
    const cost = option.cost + (scale >= LEAST ? 40 * (1 - scale) : 100 + 40 * (w / width - 1)) + Math.max(0, h * Math.max(scale, LEAST) - 900) / 100;
    if (!found || cost < found.cost) found = { ...plan, cost, scale: scale >= LEAST ? scale : 1 };
  }
  return found;
}

// ---------- drawing ----------
const HEAD = 7;
/** A line with round corners. */
function bent(points, r = 9) {
  let d = `M${round(points[0][0])} ${round(points[0][1])}`;
  for (let i = 1; i < points.length; i += 1) {
    const [[a, b], [x, y]] = [points[i - 1], points[i]];
    if (i === points.length - 1) { d += `L${round(x)} ${round(y)}`; break; }
    const [c, e] = points[i + 1];
    const [before, after] = [Math.hypot(x - a, y - b), Math.hypot(c - x, e - y)];
    const s = Math.min(r, i === 1 ? before : before / 2, i === points.length - 2 ? after : after / 2);
    const turn = Math.sign((x - a) * (e - y) - (y - b) * (c - x));
    if (!turn || s < 0.5) { d += `L${round(x)} ${round(y)}`; continue; }
    d += `L${round(x - (x - a) / before * s)} ${round(y - (y - b) / before * s)}A${round(s)} ${round(s)} 0 0 ${turn > 0 ? 1 : 0} ${round(x + (c - x) / after * s)} ${round(y + (e - y) / after * s)}`;
  }
  return d;
}
/** The last point of a line moved back by `by`, along the line. */
function shorter(points, by) {
  const [[a, b], [x, y]] = points.slice(-2);
  const far = Math.hypot(x - a, y - b) || 1;
  const step = Math.min(by, far) / far;
  return [...points.slice(0, -1), [x - (x - a) * step, y - (y - b) * step]];
}
/** The path of an arrowhead whose tip is the end of the line. */
function tip(points, kind) {
  const [[a, b], [x, y]] = points.slice(-2);
  const far = Math.hypot(x - a, y - b) || 1;
  const [u, v] = [(x - a) / far, (y - b) / far];
  const p = (along, aside) => `${round(x - u * along - v * aside)} ${round(y - v * along + u * aside)}`;
  if (kind === 'circle') return `M${p(0.5, 0)}A3.5 3.5 0 0 1 ${p(7.5, 0)}A3.5 3.5 0 0 1 ${p(0.5, 0)}Z`;
  if (kind === 'cross') return `M${p(2, -3.5)}L${p(9, 3.5)}M${p(2, 3.5)}L${p(9, -3.5)}`;
  return `M${p(0, 0)}L${p(HEAD + 0.5, 3.9)}Q${p(HEAD - 1.6, 0)} ${p(HEAD + 0.5, -3.9)}Z`;
}

const text = (rows, x, y, font, step, more) => rows.map((row, i) => svg('text', { x: round(x), y: round(y + i * step + step / 2 + font.size * 0.355), 'font-size': font.size, 'font-weight': font.weight, 'text-anchor': 'middle', class: 'hs-lc-fig-text', ...more }, row));
const COLORS = { choice: 'amber', store: 'teal', pill: 'gray', circle: 'gray', ring: 'gray', dot: 'gray', end: 'gray', bar: 'gray', lean: 'violet', leanback: 'violet' };

function drawBox({ node, shape, text: said }, { x, y, w, h }) {
  const name = node.color ?? COLORS[node.shape] ?? 'blue';
  const middle = [x + w / 2, y + h / 2 - said.h / 2 + (shape.shift ?? 0)];
  const letters = text(said.rows, ...middle, FONT, ROW);
  if (node.shape === 'words') return svg('g', node.color ? { class: `hs-lc-c-${name}` } : {}, letters);
  const outline = { class: 'hs-lc-fig-box' };
  const parts = node.shape === 'dot' ? svg('circle', { cx: w / 2, cy: h / 2, r: w / 2 - 0.5, class: 'hs-lc-fig-full' })
    : node.shape === 'bar' ? svg('rect', { x: 0, y: 0, width: w, height: h, rx: 3, class: 'hs-lc-fig-full' })
      : node.shape === 'end' ? [svg('circle', { cx: w / 2, cy: h / 2, r: w / 2 - 0.5, ...outline }), svg('circle', { cx: w / 2, cy: h / 2, r: 4.5, class: 'hs-lc-fig-full' })]
        : [shape.r ? svg('rect', { x: 0, y: 0, width: w, height: h, rx: shape.r(h), ...outline }) : svg('path', { d: shape.path(w, h), ...outline }), shape.more && svg('path', { d: shape.more(w, h), ...outline })];
  return svg('g', { class: `hs-lc-c-${name}` }, svg('g', { transform: `translate(${x} ${y})` }, parts), letters);
}

export function draw(block, { t, width }) {
  const model = read(block);
  if (!model) return null;
  const { place, scale, nodes, groups, edges } = best(model, width);
  const inner = [];

  // Frames first, the outer ones at the bottom.
  const depth = (id) => { let n = 0; for (let up = id; up; up = model.groups.find((group) => group.id === up)?.group) n += 1; return n; };
  for (const group of [...groups].sort((one, two) => depth(one.id) - depth(two.id))) {
    const box = place.groups.get(group.id);
    inner.push(svg('g', group.node.color ? { class: `hs-lc-c-${group.node.color}` } : {},
      svg('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 12, class: 'hs-lc-fig-area' }),
      box.title && text(group.text.rows, box.title.x, box.title.y, TITLE, SMALL_ROW, { 'text-anchor': 'start', class: 'hs-lc-fig-quiet is-strong' })));
  }

  // All lines of one look are one path: where several run together, the line is as light as a single one.
  const looks = new Map();
  const tips = { full: '', open: '' };
  const labels = [];
  edges.forEach(({ edge, text: said }, i) => {
    const way = place.edges[i];
    if (!way || edge.style === 'none') return;
    const parts = [...way.parts];
    const ends = [];
    if (edge.head) { ends.push([parts.at(-1), edge.head]); parts[parts.length - 1] = shorter(parts.at(-1), edge.head === 'arrow' ? HEAD - 1.5 : HEAD); }
    if (edge.tail) { const back = [...parts[0]].reverse(); ends.push([[...way.parts[0]].reverse(), edge.tail]); parts[0] = shorter(back, edge.tail === 'arrow' ? HEAD - 1.5 : HEAD).reverse(); }
    // Dashes begin at the arrow, so those of lines that end together fall on each other.
    looks.set(edge.style, (looks.get(edge.style) ?? '') + parts.map((part) => bent(edge.style === 'dashed' ? [...part].reverse() : part)).join(''));
    for (const [points, kind] of ends) tips[kind === 'cross' ? 'open' : 'full'] += tip(points, kind);
    if (way.label) labels.push(text(said.rows, way.label.x + way.label.w / 2, way.label.y, SMALL, SMALL_ROW, { class: 'hs-lc-fig-quiet' }));
  });
  for (const [style, d] of looks) inner.push(svg('path', { d, class: `hs-lc-fig-line${{ dashed: ' is-dashed', thick: ' is-thick' }[style] ?? ''}` }));
  if (tips.full) inner.push(svg('path', { d: tips.full, class: 'hs-lc-fig-head' }));
  if (tips.open) inner.push(svg('path', { d: tips.open, class: 'hs-lc-fig-line' }));
  inner.push(labels);

  for (const entry of nodes) {
    const box = place.nodes.get(entry.id);
    inner.push(drawBox(entry, box));
    box.notes.forEach((note, i) => {
      const { said } = entry.notes[i];
      const [x, y] = [note.x + note.w / 2, note.y + note.h / 2];
      const across = note.x >= box.x + box.w || note.x + note.w <= box.x;
      const from = across ? [[x < box.x ? note.x + note.w : note.x, y], [x < box.x ? box.x : box.x + box.w, y]] : [[x, y < box.y ? note.y + note.h : note.y], [x, y < box.y ? box.y : box.y + box.h]];
      inner.push(svg('path', { d: bent(from), class: 'hs-lc-fig-line is-dashed' }),
        svg('g', { class: 'hs-lc-c-gray' }, svg('rect', { x: note.x, y: note.y, width: note.w, height: note.h, rx: 5, class: 'hs-lc-fig-box is-dashed' }), text(said.rows, x, y - said.h / 2, SMALL, SMALL_ROW)));
    });
  }

  const edge = 2;                                // room for half the width of a line
  const [w, h] = [place.w, place.h].map((value) => Math.ceil((value + 2 * edge) * scale));
  const el = svg('svg', { viewBox: `0 0 ${w} ${h}` }, svg('g', { transform: `scale(${round(scale * 100) / 100}) translate(${edge} ${edge})` }, inner));
  return { el, w, h, name: model.title || t(model.states ? 'flowStates' : 'flowName'), says: said(model, t) };
}

/** The figure in sentences, for somebody who can't see it. */
function said(model, t) {
  const line = (value) => value.replace(/\n/g, ' ');
  // What has no words of its own. Where there are several choices, forks or joins, a number says which one.
  const kindOf = ({ shape, joins }) => ({ end: 'flowEnd', choice: 'flowChoice', bar: joins ? 'flowJoin' : 'flowFork' }[shape] ?? 'flowStart');
  const silent = (entry) => {
    const kind = kindOf(entry);
    const same = kind === 'flowStart' || kind === 'flowEnd' ? [] : model.nodes.filter((node) => !node.text && kindOf(node) === kind);
    return same.length > 1 ? `${t(kind)} ${same.indexOf(entry) + 1}` : t(kind);
  };
  const names = new Map([...model.nodes, ...model.groups].map((entry) => [entry.id, line(entry.text) || silent(entry)]));
  const used = new Set();
  const out = [];
  for (const { from, to, text: word, head, style } of model.edges) {
    if (style === 'none') continue;
    used.add(from);
    used.add(to);
    const name = names.get(from);
    if (word) out.push(t('flowWord', { from: /[?!.:]$/.test(name) ? name : `${name},`, word: line(word), to: names.get(to) }));
    else out.push(t(head ? 'flowThen' : 'flowBeside', { from: name, to: names.get(to) }));
  }
  for (const group of model.groups) {
    const list = [...model.nodes, ...model.groups].filter((entry) => entry.group === group.id && entry.text).map((entry) => names.get(entry.id));
    if (group.text && list.length) out.push(t('flowGroup', { name: names.get(group.id), list: list.join(', ') }));
  }
  for (const node of model.nodes) {
    if (!used.has(node.id) && !node.group) out.push(names.get(node.id));
    for (const note of node.notes) out.push(t('flowNote', { name: names.get(node.id), text: line(note.text) }));
  }
  return out;
}
