// Capiz › Agents: the roster column (DESIGN §6.9): one row per agent (avatar, name, Active, model, latest
// chat, a warning when routines or settings need attention, "Starting…" while Hermes is not serving it yet), a filter
// field once the list is long, and the Bot Mode card underneath.
// Stage 3 (T2 s3-card): with the agent card on, the avatar is kit.agentAvatar (32 px) drawn from the page's picture
// record (`pictureFor`, DESIGN-3 §3.2), so the roster shows the same picture as every other surface; each row also
// carries the drop attributes of DESIGN-3 §9.5 (a drop starts a new chat with that agent once N3/C2 land).

import * as logic from './logic.mjs';

const FILTER_FROM = 9;

export function createRoster({ ctx, t, onSelect, menuFor, botCard, pictureFor = null }) {
  const { kit, fmt } = ctx;
  const h = kit.h;
  const tiles = new Map(); // name → { src, el }
  let query = '';
  let last = null;

  const search = kit.searchField({ placeholder: t('rosterFilter'), ariaLabel: t('rosterFilter'), onInput: (value) => { query = value; if (last) render(last); } });
  search.el.classList.add('hs-ag-roster-search');
  search.el.hidden = true;
  const group = kit.insetGroup({ title: t('rosterTitle'), rows: [] });
  group.el.classList.add('hs-ag-roster-group');
  const status = h('div', { class: 'hs-ag-roster-status' });
  const el = h('div', { class: 'hs-ag-roster' }, search.el, status, group.el, botCard?.el || null);

  function avatarFor(row, avatars) {
    const picture = typeof pictureFor === 'function' ? pictureFor(row) : null;
    if (picture) {
      const key = `av|${picture.kind}|${picture.src || ''}|${picture.hue || ''}|${picture.mark || ''}|${picture.initials || ''}`;
      const cachedAvatar = tiles.get(row.name);
      if (cachedAvatar && cachedAvatar.src === key) return cachedAvatar.el;
      const avatar = kit.agentAvatar({ picture, size: 32, label: row.name, seed: row.name });
      avatar.el.classList.add('hs-ag-avatar');
      avatar.el.setAttribute('aria-hidden', 'true');
      tiles.set(row.name, { src: key, el: avatar.el });
      return avatar.el;
    }
    const src = avatars.get(row.name) || '';
    const cached = tiles.get(row.name);
    if (cached && cached.src === src) return cached.el;
    const tile = kit.imageTile({ src: src || undefined, name: row.name, id: row.name, size: 32, shape: 'circle' });
    tile.el.classList.add('hs-ag-avatar');
    tiles.set(row.name, { src, el: tile.el });
    return tile.el;
  }

  function modelLine(row) {
    // rev-ux-9: the friendly name the composer shows; the raw id is the line's tooltip.
    const model = fmt.modelName?.(row.model) || row.model;
    if (row.model) return row.provider ? t('rosterModel', { model, provider: logic.providerName(row.provider) }) : model;
    return t('rosterNoModel');
  }

  function chatLine(row) {
    const s = row.lastSession;
    if (!s) return t('rosterNoChats');
    const title = s.title || s.preview || t('untitledChat');
    return Number.isFinite(s.lastActive) ? t('rosterLastChat', { title, time: fmt.relTime(s.lastActive) }) : t('rosterLastChatNoTime', { title });
  }

  function rowFor(row, { selected, avatars, attention }) {
    const titleNode = h('span', { class: 'hs-ag-rname' },
      h('span', { class: 'hs-ag-rname-text', text: row.name }),
      row.isActive ? kit.badge({ text: t('activeBadge'), tone: 'accent', title: t('activeHint') }) : null);
    const subtitle = h('span', { class: 'hs-ag-rsub' },
      h('span', { class: ['hs-ag-rline', row.model ? null : 'is-warn'], text: modelLine(row), title: row.model || undefined }),
      h('span', { class: 'hs-ag-rline is-chat', text: chatLine(row) }));
    let accessory = null;
    const count = attention.get(row.name) || 0;
    if (row.status === 'starting') accessory = kit.statusDot({ tone: 'warn', pulse: true, label: t('statusStarting') });
    // Says what the number counts, not only in a tooltip (integ-matrix-b).
    else if (count) accessory = kit.badge({ text: t('rosterAttentionShort', { count }), tone: 'warn', dot: true, title: t('rosterAttention', { count }) });
    const parts = [row.name, row.isActive ? t('activeBadge') : '', modelLine(row), chatLine(row), row.status === 'starting' ? t('statusStarting') : '', count ? t('rosterAttention', { count }) : ''];
    const handle = kit.row({
      id: row.name,
      leading: avatarFor(row, avatars),
      title: titleNode,
      subtitle,
      accessory,
      selected,
      onOpen: () => onSelect(row.name),
      menu: () => menuFor(row),
      ariaLabel: parts.filter(Boolean).join(', '),
    });
    handle.el.classList.add('hs-ag-rrow');
    // DESIGN-3 §9.5 drop target: a new unsent chat with this agent (handled by chat-core's dropTargetAt in W3).
    handle.el.dataset.hsDrop = 'agent';
    handle.el.dataset.hsAgent = row.name;
    handle.el.dataset.hsTarget = 'new';
    return handle;
  }

  function render(input) {
    last = input;
    const { rows = [], selected = '', avatars = new Map(), attention = new Map(), loading = false } = input;
    search.el.hidden = rows.length < FILTER_FROM;
    const needle = query.trim().toLowerCase();
    const shown = needle ? rows.filter((row) => [row.name, row.displayName, row.description, row.model].join(' ').toLowerCase().includes(needle)) : rows;
    if (loading && !rows.length) {
      group.setRows([]);
      status.replaceChildren(kit.skeleton({ kind: 'rows', count: 3 }));
      group.el.hidden = true;
      return;
    }
    group.el.hidden = false;
    status.replaceChildren();
    group.setTitle(t('rosterTitle'), rows.length);
    if (!shown.length && needle) {
      group.setRows([kit.row({ title: t('rosterNoMatch'), leading: 'search' })]);
      return;
    }
    group.setRows(shown.map((row) => rowFor(row, { selected: row.name === selected, avatars, attention })));
    for (const name of [...tiles.keys()]) if (!rows.some((row) => row.name === name)) tiles.delete(name);
  }

  return {
    el,
    render,
    focusSelected() {
      el.querySelector('.hs-k-row.is-selected .hs-k-row-main')?.focus?.({ preventScroll: true });
    },
    scrollToSelected() {
      el.querySelector('.hs-k-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
    },
    forgetAvatar(name) { tiles.delete(name); },
  };
}
