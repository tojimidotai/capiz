// Capiz › Agents: the detail column for the selected agent (DESIGN §6.9): a header (avatar, name, Active,
// Running / Starting…, description, "Chat with <agent>", More actions) and the agent's tabs
// Overview · Instructions · Model · Abilities · Advanced. The tab views are built per agent and kept while that agent
// stays selected, so a SOUL draft survives tab switches; switching agent with unsaved instructions asks first.
// Stage 3 (T2 s3-card; DESIGN-3 §6.10), with the agent card on: the 44 px header avatar is kit.agentAvatar and a button
// that opens the card; "Chat with <agent>" becomes the split button "New chat ▾" (a new chat with this agent; the menu
// has Open direct chat and Customise…).

import { DETAIL_TABS } from './logic.mjs';
import { createOverview } from './overview.mjs';
import { createInstructions } from './instructions.mjs';
import { createModelTab } from './model.mjs';
import { createAbilities } from './abilities.mjs';
import { createAdvanced } from './advanced.mjs';

const BUILDERS = {
  overview: createOverview,
  instructions: createInstructions,
  model: createModelTab,
  abilities: createAbilities,
  advanced: createAdvanced,
};

export function createDetail(env) {
  const { ctx, t, actions } = env;
  const { kit } = ctx;
  const h = kit.h;
  let name = '';
  let tab = 'overview';
  let views = new Map();
  let row = null;

  const avatarSlot = h('div', { class: 'hs-ag-dhead-avatar' });
  const nameEl = h('h2', { class: 'hs-ag-dname' });
  const badges = h('span', { class: 'hs-ag-dbadges' });
  const desc = h('p', { class: 'hs-ag-ddesc' });
  const chat = kit.button({ label: '', kind: 'secondary', icon: 'compose', onClick: () => { if (row) actions.chatWith(row); } });
  const cardMode = () => env.flags?.agentCard === true;
  const split = kit.splitButton({
    label: t('newChat'),
    icon: 'compose',
    kind: 'secondary',
    onClick: () => { if (row) actions.chatWith(row); },
    menu: () => (row ? actions.cardMenuItems(row) : []),
  });
  split.el.classList.add('hs-ag-newchat');
  const more = kit.button({ icon: 'more', kind: 'secondary', title: ctx.common('moreActions'), ariaLabel: ctx.common('moreActions'), onClick: () => { if (row) void kit.showMenu(actions.menuItems(row), more.el); } });
  const head = h('header', { class: 'hs-ag-dhead' },
    avatarSlot,
    h('div', { class: 'hs-ag-dtitles' }, h('div', { class: 'hs-ag-dname-row' }, nameEl, badges), desc),
    h('div', { class: 'hs-ag-dactions' }, chat.el, split.el, more.el));
  const tabs = kit.segmented({
    items: DETAIL_TABS.map((id) => ({ id, title: t(`tab_${id}`) })),
    value: tab,
    ariaLabel: t('detailTabsLabel'),
    onChange: (id) => { void setTab(id, { fromUser: true }); },
  });
  tabs.el.classList.add('hs-ag-tabs');
  const pane = h('div', { class: 'hs-ag-pane', role: 'tabpanel' });
  const empty = h('div', { class: 'hs-ag-detail-empty' });
  const el = h('div', { class: 'hs-ag-detail' }, head, tabs.el, pane, empty);

  function renderHead() {
    if (!row) return;
    nameEl.textContent = row.name;
    const shownName = cardMode() ? kit.cleanText(row.botTitle || row.displayName, 64) : row.displayName;
    nameEl.title = shownName && shownName.toLowerCase() !== row.name.toLowerCase() ? t(cardMode() ? 'shownAsHint' : 'displayNameHint', { name: shownName }) : '';
    const list = [];
    if (row.isActive) list.push(kit.badge({ text: t('activeBadge'), tone: 'accent', title: t('activeHint') }));
    if (row.isDefault) list.push(kit.badge({ text: t('defaultBadge'), tone: 'neutral', title: t('defaultHint') }));
    list.push(row.status === 'starting'
      ? kit.statusDot({ tone: 'warn', pulse: true, label: t('statusStarting') })
      : kit.statusDot({ tone: 'ok', label: t('statusRunning') }));
    badges.replaceChildren(...list);
    desc.textContent = row.description || t('noDescriptionShort');
    desc.classList.toggle('is-empty', !row.description);
    chat.set({ label: t('chatWith', { name: row.name }), disabled: row.status === 'starting', disabledReason: row.status === 'starting' ? t('chatStartingReason') : '' });
    chat.el.hidden = cardMode();
    split.el.hidden = !cardMode();
    split.main.el.setAttribute('aria-label', t('newChatWith', { name: row.name }));
    split.setDisabled(row.status === 'starting', row.status === 'starting' ? t('chatStartingReason') : '');
    const picture = cardMode() ? env.pictureFor?.(row) : null;
    if (picture) {
      const open = env.cardOn?.() === true;
      const key = `av|${row.name}|${open}|${picture.kind}|${picture.src || ''}|${picture.hue || ''}|${picture.mark || ''}|${picture.initials || ''}`;
      if (avatarSlot.dataset.src !== key) {
        avatarSlot.dataset.src = key;
        const avatar = kit.agentAvatar({ picture, size: 44, label: open ? t('customiseAgent', { name: row.name }) : row.name, seed: row.name, interactive: open });
        if (open) {
          avatar.el.title = t('customiseAgent', { name: row.name });
          avatar.el.addEventListener('click', () => { if (row) actions.customise(row); });
        }
        avatarSlot.replaceChildren(avatar.el);
      }
      return;
    }
    const src = env.avatars.get(row.name) || '';
    if (avatarSlot.dataset.src !== `${row.name}|${src}`) {
      avatarSlot.dataset.src = `${row.name}|${src}`;
      const tile = kit.imageTile({ src: src || undefined, name: row.name, id: row.name, size: 44, shape: 'circle' });
      avatarSlot.replaceChildren(tile.el);
    }
  }

  function viewFor(id) {
    let view = views.get(id);
    if (!view) {
      view = BUILDERS[id]({ ...env, name, row: () => env.rowOf(name), go: (next) => setTab(next, { fromUser: true }) });
      views.set(id, view);
    }
    return view;
  }

  async function setTab(id, { fromUser = false, force = false } = {}) {
    const next = DETAIL_TABS.includes(id) ? id : 'overview';
    tab = next;
    tabs.set(next);
    if (fromUser) ctx.noteTab(next);
    if (!name) return;
    const view = viewFor(next);
    if (pane.firstChild !== view.el) pane.replaceChildren(view.el);
    view.show?.();
    try { await view.load({ force }); } catch { /* views render their own errors */ }
    env.onTabShown?.(next);
  }

  function dirty() {
    for (const view of views.values()) if (view.dirty?.()) return true;
    return false;
  }

  return {
    el,
    get name() { return name; },
    get tab() { return tab; },
    /** Show an agent. Returns false when the user kept unsaved instructions (nothing changed). */
    async select(nextName, { tab: wanted = null, confirmDirty = true } = {}) {
      if (nextName !== name && confirmDirty && dirty()) {
        const ok = await kit.confirm({
          title: t('discardTitle', { name }),
          message: t('discardMessage'),
          confirmLabel: t('discardConfirm'),
          cancelLabel: t('discardKeep'),
        });
        if (!ok) return false;
        for (const view of views.values()) view.discard?.(); // the kept draft goes too (rev-ux-4)
      }
      if (nextName !== name) {
        for (const view of views.values()) view.dispose?.();
        views = new Map();
        name = nextName;
        delete avatarSlot.dataset.src;
      }
      row = env.rowOf(name);
      const has = Boolean(row);
      head.hidden = !has;
      tabs.el.hidden = !has;
      pane.hidden = !has;
      empty.hidden = has;
      if (!has) {
        empty.replaceChildren(kit.emptyState({ icon: 'agents', title: t('noAgentTitle'), message: t('noAgentMessage') }));
        return true;
      }
      renderHead();
      await setTab(wanted || tab, { force: false });
      return true;
    },
    setTab,
    /** The roster changed (names, models, avatars): refresh the header and let the current view re-render. */
    update() {
      const before = row;
      row = env.rowOf(name);
      if (!row) return;
      renderHead();
      // Hermes started serving an agent that was "Starting…": its views showed the waiting state, so build them again.
      if (before && before.name === row.name && before.status === 'starting' && row.status !== 'starting') {
        for (const view of views.values()) view.dispose?.();
        views = new Map();
        void setTab(tab, { force: false });
        return;
      }
      for (const view of views.values()) view.rowChanged?.();
    },
    async reload({ force = true } = {}) {
      if (!name) return;
      const view = views.get(tab);
      if (view) { try { await view.load({ force }); } catch { /* own error state */ } }
    },
    dirty,
    debug() {
      const view = views.get(tab);
      return { tab, view: view?.debug?.() || null, dirty: dirty() };
    },
    view: (id) => views.get(id) || null,
    hide() { for (const view of views.values()) view.hide?.(); },
    dispose() { for (const view of views.values()) view.dispose?.(); views = new Map(); },
  };
}
