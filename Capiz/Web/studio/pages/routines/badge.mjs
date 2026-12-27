// Capiz › Routines badge (BUILD-PLAN §4.4, DESIGN §2.2): routines needing attention across all agents
// (failed, not delivered, overdue > 15 min; never while running) → a danger count. One GET /api/cron/jobs?profile=
// per served agent (Tier A read; the native seam refuses profile=all, routines-agents K1), merged by id preferring the
// default agent's copy. The page also sets the badge itself after every load, so it stays fresh while open.
// Stage 3 (D1 s3-adopt, EXTRAS §E4.2/§E4.6):
//   - `watchWhileHidden` keeps this poll running while the window is hidden, only when Settings › Desktop › "Routine
//     results and Inbox" is on (the shell decides);
//   - when a routine starts failing (its run failed, or its result couldn't be delivered) a native notice of kind
//     'results' goes out: "Routine failed: <routine>" (lib/notify-text.mjs: cleaned name, no routine output), opening
//     that routine (page 'routines', params {select}); several at once → one "N routines need attention" notice
//     opening the attention filter. Never on an agent's first read (a baseline), never for overdue alone (a Mac waking
//     from sleep would make every routine late at once), never twice for a routine that stays failed.

import { mergeProfiles, badgeFor, statusOf } from './store.mjs';
import { buildNotification, previewText, NOTIFY_LIMITS } from '../../../lib/notify-text.mjs';
import { pageStrings } from '../../i18n.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('routines', STRINGS);
const label = (count) => t('badgeLabel', { count });
const NOTICE_REASONS = new Set(['failed', 'delivery']);
const PROFILE_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;
const NOTICES_MAX = 20;

/** A routine's identity across agents (merged jobs keep one copy per id). */
function keyOf(job) {
  return job?.actionable && job.id ? `id:${job.id}` : `key:${job?.key || ''}`;
}

/** An empty watch state: agents already read once, and routines that needed attention at the last read. */
export function emptyAttention() {
  return { known: new Set(), keys: new Map() };
}

/**
 * Pure: the routines that newly need attention since the last read → { fresh: [{job, reason}], state }.
 * merged = mergeProfiles(results); names = the agents asked this round. An agent's first successful read only sets
 * the baseline; an agent whose read failed keeps its previous marks; an agent no longer served is forgotten.
 */
export function planAttention(previous, merged, names = [], now = Date.now()) {
  const prev = previous && previous.known instanceof Set && previous.keys instanceof Map ? previous : emptyAttention();
  const asked = new Set((Array.isArray(names) ? names : []).map(String));
  const errors = merged?.errors && typeof merged.errors === 'object' ? merged.errors : {};
  const byProfile = merged?.byProfile && typeof merged.byProfile === 'object' ? merged.byProfile : {};
  const known = new Set([...prev.known].filter((name) => asked.has(name)));
  const silent = new Set();
  for (const name of Object.keys(byProfile)) {
    if (known.has(name)) continue;
    known.add(name);
    for (const job of Array.isArray(byProfile[name]) ? byProfile[name] : []) silent.add(keyOf(job));
  }
  const keys = new Map();
  const fresh = [];
  for (const job of Array.isArray(merged?.jobs) ? merged.jobs : []) {
    const reason = statusOf(job, now).attention;
    if (!NOTICE_REASONS.has(reason)) continue;
    const key = keyOf(job);
    keys.set(key, job.profile);
    if (!prev.keys.has(key) && !silent.has(key)) fresh.push({ job, reason });
  }
  // An agent that couldn't be read this round keeps its marks, so its routines aren't announced again when it answers.
  for (const [key, profile] of prev.keys) if (!keys.has(key) && Object.prototype.hasOwnProperty.call(errors, profile) && asked.has(profile)) keys.set(key, profile);
  return { fresh, state: { known, keys } };
}

/** Pure: the native `notify` payload for newly failing routines (kind 'results'), or null. For the node tests. */
export function attentionNotice(fresh, { t: translate = t } = {}) {
  const list = Array.isArray(fresh) ? fresh.filter((entry) => entry && entry.job) : [];
  if (!list.length) return null;
  if (list.length === 1) {
    const { job, reason } = list[0];
    const shown = buildNotification('results', { routine: job.name || '', failed: true, text: reason === 'delivery' ? translate('notifyDeliveryBody') : '' });
    const payload = { title: shown.title, body: shown.body, kind: 'results', id: `routine-${String(job.key || job.id || '')}`.slice(0, 200), page: 'routines', params: { select: String(job.key || '') } };
    if (PROFILE_RE.test(String(job.profile || ''))) payload.profile = job.profile;
    return payload;
  }
  return {
    title: previewText(translate('notifyAttentionMany', { count: list.length }), NOTIFY_LIMITS.title).text,
    body: previewText(translate('notifyAttentionManyBody'), NOTIFY_LIMITS.body).text,
    kind: 'results',
    id: 'routines-attention',
    page: 'routines',
    params: { status: 'attention' },
  };
}

let watch = emptyAttention();
const notices = []; // the last notices (kind, count, title length) for the harness; never routine output

function announce(fresh) {
  const payload = attentionNotice(fresh);
  if (!payload) return;
  try { globalThis.HSNative?.call?.('notify', payload)?.catch?.(() => {}); } catch { /* not in the app */ }
  notices.push({ at: Date.now(), kind: payload.kind, count: fresh.length, page: payload.page, titleLength: payload.title.length, hidden: globalThis.document?.visibilityState === 'hidden' });
  if (notices.length > NOTICES_MAX) notices.shift();
}

/** The last notices this module posted (no text), newest last: for the dev harness. */
export function recentNotices() {
  return notices.map((entry) => ({ ...entry }));
}

/** Tests only: start over. */
export function resetForTests() {
  watch = emptyAttention();
  notices.length = 0;
}

export default {
  id: 'routines',
  intervalMs: 120_000,
  events: ['cron.changed', 'sessions.changed'],
  watchWhileHidden: { kind: 'results', intervalMs: 120_000 },
  async compute({ api, profiles, signal }) {
    const names = Array.isArray(profiles) && profiles.length ? profiles : ['default'];
    const results = await Promise.all(names.map(async (profile) => {
      try {
        const rows = await api.rest('/api/cron/jobs', { profile, signal, timeoutMs: 15_000 });
        return { profile, rows: Array.isArray(rows) ? rows : [] };
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        return { profile, error };
      }
    }));
    const merged = mergeProfiles(results);
    if (Object.keys(merged.errors).length === names.length) return { count: null, tone: 'danger', dot: false, label: '' };
    const plan = planAttention(watch, merged, names);
    watch = plan.state;
    announce(plan.fresh);
    const badge = badgeFor(merged.jobs);
    return { ...badge, label: badge.count ? label(badge.count) : '' };
  },
};
