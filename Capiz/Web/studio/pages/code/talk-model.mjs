// Capiz › Code: what the conversation decides without drawing (pure, tested in tests/code/web/view-b1.test.mjs).
// A "talk" is one request with everything that belongs to it:
//   { key, request, start, first, items, result, gone }   key: id of its first item, start: its place in the list.

import { countChecks, todosOf } from './model.mjs';

/** A "/" command that only answered with a notice. Its number is given again to the next request (plan, section 5). */
const onlyCommand = (talk) => Boolean(talk.first) && talk.first.text.startsWith('/') && talk.items.every((item) => item === talk.first || item.kind === 'notice');

/** The items as talks, oldest first, from the place `from` on. One pass. */
export function talksOf(items, from = 0) {
  const talks = [];
  let talk = null;
  for (let i = from; i < (items?.length || 0); i += 1) {
    const item = items[i];
    if (!talk || (Number.isFinite(item.request) && item.request !== talk.request) || (item.kind === 'user' && onlyCommand(talk))) {
      talk = { key: item.id, request: item.request, start: i, first: null, items: [], result: null, gone: Boolean(item.gone) };
      talks.push(talk);
    }
    if (item.kind === 'user' && !talk.first) talk.first = item;
    if (item.kind === 'result') talk.result = item;
    talk.items.push(item);
  }
  return talks;
}

/**
 * The talks after a change. While it works only the end of the list changes, so only the last talk is read again and the
 * others stay the same objects (then their lines need no drawing). `changed`: ids of the changed items, empty = unknown.
 */
export function followTalks(before, items, changed) {
  const last = before?.talks[before.talks.length - 1];
  let talks = null;
  if (last && changed?.size && before.first === items[0]?.id && items.length >= before.count && items[last.start]?.id === last.key) {
    let found = 0;
    for (let i = last.start; i < items.length; i += 1) if (changed.has(items[i].id)) found += 1;
    if (found === changed.size) talks = [...before.talks.slice(0, -1), ...talksOf(items, last.start)];
  }
  return { talks: talks || talksOf(items), first: items[0]?.id ?? null, count: items.length };
}

/** What was done in a talk: steps without the to-do list's own ones, helpers, the last answer and the last thought. */
export function workOf(talk) {
  const helpers = new Set();
  const work = { steps: 0, helpers: 0, answer: null, thought: null, failed: null };
  for (const item of talk?.items || []) {
    if (item.kind === 'step') { work.steps += 1; if (item.helper) helpers.add(item.helper); }
    else if (item.kind === 'answer' && item.text.trim()) work.answer = item;
    else if (item.kind === 'thinking' && item.text.trim()) work.thought = item;
    else if (item.kind === 'notice' && item.level === 'error') work.failed = item;
  }
  work.helpers = helpers.size;
  return work;
}

/** The rows of the details: steps, thoughts and what it said on the way (the answer that is shown on its own is left out). */
export function logOf(talk, shown = null) {
  return (talk?.items || []).filter((item) => item.kind === 'step' || ((item.kind === 'thinking' || item.kind === 'answer') && item !== shown && item.text.trim()));
}

/** The items since the last result: work can go on after the end of a request (a goal, a command in the background). */
export function sinceResult(talk) {
  if (!talk?.result) return talk?.items || [];
  return talk.items.slice(talk.items.lastIndexOf(talk.result) + 1);
}

const RUNS = new Set(['writing', 'waiting', 'running']);

/** The tools that run inside a command, by what they do for a person. Another one is called by its name. */
const REAL = [
  [/^web_search$/, 'talkToolWebSearch'], [/^(fetch|web_)/, 'talkToolWeb'], [/^browser$/, 'talkToolBrowser'], [/^check_page$/, 'talkToolCheckPage'], [/^read$/, 'talkToolRead'],
  [/^write$/, 'talkToolWrite'], [/^(edit|ast_edit)$/, 'talkToolEdit'], [/^(grep|glob|find|search|ast_grep|lsp)$/, 'talkToolSearch'], [/^(eval|debug)$/, 'talkToolEval'],
  [/^(task|wait)$/, 'talkToolTask'], [/^generate_image$/, 'talkToolPicture'], [/^(github|gitlab)$/, 'talkToolGit'], [/^(learn|recall|retain|reflect|memory_edit)$/, 'talkToolMemory'],
];
const ONLY_COMMAND = /^Runs? a command$/;
/** What a step is called: { text } in the agent's words, or { key, name } when it has none that say more than "a command". */
export function titleOf(step) {
  if (step.real && (!step.title || ONLY_COMMAND.test(step.title))) return { text: '', key: REAL.find(([test]) => test.test(step.real))?.[1] || 'talkToolOther', name: step.real };
  return { text: step.title || '', key: 'talkStepNameless', name: '' };
}

/**
 * The sentence of the working card: { key } for a fixed text or { text } for the title of the running step, with the mood
 * of the mark. Only what is known: between two steps it says that the next one is being decided.
 */
