// Capiz › Library: the index and the indexer (DESIGN §6.11, memory-graph-inbox-library §4.4). No DOM; the
// gateway calls come in as functions, so node tests drive it with fakes.
//
// Per agent: GET /api/profiles/sessions?profile=<p>&limit=30&min_messages=1&archived=exclude&order=recent (the native
// ticket cannot read profile=all, so each agent is listed on its own). A chat is read again only when its marker
// (last activity + message count) changed: GET /api/sessions/{id}/messages?profile=<p>&limit=100&offset=N
// &order=oldest&include_compacted=true&inline_images=false, one page after another until a short page, one chat at a
// time. A page larger than 32 MB is skipped (the chat is marked partial). Every step checks the AbortSignal, so a scope
// change or hiding the page stops the run between pages; chats finished so far stay in the index.
//
// The index lives in Capiz's data folder (ctx.blob, native files.put; never in ~/Library or ~/.hermes, never sent
// anywhere). Document:
//   { v: 1, savedAt, profiles: { <agent>: { listedAt, total, covered, chats: { <session id>: {
//       m: marker, ti: title, la: last activity (ms), mc: messages, src: source, at: indexed at (ms), it: [items],
//       part?: 1 (cut at 400 items or a page too large), old?: 1 (found by "Scan older chats") } } } } }

import { extractChat, toMs } from './extract.mjs';

export const INDEX_VERSION = 1;
export const RECENT_LIMIT = 30;
export const PAGE_LIMIT = 100;
export const MAX_PAGES = 80;                    // 8,000 rows per chat at most
export const PAGE_BYTES_MAX = 32_000_000;       // the same per-page cap Hermes Desktop applies
export const MAX_CHATS_PER_PROFILE = 400;
export const INDEX_BYTES_BUDGET = 7_500_000;     // under pageBlob's 8 MB

function abortError() {
  try { return new DOMException('The operation was aborted.', 'AbortError'); } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
}

/** True for an abort (page hidden, scope changed, superseded run). */
export function isAbortError(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');
}

function checkSignal(signal) {
  if (signal?.aborted) throw abortError();
}

export function emptyIndex() {
  return { v: INDEX_VERSION, savedAt: 0, profiles: {} };
}

function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item && ['image', 'file', 'link'].includes(item.k) && typeof item.v === 'string' && item.v);
}

/** A stored document checked and repaired (unknown versions and broken parts are dropped). */
export function normalizeIndex(doc) {
  if (!doc || typeof doc !== 'object' || doc.v !== INDEX_VERSION || !doc.profiles || typeof doc.profiles !== 'object') return emptyIndex();
  const out = { v: INDEX_VERSION, savedAt: Number(doc.savedAt) || 0, profiles: {} };
  for (const [name, entry] of Object.entries(doc.profiles)) {
    if (!name || !entry || typeof entry !== 'object') continue;
    const chats = {};
    for (const [id, chat] of Object.entries(entry.chats || {})) {
      if (!id || !chat || typeof chat !== 'object') continue;
      chats[id] = {
        m: String(chat.m || ''), ti: String(chat.ti || ''), la: Number(chat.la) || 0, mc: Number(chat.mc) || 0,
        src: String(chat.src || ''), at: Number(chat.at) || 0, it: cleanItems(chat.it),
        ...(chat.part ? { part: 1 } : {}), ...(chat.old ? { old: 1 } : {}),
      };
    }
    out.profiles[name] = {
      listedAt: Number(entry.listedAt) || 0,
      total: Number.isFinite(Number(entry.total)) && entry.total !== null ? Number(entry.total) : null,
      covered: Number(entry.covered) || 0,
      chats,
    };
  }
  return out;
}

/** The entry for one agent (created when missing). */
export function profileEntry(index, name) {
  if (!index.profiles[name]) index.profiles[name] = { listedAt: 0, total: null, covered: 0, chats: {} };
  return index.profiles[name];
}

