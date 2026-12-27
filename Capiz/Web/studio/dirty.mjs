// Capiz: the unsaved-changes registry (DESIGN-3 §10.1). Pure: no DOM at import time, so node tests load it.
//
// Editors that can hold unsaved work register here (kit.sheet does it for sheets given `isDirty`; inline editors call
// register themselves). Native asks `window.__hsApp.unsavedChanges()` (chat-core → list()) before quitting or closing,
// with its own 1.5 s timeout; this module keeps its own side cheap and safe:
//  - an `isDirty` that throws, returns anything but `true` (a promise, "yes", 1) or runs past the time budget counts as
//    clean, so a broken or hostile page can never block quit;
//  - ids are short and plain ([A-Za-z0-9._:-], ≤ 64), labels and places are cleaned text (≤ 64), at most 50 entries;
//  - `hs:dirty-changed {count}` is sent when a registration changes or an editor calls touch() (coalesced).
// Labels are Capiz's own strings filled with agent names; native validates them again (AppLifetime.swift).

import { stripInvisibles } from '../lib/text-safety.mjs';

export const DIRTY_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
export const DIRTY_TEXT_MAX = 64;
export const DIRTY_MAX_ENTRIES = 50;
/** Total time list() may spend in isDirty callbacks; entries not reached in time count as clean. */
export const DIRTY_BUDGET_MS = 250;

function cleanText(value) {
  const text = stripInvisibles(String(value ?? '').slice(0, DIRTY_TEXT_MAX * 8)).replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > DIRTY_TEXT_MAX ? `${chars.slice(0, DIRTY_TEXT_MAX - 1).join('').trimEnd()}…` : text;
}

function defaultEmit(detail) {
  const target = globalThis.window;
  if (!target || typeof target.dispatchEvent !== 'function' || typeof globalThis.CustomEvent !== 'function') return;
  try { target.dispatchEvent(new globalThis.CustomEvent('hs:dirty-changed', { detail })); } catch { /* never break an editor */ }
}

/**
 * A registry. deps: emit(detail) (default: window event 'hs:dirty-changed'), now() (ms clock), budgetMs,
 * schedule(fn) (coalescing; default queueMicrotask).
 */
export function createDirtyRegistry({ emit = defaultEmit, now = () => Date.now(), budgetMs = DIRTY_BUDGET_MS, schedule = (fn) => queueMicrotask(fn) } = {}) {
  const entries = new Map();
  let pending = false;
  let lastCount = -1;

  function evaluate() {
    const started = now();
    const out = [];
    for (const entry of entries.values()) {
      if (now() - started > budgetMs) break;
      let dirty = false;
      try { dirty = entry.isDirty() === true; } catch { dirty = false; }
      if (dirty) out.push({ id: entry.id, label: entry.label, where: entry.where });
    }
    return out;
  }

  function changed({ force = false } = {}) {
    if (pending) return;
    pending = true;
    schedule(() => {
      pending = false;
      const count = evaluate().length;
      if (!force && count === lastCount) return;
      lastCount = count;
      try { emit({ count }); } catch { /* listeners never break the registry */ }
    });
  }

  return {
    /** Register an editor. Returns unregister(). Re-using an id replaces the older entry (its unregister is then a no-op). */
    register({ id, label = '', where = '', isDirty, focus } = {}) {
      const key = String(id ?? '');
      if (!DIRTY_ID_RE.test(key)) throw new TypeError('dirty.register: id must be 1-64 of [A-Za-z0-9._:-]');
      if (typeof isDirty !== 'function') throw new TypeError('dirty.register: isDirty must be a function');
      if (!entries.has(key) && entries.size >= DIRTY_MAX_ENTRIES) throw new RangeError('dirty.register: too many editors');
      const token = {};
      entries.set(key, { id: key, label: cleanText(label), where: cleanText(where), isDirty, focus: typeof focus === 'function' ? focus : null, token });
      changed({ force: true });
      return () => {
        const current = entries.get(key);
        if (!current || current.token !== token) return false;
        entries.delete(key);
        changed({ force: true });
        return true;
      };
    },
    /** Editors whose isDirty() returns exactly true right now: [{id, label, where}]. */
    list: () => evaluate(),
    /** Brings that editor forward (its focus callback). false when unknown or the callback throws. */
    focus(id) {
      const entry = entries.get(String(id ?? ''));
      if (!entry || !entry.focus) return false;
      try { entry.focus(); return true; } catch { return false; }
    },
    /** An editor's dirty state may have changed (typing): re-count and emit when the count moved. */
    touch: () => changed(),
    /** Number of registrations (dirty or not). */
    size: () => entries.size,
    has: (id) => entries.has(String(id ?? '')),
  };
}

/** The app-wide registry. */
export const dirty = createDirtyRegistry();
export default dirty;
