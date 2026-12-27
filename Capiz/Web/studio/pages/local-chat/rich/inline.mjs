// Capiz › Chat: the few tags that a model may write into its text: colours, a marker, small letters, CO<sub>2</sub>, keys, a new line. And the signs
// that are none: "\*" is a star and no mark.
//
// How a tag gets through (10.1). The rules of the sanitizer stay as they are, it never sees one. Before Markdown is read, `hideTags` takes the
// known tags out and leaves a sign in each place; what was in the tag stays outside, in a list. The signs are made of letters that Unicode
// promises never to use (U+FDD0 to U+FDEF), and if a text holds some of them they are taken out first, so nobody can write a sign. When prose.mjs
// makes the elements, `pieces` finds the signs again and `createInk` opens an element of ours. Of the tag itself the page gets only a name out of
// two short lists: no attribute, no style, no address. In code `showTags` puts every tag back letter for letter.
// A sign with a backslash before it goes the same way, so the reader of Markdown never sees it either.
import { toOklch } from '../../../contrast.mjs';

/** The colours of words: the classes `is-<name>` in talk-prose.css. */
export const COLOURS = Object.freeze(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'gray']);

// ---------- any colour of CSS becomes one of the nine (pure) ----------
const NAMED = Object.fromEntries(Object.entries({
  red: 'red darkred firebrick crimson maroon indianred brown tomato orangered lightcoral',
  orange: 'orange darkorange coral salmon darksalmon lightsalmon sandybrown peru chocolate sienna saddlebrown burlywood tan rosybrown peachpuff bisque navajowhite antiquewhite papayawhip blanchedalmond linen seashell',
  yellow: 'yellow gold goldenrod darkgoldenrod palegoldenrod lightgoldenrodyellow khaki darkkhaki olive amber moccasin wheat cornsilk lemonchiffon lightyellow beige oldlace floralwhite ivory',
  green: 'green darkgreen forestgreen seagreen mediumseagreen darkseagreen lightgreen palegreen limegreen lime lawngreen chartreuse greenyellow yellowgreen olivedrab darkolivegreen springgreen mediumspringgreen honeydew mintcream',
  teal: 'teal darkcyan cyan aqua darkturquoise turquoise mediumturquoise paleturquoise aquamarine mediumaquamarine lightseagreen cadetblue lightcyan azure',
  blue: 'blue darkblue mediumblue navy midnightblue royalblue cornflowerblue dodgerblue deepskyblue skyblue lightskyblue lightblue powderblue steelblue lightsteelblue aliceblue',
  purple: 'purple indigo rebeccapurple blueviolet darkviolet darkorchid mediumorchid mediumpurple darkmagenta violet orchid plum thistle lavender slateblue darkslateblue mediumslateblue ghostwhite',
  pink: 'pink hotpink deeppink lightpink magenta fuchsia mediumvioletred palevioletred mistyrose lavenderblush',
  gray: 'gray grey darkgray darkgrey dimgray dimgrey lightgray lightgrey slategray slategrey darkslategray darkslategrey lightslategray lightslategrey silver gainsboro whitesmoke black white snow',
}).flatMap(([name, words]) => words.split(' ').map((word) => [word, name])));
/** Where on the wheel of OKLCH a colour ends and the next one begins, in degrees. */
const WHEEL = [[13, 'pink'], [42, 'red'], [78, 'orange'], [118, 'yellow'], [170, 'green'], [222, 'teal'], [280, 'blue'], [340, 'purple'], [361, 'pink']];

