// Capiz › Code: what the start page and the set-up card show (no DOM, no bridge; tests/code/web/view-b3.test.mjs).

import { cannotSetUp, needsSetup, setupView } from '../../mac-models.mjs';
import { isBusy, sortSessions } from './model.mjs';

/** oh-my-pi is there and only a newer one is being looked for or loaded: that is no reason to show the set-up again. */
export const isOnlyUpdate = (setup, omp) => (!setup || setup.step === 'omp') && Boolean(omp?.version) && ['looking', 'downloading', 'checking', 'failed'].includes(omp.state);

const LOADING = ['looking', 'downloading', 'checking'];
const hasReached = (omlx) => ['ready', 'loading', 'needs-key', 'bad-key'].includes(omlx?.state);
/** Beside the steps for the oMLX app Capiz can offer its own one (`mac`: the state of mac-models.mjs, null without it). */
export const mayHaveOwn = (mac) => Boolean(mac) && !['own', 'other'].includes(mac.use) && !cannotSetUp(mac);

/**
 * What the card of the set-up (mac-models.mjs) has to show instead of the steps, or null: then the steps are right. It shows when Capiz can bring
 * what is missing: nobody has the oMLX app, or Capiz's own is chosen. Beside the app it shows a job where the app does not answer, and its offer only to
 * somebody who asked for that (`instead` true; false: back to the app, or without one to the search for an oMLX of his own; null: neither).
 */
export function sharedState({ mac, setup, omp = {}, omlx = {}, instead = null }) {
  // Without the app somebody may have started an oMLX all the same: first Capiz has a look.
  const nobody = () => instead !== false && mac.use === 'none' && !hasReached(omlx) && !(setup.step === 'omlx' && ['unknown', 'searching'].includes(omlx.state));
  const appWorks = omlx.state === 'ready' ? omlx.models?.length > 0 : ['loading', 'searching', 'unknown'].includes(omlx.state);
  const beside = () => instead ?? (Boolean(mac.job) && !appWorks);
  // Another engine is used: whoever wants Capiz's own instead finds it on the page Models.
  if (!mac || mac.use === 'other' || !setup || !(mac.use === 'own' || beside() || nobody())) return null;
  const works = ['running', 'checking', 'waiting'].includes(mac.job?.state);
  // oh-my-pi is being loaded without a job, or GitHub no longer has it: only the steps know how far it is, and the way to the newest one.
  if (setup.step === 'omp' && !works && (LOADING.includes(omp.state) || omp.error === 'gone')) return null;
  // It came that way after all: the job only waits for the click to go on.
  if (mac.job?.error === 'omp_failed' && mac.omp) return { ...mac, job: { ...mac.job, state: 'stopped', error: undefined } };
  return (mac.use === 'own' ? needsSetup(mac, 'code') : setupView(mac, 'code').id !== 'none') ? mac : null;
}

/** The step that is shown. Somebody who looks for an oMLX of his own sees how that went, with the port, also while oh-my-pi is missing. */
export const shownStep = ({ mac, setup, omp = {}, omlx = {}, instead = null }) => (instead === false && mac?.use === 'none' && setup.step === 'omp' && !LOADING.includes(omp.state) && !hasReached(omlx) ? 'omlx' : setup.step);

/**
 * The picture of the set-up card: { id, error, share }. id: omp-get · omp-look · omp-load · omp-check · omp-failed ·
 * omlx-look · omlx-failed · own-look · own-off · other-look · other-off · key · model · model-none. error is a code of section 8, or ''.
 * `own`: Capiz's own oMLX is chosen. It is started again, never opened, and never asks for a key.
 * `other`: another engine is. It is never opened either, and Capiz has no key for it.
 */
export function setupScreen(state, own = state.omlx?.own === true, step = state.ui?.setup?.step, other = Boolean(state.omlx?.other)) {
  const { omp = {}, omlx = {}, prefs = {} } = state;
  if (step === 'omp') {
    const id = { looking: 'omp-look', downloading: 'omp-load', checking: 'omp-check', failed: 'omp-failed' }[omp.state] || 'omp-get';
    return { id, error: id === 'omp-failed' ? omp.error || 'bad_request' : '', share: shareOf(omp) };
  }
  if (other && (step === 'omlx' || step === 'key')) {
    if (['unknown', 'searching', undefined].includes(omlx.state)) return { id: 'other-look', error: '', share: 0 };
    return { id: 'other-off', error: omlx.error || { missing: 'omlx_other', 'needs-key': 'needs_key', 'bad-key': 'bad_key' }[omlx.state] || 'omlx_off', share: 0 };
  }
  if (own && (step === 'omlx' || step === 'key')) return { id: omlx.own !== true || ['unknown', 'searching'].includes(omlx.state) ? 'own-look' : 'own-off', error: '', share: 0 };
  if (step === 'omlx') {
    if (omlx.state === 'off' || omlx.state === 'missing') return { id: 'omlx-failed', error: omlx.error || (omlx.state === 'off' ? 'omlx_off' : 'omlx_missing'), share: 0 };
    return { id: 'omlx-look', error: '', share: 0 };
  }
  if (step === 'key') return { id: 'key', error: omlx.state === 'bad-key' ? 'bad_key' : '', share: 0 };
  const models = omlx.models || [];
  if (!models.length) return other && omlx.state === 'loading' ? { id: 'other-off', error: 'busy', share: 0 } : { id: 'model-none', error: '', share: 0 };
  return { id: 'model', error: ['no_memory', 'busy', 'no_model'].includes(omlx.error) ? omlx.error : prefs.model ? 'no_model' : '', share: 0 };
}

