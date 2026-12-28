// Capiz › Code: what the side panel shows, worked out from the shapes of CODE-PLAN.md 7.3. No DOM, no bridge, no texts;
// tested in tests/code/web/view-b4.test.mjs.

import { byRequest, isBusy, lastRequest, resultOf } from './model.mjs';

const EDITS = new Set(['edit', 'write', 'patch', 'apply_patch', 'multi_edit', 'create']);
/** What a page is made of. */
const PAGE_FILE = /\.(?:html?|css|m?js|svg|json|png|jpe?g|gif|webp|avif|ico)$/i;
const IS_PAGE = /\.html?$/i;

// ---------- Which request ----------

/**
 * The request that the changes and the checks are about: { request, result, running, older, gone }. A wanted number wins;
 * else the running one, else the newest with a result. `older`: there is a newer one to go to.
 */
export function shownRequest(open, wanted = null) {
  const items = open?.items || [];
  const last = lastRequest(items);
  const busy = isBusy(open?.session?.phase) && open.session.phase !== 'restoring';
  const newest = busy ? last : resultOf(items)?.request ?? last;
  const request = Number.isFinite(wanted) && wanted ? wanted : newest;
  const running = busy && request === last;
  const result = request ? resultOf(items, request) : null;
  return { request, result: running && !result ? null : result, running, older: Boolean(request) && request < newest, gone: Boolean(result?.gone) };
}

/** The words that began a request. */
export function wordsOf(items, request) {
  for (const item of items || []) if (item.kind === 'user' && item.request === request) return item.text;
  return '';
}

/** The files a request has written so far, from its own steps: [{ path, add, del }]. Only what oh-my-pi reports, not a comparison. */
export function writtenSoFar(items, request) {
  const files = new Map();
  for (let i = (items?.length || 0) - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (Number.isFinite(item.request) && item.request < request) break;
    if (item.kind !== 'step' || item.request !== request || item.state !== 'done' || !item.target) continue;
    if (!EDITS.has(item.tool) && !item.add && !item.del) continue;
    const now = files.get(item.target) || { path: item.target, add: 0, del: 0 };
    files.set(item.target, { ...now, add: now.add + (item.add || 0), del: now.del + (item.del || 0) });
  }
  return [...files.values()].reverse();
}

/** A mark that changes whenever files of the project may have changed: the preview is loaded again when it does. */
export function lastWrite(open) {
  const items = open?.items || [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'result') return `${item.id}:${item.gone ? 'back' : item.state}`;
    if (item.kind === 'step' && item.state === 'done' && (EDITS.has(item.tool) || item.add || item.del)) return item.id;
  }
  return '';
}

/** A file of a step as it is named in the project; '' for one that lies outside. */
function inProject(target) {
  const path = String(target || '').trim().replace(/^(?:\.\/)+/, '');
  return /^[/~]|^[a-z][a-z0-9+.-]+:/i.test(path) || path.split('/').includes('..') ? '' : path;
}

/**
 * What the running request does with the page `path` right now ('': none is on show, or one of a server), from its own steps and
 * those of its helpers: { building: it writes a file of it, page: it writes or wrote a page, looking: id of the step in which it looks at it }.
 */
export function pageWork(open, path = '') {
  const work = { building: false, page: false, looking: '' };
  const items = open?.items || [];
  if (!isBusy(open?.session?.phase) || open.session.phase === 'restoring') return work;
  const request = lastRequest(items);
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (Number.isFinite(item.request) && item.request < request) break;
    if (item.kind !== 'step') continue;
    const active = item.state === 'writing' || item.state === 'running';
    if (item.tool === 'check_page') {
      if (active && path && (!item.target || inProject(item.target) === path)) work.looking ||= item.id;
    } else if (EDITS.has(item.tool) && (active || item.state === 'done')) {
      const files = String(item.target || '').split(', ').map(inProject).filter((file) => PAGE_FILE.test(file));
      if (files.some((file) => IS_PAGE.test(file))) work.page = true;
      if (active && files.some((file) => !path || !IS_PAGE.test(file) || file === path)) work.building = true;
    }
  }
  return work;
}