export function headlineOf(open, talk) {
  const phase = open?.session?.phase;
  if (phase === 'starting') return { key: 'talkNowStarting', mood: 'calm' };
  if (phase === 'saving') return { key: 'talkNowSaving', mood: 'calm' };
  if (phase === 'stopping') return { key: 'talkNowStopping', mood: 'rest' };
  if (phase === 'wrapping') return { key: 'talkNowWrapping', mood: 'calm' };
  if (phase === 'restoring') return { key: 'talkNowRestoring', mood: 'calm' };
  if (open?.live?.retry) return { key: 'talkNowRetry', mood: 'calm' };
  if (open?.live?.tidying) return { key: 'talkNowTidying', mood: 'calm' };
  const items = sinceResult(talk);
  let step = null;
  for (let i = items.length - 1; i >= 0 && !(step && !step.helper); i -= 1) {
    if (items[i].kind === 'step' && RUNS.has(items[i].state) && (!step || !items[i].helper)) step = items[i];
  }
  if (step) return { ...titleOf(step), mood: 'live' };
  if (open?.session?.background) return { key: 'talkNowBackground', mood: 'calm' };
  const last = items.findLast((item) => item.kind !== 'notice');
  if (!last || last.kind === 'user') return { key: 'talkNowReading', mood: 'live' };
  if (last.kind === 'thinking' && !last.done) return { key: 'talkNowThinking', mood: 'live' };
  if (last.kind === 'answer' && !last.done) return { key: 'talkNowAnswer', mood: 'live' };
  return { key: 'talkNowNext', mood: 'live' };
}

/** The line of segments: one piece for each to-do; a very long list is drawn with 40 pieces. */
export function piecesOf({ done, total }) {
  if (!total) return { total: 1, done: 0 };
  return total <= 40 ? { total, done } : { total: 40, done: Math.floor((done / total) * 40) };
}

/**
 * The to-do rows of the card: { rows: [{ text, state, group }], before, after }. A long list shows the part around the
 * current one; `before` and `after` count what is left out (0 with `all`).
 */
export function todoRows(live, { all = false, max = 8 } = {}) {
  const list = todosOf(live).list.filter((task) => task.state !== 'dropped');
  const groups = new Set(list.map((task) => task.group)).size;
  const rows = list.map((task, i) => ({ text: task.text, state: task.state, group: groups > 1 && task.group !== list[i - 1]?.group ? task.group : '' }));
  if (all || rows.length <= max) return { rows, before: 0, after: 0 };
  let at = rows.findIndex((row) => row.state === 'now');
  if (at < 0) at = rows.findIndex((row) => row.state === 'open');
  if (at < 0) at = rows.length - 1;
  const from = Math.min(Math.max(0, at - 2), rows.length - max);
  return { rows: rows.slice(from, from + max), before: from, after: rows.length - from - max };
}

/** The last steps of the agent itself, for a request without a to-do list. */
export function recentSteps(talk, max = 4) {
  return sinceResult(talk).filter((item) => item.kind === 'step' && !item.helper).slice(-max);
}

/**
 * The steps that came to a good end since the last look: { now, done }. `before` is the `now` of that look; without one nothing is news.
 * Only the end of a long request can still change, so only that is read.
 */
export function finishedSince(items, before, max = 60) {
  const now = new Map(items.slice(-max).filter((item) => item.kind === 'step').map((item) => [item.id, item]));
  return { now, done: before ? [...now.values()].filter((step) => step.state === 'done' && before.get(step.id)?.state !== 'done') : [] };
}
const WRITES = new Set(['write', 'edit', 'ast_edit']);
/** Whether a finished step changed files. */
export const changesFiles = (step) => (step.add || 0) + (step.del || 0) > 0 || WRITES.has(step.real || step.tool);

/**
 * Who has a seat in the crew: ids, in the engine's order. Who has a seat keeps it, so no tile jumps; when there are more than `max`,
 * somebody who works gets the seat of somebody who is done.
 */
