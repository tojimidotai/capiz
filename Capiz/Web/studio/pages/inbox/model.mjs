// Capiz › Inbox: the Inbox model (pure; no DOM, no gateway). memory-graph-inbox-library §4.1-4.2, DESIGN §6.10.
//   - normaliseList: one `inbox.list {profile, limit:200}` answer → the page's items (key '<profile>/<session_id>');
//   - mergeLists: the per-agent answers (inbox.list is per profile) → one list, newest delivery first, with per-agent
//     errors kept so the rest still renders;
//   - optimistic read state: beginMark / settleMark / applyPending / prunePending (a refresh that was already under way
//     when a mark settled can't flip the row back);
//   - visibleItems: scope (one agent or all), the All / Unread tabs, search; counts for the subtitle and badge;
//   - diffNew / announcement: "new result" notices, never on an agent's first load (Desktop's rule: unread, not running,
//     not in the previous settled list; plus a run that was running and has now finished);
//   - finalReply: the run's last written assistant reply from GET /api/sessions/{id}/messages rows;
//   - chatDraft, shortWhen: the "New chat about this" draft and the list's compact times.
// Times are epoch milliseconds; `now` and `locale` are passed in so tests are deterministic.

export const LIST_LIMIT = 200;          // HA/gateway/session_inbox.py:33 (inbox.list caps at 200)
export const TABS = Object.freeze(['all', 'unread']);
export const PREVIEW_NOTIFY_CHARS = 160;
export const DRAFT_QUOTE_CHARS = 1200;

const text = (value) => (value === null || value === undefined ? '' : String(value));

/** Epoch ms from epoch seconds (inbox.list's delivered_at), ms, or an ISO string; NaN when unreadable. */
export function toMs(value) {
  if (value === null || value === undefined || value === '') return Number.NaN;
  if (typeof value === 'number') return Number.isFinite(value) ? (Math.abs(value) < 1e11 ? value * 1000 : value) : Number.NaN;
  const raw = String(value).trim();
  if (/^-?\d+(\.\d+)?$/.test(raw)) return toMs(Number(raw));
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function itemKey(profile, sessionId) {
  return `${text(profile)}/${text(sessionId)}`;
}

/** Split '<profile>/<session_id>' (session ids never contain '/'; profile names can't either). */
export function parseKey(key) {
  const value = text(key);
  const slash = value.indexOf('/');
  if (slash <= 0) return null;
  return { profile: value.slice(0, slash), sessionId: value.slice(slash + 1) };
}

function collapse(value) {
  return text(value).replace(/\s+/g, ' ').trim();
}

/**
 * Hermes saves the first 280 characters of the reply as the preview, Markdown and all, with whitespace collapsed
 * (HA/cron/inbox.py:105). For the list and notices: links and images become their text, emphasis and code marks go,
 * headings lose their #, list items and table cells are joined with " · ".
 */
export function plainPreview(value) {
  let out = collapse(value);
  if (!out) return '';
  out = out
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\|\s*:?-{3,}:?\s*(?=\|)/g, '')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/(^|\s)>\s+/g, '$1');
  // With line breaks gone, a list marker looks like a dash in a sentence ("2 - 1"): only a text that starts with one
  // or has two or more is read as a list.
  for (const marker of [/(^|\s)[-*+•]\s+/g, /(^|\s)\d{1,3}[.)]\s+/g]) {
    const found = out.match(marker) || [];
    if (found.length >= 2 || new RegExp(`^${marker.source.slice(6)}`).test(out)) out = out.replace(marker, '$1· ');
  }
  out = out
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/(?:\s*·\s*){2,}/g, ' · ')
    .replace(/:\s*·\s+/g, ': ')
    .replace(/^\s*·\s*|\s*·\s*$/g, '');
  return collapse(out);
}

/** One inbox.list row → { key, profile, sessionId, jobId, jobName, deliveredAt, preview, unread, running } (or null). */
export function normaliseItem(raw, profile) {
  if (!raw || typeof raw !== 'object') return null;
  const sessionId = text(raw.session_id).trim();
  if (!sessionId) return null;
  const owner = text(profile).trim() || 'default';
  const jobId = text(raw.job_id).trim();
  const deliveredAt = toMs(raw.delivered_at);
  return {
    key: itemKey(owner, sessionId),
    profile: owner,
    sessionId,
    jobId,
    jobName: collapse(raw.job_name) || jobId,
    deliveredAt: Number.isFinite(deliveredAt) ? deliveredAt : 0,
    preview: collapse(raw.preview),
    unread: raw.unread === true,
    running: raw.running === true,
  };
}

/** An inbox.list answer → { items, unreadCount } (duplicates dropped; unread_count kept when Hermes sends it). */
export function normaliseList(payload, profile) {
  const rows = Array.isArray(payload?.items) ? payload.items : [];
  const items = [];
  const seen = new Set();
  for (const raw of rows) {
    const item = normaliseItem(raw, profile);
    if (!item || seen.has(item.key)) continue;
    seen.add(item.key);
    items.push(item);
  }
  const reported = Number(payload?.unread_count);
  const unreadCount = Number.isFinite(reported) && reported >= 0 ? reported : items.filter((item) => item.unread).length;
  return { items, unreadCount };
}

