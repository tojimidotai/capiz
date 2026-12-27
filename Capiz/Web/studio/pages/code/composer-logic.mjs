// Capiz › Code: what the composer decides, without a DOM (tested by tests/code/web/view-b2.test.mjs).
// Which words Return sends where, what stands in the way, what "/" finds, which pictures fit, what comes back into the field.

import { isBusy, isSteering } from './model.mjs';

/** CODE-PLAN.md 7.2 and CodeTypes.swift: the sizes the native side takes. */
export const LIMITS = Object.freeze({ text: 200_000, question: 8_000, pictures: 6, pictureBytes: 8 << 20, allBytes: 36 << 20 });
export const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

// ---------- Return ----------

/** Where a message goes in this phase: 'new' (a request, now or as soon as it can), 'steer' (into the running one) or 'hold'. */
export function lane(phase) {
  if (isSteering(phase)) return 'steer';
  return ['saving', 'stopping', 'restoring', 'broken'].includes(phase) ? 'hold' : 'new';
}

/**
 * What Return does: { kind, when?, why? }.
 *   none  nothing is written yet
 *   hold  not possible at the moment; `why` names the text for it
 *   aside a question on the side · goal work until something is true · send a message (`when`: now | after)
 */
export function decide({ phase = 'asleep', text = '', pictures = 0, files = 0, point = false, side = false, goal = false, when = 'after', blocked = false } = {}) {
  const words = text.trim();
  if (!words && !pictures && !files) return { kind: 'none' };
  if (blocked) return { kind: 'hold', why: 'blocked' };
  const way = lane(phase);
  if (side || (way === 'steer' && when === 'side')) {
    if (way === 'hold') return { kind: 'hold', why: phase };
    if (!words) return { kind: 'hold', why: 'question' };
    return words.length > LIMITS.question ? { kind: 'hold', why: 'long' } : { kind: 'aside' };
  }
  if (way === 'hold') return { kind: 'hold', why: phase };
  if (goal) {
    if (isBusy(phase)) return { kind: 'hold', why: 'goalLater' };
    if (!words) return { kind: 'hold', why: 'goalWords' };
    if (pictures || point) return { kind: 'hold', why: 'goalPicture' };
    return words.length > LIMITS.question ? { kind: 'hold', why: 'long' } : { kind: 'goal' };
  }
  if (words.length > LIMITS.text) return { kind: 'hold', why: 'long' };
  return { kind: 'send', when: way === 'steer' && when === 'now' ? 'now' : 'after' };
}

/** The message as it goes out: the words, then the chosen files, one path in each line (plan 7.2: paths are text). */
export function messageText(text, files = [], intro = '') {
  const paths = files.map((file) => file.path).filter(Boolean);
  return [String(text || '').trim(), paths.length ? [intro, ...paths].filter(Boolean).join('\n') : ''].filter(Boolean).join('\n\n');
}

/** Puts what comes back (a stopped queue, a message that could not be sent) together with what is written now. */
export const joinTexts = (...texts) => texts.flat().map((text) => String(text || '').trim()).filter(Boolean).join('\n\n');

/** What stays in the field after `sent` is on its way: what was typed after it. */
export function restAfter(value, sent) {
  if (value === sent) return '';
  return sent && value.startsWith(sent) ? value.slice(sent.length).trimStart() : value;
}

/** Text that another part of the page puts into the field: it replaces an empty field or an earlier suggestion, never typed words. */
export function placeText(now, next, { append = false, earlier = '' } = {}) {
  const typed = String(now || '');
  if (!append && (!typed.trim() || (earlier && typed.trim() === earlier.trim()))) return String(next || '');
  return joinTexts(typed, next);
}

// ---------- What stands in the way ----------

/**
 * The one thing the person has to know before sending, or null: { code | key, action, stops, tone }.
 * `code` is an error code (its text is in strings-page.mjs), `key` a text of the composer. The most important one wins.
 *   other: another engine than oMLX is used · setup from model.setupOf · project, session of the page's state · busy: another session of this project that is working
 */
