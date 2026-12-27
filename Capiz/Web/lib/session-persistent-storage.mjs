// Capiz (P10): a synchronous, persistent Web-Storage stand-in for the native app.
//
// The app's web view uses a NON-persistent WebKit data store (nothing is written under ~/Library),
// so sessionStorage / localStorage / IndexedDB vanish when Capiz quits. Modules whose callers
// use the synchronous Storage API (composer drafts, rewind recovery, the session-menu tab) read and
// write this object instead in native mode. It keeps an in-memory copy and writes it through to
// chrome.storage.local (the native DataStore under the app's data folder) under one key, debounced.
//
// The copy is loaded before any importer runs (a bounded top-level await), so a synchronous
// getItem() right after startup already sees what the previous run saved. Outside Capiz the
// object is never used (`persistentStorageFor(fallback)` returns the fallback) and nothing loads.
//
// MIT, part of the Capiz adaptation of the Hermes Browser Extension.

import { IS_CAPIZ } from './studio-native.mjs';

export const STUDIO_WEB_STORAGE_KEY = 'hs.webStorage.v1';
const FLUSH_DELAY_MS = 400;
const HYDRATE_TIMEOUT_MS = 1500;
const MAX_ENTRIES = 300;
const MAX_TOTAL_CHARS = 6_000_000;

const cache = new Map();
let flushTimer = null;
let dirty = false;

function storageArea() {
  const area = globalThis.chrome?.storage?.local;
  return area && typeof area.get === 'function' && typeof area.set === 'function' ? area : null;
}

async function hydrate() {
  const area = storageArea();
  if (!area) return;
  const stored = await area.get(STUDIO_WEB_STORAGE_KEY);
  const entries = stored?.[STUDIO_WEB_STORAGE_KEY];
  if (!entries || typeof entries !== 'object') return;
  for (const [key, value] of Object.entries(entries)) {
    // A value written during a slow load is newer than the saved one.
    if (typeof value === 'string' && !cache.has(key)) cache.set(key, value);
  }
}

function trim() {
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  let total = 0;
  for (const [key, value] of cache) total += key.length + value.length;
  // Oldest first: drafts and recovery notes are only useful while recent.
  while (total > MAX_TOTAL_CHARS && cache.size) {
    const [key, value] = cache.entries().next().value;
    total -= key.length + value.length;
    cache.delete(key);
  }
}

function flush() {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (!dirty) return;
  dirty = false;
  const area = storageArea();
  if (!area) return;
  try {
    const written = area.set({ [STUDIO_WEB_STORAGE_KEY]: Object.fromEntries(cache) });
    if (written && typeof written.catch === 'function') written.catch(() => { dirty = true; });
  } catch {
    dirty = true;
  }
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(flush, FLUSH_DELAY_MS);
}

/** Storage-compatible object (getItem/setItem/removeItem/key/length/clear) backed by the app's data folder. */
export const studioPersistentStorage = Object.freeze({
  getItem(key) {
    const value = cache.get(String(key));
    return value === undefined ? null : value;
  },
  setItem(key, value) {
    const name = String(key);
    cache.delete(name);
    cache.set(name, String(value));
    trim();
    scheduleFlush();
  },
  removeItem(key) {
    if (cache.delete(String(key))) scheduleFlush();
  },
  key(index) {
    return [...cache.keys()][Number(index)] ?? null;
  },
  get length() {
    return cache.size;
  },
  clear() {
    if (!cache.size) return;
    cache.clear();
    scheduleFlush();
  },
  /** Write pending changes now (also runs on pagehide). */
  flush,
});

/** The storage a P10 module should use: the persistent stand-in in Capiz, else `fallback`. */
export function persistentStorageFor(fallback = null) {
  return IS_CAPIZ ? studioPersistentStorage : fallback;
}

/** Resolves once the saved copy has been loaded (immediately outside Capiz). */
export const studioStorageReady = IS_CAPIZ
  ? Promise.race([
    hydrate().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, HYDRATE_TIMEOUT_MS)),
  ])
  : Promise.resolve();

if (IS_CAPIZ) {
  try {
    globalThis.addEventListener?.('pagehide', () => flush());
    globalThis.document?.addEventListener?.('visibilitychange', () => {
      if (globalThis.document?.visibilityState === 'hidden') flush();
    });
  } catch {
    /* non-DOM environment */
  }
  // Bounded: never blocks module evaluation for more than HYDRATE_TIMEOUT_MS, never throws.
  try {
    await studioStorageReady;
  } catch {
    /* start empty */
  }
}
