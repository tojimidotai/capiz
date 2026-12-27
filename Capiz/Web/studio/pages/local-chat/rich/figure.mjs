// Capiz › Chat: the frame around every figure of an answer: diagrams and charts (mermaid) and drawings (SVG) that the model wrote as a block of code.
//
// It finds the file that can draw the block, gives it a title, "Enlarge" and "Code", and says for VoiceOver what is in it. What nobody can draw is
// shown as the code it is, with one quiet line. The text of the block is a stranger's: the kinds make their elements one by one (draw.mjs), and an
// SVG is made anew from a closed list (drawing.mjs) and shown as a picture, in which nothing runs and nothing loads.
import * as chart from './chart.mjs';
import { lines } from './draw.mjs';
import { MOST, quick, read } from './drawing.mjs';
import * as flow from './flow.mjs';
import * as gantt from './gantt.mjs';
import * as mindmap from './mindmap.mjs';
import { enlarge, fitted, icon, make, tool } from './picture.mjs';
import * as pie from './pie.mjs';
import * as sequence from './sequence.mjs';
import * as timeline from './timeline.mjs';

export const STRINGS = {
  figureDrawing: 'Drawing…',
  figureCant: "Capiz can't draw this one.",
  figureEnlarge: 'Enlarge',
  figureCode: 'Code',
  figureCopy: 'Copy',
  figureCopied: 'Copied',
  figureSays: 'What it shows',
};

const KINDS = new Map([flow, mindmap, sequence, timeline, gantt, pie, chart].flatMap((kind) => kind.kinds.map((name) => [name.toLowerCase(), kind])));
const kindOf = (block) => KINDS.get(block.head.split(/\s/)[0].replace(/:$/, '').toLowerCase());