export function obstacle({ other = false, setup = null, omp = {}, omlx = {}, project = null, session = null, model = null, wanted = '', pictures = 0, busy = null, percent = 0, tidying = false } = {}) {
  const bad = (code, action) => ({ code, action, stops: true, tone: 'warn' });
  if (project?.missing) return bad('folder_gone', 'projects');
  if (setup?.step === 'omp') {
    if (['looking', 'downloading', 'checking'].includes(omp.state)) return { key: 'composerOmpComing', action: 'setup', stops: true, tone: 'info', live: true };
    return omp.error === 'gone' ? bad('gone', 'newest') : bad('no_omp', 'download');
  }
  if (other && setup?.step === 'omlx') {
    if (!omlx.error && ['unknown', 'searching', undefined].includes(omlx.state)) return { key: 'composerEngineLooking', action: '', stops: true, tone: 'info', live: true };
    const code = omlx.error || 'omlx_off';
    return bad(code, helpFor(code, true));
  }
  if (setup?.step === 'omlx') {
    // Capiz's own: its set-up is not done yet, or it starts. When it has stopped, page.errorText has the words for omlx_off.
    if (omlx.own && !omlx.error && omlx.state === 'missing') return { key: 'composerOwnComing', action: 'setup', stops: true, tone: 'info' };
    if (omlx.own && !omlx.error && omlx.state === 'searching') return { key: 'composerOwnStarting', action: '', stops: true, tone: 'info', live: true };
    if (!omlx.error && ['unknown', 'searching', undefined].includes(omlx.state)) return { key: 'composerOmlxLooking', action: '', stops: true, tone: 'info', live: true };
    const code = omlx.error || (omlx.state === 'missing' ? 'omlx_missing' : 'omlx_off');
    return bad(code, code === 'omlx_other' ? 'setup' : 'find');
  }
  if (setup?.step === 'key') return bad(omlx.state === 'bad-key' ? 'bad_key' : 'needs_key', 'setup');
  if (session?.phase === 'broken') return { code: session.error || 'stopped_itself', action: 'retry', stops: true, tone: 'danger' };
  const models = omlx.models || [];
  if (other && !models.length) return omlx.state === 'loading' ? bad('busy', 'find') : { key: omlx.other?.kind === 'ollama' ? 'composerEngineNoneOllama' : 'composerEngineNone', action: 'find', stops: true, tone: 'warn' };
  if (!models.length && omlx.state === 'ready' && omlx.own) return { key: 'composerOwnComing', action: 'setup', stops: true, tone: 'info' };
  if (!models.length && omlx.state === 'ready') return { key: 'composerNoModels', action: 'find', stops: true, tone: 'warn' };
  if (models.length && !model) return wanted ? bad('no_model', 'model') : { key: 'composerPickModel', action: 'model', stops: true, tone: 'info' };
  if (pictures && model && !model.sees) return { key: 'composerBlind', action: 'model', stops: true, tone: 'warn' };
  if (other && reads(model) < LEAST) {
    const plain = omlx.other?.kind === 'plain';
    // While a model rests these programs do not say how much it reads. The number is a guess then, and the next look, which Capiz takes at every start, can tell another.
    if (!model.loaded && !plain) return { key: 'composerEngineRests', action: 'find', stops: false, tone: 'info' };
    // Such a program does not say it, so the number was typed on the page Models.
    return { key: plain ? 'composerEngineSmallTyped' : 'composerEngineSmall', action: plain ? 'size' : 'find', stops: true, tone: 'warn' };
  }
  if (omlx.error) return { ...bad(omlx.error, omlx.error === 'no_memory' || omlx.error === 'no_model' ? 'model' : omlx.error === 'busy' && !other ? 'load' : 'find'), stops: false };
  if (busy) return { key: 'composerOther', action: 'other', stops: false, tone: 'info' };
  if (tidying) return { key: 'composerTidying', action: '', stops: false, tone: 'info', live: true };
  if (percent >= FULL) return { key: 'composerFull', action: 'tidy', stops: false, tone: 'info' };
  return null;
}
/** So many tokens a model of another engine has to read at once: oh-my-pi begins with more than 10,000. The same number as CodeLimit.leastContext in CodeTypes.swift. */
export const LEAST = 16_384;
const reads = (model) => (Number.isFinite(model?.context) ? model.context : Infinity);
/** This model is surely too small for Code, not only by a guess. */
export const tooSmall = (model, other) => Boolean(other) && Boolean(model?.loaded) && reads(model) < LEAST;
/** From this share on (percent of what the model can keep in mind) the composer says that little room is left. */
export const FULL = 90;

