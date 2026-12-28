// Capiz › Chat: the chats in the sidebar. The rows are those of createProjectList in studio/shell.mjs, so they get the look of shell.css.
import { SIZES, keepChat, leaveSearch, searchOf, tell } from './around.mjs';

const DAY = 86400000;

/** The temporary ones, the pinned ones, then by day: [{ key, title?, month?, chats }]. `title` is a string key, `month` a time in that month. */
export function groupsOf(chats, now = Date.now()) {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const groups = new Map();
  const put = (key, more, chat) => { if (!groups.has(key)) groups.set(key, { key, ...more, chats: [] }); groups.get(key).chats.push(chat); };
  for (const chat of [...chats].sort((a, b) => Number(b.temporary) - Number(a.temporary) || Number(b.pinned) - Number(a.pinned) || b.updated - a.updated)) {
    // Midnights, not hours: a day has 23 or 25 hours when the clocks change.
    const days = Math.round((midnight - new Date(chat.updated).setHours(0, 0, 0, 0)) / DAY);
    if (chat.temporary) put('temporary', { title: 'listTemporary' }, chat);
    else if (chat.pinned) put('pinned', { title: 'listPinned' }, chat);
    else if (days <= 0) put('today', { title: 'listToday' }, chat);
    else if (days === 1) put('yesterday', { title: 'listYesterday' }, chat);
    else if (days < 7) put('week', { title: 'listWeek' }, chat);
    else if (days < 30) put('month', { title: 'listMonth' }, chat);
    else { const at = new Date(chat.updated); put(`${at.getFullYear()}-${at.getMonth()}`, { month: chat.updated }, chat); }
  }
  return [...groups.values()];
}
const monthName = (time) => {
  const at = new Date(time);
  return new Intl.DateTimeFormat(undefined, { month: 'long', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).format(at);
};

export function create(parts) {
  const { kit, h, t, fmt, engine, act, go, phone } = parts;
  const { state } = engine;
  const failed = tell(parts);
  const query = searchOf(engine);
  const drawn = new WeakMap();                 // row → what it shows, so that a row that stays the same is never touched
  let naming = null;                           // the row whose name is being changed: { id, end(save) }

  const closeDrawer = () => { globalThis.__hsLayout?.closeDrawerIfNarrow?.(); };
  /** The drawer closed over the focus: it goes to the page. */
  const leave = (node, view, params) => {
    closeDrawer();
    if (node.closest('[inert]')) document.querySelector('.hs-page:not([hidden]) .hs-k-title')?.focus({ preventScroll: true });
    void go(view, params);
  };

  // ---------- the parts ----------
  const begin = (params) => { query.set(''); leave(top, 'start', params); };
  const fresh = h('button', { class: 'hs-side-new', on: { click: () => begin({}) } }, kit.icon('compose', { size: 16 }), h('span', { class: 'hs-side-label', text: t('listNew') }), h('kbd', { class: 'hs-kbd', aria: { hidden: 'true' }, text: '⌘N' }));
  const ways = h('button', { class: 'hs-lc-list-ways', title: t('listNewMenu'), aria: { label: t('listNewMenu'), haspopup: 'menu' }, on: { click: () => void newMenu() } }, kit.icon('chevron-down', { size: 10 }));
  const top = h('div', { class: 'hs-lc-list-new' }, fresh, ways);
  const newMenu = () => kit.showMenu([
    { id: 'chat', title: t('listNew'), onSelect: () => begin({}) },
    { id: 'temporary', title: t('listNewTemporary'), subtitle: t('listTemporarySign'), onSelect: () => begin({ temporary: true }) },
  ], top);
  top.addEventListener('contextmenu', (event) => { event.preventDefault(); event.stopPropagation(); void newMenu(); });
  const search = kit.searchField({ placeholder: t('listSearch'), debounceMs: 120, onInput: type, onSubmit: (text) => { if (text.trim()) void go('find', { text: text.trim() }); } });
  const nothing = h('p', { class: 'hs-lc-list-nothing', role: 'status', hidden: true });
  const list = h('nav', { class: 'hs-lc-list-rows', aria: { label: t('listChats') } });
  const body = h('div', { class: 'hs-lc-list' }, search.el, h('div', { class: 'hs-lc-list-scroll' }, nothing, list));

  /** The page changes only after the first letter. */
  function type(text) {
    const had = query.text.trim();
    query.set(text);
    const wanted = text.trim();
    if (wanted === had) return;
    if (wanted) { void go('find', { text: wanted }); return; }
    // The next words may follow at once, so the field keeps the focus that the conversation would take.
    const here = document.activeElement === search.input;
    void Promise.resolve(leaveSearch(parts)).finally(() => { if (here && !query.text) search.input.focus(); });
  }
  query.on((text) => { if (search.value !== text) search.set(text); if (state.phase === 'ready') draw(); });

  // ---------- the menu at a name ----------
  function itemsFor(chat, holder) {
    const size = SIZES.indexOf(state.prefs?.textSize);
    const sized = (step) => () => act.prefsSet({ textSize: SIZES[size + step] }).catch(failed);
    return [
      { id: 'rename', title: t('listRename'), onSelect: () => rename(chat, holder) },
      chat.temporary ? { id: 'keep', title: t('pageKeep'), onSelect: () => keepChat(parts, chat.id) }
        : { id: 'pin', title: t(chat.pinned ? 'listUnpin' : 'listPin'), onSelect: () => act.set({ chat: chat.id, pinned: !chat.pinned }).catch(failed) },
      ...(phone ? [] : [
        { separator: true },
        { id: 'window', title: t('listWindow'), onSelect: () => act.windowOpen({ chat: chat.id }).catch(failed) },
        { id: 'save', title: t('listSave'), onSelect: () => act.save({ chat: chat.id }).catch(failed) },
      ]),
      { separator: true },
      { id: 'larger', title: t('listLarger'), enabled: size >= 0 && size < SIZES.length - 1, onSelect: sized(1) },
      { id: 'smaller', title: t('listSmaller'), enabled: size > 0, onSelect: sized(-1) },
      // Capiz asks first, with a question of the Mac, so on the phone only a temporary chat can go: it goes at once.
      ...(phone && !chat.temporary ? [] : [{ separator: true }, { id: 'delete', title: t(chat.temporary ? 'pageErase' : 'listDelete'), onSelect: () => remove(chat, holder) }]),
    ];
  }
  async function openMenu(holder, event) {
    const chat = state.chats.find((entry) => entry.id === holder.dataset.row);
    if (!chat) return;
    holder.classList.add('is-asked');
    const done = () => holder.classList.remove('is-asked');
    try { await kit.showMenu(itemsFor(chat, holder).map((item) => (item.onSelect ? { ...item, onSelect: () => { done(); return item.onSelect(); } } : item)), event); } finally { done(); }
  }
  async function remove(chat, holder) {
    const rows = [...list.querySelectorAll('.hs-side-item')];
    const at = rows.indexOf(holder.firstElementChild);
    const next = rows[at + 1] ?? rows[at - 1];
    try {
      const { removed } = await act.delete({ chat: chat.id });
      if (removed && (document.activeElement === document.body || holder.contains(document.activeElement))) (next?.isConnected ? next : search.input).focus({ preventScroll: true });
    } catch (error) { failed(error); }
  }

  /** The name turns into a field where it stands. Return or a click elsewhere keeps the new name, Esc the old one. */
  function rename(chat, holder) {
    naming?.end(true);
    const [node] = holder.children;
    const input = h('input', { class: 'hs-lc-list-name', type: 'text', value: chat.title, aria: { label: t('listName') }, attrs: { maxlength: 120, spellcheck: 'false', autocomplete: 'off' } });
    const end = (save) => {
      if (naming?.id !== chat.id) return;
      naming = null;
      const title = input.value.trim();
      const focused = document.activeElement === input;
      input.remove();
      holder.classList.remove('is-naming');
      if (focused) node.focus({ preventScroll: true });
      if (!save || !title || title === chat.title) return;
      node.querySelector('.hs-side-label').textContent = title;
      drawn.delete(holder);
      act.set({ chat: chat.id, title }).catch((error) => { failed(error); draw(); });
    };
    input.addEventListener('keydown', (event) => {
      // The Return that ends a word of an input method (Japanese, Chinese) comes as key 229.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end(event.key === 'Enter');
    });
    input.addEventListener('blur', () => end(true));
    naming = { id: chat.id, end };
    holder.classList.add('is-naming');
    holder.append(input);
    input.focus();
    input.select();
  }

  // ---------- rows ----------
  function markOf(chat) {
    if (chat.phase === 'waiting') return h('span', { class: 'hs-lc-list-wait', role: 'img', title: t('listWaiting'), aria: { label: t('listWaiting') } }, kit.icon('clock', { size: 12 }));
    if (chat.phase !== 'idle') return kit.spinner({ size: 11, label: t('listBusy') });
    if (chat.unread && chat.id !== state.open?.id) return h('span', { class: 'hs-lc-list-dot', role: 'img', aria: { label: t('listUnread') } });
    // At the open chat its "…" stands there.
    return h('span', { class: 'hs-lc-list-time', text: chat.id === state.open?.id ? '' : fmt.relTime(chat.updated, { style: 'narrow' }) });
  }
  const nameOf = (chat) => kit.cleanText(chat.title, 120) || t(chat.temporary && chat.empty ? 'listTemporaryNew' : 'listNameless');
  /** The dashed bubble stands wherever a temporary chat does. */
  const sign = () => h('span', { class: 'hs-lc-list-sign', role: 'img', title: t('listTemporarySign'), aria: { label: t('listTemporarySign') } }, kit.icon('local-chat:temporary', { size: 14 }));
  function fill(holder, chat) {
    const name = nameOf(chat);
    const mark = markOf(chat);
    const here = chat.id === state.open?.id;
    const looks = JSON.stringify([name, mark.outerHTML, here, chat.temporary]);
    if (drawn.get(holder) === looks) return;
    drawn.set(holder, looks);
    const [node, more] = holder.children;
    more.title = t('listMore', { name });
    more.setAttribute('aria-label', more.title);
    mark.classList.add('hs-side-mark');
    holder.classList.toggle('is-current', here && mark.classList.contains('hs-lc-list-time'));
    node.replaceChildren(...(chat.temporary ? [sign()] : []), h('span', { class: 'hs-side-label', attrs: { dir: 'auto' }, text: name }), mark);
    node.title = name;
    node.classList.toggle('is-temporary', chat.temporary);
    node.classList.toggle('is-active', here);
    if (here) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
  }
  function make(id) {
    const node = h('button', { class: 'hs-side-item hs-lc-list-row', on: { click: () => leave(node, 'talk', { chat: id }) } });
    const more = h('button', { class: 'hs-side-more', aria: { haspopup: 'menu' }, on: { click: (event) => void openMenu(holder, event) } }, kit.icon('more', { size: 14 }));
    const holder = h('div', { class: 'hs-side-row', dataset: { row: id } }, node, more);
    holder.addEventListener('contextmenu', (event) => { if (naming?.id === id) return; event.preventDefault(); event.stopPropagation(); void openMenu(holder, event); });
    return holder;
  }
  /** Puts `nodes` into `parent` and moves only what is not in its place. */
  function place(parent, nodes) {
    const stay = new Set(nodes);
    for (const node of [...parent.children]) if (!stay.has(node)) node.remove();
    nodes.forEach((node, i) => { if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null); });
  }

  function draw() {
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    const words = query.text.trim().toLowerCase();
    // An empty chat is none yet. A temporary one always stands here, so that nobody can think it is an ordinary one.
    const all = state.chats.filter((chat) => !chat.empty || chat.temporary);
    const shown = words ? all.filter((chat) => !chat.temporary && chat.title.toLowerCase().includes(words)) : all;
    if (naming && !shown.some((chat) => chat.id === naming.id)) naming.end(false);
    const rows = new Map([...list.querySelectorAll('.hs-side-row')].map((node) => [node.dataset.row, node]));
    const heads = new Map([...list.children].map((node) => [node.dataset.group, node]));
    place(list, groupsOf(shown).map((group) => {
      const title = group.title ? t(group.title) : monthName(group.month);
      const node = heads.get(group.key) ?? h('div', { class: 'hs-lc-list-group', role: 'group', dataset: { group: group.key } }, h('h3'));
      const [head] = node.children;
      if (head.textContent !== title) { head.textContent = title; node.setAttribute('aria-label', title); }
      place(node, [head, ...group.chats.map((chat) => { const row = rows.get(chat.id) ?? make(chat.id); fill(row, chat); return row; })]);
      return node;
    }));
    // A row that had to move lost the focus on the way.
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
    nothing.hidden = shown.length > 0 || state.phase !== 'ready';
    const text = nothing.hidden ? '' : t(all.length ? 'listNotFound' : 'listNone');
    if (nothing.textContent !== text) nothing.textContent = text;
  }

  return {
    top,
    body,
    draw(_state, note) { if (note.has('phase', 'chats', 'open', 'chat')) draw(); },
    hide() { naming?.end(true); },
  };
}
