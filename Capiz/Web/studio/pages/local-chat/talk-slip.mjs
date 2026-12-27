// Capiz › Chat: a slip unfolds right under the line that it belongs to: a page of a document, a page of the web, a thought, a list.
// There is one at a time. The line that was clicked only moves when the slip would lie below the edge. What a slip shows from a file or the web is the text that the
// model was given, letter for letter; the marked words are part of it.
import { siteOf } from './prose.mjs';
import { createPicture } from './rich/picture.mjs';
import { createEase, turning } from './rich/turns.mjs';

/** So much of a page stands in a slip before "Show all of the text". */
const AROUND = 420;

export function createSlip({ h, t, kit, act, go, small }, shared, place) {
  let open = null;                       // { key, line, el, id, onClose }
  let number = 0;

  function close({ focus = false } = {}) {
    if (!open) return;
    const { el, line, onClose } = open;
    open = null;
    const holder = el.closest('.hs-lc-slip-row') ?? el;
    const inside = holder.contains(document.activeElement);
    line.setAttribute('aria-expanded', 'false');
    line.removeAttribute('aria-controls');
    place.keep(() => holder.remove(), line.isConnected ? line : null);
    if ((focus || inside) && line.isConnected) line.focus({ preventScroll: true });
    onClose?.();
  }

  /**
   * line: the button that was clicked. put(el): takes the slip to its place. head: what stands in its first line. tools: buttons there.
   * → the slip, or null when the same line was clicked again (it closes then).
   */
  function unfold({ key, line, put, head, tools = [], body, plain = false, onClose = null }) {
    const again = open?.key === key;
    if (open && !open.el.isConnected) open = null;
    // Closing the old one and opening the new one is one movement for the line that was clicked.
    let made = null;
    place.keep(() => {
      const before = open;
      if (before) close();
      if (again) return;
      number += 1;
      const id = `hsLcSlip${number}`;
      const shut = kit.button({ icon: 'close', kind: 'plain', size: 'small', ariaLabel: t('talkSlipClose'), title: t('talkSlipClose'), onClick: () => close({ focus: true }) });
      const el = h('section', { class: ['hs-lc-slip', plain && 'is-plain'], id, aria: { label: t('talkSlip') } },
        h('header', { class: 'hs-lc-slip-head' }, ...head, h('span', { class: 'hs-lc-grow' }), ...tools, shut), h('div', { class: 'hs-lc-slip-body' }, body));
      el.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close({ focus: true }); } });
      put(el);
      line.setAttribute('aria-expanded', 'true');
      line.setAttribute('aria-controls', id);
      open = { key, line, el, onClose };
      made = open;
    }, line);
    if (made) place.show(made.el, line);
    return made;
  }

  // ---------- where it goes ----------
  /** Behind the paragraph, the row or the point that holds the mark. While the text grows its end is drawn anew, so there it goes behind the text. */
  function under(mark, prose, growing) {
    return (el) => {
      const row = mark.closest('tr');
      const block = [...prose.children].find((child) => child.contains(mark));
      if (!block || (growing && block === prose.lastElementChild)) { prose.after(el); return; }
      if (row) {
        row.after(h('tr', { class: 'hs-lc-slip-row' }, h('td', { attrs: { colspan: String(row.cells.length) } }, el)));
        return;
      }
      const point = mark.closest('li');
      if (point) point.append(el); else block.after(el);
    };
  }

  // ---------- a page of a document, a page of the web ----------
  /** The text with its passage marked. Long texts begin a little before the passage; the rest is one click away. */
  function passage({ text, passage: found }) {
    const box = h('div', { class: 'hs-lc-given' });
    const [start, end] = found ? [found[0], found[0] + found[1]] : [0, 0];
    const words = (from, to) => (found && from <= start && to >= end ? [text.slice(from, start), h('mark', { text: text.slice(start, end) }), text.slice(end, to)] : [text.slice(from, to)]);
    const put = (...parts) => { box.replaceChildren(...parts); if (turning(text)) createEase()(box); };
    // Cut at a blank, never inside a word.
    const from = start > AROUND ? start - AROUND + Math.max(0, text.slice(start - AROUND, start).search(/\s/) + 1) : 0;
    const until = Math.min(text.length, end + AROUND * (found ? 1 : 2));
    const to = until < text.length ? Math.max(end, until - Math.max(0, [...text.slice(end, until)].reverse().join('').search(/\s/))) : until;
    put(...[from > 0 ? '… ' : '', ...words(from, to), to < text.length ? ' …' : ''].filter(Boolean));
    if (from === 0 && to === text.length) return [box];
    const all = kit.button({ label: t('talkSlipAll'), kind: 'plain', size: 'small', onClick: () => {
      place.keep(() => { put(...words(0, text.length)); box.classList.add('is-all'); box.tabIndex = 0; all.el.remove(); }, all.el.closest('.hs-lc-slip'));
      const spot = box.querySelector('mark');
      if (spot) box.scrollTop = Math.max(0, spot.offsetTop - box.offsetTop - 60);
      box.focus({ preventScroll: true });
    } });
    all.el.classList.add('hs-lc-slip-all');
    return [box, all.el];
  }
  /** mark: as judgeMark gives it. near: the sentence before it. */
  function show(mark, { near, line, put, chat }) {
    const page = mark.kind === 'page';
    const body = h('div', { class: 'hs-lc-slip-text', aria: { busy: 'true' } }, h('p', { class: 'hs-lc-slip-wait', text: t('talkSlipWait') }));
    const caption = h('span', { class: 'hs-lc-soft' });
    const tools = [];
    if (page && !mark.picture) {
      caption.textContent = mark.page ? mark.name : '';
      tools.push(kit.button({ label: small ? t('buttonMain') : t(mark.page ? 'talkSlipWhole' : 'talkSlipWholeText'), kind: 'plain', size: 'small', onClick: () => go('side', { mark, near }) }));
    } else if (!page) {
      caption.textContent = mark.source.title;
      if (!small) tools.push(kit.button({ label: t('talkSlipWholeText'), kind: 'plain', size: 'small', onClick: () => go('side', { mark, near }) }));
      tools.push(kit.button({ label: t('talkSlipBrowser'), title: mark.source.url, kind: 'plain', size: 'small', onClick: () => { void shared.ask(act.link({ chat, url: mark.source.url })); } }));
    }
    const title = page ? (mark.page ? t('talkSlipPage', { page: mark.page, count: mark.pages }) : mark.name) : siteOf(mark.source.url) || mark.source.site;
    const made = unfold({
      key: `${mark.key}|${near}|${line.dataset.at ?? ''}`, line, put, tools, body,
      head: [shared.icon(page ? (mark.picture ? 'image' : 'file') : 'globe', { size: 13 }), h('b', { text: title }), caption],
    });
    if (!made) return;
    if (mark.picture) {
      body.replaceChildren(createPicture({ t, load: (which) => shared.picture(chat, which) }, { mark }).el);
      body.removeAttribute('aria-busy');
      place.show(made.el, line);
      return;
    }
    const answer = page ? act.filePage({ chat, file: mark.file, ...(mark.page ? { page: mark.page } : {}), near }) : act.webPage({ chat, n: mark.n, near });
    answer.then((found) => {
      if (open !== made) return;
      const quoted = !page && !mark.source.read;
      const says = !found.text.trim() ? t('talkSlipEmpty') : quoted ? t('talkSlipListed') : found.passage ? t(page ? 'talkSlipClosest' : 'talkSlipClosestWeb') : near ? t('talkSlipNothing') : t('talkSlipGiven');
      body.replaceChildren(h('p', { class: 'hs-lc-slip-says', text: says }), ...(found.text.trim() ? passage(found) : []), ...(found.cut ? [h('p', { class: 'hs-lc-slip-says', text: t('talkSlipCut') })] : []));
    }, (error) => {
      if (open === made) body.replaceChildren(h('p', { text: t(`error_${shared.known(error)}`) }));
    }).finally(() => { body.removeAttribute('aria-busy'); if (open === made && line.isConnected) place.show(made.el, line); });
  }

  return {
    unfold, close, show, under,
    get key() { return open?.el.isConnected ? open.key : null; },
    /** Reads something of an answer without the slip that lies in it. */
    without(read) {
      const el = open?.el.isConnected ? open.el.closest('.hs-lc-slip-row') ?? open.el : null;
      if (!el) return read();
      const next = el.nextSibling;
      const parent = el.parentNode;
      el.remove();
      try { return read(); } finally { parent.insertBefore(el, next); }
    },
    /** A drawing took the slip away together with its paragraph. */
    check() { if (open && !open.el.isConnected) { open.line.setAttribute('aria-expanded', 'false'); const { onClose } = open; open = null; onClose?.(); } },
  };
}