/** A chat's marker: when it was last active and how many rows it has. A change means "read it again". */
export function chatMarker(row) {
  const at = toMs(row?.last_active ?? row?.lastActive ?? row?.started_at ?? 0);
  const count = Number(row?.message_count ?? row?.messageCount ?? 0) || 0;
  return `${Math.round(at / 1000)}:${count}`;
}

/** Rows of a /api/profiles/sessions answer, shaped for the indexer (rows without an id are dropped). */
export function listRows(payload) {
  const rows = Array.isArray(payload?.sessions) ? payload.sessions : [];
  return rows.filter((row) => row && typeof row.id === 'string' && row.id).map((row) => ({
    id: row.id,
    title: String(row.title || row.preview || '').trim(),
    lastActive: toMs(row.last_active ?? row.started_at ?? 0),
    messageCount: Number(row.message_count) || 0,
    source: String(row.source || ''),
    pinned: Boolean(row.pinned),
    marker: chatMarker(row),
  }));
}

/**
 * Which listed chats need reading and which indexed chats are gone.
 * - todo: listed chats whose marker differs from the index (all of them with force), plus `forceIds` that are listed.
 * - gone: indexed chats missing from a recent list although they would have been in it (the list covered every chat,
 *   or they were active more recently than its oldest row): deleted or archived since. Pinned chats are left out of
 *   "oldest": Hermes appends pinned chats from outside the window (the pinned back-fill), so one old pinned chat must
 *   not make every chat between it and the window look deleted.
 */
export function planChats(entry, rows, { force = false, forceIds = [], recent = true, complete = false } = {}) {
  const forced = new Set(forceIds);
  const todo = rows.filter((row) => force || forced.has(row.id) || entry.chats[row.id]?.m !== row.marker);
  const gone = [];
  if (recent) {
    const listed = new Set(rows.map((row) => row.id));
    const windowRows = rows.filter((row) => !row.pinned);
    const oldest = windowRows.length ? Math.min(...windowRows.map((row) => row.lastActive || 0)) : Number.POSITIVE_INFINITY;
    for (const [id, chat] of Object.entries(entry.chats)) {
      if (listed.has(id)) continue;
      if (complete || (windowRows.length && (chat.la || 0) > oldest)) gone.push(id);
    }
  }
  return { todo, gone };
}

/**
 * All stored rows of one chat, oldest first. fetchPage({ profile, sessionId, offset, limit, signal }) → { messages,
 * tooLarge? }. Stops at a short page or after maxPages. Returns { rows, partial }.
 */
export async function readTranscript({ fetchPage, profile, sessionId, signal, pageLimit = PAGE_LIMIT, maxPages = MAX_PAGES }) {
  const rows = [];
  let partial = false;
  let offset = 0;
  for (let page = 0; page < maxPages; page += 1) {
    checkSignal(signal);
    const answer = await fetchPage({ profile, sessionId, offset, limit: pageLimit, signal });
    checkSignal(signal);
    if (answer?.tooLarge) {
      partial = true;
      offset += pageLimit;
      continue;
    }
    const messages = Array.isArray(answer?.messages) ? answer.messages : [];
    rows.push(...messages);
    if (messages.length < pageLimit) return { rows, partial };
    offset += messages.length;
  }
  return { rows, partial: true };
}

/** Store one chat's extraction under its marker. */
export function applyChat(entry, row, extraction, { at = Date.now(), older = false, partial = false } = {}) {
  const previous = entry.chats[row.id];
  entry.chats[row.id] = {
    m: row.marker || '',
    ti: row.title || previous?.ti || '',
    la: row.lastActive || previous?.la || 0,
    mc: row.messageCount || previous?.mc || 0,
    src: row.source || previous?.src || '',
    at,
    it: extraction.items,
    ...((extraction.partial || partial) ? { part: 1 } : {}),
    ...((older || previous?.old) ? { old: 1 } : {}),
  };
  return entry.chats[row.id];
}