/** Newest delivery first; ties by agent, then chat id, so the order never jumps between refreshes. */
export function compareItems(a, b) {
  return (b.deliveredAt - a.deliveredAt) || a.profile.localeCompare(b.profile) || a.sessionId.localeCompare(b.sessionId);
}

/**
 * Per-agent results → one list. results: [{ profile, items?, error? }] (items already normalised). An agent whose call
 * failed keeps no rows here (the page passes its last good rows instead when it has them) and its error is reported.
 * → { items, byProfile: {p: items}, unreadByProfile: {p: n}, errors: {p: error}, loaded: [p…] }
 */
export function mergeLists(results) {
  const byProfile = {};
  const unreadByProfile = {};
  const errors = {};
  const loaded = [];
  const all = [];
  const seen = new Set();
  for (const result of Array.isArray(results) ? results : []) {
    const profile = text(result?.profile).trim();
    if (!profile) continue;
    if (result.error) errors[profile] = result.error;
    if (!Array.isArray(result.items)) continue;
    loaded.push(profile);
    const own = [];
    for (const item of result.items) {
      if (!item || seen.has(item.key)) continue;
      seen.add(item.key);
      own.push(item);
      all.push(item);
    }
    own.sort(compareItems);
    byProfile[profile] = own;
    unreadByProfile[profile] = own.filter((item) => item.unread).length;
  }
  all.sort(compareItems);
  return { items: all, byProfile, unreadByProfile, errors, loaded };
}

/** True when every agent answered "no such method" (a Hermes without the Inbox, -32601). */
export function allUnsupported(results) {
  const list = Array.isArray(results) ? results : [];
  return list.length > 0 && list.every((result) => result?.error?.kind === 'unknown_method');
}

// ---------- optimistic read state ----------

/** Start an optimistic mark: the row shows `unread` until a load that started after the write settled. */
export function beginMark(pending, key, unread, token) {
  pending.set(key, { unread: Boolean(unread), token, doneAt: null });
  return pending;
}

/**
 * Settle a mark. ok → keep the override until a later load (doneAt = at); failure → drop it (the row rolls back).
 * Returns false when a newer mark on the same row replaced this one (its result is then ignored).
 */
export function settleMark(pending, key, token, { ok, at = Date.now() } = {}) {
  const entry = pending.get(key);
  if (!entry || entry.token !== token) return false;
  if (ok) entry.doneAt = at;
  else pending.delete(key);
  return true;
}

/**
 * Drop overrides whose write settled before this load started: that load's answer already has the truth. `profiles`
 * (optional) limits it to the agents that load covered.
 */
export function prunePending(pending, loadStartedAt, profiles = null) {
  const only = Array.isArray(profiles) ? new Set(profiles) : null;
  for (const [key, entry] of pending) {
    if (entry.doneAt === null || entry.doneAt > loadStartedAt) continue;
    if (only && !only.has(parseKey(key)?.profile)) continue;
    pending.delete(key);
  }
  return pending;
}

/** Items with the optimistic read state applied (a new object only for rows that change). */
export function applyPending(items, pending) {
  if (!pending || !pending.size) return items;
  return items.map((item) => {
    const entry = pending.get(item.key);
    return entry && entry.unread !== item.unread ? { ...item, unread: entry.unread } : item;
  });
}

// ---------- filtering and counts ----------

export function scopeItems(items, scope = 'all') {
  const list = Array.isArray(items) ? items : [];
  return !scope || scope === 'all' ? list : list.filter((item) => item.profile === scope);
}

/** { total, unread, running } */
export function countItems(items) {
  const out = { total: 0, unread: 0, running: 0 };
  for (const item of Array.isArray(items) ? items : []) {
    out.total += 1;
    if (item.unread) out.unread += 1;
    if (item.running) out.running += 1;
  }
  return out;
}