/** What a look at the page found, as short lines from the end of its step: { list, more }. */
export function findingsOf(step, max = 6) {
  const lines = String(step?.tail || '').split('\n').map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  return { list: lines.slice(0, max), more: Math.max(0, lines.length - max) };
}

// ---------- Files ----------

/** "help/index.html" → { name: 'index.html', folder: 'help' }. */
/** git's own data: Capiz notices only that some of it is gone. */
export const isGitData = (path) => /(^|\/)\.git$/.test(String(path || ''));
export function fileParts(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  return { name: parts.pop() || '', folder: parts.join('/') };
}

/**
 * The page that opens by itself: the one that was open last, else the start page, else the only one. A running server never
 * opens by itself (plan 6.5: only after a click), so when there is one the person chooses.
 */
export function pageToOpen({ pages = [], ports = [] } = {}, remembered = '') {
  if (remembered && pages.includes(remembered)) return remembered;
  if (ports.length) return null;
  if (pages.includes('index.html')) return 'index.html';
  return pages.length === 1 ? pages[0] : null;
}

// ---------- Checks ----------

/** The checks of a result, with those that only the last answer of checks.run knows. */
export function mergeChecks(checks, answered) {
  const list = [...(checks || [])];
  const known = new Set(list.map((check) => check.id));
  for (const check of answered || []) if (!known.has(check.id)) list.push(check);
  return list;
}

/** Those that ran by themselves and those that wait for a click, each in its order. */
export function splitChecks(checks) {
  const own = [];
  const onClick = [];
  for (const check of checks || []) (check.onClick ? onClick : own).push(check);
  return { own, onClick };
}

/** A note as one short line and the rest (the output of a test run is long): { line, more }. */
export function splitNote(note, max = 220) {
  const text = String(note || '').trim();
  const lines = text.split('\n');
  if (lines.length === 1 && text.length <= max) return { line: text, more: '' };
  const first = lines.find((line) => line.trim()) || '';
  return { line: first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first.trim(), more: text };
}

// ---------- History ----------

/** Why nothing can be set back right now: '' when it can, else 'busy' | 'other' | 'going' | 'broken' | 'gone'. */
export function whyNotBack(state) {
  const session = state.open?.session;
  if (!session) return 'busy';
  if (state.projects.find((entry) => entry.id === session.project)?.missing) return 'gone';
  if (session.phase === 'restoring') return 'going';
  if (session.phase === 'broken') return 'broken';
  if (isBusy(session.phase)) return 'busy';
  return state.sessions.some((entry) => entry.project === session.project && entry.id !== session.id && isBusy(entry.phase)) ? 'other' : '';
}

/** 'today' | 'yesterday' | '' (older). Days as on the calendar of this Mac. */
export function dayName(at, now = Date.now()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (at >= start.getTime()) return 'today';
  start.setDate(start.getDate() - 1);                              // not 24 hours: two days a year are longer or shorter
  return at >= start.getTime() ? 'yesterday' : '';
}
const dayKey = (at) => { const day = new Date(at); return `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`; };

/** The requests whose work is in the files now, oldest first. A copy that going back made says where it went (`to`). */
function inFiles(steps) {
  const before = new Map();
  let line = [];
  for (const step of steps) {
    before.set(step.request, line);
    line = !step.undo ? [...line, step.request] : before.get(step.to) || line.filter((request) => request < step.to);
  }
  return new Set(line);
}

/**
 * The line of requests, oldest first:
 *   { type: 'day', at } · { type: 'copy', request, at, undo, aside, here } · { type: 'request', request, session, at, text,
 *   files, state, checks, aside, copied, now } · { type: 'here' }
 * A copy stands before its request, because it was made before it. `aside`: set back, or a copy that going back made itself.
 * `here` is where the project is now: after the last request that still counts, or at the copy that was gone back to.
 */
