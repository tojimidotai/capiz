// Capiz › Agents: archive or delete a chat, and the sheet with the archived ones. The right-click menu of a chat and the Archived button
// below the list (native/layout.mjs) lead here. Hermes keeps the chats and decides; the chat core (window.__hsApp: chatInfo, chatGone)
// says what it knows of a chat and takes it off the screen once Hermes has answered.

import { hermes } from './api.mjs';
import * as kit from './kit.mjs';
import { relTime } from './format.mjs';
import { pageStrings, commonStrings } from './i18n.mjs';
import { sessionMutationFence } from '../lib/dashboard-bridge.mjs';
import { stripInvisibles } from '../lib/text-safety.mjs';
import STRINGS from './chats-strings.mjs';

const t = pageStrings('chats', STRINGS);
const c = commonStrings();
const PAGE = 50;
const WAIT_MS = 60_000;                        // a long chat with many pictures takes Hermes a while to delete
const app = () => globalThis.__hsApp;
const under = new Set();                       // the chats Hermes is changing right now

const nameOf = (title) => stripInvisibles(String(title || '')).replace(/\s+/g, ' ').trim() || t('untitled');
const short = (title) => { const letters = [...nameOf(title)]; return letters.length > 60 ? `${letters.slice(0, 59).join('').trimEnd()}…` : letters.join(''); };

/** What Hermes means with its refusal, as the name of a text of ours; '' for everything else. */
export function reasonOf(error) {
  if (error?.gone) return 'gone';
  if (error?.kind === 'timeout') return 'late';
  switch (error?.detail?.detail) {
    case 'session_busy': case 'unknown_execution': return 'busy';
    case 'session_has_children': return 'children';
    case 'revision_conflict': case 'stale_generation': case 'admission_conflict': return 'changed';
    // not_found is a chat that is there and that Hermes can't load: one that is gone never comes this far (see revisionOf).
    case 'permission_denied': case 'session_read_only': case 'not_found': return 'denied';
    default: return '';
  }
}

const pathOf = (id) => `/api/sessions/${encodeURIComponent(id)}`;

/** The revision the chat has now. A change carries it, and Hermes refuses the change if the chat moved on since. */
export async function revisionOf({ id, profile }, rest = hermes.rest) {
  const now = await rest(`${pathOf(id)}/mutation-snapshot`, { profile });
  if (now?.exists === false) throw Object.assign(new Error(t('gone')), { gone: true });
  const fence = sessionMutationFence(now);
  if (!fence.request_id) throw Object.assign(new Error(t('tooOld')), { kind: 'unknown_method' });
  return fence;
}

/** One change to one chat: { archived: true | false } or { remove: true }. */
export async function change({ id, profile }, { archived, remove = false }, fence, rest = hermes.rest) {
  const path = pathOf(id);
  return remove
    ? rest(path, { method: 'DELETE', profile, query: fence, timeoutMs: WAIT_MS })
    : rest(path, { method: 'PATCH', profile, body: { archived, profile, ...fence }, timeoutMs: WAIT_MS });
}

function refused(error) {
  const reason = reasonOf(error);
  if (reason) kit.toast({ kind: 'warning', title: t(reason), detail: reason === 'gone' ? '' : t(`${reason}How`) });
  else kit.toast({ kind: 'error', title: kit.errorTitle(error), detail: String(error?.message || '').slice(0, 300) });
}

/** Runs one step with Hermes, says why when it refuses. Answers what Hermes said, or null. */
async function attempt(chat, step) {
  if (under.has(chat.id)) return null;
  under.add(chat.id);
  try {
    return (await step()) || {};
  } catch (error) {
    refused(error);
    // One that is gone leaves the list, and the window if it is open.
    await (error?.gone ? app()?.chatGone?.([chat.id]) : app()?.refreshSessions?.());
    return null;
  } finally { under.delete(chat.id); }
}

const mark = (chat, archived) => attempt(chat, async () => change(chat, { archived }, await revisionOf(chat)));

/** Without an answer the chat may be deleted all the same: then Hermes no longer has it. */
async function erased(chat, fence) {
  try {
    return await change(chat, { remove: true }, fence);
  } catch (error) {
    if (!['timeout', 'offline'].includes(error?.kind)) throw error;
    const gone = await revisionOf(chat).then(() => false, (again) => again?.gone === true);
    if (gone) return {};
    throw error;
  }
}

function working(chat) {
  if (!chat.running) return false;
  kit.toast({ kind: 'warning', title: t('busy'), detail: t('busyHow') });
  return true;
}

export async function archive(id) {
  const chat = app()?.chatInfo?.(id);
  if (!chat || working(chat)) return false;
  if (!await mark(chat, true)) return false;
  await app().chatGone([chat.id]);
  kit.toast({ kind: 'success', title: t('archived', { title: short(chat.title) }), detail: t('archivedHow'), duration: 8000, action: { label: t('undo'), onClick: () => bringBack(chat, { open: chat.open }) } });
  return true;
}

