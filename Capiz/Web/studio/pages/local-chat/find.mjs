// Capiz › Chat: the search over all chats. Names come from the list, sentences from Capiz (chat.find).
import { errorText, leaveSearch, marked, searchOf } from './around.mjs';

const MOST = 100;
/** So many places of a chat are shown at first. */
const FIRST = 3;

/** A sentence as it reads: without the marks of the model and the signs of Markdown. */
const plain = (text) => text.replace(/\s*\[[dw]\d[^\]]{0,40}\]/g, '').replace(/[*`|#]+/g, ' ').replace(/\s+/g, ' ').replace(/ (?=[.,;:!?])/g, '');

/** What stands before and after the found words. Capiz cuts it after 60 and 120 signs, in the middle of a word: half a word goes, and "…" says that there is more. */
export const beforeOf = (text) => plain(text.length < 59 ? text : text.replace(/^\S*\s+/, '… '));
export const afterOf = (text) => plain(text.length < 119 ? text : text.replace(/…$/, '').replace(/\s+\S*$/, ' …'));

/** One group for each saved chat, the newest first: [{ chat, named, hits }]. `named`: the words are in its name too. */
export function groupHits(chats, hits, text) {
  const words = text.toLowerCase();
  const of = Map.groupBy(hits, (hit) => hit.chat);
  return chats.filter((chat) => !chat.empty && !chat.temporary).map((chat) => ({ chat, named: chat.title.toLowerCase().includes(words), hits: of.get(chat.id) ?? [] }))
    .filter((group) => group.named || group.hits.length)
    .sort((a, b) => Number(b.named) - Number(a.named) || b.chat.updated - a.chat.updated);
}

export function create(parts) {
  const { kit, h, t, fmt, engine, act, go } = parts;
  const { state } = engine;
  const query = searchOf(engine);
  let turn = 0;
  let asked = '';                 // what the shown result belongs to, or will belong to
  let result = null;              // { text, hits, more }
  let error = null;
  let active = false;
  const unfolded = new Set();

  const search = kit.searchField({ placeholder: t('listSearch'), debounceMs: 120, onInput: (text) => { query.set(text); if (text.trim()) run(text.trim()); else void leaveSearch(parts); } });
  const field = h('div', { class: 'hs-lc-find-field' }, search.el);
  const title = h('h2', { tabIndex: -1 });
  const count = h('p', { role: 'status' });
  const close = kit.button({ label: t('findClose'), kind: 'plain', size: 'small', onClick: () => leave() });
  const list = h('div', { class: 'hs-lc-find-list' });
  const el = h('section', { class: 'hs-lc-around hs-lc-find', aria: { label: t('findTitle') }, on: { keydown: keys } },
    h('div', { class: 'hs-lc-find-in' }, field, h('header', null, h('div', null, title, count), close.el), list));

  function leave() { query.set(''); void leaveSearch(parts); }
  /** Up and down go from place to place, Esc goes back to where the search began. */
  function keys(event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...list.querySelectorAll('button')];
    const at = rows.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
    if (!rows[next]) return;
    event.preventDefault();
    rows[next].focus();
  }

  async function run(text) {
    asked = text;
    const mine = (turn += 1);
    el.setAttribute('aria-busy', 'true');
    try {
      const { hits, more } = await act.find({ text, limit: MOST });
      if (mine !== turn) return;
      if (result?.text !== text) { unfolded.clear(); el.scrollTop = 0; }
      result = { text, hits, more };
      error = null;
    } catch (failure) {
      if (mine !== turn) return;                   // an older search ends with "not_now"
      result = null;
      error = failure;
    }
    el.setAttribute('aria-busy', 'false');
    if (active) draw();
  }

  const open = (chat, message) => { globalThis.__hsLayout?.closeDrawerIfNarrow?.(); void go('talk', message ? { chat, message } : { chat }); };
  function row(hit) {
    const who = [t(hit.role === 'user' ? 'findYou' : 'findAnswer'), hit.seen ? '' : t('findOther')].filter(Boolean);
    return h('button', { class: 'hs-lc-find-hit', on: { click: () => open(hit.chat, hit.message) } },
      h('span', { class: 'hs-lc-find-who' }, ...who.map((text) => h('span', { text }))),
      h('span', { class: 'hs-lc-find-text' }, beforeOf(hit.before), h('mark', { text: hit.match }), afterOf(hit.after)));
  }
  function block({ chat, hits }) {
    const all = unfolded.has(chat.id) || hits.length <= FIRST + 1;
    const name = kit.cleanText(chat.title, 120) || t('listNameless');
    const more = all ? null : h('button', { class: 'hs-lc-find-more', dataset: { more: chat.id }, text: t('findMore', { count: hits.length - FIRST }), on: { click: () => {
      unfolded.add(chat.id);
      draw();
      list.querySelector(`[data-chat="${CSS.escape(chat.id)}"]`)?.querySelectorAll('.hs-lc-find-hit')[FIRST]?.focus({ preventScroll: true });
    } } });
    return h('article', { dataset: { chat: chat.id } },
      h('h3', null, h('button', { title: t('findOpen', { name }), on: { click: () => open(chat.id) } }, h('span', null, ...marked(h, name, asked)), h('time', { text: fmt.dateTime(chat.updated, { style: 'date' }) }))),
      ...hits.slice(0, all ? hits.length : FIRST).map(row), more);
  }

  function draw() {
    // The field in the sidebar is enough while the sidebar can be seen.
    field.hidden = globalThis.__hsLayout?.state?.().sidebarVisible === true;
    if (search.value !== query.text) search.set(query.text);
    title.textContent = t('findFor', { words: asked });
    if (error) {
      count.textContent = '';
      list.replaceChildren(h('p', { class: 'hs-lc-find-none', role: 'alert', text: errorText(t, error) }), kit.button({ label: t('buttonAgain'), onClick: () => run(asked) }).el);
      return;
    }
    if (!result) { count.textContent = t('findBusy'); return; }
    const groups = groupHits(state.chats, result.hits, result.text);
    const places = groups.reduce((sum, group) => sum + group.hits.length + Number(group.named), 0);
    count.textContent = places ? t(result.more ? 'findFirst' : 'findCount', { places: t('findPlaces', { count: places }), chats: t('findChats', { count: groups.length }) }) : t('findNothing');
    kit.keepFocus(list, () => list.replaceChildren(...(places ? groups.map(block) : [h('p', { class: 'hs-lc-find-none', text: t('findWhere') })])));
  }

  return {
    el,
    /** The frame calls it for go('find', { text }). */
    show({ text } = {}) { active = true; if (text) query.set(text); if (query.text.trim() && query.text.trim() !== asked) void run(query.text.trim()); },
    draw(_state, note) {
      active = true;
      const text = query.text.trim();
      if (text && (text !== asked || note.all)) void run(text);
      if (note.has('chats')) draw();
    },
    hide() { active = false; turn += 1; asked = ''; },
  };
}
