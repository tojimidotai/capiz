// Capiz › Chat: answers, questions and thoughts as text on the page, also while they grow.
//
//   const prose = createProse({ t, copyText, onLink, onMark, loadPicture });
//   prose.draw({ text, growing, answer, sources, files });     // as often as you like
//
// How it stays quick. A text is cut into parts that nothing behind them can change (blocks.cut). A finished part is drawn once and never
// again; only the open end is. A list grows by its items, a table by its rows and a code block by its letters. Figures and pictures are made once:
// while they stand in the open end, they are put back and not made again.
//
// How it stays safe (10.1). The model's words can be anybody's: a web page or a document can make it write what it wants. So
//  - the few tags for colours and small letters are taken out before anything else reads the text (rich/inline.mjs);
//  - Markdown becomes HTML with the app's own reader and sanitizer, but in a document that belongs to no window: there nothing loads;
//  - from there only the tags in TAGS are made anew in the page, without any attribute of the original;
//  - a picture comes from Capiz and not from the text: a mark names one that Capiz has stored. There is no other way to show one;
//  - a link has no address in the page. A click tells `onLink`, and Capiz decides (chat.link). WebKit has nothing to follow, to show in a
//    menu or to look up early. The person sees the site next to the words, and the whole address on hover.
import { isMarkdownFenceClose, markdownFenceRegions, renderMarkdown } from '../../../lib/common.mjs';
import { sanitizeMarkdownHtml } from '../../../lib/sanitizer.mjs';
import { highlightCodeBlocks } from '../../../lib/code-highlighting.mjs';
import { enhanceMarkdownCodeBlocks } from '../../../lib/markdown-code-copy.mjs';
import { readableTextFromElement, splitForSpeech } from '../../../lib/read-aloud.mjs';
import { linkOf } from './engine.mjs';
import { findMarks, isSingle, judgeMark, markWords, sentenceBefore, settledEnd, shortName } from './marks.mjs';
import { addressOf, createInk, eachEscape, hideTags, pieces, settledTag, showTags } from './rich/inline.mjs';
import { svg } from './rich/draw.mjs';
import { createFigure, isFigure, waiting, wholeOf } from './rich/figure.mjs';
import { createPicture } from './rich/picture.mjs';
import { createEase, turning } from './rich/turns.mjs';

export const STRINGS = {
  proseNote: 'Note',
  proseTip: 'Tip',
  proseImportant: 'Important',
  proseWarning: 'Warning',
  proseCaution: 'Caution',
  proseTable: 'Table, wider than the text',
  prosePicture: 'Show the picture {name}',
};

// ---------- cutting a text into parts (pure) ----------
const widthOf = (line) => { let width = 0; for (const c of line) { if (c === ' ') width += 1; else if (c === '\t') width += 4 - (width % 4); else break; } return width; };
const isBlank = (line) => !line.trim();
// The next three read a line as lib/common.mjs does (it does not export them); prose.test.mjs compares the results.
const isRule = (line) => /^\s{0,3}(([-*_])\s*){3,}\s*$/.test(line);
const isDivider = (line) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(line);
function itemOf(line) {
  const m = /^[ \t]*([-*+]|(\d{1,9})[.)])(?:([ \t]+)\S|[ \t]*$)/.exec(line);
  if (!m || isRule(line)) return null;
  const indent = widthOf(line);
  const space = m[3] ?? ' ';
  const gap = space.includes('\t') ? 4 - ((indent + m[1].length) % 4) : space.length;
  return { empty: !m[3], indent, ordered: m[2] !== undefined, number: Number(m[2] ?? 1), inner: indent + m[1].length + (gap <= 4 ? gap : 1) };
}

/** Where cutting goes on: everything before `at` is finished. `list`: the list that the text before `at` ends with. `table`: its first two lines. */
export const startOfText = () => ({ at: 0, list: null, table: null, code: null });

/**
 * Goes through `text` from `state.at` and gives back the parts that are finished now, and what is still open. It changes `state`.
 * part: { kind: 'text', text, join } (join: it begins with the next item of the list before it)
 *     | { kind: 'rows', text, start } (`text`: with the table's first two lines; `start`: the table begins here) | { kind: 'code', text, info, start, end }
 */
