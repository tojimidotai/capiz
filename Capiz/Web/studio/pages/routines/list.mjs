// Capiz › Routines: the grouped list (DESIGN §6.7): Needs attention, Scheduled, Paused, Finished as inset
// groups; each row shows a status glyph, the name, "agent · schedule" and what happens next (or what went wrong). A
// running row carries Stop. Per-agent load failures show a banner above the list; the rest still renders.

import { rowMeta, scheduleWords } from './words.mjs';

const GROUP_TITLES = { attention: 'groupAttention', scheduled: 'groupScheduled', paused: 'groupPaused', finished: 'groupFinished' };

/**
 * createList({ ctx, t, onOpen(job, rowHandle), onStop(job), menuFor(job) }) → { el, render(state), focusFirst() }.
 * state: { groups, errors: [{profile, error}], selectedKey, pending: Map(key → {phase}), now, scopeAll, empty,
 *          onRetry(profile), onNew(), onTemplates(), onClearFilters() }.
 */
export function createList({ ctx, t, onOpen, onStop, menuFor }) {
  const { kit } = ctx;
  const h = kit.h;
  const banners = h('div', { class: 'hs-rt-banners' });
  const groupsEl = h('div', { class: 'hs-rt-groups', role: 'region', aria: { label: t('listLabel') } });
  const el = h('div', { class: 'hs-rt-list' }, banners, groupsEl);
  const rows = new Map();

  function leading(status, pending) {
    if (status.running || pending?.phase === 'starting') return h('span', { class: 'hs-rt-lead is-running' }, kit.spinner({ size: 14 }));
    const glyph = status.attention === 'failed' ? ['error', 'is-danger']
      : status.attention === 'delivery' ? ['warning', 'is-warn']
        : status.attention === 'overdue' ? ['clock', 'is-warn']
          : status.finished ? ['check', 'is-muted']
            : status.paused ? ['pause', 'is-muted']
              : ['routines', 'is-ok'];
    return h('span', { class: ['hs-rt-lead', glyph[1]] }, kit.icon(glyph[0], { size: 15 }));
  }

  function subtitle(job, words, scopeAll) {
    const schedule = h('span', { class: ['hs-rt-sched', words.mono && 'is-mono'], text: words.text });
    if (!scopeAll) return h('span', { class: 'hs-rt-sub' }, schedule);
    return h('span', { class: 'hs-rt-sub' }, h('span', { class: 'hs-rt-agent', text: job.profile }), h('span', { class: 'hs-rt-dot', text: '·', attrs: { 'aria-hidden': 'true' } }), schedule);
  }

  function rowFor(job, state) {
    const pending = state.pending?.get(job.key) || null;
    const words = scheduleWords(job, { t, locale: undefined, now: state.now });
    const meta = rowMeta(job, { t, now: state.now, pending });
    const metaEl = h('span', { class: ['hs-rt-meta', `is-${meta.tone}`], text: meta.text });
    let accessory = 'chevron';
    if (meta.status.running && job.actionable) {
      const stop = kit.button({
        label: t('stop'),
        size: 'small',
        icon: 'stop',
        busy: pending?.phase === 'stopping',
        onClick: (event) => { event.stopPropagation(); onStop?.(job); },
      });
      kit.disableForReadOnly(stop);
      accessory = stop;
    }
    const handle = kit.row({
      id: job.key,
      leading: leading(meta.status, pending),
      title: job.name,
      subtitle: subtitle(job, words, state.scopeAll),
      meta: metaEl,
      accessory,
      selected: job.key === state.selectedKey,
      onOpen: (event, rowHandle) => onOpen?.(job, rowHandle),
      menu: () => menuFor?.(job) || [],
      ariaLabel: t('rowLabel', { name: job.name, agent: job.profile, schedule: words.text, status: meta.text }),
    });
    handle.el.classList.add('hs-rt-row');
    handle.el.dataset.attention = meta.status.attention || '';
    rows.set(job.key, handle);
    return handle;
  }

  function renderBanners(state) {
    const items = (state.errors || []).map(({ profile, error }) => kit.infoCallout({
      tone: 'warn',
      title: t('partialError', { agent: profile }),
      text: [kit.errorTitle(error), error?.message && error.message !== kit.errorTitle(error) ? error.message : ''].filter(Boolean).join(' · '),
      action: { label: ctx.common('retry'), icon: 'refresh', kind: 'secondary', onClick: () => state.onRetry?.(profile) },
    }));
    banners.replaceChildren(...items);
    banners.hidden = !items.length;
  }

  function renderEmpty(state) {
    if (state.empty === 'nomatch') {
      return kit.emptyState({ icon: 'search', title: t('noMatchTitle'), message: t('noMatchMessage'), actions: [{ label: t('clearFilters'), onClick: () => state.onClearFilters?.() }] });
    }
    const title = state.scopeAll ? t('emptyTitle') : t('emptyAgentTitle', { agent: state.scopeName });
    const newButton = kit.button({ label: t('newRoutine'), kind: 'primary', icon: 'plus', onClick: () => state.onNew?.() });
    const templates = kit.button({ label: t('browseTemplates'), onClick: () => state.onTemplates?.() });
    return kit.emptyState({ icon: 'routines', title, message: t('emptyMessage'), actions: [newButton, templates] });
  }

  function render(state) {
    const active = globalThis.document?.activeElement;
    const focusedKey = active instanceof Element ? active.closest('.hs-rt-row')?.dataset.id : null;
    const focusedStop = Boolean(active instanceof Element && active.closest('.hs-k-row-accessory'));
    rows.clear();
    renderBanners(state);
    if (!state.groups.length) {
      groupsEl.replaceChildren(state.empty ? renderEmpty(state) : h('div'));
      return;
    }
    const nodes = state.groups.map((group) => {
      const handles = group.jobs.map((job) => rowFor(job, state));
      const node = kit.insetGroup({ title: t(GROUP_TITLES[group.id]), count: group.jobs.length, rows: handles });
      node.el.dataset.group = group.id;
      return node.el;
    });
    groupsEl.replaceChildren(...nodes);
    if (focusedKey && rows.has(focusedKey)) {
      const row = rows.get(focusedKey);
      const target = focusedStop ? row.el.querySelector('.hs-k-row-accessory button:not(:disabled)') : row.main;
      (target || row.main)?.focus?.({ preventScroll: true });
    }
  }

  return {
    el,
    render,
    row: (key) => rows.get(key) || null,
    focusFirst() { el.querySelector('.hs-k-row-main')?.focus?.(); },
  };
}
