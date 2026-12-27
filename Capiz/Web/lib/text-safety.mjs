// Capiz (security round): text from Hermes (agent replies, tool calls, titles, file names, approval commands)
// can carry characters that hide or reorder what a person sees: bidi overrides and isolates (`invoice\u202Efdp.exe`
// reads as "invoiceexe.pdf"), zero-width and other default-ignorable characters, control characters, Unicode spaces,
// private-use and unassigned code points (drawn as blanks or boxes), and long runs of blank lines or spaces that push
// the dangerous part out of view. These helpers make them visible (approval cards, copy previews, file names) or remove
// them (titles in lists and the window title).
//
// Security round 3 (sec-fix3, rck2-1): characters are classified by Unicode property, not by a list of known ones.
// Suspicious = every code point that is
//   \p{Cc} control (but tab and line feed), \p{Cf} format, \p{Co} private use, \p{Cn} unassigned (noncharacters
//   included), \p{Cs} lone surrogate, \p{Zl} / \p{Zp} line and paragraph separators, \p{Zs} space separators (but
//   U+0020), \p{Default_Ignorable_Code_Point}, \p{Bidi_Control},
// plus two blanks that are ordinary symbols to Unicode but draw nothing (U+2800 Braille blank, U+1D159 null notehead),
// plus combining marks stacked five or more deep on one character (they paint over neighbouring lines).
// WebKit (JavaScriptCore) has supported these property escapes since Safari 11.1; macOS 14 ships Safari 17 and the
// app's WebKit was checked by sec-fix3. Should an engine reject them, every code point outside printable ASCII counts
// as suspicious instead (fail closed). The native mirror is `UnicodeSafety` in SecurityRules.swift.
//
// Security round 4 (sec-fix4):
// - rck3-1: assigned characters that draw nothing in the approval card's font (found by rendering every code point the
//   card did not mark in the app's own WebKit: U+FFFC OBJECT REPLACEMENT CHARACTER and U+16910 BAMUM LETTER PHASE-D
//   NGKEURI) are suspicious too, and every character that draws nothing counts as blank in padding runs. The card also
//   checks each other character of a command in its real font at run time (prompt-card.mjs, `blank` option below), so a
//   font that draws nothing for some other character (an update, a font the user installed) is caught as well.
// - rck3-3: characters that look like shell punctuation (quotes, #, ;, |, &, $, \, /, (, ), =, -, <, >) and letters of
//   another script that look like Latin letters inside a Latin word or address (`githubuserc\u043Entent.com`) are
//   marked as look-alikes (table generated from Unicode's confusables data: unicode-lookalikes.mjs).
//
// Security round 5 (sec-fix5): the strict rule. Every re-check found look-alikes a list had missed (quotes from Armenian,
// Hebrew, Greek, …), so the approval card no longer depends on any list: in an approval card EVERY character outside
// printable ASCII (U+0020-U+007E; tab and line feed are handled as before) is drawn marked, and any such character makes
// the card "Approve once" only. Hidden characters keep their ⟦U+…⟧ chips; every other non-ASCII character is shown as
// itself inside a mark segment (`{ text, mark: true, codePoints, lookShell, lookLetter }`) that the card draws as a
// distinct, isolated chip carrying its code points (title and VoiceOver label). The look-alike table only adds an
// explanation (which marked characters look like ASCII letters or shell punctuation); it is no longer the gate.
// `describeCommand` (commands) and `revealSegments(text, { strict: true })` (an edit's path, diff lines, the request's
// description) apply it. Because every non-ASCII character sits in its own isolated mark, right-to-left letters can't
// reorder the ASCII around them (the card draws the box left to right).
//
// Security round 6 (sec-fix6): Hermes rewrites an approval's command and description before Capiz sees them: secrets
// become `[REDACTED PRIVATE KEY]`, `***` or `abcdef...wxyz` (and its rules can take shell code with them: rck5-1), and
// hidden characters become ASCII escape text such as `\u202e` (rck5-2). `describeCommand` and `revealSegments(text,
// { hermes: true })` flag and count that text (`redactions`, `escapes`); any of it makes the card "Approve once" at most.
//
// Security round 7 (sec-fix7, rck6-1): Hermes can also delete a secret value WITH its quotes and line breaks and leave no
// marker at all (mask_secret returns "" for a value made only of control characters), so the command shown can have a
// different structure from the one that runs. `findHermesSites` finds every place where that may have happened (secret
// flags, `docker login -p`, Azure keys, empty secret values, Authorization headers without a visible reference);
// `describeCommand` and `revealSegments(text, { hermes: true })` count them (`sites`) and put a chip at each one; any of
// them makes the card "Approve once" at most.

import { LETTER_LOOKALIKES, SHELL_LOOKALIKES } from './unicode-lookalikes.mjs';

const PROPERTY_CLASS = '\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Cs}\\p{Zl}\\p{Zp}\\p{Zs}\\p{Default_Ignorable_Code_Point}\\p{Bidi_Control}';
/** Assigned code points that are ordinary symbols or letters to Unicode but draw nothing in the card's font (U+2800
 *  BRAILLE PATTERN BLANK, U+1D159 MUSICAL SYMBOL NULL NOTEHEAD, U+FFFC OBJECT REPLACEMENT CHARACTER, U+16910 BAMUM
 *  LETTER PHASE-D NGKEURI). Mirrored in `UnicodeSafety.extraBlanks` (SecurityRules.swift). */
export const GLYPHLESS_CODE_POINTS = Object.freeze([0x2800, 0x1D159, 0xFFFC, 0x16910]);
const EXTRA_BLANK_CLASS = '\\u2800\\u{1D159}\\uFFFC\\u{16910}';
// Fallback without property escapes: anything but tab, line feed and printable ASCII.
const FALLBACK_SUSPICIOUS = /^[^\t\n\x20-\x7E]$/u;
const FALLBACK_TO_SPACE = /^[\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]$/u;

/**
 * Builds the character classes with `RegExpImpl` (the global RegExp; tests pass one that rejects property escapes to
 * check the fail-closed fallback). Each test takes one code point as a string (a lone surrogate is one code point).
 */
export function compileClasses(RegExpImpl = RegExp) {
  try {
    return Object.freeze({
      propertyEscapes: true,
      suspicious: new RegExpImpl(`^(?![\\t\\n ])[${PROPERTY_CLASS}${EXTRA_BLANK_CLASS}]$`, 'u'),
      // Suspicious characters that look like a space or a line break (titles turn them into one plain space).
      toSpace: new RegExpImpl('^(?! )[\\p{Zs}\\p{Zl}\\p{Zp}]$', 'u'),
      // Whitespace of any kind but a line feed, and characters that draw nothing: what counts as padding in a run.
      blank: new RegExpImpl(`^(?!\\n)[\\s\\p{Zs}\\p{Zl}\\p{Zp}${EXTRA_BLANK_CLASS}]$`, 'u'),
      mark: new RegExpImpl('^\\p{M}$', 'u'),
      // Word characters (letters, digits, marks) and letters, for the look-alike rule.
      word: new RegExpImpl('^[\\p{L}\\p{N}\\p{M}]$', 'u'),
      letter: new RegExpImpl('^\\p{L}$', 'u'),
    });
  } catch {
    return Object.freeze({
      propertyEscapes: false,
      suspicious: FALLBACK_SUSPICIOUS,
      toSpace: FALLBACK_TO_SPACE,
      blank: /^(?!\n)[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\u2800\u{1D159}\uFFFC\u{16910}]$/u,
      mark: /^(?!)$/u,
      // Without property escapes every non-ASCII character is suspicious already: no look-alike step is needed.
      word: /^(?!)$/u,
      letter: /^(?!)$/u,
    });
  }
}