/** How much of the file is here, from 0 to 1. */
export function shareOf({ got, size } = {}) {
  return size > 0 && got > 0 ? Math.min(1, got / size) : 0;
}

/** The model that is marked at first: the one picked before, else one that is ready now, else the first. */
export function firstModel(models, picked = '') {
  return (models || []).find((model) => model.id === picked) || (models || []).find((model) => model.loaded) || (models || [])[0] || null;
}

/** A port as a number, or null when it is none. */
export function portOf(text) {
  const value = String(text ?? '').trim();
  if (!/^\d{1,5}$/.test(value)) return null;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : null;
}
/** The key as it is sent (1 to 512 printable ASCII characters without a space), or null. */
export function keyOf(text) {
  const value = String(text ?? '').trim();
  return /^[\x21-\x7e]{1,512}$/.test(value) ? value : null;
}

/**
 * The projects, last used first, each with what its card says: { project, sessions, next, mark }. next is the conversation a
 * click opens (one that waits for the person comes first), mark: 'waiting' | 'working' | 'new' | ''.
 */
export function projectCards(projects, sessions) {
  const byProject = new Map();
  for (const session of sessions || []) { if (!byProject.has(session.project)) byProject.set(session.project, []); byProject.get(session.project).push(session); }
  return [...(projects || [])].sort((a, b) => (b.updated || 0) - (a.updated || 0)).map((project) => {
    const list = sortSessions(byProject.get(project.id));
    const mark = list.some((session) => session.asks > 0) ? 'waiting' : list.some((session) => isBusy(session.phase)) ? 'working' : list.some((session) => session.unread) ? 'new' : '';
    return { project, sessions: list, next: list[0] || null, mark };
  });
}
/** Cards whose name or place has the text. */
export function findCards(cards, text) {
  const want = String(text || '').trim().toLocaleLowerCase();
  return want ? cards.filter(({ project }) => `${project.name}\n${project.place}`.toLocaleLowerCase().includes(want)) : cards;
}

// ---------- The drawn cover: a small map whose hills come from the project's id, always the same for the same project ----------
const WIDE = 264;
const HIGH = 104;
const CELL = 6;
function dice(seed) {
  let value = 2166136261;
  for (const char of String(seed)) value = Math.imul(value ^ char.codePointAt(0), 16777619);
  return () => {
    value = Math.imul(value ^ (value >>> 15), 2246822507) + 0x6d2b79f5 | 0;
    const mixed = Math.imul(value ^ (value >>> 13), 3266489909);
    return ((mixed ^ (mixed >>> 16)) >>> 0) / 4294967296;
  };
}
/** { width, height, lines: [path, …] from low to high, top: [x, y] }. */
export function coverOf(seed) {
  const roll = dice(seed);
  const hills = Array.from({ length: 4 }, (_, i) => ({ x: (0.12 + 0.25 * i + 0.14 * roll()) * WIDE, y: (0.15 + 0.7 * roll()) * HIGH, wide: 34 + 40 * roll(), high: 24 + 24 * roll(), up: 0.45 + 0.55 * roll() }));
  const main = hills[Math.floor(roll() * 4)];
  main.up = 1.35;
  const height = (x, y) => hills.reduce((sum, hill) => sum + hill.up * Math.exp(-(((x - hill.x) / hill.wide) ** 2) - (((y - hill.y) / hill.high) ** 2)), 0);
  const across = WIDE / CELL;
  const down = Math.ceil(HIGH / CELL) + 1;
  const grid = Array.from({ length: down + 1 }, (_, r) => Array.from({ length: across + 1 }, (_unused, c) => height(c * CELL, r * CELL)));
  const flat = grid.flat();
  const low = Math.min(...flat);
  const top = Math.max(...flat);
  const lines = [];
  for (let level = 1; level <= 8; level += 1) {
    const at = low + ((top - low) * level) / 9;
    let path = '';
    for (let r = 0; r < down; r += 1) for (let c = 0; c < across; c += 1) {
      const a = grid[r][c]; const b = grid[r][c + 1]; const d = grid[r + 1][c + 1]; const e = grid[r + 1][c];
      const cut = [];
      if ((a > at) !== (b > at)) cut.push([c + (at - a) / (b - a), r]);
      if ((b > at) !== (d > at)) cut.push([c + 1, r + (at - b) / (d - b)]);
      if ((e > at) !== (d > at)) cut.push([c + (at - e) / (d - e), r + 1]);
      if ((a > at) !== (e > at)) cut.push([c, r + (at - a) / (e - a)]);
      for (let k = 0; k + 1 < cut.length; k += 2) path += `M${cut[k].map((v) => (v * CELL).toFixed(1)).join(' ')}L${cut[k + 1].map((v) => (v * CELL).toFixed(1)).join(' ')}`;
    }
    lines.push(path);
  }
  return { width: WIDE, height: HIGH, lines, top: [Math.round(main.x), Math.round(main.y)] };
}