function nearest([light, chroma, hue]) {
  // A pale ground is still a colour where a dark letter would be gray.
  if (!(chroma >= (light > 0.85 ? 0.018 : 0.045))) return 'gray';
  const [, name] = WHEEL.find(([end]) => hue < end) ?? WHEEL[0];
  return name === 'purple' && hue > 318 && light > 0.62 ? 'pink' : name;       // magenta
}
/** "80%" of 1 is 0.8. Angles and plain numbers stay as they are. */
const amount = (text, whole) => { const value = parseFloat(text); return Number.isFinite(value) ? (/%$/.test(text) ? value / 100 * whole : value) : 0; };
function rgbOfHue(hue, a, b) {           // the way from hue to red, green and blue that hsl() and hwb() share
  const at = (n) => { const k = (n + hue / 30) % 12; return Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [0, 8, 4].map((n) => (b - a * at(n)) * 255);
}
const FUNCTIONS = {
  rgb: (a, b, c) => toOklch([amount(a, 255), amount(b, 255), amount(c, 255)]),
  hsl: (h, s, l) => { const light = amount(l, 1) > 1 ? amount(l, 1) / 100 : amount(l, 1); const full = amount(s, 1) > 1 ? amount(s, 1) / 100 : amount(s, 1); return toOklch(rgbOfHue(turn(h), full * Math.min(light, 1 - light), light)); },
  hwb: (h, w, b) => { const [white, black] = [amount(w, 1), amount(b, 1)]; return toOklch(rgbOfHue(turn(h), 0.5, 0.5).map((value) => value * Math.max(0, 1 - white - black) + white * 255)); },
  oklch: (l, c, h) => [amount(l, 1), amount(c, 0.4), turn(h)],
  oklab: (l, a, b) => polar(amount(l, 1), amount(a, 0.4), amount(b, 0.4)),
  lch: (l, c, h) => [amount(l, 100) / 100, amount(c, 150) / 375, turn(h)],
  lab: (l, a, b) => polar(amount(l, 100) / 100, amount(a, 125) / 375, amount(b, 125) / 375),
};
const turn = (text) => { const value = amount(text, 1); return (((/rad$/.test(text) ? value * 180 / Math.PI : /turn$/.test(text) ? value * 360 : value) % 360) + 360) % 360; };
const polar = (light, a, b) => [light, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360];

/** The nearest of the nine names for the colour that `value` begins with, or null if it begins with none ("inherit", "url(…)", "&#114;ed"). */
export function colourOf(value) {
  const [found = ''] = /^(?:#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|[a-z]+\([^()]{0,80}\)|[a-z]+)/i.exec(String(value ?? '').replace(/^[\s"'“”‘’„]+/, '')) ?? [];
  const text = found.toLowerCase();
  if (text.startsWith('#')) {
    const digits = text.length < 6 ? [...text.slice(1, 4)].map((digit) => digit + digit) : text.slice(1).match(/../g).slice(0, 3);
    return nearest(toOklch(digits.map((pair) => parseInt(pair, 16))));
  }
  if (!text.includes('(')) return Object.hasOwn(NAMED, text) ? NAMED[text] : null;
  const [name, inner] = text.slice(0, -1).split('(');
  const parts = inner.split(/[\s,/]+/).filter(Boolean);
  const read = name.replace(/^(rgb|hsl)a$/, '$1');
  return Object.hasOwn(FUNCTIONS, read) && parts.length >= 3 ? nearest(FUNCTIONS[read](...parts)) : null;
}

// ---------- tags out of the text, and back (pure) ----------
const NAMES = ['font', 'span', 'mark', 'small', 'sub', 'sup', 'u', 'kbd', 'br'];
const MOST = 240;                        // letters inside a tag
// A tag stands in one line. "|" would cut a row of a table and "`" begins code, so with one of these in it a tag is only letters.
const INSIDE = `(?:[ \\t/][^<>|\`\\n]{0,${MOST}})?`;
const TAG = new RegExp(`<(/?)(${NAMES.join('|')})(${INSIDE})>`, 'gi');
const NEVER = /[\uFDD0-\uFDEF]/g;
// The number of the tag, with U+FDD0 to U+FDDF as its digits, and U+FDE0 as its end. The blank without a width on both sides is one for the reader too:
// so "*" can begin beside a tag, and an address ends before one.
const SIGN = /\uFEFF?([\uFDD0-\uFDDF]+)\uFDE0\uFEFF?/g;
const signOf = (n) => `\uFEFF${[...n.toString(16)].map((digit) => String.fromCharCode(0xFDD0 + parseInt(digit, 16))).join('')}\uFDE0\uFEFF`;
const numberOf = (digits) => parseInt([...digits].map((digit) => (digit.charCodeAt(0) - 0xFDD0).toString(16)).join(''), 16);

// ---------- signs that are none (pure) ----------
/** Behind a backslash they are only letters. "|" is missing: a table needs it, so prose.mjs takes that one out of the words. */
const ESCAPED = '*_#[]().$~`>+-!%';
const ESCAPE = /(?<!\\)\\([*_#[\]().$~`>+\-!%])/;
/** U+FDE1 and one digit. In an address without the blanks: it would end there. */
const letterSign = (letter, inside) => { const sign = `\uFDE1${String.fromCharCode(0xFDD0 + ESCAPED.indexOf(letter))}`; return inside ? sign : `\uFEFF${sign}\uFEFF`; };
const LETTER = /\uFEFF?\uFDE1([\uFDD0-\uFDDF])\uFEFF?/g;
const letterOf = (digit) => ESCAPED[digit.charCodeAt(0) - 0xFDD0];
const EITHER = new RegExp(`${SIGN.source}|${LETTER.source}`, 'g');
/** Where a backslash is read. What comes first in a text counts, so each of these is taken as a whole. */
const PLACES = new RegExp([
  // Code: a backslash is a letter there, so it does not take the closing mark away. It ends with its paragraph, as in the reader.
  /`(?<code>(?:[^`\n]|\n(?![ \t]*(?:\n|[-+*>#|]|\d+[.)])))+)`/,
  // A path of Windows: C:\new, C:\Program Files\new, \\server\share.
  /(?<![\w\\])(?:[A-Za-z]:\\(?:[^\s\\`]+(?: [^\s\\`]+){0,2}\\)*|\\\\)[^\s`]*/,
  // A formula: $$…$$, or $…$ with a command in it.
  /\$\$[^$]+\$\$|\$(?=[^$\n]{0,200}\\[A-Za-z])[^$\n]{1,400}\$/,
  // An address, without the signs that end it.
  /(?<address>(?:https?:\/\/|mailto:)(?:(?!(?:\\[*_#[\]().$~`>+\-!%]|[.,;:!?]){1,20}(?:[\s<>"'`]|$))[^\s<>"'`])+)/,
  // \(…\) and \[…\]: a formula, or only words in brackets.
  /(?<!\\)\\(?:\((?<round>(?:(?!\\[()]|\n[ \t]*\n)[^]){1,600})\\\)|\[(?<square>(?:(?!\\[[\]]|\n[ \t]*\n)[^]){1,600})\\\])/,
  ESCAPE,
].map((place) => place.source).join('|'), 'g');
const FORMULA = /\\[A-Za-z]|\^|_\{/;
/** put(letter, inside an address): what stands there instead of the backslash and its sign. In code too: `showTags` brings them back there, and two marks in different cells are no code. */
export function eachEscape(text, put) {
  if (!text.includes('\\')) return text;
  return text.replace(PLACES, (found, ...more) => {
    const { code, address, round, square } = more.at(-1);
    const letter = more.at(-4);
    const words = round ?? square;
    if (letter) return put(letter, false);
    if (code) return `\`${eachEscape(code, put)}\``;
    if (address) return found.replace(new RegExp(ESCAPE, 'g'), (_, one) => put(one, true));
    return words === undefined || FORMULA.test(words) ? found : `${put(found[1], false)}${eachEscape(words, put)}${put(found.at(-1), false)}`;
  });
}

/** What a tag does: { kind: what it is about, tag: the element, look: its class }. Two of one kind never work at once: the later one counts. */
function effectsOf(name, inside) {
  if (name === 'small' || name === 'u' || name === 'kbd') return [{ kind: name, tag: name }];
  if (name === 'sub' || name === 'sup') return [{ kind: 'height', tag: name }];
  const style = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(inside)?.slice(1).find(Boolean) ?? '';
  const says = (names) => style.split(';').map((rule) => rule.split(':')).findLast(([key, value]) => value && names.includes(key.trim().toLowerCase()))?.[1];
  const ground = colourOf(says(['background', 'background-color']));
  const words = name === 'mark' ? null : colourOf(says(['color'])) ?? (name === 'font' ? colourOf(/[\s"']color\s*=\s*("[^"]*"|'[^']*'|[^\s"']+)/i.exec(inside)?.[1]) : null);
  return [
    words && { kind: 'words', tag: 'span', look: `hs-lc-ink is-${words}` },
    name === 'mark' ? { kind: 'ground', tag: 'mark', look: `hs-lc-ground is-${ground ?? 'yellow'}` } : ground && { kind: 'ground', tag: 'span', look: `hs-lc-ground is-${ground}` },
  ].filter(Boolean);
}

/** → { text: with signs in the place of tags and of letters that are no marks, tags: [{ raw, name, end, effects, plain }] }. `plain`: "<font>" alone is a word about a tag, not one that does something. */
export function hideTags(source) {
  const tags = [];
  const text = source.replace(NEVER, '\uFFFD');
  return {
    tags,
    text: eachEscape(text.includes('<') ? text.replace(TAG, (raw, end, word, inside) => {
      const name = word.toLowerCase();
      tags.push({ raw, name, end: Boolean(end), effects: end || name === 'br' ? [] : effectsOf(name, inside), plain: (name === 'font' || name === 'span') && !inside.trim() });
      return signOf(tags.length - 1);
    }) : text, letterSign),
  };
}
/** The text as it was, for code. */
export const showTags = (text, tags) => (tags.length ? text.replace(SIGN, (sign, digits) => tags[numberOf(digits)]?.raw ?? '') : text).replace(LETTER, (sign, digit) => `\\${letterOf(digit)}`);
/** An address out of the reader: there a letter stands as the three bytes of each half of its sign. */
export const addressOf = (href) => href.replace(/%EF%B7%A1%EF%B7%9([0-9A-F])/g, (bytes, digit) => ESCAPED[parseInt(digit, 16)]);
/** The words and the tags of a text, one after the other. A letter that is no mark stands alone, so it can't become one with its neighbours. */
export function* pieces(text, tags) {
  let at = 0;
  for (const sign of text.matchAll(EITHER)) {
    if (sign.index > at) yield text.slice(at, sign.index);
    const found = sign[2] ? letterOf(sign[2]) : tags[numberOf(sign[1])];
    if (found) yield found;
    at = sign.index + sign[0].length;
  }
  if (at < text.length) yield text.slice(at);
}

/** Where a tag begins that is still being written at the end of a growing text, else the length of the text. Until it is clear what it becomes nobody sees it. */
export function settledTag(text) {
  const at = text.lastIndexOf('<');
  if (at < 0 || text.length - at > MOST + 8) return text.length;
  const [, name, inside] = /^<\/?([a-z]*)([^]*)$/i.exec(text.slice(at));
  const known = inside ? NAMES.includes(name.toLowerCase()) && /^[ \t/][^<>|`\n]*$/.test(inside) : NAMES.some((one) => one.startsWith(name.toLowerCase()));
  return known ? at : text.length;
}

// ---------- the elements ----------
/**
 * Writes one block (a paragraph, a point, a cell) into the element `to`. Elements are open here only by name: `put` makes them when there is something
 * to put, so an empty tag leaves nothing. Tags may cross each other and the bold words of Markdown: what is still open goes on in a new
 * element. There is never more than one element of a kind around a word, so ten thousand tags inside each other are as flat as one.
 * What was not closed ends with the block.
 */
export function createInk(to) {
  const names = new Map();               // name → what was opened with it, the last one at the end
  const kinds = new Map();               // kind → the same, by what it is about
  let made = [];                         // the elements around the words that were put last: { effect, el }
  let count = 0;
  const list = (map, key) => map.get(key) ?? map.set(key, []).get(key);
  function open(name, effects, plain = false) {
    const one = { plain, open: true };
    list(names, name).push(one);
    for (const effect of effects) list(kinds, effect.kind).push({ one, effect, at: count += 1 });
  }
  /** → what it closed, or undefined: then nothing of this name was open here. */
  function close(name) {
    const one = names.get(name)?.pop();
    if (one) one.open = false;
    return one;
  }
  function put(...nodes) {
    const now = [];
    for (const open of kinds.values()) {
      while (open.length && !open.at(-1).one.open) open.pop();
      if (open.length) now.push(open.at(-1));
    }
    now.sort((a, b) => a.at - b.at);
    const same = now.findIndex((entry, i) => made[i]?.entry !== entry);
    made = made.slice(0, same < 0 ? now.length : same);
    for (const entry of now.slice(made.length)) {
      const el = document.createElement(entry.effect.tag);
      if (entry.effect.look) el.className = entry.effect.look;
      (made.at(-1)?.el ?? to).append(el);
      made.push({ entry, el });
    }
    (made.at(-1)?.el ?? to).append(...nodes);
  }
  return { open, close, put };
}