const CLASSES = compileClasses();
/** True when this engine classifies by Unicode property (false = the fail-closed fallback is in use). */
export const UNICODE_PROPERTY_CLASSES = CLASSES.propertyEscapes;

// Runs of marked characters: three or more of the same one become one marker with its length; a mixed run of eight or
// more becomes one summary marker (so mixed padding cannot turn into a wall of markers either).
const MIXED_RUN_MIN = 8;
// Combining marks this deep on one character are marked (Vietnamese, Devanagari or Tibetan text stays well below).
const MARK_STACK_MIN = 5;
// A run of blanks (any kind) of this many characters, or this many columns wide (a tab counts as TAB_WIDTH), is
// padding; so is a line whose blank runs of two or more characters add up to LINE_PADDING_MIN columns.
const LONG_WHITESPACE_MIN = 20;
const TAB_WIDTH = 8;
const LINE_PADDING_MIN = 40;

/** True when the code point (a number) is one an approval card marks. */
export function isSuspiciousCodePoint(codePoint, classes = CLASSES) {
  return classes.suspicious.test(String.fromCodePoint(codePoint));
}

function codePointName(char) {
  return `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
}

function markerName(char) {
  if (char === '\r') return 'CR';
  if (char === '\t') return 'TAB';
  if (char === '\n') return 'LF';
  return codePointName(char);
}

// Per character: true when it is marked. Stacked combining marks count once there are MARK_STACK_MIN in a row.
// `extra` (optional Set of one-character strings): characters the caller found to draw nothing in the font it uses
// (sec-fix4, rck3-1: the approval card's run-time ink check); they are marked and count as blank in padding runs.
function flagsFor(chars, classes = CLASSES, extra = null) {
  const flags = chars.map((char) => classes.suspicious.test(char) || Boolean(extra?.has(char)));
  for (let i = 0; i < chars.length;) {
    if (flags[i] || !classes.mark.test(chars[i])) { i += 1; continue; }
    let j = i;
    while (j < chars.length && !flags[j] && classes.mark.test(chars[j])) j += 1;
    if (j - i >= MARK_STACK_MIN) for (let k = i; k < j; k += 1) flags[k] = true;
    i = j;
  }
  return flags;
}

// ---- Look-alikes (sec-fix4, rck3-3) ----------------------------------------------------------------------------------
// Visible characters that are not what they look like. Two kinds, from the generated table (Unicode's confusables
// data, compatibility forms and a few curated ones: unicode-lookalikes.mjs):
//   1 = shell punctuation look-alike, marked wherever it stands (U+02BC ʼ is not a quote to the shell, U+FF03 ＃ does not
//       start a comment, U+037E ; is not a separator);
//   2 = a letter or digit of another script (or a fancy Latin form) that looks like a Latin letter or digit, marked
//       when it sits in a word that also has ASCII letters or digits (`githubuserc\u043Entent`), or when every letter
//       of its word is such a look-alike and the token around it has ASCII letters (`\u0441\u043E\u0441\u0430.com`).
// Plain words in one script (Greek, Cyrillic, CJK, accents) are left alone.
const LOOK_SHELL = 1;
const LOOK_LETTER = 2;
const shellLookalikeRanges = SHELL_LOOKALIKES.map(([first, last]) => [first, last]);
// Printable ASCII, tab and line feed: the only characters an approval card draws unmarked (sec-fix5, strict rule).
const isStrictPlain = (char) => char === '\t' || char === '\n' || (char >= ' ' && char <= '~');
/** True when the code point is printable ASCII (U+0020-U+007E). Everything else is marked in an approval card. */
export function isPrintableAscii(codePoint) {
  return codePoint >= 0x20 && codePoint <= 0x7E;
}
/** Number of characters outside printable ASCII, tab and line feed (what the strict rule marks). */
export function countNonAscii(text = '') {
  let count = 0;
  for (const char of String(text ?? '')) if (!isStrictPlain(char)) count += 1;
  return count;
}
const ASCII_ALNUM = /^[A-Za-z0-9]$/;
const ASCII_LETTER = /^[A-Za-z]$/;

function inRanges(codePoint, ranges) {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (codePoint < ranges[mid][0]) high = mid - 1;
    else if (codePoint > ranges[mid][1]) low = mid + 1;
    else return mid;
  }
  return -1;
}

/** The ASCII shell character a code point looks like ('' when it is not a shell look-alike). */
export function shellLookalikeOf(codePoint) {
  const at = inRanges(codePoint, shellLookalikeRanges);
  return at < 0 ? '' : SHELL_LOOKALIKES[at][2];
}

/** True when the code point is a letter or digit that looks like a Latin letter or digit (but is not ASCII). */
export function isLetterLookalike(codePoint) {
  return inRanges(codePoint, LETTER_LOOKALIKES) >= 0;
}

// Per character: 0, LOOK_SHELL or LOOK_LETTER (characters already marked as suspicious are never look-alikes).
function lookalikeKinds(chars, flags, classes = CLASSES) {
  const kinds = new Array(chars.length).fill(0);
  if (!classes.propertyEscapes) return kinds;
  const codePoint = (char) => char.codePointAt(0);
  for (let i = 0; i < chars.length; i += 1) {
    if (!flags[i] && chars[i] > '\x7F' && shellLookalikeOf(codePoint(chars[i]))) kinds[i] = LOOK_SHELL;
  }
  // Tokens: split at blanks and marked characters; does each hold an ASCII letter? sec-fix5 (rck4-2): quotes no longer
  // end a token, so a look-alike word that is quoted or held in a variable (`https://"\u0430\u0440\u0440\u04CF\u0435".com`,
  // `H='\u0430\u0440\u0440\u04CF\u0435'; … $H.com`) is judged with the ASCII letters around it, like an unquoted one.
  const tokenOf = new Array(chars.length).fill(-1);
  const tokenHasAscii = [];
  let token = -1;
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    if (flags[i] || isAsciiBlank(char) || classes.blank.test(char)) { token = -1; continue; }
    if (token < 0) { token = tokenHasAscii.length; tokenHasAscii.push(false); }
    tokenOf[i] = token;
    if (ASCII_LETTER.test(char)) tokenHasAscii[token] = true;
  }
  // Words: runs of letters, digits and marks.
  for (let i = 0; i < chars.length;) {
    if (flags[i] || kinds[i] || !classes.word.test(chars[i])) { i += 1; continue; }
    let j = i;
    while (j < chars.length && !flags[j] && !kinds[j] && classes.word.test(chars[j])) j += 1;
    let ascii = false;
    let other = false;
    const look = [];
    for (let k = i; k < j; k += 1) {
      const char = chars[k];
      if (ASCII_ALNUM.test(char)) ascii = true;
      else if (isLetterLookalike(codePoint(char))) look.push(k);
      else if (classes.letter.test(char)) other = true;
    }
    if (look.length && (ascii || (!other && tokenHasAscii[tokenOf[i]]))) for (const k of look) kinds[k] = LOOK_LETTER;
    i = j;
  }
  return kinds;
}

