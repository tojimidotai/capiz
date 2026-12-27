// Capiz › Chat: pasting. The same picture comes in many shapes, and whatever is a picture lands in the field instead of being passed over in silence:
//  - a screenshot, "Copy Image" in a browser, a picture file from the Finder, several at once. PNG, JPEG, GIF and WebP go as they are; every
//    other kind (TIFF, HEIC) is drawn once here and goes as PNG;
//  - text that brings a picture of itself along (from Word or Numbers) is text. But the address that Safari puts beside a copied picture, and the
//    names that the Finder puts beside copied files, are not what somebody wants to paste;
//  - a file of another kind can't be pasted. The field says how it gets in.
// Only the data of the event is looked at. Nothing is loaded: a page that was copied can name pictures that would tell its owner about it.

/** What Capiz takes as it is, and how much of it (ChatLimit.pictureBytes). */
const TAKEN = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MOST = 20 * 1024 * 1024;
/** Longer sides are made smaller when a picture is drawn anyway. The model sees less than half of it. */
const SIDE = 4096;

/** Copied HTML that is nothing but pictures. The document is never shown, so nothing in it runs or loads. */
function onlyPictures(html) {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  return !body.textContent.trim() && Boolean(body.querySelector('img'));
}
/** Whether the text beside files is only their address or their names. */
function onlyNames(text, html, files) {
  const lines = text.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
  const names = new Set(files.map((file) => file.name));
  if (lines.every((line) => names.has(line.split('/').at(-1)))) return true;
  return lines.length === 1 && /^(https?|file|data|blob):\S+$/i.test(lines[0]) && (!html || onlyPictures(html));
}

/**
 * What a paste means: { text } for words that the field takes by itself, or { pictures, others, nothing }: pictures as files, whether there were
 * files of another kind, and whether there was nothing that can be used.
 */
export function clipboardOf(data) {
  const text = data.getData('text/plain');
  const html = data.getData('text/html');
  // Some programs fill only one of the two lists.
  const files = data.files.length ? [...data.files] : [...data.items].filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
  if (text.trim() && !(files.length && onlyNames(text, html, files))) return { text };
  const pictures = files.filter((file) => file.type.startsWith('image/'));
  // A program can promise a file and never give it (Photos does): "Files" stands there, and no file.
  const others = pictures.length < files.length || (!files.length && data.types.includes('Files'));
  return { pictures, others, nothing: !pictures.length && !others };
}

function read(blob) {
  return new Promise((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done({ mime: blob.type, base64: String(reader.result).split(',')[1] ?? '' });
    reader.onerror = () => failed(new Error('bad_picture'));
    reader.readAsDataURL(blob);
  });
}
async function draw(file) {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => { throw new Error('bad_picture'); });
    const scale = Math.min(1, SIDE / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    if (!canvas.width || !canvas.height) throw new Error('bad_picture');
    const pen = canvas.getContext('2d');
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const made = (type, quality) => new Promise((done) => canvas.toBlob(done, type, quality));
    const png = await made('image/png');
    if (png && png.size <= MOST) return png;
    // A large photo is too much as PNG. JPEG has no holes, so what shone through becomes white.
    pen.globalCompositeOperation = 'destination-over';
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    const jpeg = await made('image/jpeg', 0.92);
    if (!jpeg) throw new Error('bad_picture');
    return jpeg;
  } finally { URL.revokeObjectURL(address); }
}
/** A pasted picture as chat.file.paste wants it: { mime, base64 }. Fails with bad_picture. */
export const pictureOf = async (file) => read(TAKEN.includes(file.type) && file.size <= MOST ? file : await draw(file));

// ---------- whose words they are ----------
// A letter or a mail that somebody pastes is a stranger's text and private at once. Before the model may search the web, Capiz has to know which part of
// a question that is (ChatWall.swift), so the field remembers it. What it holds is { text, parts, mine }: `parts` are the places [from, to] that nobody typed,
// `mine` those of which the person said "This is my own text"; without the key there are none.

