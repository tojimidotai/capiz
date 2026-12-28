// Capiz: the chats that were on screen last, so that going back to one shows it at once while Hermes is asked again.
//
// Pure module: no DOM, no storage. The copies live in this window's memory only and go with it; nothing is written
// anywhere. Each copy is one string, so a later change to the messages on screen cannot reach it.

export const KEPT_CHATS_MAX = 8;
export const KEPT_CHATS_MAX_CHARS = 6_000_000;

export function createKeptChats({ maxChats = KEPT_CHATS_MAX, maxChars = KEPT_CHATS_MAX_CHARS } = {}) {
  const kept = new Map(); // key → the rows as JSON, the last used one at the end
  const size = () => [...kept.values()].reduce((sum, text) => sum + text.length, 0);
  return {
    /** Keeps `rows` under `key`. True when the copy already said exactly the same. */
    keep(key, rows) {
      if (!key || !Array.isArray(rows)) return false;
      const before = kept.get(key);
      const text = JSON.stringify(rows);
      kept.delete(key);
      // One chat never fills the whole room: a very long one is asked from Hermes each time.
      if (text.length <= maxChars / 2) {
        kept.set(key, text);
        while (kept.size > maxChats || size() > maxChars) kept.delete(kept.keys().next().value);
      }
      return before === text;
    },
    /** A fresh copy of the rows, or null. */
    rows(key) {
      const text = kept.get(key);
      if (text === undefined) return null;
      kept.delete(key);
      kept.set(key, text);
      return JSON.parse(text);
    },
    forget(matches) {
      for (const key of [...kept.keys()]) if (matches(key)) kept.delete(key);
    },
    get count() { return kept.size; },
  };
}