// sec-fix5 (strict rule): writes chars[i..j) (no suspicious character among them) as plain text for printable ASCII and
// as mark segments for every other character. A combining mark right after an ASCII character takes that character into
// its mark (so "e" + U+0301 is drawn as one marked é instead of a mark on a dotted circle); only the combining mark counts.
// Returns how many characters went into marks.
function emitStrict(chars, i, j, out) {
  let marked = 0;
  let k = i;
  while (k < j) {
    let m = k;
    while (m < j && isStrictPlain(chars[m])) m += 1;
    if (m === j) { out.text(chars.slice(k, m).join('')); break; }
    let start = m;
    // A combining mark after an ASCII character (not a blank) carries that character into the mark.
    if (m > k && CLASSES.mark.test(chars[m]) && /^[!-~]$/.test(chars[m - 1])) start = m - 1;
    out.text(chars.slice(k, start).join(''));
    let e = m;
    while (e < j && !isStrictPlain(chars[e])) e += 1;
    const run = chars.slice(start, e);
    const own = chars.slice(m, e);
    marked += own.length;
    let lookShell = 0;
    let lookLetter = 0;
    const shellTargets = [];
    for (const char of own) {
      const codePoint = char.codePointAt(0);
      const target = shellLookalikeOf(codePoint);
      if (target) { lookShell += 1; if (!shellTargets.includes(target)) shellTargets.push(target); }
      else if (isLetterLookalike(codePoint)) lookLetter += 1;
    }
    out.mark(run.join(''), { codePoints: own.map(codePointName), lookShell, lookLetter, shellTargets });
    k = e;
  }
  return marked;
}

// Writes chars[i..j) (no suspicious character among them) as text, with look-alike runs as chips such as ⟦ʼ U+02BC⟧ or
// ⟦соса U+0441 U+043E U+0430⟧ (combining marks that follow stay inside the chip). Returns the counts per kind. With
// `strict` (approval cards, sec-fix5) every other character outside printable ASCII becomes a mark segment.
function emitWithLookalikes(chars, kinds, i, j, out, classes = CLASSES, strict = false) {
  const counts = { shell: 0, letter: 0, marked: 0 };
  let k = i;
  while (k < j) {
    if (!kinds[k]) {
      let m = k;
      while (m < j && !kinds[m]) m += 1;
      if (strict) counts.marked += emitStrict(chars, k, m, out);
      else out.text(chars.slice(k, m).join(''));
      k = m;
      continue;
    }
    let m = k;
    while (m < j && (kinds[m] || (classes.mark.test(chars[m]) && m > k))) {
      if (kinds[m] === LOOK_SHELL) counts.shell += 1; else if (kinds[m] === LOOK_LETTER) counts.letter += 1;
      m += 1;
    }
    const run = chars.slice(k, m);
    const names = [...new Set(run.filter((char) => !classes.mark.test(char)))].map(codePointName);
    out.chip(`⟦${run.join('')} ${names.slice(0, 4).join(' ')}${names.length > 4 ? ' …' : ''}⟧`);
    k = m;
  }
  return counts;
}

/** Look-alike counts for a text (every line), as the approval card counts them. */
export function countLookalikes(text = '') {
  const counts = { shell: 0, letter: 0 };
  for (const line of String(text ?? '').split('\n')) {
    const chars = Array.from(line);
    for (const kind of lookalikeKinds(chars, flagsFor(chars))) {
      if (kind === LOOK_SHELL) counts.shell += 1; else if (kind === LOOK_LETTER) counts.letter += 1;
    }
  }
  return counts;
}

function runChips(chars) {
  const distinct = [...new Set(chars)];
  if (distinct.length > 1 && chars.length >= MIXED_RUN_MIN) {
    const names = distinct.slice(0, 4).map(markerName).join(' ');
    return [`⟦${chars.length} hidden: ${names}${distinct.length > 4 ? ' …' : ''}⟧`];
  }
  const chips = [];
  for (let i = 0; i < chars.length;) {
    let j = i + 1;
    while (j < chars.length && chars[j] === chars[i]) j += 1;
    const length = j - i;
    const name = markerName(chars[i]);
    if (length >= 3) chips.push(`⟦${name} ×${length}⟧`);
    else for (let k = 0; k < length; k += 1) chips.push(`⟦${name}⟧`);
    i = j;
  }
  return chips;
}

// Display segments: `{ text, chip }`; chip segments are markers Capiz wrote (drawn as chips by the approval card),
// never text from the source, so a literal "⟦…⟧" in a command stays plain text.
// sec-fix5 (strict rule): mark segments `{ text, chip: false, mark: true, codePoints, lookShell, lookLetter, shellTargets }`
// hold source characters outside printable ASCII, shown as themselves inside a marked, isolated chip.
class Segments {
  constructor() { this.list = []; }
  text(value) {
    if (!value) return;
    const last = this.list[this.list.length - 1];
    if (last && !last.chip && !last.mark) last.text += value;
    else this.list.push({ text: value, chip: false });
  }
  chip(value) { this.list.push({ text: value, chip: true }); }
  mark(value, info) {
    if (!value) return;
    this.list.push({ text: value, chip: false, mark: true, codePoints: info.codePoints, lookShell: info.lookShell, lookLetter: info.lookLetter, shellTargets: info.shellTargets });
  }
  append(other) {
    for (const segment of other.list) {
      if (segment.chip) this.chip(segment.text);
      else if (segment.mark) this.list.push({ ...segment });
      else this.text(segment.text);
    }
  }
  get hasChips() { return this.list.some((segment) => segment.chip); }
  get hasMarks() { return this.list.some((segment) => segment.mark); }
  toString() { return this.list.map((segment) => segment.text).join(''); }
}