/** So many letters, or more than one line: that is a letter, a mail, a page. */
const PIECE = 80;
/** An older question of which nobody knows what was pasted: only a short line counts as typed, as in `ChatMessage.strange`. */
const TYPED = 300;
/** So many pieces Capiz takes. */
const PIECES = 20;
/** A shorter rest of a piece is a word like any other. Capiz would strike it out of the person's own words as well. */
const REST = 8;
/** So many older states of a field are known again when somebody goes back to them. */
const STATES = 20;
const LINES = /[\n\v\f\r\u0085\u2028\u2029]/;
/** A letter outside of the first 65,536 is made of two halves. */
const HIGH = /[\ud800-\udbff]$/;
const LOW = /^[\udc00-\udfff]/;

const whole = (text) => (text ? [[0, text.length]] : []);
/** The parts of a text that was pasted or dropped. An address alone is a word that one hands over, not a text. */
export function partsOfPaste(text) {
  const words = text.trim();
  return (words.length >= PIECE || LINES.test(words)) && !/^(https?:\/\/|www\.)\S+$/i.test(words) ? whole(text) : [];
}
/** A quote came out of a file or a page. It stays a piece of its own, also if what stands beside it was pasted too. */
const isQuote = (piece) => piece.trimStart().startsWith('>');
/** The lines of a quote, each with its sign. */
export const quoteOf = (text) => text.trim().split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/).map((line) => `> ${line}`).join('\n');
/** What the side view puts there: `sideAskSource`, `sideAskPage`, `sideAskFile`. */
const ASK = /^About [^\n]{0,200}:$/;
/**
 * Whether a person can say of a pasted piece that it is his own text. What the page put there itself, a quote or the name of a file, is not. A rest of a pasted
 * text counts, however short it is: Capiz holds that back too.
 */
export const isOwnable = (piece) => piece.length >= REST && !isQuote(piece) && !ASK.test(piece.trim());
/** The parts of an older question about which nothing is known. */
const partsOfGuess = (text) => (text.length > TYPED || LINES.test(text) ? whole(text) : []);
const withMine = (words, mine) => (mine.length ? { ...words, mine } : words);
function joined(parts, text) {
  const out = [];
  for (const [from, to] of [...parts].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && (from < last[1] || from === last[1] && !isQuote(text.slice(from, to)) && !isQuote(text.slice(...last)))) last[1] = Math.max(last[1], to); else out.push([from, to]);
  }
  return out;
}
/** What is left of a text without these places. */
function without(parts, text) {
  const out = [];
  let at = 0;
  for (const [from, to] of [...parts, [text.length, text.length]]) { if (at < from) out.push([at, from]); at = Math.max(at, to); }
  return out;
}
/** These parts, but not this place in them. */
const around = (parts, [from, to]) => parts.flatMap(([a, b]) => (to <= a || from >= b ? [[a, b]] : [[a, from], [to, b]].filter(([c, d]) => c < d)));
function placesOf(pieces, text) {
  const out = [];
  for (const piece of pieces) for (let at = text.indexOf(piece); piece && at >= 0; at = text.indexOf(piece, at + piece.length)) out.push([at, at + piece.length]);
  return joined(out, text);
}

/** A question that was sent, with the pieces that Capiz knows. */
export function wordsOf({ text, pasted, mine }) {
  // Capiz looks through his own text once more. It does not say which part of it was pasted, so it looks through all of it.
  if (mine) { const quotes = placesOf((pasted ?? []).filter(isQuote), text); return { text, parts: quotes, mine: without(quotes, text) }; }
  if (!pasted) return { text, parts: partsOfGuess(text) };
  return { text, parts: placesOf(pasted, text) };
}
/** One below the other. */
export function wordsBelow(above, below) {
  if (!above.text || !below.text) return above.text ? above : below;
  const start = above.text.length + 1;
  const both = (key) => [...(above[key] ?? []), ...(below[key] ?? []).map(([from, to]) => [from + start, to + start])];
  return withMine({ text: `${above.text}\n${below.text}`, parts: both('parts') }, both('mine'));
}
/** The pieces for `chat.send`. Each stands in the text, and together they are never longer than it. */
export function piecesOf({ text, parts }) {
  // A short quote has its own sign in front, so it is found nowhere else.
  const some = parts.filter(([from, to]) => { const piece = text.slice(from, to).trim(); return piece.length >= REST || piece.startsWith('>'); });
  // Too many: the last one goes on to the end of them all.
  if (some.length > PIECES) some.splice(PIECES - 1, Infinity, [some[PIECES - 1][0], some.at(-1)[1]]);
  return some.map(([from, to]) => text.slice(from, to).trim());
}