/** Keep titles and activity of indexed chats current from a fresh list (no transcript read needed). */
export function refreshTitles(entry, rows) {
  for (const row of rows) {
    const chat = entry.chats[row.id];
    if (chat && chat.m === row.marker && row.title && chat.ti !== row.title) chat.ti = row.title;
  }
}

/** Chats over the per-agent cap are dropped, oldest activity first. */
export function capChats(entry, max = MAX_CHATS_PER_PROFILE) {
  const ids = Object.keys(entry.chats);
  if (ids.length <= max) return 0;
  ids.sort((a, b) => (entry.chats[b].la || 0) - (entry.chats[a].la || 0));
  const drop = ids.slice(max);
  for (const id of drop) delete entry.chats[id];
  return drop.length;
}

/** Size of the stored document in bytes (UTF-8 JSON). */
export function indexBytes(index) {
  try { return new TextEncoder().encode(JSON.stringify(index)).length; } catch { return Number.POSITIVE_INFINITY; }
}

/** Keep the document under the storage budget: the items of the least recently active chats go first. */
export function trimIndex(index, budget = INDEX_BYTES_BUDGET) {
  let size = indexBytes(index);
  if (size <= budget) return 0;
  const chats = [];
  for (const entry of Object.values(index.profiles)) for (const [id, chat] of Object.entries(entry.chats)) chats.push({ entry, id, chat });
  chats.sort((a, b) => (a.chat.la || 0) - (b.chat.la || 0));
  let dropped = 0;
  for (const { entry, id } of chats) {
    if (size <= budget) break;
    delete entry.chats[id];
    dropped += 1;
    size = indexBytes(index);
  }
  return dropped;
}

/** Every stored item with its chat: [{ item, profile, sessionId, chat }]. profiles: names to include (null = all). */
export function collectItems(index, { profiles = null } = {}) {
  const out = [];
  const wanted = Array.isArray(profiles) ? new Set(profiles) : null;
  for (const [profile, entry] of Object.entries(index?.profiles || {})) {
    if (wanted && !wanted.has(profile)) continue;
    for (const [sessionId, chat] of Object.entries(entry.chats || {})) {
      for (const item of chat.it || []) out.push({ item, profile, sessionId, chat });
    }
  }
  return out;
}

/** How many chats are indexed (per the given agents). */
export function chatCount(index, { profiles = null } = {}) {
  let n = 0;
  const wanted = Array.isArray(profiles) ? new Set(profiles) : null;
  for (const [profile, entry] of Object.entries(index?.profiles || {})) {
    if (wanted && !wanted.has(profile)) continue;
    n += Object.keys(entry.chats || {}).length;
  }
  return n;
}

/** Whether older chats remain for at least one of the agents (unknown totals count as "maybe"). */
export function olderRemain(index, profiles) {
  return profiles.some((name) => {
    const entry = index.profiles[name];
    if (!entry || entry.total === null || entry.total === undefined) return false;
    return (entry.covered || 0) < entry.total;
  });
}

/**
 * The indexer. deps:
 *   listSessions({ profile, limit, offset, signal }) → the /api/profiles/sessions answer
 *   fetchPage({ profile, sessionId, offset, limit, signal }) → { messages } | { tooLarge: true }
 *   extract(rows) → { items, partial } (default extractChat)
 *   now() → ms; onProgress({ phase: 'listing'|'reading', done, total, profile }); onChat({ profile, id }) after each chat.
 * run({ index, profiles, signal, mode: 'recent'|'older', force, forceIds: { <agent>: [ids] }, removeIds: { <agent>: [ids] } })
 *   → { listed, indexed, unchanged, gone, partial, errors: { <agent>: error }, chatErrors: [{ profile, id, error }] }
 * Throws an AbortError when the signal fires (the index keeps every chat finished before that).
 */