// ---- Hermes' own display markers (sec-fix6, rck5-1 / rck5-2) -------------------------------------------------------
// Capiz never gets the command an agent will run, only Hermes' display copy of it: Hermes 1.0.7 passes every approval
// command and description through `redact_approval_display(force=True)` (gateway/run.py `_redact_approval_command`,
// used by gateway/session_pending_controls.py and api_server.py `_approval_request_event`), which
//  - replaces secrets: `[REDACTED PRIVATE KEY]`, `***`, a shortened value `abcdef...wxyz` (6 + "..." + 4),
//    `«redacted:…»`, `«redacted-secret»`, `«redacted-vault-secret»`. Its rules can take shell code with the secret: a
//    PEM rule takes everything between "-----BEGIN … PRIVATE KEY-----" and "-----END", `;`, `|` and line breaks
//    included; a `--token=` value runs to the next space even through `;curl${IFS}…|sh;`. The command that runs can then
//    be longer, and do more, than the one shown;
//  - writes every hidden character (control, format, private-use, unassigned, line/paragraph separator, blank glyphs)
//    as ASCII escape text: `\u202e`, `\x1b`, `\U000e0041`, `\r` (Python's unicode_escape), so the card's chips and the
//    strict rule never see the character itself.
// Capiz can't tell what such text stood for, so every occurrence counts as possibly hidden content: it is drawn as a
// flagged segment (`{ text, chip: false, flag: 'redacted' | 'escape', codePoint }`), counted (`redactions`,
// `escapes`), and any of them makes the card "Approve once" at most. The same text typed by the agent itself ("...",
// "***", a literal `\x1b`) looks identical and is treated the same: the cost is a warning and no "This chat"/"Always".
// Only Hermes-rewritten fields use this (the command and the description); an edit's path and diff arrive raw.
const ci = (word) => [...word].map((char) => `[${char.toUpperCase()}${char.toLowerCase()}]`).join('');
const REDACTION_SOURCE = `\\[${ci('redacted')}[^\\]\\n]{0,40}\\]?|«${ci('redacted')}|\\*{3,}|\\.{3,}`;
const ESCAPE_SOURCE = '\\\\U[0-9A-Fa-f]{8}|\\\\u[0-9A-Fa-f]{4}|\\\\x[0-9A-Fa-f]{2}|\\\\r';
const REDACTION_RE = new RegExp(REDACTION_SOURCE, 'gu');
const ESCAPE_RE = new RegExp(ESCAPE_SOURCE, 'gu');
const HERMES_MARKER_RE = new RegExp(`(${REDACTION_SOURCE})|(${ESCAPE_SOURCE})`, 'gu');

/** The code point a Hermes escape stands for ('U+202E' for `\u202e`, 'U+000D' for `\r`). */
function escapeCodePoint(text) {
  if (text === '\\r') return 'U+000D';
  const value = Number.parseInt(text.slice(2), 16);
  return Number.isFinite(value) ? `U+${value.toString(16).toUpperCase().padStart(4, '0')}` : '';
}

/** sec-fix6: how many places in a Hermes-rewritten text may hide content: secret markers and hidden-character escapes. */
export function countHermesMarkers(text = '') {
  const raw = String(text ?? '');
  return { redactions: (raw.match(REDACTION_RE) || []).length, escapes: (raw.match(ESCAPE_RE) || []).length };
}

/** sec-fix6: splits the plain-text segments of `list` at Hermes' markers; chips and marks stay as they are. */
function flagHermesMarkers(list) {
  const out = [];
  for (const segment of list) {
    if (segment.chip || segment.mark || segment.flag) { out.push(segment); continue; }
    const { text } = segment;
    let last = 0;
    for (const match of text.matchAll(HERMES_MARKER_RE)) {
      if (match.index > last) out.push({ text: text.slice(last, match.index), chip: false });
      if (match[1] !== undefined) out.push({ text: match[0], chip: false, flag: 'redacted' });
      else out.push({ text: match[0], chip: false, flag: 'escape', codePoint: escapeCodePoint(match[0]) });
      last = match.index + match[0].length;
    }
    if (last === 0) out.push(segment);
    else if (last < text.length) out.push({ text: text.slice(last), chip: false });
  }
  return out;
}

// ---- Places where Hermes may have deleted text without a marker (sec-fix7, rck6-1) ---------------------------------
// Reported to Hermes: https://github.com/NousResearch/hermes-agent/issues/176912 (the same in 1.0.7, 1.1.1 and its main
// branch on 2026-12-26). mask_secret (agent/redact.py) strips display-control characters (\x00-\x1f, \x7f, \x80-\x9f,
// U+200B-U+200F, U+202A-U+202E, U+2060-U+2064) from a secret value and returns "" when nothing is left, and
// _mask_flag_value then puts that in place of the whole value, its quotes included. A value made only of such characters
// therefore vanishes without a marker. After a secret flag and after `docker|podman|nerdctl login -p` a line break in
// quotes counts as such a value, so two commands can be shown as one:
//   ls -la # see --token "<LF>"/bin/echo" second   (two commands)
// is shown as
//   ls -la # see --token /bin/echo" second         (one line).
// The rules for quoted argv items and for Azure keys take no white space into a value, so there only invisible
// characters that are no white space (U+200B, for one) vanish, and no line break does.
// The other rules keep the quotes but can still leave an empty value where control characters (a line break inside
// quotes the shell sees as closed, for one) were: `"api_key": ""`, `KEY=`, `Authorization: Bearer `. Capiz never gets
// the original, so every place where Hermes may have done this is a site: every secret-flag name exactly as Hermes
// matches it (the _CLI_SECRET_FLAG_NAMES alternation with its boundary rules; quoted argv items), every `-p` after
// `docker|podman|nerdctl login`, every Azure AccountKey/SharedAccessKey/SharedAccessSignature key, every secret-named
// key with an empty value after `=` or `:` (bare, quoted or escaped-quoted), every cookie assignment whose bare value is
// gone, and every Authorization header whose visible value is not a reference or one of Hermes' markers (Hermes masks
// every literal one). Checked against Hermes' own functions run on 26,020 crafted commands plus three 8,000-case
// hold-out fuzz sets (sandboxed, tests/security/sec-fix7/): every rewrite Hermes made without a marker has a site within
// four characters of where it deleted text. The card draws a chip at each site and offers "Approve once" at most.
// Matching runs on a folded copy: ASCII A-Z lowercased and the four non-ASCII letters Python's IGNORECASE also matches
// for ASCII letters (U+0130, U+0131 -> i; U+017F -> s; U+212A -> k), one UTF-16 unit each, so indices are shared.
// Whitespace is an explicit class and the end of text is (?![\s\S]), so the native mirror (HermesSites in
// SecurityRules.swift, NSRegularExpression) gives the same answer; every key is captured atomically ((?=(…))\1) and
// every scan is bounded, so a 100,000-character command stays linear.
const SITE_FOLD = { '\u0130': 'i', '\u0131': 'i', '\u017f': 's', '\u212a': 'k' };
/** sec-fix7: the folded copy the site rules read (same length as `text`). */
export function foldForSites(text = '') {
  return String(text ?? '').replace(/[A-Z\u0130\u0131\u017f\u212a]/g, (char) => SITE_FOLD[char] || char.toLowerCase());
}
const SITE_WS = '\\t\\n\\x0b\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
const SITE_END = '(?![\\s\\S])';
const SITE_NAMES = '(?:password|passwd|passphrase|pass|token|api[-_]?key|apikey|client[-_]?secret|access[-_]?key'
  + '|account[-_]?key|auth[-_]?token|session[-_]?token|secret|bearer|credential)s?';
