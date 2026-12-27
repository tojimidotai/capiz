// Capiz › Chat: what the views around the conversation share (list, find, side, menus, window). No view: only small helpers.
import { registerIcons } from '../../icons.mjs';
import { wordsOf } from './talk-parts.mjs';

registerIcons({
  'local-chat:around-front': '<path d="M5.75 2.25h4.5M6.5 2.25v3.9L4.25 9h7.5L9.5 6.15v-3.9M8 9v4.75"/>',
  'local-chat:around-zoom': '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.5 3.5M7 5v4M5 7h4"/>',
  'local-chat:around-page': '<rect x="3.25" y="1.75" width="9.5" height="12.5" rx="1.25"/><path d="M5.75 5h4.5M5.75 8h4.5M5.75 11h2.5"/>',
});

/** Sizes of the letters in the conversation, as in ChatTypes.swift. */
export const SIZES = Object.freeze([14, 15, 17, 19, 22]);
const LEVELS = Object.freeze(['off', 'low', 'medium', 'high', 'xhigh']);

// ---------- words ----------
export function errorText(t, error) {
  const key = `error_${error?.message ?? error}`;
  const text = t(key);
  return text === key ? t('error_unknown') : text;
}
/** A temporary chat becomes one like the others. It can fail when the disk is full: then it is still temporary, and that has to be said too. */
export const keepChat = ({ kit, t, engine }, chat) => engine.act.set({ chat, temporary: false }).then(
  () => { kit.toast({ kind: 'success', title: t('pageKept') }); },
  (error) => { kit.toast({ kind: 'error', title: t('pageNotKept'), detail: errorText(t, error) }); });
/** For a click whose answer is only a change somewhere else. The words fit the engine that answers. */
export const tell = (parts) => (error) => {
  const code = String(error?.message ?? error);
  parts.kit.toast({ kind: 'error', title: parts.t(`error_${code}`) === `error_${code}` ? parts.t('error_unknown') : wordsOf(parts, code) });
};

/** The levels that the model has, in their order. [] if it has none or is not known. */
export const levelsOf = (model) => LEVELS.filter((level) => model?.thinking?.includes(level));

/** Text with the places that match `query` in <mark>. */
export function marked(h, text, query) {
  const small = text.toLowerCase();
  const wanted = query.toLowerCase();
  // Some letters get longer in lower case; then the places would not fit the text any more.
  if (!wanted || small.length !== text.length) return [text];
  const nodes = [];
  let at = 0;
  for (let next = small.indexOf(wanted); next >= 0; next = small.indexOf(wanted, at)) {
    nodes.push(text.slice(at, next), h('mark', { text: text.slice(next, next + wanted.length) }));
    at = next + wanted.length;
  }
  nodes.push(text.slice(at));
  return nodes.filter((node) => node !== '');
}

// ---------- the search text ----------
// The field stands in the sidebar, or above the results while the sidebar is hidden. Both show the same words.
const searches = new WeakMap();
export function searchOf(engine) {
  if (!searches.has(engine)) {
    const listeners = new Set();
    const search = { text: '', on: (fn) => { listeners.add(fn); }, set(text) { if (text === search.text) return; search.text = text; for (const fn of listeners) fn(text); } };
    searches.set(engine, search);
  }
  return searches.get(engine);
}
/** Where the page was before the search: the open chat, or an empty one. A temporary chat stays the one that it is. */
export function leaveSearch({ engine, go }) {
  const chat = engine.state.open?.chat;
  return chat && (chat.temporary || !chat.empty) ? go('talk', { chat: chat.id }) : go('start', {});
}
