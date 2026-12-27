// Capiz: page-owned storage (BUILD-PLAN §4.7).
//
//  pageStore(id)  small values in chrome.storage.local (the native shim keeps them in Capiz's data folder),
//                 keys 'hs.page.<id>.<key>', values ≤ 256 KB of JSON.
//  pageBlob(id)   larger JSON documents (≤ 8 MB, e.g. the Library index) through the native files.put/get ops;
//                 an index entry 'hs.blob.<id>.<name>' in chrome.storage.local points at the stored file.
//  studioStore    shell state, keys 'hs.studio.<key>' (the rows of the sidebar, scope, start page).
//
// Outside Capiz (tests, a plain browser) both fall back to an in-memory map. Nothing here logs values.

const VALUE_LIMIT = 256 * 1024;
const BLOB_LIMIT = 8 * 1024 * 1024;
const memory = new Map();

function area() {
  const local = globalThis.chrome?.storage?.local;
  return local && typeof local.get === 'function' && typeof local.set === 'function' ? local : null;
}

function nativeCall(op, args) {
  const native = globalThis.HSNative;
  if (!native || typeof native.call !== 'function') return null;
  return native.call(op, args);
}

function safeId(value) {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) throw new Error(`Invalid storage id: ${id || '(empty)'}`);
  return id;
}

function encodedSize(value) {
  try { return new TextEncoder().encode(JSON.stringify(value)).length; } catch { return Number.POSITIVE_INFINITY; }
}

async function readKey(key, fallback) {
  const local = area();
  if (!local) return memory.has(key) ? structuredCloneSafe(memory.get(key)) : fallback;
  try {
    const found = await local.get([key]);
    return found && Object.prototype.hasOwnProperty.call(found, key) && found[key] !== undefined ? found[key] : fallback;
  } catch {
    return fallback;
  }
}

async function writeKey(key, value) {
  const local = area();
  if (!local) {
    memory.set(key, structuredCloneSafe(value));
    return;
  }
  await local.set({ [key]: value });
}

async function removeKey(key) {
  const local = area();
  if (!local) {
    memory.delete(key);
    return;
  }
  await local.remove([key]);
}

function structuredCloneSafe(value) {
  if (value === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
}

function keyed(prefix) {
  return {
    async get(key, fallback = undefined) {
      return readKey(`${prefix}.${safeId(key)}`, fallback);
    },
    async set(key, value) {
      if (value === undefined) return removeKey(`${prefix}.${safeId(key)}`);
      if (encodedSize(value) > VALUE_LIMIT) throw new Error('This value is too large for page storage (256 KB).');
      return writeKey(`${prefix}.${safeId(key)}`, value);
    },
    async remove(key) {
      return removeKey(`${prefix}.${safeId(key)}`);
    },
  };
}

/** Small per-page values: get(key, fallback) / set(key, value) / remove(key). */
export function pageStore(pageId) {
  return keyed(`hs.page.${safeId(pageId)}`);
}

/** Shell values ('hs.studio.<key>'). */
export const studioStore = keyed('hs.studio');

function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(String(b64 || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

let replaceSupported = null; // files.replace: null = not tried yet, then true/false for this launch

/** Larger JSON documents (≤ 8 MB each): read(name) / write(name, object) / remove(name). */
export function pageBlob(pageId) {
  const page = safeId(pageId);
  const indexKey = (name) => `hs.blob.${page}.${safeId(name)}`;
  return {
    async read(name) {
      const entry = await readKey(indexKey(name), null);
      if (!entry) return null;
      if (entry.inline !== undefined) return structuredCloneSafe(entry.inline);
      const pending = nativeCall('files.get', { id: entry.id });
      if (!pending) return null;
      try {
        const file = await pending;
        if (!file || typeof file.base64 !== 'string') return null;
        return JSON.parse(base64ToUtf8(file.base64));
      } catch {
        return null;
      }
    },
    async write(name, object) {
      const text = JSON.stringify(object ?? null);
      const size = new TextEncoder().encode(text).length;
      if (size > BLOB_LIMIT) throw new Error('This document is too large for page storage (8 MB).');
      const key = indexKey(name);
      const previous = await readKey(key, null);
      const base64 = utf8ToBase64(text);
      // In place when the native layer offers files.replace {id, base64, mime} (same id, no new attachments folder per
      // write; P-library hook 7). Older native builds answer "Unknown bridge op": then a new file, old one deleted.
      if (previous?.id && replaceSupported !== false) {
        const replacing = nativeCall('files.replace', { id: previous.id, base64, mime: 'application/json' });
        if (replacing) {
          try {
            const stored = await replacing;
            if (stored && (stored.id === previous.id || stored === true)) {
              replaceSupported = true;
              await writeKey(key, { id: previous.id, size, at: Date.now() });
              return;
            }
          } catch (error) {
            if (/Unknown bridge op/i.test(String(error?.message || error))) replaceSupported = false;
            // any other failure (the file went missing): fall through to a fresh copy
          }
        }
      }
      const pending = nativeCall('files.put', { name: `${page}-${safeId(name)}.json`, base64, mime: 'application/json' });
      if (!pending) {
        await writeKey(key, { inline: JSON.parse(text), size, at: Date.now() });
        return;
      }
      const stored = await pending;
      if (!stored || !stored.id) throw new Error('Capiz could not store this document.');
      await writeKey(key, { id: stored.id, size, at: Date.now() });
      if (previous?.id && previous.id !== stored.id) {
        try { await nativeCall('files.delete', { id: previous.id }); } catch { /* the old copy stays; harmless */ }
      }
    },
    async remove(name) {
      const key = indexKey(name);
      const previous = await readKey(key, null);
      await removeKey(key);
      if (previous?.id) {
        try { await nativeCall('files.delete', { id: previous.id }); } catch { /* already gone */ }
      }
    },
  };
}

export const STORE_LIMITS = Object.freeze({ value: VALUE_LIMIT, blob: BLOB_LIMIT });