const SITE_KEY = '[a-z0-9_.\\-]';
const SITE_TERM = `[${SITE_WS};&|)\\]},<>\`]`;
// A printable ASCII character that can stand in a token (no space, no quote): what Hermes' `abcdef...wxyz` mask is made
// of. ASCII only, so a bounded count means the same in JS (UTF-16 units) and ICU (code points).
const SITE_TOKEN = '[\\x21\\x23-\\x26\\x28-\\x5f\\x61-\\x7e]';
/** The words that make a key secret-named for the empty-value rules (a superset of every key word Hermes masks for). */
export const SITE_KEY_WORDS = /key|pass|pw|token|secret|cred|auth|bearer|cookie|session|sig/;
// Each rule: kind, regex (global, on the folded text), whether group `key` must hold a secret word, how to find the
// position of the (deleted) value after the match.
const SITE_RULES = Object.freeze([
  // A secret flag (_CLI_SECRET_FLAG_RE), whatever follows it (but a quote: that is the argv form below).
  { kind: 'flag', re: new RegExp(`(?:(?<![a-z0-9_-])--|(?<![a-z0-9_)}\\]-])-)${SITE_NAMES}(?![a-z0-9_"'-])`, 'g'), tail: 'flag' },
  // The same flag as a quoted argv item (_CLI_SECRET_ARGV_RE).
  { kind: 'argv', re: new RegExp(`(["'])--?${SITE_NAMES}\\1`, 'g'), tail: 'comma' },
  // Azure connection-string keys (_CONNSTR_SECRET_KEY_RE).
  { kind: 'azure', re: /(?<![a-z0-9_])(?:accountkey|sharedaccesskey|sharedaccesssignature)(?=[ \t]*=)/g, tail: 'equals' },
  // A secret-named key with nothing after '=' (ENV, dotted / anchored / spaced config, connection strings).
  { kind: 'empty', key: 1, re: new RegExp(`(?<!${SITE_KEY})(?=(${SITE_KEY}+))\\1[ \\t]*=(?=${SITE_END}|${SITE_TERM}|(["'])\\2|(?=(\\\\+))\\3(["'])\\3\\4|["'](?:${SITE_END}|${SITE_TERM}))`, 'g'), tail: 'quote' },
  // A secret-named key with nothing after ':' (JSON, header JSON, YAML, headers): quoted, escaped-quoted (any depth),
  // bare. Backslash runs are taken whole and only from their start, so a long run stays linear.
  { kind: 'empty', key: 2, re: new RegExp(`(["'])(?=(${SITE_KEY}+))\\2\\1[ \\t]*:(?=([ \\t]*))\\3(?=${SITE_END}|[\\r\\n;&|)\\]},]|(["'])\\4|(?=(\\\\+))\\5(["'])\\5\\6|["'](?:${SITE_END}|[${SITE_WS};&|)\\]},]))`, 'g'), tail: 'quote' },
  { kind: 'empty', key: 3, re: new RegExp(`(?<!\\\\)(?=(\\\\+))\\1(["'])(?=(${SITE_KEY}+))\\3\\1\\2[ \\t]*:(?=([ \\t]*))\\4(?=${SITE_END}|[\\r\\n;&|)\\]},]|\\1\\2\\1\\2|\\1\\2(?:${SITE_END}|[${SITE_WS};&|)\\]},]))`, 'g'), tail: 'quote' },
  { kind: 'empty', key: 1, re: new RegExp(`(?<!${SITE_KEY})(?=(${SITE_KEY}+))\\1[ \\t]*:(?=([ \\t]*))\\2(?=${SITE_END}|[\\r\\n;&|)\\]},]|(["'])\\3|(?=(\\\\+))\\4(["'])\\4\\5|["'](?:${SITE_END}|[${SITE_WS};&|)\\]},]))`, 'g'), tail: 'quote' },
  // An Authorization header (redact_headers.py _AUTH_HEADER_RE masks every literal value after an optional scheme word):
  // only a reference ($TOKEN, ${X}, $(…), {{ … }}, <token>, %X%) or one of Hermes' markers may stand there.
  { kind: 'auth', re: new RegExp(`(?:proxy-)?authorization[ \\t]*:(?![ \\t]*(?:\`?[a-z][a-z0-9_.+-]{0,63}[ \\t]+)?(?:\\$[a-z_{(]|\\*{3}|\\u00ab|\\[redacted|<[a-z]|\\{\\{|%[a-z_(]|(?:process|import\\.meta)\\.env\\.|${SITE_TOKEN}{0,64}\\.\\.\\.))`, 'g'), tail: 'auth' },
  // A cookie assignment (redact_headers.py _COOKIE_ASSIGN_RE) whose bare value is gone.
  { kind: 'empty', re: new RegExp(`(?<![a-z0-9_?&])(?:[a-z0-9]+_)*cookie[${SITE_WS}]*=(?!=)[${SITE_WS}]*(?=${SITE_END}|[${SITE_WS}"'\`\\\\;,&|<>()])`, 'g'), tail: 'none' },
]);
// Every -p after `docker|podman|nerdctl login` up to a line break, ; | or & (_CLI_LOGIN_P_RE), and its argv form.
const SITE_LOGIN_SPAN = new RegExp(`(?<![a-z0-9_])(?:docker|podman|nerdctl)[${SITE_WS}]+login(?![a-z0-9_])[^\\n;|&]*`, 'g');
const SITE_LOGIN_P = new RegExp(`(?<=[${SITE_WS}])-p`, 'g');
const SITE_ARGV_LOGIN_SPAN = new RegExp(`(["'])(?:docker|podman|nerdctl)\\1[${SITE_WS}]*,[${SITE_WS}]*\\1login\\1[^\\n\\])]*`, 'g');
// A site right before one of Hermes' own markers (after an opening quote, perhaps escaped) is already flagged (sec-fix6):
// no second chip there.
const SITE_BEFORE_MARKER = new RegExp(`^(?:\\\\*["'])?(?:\\*{3}|\\[redacted|\\u00abredacted|${SITE_TOKEN}{0,64}\\.\\.\\.)`);

function skipBlanks(folded, at) {
  let i = at;
  while (folded[i] === ' ' || folded[i] === '\t') i += 1;
  return i;
}

/** Where the value after a site's match would have been. */
function siteValueAt(folded, end, tail) {
  let at = end;
  if (tail === 'flag' || tail === 'equals' || tail === 'comma') {
    // A flag's value starts right after its '=' (Hermes' separator is `\s*=` or `\s+`); an Azure key's and an argv
    // item's may follow blanks.
    at = skipBlanks(folded, at);
    const sep = tail === 'comma' ? ',' : '=';
    if (folded[at] === sep) at = tail === 'flag' ? at + 1 : skipBlanks(folded, at + 1);
  } else if (tail === 'auth') {
    at = skipBlanks(folded, at);
    let j = at;
    if (folded[j] === '`') j += 1;
    if (folded[j] >= 'a' && folded[j] <= 'z') {
      let k = j + 1;
      while (k - j < 64 && /[a-z0-9_.+-]/.test(folded[k] || '')) k += 1;
      if (folded[k] === ' ' || folded[k] === '\t') at = skipBlanks(folded, k);
    }
  } else if (tail === 'quote') {
    // Between the quotes of an empty pair or after an opening quote; else right after the separator.
    let j = skipBlanks(folded, at);
    while (folded[j] === '\\') j += 1;
    if (folded[j] === '"' || folded[j] === "'") at = j + 1;
  }
  return at;
}