/**
 * What changed from `old` to `next`: [from, to] in the old text, and where it ends in the new one. at: the cursor. start: where a paste began; it ends at
 * the cursor, also when what stood there before began or ended with the same words.
 */
function difference(old, next, at, start) {
  if (start <= at && start + next.length - at <= old.length && old.startsWith(next.slice(0, start)) && old.endsWith(next.slice(at))) return [start, old.length - next.length + at, at];
  const most = Math.min(old.length, next.length);
  let from = 0;
  while (from < most && old[from] === next[from]) from += 1;
  let same = 0;
  while (same < most && old[old.length - 1 - same] === next[next.length - 1 - same]) same += 1;
  // The same letter twice: the cursor says which of them is the new one.
  if (from + same > most) { same = Math.min(same, Math.max(most - from, next.length - at)); from = most - same; }
  // Never in the middle of a letter that is made of two.
  if (LOW.test(next.slice(next.length - same))) same -= 1;
  if (HIGH.test(next.slice(0, from))) from -= 1;
  return [from, old.length - same, next.length - same];
}
/**
 * `text` instead of the words that were there. The parts move, grow and shrink along: what is typed inside of one belongs to it, what is typed beside
 * it does not. partsIn(what came in): the parts of that; what this page did not see being typed counts as if it was pasted. onGone(count): so many letters
 * went. at, start: see `difference`.
 */
export function wordsAfter({ text: old, parts, mine = [] }, text, { at = text.length, start, partsIn = partsOfPaste, onGone = () => {} } = {}) {
  if (old === text) return withMine({ text, parts }, mine);
  const [from, to, end] = difference(old, text, at, start);
  onGone(to - from);
  const moved = (list) => list.map(([a, b]) => (to <= a ? [a + end - to, b + end - to] : from >= b ? [a, b] : [from > a ? a : end, to < b ? b + end - to : from])).filter(([a, b]) => a < b);
  // What comes in is never his own by itself, also in the middle of a text that is. A quote stays apart from the text around it.
  const news = partsIn(text.slice(from, end)).map(([a, b]) => [a + from, b + from]), quotes = news.filter((part) => isQuote(text.slice(...part)));
  const beside = (list) => quotes.reduce(around, moved(list));
  return withMine({ text, parts: joined([...beside(parts), ...news], text) }, joined(beside(mine), text));
}

/** The words of one field while somebody writes in it. */
export function createWords() {
  let now = { text: '', parts: [] };
  let pieces = [];                       // what came into this field and was not typed, also if it is gone again
  let states = new Map();                // text → its words: how it was before more than a few letters went
  const isPart = (text) => pieces.some((piece) => piece.includes(text));
  /** What undo brings back. In doubt it is a piece. */
  const partsOfBack = (text) => (isPart(text) || (pieces.length && partsOfPaste(text).length) ? whole(text) : []);
  /** What comes in at a place. A part of a piece that was cut out or dragged there is still one, but a few letters are a word like any other. */
  const partsOfNew = (text) => (text.trim().length >= REST && isPart(text.trim()) ? whole(text) : partsOfPaste(text));
  return {
    get now() { return now; },
    /** Other words, in a field that has nothing to undo. */
    set(words) { now = words; pieces = words.parts.map(([from, to]) => words.text.slice(from, to)); states = new Map(); },
    /** "This is my own text": all that was pasted so far, but no quote. on: false takes it back. */
    claim(on = true) {
      const { text } = now, all = joined([...now.parts, ...(now.mine ?? [])], text), isHis = ([from, to]) => !isQuote(text.slice(from, to));
      now = on ? withMine({ text, parts: all.filter((part) => !isHis(part)) }, all.filter(isHis)) : { text, parts: all };
      states = new Map();
    },
    /** The field holds `text` now. how: see `wordsAfter`. back: somebody took a step back or forward again. */
    change(text, { back = false, partsIn = partsOfNew, ...how }) {
      const old = now;
      const look = (came) => { const found = (back ? partsOfBack : partsIn)(came); pieces.push(...found.map(([from, to]) => came.slice(from, to))); return found; };
      const keep = (count) => { if (count > REST) states.set(old.text, old); if (states.size > STATES) states.delete(states.keys().next().value); };
      now = wordsAfter(old, text, { ...how, partsIn: look, onGone: keep });
      if (back && states.has(text)) now = states.get(text);
    },
  };
}
