// Capiz › Inbox reader (DESIGN §6.10): one routine result, read-only.
//   Body: GET /api/sessions/{id}/messages?profile=<owner>&order=latest&limit=100&inline_images=false
//         &tool_preview_chars=600 (Tier A, read_only on Hermes' side; never marks the item read). The latest page
//         always holds the final reply even after a long run; images and long tool outputs are trimmed because only the
//         final written reply is shown. A running item shows its running state without fetching.
//   Actions: Open as chat (the run in the chat view; replying there is refused by Hermes, cron_session_read_only),
//            New chat about this (an unsent draft quoting the result), Mark as unread / read (inbox.read; disabled in
//            the read-only test), Open routine (checks the routine still exists first).
// Narrow windows (< 880 px of content): the reader replaces the list and gets a "‹ Inbox" back button.

import { isAbort } from '../../api.mjs';
import { getLocale } from '../../i18n.mjs';
import * as model from './model.mjs';

const TRANSCRIPT_QUERY = Object.freeze({ order: 'latest', limit: 100, inline_images: false, tool_preview_chars: 600 });
const CACHE_MAX = 40;

export function createReader({ ctx, t, actions }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  const back = h('button', { class: 'hs-ib-back', on: { click: () => actions.back() } }, kit.icon('chevron-left', { size: 12 }), h('span', { text: t('backToList') }));
  const content = h('div', { class: 'hs-ib-reader' });
  const scroller = h('div', { class: 'hs-ib-readercol', tabIndex: -1, aria: { label: t('title') } }, back, content);

  const cache = new Map();       // key → { version, phase: 'reply'|'noreply'|'gone'|'error', reply, error }
  let current = null;            // the shown item
  let currentOpts = {};
  let phase = 'empty';
  let controller = null;
  let loadSeq = 0;
  let toggleButton = null;

  const versionOf = (item) => `${item.deliveredAt}|${item.running ? 1 : 0}`;
  const locale = () => getLocale() || undefined;
  const when = (item) => (item.deliveredAt ? fmt.dateTime(item.deliveredAt, { style: 'medium' }) : '');

  function remember(key, entry) {
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  function header(item, { scopeAll }) {
    const time = when(item);
    const rel = item.deliveredAt ? fmt.relTime(item.deliveredAt) : '';
    const meta = scopeAll ? t('readerMeta', { agent: item.profile, time }) : t('readerMetaOneAgent', { time });
    const routine = kit.button({ label: t('openRoutine'), icon: 'routines', kind: 'plain', size: 'small', onClick: () => actions.openRoutine(item) });
    if (!item.jobId) routine.setDisabled(true);
    const side = h('div', { class: 'hs-ib-r-side' },
      item.running ? kit.badge({ text: t('runningBadge'), tone: 'accent', dot: true }) : null,
      item.unread && !item.running ? kit.badge({ text: t('unreadBadge'), tone: 'accent' }) : null,
      routine);
    return h('header', { class: 'hs-ib-r-head' },
      kit.monogram(item.jobName || item.jobId || '?', { id: item.jobId || item.key, size: 36, glyph: 'routines' }),
      h('div', { class: 'hs-ib-r-titles' },
        h('h2', { class: 'hs-ib-r-title', text: item.jobName || item.jobId || t('title') }),
        h('p', { class: 'hs-ib-r-meta', text: meta, title: rel || undefined })),
      side);
  }

  function actionBar(item) {
    const replyText = () => cache.get(item.key)?.reply || '';
    const openChat = kit.button({ label: t('openAsChat'), icon: 'chats', size: 'small', onClick: () => actions.openChat(item) });
    const newChat = kit.button({ label: t('newChatAbout'), icon: 'compose', size: 'small', onClick: () => actions.newChat(item, replyText()) });
    if (item.running && !item.preview) newChat.setDisabled(true, t('runningMessage'));
    toggleButton = kit.button({ label: item.unread ? t('markRead') : t('markUnread'), icon: item.unread ? 'check' : 'dot', size: 'small', onClick: () => actions.toggleUnread(item) });
    kit.disableForReadOnly(toggleButton);
    return h('div', { class: 'hs-ib-r-actions' }, openChat, newChat, toggleButton);
  }

  function footer() {
    return h('div', { class: 'hs-ib-r-foot' },
      ctx.readOnly ? kit.infoCallout({ tone: 'neutral', icon: 'lock', text: t('readOnlyNoMark') }) : null,
      kit.infoCallout({ tone: 'info', text: t('readOnlyCallout') }));
  }

  function bodyFor(item) {
    if (item.running) {
      return h('div', { class: 'hs-ib-state is-running', role: 'status' },
        kit.statusDot({ tone: 'accent', pulse: true }),
        h('div', null, h('h3', { text: t('runningTitle') }), h('p', { text: t('runningMessage') })));
    }
    const entry = cache.get(item.key);
    if (!entry || entry.version !== versionOf(item)) {
      return h('div', { class: 'hs-ib-paper is-loading', role: 'status', aria: { label: t('loadingReply') } }, kit.skeleton({ kind: 'mono', count: 5 }));
    }
    if (entry.phase === 'reply') return h('article', { class: 'hs-ib-paper' }, kit.markdown(entry.reply));
    if (entry.phase === 'noreply') {
      if (item.preview) {
        return h('div', { class: 'hs-ib-noreply' },
          h('article', { class: 'hs-ib-paper' }, kit.markdown(item.preview)),
          h('p', { class: 'hs-ib-note', text: t('previewOnly') }));
      }
      return h('div', { class: 'hs-ib-state' }, kit.icon('info', { size: 16 }),
        h('div', null, h('h3', { text: t('noReplyTitle') }), h('p', { text: t('noReplyMessage') })));
    }
    if (entry.phase === 'gone') {
      return h('div', { class: 'hs-ib-state is-gone' }, kit.icon('warning', { size: 16 }),
        h('div', null, h('h3', { text: t('goneTitle') }), h('p', { text: t('goneMessage') })),
        kit.button({ label: ctx.common('refresh'), icon: 'refresh', size: 'small', onClick: () => actions.refresh() }).el);
    }
    return kit.errorState({ error: entry.error, onRetry: () => { cache.delete(item.key); void load(item); renderBody(); } });
  }

  let bodySlot = null;
  function renderBody() {
    if (!current || !bodySlot) return;
    bodySlot.replaceChildren(bodyFor(current));
    const entry = cache.get(current.key);
    phase = current.running ? 'running' : (!entry || entry.version !== versionOf(current) ? 'loading' : entry.phase);
  }

  async function load(item) {
    if (item.running) return;
    const version = versionOf(item);
    const cached = cache.get(item.key);
    if (cached && cached.version === version && cached.phase !== 'error') return;
    try { controller?.abort(); } catch { /* ignore */ }
    controller = new AbortController();
    const seq = ++loadSeq;
    let entry;
    try {
      const payload = await ctx.api.rest(`/api/sessions/${encodeURIComponent(item.sessionId)}/messages`, {
        profile: item.profile, query: TRANSCRIPT_QUERY, signal: controller.signal,
      });
      const reply = model.finalReply(payload?.messages);
      entry = reply ? { version, phase: 'reply', reply: reply.text } : { version, phase: 'noreply', reply: '' };
    } catch (error) {
      if (isAbort(error)) return;
      entry = error?.kind === 'not_found' ? { version, phase: 'gone', reply: '' } : { version, phase: 'error', reply: '', error };
    }
    remember(item.key, entry);
    if (seq === loadSeq && current?.key === item.key) renderBody();
  }

  function render(item, opts) {
    bodySlot = h('div', { class: 'hs-ib-r-body' });
    content.replaceChildren(header(item, opts), actionBar(item), bodySlot, footer());
    renderBody();
  }

  return {
    el: scroller,
    scroller,
    /** Show an item (a new selection scrolls to the top). opts: { scopeAll } */
    show(item, opts = {}) {
      const fresh = current?.key !== item.key;
      current = item;
      currentOpts = { ...opts };
      scroller.classList.remove('is-empty');
      render(item, opts);
      if (fresh) scroller.scrollTop = 0;
      void load(item);
    },
    /** The shown item changed (read state, running, a new delivery): re-render, reloading the body if needed. */
    update(item, opts = {}) {
      if (!current || current.key !== item.key) return;
      const changed = versionOf(current) !== versionOf(item);
      const same = current.unread === item.unread && current.preview === item.preview && current.jobName === item.jobName && !changed
        && Boolean(currentOpts.scopeAll) === Boolean(opts.scopeAll);
      current = item;
      currentOpts = { ...opts };
      if (same) return;
      const top = scroller.scrollTop;
      render(item, opts);
      scroller.scrollTop = top;
      if (changed) void load(item);
    },
    /** Nothing selected: the "pick a result" state (blank while the list is still loading). */
    clear({ unread = 0, running = 0, blank = false } = {}) {
      current = null;
      phase = 'empty';
      bodySlot = null;
      toggleButton = null;
      try { controller?.abort(); } catch { /* ignore */ }
      scroller.classList.add('is-empty');
      if (blank) { content.replaceChildren(); return; }
      content.replaceChildren(kit.emptyState({
        icon: 'inbox',
        title: t('pickTitle'),
        // The header counts a run still going as unread (Hermes' flag); say so here, so the numbers add up (integ-matrix-a).
        message: [unread ? t('pickMessageUnread', { count: unread }) : (running ? '' : t('pickMessageRead')),
          running ? t('pickMessageRunning', { count: running }) : ''].filter(Boolean).join(' '),
      }));
    },
    abort() { try { controller?.abort(); } catch { /* ignore */ } },
    forget(key) { cache.delete(key); },
    reply(key) { return cache.get(key)?.reply || ''; },
    key() { return current?.key || null; },
    state() { return { key: current?.key || null, phase, cached: cache.size, locale: locale() || '' }; },
    focus() { try { scroller.focus({ preventScroll: true }); } catch { /* ignore */ } },
    focusBack() { try { back.focus({ preventScroll: true }); } catch { /* ignore */ } },
  };
}