/** sec-fix7 (rck6-1): every place in a Hermes-rewritten text (an approval's command or description) where Hermes may
 *  have deleted text without leaving a marker: `[{ at, kind, key }]`, sorted, at most one per position (within two
 *  characters). `at` is where the deleted value would have been; `kind` is 'flag', 'argv', 'login', 'azure', 'empty' or
 *  'auth'; `key` is the matched text (for the chip's label). */
export function findHermesSites(text = '') {
  const raw = String(text ?? '');
  const folded = foldForSites(raw);
  const sites = new Map();
  const add = (at, kind, key) => {
    for (let d = -2; d <= 2; d += 1) if (sites.has(at + d)) return;
    if (SITE_BEFORE_MARKER.test(folded.slice(at, at + 80))) return;
    sites.set(at, { at, kind, key });
  };
  for (const rule of SITE_RULES) {
    rule.re.lastIndex = 0;
    for (const match of folded.matchAll(rule.re)) {
      if (rule.key && !SITE_KEY_WORDS.test(match[rule.key])) continue;
      const end = match.index + match[0].length;
      add(siteValueAt(folded, end, rule.tail), rule.kind, raw.slice(match.index, end).trim().slice(0, 60));
    }
  }
  for (const span of folded.matchAll(SITE_LOGIN_SPAN)) {
    for (const p of span[0].matchAll(SITE_LOGIN_P)) add(skipBlanks(folded, span.index + p.index + 2), 'login', '-p');
  }
  for (const span of folded.matchAll(SITE_ARGV_LOGIN_SPAN)) {
    const quoted = `${span[1]}-p${span[1]}`;
    for (let i = span[0].indexOf(quoted); i >= 0; i = span[0].indexOf(quoted, i + quoted.length)) {
      add(siteValueAt(folded, span.index + i + quoted.length, 'comma'), 'argv', quoted);
    }
  }
  return [...sites.values()].sort((a, b) => a.at - b.at);
}

/** sec-fix7: the site rules as data (kind, regex source, key group, tail), for the native mirror's parity test
 *  (HermesSites in SecurityRules.swift must use the same sources). */
export const HERMES_SITE_PATTERNS = Object.freeze({
  rules: SITE_RULES.map((rule) => Object.freeze({ kind: rule.kind, source: rule.re.source, key: rule.key || 0, tail: rule.tail })),
  loginSpan: SITE_LOGIN_SPAN.source,
  loginP: SITE_LOGIN_P.source,
  argvLoginSpan: SITE_ARGV_LOGIN_SPAN.source,
  beforeMarker: SITE_BEFORE_MARKER.source,
  keyWords: SITE_KEY_WORDS.source,
});

/** sec-fix7: how many such places a Hermes-rewritten text has. */
export function countHermesSites(text = '') {
  return findHermesSites(text).length;
}

/** The text of a site chip (the card draws its own translated text; this is what `display`-style joins see). */
export const SITE_CHIP_TEXT = '⟦Hermes may have hidden text here⟧';

/** sec-fix7: inserts a site chip `{ text, chip: true, site: kind, key }` into the plain-text segments of `list` at every
 *  site found in them (chips, marks and flags stay as they are). */
