// Capiz › Code: the fixed rules behind the question cards (no DOM, no bridge; tests/code/web/view-b3.test.mjs).
// What a card says comes from the tool and its arguments only. The agent's own words appear in one place, marked as its words.

import { revealSegments } from '../../../lib/text-safety.mjs';

/**
 * A text of an approval with its hidden and look-alike characters marked: { parts: [{ text, odd }], text, odd }. `odd` counts
 * the ones to warn about. As on Capiz's other approval cards everything outside plain ASCII is marked. In `prose` (texts of files
 * and tasks, in any language) only what misleads is: hidden characters, and foreign letters inside a word of plain letters.
 */
export function marked(text, { oneLine = false, prose = false } = {}) {
  const found = revealSegments(String(text ?? ''), { strict: true, oneLine });
  let odd = found.count + (prose ? 0 : found.lookalikeShell + found.lookalikeLetters);
  const parts = found.segments.map((part, i, all) => {
    if (part.chip) return { text: part.text, odd: true };
    if (!part.mark && !part.flag) return { text: part.text, odd: false };
    if (!prose) return { text: part.text, odd: true };
    const inWord = /[a-z]$/i.test(all[i - 1]?.text ?? '') || /^[a-z]/i.test(all[i + 1]?.text ?? '');
    if (!part.lookLetter || !inWord) return { text: part.text, odd: false };
    const letters = [...part.text];
    odd += letters.length;
    return { text: `\u27e6${part.text} ${letters.map((letter) => `U+${letter.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ')}\u27e7`, odd: true };
  });
  return { parts, text: parts.map((part) => part.text).join(''), odd };
}

/** Which kind of act a tool is. The texts asksMay_<family>, asksWhat_<family>, asksAll_<family> and asksMeans_<family> belong to it. */
export function familyOf(tool) {
  const name = String(tool || '').toLowerCase();
  if (name.startsWith('mcp__')) return 'connected';
  return { bash: 'command', eval: 'program', edit: 'edit', ast_edit: 'edit', write: 'write', browser: 'browser', task: 'helpers', web_search: 'search' }[name] || 'other';
}

/** The arguments of a tool as an object, or null when `detail` is not (complete) JSON. */
export function argumentsOf(detail) {
  const text = String(detail ?? '').trim();
  if (!text.startsWith('{')) return null;
  try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; }
}

/**
 * Arguments as lines a person can read: "name: value", longer ones indented below their name. What can't be read stays as it is.
 * For a call inside another step omp writes "Arguments:" in front of them, and sometimes a line about where the tool comes from.
 */
export function readableArguments(detail) {
  const text = String(detail ?? '').trim();
  const [, before = '', rest = text] = /^((?:(?:Origin|Reason): .*\n)*)Arguments:\n(\{[\s\S]*)$/.exec(text) || [];
  const args = argumentsOf(rest);
  return args ? before + linesOf(args) : text;
}
const linesOf = (args) => Object.entries(args).map(([name, value]) => entry(`${name}:`, value, '')).join('\n');
function entry(name, value, indent) {
  const deeper = `${indent}  `;
  if (value && typeof value === 'object') {
    const inside = Array.isArray(value) ? value.map((item, i) => entry(`${i + 1}.`, item, deeper)) : Object.entries(value).map(([key, item]) => entry(`${key}:`, item, deeper));
    return inside.length ? `${indent}${name}\n${inside.join('\n')}` : `${indent}${name} –`;
  }
  const text = String(value);
  return text.includes('\n') ? `${indent}${name}\n${text.split('\n').map((line) => deeper + line).join('\n')}` : `${indent}${name} ${text}`;
}

/**
 * What Capiz sends beside a command (`detail`, CodeReducer.swift): { notice, words, more, folder }. Only omp's own `bash` has a `command`.
 * notice: omp's reason to ask ("Reason: …" in the first line). words: the agent's own words (omp's argument `i`, or plain text).
 * more: every other argument, for example `env`. They change what the command does, so the card always shows them.
 * folder: one of them is `cwd`, which omp does not use.
 */
export function besideCommand(ask) {
  if (typeof ask?.command !== 'string' || typeof ask.detail !== 'string') return { notice: '', words: '', more: '', folder: false };
  let text = ask.detail.trim();
  const first = /^Reason: (.*)(?:\n|$)/.exec(text);
  if (first) text = text.slice(first[0].length).trim();
  const notice = first ? first[1].trim() : '';
  if (!/^[[{]/.test(text)) return { notice, words: text, more: '', folder: false };
  const args = argumentsOf(text);
  if (!args) return { notice, words: '', more: text, folder: false };
  const words = typeof args.i === 'string' ? args.i.trim() : '';
  if (words) delete args.i;
  return { notice, words, more: linesOf(args), folder: 'cwd' in args };
}

/**
 * What an approval is about: { family, tool, file, files, body: 'command' | 'diffs' | 'lines' | 'none', text, diffs }.
 * `text` is the whole command, the file to be written or the arguments.
 */
export function subjectOf(ask) {
  const family = familyOf(ask?.tool);
  const tool = String(ask?.tool || '');
  const base = { family, tool, file: '', files: 0, body: 'none', text: '', diffs: [] };
  if (typeof ask?.command === 'string') return { ...base, body: 'command', text: ask.command };
  if (ask?.diffs?.length) return { ...base, family: 'edit', body: 'diffs', diffs: ask.diffs, files: ask.diffs.length, file: ask.diffs.length === 1 ? ask.diffs[0].path : '' };
  // Capiz sends a file to be written as "File: <path>", an empty line and the whole text.
  const file = family === 'write' && /^File: (.+)\n\n([\s\S]*)$/.exec(String(ask?.detail ?? ''));
  if (file) return { ...base, body: 'lines', file: file[1], files: 1, text: file[2] };
  const text = readableArguments(ask?.detail);
  return { ...base, body: text ? 'lines' : 'none', text };
}

/**
 * The question with the whole text of its step (code.output) in place of the beginning that was sent, or null when that text
 * does not go on from what the question shows. What a person says yes to is never exchanged for another text.
 */
export function wholeAsk(ask, text) {
  const whole = String(text ?? '');
  const args = argumentsOf(whole);
  if (typeof ask?.command === 'string') {
    if (typeof args?.command === 'string' && args.command.startsWith(ask.command)) {
      const { command, timeout: _timeout, ...rest } = args;                             // CodeReducer.swift leaves the same one out
      const reason = /^Reason: .*/.exec(ask.detail ?? '')?.[0];
      return { ...ask, command, detail: [reason, Object.keys(rest).length ? JSON.stringify(rest, null, 2) : ''].filter(Boolean).join('\n') };
    }
    return ask.command && whole.startsWith(ask.command) ? { ...ask, command: whole } : null;
  }
  if (ask?.diffs?.length) {
    const texts = changesIn(whole, args);
    return texts?.length === ask.diffs.length && ask.diffs.every((file, i) => texts[i].startsWith(file.text)) ? { ...ask, diffs: ask.diffs.map((file, i) => ({ ...file, text: texts[i] })) } : null;
  }
  return ask?.detail && whole.startsWith(ask.detail) ? { ...ask, detail: whole } : null;
}
/** The changes of an edit, one text for each file, cut the way CodeReducer.swift does it. */
function changesIn(whole, args) {
  const script = args ? args.input : whole;
  if (typeof script === 'string') {
    const parts = [];
    for (const line of script.split('\n')) {
      if (line.startsWith('@@:open ')) parts.push([]);
      else if (parts.length) parts[parts.length - 1].push(line);
      else if (line.trim()) return null;
    }
    return parts.map((lines) => lines.join('\n').replace(/^[\r\n]+|[\r\n]+$/g, ''));
  }
  if (typeof args?.old_string !== 'string' || typeof args.new_string !== 'string') return null;
  const signed = (value, sign) => (value ? value.split('\n').map((line) => sign + line) : []);
  return [[...signed(args.old_string, '-'), ...signed(args.new_string, '+')].join('\n')];
}

/** How many files start open, for the numbers of lines they show: as long as all of it stays short, but always the first. */
export function openFiles(lines, most = 40) {
  let sum = 0;
  let count = 0;
  for (const rows of lines) { sum += rows; if (count && sum > most) break; count += 1; }
  return count;
}

/**
 * omp's edit script as lines with + and -, or null when a part of it is not known for sure (then the card shows it as it
 * was written). `@@:find` holds the old lines, `@@:rep` the new ones; what both have in common is shown as unchanged.
 */
export function scriptToDiff(text) {
  const source = String(text ?? '');
  if (!/^@@:/m.test(source)) return null;
  const blocks = [];
  for (const line of source.replace(/\n$/, '').split('\n')) {
    const mark = /^@@:([a-z]+)(?:\s|$)/.exec(line);
    if (mark) blocks.push({ name: mark[1], lines: [] });
    else if (blocks.length) blocks[blocks.length - 1].lines.push(line);
    else if (line.trim()) return null;
  }
  const out = [];
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i].name === 'open' && !i && !blocks[i].lines.length) continue;          // a second one is another file
    if (blocks[i].name !== 'find' || blocks[i + 1]?.name !== 'rep') return null;
    const before = blocks[i].lines;
    const after = blocks[i + 1].lines;
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
    out.push([
      ...before.slice(0, head).map((line) => ` ${line}`),
      ...before.slice(head, before.length - tail).map((line) => `-${line}`),
      ...after.slice(head, after.length - tail).map((line) => `+${line}`),
      ...before.slice(before.length - tail).map((line) => ` ${line}`),
    ].join('\n'));
    i += 1;
  }
  return out.length ? out.join('\n') : null;
}

/** { add, del } of a text with + and - lines. */
export function countLines(diff) {
  const count = { add: 0, del: 0 };
  for (const line of String(diff ?? '').split('\n')) {
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    if (line.startsWith('+')) count.add += 1; else if (line.startsWith('-')) count.del += 1;
  }
  return count;
}

/** The folder a command runs in, as the person knows it. omp gives it relative to the project. Not given: '', nothing is guessed. */
export function folderOf(folder, place = '') {
  const text = String(folder ?? '').trim();
  if (!text) return '';
  if (text === '.' || text === './') return place;
  if (/^[~/]/.test(text)) return text;
  return place ? `${place.replace(/\/$/, '')}/${text.replace(/^\.\//, '')}` : text;
}

/** CodeReducer.swift names a file in the project from there on, and any other one from `/` or `~` on. */
export const isOutside = (path) => /^[/~]/.test(String(path ?? ''));

/** A question's text as a heading and the rest below it. */
export function titleParts(title) {
  const text = String(title ?? '').trim();
  const cut = text.indexOf('\n');
  return cut < 0 ? { head: text, rest: '' } : { head: text.slice(0, cut).trim(), rest: text.slice(cut + 1).trim() };
}

/**
 * The options of a choice: `picks` can be chosen, `marks` can be ticked one by one (each click is an answer, omp then asks
 * again), `ends` finish such a list ("Done").
 */
export function optionsOf(ask) {
  const all = ask?.options || [];
  if (!ask?.many) return { picks: all, marks: [], ends: [] };
  return { picks: [], marks: all.filter((option) => typeof option.on === 'boolean'), ends: all.filter((option) => typeof option.on !== 'boolean') };
}

/** The next question of the same list: omp asks again with new ticks after each click. */
export function follows(before, next) {
  if (!before?.many || !next?.many || before.session !== next.session || before.title !== next.title) return false;
  const names = (ask) => (ask.options || []).map((option) => option.value).join('\n');
  return names(before) === names(next);
}

/** The open questions of one conversation, oldest first; `chosen` (an id) or else the one on show stays in front. */
export function inOrder(asks, session, chosen = null) {
  const list = (asks || []).filter((ask) => ask.session === session).sort((a, b) => a.at - b.at);
  const front = list.find((ask) => ask.id === chosen) || list[0] || null;
  return { front, others: list.filter((ask) => ask !== front) };
}

/** The copy made before request `n`: 'none' is known without asking, null means "ask for the list". */
export function knownCopy({ project, items, request }) {
  if (project?.copies === 'none') return { state: 'none' };
  for (let i = (items?.length || 0) - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.request !== undefined && item.request < request) break;
    if (item.kind === 'notice' && item.request === request && (item.code === 'copy_failed' || item.code === 'copies_none')) return { state: 'none' };
  }
  return null;
}
/** The same from the list of copies. Only a copy of exactly this request counts. */
export function copyIn(points, request) {
  const point = (points || []).find((entry) => entry.request === request && !entry.undo);
  return point ? { state: 'have', at: point.at } : { state: 'none' };
}

/** Whole seconds until omp decides by itself; null without a limit. */
export const secondsLeft = (until, now = Date.now()) => (Number.isFinite(until) ? Math.max(0, Math.ceil((until - now) / 1000)) : null);

/** A click so soon after a card came up was meant for what stood there before (the second half of a double click). */
export const TOO_SOON = 400;
export const isTooSoon = (shownAt, now) => now - shownAt < TOO_SOON;

/** The title Capiz gives a form that has none of its own (the contract's example); then the form's first heading is the title. */
export const PLAIN_FORM_TITLE = 'The agent has questions';

/** A path short enough for a title: long ones only with their last part (the whole path is always in the card as well). */
export function shortPath(path, most = 44) {
  const text = String(path ?? '');
  return text.length <= most ? text : text.split('/').filter(Boolean).at(-1) || text;
}