function fold(value) {
  return text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

/** Search: every word of the query appears in the routine name, the preview or the agent name. */
export function matchesQuery(item, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${item.jobName} ${item.preview} ${item.profile}`);
  return words.every((word) => hay.includes(word));
}

/**
 * The rows to show: scope, then the tab (Unread keeps `keep`, the open row, so reading it doesn't make it vanish),
 * then the search.
 */
export function visibleItems(items, { scope = 'all', tab = 'all', query = '', keep = null } = {}) {
  return scopeItems(items, scope).filter((item) => (tab !== 'unread' || item.unread || item.key === keep) && matchesQuery(item, query));
}

/** The nav badge: unread results summed over every served agent (DESIGN §2.2). */
export function badgeFor(unreadTotal) {
  const count = Number(unreadTotal) || 0;
  return { count, tone: 'accent', dot: false };
}

// ---------- new results ----------

/** key → { unread, running } for the next comparison. */
export function snapshotOf(items) {
  const map = new Map();
  for (const item of Array.isArray(items) ? items : []) map.set(item.key, { unread: item.unread, running: item.running });
  return map;
}

/**
 * Which items are new results worth announcing. `previous` undefined = this agent's first load: nothing is announced
 * (results delivered before Capiz looked are not news). A row is news when it is unread and not running, and it was
 * not in the previous list or was still running there.
 */
export function diffNew(previous, items) {
  const next = snapshotOf(items);
  if (!previous) return { next, fresh: [] };
  const fresh = (Array.isArray(items) ? items : []).filter((item) => {
    if (!item.unread || item.running) return false;
    const before = previous.get(item.key);
    return !before || before.running;
  });
  return { next, fresh };
}

/** Cut text to about `max` characters at a line or word end, with an ellipsis. */
export function cutText(value, max) {
  const body = text(value).trim();
  if (body.length <= max) return body;
  const slice = body.slice(0, max);
  const line = slice.lastIndexOf('\n');
  const space = slice.lastIndexOf(' ');
  const end = line > max * 0.6 ? line : (space > max * 0.6 ? space : max);
  return `${slice.slice(0, end).trimEnd()}…`;
}

/** The notice for new results: one → its name and preview; several → a count and the first names. */
export function announcement(fresh, { t, list = (names) => names.join(', ') } = {}) {
  const items = (Array.isArray(fresh) ? fresh : []).slice().sort(compareItems);
  if (!items.length || typeof t !== 'function') return null;
  if (items.length === 1) {
    const [item] = items;
    const preview = cutText(plainPreview(item.preview), PREVIEW_NOTIFY_CHARS);
    return { title: t('notifyOne', { name: item.jobName }), body: preview || t('notifyRunningDone'), item, count: 1 };
  }
  const names = [...new Set(items.map((item) => item.jobName).filter(Boolean))];
  const shown = names.slice(0, 2);
  const rest = names.length - shown.length;
  const body = rest > 0 ? t('notifyNamesMore', { names: shown.join(', '), count: rest }) : t('notifyNames', { names: list(shown) });
  return { title: t('notifyMany', { count: items.length }), body, item: items[0], count: items.length };
}

// ---------- the reader ----------

/** The text of a transcript row: a string content, the text parts of a parts list, or the row's `text`. */
export function rowText(row) {
  if (!row || typeof row !== 'object') return '';
  const content = row.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : (part && typeof part.text === 'string' ? part.text : ''))).join('');
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') return content.text;
  return typeof row.text === 'string' ? row.text : '';
}

/** The run's final written reply: the last assistant row with text (tool-call-only rows, compaction notes skipped). */
export function finalReply(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row || row.role !== 'assistant') continue;
    if (row.display_kind === 'compaction' || row.display_kind === 'hidden') continue;
    const body = rowText(row).trim();
    if (body) return { text: body, index: i };
  }
  return null;
}

/** "New chat about this": a short intro and the result quoted, with room to type below (never sent by Capiz). */
export function chatDraft(item, replyText, { t, when = '' } = {}) {
  const source = text(replyText).trim() || text(item?.preview).trim();
  const intro = typeof t === 'function' ? t('draftIntro', { name: item?.jobName || '', time: when }) : '';
  if (!source) return `${intro}\n\n`;
  const quoted = cutText(source, DRAFT_QUOTE_CHARS).split('\n').map((line) => (line.trim() ? `> ${line}` : '>')).join('\n');
  return `${intro}\n\n${quoted}\n\n`;
}

function startOfDay(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayShift(ms, days) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
}

const formatters = new Map();
function dtf(locale, options) {
  const key = `${locale || ''}|${JSON.stringify(options)}`;
  let value = formatters.get(key);
  if (!value) {
    try { value = new Intl.DateTimeFormat(locale || undefined, options); } catch { value = new Intl.DateTimeFormat('en', options); }
    if (formatters.size > 50) formatters.clear();
    formatters.set(key, value);
  }
  return value;
}

/** The list's compact time: today "8:02", yesterday "Yesterday", this week "Mon", this year "Dec 13", else with year. */
export function shortWhen(ms, { now = Date.now(), locale, yesterday = 'Yesterday' } = {}) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const today = startOfDay(now);
  const date = new Date(ms);
  if (ms >= today && ms < dayShift(today, 1)) return dtf(locale, { hour: 'numeric', minute: '2-digit' }).format(date);
  if (ms >= dayShift(today, -1) && ms < today) return yesterday;
  if (ms >= dayShift(today, -6) && ms < today) return dtf(locale, { weekday: 'short' }).format(date);
  if (date.getFullYear() === new Date(now).getFullYear()) return dtf(locale, { month: 'short', day: 'numeric' }).format(date);
  return dtf(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}
