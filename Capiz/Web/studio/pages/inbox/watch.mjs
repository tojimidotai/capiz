// Capiz › Inbox: live state shared by the Inbox page and its badge module. Both import this one module
// instance (same URL), so:
//   - a new routine result is announced once, whichever of the two saw it first (DESIGN §6.10: a native
//     notification "New result from <routine>", shown by the native layer only while the window isn't key, plus an
//     in-app toast when the window has focus and the Inbox isn't on screen); never on an agent's first load;
//   - the page's optimistic read marks (`pending`) also shape the badge count, so the two never disagree.
// A click on the notification opens the Inbox on that result (NOTIFY CONTRACT: notify {page:'inbox', params:{select:
// '<profile>/<session>'}, profile}; native answers with open-page, and showing the result marks it read). A batch notice
// opens the Inbox list. The run's chat id still rides along for a native layer without page targets (open-session),
// only when that chat belongs to the chat's current agent.
// Stage 3 (D1 s3-adopt, EXTRAS §E4.3/§E4.6): the native notice is built with lib/notify-text.mjs and carries
// `kind: 'results'`: a single result reads "Routine result: <routine>" with a cleaned, secret-masked preview; a batch
// keeps Capiz's own count line with the cleaned routine names. The badge keeps polling while the window is hidden
// (badge.mjs watchWhileHidden), so a result that arrives while another app is in front still gets its notice.

import { diffNew, announcement } from './model.mjs';
import { buildNotification, notifyName, previewText, NOTIFY_LIMITS } from '../../../lib/notify-text.mjs';
import { pageStrings, getLocale } from '../../i18n.mjs';
import { toast } from '../../kit.mjs';
import STRINGS from './strings.mjs';

const t = pageStrings('inbox', STRINGS);
const GROUP_MS = 400;          // results seen in one refresh (several agents) become one notice
const ANNOUNCED_MAX = 500;
const NOTICES_MAX = 20;

/** key → { unread, token, doneAt } (model.beginMark / settleMark / prunePending / applyPending). */
export const pending = new Map();

const baselines = new Map();   // profile → Map(key → { unread, running }) from the previous settled list
const announced = new Set();   // keys already announced (bounded)
const notices = [];            // the last notices (titles and counts only), for the harness
let queue = [];
let timer = 0;

function remember(key) {
  announced.add(key);
  if (announced.size > ANNOUNCED_MAX) announced.delete(announced.values().next().value);
}

function listFormat(names) {
  try { return new Intl.ListFormat(getLocale() || 'en', { style: 'long', type: 'conjunction' }).format(names); } catch { return names.join(', '); }
}

function activeChatProfile() {
  try { return String(globalThis.__hsApp?.getState?.()?.profile || ''); } catch { return ''; }
}

/**
 * Record one agent's settled list and queue notices for new results. Returns the items announced by this call.
 * The first list seen for an agent only sets its baseline.
 */
export function observe(profile, items) {
  const { next, fresh } = diffNew(baselines.get(profile), items);
  baselines.set(profile, next);
  const news = fresh.filter((item) => !announced.has(item.key));
  if (!news.length) return [];
  for (const item of news) remember(item.key);
  queue.push(...news);
  clearTimeout(timer);
  timer = setTimeout(flush, GROUP_MS);
  return news;
}

/** Forget agents that are no longer served (a later return starts with a fresh baseline). */
export function keepProfiles(names) {
  const list = Array.isArray(names) ? names : [];
  for (const profile of [...baselines.keys()]) if (!list.includes(profile)) baselines.delete(profile);
}

function flush() {
  const items = queue;
  queue = [];
  const note = announcement(items, { t, list: listFormat });
  if (note) post({ ...note, items });
}

/**
 * The native notice text for one announcement (EXTRAS §E4.3): kind 'results'; titles are Capiz's words plus cleaned
 * names, bodies are cleaned and secret-masked; never markup. Exported for the node tests.
 */
export function noticeText(note, { t: translate = t } = {}) {
  const items = Array.isArray(note?.items) ? note.items : (note?.item ? [note.item] : []);
  const count = Number(note?.count) || items.length;
  if (count <= 1) {
    const item = note?.item || items[0] || {};
    const shown = buildNotification('results', { routine: item.jobName || '', text: item.preview || '' });
    return { kind: 'results', title: shown.title, body: shown.body };
  }
  const names = [...new Set(items.map((item) => notifyName(item?.jobName || '', 32)).filter(Boolean))];
  const shownNames = names.slice(0, 2);
  const rest = names.length - shownNames.length;
  const body = rest > 0 ? translate('notifyNamesMore', { names: shownNames.join(', '), count: rest }) : translate('notifyNames', { names: listFormat(shownNames) });
  return {
    kind: 'results',
    title: previewText(translate('notifyMany', { count }), NOTIFY_LIMITS.title).text,
    body: previewText(body, NOTIFY_LIMITS.body).text,
  };
}

function post(note) {
  const { item, count, title, body } = note;
  const single = count === 1;
  const shown = noticeText(note);
  const payload = { title: shown.title, body: shown.body, kind: shown.kind, id: single ? `inbox-${item.key}` : `inbox-batch-${Date.now()}`, page: 'inbox', params: single ? { select: item.key } : {} };
  if (single && item.profile) payload.profile = item.profile;
  if (single && item.profile === activeChatProfile()) payload.sessionId = item.sessionId;
  try { globalThis.HSNative?.call?.('notify', payload)?.catch?.(() => {}); } catch { /* not in the app */ }
  const doc = globalThis.document;
  const focused = Boolean(doc && typeof doc.hasFocus === 'function' && doc.hasFocus() && doc.visibilityState !== 'hidden');
  const onInbox = globalThis.__hsStudio?.current?.()?.page === 'inbox';
  const shownToast = focused && !onInbox;
  if (shownToast) {
    toast({
      kind: 'info',
      title,
      detail: body,
      action: { label: t('show'), onClick: () => globalThis.__hsStudio?.go?.('inbox', { params: single ? { select: item.key } : {} }) },
    });
  }
  notices.push({ at: Date.now(), title, count, native: true, toast: shownToast, opensChat: Boolean(payload.sessionId), kind: payload.kind, nativeTitle: payload.title, hidden: doc?.visibilityState === 'hidden' });
  if (notices.length > NOTICES_MAX) notices.shift();
}

/** The last notices (title, count, whether a toast showed), newest last: for the dev harness and the page's debugState. */
export function recentNotices() {
  return notices.map((entry) => ({ ...entry }));
}

/** Tests only: start over. */
export function resetForTests() {
  pending.clear();
  baselines.clear();
  announced.clear();
  notices.length = 0;
  queue = [];
  clearTimeout(timer);
}