/** What the button of a refused command does. Codes that are not here have only their text. */
const HELP = Object.freeze({
  no_omp: 'download', gone: 'newest', needs_key: 'setup', bad_key: 'setup', omlx_other: 'setup', omlx_missing: 'find', omlx_off: 'find',
  no_model: 'model', no_memory: 'model', busy: 'again', folder_gone: 'projects', folder_denied: 'again', other_running: 'other',
  start_failed: 'retry', stopped_itself: 'retry', was_closed: 'retry', model_error: 'again', offline: 'again',
});
/** With another engine (`other`) there is neither a port nor a key to enter: who answers is chosen on the page Models. */
export const helpFor = (code, other = false) => (other && ['needs_key', 'bad_key', 'omlx_other'].includes(code) ? 'engine' : Object.hasOwn(HELP, code) ? HELP[code] : '');

/** Another conversation of the same project that is at work: only one request at a time runs in a folder. */
export const otherAtWork = (sessions, project, id) => (sessions || []).find((entry) => entry.project === project && entry.id !== id && isBusy(entry.phase)) || null;

// ---------- "/" ----------

/** The composer's own entries at the top: `idle` ones need a session at rest, `fresh` ones also work before there is one. */
export const OWN = Object.freeze([
  { id: 'plan', name: 'plan', glyph: 'code:checklist', idle: true, fresh: true },
  { id: 'goal', name: 'goal', glyph: 'code:goal', idle: true, fresh: true },
  { id: 'btw', name: 'btw', glyph: 'message', idle: false },
  { id: 'compact', name: 'compact', glyph: 'archive', idle: true },
]);

/** One of these typed out by hand: { entry, rest }, or null. "/compact with words" is oh-my-pi's own, it knows what to do with them. */
export function ownCommand(text) {
  const found = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(String(text).trim());
  const entry = found && OWN.find((one) => one.name === found[1]);
  const rest = found?.[2]?.trim() || '';
  return entry && !(entry.name === 'compact' && rest) ? { entry, rest } : null;
}

/** What is being typed after a "/": { word } for the command itself, { command, word } for its second word, or null. */
export function readSlash(text) {
  const first = /^\/(\S*)$/.exec(text);
  if (first) return { command: '', word: first[1].toLowerCase() };
  const second = /^\/(\S+) (\S*)$/.exec(text);
  return second ? { command: second[1], word: second[2].toLowerCase() } : null;
}

/** How well an entry fits a word: 0 is best, -1 not at all. */
function fit(word, name, title) {
  const n = name.toLowerCase();
  if (n.startsWith(word)) return 0;
  if (n.split(/[:/_-]/).some((part) => part.startsWith(word))) return 1;
  const words = title.toLowerCase();
  if (words.startsWith(word) || words.includes(` ${word}`)) return 2;
  return n.includes(word) || words.includes(word) ? 3 : -1;
}

/**
 * The list behind "/": [{ head, rows }] with rows { id, name, title, hint, glyph, own?, off? }.
 * Without a word: the composer's own entries, the skills, then the rest only with `all`; with a word: one list, best first.
 */
