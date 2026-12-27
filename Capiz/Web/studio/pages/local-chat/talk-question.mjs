// Capiz › Chat: a question of the person: its pictures, its files, its words, and below them on pointing "Change" and "Copy". A changed
// question is a new version; the arrows go through them.
import { createProse } from './prose.mjs';
import { createPicture } from './rich/picture.mjs';
import { say, show } from './talk-parts.mjs';

/** Longer questions show their beginning first. */
const LONG = 900;
const LINES = 14;

/** A bubble is as wide as its longest line. Balanced lines alone would leave the box at its full width. */
export function tighten(bubbles) {
  for (const { bubble } of bubbles) bubble.style.width = '';
  const range = document.createRange();
  const wide = bubbles.map(({ bubble, words }) => {
    // Code and tables need the room that they can get.
    if (!bubble.offsetParent || words.querySelector('pre, table, hr')) return 0;
    let [left, right] = [Infinity, -Infinity];
    const letters = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
    while (letters.nextNode()) {
      range.selectNodeContents(letters.currentNode);
      for (const box of range.getClientRects()) if (box.width) { left = Math.min(left, box.left); right = Math.max(right, box.right); }
    }
    // The dots and numbers of a list are no text, but they stand before it.
    for (const list of words.querySelectorAll('ul, ol, blockquote')) {
      const box = list.getBoundingClientRect();
      if (getComputedStyle(list).direction === 'rtl') right = Math.max(right, box.right); else left = Math.min(left, box.left);
    }
    return right > left ? right - left : 0;
  });
  // 28 for the padding, 2 for the border, 1 for what was rounded.
  bubbles.forEach(({ bubble }, i) => { if (wide[i]) bubble.style.width = `${Math.ceil(wide[i]) + 31}px`; });
}

export function createQuestion({ h, t, kit, act, go }, shared, { onStep, keep }) {
  let known = null;
  let chat = '';
  let opened = false;
  const shots = h('div', { class: 'hs-lc-shots', hidden: true });
  const files = h('div', { class: 'hs-lc-files', hidden: true });
  // Read like an answer, but nothing in it is a mark: there is no source and no file that it could mean.
  const prose = createProse({ t, copyText: (text) => act.copy({ text }), onLink: (address) => { void shared.ask(act.link({ chat, url: address })); }, own: true });
  const words = h('div', { class: 'hs-lc-words' }, prose.el);
  const more = h('button', { class: 'hs-lc-unfold', hidden: true, on: { click: () => keep(() => { opened = !opened; fold(); }) } });
  const bubble = h('div', { class: 'hs-lc-bubble' }, words, more);
  const steps = shared.stepper({ before: t('talkQuestionBefore'), after: t('talkQuestionAfter'), onStep });
  const change = kit.button({ label: t('talkChange'), icon: 'edit', kind: 'plain', size: 'small', title: t('talkChangeTitle'), onClick: () => go('composer', { edit: known.id }) });
  const copy = kit.button({ label: t('talkCopy'), icon: 'copy', kind: 'plain', size: 'small', title: t('talkCopyQuestion'), onClick: () => { void shared.ask(act.copy({ text: known.text })); } });
  const under = h('div', { class: 'hs-lc-under' }, change.el, copy.el, steps.el);
  const el = h('div', { class: 'hs-lc-said' }, h('h2', { class: 'hs-lc-unseen', text: t('talkYou') }), shots, files, bubble, under);

  function fold() {
    const long = known.text.length > LONG || known.text.split('\n', LINES + 2).length > LINES;
    show(more, long);
    bubble.classList.toggle('is-folded', long && !opened);
    say(more, t(opened ? 'talkLess' : 'talkMore'));
    more.setAttribute('aria-expanded', String(opened));
  }
  /** A picture is there to be looked at. Its name is only said, and is seen when the picture does not come. */
  function shot(file) {
    const { el: picture } = createPicture({ t, load: (mark) => shared.picture(chat, mark) }, { mark: { kind: 'page', file: file.id }, caption: file.name, site: null });
    return file.out || !file.kept ? h('div', { class: 'hs-lc-shot-out' }, picture, h('small', { text: t('talkFileOut') })) : picture;
  }
  function card(entry, file) {
    if (!file) return h('div', { class: 'hs-lc-file is-gone' }, shared.sheet(), h('span', null, h('b', { text: t('talkFileGone') })));
    const part = entry.of && (entry.from > 1 || entry.to < entry.of);
    const note = file.out || !file.kept ? t('talkFileOut') : part ? t('talkFilePart', { from: entry.from, to: entry.to, count: entry.of }) : shared.about(file);
    const mark = { kind: 'page', key: `d${file.n}p${entry.from || 0}`, n: file.n, page: entry.of ? entry.from || 1 : 0, file: file.id, name: file.name, pages: file.pages };
    return h('button', { class: 'hs-lc-file', title: t('talkFileShow', { name: file.name }), aria: { label: t('talkFileShow', { name: file.name }) }, on: { click: () => go('side', { mark, near: '' }) } },
      shared.sheet(), h('span', null, h('b', { text: file.name }), h('small', { text: note })));
  }

  return {
    el, bubble: { bubble, words },
    /** → whether its words are new, so that the bubble has to be measured. */
    draw(message, open) {
      chat = open.id;
      const entries = (message.files ?? []).map((entry) => ({ entry, file: open.file(entry.id) }));
      const says = JSON.stringify(entries.map(({ entry, file }) => [entry, file?.name, file?.pages, file?.out, file?.kept]));
      if (files.dataset.says !== says) {
        files.dataset.says = says;
        const pictures = entries.filter(({ file }) => file?.kind === 'picture');
        shots.dataset.count = String(pictures.length);
        shots.replaceChildren(...pictures.map(({ file }) => shot(file)));
        show(shots, pictures.length > 0);
        const others = entries.filter(({ file }) => file?.kind !== 'picture');
        files.replaceChildren(...others.map(({ entry, file }) => card(entry, file)));
        show(files, others.length > 0);
      }
      if (known === message) return false;
      const fresh = known?.text !== message.text;
      known = message;
      prose.draw({ text: message.text });
      show(bubble, Boolean(message.text.trim()));
      show(copy.el, Boolean(message.text.trim()));
      fold();
      steps.draw(message.ver);
      return fresh;
    },
    stop() { prose.stop(); },
  };
}
