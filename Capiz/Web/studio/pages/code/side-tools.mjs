// Capiz › Code: small parts that the four views of the side panel share (look: side.css).

import { dayName } from './side-model.mjs';

export function sideTools(ctx) {
  const { kit, h, t, fmt, page, act } = ctx;

  /** A pane: what is in it scrolls, foot stays. */
  const pane = (name, ...children) => h('section', { class: ['hs-code-side-pane', `is-${name}`], hidden: true }, ...children);

  /** The title of a pane with one quiet line below. */
  const head = (title, text = '') => h('div', { class: 'hs-code-side-head' }, h('h2', { text: title }), text ? h('p', { text }) : null);

  /** One line on a tinted ground. tone: warn · info · ok · accent. */
  const banner = ({ tone = 'info', glyph = tone === 'warn' ? 'warning' : 'info', text = '', action = null, live = false }) => h('div', { class: ['hs-code-side-banner', `is-${tone}`], role: live ? 'status' : null },
    kit.icon(glyph, { size: 14 }), h('p', { text }), action);

  /** Nothing to show: icon, what is so, what that means, and what one can do. */
  const empty = ({ glyph, title, text = '', actions = [] }) => h('div', { class: 'hs-code-note hs-code-side-empty' }, kit.icon(glyph, { size: 22 }), h('h2', { text: title }), text ? h('p', { text }) : null,
    actions.length ? h('div', { class: 'hs-code-actions' }, ...actions) : null);

  /** "14:02" for today, else with its day. */
  const when = (at) => fmt.dateTime(at, { style: dayName(at) === 'today' ? 'time' : 'medium' });
  const clock = (at) => fmt.dateTime(at, { style: 'time' });
  const day = (at) => { const name = dayName(at); return name === 'today' ? t('sideToday') : name === 'yesterday' ? t('sideYesterday') : fmt.dateTime(at, { style: 'date' }); };

  /** Text for the composer. When the panel lies over the conversation it closes first, so that the person sees the text. */
  function tell(what) {
    if (!page.narrow()) { page.compose(what); return; }
    page.closeSide();
    requestAnimationFrame(() => page.compose(what));
  }

  /** copy: in the copy from before this request. */
  const show = (project, path, copy) => act.show({ project, ...(path ? { path } : {}), ...(copy ? { copy } : {}) }).catch((error) => page.fail(error));

  /** A long list in portions: draws the first ones and a button for the next. */
  function portions(list, items, make, size = 100) {
    let next = 0;
    const more = kit.button({ size: 'small', kind: 'plain', onClick: () => add(true) });
    const line = h('li', { class: 'hs-code-side-more' }, more);
    function add(byHand = false) {
      const part = items.slice(next, next + size).map(make);
      next += part.length;
      line.remove();
      list.append(...part);
      const left = items.length - next;
      if (left > 0) { more.setLabel(t('sideShowMore', { count: Math.min(size, left) })); list.append(line); }
      if (byHand) part[0]?.querySelector('button')?.focus({ preventScroll: true });
    }
    add();
    return list;
  }

  /** Draws again without losing the keyboard's place, also when the element that has it is used again. */
  function redraw(root, render) {
    const active = root.contains(document.activeElement) ? document.activeElement : null;
    kit.keepFocus(root, render);
    if (active?.isConnected && document.activeElement !== active) active.focus({ preventScroll: true });
  }

  /** A few names in one line, the others as a number. */
  function names(paths, max = 6) {
    const shown = paths.slice(0, max).map((path) => kit.cleanText(path, 160));
    return paths.length > max ? `${shown.join(', ')} ${t('sideAndMore', { count: paths.length - max })}` : shown.join(', ');
  }

  return { pane, head, banner, empty, when, clock, day, tell, show, portions, redraw, names };
}