async function bringBack(chat, { open = false } = {}) {
  if (!await mark(chat, false)) return false;
  await app()?.refreshSessions?.();
  const show = () => app()?.openSession?.(chat.id, { profile: chat.profile });
  if (open) await show();
  else kit.toast({ kind: 'success', title: t('back', { title: short(chat.title) }), action: { label: t('open'), onClick: () => { kit.dismissSheets(); return show(); } } });
  return true;
}

/** Asks first; Cancel is the button that Return presses. The answer counts for the chat as it was when the question came up. */
async function erase(chat) {
  if (working(chat)) return false;
  const fence = await attempt(chat, () => revisionOf(chat));
  if (!fence) return false;
  const sure = await kit.confirm({
    title: t('deleteTitle', { title: short(chat.title) }), message: t('deleteText'), bullets: [t('deleteMemory'), t('deleteFiles')], confirmLabel: t('deleteNow'),
  });
  if (!sure) return false;
  const answer = await attempt(chat, () => erased(chat, fence));
  if (!answer) return false;
  await app()?.chatGone?.([chat.id, ...(Array.isArray(answer.deleted_ids) ? answer.deleted_ids : [])], { deleted: true });
  kit.toast({ kind: 'success', title: t('deleted', { title: short(chat.title) }) });
  return true;
}

export async function remove(id) {
  const chat = app()?.chatInfo?.(id);
  return chat ? erase(chat) : false;
}

let shown = false;
/** The archived chats of the agent whose chats the sidebar lists. */
export function openArchived() {
  const { profile, local } = app()?.getState?.() || {};
  if (shown || !local) return;                 // the sidebar shows the chats of another machine: this Mac's are not meant
  shown = true;
  const { h } = kit;
  const chats = new Map();
  let next = 0;                                // where the next page starts
  let total = 0;
  let closed = false;
  let moving = false;                          // a page is being read or a chat is leaving: one at a time, or a page would begin at the wrong place
  const group = kit.insetGroup();
  const more = kit.button({ label: c('showMore'), onClick: () => void load() });
  const moreRow = h('div', { class: 'hs-chats-more', hidden: true }, more.el);
  const state = h('div', { class: 'hs-chats-state' }, kit.skeleton({ count: 4 }));
  const sheet = kit.sheet({
    title: t('listTitle'), subtitle: t('listText'), body: [state, group.el, moreRow], actions: [{ id: 'done', label: c('done'), kind: 'cancel', isDefault: true }],
  });
  sheet.el.classList.add('hs-chats-sheet');
  void sheet.result.then(() => { closed = true; shown = false; });

  const say = (node = null) => { state.replaceChildren(...(node ? [node] : [])); state.hidden = !node; };
  function draw() {
    if (closed) return;
    group.setRows([...chats.values()].map((chat) => chat.row));
    moreRow.hidden = next >= total;
    say(chats.size || next < total ? null : kit.emptyState({ icon: 'archive', title: t('listEmpty'), message: t('listEmptyHow') }));
  }
  function add(entry) {
    const id = String(entry?.id || '');
    if (!id || entry.archived !== true || chats.has(id)) return;      // Hermes adds the pinned chats to every page, archived or not
    const chat = { id, profile, title: nameOf(entry.title || entry.preview), running: false, open: false };
    const act = (run) => async () => {
      if (moving) return;
      moving = true;
      more.setDisabled(true);
      try {
        if (!await run()) return;
        chats.delete(id); next -= 1; total -= 1;
        draw();
      } finally { moving = false; more.setDisabled(false); }
    };
    const back = kit.button({ label: t('bringBack'), size: 'small', onClick: act(() => bringBack(chat)) });
    const away = kit.button({ icon: 'trash', kind: 'plain', size: 'small', title: t('menuDelete'), ariaLabel: `${t('menuDelete')} ${chat.title}`, onClick: act(() => erase(chat)) });
    const when = entry.last_active || entry.started_at;
    chat.row = kit.row({
      id, title: chat.title, subtitle: [when ? relTime(when) : '', t('messages', { count: Number(entry.message_count) || 0 })].filter(Boolean).join(' · '),
      accessory: h('span', { class: 'hs-chats-acts' }, back.el, away.el),
    });
    chats.set(id, chat);
  }
  async function load() {
    if (moving) return;
    moving = true;
    more.setBusy(true);
    try {
      const page = await hermes.rest('/api/sessions', { profile, query: { archived: 'only', order: 'recent', min_messages: 1, limit: PAGE, offset: next } });
      const rows = Array.isArray(page?.sessions) ? page.sessions : [];
      for (const entry of rows) add(entry);
      next += PAGE;                            // not rows.length, because of the pinned ones
      total = rows.length ? Number(page?.total) || 0 : 0;
      draw();
    } catch (error) {
      if (!closed) say(kit.errorState({ error, onRetry: () => { say(kit.skeleton({ count: 2 })); void load(); } }));
    } finally { moving = false; more.setBusy(false); }
  }
  void load();
}