export function crewSeats(before, helpers, max = 6) {
  const working = new Set(helpers.filter((helper) => helper.state === 'working').map((helper) => helper.id));
  const order = helpers.map((helper) => helper.id);
  const seats = before.filter((id) => order.includes(id)).slice(0, max);
  const next = order.length > max ? [...working, ...order.filter((id) => !working.has(id))] : order;
  for (const id of next) {
    if (seats.includes(id)) continue;
    if (seats.length < max) { seats.push(id); continue; }
    const free = working.has(id) ? seats.findIndex((seat) => !working.has(seat)) : -1;
    if (free >= 0) seats[free] = id;
  }
  return before.length ? seats : seats.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** Few steps and at most one file: one line is enough, the answer itself stands above it. */
export const isSmall = (talk, work = workOf(talk)) => talk.result.files === 0 || (talk.result.files === 1 && work.steps <= 4);

/** How a talk ends on the page: '' (nothing to show) | broken | back | stopped | error | small | done. */
export function endOf(talk, { newest = true, phase = 'idle', work } = {}) {
  if (newest && phase === 'broken') return 'broken';
  if (!talk) return '';
  if (talk.gone) return newest ? 'back' : '';
  if (!talk.result) return '';
  if (talk.result.state !== 'completed') return talk.result.state;
  return isSmall(talk, work) ? 'small' : 'done';
}

/** The words of the checks: { main: [key, count], more: [key, count] | null, warn }. */
export function checkWords(checks) {
  const count = countChecks(checks);
  if (!count.total) return { main: ['talkChecksNone', 0], more: ['talkChecksNoneWhy', 0], warn: false };
  if (count.running) return { main: ['talkChecksRunning', 0], more: ['talkChecksSoFar', count.total - count.running, count.total], warn: false };
  const look = count.look ? ['talkChecksLook', count.look] : null;
  const skipped = count.skipped ? ['talkChecksSkipped', count.skipped] : null;
  if (count.ok) return { main: ['talkChecksOk', count.ok], more: look || skipped || ['talkChecksAll', 0], warn: Boolean(look) };
  return look ? { main: look, more: skipped, warn: true } : { main: skipped, more: null, warn: false };
}

/**
 * What "Try again" sends: the same request when nothing was done yet, else null (then the page asks it to carry on, so
 * finished steps are not done twice). Pictures can't be sent again from here, so such a request is not repeated either.
 */
export function repeatOf(talk, work = workOf(talk)) {
  const first = talk?.first;
  if (!first || work.steps || first.images || !first.text.trim()) return null;
  return { text: first.text, ...(first.point ? { point: first.point } : {}) };
}

/** The last paragraph of a thought on one line. Only the end of a long text is read. */
export function lastThought(text, max = 220) {
  const parts = String(text || '').slice(-4000).split(/\n\s*\n/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const chars = Array.from(parts[parts.length - 1] || '');
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
/** Goes on with the block above it: a list item, an indented line, a quote or a table row. */
const GOES_ON = /^(\s|[-*+] |\d+[.)] |>|\|)/;

/**
 * Up to where a text that is still being written is finished: the end of the last block that later text can't change any
 * more. The page draws finished blocks once, so a long answer stays quick. `from` has to be an earlier answer of this function.
 */
export function settledUntil(text, from = 0) {
  let until = from;
  let fence = '';
  let blank = false;
  let at = from;
  while (at < text.length) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const line = text.slice(at, end);
    const mark = FENCE.exec(line)?.[1] || '';
    if (blank && !fence && line.trim() && !GOES_ON.test(line)) until = at;
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = ''; }
    else if (mark) fence = mark;
    blank = !fence && !line.trim();
    at = end + 1;
  }
  return until;
}

const TOOL_ICONS = [
  [/^check_page$/, 'capture'],
  [/^(bash|shell|ssh|python|eval)$/, 'terminal'], [/^(edit|ast_edit|patch|notebook)$/, 'edit'], [/^write$/, 'file'], [/^read$/, 'eye'],
  [/^(grep|glob|find|search|ast_grep|lsp|ls)$/, 'search'], [/^(web_|fetch|browser)/, 'globe'], [/^(task|agent|irc|job)/, 'agents'],
  [/^todo/, 'code:checklist'], [/^ask$/, 'code:question'], [/^goal/, 'code:goal'], [/image|screenshot|inspect/, 'image'], [/^mcp_/, 'plug'], [/skill/, 'skills'],
];
export const toolIcon = (tool) => TOOL_ICONS.find(([test]) => test.test(String(tool || '')))?.[1] || 'spark';

/** Which button an error gets in the conversation. '' = the text says it all. */
export function helpOf(code, other = false) {
  // Another engine than oMLX: there is no port and no key to enter, who answers is chosen on the page Models.
  if (other && ['omlx_other', 'needs_key', 'bad_key'].includes(code)) return 'engine';
  switch (code) {
    case 'too_long': case 'was_closed': case 'stopped_itself': return 'carry-on';
    case 'model_error': case 'busy': return 'again';
    case 'start_failed': case 'folder_denied': return 'retry';
    case 'no_omp': case 'omlx_missing': case 'omlx_off': case 'omlx_other': case 'needs_key': case 'bad_key': return 'setup';
    case 'no_model': case 'no_memory': return 'model';
    case 'folder_gone': return 'projects';
    case 'other_running': return 'other';
    default: return '';
  }
}

/** What a finished request can show: the page of the project (`shown` if it is still there), else a Mac app that was built in it. */
export function offerOf(project, found, shown = '') {
  const path = found.pages?.includes(shown) ? shown : found.pages?.[0];
  const web = Boolean(path || found.ports?.length);
  const app = found.apps?.[0];
  return web || app ? { project, path, app, web } : null;
}