export function createIndexer({ listSessions, fetchPage, extract = extractChat, now = Date.now, onProgress = null, onChat = null } = {}) {
  async function run({ index, profiles = [], signal = null, mode = 'recent', force = false, forceIds = {}, removeIds = {} } = {}) {
    const result = { listed: {}, indexed: 0, unchanged: 0, gone: 0, partial: 0, errors: {}, chatErrors: [] };
    const older = mode === 'older';
    for (const [profile, ids] of Object.entries(removeIds || {})) {
      const entry = index.profiles[profile];
      if (!entry) continue;
      for (const id of ids || []) if (entry.chats[id]) { delete entry.chats[id]; result.gone += 1; }
    }
    // 1. List every agent first, so progress knows the whole amount of work.
    const work = [];
    for (const profile of profiles) {
      checkSignal(signal);
      onProgress?.({ phase: 'listing', done: 0, total: 0, profile });
      const entry = profileEntry(index, profile);
      if (older && entry.total !== null && entry.total !== undefined && (entry.covered || 0) >= entry.total) { result.listed[profile] = 0; continue; }
      const offset = older ? Math.max(entry.covered || 0, RECENT_LIMIT) : 0;
      let payload;
      try {
        payload = await listSessions({ profile, limit: RECENT_LIMIT, offset, signal });
      } catch (error) {
        if (isAbortError(error)) throw error;
        result.errors[profile] = error;
        continue;
      }
      checkSignal(signal);
      const rows = listRows(payload);
      const total = Number(payload?.total);
      entry.total = Number.isFinite(total) ? total : (entry.total ?? null);
      entry.listedAt = now();
      const cap = Number.isFinite(total) ? total : Number.POSITIVE_INFINITY;
      entry.covered = older ? Math.min(offset + rows.length, cap) : Math.max(entry.covered || 0, Math.min(RECENT_LIMIT, rows.length));
      if (!older && Number.isFinite(total) && rows.length >= total) entry.covered = Math.max(entry.covered, total);
      result.listed[profile] = rows.length;
      refreshTitles(entry, rows);
      const complete = !older && Number.isFinite(total) && offset === 0 && rows.length >= total;
      const plan = planChats(entry, rows, { force, forceIds: forceIds?.[profile] || [], recent: !older, complete });
      for (const id of plan.gone) { delete entry.chats[id]; result.gone += 1; }
      result.unchanged += rows.length - plan.todo.length;
      // Forced ids that are indexed but no longer in the recent window (older chats) are read again directly.
      const listedIds = new Set(rows.map((row) => row.id));
      const extra = (forceIds?.[profile] || []).filter((id) => !listedIds.has(id) && entry.chats[id]).map((id) => {
        const chat = entry.chats[id];
        return { id, title: chat.ti, lastActive: chat.la, messageCount: chat.mc, source: chat.src, marker: `event:${now()}` };
      });
      for (const row of [...plan.todo, ...extra]) work.push({ profile, row });
    }
    // 2. Read the changed chats, one at a time.
    let done = 0;
    onProgress?.({ phase: 'reading', done, total: work.length });
    for (const { profile, row } of work) {
      checkSignal(signal);
      const entry = profileEntry(index, profile);
      try {
        const transcript = await readTranscript({ fetchPage, profile, sessionId: row.id, signal });
        const extraction = extract(transcript.rows);
        applyChat(entry, row, extraction, { at: now(), older, partial: transcript.partial });
        if (extraction.partial || transcript.partial) result.partial += 1;
        result.indexed += 1;
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (error?.kind === 'not_found' || error?.status === 404) {
          if (entry.chats[row.id]) { delete entry.chats[row.id]; result.gone += 1; }
        } else {
          result.chatErrors.push({ profile, id: row.id, error });
        }
      }
      done += 1;
      onChat?.({ profile, id: row.id });
      onProgress?.({ phase: 'reading', done, total: work.length });
    }
    for (const profile of profiles) if (index.profiles[profile]) capChats(index.profiles[profile]);
    trimIndex(index);
    return result;
  }
  return { run };
}
