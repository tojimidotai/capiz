// Capiz › Chat: the files that go along with the next question. Each one says what Capiz has read of it, and for a long document which
// pages the model gets. While a question is changed, the files that belong to it stand here too.
import { say, show } from './talk-parts.mjs';

/** changed(): another file or another range. */
export function createTray(parts, shared, { changed }) {
  const { h, t, kit, act } = parts;
  const el = h('ul', { class: 'hs-lc-tray', aria: { label: t('composerFiles') }, hidden: true });
  const chips = new Map();               // file id → { el, draw(file) }
  const ranges = new Map();              // file id → [from, to] that the person has chosen
  let open = null;
  let kept = null;                       // while a question is changed: its files, [{ id, from, to, of }]

  const files = () => {
    const fresh = (open?.files ?? []).filter((file) => !file.sent);
    const old = (kept ?? []).map((entry) => open?.file(entry.id)).filter(Boolean);
    return [...old, ...fresh.filter((file) => !old.includes(file))];
  };
  const rangeOf = (file) => ranges.get(file.id) ?? [1, file.fits || file.pages];

  // ---------- which pages ----------
  // A file that took too long was read only as far as Capiz came: that is not the memory of the model.
  const pagesLine = (file) => file.state === 'ready' && file.done < file.pages ? t('composerPagesRead', { done: file.done, count: file.pages })
    : file.fits && file.fits < file.pages ? t('composerPagesFit', { fits: file.fits, count: file.pages }) : t('composerPagesAll', { count: file.pages });
  function choosePages(file, anchor) {
    const [from, to] = rangeOf(file);
    const field = (label, value) => { const input = h('input', { type: 'number', value: String(value), attrs: { min: '1', max: String(file.pages), inputmode: 'numeric' } }); return { input, el: h('label', null, h('span', { text: label }), input) }; };
    const [first, last] = [field(t('composerPagesFrom'), from), field(t('composerPagesTo'), to)];
    const wrong = h('p', { class: 'hs-lc-pages-wrong', role: 'alert', hidden: true, text: t('composerPagesWrong', { count: file.pages }) });
    const use = kit.button({ label: t('composerPagesUse'), kind: 'primary', onClick: take });
    const body = h('div', { class: 'hs-lc-pop hs-lc-pages' }, h('b', { text: file.name }), h('p', { text: pagesLine(file) }),
      h('div', null, first.el, last.el), wrong, use.el);
    const pop = kit.popover({ anchor, content: body, placement: 'top', width: 280, label: t('composerPages'), onClose: () => anchor.setAttribute('aria-expanded', 'false') });
    anchor.setAttribute('aria-expanded', 'true');
    function take() {
      const [a, b] = [first, last].map(({ input }) => Number(input.value));
      const fits = Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= a && b <= file.pages;
      show(wrong, !fits);
      if (!fits) return;
      ranges.set(file.id, [a, b]);
      pop.close('close');
      changed();
    }
    body.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); take(); } });
  }

  // ---------- one file ----------
  function makeChip(id) {
    const picture = open.file(id).kind === 'picture';
    const name = h('b');
    const note = h('small');
    const bar = h('i', { class: 'hs-lc-chip-bar', attrs: { 'aria-hidden': 'true' }, hidden: true });
    const pages = kit.button({ label: t('composerPages'), kind: 'plain', size: 'small', onClick: () => choosePages(open.file(id), pages.el) });
    pages.el.setAttribute('aria-haspopup', 'dialog');
    pages.el.setAttribute('aria-expanded', 'false');
    let help = null;
    const helper = kit.button({ label: ' ', kind: 'secondary', size: 'small', onClick: (event) => help?.run(event) });
    const remove = h('button', { class: 'hs-lc-x', on: { click: () => take(id) } }, shared.icon('close', { size: 10 }));
    const node = h('li', { class: 'hs-lc-chip' }, picture ? shared.thumb(open.id, open.file(id)) : shared.sheet(), h('span', { class: 'hs-lc-chip-words' }, name, note), helper.el, pages.el, remove, bar);
    return { el: node, pages: pages.el, draw(file) {
      const [from, to] = rangeOf(file);
      const reading = file.state === 'reading';
      const failed = file.state === 'failed';
      say(name, file.name);
      name.title = file.name;
      const part = file.pages > 1 && !reading && (from > 1 || to < file.pages);
      say(note, failed ? t(`error_${shared.known(file.error)}`)
        : reading ? (file.pages ? t('composerReading', { page: file.done, count: file.pages }) : t('composerReadingFile'))
          : part ? t('talkFilePart', { from, to, count: file.pages })
            : file.noText ? t('composerNoText', { count: file.noText }) : shared.about(file));
      node.classList.toggle('is-bad', failed);
      show(bar, reading);
      bar.style.setProperty('--done', file.pages ? String(file.done / file.pages) : '0.3');
      help = failed ? shared.help(file.error, { chat: open.id, file: file.id }) : file.noText ? shared.help('file_empty', { chat: open.id, file: file.id }) : null;
      if (failed && file.error === 'file_empty' && !file.noText) help = null;
      show(helper.el, Boolean(help));
      if (help) helper.setLabel(help.label);
      show(pages.el, file.pages > 1 && !reading && !failed && (part || file.fits < file.pages || Boolean(kept)));
      remove.setAttribute('aria-label', t('composerRemove', { name: file.name }));
      remove.title = t('composerRemoveShort');
    } };
  }
  function take(id) {
    const old = kept?.some((entry) => entry.id === id);
    if (old) kept = kept.filter((entry) => entry.id !== id);
    // A file of an older question belongs to that one too: here it is only left out.
    if (open.file(id)?.sent) { ranges.delete(id); changed(); return; }
    act.fileRemove({ chat: open.id, file: id }).then(() => ranges.delete(id), shared.tell);
  }

  function draw(chat) {
    open = chat;
    const list = open && !open.loading ? files() : [];
    for (const [id, chip] of chips) if (!list.some((file) => file.id === id)) { chip.el.remove(); chips.delete(id); }
    list.forEach((file, i) => {
      if (!chips.has(file.id)) chips.set(file.id, makeChip(file.id));
      const chip = chips.get(file.id);
      chip.draw(file);
      if (el.children[i] !== chip.el) el.insertBefore(chip.el, el.children[i] ?? null);
    });
    show(el, list.length > 0);
  }
  return {
    el, draw,
    get count() { return files().length; },
    /** A file that Capiz could not read has to go first. */
    get blocked() { return files().some((file) => file.state === 'failed'); },
    /** A picture for a model that cannot look at pictures. */
    get pictures() { return files().some((file) => file.kind === 'picture' && file.state !== 'failed'); },
    /** For chat.send: pages only where somebody has chosen some, otherwise Capiz takes as many as fit. */
    get chosen() { return files().map((file) => { const range = file.pages ? ranges.get(file.id) : null; return range ? { id: file.id, from: range[0], to: range[1] } : { id: file.id }; }); },
    /** entries: the files of the question that is being changed; null: no question is. */
    keep(entries) { kept = entries; for (const entry of entries ?? []) if (entry.of) ranges.set(entry.id, [entry.from || 1, entry.to || entry.of]); },
    get kept() { return kept; },
    /** "Choose other pages": for the first file of which only a part was read. */
    askPages() { const file = files().find((entry) => entry.pages > 1 && (rangeOf(entry)[0] > 1 || rangeOf(entry)[1] < entry.pages)); if (file) choosePages(file, chips.get(file.id).pages); },
  };
}