export function slashGroups({ commands = [], word = '', command = '', all = false, busy = false, own = [] } = {}) {
  if (command) {
    const subs = commands.find((entry) => entry.name === command)?.subs || [];
    const rows = subs.filter((sub) => sub.name.toLowerCase().startsWith(word) && sub.name.toLowerCase() !== word)
      .map((sub) => ({ id: `sub:${sub.name}`, name: `${command} ${sub.name}`, title: sub.about || sub.name, hint: `/${command} ${sub.name}`, glyph: 'slash' }));
    return rows.length ? [{ head: '', rows }] : [];
  }
  const mine = own.map((entry) => ({ title: entry.name, ...entry, own: true, hint: `/${entry.name}`, off: entry.idle && busy }));
  const taken = new Set(own.map((entry) => entry.name));
  const rest = commands.filter((entry) => !taken.has(entry.name)).map((entry) => ({
    id: `cmd:${entry.name}`, name: entry.name, title: entry.about || entry.name, hint: `/${entry.name}`, from: entry.from, ask: entry.hint || '', subs: Boolean(entry.subs?.length),
    glyph: { skill: 'spark', project: 'folder', mcp: 'connections' }[entry.from] || 'slash',
  }));
  if (word) {
    const found = [...mine, ...rest].map((row, at) => ({ row, at, fit: fit(word, row.name, row.title) })).filter((entry) => entry.fit >= 0);
    found.sort((a, b) => a.fit - b.fit || a.at - b.at);
    return found.length ? [{ head: '', rows: found.slice(0, 60).map((entry) => entry.row) }] : [];
  }
  const from = (...kinds) => rest.filter((row) => kinds.includes(row.from));
  return [
    { head: 'composerSlashOwn', rows: mine },
    { head: 'composerSlashSkills', rows: from('skill') },
    ...(all ? [
      { head: 'composerSlashProject', rows: from('project') },
      { head: 'composerSlashTools', rows: from('mcp') },
      { head: 'composerSlashMore', rows: rest.filter((row) => !['skill', 'project', 'mcp'].includes(row.from)) },
    ] : []),
  ].filter((group) => group.rows.length);
}
/** How many entries "All commands and skills" would add. */
export const hiddenCommands = (commands, own) => commands.filter((entry) => entry.from !== 'skill' && !own.some((mine) => mine.name === entry.name)).length;

/** The field after an entry was chosen: "/name " in front, what was written (but not a half typed command) behind it. */
export function withCommand(text, name) {
  const rest = readSlash(text) ? '' : text.replace(/^\/\S+\s?/, '');
  return `/${name} ${rest}`;
}

// ---------- Pictures ----------

/** Why one more picture does not fit: 'many' | 'kind' | 'big' | 'all', or '' when it does. */
export function pictureProblem(have, next) {
  if (have.length >= LIMITS.pictures) return 'many';
  if (!PICTURE_TYPES.includes(next.mime)) return 'kind';
  if (next.size > LIMITS.pictureBytes) return 'big';
  return have.reduce((sum, picture) => sum + picture.size, next.size) > LIMITS.allBytes ? 'all' : '';
}
/** The bytes behind a base64 text (pictures that come back from a stopped queue have no size). */
export const base64Size = (text) => Math.floor((text.length * 3) / 4) - (text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0);

// ---------- Model and thinking ----------

const LEVELS = Object.freeze(['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
/** The levels a model offers, in their natural order. One level alone is no choice. */
export function levelsOf(model) {
  const list = LEVELS.filter((level) => model?.thinking?.includes(level));
  return list.length > 1 ? list : [];
}
/** The level that stays when the model changes: the same one if the new model has it, else automatic, else its first. */
export function levelFor(model, level) {
  const list = levelsOf(model);
  if (!list.length || list.includes(level)) return level;
  return list.includes('auto') ? 'auto' : list[0];
}

/** Percent of the conversation's room that is left, or null when omp has not said it yet. */
export function roomLeft(context) {
  if (!context || !Number.isFinite(context.percent)) return null;
  return Math.max(0, Math.min(100, Math.round(100 - context.percent)));
}