// ---------- which blocks are figures ----------
/** The first line of a diagram, so exact that no other text is taken for one. */
const HEAD = /^(?:(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)|flowchart|sequenceDiagram|stateDiagram(?:-v2)?|mindmap|timeline|gantt|pie(?:\s+showData)?(?:\s+title\s.*)?|xychart(?:-beta)?(?:\s+horizontal)?)$/;
const HEAD_ANY = new RegExp(HEAD.source, 'i');
function beginsWithSvg(text) {
  let rest = text.slice(0, 4000).trimStart();
  for (;;) {
    const end = rest.startsWith('<?') ? '?>' : rest.startsWith('<!--') ? '-->' : /^<!doctype\s/i.test(rest) ? '>' : '';
    const at = end ? rest.indexOf(end) : -1;
    if (at < 0) return /^<svg[\s/>]/i.test(rest);
    rest = rest.slice(at + end.length).trimStart();
  }
}
/** "```xychart-beta" and "```flowchart TD": some models write the kind where "mermaid" belongs, or behind it. "" if it does not stand there. */
function headOf(info) {
  const text = String(info ?? '').slice(0, 300).trim().replace(/^(?:mermaid|mmd)\s+/i, '');
  return HEAD_ANY.test(text) ? text : '';
}
/** The whole text of a figure, with the kind as its first line, as it is drawn, shown and copied. */
export function wholeOf(info, text) {
  const head = headOf(info);
  return head && !beginsWithSvg(text) && !kindOf(lines(text)) ? `${head}\n${text}` : text;
}
/** What a block of code is: `info` stands behind its ```, `text` can still be growing. */
export function isFigure(info, text) {
  const word = /^\{?([^\s{},:]*)/.exec(String(info ?? '').trim().toLowerCase())[1];
  const own = word === 'mermaid' || word === 'mmd' || Boolean(headOf(info));
  if (own || ['', 'html', 'xml', 'svg', 'image/svg+xml'].includes(word)) {
    if (word.includes('svg') || beginsWithSvg(text)) return 'drawing';
    if (own) return 'diagram';
    const start = text.slice(0, 2000);
    if (!word && start.includes('\n', start.search(/\S/)) && HEAD.test(lines(start).head)) return 'diagram';
  }
  return null;
}

// ---------- while it arrives ----------
export function waiting({ t }) {
  const el = make('div', 'hs-lc-fig is-waiting');
  el.append(make('span', 'hs-lc-fig-wait', t('figureDrawing')));
  return el;
}

// ---------- the frame ----------
const TEXT = 15;                          // px: the size of the letters at which a figure is drawn as large as its kind made it
const LEAST = 11 / 13;                    // a figure that is too wide gets smaller until its words (13) are 11 px, then it scrolls
const SHEET = 12;                         // px: the edge of the sheet that a drawing lies on, as in figure.css
const AGAIN = 0.12;                       // so much wider or narrower: it is drawn again
const EXACT = 0.01;                       // the first time, when nobody has seen it yet
let room = 600;                           // the width that the last figure had: most often it is that of the next one

export function createFigure({ t, copyText }, { source, kind }) {
  const el = make('figure', 'hs-lc-fig');
  const code = () => codeOf({ t, copyText }, source);
  let address = '';
  let large = null;
  let made = null;
  let seen = false;
  const watch = new ResizeObserver(() => fit());
  const stop = () => { watch.disconnect(); large?.(); large = null; if (address) URL.revokeObjectURL(address); address = ''; };
  const asCode = () => { stop(); made = null; el.className = 'hs-lc-fig is-code'; el.removeAttribute('aria-label'); el.replaceChildren(code(), make('p', 'hs-lc-fig-cant', t('figureCant'))); };

  const block = kind === 'diagram' && source.length <= MOST.letters ? lines(source) : null;
  const drawer = block && kindOf(block);
  function draw(width) {
    try {
      const out = drawer?.draw(block, { t, width });
      return out && out.w > 0 && out.h > 0 && out.w <= 20000 && out.h <= 20000 ? out : null;
    } catch { return null; }                                                     // draw.mjs refuses what has no place in a figure
  }
  const pictureOf = () => { const img = make('img'); img.src = address; img.alt = ''; img.draggable = false; return img; };
  function drawing() {
    let out = null;
    try { out = read(source); } catch { return null; }
    if (!out) return null;
    address = URL.createObjectURL(new Blob([out.svg], { type: 'image/svg+xml' }));
    // Its place is there at once. It is put into it when it is clear that the page can carry it.
    const img = pictureOf();
    img.style.visibility = 'hidden';
    img.decode().then(() => { if (!address) return; if (quick(img, out)) img.style.visibility = ''; else asCode(); }, () => { if (address) asCode(); });
    return { ...out, el: img, titled: out.name, name: out.name || t('drawingName') };
  }

  const head = make('figcaption', 'hs-lc-fig-top');
  const stage = make('div', 'hs-lc-fig-stage');
  const says = make('ul', 'hs-lc-unseen');
  /** Its size on the page: with the size of the letters, and never much smaller than they can be read. */
  function place() {
    const scale = made.letters / TEXT;
    const [w, h] = kind === 'drawing' ? [made.w, made.h] : [made.w * scale, made.h * scale];
    const least = kind === 'drawing' ? 0 : LEAST / Math.min(1, scale);
    const k = Math.min(1, Math.max(least, (made.room - (kind === 'drawing' && !made.full ? 2 * SHEET : 0)) / w));
    made.el.style.width = `${w * k}px`;
    made.el.style.height = `${h * k}px`;
    stage.classList.toggle('is-wide', w * k > made.room + 1);
  }
  const sheetOf = (img) => { const sheet = make('div', `hs-lc-fig-sheet${made.full ? ' is-full' : ''}`); sheet.append(img); return sheet; };
  function put(next, width, letters) {
    made = { ...next, room: width, letters, drawn: width / letters };
    made.el.setAttribute('aria-hidden', 'true');
    const sheet = kind === 'drawing' ? sheetOf(made.el) : null;
    stage.replaceChildren(sheet ?? made.el);
    says.replaceChildren(...made.says.slice(0, 200).map((line) => make('li', '', line.slice(0, 300).toWellFormed())));
    place();
  }
  function fit() {
    const width = head.clientWidth;
    if (!made || !width) return;
    const letters = parseFloat(getComputedStyle(el).fontSize) || TEXT;
    const much = seen ? AGAIN : EXACT;
    seen = true;
    if (Math.abs(width - made.room) < 1 && letters === made.letters) return;
    room = width;
    const change = width / letters / made.drawn;
    // Only when it would look different: not at every pixel of a window that is being drawn wider.
    const next = drawer && (Math.abs(change - 1) > much || letters !== made.letters) ? draw((width * TEXT) / letters) : null;
    if (next) put(next, width, letters); else { Object.assign(made, { room: width, letters }); place(); }
  }

  const first = kind === 'drawing' ? drawing() : draw(room);
  if (!first) { asCode(); return { el, stop }; }

  // ---------- title and buttons ----------
  // A name without end that keeps switching its direction would stop the page (turns.mjs).
  const name = first.name.length > 300 ? `${first.name.slice(0, 300).toWellFormed()}…` : first.name;
  const title = make('span', `hs-lc-fig-name${(first.titled ?? block.title) ? '' : ' is-kind'}`, name);
  title.dir = 'auto';
  const enlarging = tool('enlarge', t('figureEnlarge'), () => {
    // What is too large for the window can have more room there than in the column: then it is drawn for that.
    const other = drawer && fitted(made.w, made.h) < 1 ? draw(innerWidth - 100) : null;
    const best = other && fitted(other.w, other.h) > fitted(made.w, made.h) ? other : made;
    const shown = kind === 'drawing' ? pictureOf() : best === made ? made.el.cloneNode(true) : best.el;
    shown.removeAttribute('style');
    shown.removeAttribute('aria-hidden');
    shown.setAttribute('role', 'img');
    shown.setAttribute('aria-label', [name, ...made.says].join('. ').slice(0, 2000).toWellFormed());
    large = enlarge({ t }, { el: kind === 'drawing' ? sheetOf(shown) : shown, name, w: best.w, h: best.h, least: drawer ? 1 : 0, from: enlarging });
  }, { words: true });
  let text = null;
  const showing = tool('code', t('figureCode'), () => {
    const on = showing.getAttribute('aria-pressed') !== 'true';
    if (on && !text) { text = code(); el.append(text); }
    showing.setAttribute('aria-pressed', String(on));
    text.hidden = !on;
    stage.hidden = on;
    enlarging.hidden = on;
  }, { words: true });
  showing.setAttribute('aria-pressed', 'false');
  head.append(title, enlarging, showing);
  says.setAttribute('aria-label', t('figureSays'));
  el.setAttribute('aria-label', name);
  el.append(head, stage, says);
  put(first, room, TEXT);
  // The line with the title is as wide as the figure and as high as its letters, and a new drawing below it changes neither.
  watch.observe(head);
  return { el, stop };
}

/** The text of the block, with a button that copies it. */
function codeOf({ t, copyText }, source) {
  // The class of the other code blocks on the outside: then the page puts no second button on it.
  const box = make('div', 'md-code hs-lc-fig-code');
  const pre = make('pre');
  const words = make('code', '', source);
  pre.append(words);
  pre.tabIndex = 0;
  let later = 0;
  const copy = tool('copy', t('figureCopy'), async () => {
    try { await copyText(source); } catch { return; }
    clearTimeout(later);
    const done = (is) => { const says = t(is ? 'figureCopied' : 'figureCopy'); copy.replaceChildren(icon(is ? 'done' : 'copy')); copy.title = says; copy.setAttribute('aria-label', says); };
    done(true);
    later = setTimeout(done, 1500, false);
  });
  box.append(pre, copy);
  return box;
}