export function cut(state, text, whole = false) {
  const done = [];
  const say = (part) => { if (part.kind !== 'text' || part.text.trim()) done.push(part); };
  for (;;) {
    if (state.code) {
      const code = state.code;
      const lines = text.slice(code.from).split('\n');
      const close = lines.findIndex((line, i) => (i < lines.length - 1 || whole) && isMarkdownFenceClose(line, code.fence));
      let body = close < 0 ? lines : lines.slice(0, close);
      // The beginning of the last line may still become the end of the block, or an indent that does not belong to the code.
      if (close < 0 && !whole && (code.fence.char.repeat(lines.at(-1).trim().length) === lines.at(-1).trim())) body = lines.slice(0, -1);
      const part = { kind: 'code', text: body.map((line) => dedent(line, code.fence.indent)).join('\n'), info: code.fence.info, start: !code.shown, end: close >= 0 || whole };
      code.shown = true;
      if (!part.end) return { done, open: part };
      done.push(part);
      state.at = close < 0 ? text.length : code.from + lines.slice(0, close + 1).join('\n').length + (close < lines.length - 1 ? 1 : 0);
      state.code = null;
      if (close < 0) return { done, open: null };
      continue;
    }
    const rest = text.slice(state.at);
    const lines = rest.split('\n');
    const complete = (i) => whole || i < lines.length - 1;
    const offset = (i) => state.at + lines.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0);
    if (state.table) {
      const { head } = state.table;
      let i = 0;
      while (i < lines.length && complete(i) && lines[i].includes('|') && !isBlank(lines[i])) i += 1;
      const start = !state.table.shown;
      if (i || start) { say({ kind: 'rows', text: [head, ...lines.slice(0, i)].join('\n'), start }); state.table.shown = true; }
      state.at = Math.min(text.length, offset(i));
      if (i < lines.length && !complete(i)) {
        // Without a "|" it may still become a row.
        const row = lines[i].includes('|');
        return { done, open: isBlank(lines[i]) ? null : { kind: row ? 'rows' : 'text', text: row ? `${head}\n${lines[i]}` : lines[i], start: false, join: false } };
      }
      state.table = null;
      if (state.at >= text.length) return { done, open: null };
      continue;
    }

    // Free text: find the last place in it that ends everything before, up to a table or a code block of its own.
    const only = itemOf(lines[0]);
    const first = only?.empty ? null : only;                                     // a sign alone begins no list
    const follows = (item, list) => Boolean(item && list && item.ordered === list.ordered && item.indent < list.inner && (!item.ordered || item.number === list.next || (!item.empty && item.number === list.next - 1)));
    const before = state.list;
    let list = before;                   // the list that the text ends with at line i
    let item = null;                     // the item that line i is in
    let from = 0;                        // what is finished ends before this line
    let atFrom = before;
    let next = null;
    const enter = (found) => {
      const known = follows(found, list) ? list : null;
      list = known ? { ...known, next: found.number + 1 } : { ordered: found.ordered, inner: found.inner, next: found.number + 1 };
      item = found;
    };
    if (first) enter(first); else if (!isBlank(lines[0])) list = null;
    let afterBlank = false;
    // The list comes along even if line i is no item yet: "2" can become "2. ".
    const mark = (i) => { from = i; atFrom = list; };
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const inside = item && widthOf(line) >= item.inner;
      // Signs at the end of a growing text can still become a table, a rule, or the end of a code block: then they change what is before them.
      if (i && !complete(i) && /^[|:`~\s-]+$/.test(line)) break;
      const fence = fenceOf(line);
      if (fence) {
        if (!fence.owner && !inside) {
          if (complete(i)) next = { at: i, code: { from: Math.min(text.length, offset(i + 1)), fence, shown: false } }; else if (i) mark(i);
          break;
        }
        // A block that belongs to an item: all of it is skipped, but the line with the item's own sign counts.
        const own = !inside && i ? itemOf(line) : null;
        if (own) { mark(i); enter(own); }
        i = lastOfBlock(lines, i, fence, fence.owner || item.inner, Boolean(fence.owner && (inside || fence.nested)));
        afterBlank = false;
        continue;
      }
      if (isBlank(line)) { afterBlank = true; continue; }
      if (!inside && line.includes('|') && i + 1 < lines.length && complete(i + 1) && isDivider(lines[i + 1])) {
        next = { at: i, table: { head: `${line}\n${lines[i + 1]}`, shown: false }, after: i + 2 };
        break;
      }
      if (i && !inside) {
        const found = itemOf(line);
        // An empty item is one only in its list, and drawn alone it would be a sign without a list. So it stays with the item before it.
        if (found?.empty && follows(found, list)) enter(found);
        else if (found && !found.empty) { mark(i); enter(found); } else if (item || afterBlank) { mark(i); list = null; item = null; }
      }
      afterBlank = false;
    }
    const join = follows(first, before);
    if (next) {
      say({ kind: 'text', text: lines.slice(0, next.at).join('\n'), join });
      state.list = null;
      if (next.code) state.code = next.code;
      else { state.table = next.table; state.at = Math.min(text.length, offset(next.after)); }
      continue;
    }
    if (whole) {
      say({ kind: 'text', text: rest, join });
      state.at = text.length;
      return { done, open: null };
    }
    if (from) {
      say({ kind: 'text', text: lines.slice(0, from).join('\n'), join });
      state.at = offset(from);
      state.list = atFrom;
    }
    const open = text.slice(state.at);
    return { done, open: isBlank(open) ? null : { kind: 'text', text: open, join: follows(itemOf(open.split('\n', 1)[0]), state.list) } };
  }
}
/** The code block that a line begins, also behind the signs of a list. `owner`: how far its item stands to the right, 0 without one. */
const fenceOf = (line) => (/`{3}|~{3}/.test(line) ? markdownFenceRegions([line])[0]?.fence : null);
/** The last line of a block in a list. It ends with its item too, at the first line further left; for an item inside another that counts more than the closing line. */
function lastOfBlock(lines, start, fence, inner, nested) {
  for (let i = start + 1; i < lines.length; i += 1) {
    const left = !isBlank(lines[i]) && widthOf(lines[i]) < inner;
    if (left && nested) return i - 1;
    if (isMarkdownFenceClose(lines[i], fence)) return i;
    if (left) return i - 1;
  }
  return lines.length - 1;
}
function dedent(line, columns) {
  let i = 0;
  let width = 0;
  while (width < columns && (line[i] === ' ' || line[i] === '\t')) { width += line[i] === '\t' ? 4 - (width % 4) : 1; i += 1; }
  return ' '.repeat(Math.max(0, width - columns)) + line.slice(i);
}

/** Signs that begin something and say nothing alone: "##", ">", "-", the line above a code block, and a head that becomes a table with its next line. */
const BEGINS = /(^|\n)[ \t]*(?:(?:#{1,6}|(?:[-*+]|\d{1,3}[.)])(?:[ \t]+\[[ xX]?\]?)?|\*{2,3}|`{1,2}|~{1,2})[ \t]*|>[ \t>]*|(?:`{3}|~{3})[^\n]*|\|[^\n]*(?:\n[ \t|:-]*)?)$/;
/**
 * The open end of a growing text as it is shown. What can still become a mark, a tag or a sign of Markdown is held back until that is clear, and bold words
 * and code are closed for as long as their end has not come: so nobody sees "**" or half a tag. The finished text is never drawn from this.
 */
export function shownEnd(text, kind = 'text') {
  // The letter behind a backslash says what it was for.
  let shown = text.slice(0, Math.min(settledEnd(text), settledTag(text))).replace(/(?<!\\)\\$/, '');
  if (kind === 'text') shown = shown.replace(BEGINS, '$1');
  const from = shown.lastIndexOf('\n') + 1;
  // Signs that are only letters open and close nothing.
  const signs = shown.slice(0, from) + eachEscape(shown.slice(from), () => 'xx');
  const line = signs.slice(from).split('`');
  if (line.length % 2 === 0) return line.at(-1).trim() ? `${shown}\`` : shown.slice(0, shown.length - line.at(-1).length - 1);
  // Only signs outside of code count. One "*" at the end may be half of the two.
  const plain = line.filter((_, i) => i % 2 === 0).join(' ');
  if (plain.split('**').length % 2) return /[\s>]\*$/.test(plain) ? shown.slice(0, -1) : shown;
  const words = signs.replace(/(?<=[^\s*])\s*\*?$/, '');
  return words.endsWith('**') ? shown.slice(0, words.length - 2) : `${shown.slice(0, words.length)}**${/\s$/.test(shown) ? ' ' : ''}`;
}

// ---------- from Markdown to elements ----------
const TAGS = new Set(['P', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD']);
const STRONG = { STRONG: 'strong', EM: 'em', DEL: 'del' };
/** Every piece of text in a node. */
function* inside(node) { for (const child of node.childNodes) if (child.nodeType === 3) yield child; else yield* inside(child); }
/** Nothing stands behind this node. While a text grows, such a node is not finished. */
function isLast(node) {
  for (let at = node; at; at = at.parentNode) for (let next = at.nextSibling; next; next = next.nextSibling) if (next.nodeType === 1 || next.data?.trim()) return false;
  return true;
}
let inert = null;
/** The HTML of a text in a document without a window: no script runs there and nothing is loaded. */
function readInert(source) {
  inert ??= document.implementation.createHTMLDocument('');
  const box = inert.createElement('template');
  // `redact: false`: this is the person's own text on the person's own screen. Hiding what looks like a password breaks ordinary sentences
  // ("The password: at least 12 letters").
  box.innerHTML = sanitizeMarkdownHtml(renderMarkdown(source, { softBreaks: true, redact: false }));
  // The reader of HTML cuts a very long text into several, and that could be in the middle of a mark.
  box.content.normalize();
  countOn(box.content);
  return box.content;
}

const startOf = (list) => (list.hasAttribute('start') ? Number(list.getAttribute('start')) : 1);
/** "1. 1. 1." is one list, as Markdown has it. The app's own reader begins a new one each time a number does not go on. `follows` knows the same rule. */
function countOn(content) {
  const ends = new Map();                // the last number of a list as it was written
  for (const list of content.querySelectorAll('ol + ol')) {
    const before = list.previousSibling;
    const end = startOf(list) + list.children.length - 1;
    if (before.nodeName !== 'OL' || startOf(list) !== (ends.get(before) ?? startOf(before) + before.children.length - 1)) continue;
    before.append(...list.childNodes);
    list.remove();
    ends.set(before, end);
  }
}

/** The words of a link say already where it goes: "example.org/page" and not "bank.example" for example.org. */
function saysSite(words, site) {
  const plain = words.trim().toLowerCase().replace(/^(?:https?:\/\/|mailto:)/, '').replace(/^www\./, '');
  const rest = plain.startsWith(site) ? plain.slice(site.length) : null;
  return rest !== null && !/\s/.test(plain) && (rest === '' || '/?#:'.includes(rest[0]));
}
export function siteOf(address) {
  const url = new URL(address);
  return url.protocol === 'mailto:' ? url.pathname : url.host.replace(/^www\./, '');
}

/** Call-outs: "> [!TIP]" and the lines below it. Their sign is drawn on 16 x 16. */
const CALLS = {
  NOTE: { word: 'proseNote', look: 'is-blue', sign: 'M8 1.9a6.1 6.1 0 1 1 0 12.2A6.1 6.1 0 0 1 8 1.9zM8 7.4v3.5M8 5h.01' },
  TIP: { word: 'proseTip', look: 'is-green', sign: 'M5.7 10.7C4.5 9.9 3.8 8.5 3.8 7a4.2 4.2 0 0 1 8.4 0c0 1.5-.7 2.9-1.9 3.7-.3.2-.5.6-.5 1H6.2c0-.4-.2-.8-.5-1zM6.6 14.2h2.8' },
  IMPORTANT: { word: 'proseImportant', look: 'is-purple', sign: 'M3.5 2.4h9A1.5 1.5 0 0 1 14 3.9v6a1.5 1.5 0 0 1-1.5 1.5H8.3L5 14.1v-2.7H3.5A1.5 1.5 0 0 1 2 9.9v-6a1.5 1.5 0 0 1 1.5-1.5zM8 4.7v2.4M8 9.2h.01' },
  WARNING: { word: 'proseWarning', look: 'is-orange', sign: 'M7.13 2.6a1 1 0 0 1 1.74 0l5.4 9.4a1 1 0 0 1-.87 1.5H2.6a1 1 0 0 1-.87-1.5zM8 6.3v3M8 11.3h.01' },
  CAUTION: { word: 'proseCaution', look: 'is-red', sign: 'M5.5 1.9h5l3.6 3.6v5l-3.6 3.6h-5l-3.6-3.6v-5zM8 5v3.4M8 10.9h.01' },
};
// What models write for the same things.
Object.assign(CALLS, { INFO: CALLS.NOTE, HINT: CALLS.TIP, ATTENTION: CALLS.WARNING, DANGER: CALLS.CAUTION });
/** The kind of a call-out, and its head goes out of the quote. null: an ordinary quote. */
function callOf(quote) {
  const first = quote.firstChild?.nodeName === 'P' ? quote.firstChild.firstChild : quote.firstChild;
  const head = first?.nodeType === 3 ? /^\s*\[!([a-z]+)\][+-]?[ \t]*/i.exec(first.data) : null;
  if (!head || !Object.hasOwn(CALLS, head[1].toUpperCase())) return null;
  first.data = first.data.slice(head[0].length);
  if (!first.data && first.nextSibling?.nodeName === 'BR') first.nextSibling.remove();
  return CALLS[head[1].toUpperCase()];
}

/** A cell that holds a number, with its sign and its unit: true. An empty one, or "-", says nothing: null. */
const NUMBER = /^[~≈<>≤≥±+−–-]?\s?[$€£¥₹]?\s?\d[\d.,'’\u00A0\u202F ]*(?:[–-]\s?\d[\d.,]*)?\s?(?:[%‰°″′"$€£¥₹]|°?[a-zµ²³/]{1,5})?$/iu;
const isNumber = (words) => (/^(?:[-–—?]|n\/?a)?$/i.test(words) ? null : NUMBER.test(words));

const COLOURS = 20000;                   // letters: colouring more code than that takes longer than one picture
const ASIDES = 60;                       // figures and pictures in one text: a stranger could write the same one ten thousand times
const UNNAMED = /^(?:html|xml)?$/i;      // blocks whose first words say whether they are a figure
const AFTER_MARK = /^[.,;:!?)\]…»”’"']+/;
const TURNS = /[\u202A-\u202E\u2066-\u2069]/g;
const DRESSED = 300;                     // code blocks of one text that get colours and a button
const FRAME = 8;                         // milliseconds: a tail that takes longer to draw is drawn less often

/** `own`: a question of the person. The same reader, but no marks, no figures, and tags are shown as they were typed. */
export function createProse({ t, copyText, onLink = () => {}, onMark = () => {}, loadPicture = null, own = false, now = () => performance.now() }) {
  const el = document.createElement('div');
  el.className = `hs-k-md hs-lc-prose${own ? ' is-own' : ''}`;
  const make = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
  let known = { answer: {}, sources: [], files: [], single: true };
  let state;
  let text;
  let loose;                             // nodes of the open end: they go when it is drawn again
  let code;                              // the code block that grows: { node, el, shown, coloured, kind }
  let table;                             // the table that grows: { body, columns }
  let asides = [];                       // figures and pictures on the page: { key, made: { el, stop } }
  let spare = [];                        // those that stood in the open end while it is drawn again
  let ease = null;                       // there once a letter from the right has come (rich/turns.mjs)
  let dressed = 0;                       // finished code blocks with colours and a button
  let ended;
  let nextTail = 0;
  let timer = null;
  // A table that is wider than its place scrolls in a frame of its own. One that fits has none, so that its head can stay in sight.
  let frame = 0;
  const sizes = new ResizeObserver(() => { frame ||= requestAnimationFrame(fit); });
  function clear() { stopAsides(); sizes.disconnect(); state = startOfText(); text = ''; loose = []; code = null; table = null; ease = null; dressed = 0; ended = false; el.replaceChildren(); }
  clear();

  // ---------- marks ----------
  const real = (mark) => judgeMark(mark, known.answer, known.sources, known.files);
  function setMark(node, mark) {
    const found = real(mark);
    const words = markWords(found, t, { single: known.single && !found?.picture });
    const says = `${found?.key}|${words}`;
    if (node?.dataset.says === says) return node;
    // Only a real one can be clicked, so it changes its kind of element.
    const made = make(found ? 'button' : 'span', found ? `hs-lc-mark is-${found.kind}` : 'hs-lc-mark is-none', words);
    made.dataset.says = says;
    made.markOf = mark;
    if (found) made.type = 'button';
    made.title = !found ? t('markNoneTitle')
      : found.kind === 'source' ? t('markSourceTitle', { site: found.source.site })
        : t(found.picture ? 'prosePicture' : found.page ? 'markPageTitle' : 'markFileTitle', { page: found.page, name: found.name });
    if (found) made.setAttribute('aria-label', made.title);
    node?.replaceWith(made);
    return made;
  }
  /** The marks of a bracket, each once: "[d1 p3, d1 p3]" is one mark. */
  function marksOf(bracket) {
    const seen = new Set();
    return bracket.marks.map((mark) => setMark(null, mark)).filter((node) => !seen.has(node.dataset.says) && seen.add(node.dataset.says));
  }
  function addText(ink, value, plain) {
    let at = 0;
    for (const bracket of plain || own ? [] : findMarks(value)) {
      const marks = marksOf(bracket);
      if (bracket.start > at) ink.put(value.slice(at, bracket.start));
      // A full stop or a comma behind it never stands alone in the next line.
      const [stop = ''] = AFTER_MARK.exec(value.slice(bracket.end)) ?? [];
      if (stop && marks.length) { const both = make('span', 'hs-lc-mark-end'); both.append(marks.at(-1), stop); marks[marks.length - 1] = both; }
      ink.put(...marks.flatMap((mark, i) => (i ? [' ', mark] : [mark])));
      at = bracket.end + (marks.length ? stop.length : 0);
    }
    if (at < value.length) ink.put(value.slice(at));
  }
  /** What stands before a mark, for `near`: its sentence; in a table the whole row, whose cells are not sentences. */
  function nearOf(node) {
    const row = node.closest('tr');
    const block = row ?? node.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, .hs-lc-call-body') ?? el;
    const words = (from) => {
      const range = document.createRange();
      range.selectNodeContents(from);
      if (!row && from.contains(node)) range.setEndBefore(node);
      const part = range.cloneContents();
      for (const gone of part.querySelectorAll('.hs-lc-mark, .hs-lc-link-site, .hs-lc-aside')) gone.remove();
      return row ? [...part.querySelectorAll('td, th')].map((cell) => cell.textContent.trim()).join(' ') : part.textContent;
    };
    const near = sentenceBefore(words(block), row ? { least: Infinity } : {});
    return near.length < 8 && block !== el && block.previousElementSibling ? sentenceBefore(`${words(block.previousElementSibling)} ${near}`) : near;
  }

  // ---------- figures and pictures ----------
  /** One of them, or null when there are too many. `key`: what it shows. In the open end the same one comes back as long as that is the same. */
  function aside(key, create) {
    if (asides.length >= ASIDES) return null;
    const at = spare.findIndex((one) => one.key === key);
    const one = at < 0 ? { key, made: create() } : spare.splice(at, 1)[0];
    one.made.el.classList.add('hs-lc-aside');
    asides.push(one);
    return one.made.el;
  }
  function stopAsides(which = asides.splice(0)) { for (const { made } of which) made.stop?.(); }
  const wait = () => aside('waiting', () => ({ el: waiting({ t }) }));
  /** null: it can't be made, and the block stays code. */
  function figure(kind, source) {
    try { return aside(`${kind} ${source}`, () => createFigure({ t, copyText }, { source, kind })); } catch (error) { console.warn('figure', error); return null; }
  }
  const asked = new Map();               // what loadPicture was asked for: each picture once, as long as the text is there
  const pictureKey = (mark) => `${mark.key}i${mark.picture.k ?? ''}`;
  function load(mark) {
    const key = pictureKey(mark);
    if (!asked.has(key)) asked.set(key, Promise.resolve(loadPicture(mark)).catch((error) => { asked.delete(key); throw error; }));
    return asked.get(key);
  }
  function picture(mark) {
    const site = mark.kind === 'source' ? setMark(null, { kind: 'source', n: mark.n, picture: null }) : null;
    return aside(pictureKey(mark), () => createPicture({ t, load }, { mark, caption: site ? mark.picture.alt ?? '' : shortName(mark.name), site }));
  }
  /** The pictures of a line that holds nothing but their marks, else null. */
  function picturesOf(line) {
    if (!loadPicture || own || !line.includes('[') || asides.length >= ASIDES) return null;
    const brackets = findMarks(line);
    let rest = line;
    for (const { start, end } of brackets.toReversed()) rest = rest.slice(0, start) + rest.slice(end);
    if (!brackets.length || rest.trim()) return null;
    const marks = brackets.flatMap((bracket) => bracket.marks).map(real);
    return marks.every((mark) => mark?.picture) ? marks : null;
  }
  /** Which pictures the text names. When a source comes later than its mark, the text is drawn again: a picture has another place than a mark. */
  const named = () => (loadPicture && !own ? findMarks(text).flatMap((bracket) => bracket.marks).map(real).filter((mark) => mark?.picture).map(pictureKey).join() : '');

  // ---------- drawing ----------
  /** A link, or false when its address is none that would open. */
  function link(ink, node, how) {
    const address = linkOf(addressOf(showTags(node.getAttribute('href') ?? '', how.tags)));
    if (!address) return false;
    const made = make('a', 'hs-lc-link');
    made.setAttribute('role', 'link');
    made.tabIndex = 0;
    made.title = address;
    made.address = address;
    // Marks that turn letters around could make another site out of the one that Capiz writes behind it.
    for (const part of [...inside(node)]) part.data = part.data.replace(TURNS, '');
    ink.put(made);
    copy(node, made, { ...how, plain: true, around: ink });
    const site = siteOf(address);
    if (!saysSite(made.textContent, site)) made.append(make('span', 'hs-lc-link-site', t('proseLinkSite', { site })));
    return true;
  }
  /**
   * Makes the children of `from` anew in `to`: known tags only, and none of their attributes. `how`: `tags`, what hideTags took out of the text;
   * `open`, it is the end of a text that still grows; `plain`, no marks and no links; `around`, the ink outside of a link.
   */
  function copy(from, to, how) {
    let ink = createInk(to);
    let broke = false;                   // the last thing was a "<br>" of the text: the end of its line is no second one
    const words = (value) => {
      for (const piece of pieces(value, how.tags)) {
        // In a table the reader has done that already.
        if (typeof piece === 'string') { if (piece.trim()) broke = false; addText(ink, own ? piece : piece.replace(/(?<!\\)\\\|/g, '|'), how.plain); continue; }
        if (piece.name === 'br') { ink.put(make('br')); broke = true; continue; }
        const one = piece.end ? ink.close(piece.name) ?? how.around?.close(piece.name) : piece;
        if (!piece.end) ink.open(piece.name, piece.effects, piece.plain);
        if (one?.plain) ink.put(piece.raw);
      }
    };
    const walk = (node) => { for (const child of [...node.childNodes]) if (child.nodeType === 3) words(child.data); else if (child.nodeType === 1) element(child); };
    const element = (node) => {
      const name = node.nodeName;
      if (name === 'BR') { if (!broke) ink.put(make('br')); broke = false; return; }
      if (name === 'A' && !how.plain && link(ink, node, how)) return;
      if (name === 'IMG' || /\bgenerated-image/.test(node.className)) { ink.put(make('span', 'hs-k-md-img-alt', t('proseNoPicture'))); return; }
      if (name === 'CODE') { ink.put(make('code', '', showTags(node.textContent, how.tags))); return; }
      if (STRONG[name]) { ink.open(name, [{ kind: name, tag: STRONG[name] }]); walk(node); ink.close(name); return; }
      if (name === 'SPAN' && node.classList.contains('md-task')) {
        const made = make('span', `md-task${node.classList.contains('checked') ? ' checked' : ''}`, node.textContent);
        made.setAttribute('aria-hidden', 'true');
        ink.put(made);
        return;
      }
      const wrap = name === 'DIV' && node.className === 'md-table-wrap';
      if (!wrap && !TAGS.has(name)) { walk(node); return; }
      block(node, to, how);
      ink = createInk(to);
      broke = false;
    };
    walk(from);
  }
  function block(node, to, how) {
    const name = node.nodeName;
    if (name === 'PRE') { to.append(codeOf(node, how)); return; }
    if (name === 'P') { paragraph(node, to, how); return; }
    const call = name === 'BLOCKQUOTE' && !own ? callOf(node) : null;
    if (call) { to.append(callOut(call, node, how)); return; }
    const made = make(name.toLowerCase(), node.className === 'md-table-wrap' ? 'md-table-wrap' : '');
    if (name === 'OL' && node.hasAttribute('start')) made.setAttribute('start', String(startOf(node)));
    copy(node, made, how);
    to.append(made);
  }
  function callOut({ word, look, sign }, node, how) {
    const made = make('div', `hs-lc-call ${look}`);
    made.setAttribute('role', 'note');
    const head = make('p', 'hs-lc-call-head');
    head.append(svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': true, focusable: 'false' }, svg('path', { d: sign, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })), t(word));
    const body = make('div', 'hs-lc-call-body');
    body.dir = 'auto';
    copy(node, body, how);
    made.append(head, body);
    return made;
  }
  /** A paragraph. Its lines that are nothing but marks of pictures become these pictures. */
  function paragraph(node, to, how) {
    const rows = [[]];
    for (const child of node.childNodes) if (child.nodeName === 'BR') rows.push([]); else rows.at(-1).push(child);
    const shown = rows.map((row) => (row.every((child) => child.nodeType === 3) ? picturesOf(row.map((child) => child.data).join('')) : null));
    const write = (from) => { const made = make('p'); copy(from, made, how); if (made.textContent.trim()) to.append(made); };
    if (!shown.some(Boolean)) { write(node); return; }
    let words = null;                    // the lines since the last picture
    const last = isLast(node) && how.open;
    rows.forEach((row, i) => {
      if (!shown[i]) { if (words) words.append(node.ownerDocument.createElement('br')); words ??= node.cloneNode(false); words.append(...row); return; }
      if (words) write(words);
      words = null;
      // More words can still come into this line, and then it is none for a picture.
      if (last && i === rows.length - 1) return;
      const box = make('div', 'hs-lc-pics');
      box.append(...shown[i].map(picture).filter(Boolean));
      to.append(box);
    });
    if (words) write(words);
  }
  /** A code block inside a point or a quote. Those that stand alone go through `grow`. */
  function codeOf(node, how) {
    const source = showTags(node.textContent, how.tags);
    const info = showTags(node.firstElementChild?.dataset.lang ?? '', how.tags);
    const kind = own ? null : isFigure(info, source);
    const drawn = kind && (how.open && isLast(node) ? wait() : figure(kind, wholeOf(info, source)));
    if (drawn) return drawn;
    const made = make('pre');
    made.append(make('code', '', source));
    if (info) made.firstChild.dataset.lang = info;
    return made;
  }
  /** Colours and the button that copies, for the first blocks of a text. A text of thousands of tiny ones would stand still for it, so the others stay plain. */
  function dress(boxes, open = false) {
    const some = boxes.slice(0, DRESSED - dressed);
    if (!open) dressed += some.length;
    highlightCodeBlocks({ querySelectorAll: () => some.flatMap((box) => [...box.children].filter((code) => code.nodeName === 'CODE')) });
    button(some);
  }
  const button = (boxes) => enhanceMarkdownCodeBlocks({ querySelectorAll: () => boxes }, { document, copyText, copyLabel: t('proseCopy'), copiedLabel: t('proseCopied') });

  // ---------- tables ----------
  /** The columns of a table. The text can say where their words stand ("---:"); where it does not, a column of numbers goes to the end. */
  function columnsOf(wrap, divider = '') {
    const said = divider.trim().replace(/^\||\|$/g, '').split('|').map((cell) => (/^\s*:-+:\s*$/.test(cell) ? 'is-middle' : /-:\s*$/.test(cell) ? 'is-end' : /^\s*:-/.test(cell) ? 'is-start' : ''));
    const body = wrap.querySelector('tbody');
    const head = wrap.querySelector('thead > tr');
    const made = { body, head, columns: [...head.children].map((cell, i) => ({ side: said[i] === 'is-start' ? '' : said[i] ?? '', open: !said[i] && i > 0 })) };
    made.columns.forEach((column, i) => { if (column.side) head.children[i].classList.add(column.side); });
    sizes.observe(wrap);
    return made;
  }
  /** `sure`: these rows are finished, so they can say what a column is. The first number does, and the first cell with other words ends it. */
  function align({ body, head, columns }, rows, sure) {
    columns.forEach((column, i) => {
      const before = column.side;
      for (const row of sure && column.open ? rows : []) {
        const cell = row.children[i]?.cloneNode(true);
        for (const mark of cell?.querySelectorAll('.hs-lc-mark') ?? []) mark.remove();
        const found = isNumber(cell?.textContent.trim() ?? '');
        if (found === null) continue;
        column.side = found ? 'is-end' : '';
        if (!found) { column.open = false; break; }
      }
      for (const row of column.side === before ? rows : [head, ...body.children]) {
        const cell = row.children[i];
        if (before && before !== column.side) { cell?.classList.remove(before); if (!cell?.className) cell?.removeAttribute('class'); }
        if (column.side) cell?.classList.add(column.side);
      }
    });
  }
  function fit() {
    frame = 0;
    for (const wrap of el.querySelectorAll('.md-table-wrap')) {
      const wide = wrap.firstElementChild.offsetWidth > wrap.clientWidth - 2 * parseFloat(getComputedStyle(wrap).paddingLeft) + 1;
      if (wide === wrap.classList.contains('is-wide')) continue;
      wrap.classList.toggle('is-wide', wide);
      if (wide) { wrap.tabIndex = 0; wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', t('proseTable')); } else for (const name of ['tabindex', 'role', 'aria-label']) wrap.removeAttribute(name);
    }
  }

  // ---------- parts ----------
  /** Draws a part at the end and gives back the nodes that are new. `open`: it is the open end. */
  function add(part, open = false) {
    if (part.kind === 'code') { grow(part); return []; }
    const box = document.createElement('div');
    const { text: source, tags } = own ? { text: part.text, tags: [] } : hideTags(part.text);
    copy(readInert(source), box, { tags, open });
    // Arabic and Hebrew begin on the right: each block by its first letters.
    for (const node of box.children) if (!node.matches('pre, .hs-lc-call, .hs-lc-pics, .hs-lc-aside')) node.dir = 'auto';
    // The first letter from the right can turn what stands before it too: the point of a list, another list around it.
    if (!ease && turning(part.text)) { ease = createEase(); ease(el); }
    ease?.(box);
    dress([...box.querySelectorAll('pre')], open);
    if (part.kind === 'rows') {
      const wrap = box.firstElementChild;
      const rows = [...wrap.querySelectorAll('tbody > tr')];
      if (part.start) { table = columnsOf(wrap, part.text.split('\n', 2)[1]); el.append(wrap); } else table.body.append(...rows);
      align(table, rows, !open);
      return part.start ? [wrap] : rows;
    }
    for (const wrap of box.querySelectorAll('.md-table-wrap')) align(columnsOf(wrap), [...wrap.querySelectorAll('tbody > tr')], true);
    const last = el.lastElementChild;
    const nodes = [];
    const head = box.firstElementChild;
    if (part.join && last && head?.tagName === last.tagName) {
      nodes.push(...head.childNodes);
      last.append(...head.childNodes);
      head.remove();
    }
    nodes.push(...box.childNodes);
    el.append(...box.childNodes);
    return nodes;
  }

  /** A code block. Letters are only added, so what is selected in it stays selected. Is it a figure, a calm frame waits for its end. */
  function grow(part) {
    if (part.start) code = { node: null, el: null, shown: '', coloured: 0, kind: null };
    const stand = (node) => { if (code.node) code.node.replaceWith(node); else el.append(node); code.node = node; };
    if (!own && (part.end || (!code.kind && part.text.length < COLOURS))) code.kind = isFigure(part.info, part.text);
    const waits = asides.findIndex((one) => one.made.el === code.node);
    if (part.end && waits >= 0) asides.splice(waits, 1);
    if (code.kind && !part.end) {
      if (waits >= 0) return;
      const calm = wait();
      if (calm) { stand(calm); code.el = null; return; }
    } else if (code.kind) {
      const drawn = figure(code.kind, wholeOf(part.info, part.text));
      if (drawn) { stand(drawn); code = null; return; }
    }
    if (!code.el) {
      const box = make('pre');
      code.el = make('code');
      if (part.info) code.el.dataset.lang = part.info;
      box.append(code.el);
      stand(box);
      code.shown = '';
    }
    // Its first line says whether it becomes a figure. Until then its letters would only flicker.
    const shown = !own && !part.end && UNNAMED.test(part.info) && !part.text.includes('\n') && part.text.length < 80 ? '' : part.text;
    if (shown !== code.shown) {
      if (shown.startsWith(code.shown)) {
        const more = shown.slice(code.shown.length);
        const end = code.el.lastChild;
        if (end?.nodeType === 3) end.appendData(more); else code.el.append(more);
      } else code.el.textContent = shown;
      code.shown = shown;
    }
    const size = code.shown.length;
    // Colours in between are for short blocks only, each time it has grown by half; the last time comes at the end.
    if (dressed >= DRESSED && code.node.nodeName === 'PRE') { if (part.end) code = null; return; }
    if (part.end ? code.coloured !== size && size <= COLOURS : size < 8000 && size > 200 && size > code.coloured * 1.5) { colour(code.el); code.coloured = size; }
    if (size && code.node.nodeName === 'PRE') { button([code.node]); code.node = code.node.parentElement; dressed += 1; }
    if (part.end) code = null;
  }
  function colour(node) {
    const kept = selectionIn(node);
    highlightCodeBlocks({ querySelectorAll: () => [node] });
    kept?.();
  }

  function dropLoose() {
    const gone = (one) => loose.some((node) => node.contains(one.made.el));
    if (asides.length) { spare.push(...asides.filter(gone)); asides = asides.filter((one) => !gone(one)); }
    for (const node of loose) node.remove();
    loose = [];
  }
  function drawTail(open) {
    dropLoose();
    if (!open) return;
    const part = open.kind === 'code' || own ? open : { ...open, text: shownEnd(open.text, open.kind) };
    if (part.kind === 'text' && isBlank(part.text)) return;
    const from = now();
    loose = add(part, true);
    // Such a text takes its time when it is set, and that comes later.
    if (ease) void el.offsetHeight;
    const took = now() - from;
    nextTail = took > FRAME ? now() + took * 6 : 0;
  }

  /** `growing` false: the text is complete. `answer`: { given, sources }; `sources`, `files`: all of the chat. */
  function draw({ text: given, growing = false, answer = {}, sources = [], files = [] }) {
    // Windows ends its lines with two letters, and the second one can still be on its way.
    const value = (growing ? given.replace(/\r$/, '') : given).replaceAll('\r\n', '\n');
    if (!value.startsWith(text) || (ended && value !== text)) clear();
    if (known.answer.given !== answer.given || known.answer.sources !== answer.sources || known.sources !== sources || known.files !== files) {
      const before = named();
      known = { answer, sources, files, single: isSingle(files) };
      if (before !== named()) clear();
      if (text) for (const node of [...el.querySelectorAll('.hs-lc-mark')]) setMark(node, node.markOf);
    }
    if (value === text && ended === !growing) return;
    text = value;
    ended = !growing;
    clearTimeout(timer);
    timer = null;
    // Drawing goes on later when the open end is long: a paragraph of a thousand lines.
    if (growing && !state.code && now() < nextTail) { timer = setTimeout(drawNow, nextTail - now()); return; }
    drawNow();
  }
  function drawNow() {
    timer = null;
    const { done, open } = cut(state, text, ended);
    if (done.length) { dropLoose(); joined(done).forEach((part) => add(part)); }
    drawTail(open);
    stopAsides(spare.splice(0));
  }

  // ---------- clicks ----------
  function press(event) {
    const target = event.target instanceof Element ? event.target : null;
    const mark = target?.closest('button.hs-lc-mark');
    const anchor = target?.closest('a.hs-lc-link');
    if (mark) { event.preventDefault(); onMark(real(mark.markOf), { near: nearOf(mark), el: mark }); }
    if (anchor) { event.preventDefault(); onLink(anchor.address, anchor); }
  }
  el.addEventListener('click', press);
  el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target instanceof Element && event.target.matches('a.hs-lc-link')) press(event); });

  return {
    el, draw, spoken: () => spokenParts(el),
    /** When the text goes: nothing runs afterwards, and the figures give back what they hold. */
    stop() { clearTimeout(timer); timer = null; sizes.disconnect(); cancelAnimationFrame(frame); stopAsides(); },
  };
}

/** Parts of one drawing that stand behind each other are read in one go. */
function joined(parts) {
  const out = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (part.kind === 'text' && last?.kind === 'text') last.text += `\n${part.text}`; else out.push({ ...part });
  }
  return out;
}

/** Remembers what is selected inside `node` as places in its text; the function puts it back after the elements have changed. */
function selectionIn(node) {
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  const place = (at, offset) => {
    if (!node.contains(at)) return { at, offset };
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(at, offset);
    return { letters: range.toString().length };
  };
  if (!node.contains(anchorNode) && !node.contains(focusNode)) return null;
  const ends = [place(anchorNode, anchorOffset), place(focusNode, focusOffset)];
  return () => {
    const [anchor, focus] = ends.map((end) => {
      if (end.at) return [end.at, end.offset];
      let left = end.letters;
      const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) { if (left <= texts.currentNode.length) return [texts.currentNode, left]; left -= texts.currentNode.length; }
      return [node, node.childNodes.length];
    });
    selection.setBaseAndExtent(...anchor, ...focus);
  };
}

/** What "Read aloud" says: sentences without code, figures, pictures, marks and addresses, for the `parts` of chat.voice.read. */
export function spokenParts(el) {
  const copy = el.cloneNode(true);
  for (const node of copy.querySelectorAll('.hs-lc-mark, .hs-lc-link-site, .hs-k-md-img-alt, .hs-lc-aside')) node.remove();
  return splitForSpeech(readableTextFromElement(copy).replace(/ +([.,;:!?])/g, '$1'), { maxChars: 400 });
}

/** Thoughts: only letters, no Markdown. Finished paragraphs are never touched again, so 60,000 letters stay as quick as the first. */
export function createPlain() {
  const el = document.createElement('div');
  el.className = 'hs-lc-plain';
  let text = '';
  let ease = null;
  function draw(value) {
    if (value === text) return;
    if (!value.startsWith(text)) { el.replaceChildren(); text = ''; ease = null; }
    const more = value.slice(text.length);
    const [first, ...others] = more.split(/\n/);
    const line = (words) => { const node = document.createElement('p'); node.dir = 'auto'; el.append(node); write(words); };
    const write = (words) => {
      const end = el.lastChild.lastChild;
      if (!words) return;
      // A text that is eased goes on in a node of its own: what stands is not gone through again.
      if (end?.nodeType === 3 && !ease) end.appendData(words); else { const node = document.createTextNode(words); el.lastChild.append(node); ease?.(node); }
    };
    // A blank line stays an empty paragraph, so that copying gives the same lines.
    if (!el.lastChild) line(first); else write(first);
    others.forEach(line);
    if (!ease && turning(more)) { ease = createEase(); ease(el); }
    text = value;
  }
  return { el, draw };
}