export function historyRows(points, { open = null, sessions = [], max = 60 } = {}) {
  const groups = new Map(byRequest(open?.items || []).filter((group) => Number.isFinite(group.request)).map((group) => [group.request, group]));
  const steps = [...(points || [])].sort((a, b) => a.request - b.request).map((point) => ({ ...point, copied: true }));
  const known = new Set(steps.map((step) => step.request));
  const oldest = steps[0]?.request ?? 0;
  // A request without a copy still belongs into the line; it only has no way back.
  if (steps.length) {
    for (const [request, group] of groups) {
      if (request > oldest && !known.has(request) && group.first) steps.push({ request, session: open.id, at: group.first.at, text: group.first.text, files: group.result?.files || 0, undo: false, copied: false });
    }
    steps.sort((a, b) => a.request - b.request);
  }
  const hidden = Math.max(0, steps.length - max);
  const counts = inFiles(steps);
  const running = open?.session && isBusy(open.session.phase) && open.session.phase !== 'restoring' ? lastRequest(open.items) : 0;

  const rows = [];
  for (const step of steps.slice(hidden)) {
    if (step.undo) { rows.push({ type: 'copy', request: step.request, at: step.at, undo: true, aside: true }); continue; }
    const group = step.session === open?.id ? groups.get(step.request) : null;
    const last = group ? null : sessions.find((entry) => entry.id === step.session)?.last;
    const told = group?.result || (last?.request === step.request ? last : null);
    if (step.copied) rows.push({ type: 'copy', request: step.request, at: step.at, undo: false, aside: false });
    rows.push({
      type: 'request', request: step.request, session: step.session, at: step.at, text: step.text, files: told?.files ?? step.files,
      state: told?.state || '', checks: countOf(group?.result, last?.request === step.request ? last : null), aside: !counts.has(step.request), copied: step.copied, now: step.request === running,
    });
  }

  // Where the project is now.
  let place = -1;
  rows.forEach((row, index) => { if (row.type === 'request' && !row.aside) place = index; });
  if (rows[place + 1]?.type === 'copy' && !rows[place + 1].undo && rows[place + 2]?.aside) { place += 1; rows[place].here = true; }
  for (let i = place + 1; i < rows.length; i += 1) rows[i].aside = true;
  if (rows.length && !rows[place]?.now) rows.splice(place + 1, 0, { type: 'here' });

  // Days, for what is on the main line and beside it alike.
  const out = [];
  let day = '';
  rows.forEach((row) => {
    if (row.at && dayKey(row.at) !== day) { day = dayKey(row.at); out.push({ type: 'day', at: row.at }); }
    out.push(row);
  });
  return { rows: out, hidden };
}
function countOf(result, last) {
  if (result) { const count = { ok: 0, look: 0, skipped: 0 }; for (const check of result.checks || []) if (check.state in count) count[check.state] += 1; return count; }
  return last ? { ok: last.ok || 0, look: last.look || 0, skipped: last.skipped || 0 } : null;
}

/** The copy that brings the newer version back: the newest one, when going back made it and this did not bring it back already. Else null. */
export function wayForward(points, open) {
  let newest = null;
  for (const point of points || []) if (!newest || point.request > newest.request) newest = point;
  const forward = points?.find((point) => point.request === newest?.to)?.undo;
  return newest?.undo && !forward && (open?.items || []).some((item) => item.gone && item.request < newest.request) ? newest : null;
}

/** What going back changes: without the files that the person changed since then, unless those are to be set back too. */
export function plannedFiles({ back = [], yours = [] } = {}, replaceYours = false) {
  const own = new Set(yours);
  if (!replaceYours) return back.filter((change) => !own.has(change.path));
  const known = new Set(back.map((change) => change.path));
  return [...back, ...yours.filter((path) => !known.has(path)).map((path) => ({ path, kind: 'changed', binary: false }))];
}
