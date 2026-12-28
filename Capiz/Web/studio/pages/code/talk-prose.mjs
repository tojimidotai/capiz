// Capiz › Code: an answer of the agent as text, also while it is being written. Finished blocks are drawn once and stay
// (so a selection in them stays too); only the block that still grows is drawn again.

import { settledUntil } from './talk-model.mjs';

export function createProse({ kit, h, copy }, { className = '' } = {}) {
  const el = h('div', { class: ['hs-code-talk-prose', className], hidden: true });
  let id = null;
  let text = '';
  let whole = false;
  let settled = 0;
  let open = null;

  function reset() { el.replaceChildren(); text = ''; whole = false; settled = 0; open = null; }

  /** item: { id, text, done } or null. */
  function set(item) {
    el.hidden = !item?.text?.trim();
    if (el.hidden) { reset(); id = null; return; }
    if (item.id !== id) { reset(); id = item.id; }
    if (item.done) {
      if (!whole || item.text !== text) { el.replaceChildren(copy.dress(kit.markdown(item.text))); text = item.text; whole = true; open = null; }
      return;
    }
    if (item.text === text && !whole) return;
    if (whole || !item.text.startsWith(text)) reset();
    text = item.text;
    const until = settledUntil(text, settled);
    if (until > settled) {
      const ready = copy.dress(kit.markdown(text.slice(settled, until)));
      if (open) open.replaceWith(ready); else el.append(ready);
      open = null;
      settled = until;
    }
    const rest = kit.markdown(text.slice(settled));
    if (open) open.replaceWith(rest); else el.append(rest);
    open = rest;
  }
  return { el, set };
}
