// Capiz › Chat: text that keeps switching between letters written from the left and letters written from the right, like "a" and an Arabic
// letter a thousand times one after the other.
//
// WebKit takes eight times as long to set twice as much of it: 6,000 such letters stop the page for fifteen seconds, and every time the chat is
// opened again. No model writes that by itself, but a web page can hold it. So whatever shows the text of a stranger sends it through here: answers,
// questions, thoughts, the slip and the panel. No letter is taken away, moved or added. A run without a blank gets places where a line may end
// (<wbr>), and a text that switches all the time is set in pieces, each below the other. Ordinary Arabic and Hebrew, with its numbers, Latin words
// and addresses, switches far too seldom for either and stays as it is. Only a very long one, like a whole file, is set in pieces too: after the end of
// a line, where nobody sees it.

/** Letters from the right, and the signs that turn the order around. */
const RIGHT = String.raw`\u0590-\u08FF\u200F\u202A-\u202E\u2066-\u2069\uFB1D-\uFDFF\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}`;
const TURNING = new RegExp(`[${RIGHT}]`, 'u');
/** Blanks · from the right · digits · from the left, with all that stands behind it · other signs. An accent stays with its letter. */
const PIECE = new RegExp(String.raw`([ \t\r\n]+)|([${RIGHT}]+)|(\d+[\p{M}\u200D]*)|(\p{L}[^\s${RIGHT}]*)|[^ \t\r\n\d\p{L}${RIGHT}]+`, 'gu');
/** Signs that can begin a line behind a blank. Before a closing bracket, a full stop or a blank of its own kind none ends there. */
const BEGINS = /^[\p{Ps}\p{Pi}\p{S}"'#&*@–—-]/u;
/** In "1,200", "10:30", "3/2027" and "12%" it belongs to the number. */
const IN_NUMBER = /^[.,:/%°+-]$/;

const RUN = 40;                          // letters without a blank, before a line may end where the direction changes
const WORD = 100;                        // no word is as long as this: then it may end anywhere
const PART = new RegExp(String.raw`[^]{1,${WORD}}[\p{M}\u200C\u200D]*`, 'gu');
const FEW = 3;                           // changes that a word with brackets around it has too
const MANY = 500;                        // changes in one piece, if they come so often that it is no language:
const OFTEN = 4;                         // more than one in four letters. In a list of words in English and Arabic it is one in five
const LOTS = 2000;                       // changes in one piece, however far apart: about 15,000 letters. It ends with the next line, or at a blank after twice as many

/** Whether a text can switch its direction at all. */
export const turning = (text) => TURNING.test(text);

/**
 * → ease(node): goes through all words in an element, or in one piece of text that has its place already. Call it again with what comes behind them:
 * a word can go on there. When the first letter from the right comes, call it with all that was there before, because that one can turn it too.
 */
export function createEase() {
  let block = null;                      // where the words stand
  let kind = '';                         // the direction of the last ones
  let run = 0;                           // letters since the last blank or <wbr>
  let changes = 0;                       // changes since the last blank
  let gap = false;                       // the last thing was a blank
  let piece = { letters: 0, changes: 0 };
  let all = 0;                           // changes in this piece
  let full = false;                      // the piece is long enough
  const rest = () => { run = 0; changes = 0; };
  const begin = () => { full = false; all = 0; piece = { letters: 0, changes: 0 }; rest(); };

  function words(node) {
    const { data } = node;
    const parts = [];
    let from = 0;
    const cut = (at) => {
      if (at > from) parts.push(data.slice(from, at));
      from = at;
      run = 0;
      // Set in one go it would wait for the best place of every line in all of the text ("pretty", "balance").
      if (full) { block.style.setProperty('text-wrap', 'wrap'); begin(); parts.push(document.createElement('div')); } else parts.push(document.createElement('wbr'));
    };
    for (const { 0: part, 1: blank, 2: right, 3: digits, 4: left, index } of data.matchAll(PIECE)) {
      piece.letters += part.length;
      const end = index + part.length;
      if (blank) {
        if (all >= LOTS * 2 || (all >= LOTS && part.includes('\n'))) full = true;
        if (full) cut(end); else gap = true;
        continue;
      }
      if (gap && (right || digits || left || BEGINS.test(part))) rest();
      // Behind Latin letters numbers and signs go their way. Elsewhere a number stands for itself, and signs go to the right.
      const now = right ? 'right' : left || kind === 'left' ? 'left' : digits || (kind === 'number' && !gap && IN_NUMBER.test(part)) ? 'number' : 'right';
      gap = false;
      if (now !== kind) {
        if (full || (run >= RUN && changes > FEW)) cut(index);
        kind = now;
        changes += 1;
        all += 1;
        piece.changes += 1;
        if (piece.changes >= MANY) { full = piece.letters < MANY * OFTEN; piece = { letters: 0, changes: 0 }; }
      }
      if (run + part.length > WORD) for (const { 0: some, index: at } of part.matchAll(PART)) { if (run + some.length > WORD) cut(index + at); run += some.length; } else run += part.length;
    }
    if (from < data.length) parts.push(data.slice(from));
    if (parts.length > 1) node.replaceWith(...parts);
  }

  return (from) => {
    const walk = document.createTreeWalker(from, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) => (node.nodeType === 1 && node.matches('pre, svg, .hs-lc-aside') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
    const all = from.nodeType === 3 ? [from] : [];
    while (walk.nextNode()) all.push(walk.currentNode);
    for (const node of all) {
      if (node.nodeType === 1) { if (node.nodeName === 'BR') rest(); continue; }
      const at = node.parentElement.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, div');
      if (at !== block) { block = at; kind = ''; gap = false; begin(); }
      words(node);
    }
  };
}
