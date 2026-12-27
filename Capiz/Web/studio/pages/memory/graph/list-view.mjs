// Capiz › Memory › Graph: the list view (DESIGN §6.6 "List view": the same data as an inset list, for
// accessibility, small windows and very large maps). Same filter as the map; the highlight narrows the rows.
// Groups: one per skill category (largest first, most used skills first), then MEMORY.md and USER.md entries.

import { listGroups, categoryTitle, originKey, shortLabel } from './model.mjs';
import { paletteIndex } from './render.mjs';

function swatch(h, node) {
  if (node.kind === 'memory') return h('span', { class: `hs-mg-swatch is-memory is-src-${node.source}`, attrs: { 'aria-hidden': 'true' } });
  return h('span', { class: `hs-mg-swatch is-skill c${paletteIndex(node.category)}${node.pinned ? ' is-pinned' : ''}${node.state === 'stale' || node.state === 'archived' ? ' is-stale' : ''}`, attrs: { 'aria-hidden': 'true' } });
}

/**
 * Render the list. opts: { kit, t, fmt, model, visible (Set), matches (Set | null), query, selectedId, onOpen(id),
 * large: { count, onShowMap } | null }. → { el, setSelected(id), focusSelected(), rows: Map id → row handle }
 */
export function renderListView({ kit, t, fmt, model, visible, matches, query, selectedId, onOpen, large = null }) {
  const h = kit.h;
  const rows = new Map();
  const parts = [];
  if (large) {
    parts.push(kit.infoCallout({
      tone: 'info',
      icon: 'list',
      title: t('largeTitle'),
      text: t('largeText', { count: fmt.num(large.count) }),
      action: { label: t('largeShowMap'), kind: 'secondary', onClick: () => large.onShowMap?.() },
    }));
  }
  const groups = listGroups(model, visible, matches);
  if (!groups.length) {
    parts.push(matches
      ? kit.emptyState({ icon: 'search', title: t('summaryNoMatches'), message: t('listNoMatches', { query }) })
      : kit.emptyState({ icon: 'filter', title: t('filterEmptyTitle'), message: t('filterEmptyMessage') }));
  }
  for (const group of groups) {
    const title = group.kind === 'category' ? categoryTitle(group.category) : (group.kind === 'memory' ? t('listGroupMemory') : t('listGroupProfile'));
    const groupRows = group.nodes.map((node) => {
      let subtitle;
      let meta = null;
      if (node.kind === 'skill') {
        const used = node.useCount > 0 ? t('listUsed', { count: node.useCount }) : t('listUnused');
        subtitle = `${used} · ${t(originKey(node.createdBy))}`;
        const badges = [];
        if (node.pinned) badges.push(kit.badge({ text: t('badgePinned'), tone: 'accent' }));
        if (node.state === 'stale') badges.push(kit.badge({ text: t('badgeStale'), tone: 'warn' }));
        if (node.state === 'archived') badges.push(kit.badge({ text: t('badgeArchived'), tone: 'neutral' }));
        if (badges.length) meta = h('span', { class: 'hs-mg-row-badges' }, ...badges);
        else if (node.timestamp) meta = fmt.relTime(node.timestamp);
      } else {
        const card = model.cards.get(node.id);
        const body = String(card?.body || '').replace(/\s+/g, ' ').trim();
        const title = String(node.label || '').replace(/…$/, '');
        subtitle = shortLabel(body.startsWith(title) ? body.slice(title.length).trim() || body : body, 120);
      }
      const handle = kit.row({
        id: node.id,
        leading: swatch(h, node),
        title: node.kind === 'memory' ? shortLabel(node.label, 90) : node.label,
        subtitle,
        meta,
        accessory: 'chevron',
        selected: node.id === selectedId,
        onOpen: () => onOpen?.(node.id),
      });
      handle.el.classList.add('hs-mg-row');
      rows.set(node.id, handle);
      return handle;
    });
    parts.push(kit.insetGroup({ title, count: group.nodes.length, rows: groupRows }).el);
  }
  const el = h('div', { class: 'hs-mg-list-inner' }, ...parts);
  let current = selectedId || null;
  return {
    el,
    rows,
    setSelected(id) {
      if (current && rows.has(current)) rows.get(current).setSelected(false);
      current = id || null;
      if (current && rows.has(current)) rows.get(current).setSelected(true);
    },
    focusSelected() {
      const handle = (current && rows.get(current)) || rows.values().next().value;
      handle?.focus?.();
      handle?.el?.scrollIntoView?.({ block: 'nearest' });
    },
  };
}