function chipHermesSites(list) {
  const out = [];
  list.forEach((segment, index) => {
    if (segment.chip || segment.mark || segment.flag) { out.push(segment); return; }
    // A site at the very end of this piece right before one of Hermes' secret markers is already flagged there.
    const beforeMarker = list[index + 1]?.flag === 'redacted';
    const sites = findHermesSites(segment.text)
      .filter((site) => !(beforeMarker && /^(?:\\*["'])?$/.test(segment.text.slice(site.at))));
    if (!sites.length) { out.push(segment); return; }
    let last = 0;
    for (const site of sites) {
      if (site.at > last) out.push({ text: segment.text.slice(last, site.at), chip: false });
      out.push({ text: SITE_CHIP_TEXT, chip: true, site: site.kind, key: site.key });
      last = site.at;
    }
    if (last < segment.text.length) out.push({ text: segment.text.slice(last), chip: false });
  });
  return out;
}

function revealInto(chars, flags, out, strict = false) {
  let count = 0;
  for (let i = 0; i < chars.length;) {
    let j = i;
    if (!flags[i]) {
      while (j < chars.length && !flags[j]) j += 1;
      if (strict) emitStrict(chars, i, j, out);
      else out.text(chars.slice(i, j).join(''));
    } else {
      while (j < chars.length && flags[j]) j += 1;
      count += j - i;
      for (const chip of runChips(chars.slice(i, j))) out.chip(chip);
    }
    i = j;
  }
  return count;
}

/**
 * Replaces suspicious characters with visible ⟦U+XXXX⟧ markers (a run of the same character becomes one marker with
 * its length, ⟦U+3000 ×500⟧; a long mixed run one summary, ⟦500 hidden: U+2000 …⟧). `count` is the number of
 * characters marked.
 */
export function revealInvisibles(text = '') {
  const { text: value, count } = revealSegments(text);
  return { text: value, count };
}

/** `revealInvisibles` plus `segments`: the same text split into plain text and markers (`{ text, chip }`), for
 *  surfaces that draw the markers as chips (approval cards, diff lines). `options.blank`: characters the caller found to
 *  draw nothing in its font (marked too).
 *  sec-fix5 (strict rule) `options.strict`: every other character outside printable ASCII becomes a mark segment, and the
 *  result also says how many characters are outside printable ASCII (`nonAscii`), how many of the visible ones are on the
 *  look-alike table (`lookalikeShell`, `lookalikeLetters`). `options.oneLine`: tab, line feed and carriage return are
 *  hidden characters too (⟦TAB⟧, ⟦LF⟧), for a field that is one line (an edit's file path).
 *  sec-fix6 `options.hermes`: the text is Hermes' display copy (an approval's description): Hermes' secret markers and
 *  hidden-character escapes become flag segments and are counted (`redactions`, `escapes`; see `countHermesMarkers`). */
export function revealSegments(text = '', options = {}) {
  const raw = String(text ?? '');
  const chars = Array.from(raw);
  const out = new Segments();
  const flags = flagsFor(chars, CLASSES, options?.blank || null);
  if (options?.oneLine) for (let i = 0; i < chars.length; i += 1) if (chars[i] === '\t' || chars[i] === '\n') flags[i] = true;
  const strict = Boolean(options?.strict);
  const count = revealInto(chars, flags, out, strict);
  const result = { text: out.toString(), count, segments: out.list };
  if (strict) {
    const listed = listedLookalikes(chars, flags);
    result.nonAscii = countNonAscii(raw) + (options?.oneLine ? chars.filter((char) => char === '\t' || char === '\n').length : 0);
    result.lookalikeShell = listed.shell;
    result.lookalikeLetters = listed.letter;
  }
  // sec-fix6 (rck5-1, rck5-2): a field Hermes rewrote for display (an approval's description): its secret markers and
  // hidden-character escapes are flagged and counted (`redactions`, `escapes`).
  if (options?.hermes) {
    Object.assign(result, countHermesMarkers(raw));
    // sec-fix7 (rck6-1): and every place where Hermes may have deleted text without a marker (`sites`, chips).
    result.segments = chipHermesSites(flagHermesMarkers(result.segments));
    result.sites = Math.max(findHermesSites(raw).length, result.segments.filter((segment) => segment.site).length);
  }
  return result;
}

// sec-fix5: visible (not hidden) characters outside ASCII that are on the look-alike table, wherever they stand (for
// the card's explanation; the strict rule marks them all anyway).
function listedLookalikes(chars, flags) {
  const counts = { shell: 0, letter: 0 };
  chars.forEach((char, index) => {
    if (flags[index] || isStrictPlain(char)) return;
    const codePoint = char.codePointAt(0);
    if (shellLookalikeOf(codePoint)) counts.shell += 1;
    else if (isLetterLookalike(codePoint)) counts.letter += 1;
  });
  return counts;
}

/**
 * Distinct characters of a text that the card would show as ordinary text although they are outside printable ASCII
 * (at most `max`; `more` is true when there were more): what the approval card checks in its real font for ink
 * (sec-fix4, rck3-1).
 */
export function inkCheckCandidates(text = '', max = 2048) {
  const seen = new Set();
  let more = false;
  for (const char of String(text ?? '')) {
    if (char <= '\x7E' || seen.has(char) || CLASSES.suspicious.test(char)) continue;
    if (seen.size >= max) { more = true; break; }
    seen.add(char);
  }
  return { chars: [...seen], more };
}

/** Removes suspicious characters (for titles and names shown in lists); Unicode spaces and line or paragraph
 *  separators become plain spaces. Tab and line feed stay. */
export function stripInvisibles(text = '') {
  const chars = Array.from(String(text ?? ''));
  const flags = flagsFor(chars);
  let out = '';
  for (let i = 0; i < chars.length; i += 1) {
    if (!flags[i]) out += chars[i];
    else if (CLASSES.toSpace.test(chars[i])) out += ' ';
  }
  return out;
}

/** True when the text holds characters that `revealInvisibles` would mark. */
export function hasInvisibles(text = '') {
  return flagsFor(Array.from(String(text ?? ''))).some(Boolean);
}

/** Collapses runs of `min` or more blank lines into one visible marker line. */
export function collapseBlankRuns(text = '', min = 3) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  let blank = 0;
  const flush = () => {
    if (blank >= min) out.push(`⟦${blank} blank lines⟧`);
    else for (let i = 0; i < blank; i += 1) out.push('');
    blank = 0;
  };
  for (const line of lines) {
    if (line.trim() === '') { blank += 1; continue; }
    flush();
    out.push(line);
  }
  flush();
  return out.join('\n');
}

const isAsciiBlank = (char) => char === ' ' || char === '\t';

/**
 * One line of a command: plain text kept, suspicious characters marked, and runs of blanks and suspicious characters
 * that are padding (20+ characters, 20+ columns, any kind of whitespace, invisible characters in between) collapsed to
 * one marker. A line whose blank runs of two or more characters add up to LINE_PADDING_MIN columns is padded as a whole:
 * then every such run becomes a marker too (short runs between visible characters can push text out of view just as
 * well). Returns the counts the card needs.
 */
function scanLine(line, out, extra = null, strict = false) {
  const chars = Array.from(line);
  const flags = flagsFor(chars, CLASSES, extra);
  const kinds = lookalikeKinds(chars, flags);
  const isBlank = (char, flagged) => isAsciiBlank(char) || (flagged && (CLASSES.blank.test(char) || Boolean(extra?.has(char))));
  const pieces = [];
  let hidden = 0;
  let padWidth = 0;
  for (let i = 0; i < chars.length;) {
    let j = i;
    if (!flags[i] && !isAsciiBlank(chars[i])) {
      while (j < chars.length && !flags[j] && !isAsciiBlank(chars[j])) j += 1;
      pieces.push({ start: i, end: j });
      i = j;
      continue;
    }
    while (j < chars.length && (flags[j] || isAsciiBlank(chars[j]))) j += 1;
    const run = chars.slice(i, j);
    const runFlags = flags.slice(i, j);
    hidden += runFlags.filter(Boolean).length;
    const blanks = run.filter((char, k) => isBlank(char, runFlags[k])).length;
    const width = run.reduce((sum, char) => sum + (char === '\t' ? TAB_WIDTH : 1), 0);
    const wide = blanks > 0 && (run.length >= 2 || run[0] === '\t');
    if (wide) padWidth += width;
    pieces.push({ run, runFlags, wide, long: blanks > 0 && (run.length >= LONG_WHITESPACE_MIN || width >= LONG_WHITESPACE_MIN) });
    i = j;
  }
  const padded = padWidth >= LINE_PADDING_MIN;
  let long = padded;
  let unusual = 0;
  let lookShell = 0;
  let lookLetter = 0;
  let marked = 0;
  for (const piece of pieces) {
    if (piece.start !== undefined) {
      const counts = emitWithLookalikes(chars, kinds, piece.start, piece.end, out, CLASSES, strict);
      lookShell += counts.shell;
      lookLetter += counts.letter;
      marked += counts.marked;
      continue;
    }
    const { run, runFlags } = piece;
    if (piece.long) long = true;
    if (piece.long || (padded && piece.wide)) {
      unusual += run.filter((char) => !isAsciiBlank(char)).length;
      const odd = [...new Set(run.filter((char) => char !== ' '))];
      const names = odd.slice(0, 4).map(markerName).join(' ');
      // "spaces" when every character is whitespace of some kind (or draws nothing); "blank or hidden" when invisible
      // ones are mixed in.
      const allBlank = run.every((char, k) => isBlank(char, runFlags[k]));
      out.chip(`⟦${run.length} ${allBlank ? 'spaces' : 'blank or hidden'}${odd.length ? `: ${names}${odd.length > 4 ? ' …' : ''}` : ''}⟧`);
    } else {
      revealInto(run, runFlags, out);
    }
  }
  const listed = strict ? listedLookalikes(chars, flags) : { shell: 0, letter: 0 };
  return { hidden, long, unusual, lookShell, lookLetter, marked, listedShell: listed.shell, listedLetter: listed.letter };
}

/**
 * Security round 2 (rck-1), widened by sec-fix3 (rck2-1): a run of 20 or more blank characters on a line (spaces,
 * tabs, Unicode spaces, mixed, with invisible characters in between), or one 20 columns wide, becomes one visible marker:
 * ⟦540 spaces⟧, or ⟦500 spaces: U+3000⟧ / ⟦120 spaces: TAB⟧ naming what it holds besides ASCII spaces
 * (⟦540 blank or hidden: TAB U+206A⟧ when invisible characters are mixed in). Suspicious
 * characters outside such runs are marked as `revealInvisibles` marks them (line by line; blank lines are kept).
 * `unusual` counts the characters in padding runs that are not an ASCII space or tab.
 */
export function collapseSpaceRuns(text = '') {
  const out = new Segments();
  let unusual = 0;
  String(text ?? '').split('\n').forEach((line, index) => {
    if (index) out.text('\n');
    unusual += scanLine(line, out).unusual;
  });
  return { text: out.toString(), unusual };
}

/** True when the text has padding: a long blank run, or a line whose blank runs add up to LINE_PADDING_MIN columns. */
function hasPadding(raw) {
  return raw.split('\n').some((line) => scanLine(line, new Segments()).long);
}

/**
 * What an approval card shows for a command: the visible form (`display`, and `segments` with the markers as chips:
 * suspicious characters marked, blank-line and padding runs collapsed, look-alike characters marked, and since sec-fix5
 * every other character outside printable ASCII as a mark segment), how many lines it really has, how many suspicious
 * characters it held, whether it has padding, how many look-alikes and how many non-ASCII characters it holds.
 * `options.blank`: characters the card found to draw nothing in its font (sec-fix4, rck3-1), handled like U+FFFC.
 */
export function describeCommand(command = '', options = {}) {
  const raw = String(command ?? '');
  const extra = options?.blank?.size ? options.blank : null;
  const rawLines = raw.split('\n');
  const lineSegments = [];
  let hidden = 0;
  let longWhitespace = false;
  let lookalikeSyntax = 0;
  let lookalikeLetters = 0;
  let listedShell = 0;
  let listedLetters = 0;
  for (const line of rawLines) {
    const out = new Segments();
    const result = scanLine(line, out, extra, true);
    hidden += result.hidden;
    lookalikeSyntax += result.lookShell;
    lookalikeLetters += result.lookLetter;
    listedShell += result.listedShell;
    listedLetters += result.listedLetter;
    if (result.long) longWhitespace = true;
    lineSegments.push(out);
  }
  // Runs of 3+ blank lines (nothing but a few ASCII blanks, no marker) become one marker line.
  const all = new Segments();
  let blank = 0;
  let first = true;
  const newline = () => { if (!first) all.text('\n'); first = false; };
  const flush = () => {
    if (blank >= 3) { newline(); all.chip(`⟦${blank} blank lines⟧`); }
    else for (let i = 0; i < blank; i += 1) newline();
    blank = 0;
  };
  for (const out of lineSegments) {
    if (!out.hasChips && !out.hasMarks && out.toString().trim() === '') { blank += 1; continue; }
    flush();
    newline();
    all.append(out);
  }
  flush();
  const display = all.toString();
  const lines = raw.replace(/\n+$/, '').split('\n').length;
  // sec-fix5 (strict rule): every character outside printable ASCII, tab and line feed (hidden ones included).
  const nonAscii = countNonAscii(raw);
  // sec-fix6 (rck5-1, rck5-2): places where Hermes' display copy may hide what runs (secret markers, escapes).
  const { redactions, escapes } = countHermesMarkers(raw);
  // sec-fix7 (rck6-1): places where Hermes may have deleted text (with its quotes and line breaks) without a marker,
  // found in the whole text; the chips are placed in its plain pieces (a piece that ends at a chip or mark can show one
  // more), and the count is the larger of the two.
  const segments = chipHermesSites(flagHermesMarkers(all.list));
  const sites = Math.max(findHermesSites(raw).length, segments.filter((segment) => segment.site).length);
  return {
    display,
    segments,
    lines,
    multiLine: lines > 1,
    hidden,
    longWhitespace,
    // sec-fix4 (rck3-3): characters that look like shell punctuation, and letters of another script inside a Latin word
    // or address.
    lookalikeSyntax,
    lookalikeLetters,
    lookalikes: lookalikeSyntax + lookalikeLetters,
    // sec-fix5 (strict rule): how many characters are outside printable ASCII (`nonAscii`; `visibleNonAscii` = those
    // not hidden, drawn as marks or look-alike chips), and how many of the visible ones are on the look-alike table
    // wherever they stand (`listedShell`, `listedLetters`: the card's explanation, not its gate).
    nonAscii,
    visibleNonAscii: Math.max(0, nonAscii - hidden),
    listedShell,
    listedLetters,
    // sec-fix6: Hermes' secret markers (`[REDACTED PRIVATE KEY]`, `***`, `abcdef...wxyz`, `«redacted…»`: rck5-1) and its
    // escapes for hidden characters (`\u202e`, `\x1b`, `\U000e0041`, `\r`: rck5-2), each drawn as a flag segment.
    redactions,
    escapes,
    // sec-fix7: secret flags, `docker login -p`, Azure keys, empty secret values, Authorization headers without a
    // visible reference (each drawn as a site chip `{ chip: true, site: kind }`; see findHermesSites).
    sites,
    // "Approve once" only: more than one line, suspicious characters, padding, look-alikes, and since sec-fix5 ANY
    // character outside printable ASCII (the strict rule; tab and line feed excepted). (The card adds commands that
    // needed "Show all": sec-fix4, rck3-2, and requests whose description holds such characters.)
    // sec-fix6: and any place where Hermes' display copy may hide content (redactions, escapes). sec-fix7: and any place
    // where Hermes may have deleted text without a marker (sites).
    onceOnly: lines > 1 || hidden > 0 || longWhitespace || lookalikeSyntax + lookalikeLetters > 0 || nonAscii > 0
      || redactions > 0 || escapes > 0 || sites > 0,
    // Shown collapsed (with a "show all" step before Allow works) when it needs more than ~6 lines of the card.
    needsExpand: display.split('\n').length > 6 || display.length > 600,
  };
}

/**
 * A short preview of a value that will be copied: suspicious characters marked, line breaks shown as ⏎, cut to `max`.
 * `risky` is true for anything with more than one line, suspicious characters, padding or look-alike characters (the
 * copy then needs a second click).
 */
export function copyPreview(value = '', max = 60) {
  const raw = String(value ?? '');
  const revealed = revealInvisibles(raw);
  const multiLine = /\r|\n/.test(raw);
  const longWhitespace = hasPadding(raw);
  const look = countLookalikes(raw);
  const flat = revealed.text.replace(/\n/g, ' ⏎ ').replace(/[ \t]+/g, ' ').trim();
  const text = flat.length > max ? `${flat.slice(0, Math.max(1, max - 1))}…` : flat;
  return {
    text,
    // sec-fix4 (rck3-3): look-alike characters make a copied value risky too (it goes to a shell next).
    risky: multiLine || revealed.count > 0 || longWhitespace || look.shell + look.letter > 0,
    lookalikes: look.shell + look.letter,
    multiLine,
    hidden: revealed.count,
    longWhitespace,
    lines: raw.split(/\r?\n/).length,
  };
}
