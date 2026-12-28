// Capiz › Chat: the panel on the right: the real page of a file with the passage marked, the text as the model got it, a picture, or what a
// web source says. It opens only when somebody asks for it (go('side', …)). Texts of files and web pages are shown as plain text, never as HTML.
import { errorText, tell } from './around.mjs';
import { linkOf } from './engine.mjs';
import { shortName, usedMarks } from './marks.mjs';
import { createEase, turning } from './rich/turns.mjs';

const HAS_LETTERS = (file) => file.kind !== 'picture';

/** What the panel can show: every file, then every web source that an answer used. `marks`: all real marks of the visible answers. */
export function thingsOf(open, marks) {
  const files = open.files.filter((file) => file.state !== 'failed').map((file) => ({ kind: 'file', key: file.id, file }));
  const used = new Set(marks.filter((mark) => mark.kind === 'source').map((mark) => mark.n));
  return [...files, ...open.sources.filter((source) => used.has(source.n)).map((source) => ({ kind: 'source', key: `w${source.n}`, source }))];
}
/** Whether the model has a page: `fits` speaks of a file that is not sent yet. Of a sent one the answers say which pages they were given. */
export function wasRead(file, page, messages = []) {
  if (!page) return true;
  if (!file.sent) return page <= file.fits;
  const given = messages.flatMap((message) => message.given ?? []).filter((entry) => entry.file === file.id);
  return !given.length || given.some((entry) => page >= entry.from && page <= entry.to);
}
/** The pages of a file that answers name, each once, in order: the tabs. */
export const pagesUsed = (marks, id) => [...new Set(marks.filter((mark) => mark.kind === 'page' && mark.file === id && mark.page).map((mark) => mark.page))].sort((a, b) => a - b);

export function create(parts) {
  const { kit, h, t, engine, act, go } = parts;
  const { state } = engine;
  const failed = tell(parts);
  let chat = null;                 // the chat that the panel stands in
  let now = null;                  // { kind: 'file' | 'source', key, page, near }
  let shown = null;                // what came for it: { text, passage, cut, picture }
  let trouble = null;
  let marks = [];
  let asText = false;
  let large = false;
  let turn = 0;
  let loaded = '';                 // the place that was asked for last
  let active = false;
  let opener = null;               // where the focus goes when the panel closes

  // ---------- the parts ----------
  const name = h('button', { class: 'hs-lc-side-name', aria: { haspopup: 'menu' }, on: { click: (event) => void choose(event) } });
  const heading = h('h2', { tabIndex: -1 });
  const back = kit.button({ icon: 'chevron-left', kind: 'plain', size: 'small', ariaLabel: t('sideBefore'), title: t('sideBefore'), onClick: () => turnTo(now.page - 1) });
  const next = kit.button({ icon: 'chevron-right', kind: 'plain', size: 'small', ariaLabel: t('sideNext'), title: t('sideNext'), onClick: () => turnTo(now.page + 1) });
  const number = h('input', { type: 'text', aria: { label: t('sidePage') }, attrs: { inputmode: 'numeric', maxlength: 5, autocomplete: 'off' }, on: { focus: () => number.select(), blur: () => jump(), keydown: (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); jump(); } } } });
  const of = h('span');
  const steps = h('div', { class: 'hs-lc-side-steps', role: 'group', aria: { label: t('sidePages') } }, back.el, h('label', null, number, of), next.el);
  const closing = kit.button({ icon: 'close', kind: 'plain', size: 'small', ariaLabel: t('sideClose'), title: t('sideClose'), onClick: () => close() });
  const caption = h('p', { class: 'hs-lc-side-caption', role: 'status' });
  const zoom = kit.button({ icon: 'local-chat:around-zoom', kind: 'plain', size: 'small', ariaLabel: t('sideLarge'), title: t('sideLarge'), onClick: () => { large = !large; draw(); toPassage(); } });
  const text = kit.button({ label: t('sideText'), kind: 'plain', size: 'small', title: t('sideTextTitle'), onClick: () => { asText = !asText; draw(); toPassage(); } });
  const scroll = h('div', { class: 'hs-lc-side-scroll', role: 'region', tabIndex: 0, on: { keydown: (event) => {
    if (event.target !== scroll || event.metaKey || event.altKey || event.ctrlKey || steps.hidden) return;
    if (event.key === 'ArrowLeft') turnTo(now.page - 1); else if (event.key === 'ArrowRight') turnTo(now.page + 1); else return;
    event.preventDefault();
  } } });
  const tabs = h('nav', { class: 'hs-lc-side-tabs', aria: { label: t('sideTabs') } });
  const ask = kit.button({ icon: 'message', size: 'small', onClick: () => askAbout() });
  const outside = kit.button({ icon: 'external', kind: 'plain', size: 'small', onClick: () => openOutside() });
  const foot = h('footer', null, ask.el, outside.el);
  const el = h('aside', { class: 'hs-lc-around hs-lc-side', aria: { label: t('sideTitle') } },
    h('header', null, heading, steps, closing.el), h('div', { class: 'hs-lc-side-line' }, caption, zoom.el, text.el), h('div', { class: 'hs-lc-side-body' }, scroll, tabs), foot);

  // ---------- where the panel is ----------
  const thing = () => {
    const { open } = state;
    if (!now || !open) return null;
    return now.kind === 'source' ? { source: open.source(now.n) } : { file: open.file(now.key) };
  };
  function look(next) { now = next; asText = false; large = false; }
  /** Without a wish: the first thing that the last answer named, else the first file. */
  function first() {
    const { open } = state;
    if (!open) return null;
    const last = open.messages.findLast((message) => message.role === 'model' && usedMarks(message, open.sources, open.files).length);
    const mark = last && usedMarks(last, open.sources, open.files)[0];
    if (mark) return placeOf(mark);
    const [thing1] = thingsOf(open, marks);
    return thing1 ? { kind: 'file', key: thing1.key, page: thing1.file.pages && 1 } : null;
  }
  const placeOf = (mark, near) => (mark.kind === 'source' ? { kind: 'source', key: `w${mark.n}`, n: mark.n, near } : { kind: 'file', key: mark.file, page: mark.page, near });
  function turnTo(page, near) {
    const file = thing()?.file;
    if (!file?.pages || !(page >= 1 && page <= file.pages)) { number.value = String(now?.page ?? ''); return; }
    now = { ...now, page, near };
    void load();
    draw();
  }
  function jump() {
    const page = Number(number.value.trim());
    if (page !== now?.page) turnTo(Number.isInteger(page) ? page : 0);
  }
  /** Other files and sources of this chat. */
  async function choose(event) {
    const things = thingsOf(state.open, marks);
    const title = (entry) => (entry.kind === 'file' ? kit.cleanText(entry.file.name, 90) : `${entry.source.site}: ${kit.cleanText(entry.source.title, 60)}`);
    await kit.showMenu(things.map((entry) => ({ id: entry.key, title: title(entry), checked: entry.key === now.key, onSelect: () => {
      look(entry.kind === 'file' ? { kind: 'file', key: entry.key, page: entry.file.pages && (pagesUsed(marks, entry.key)[0] ?? 1) } : { kind: 'source', key: entry.key, n: entry.source.n });
      void load();
      draw();
    } })), event);
  }
  function close() {
    // The place in the answer that opened the panel gets the focus back, if the focus would be lost otherwise.
    const inside = el.contains(document.activeElement);
    const from = opener;
    opener = null;
    void go('side', { close: true });
    if (inside && from?.isConnected) from.focus({ preventScroll: true });
  }

  // ---------- what the buttons do ----------
  const passage = () => (shown?.passage ? shown.text.slice(shown.passage[0], shown.passage[0] + shown.passage[1]) : '');
  /** Words that are marked with the mouse come first, then the passage. */
  function chosen() {
    const selection = getSelection();
    return selection && !selection.isCollapsed && scroll.contains(selection.anchorNode) && scroll.contains(selection.focusNode) ? selection.toString().trim() : '';
  }
  function askAbout() {
    const words = chosen() || passage();
    const { file, source } = thing();
    if (words) { void go('composer', { text: words, quote: true }); return; }
    void go('composer', { text: source ? t('sideAskSource', { site: source.site }) : now.page ? t('sideAskPage', { page: now.page, name: shortName(file.name) }) : t('sideAskFile', { name: shortName(file.name) }) });
  }
  function openOutside() {
    const { file, source } = thing();
    (source ? act.link({ chat, url: source.url }) : act.fileOpen({ chat, file: file.id })).catch(failed);
  }

  // ---------- getting it ----------
  async function load() {
    const { file, source } = thing() ?? {};
    const mine = (turn += 1);
    shown = null;
    trouble = null;
    loaded = JSON.stringify([chat, now]);
    if (!file && !source) return;
    const near = now.near ? { near: now.near } : {};
    try {
      let got;
      if (source) got = await act.webPage({ chat, n: source.n, ...near });
      else if (!HAS_LETTERS(file)) got = { text: '', passage: null, picture: await act.filePicture({ chat, file: file.id }) };
      else {
        got = await act.filePage({ chat, file: file.id, ...(now.page ? { page: now.page } : {}), ...near });
        // The page can be drawn or not: its text is there in any case.
        if (now.page && mine === turn) got.picture = await act.filePicture({ chat, file: file.id, page: now.page, passage: got.passage }).catch(() => null);
      }
      if (mine !== turn) return;
      shown = got;
    } catch (error) {
      if (mine !== turn) return;
      trouble = error;
    }
    if (!active) return;
    draw();
    toPassage();
  }
  /** Brings the passage into sight, a third from the top. The first look at a page without one begins at its top. */
  function toPassage() {
    const mark = scroll.querySelector('mark, .hs-lc-side-spot');
    scroll.scrollTop = 0;
    scroll.scrollLeft = 0;
    if (!mark) return;
    const from = scroll.getBoundingClientRect();
    const box = mark.getBoundingClientRect();
    scroll.scrollTop = Math.max(0, box.top - from.top - scroll.clientHeight / 3);
    scroll.scrollLeft = Math.max(0, box.left - from.left - 24);
  }

  // ---------- drawing ----------
  function paper({ mime, base64, w, h: height, marks: spots }, alt) {
    const image = h('img', { attrs: { alt, width: w, height, draggable: 'false' } });
    // Only kinds of pictures, whatever else might stand there.
    if (/^image\/(?:png|jpeg|webp|gif)$/.test(mime)) image.src = `data:${mime};base64,${base64}`;
    const node = h('div', { class: ['hs-lc-side-paper', large && 'is-large'] }, image, ...spots.map(([x, y, width, tall]) => {
      const spot = h('i', { class: 'hs-lc-side-spot', attrs: { 'aria-hidden': 'true' } });
      Object.assign(spot.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${tall * 100}%` });
      return spot;
    }));
    node.style.aspectRatio = `${w} / ${height}`;
    return node;
  }
  function letters() {
    const { text: words, passage: place } = shown;
    const [at, long] = place ?? [words.length, 0];
    const box = h('div', { class: 'hs-lc-side-text' }, words.slice(0, at), long ? h('mark', { text: words.slice(at, at + long) }) : null, words.slice(at + long));
    if (turning(words)) createEase()(box);
    return box;
  }
  const note = (words, role) => h('p', { class: 'hs-lc-side-note', role, text: words });

  function content(file, source) {
    if (trouble) return [note(errorText(t, trouble), 'alert'), kit.button({ label: t('buttonAgain'), size: 'small', onClick: () => { void load(); draw(); } }).el];
    if (!shown) return [h('div', { class: ['hs-lc-side-wait', (now.page || (file && !HAS_LETTERS(file))) && 'is-paper'], role: 'status', aria: { label: t('sideLoading') } })];
    if (source) {
      const url = linkOf(source.url);
      return [h('div', { class: 'hs-lc-side-source' }, h('h3', { attrs: { dir: 'auto' }, text: kit.cleanText(source.title, 300) || source.site }), h('p', { class: 'hs-lc-side-address', text: url || source.site })),
        shown.text ? letters() : note(t('sideNoText')), shown.cut ? note(t('sideCut')) : null].filter(Boolean);
    }
    if (shown.picture && !(asText && HAS_LETTERS(file))) return [paper(shown.picture, now.page ? t('sidePageAlt', { page: now.page, name: file.name }) : file.name)];
    return [shown.text.trim() ? letters() : note(t('sideNoText'))];
  }
  /** One true sentence about what is seen here. */
  function captionOf(file, source) {
    if (trouble || !shown) return '';
    if (source) return t(source.read ? (shown.passage ? 'sidePassageWeb' : 'sideWeb') : 'sideNotOpened');
    if (!HAS_LETTERS(file)) return t(file.out ? 'sideOut' : 'sidePicture');
    if (file.out) return t('sideOut');
    if (!wasRead(file, now.page, state.open?.messages)) return t('sideNotRead');
    if (shown.passage) return now.page ? t('sidePassage', { page: now.page }) : t('sidePassageFile');
    return now.near ? t('sideNoPassage') : '';
  }

  function draw() {
    const { open } = state;
    const { file, source } = thing() ?? {};
    const there = Boolean(file || source);
    const several = open ? thingsOf(open, marks).length > 1 : false;
    const title = file ? kit.cleanText(file.name, 120) : source ? source.site : t('sideTitle');
    const label = JSON.stringify([title, several, there]);
    if (heading.dataset.label !== label) {
      heading.dataset.label = label;
      const icon = there ? kit.icon(source ? 'globe' : file.kind === 'picture' ? 'image' : 'file', { size: 14 }) : null;
      const words = h('span', { text: title });
      name.replaceChildren(...[icon, words, kit.icon('chevron-down', { size: 10 })].filter(Boolean));
      name.title = several ? t('sideOther') : title;
      if (several && there) heading.replaceChildren(name); else heading.replaceChildren(...[icon, words].filter(Boolean));
      heading.title = title;
    }
    steps.hidden = !file?.pages;
    if (file?.pages) {
      if (document.activeElement !== number || !number.value.trim()) number.value = String(now.page);
      of.textContent = t('sideOf', { count: file.pages });
      back.setDisabled(now.page <= 1);
      next.setDisabled(now.page >= file.pages);
    }
    const drawn = Boolean(shown?.picture) && HAS_LETTERS(file ?? {});
    caption.textContent = there ? captionOf(file, source) : '';
    text.el.hidden = !drawn;
    text.set({ label: t(asText ? 'sideReal' : 'sideText'), title: t(asText ? 'sideRealTitle' : 'sideTextTitle') });
    zoom.el.hidden = !shown?.picture || (asText && drawn);
    zoom.el.setAttribute('aria-pressed', String(large));
    caption.parentElement.hidden = !there || (!caption.textContent && text.el.hidden && zoom.el.hidden);
    scroll.setAttribute('aria-label', title);
    scroll.replaceChildren(...(there ? content(file, source) : [h('div', { class: 'hs-lc-side-empty' }, kit.icon('local-chat:around-page', { size: 24 }), note(t('sideEmpty')))]));

    const pages = file ? pagesUsed(marks, file.id) : [];
    tabs.hidden = !file?.pages || !pages.length;
    kit.keepFocus(tabs, () => tabs.replaceChildren(...pages.map((page) => h('button', { dataset: { key: String(page) }, title: t('sideTab', { page }), aria: { label: t('sideTab', { page }), current: page === now.page ? 'page' : null }, text: String(page), on: { click: () => turnTo(page, nearOf(file.id, page)) } }))));

    foot.hidden = !there || Boolean(trouble);
    ask.set({ label: t(source || shown?.passage ? (shown?.passage ? 'sideAsk' : 'sideAskThis') : now?.page ? 'sideAskWhole' : file?.kind === 'picture' ? 'sideAskPicture' : 'sideAskThis'), disabled: !shown });
    outside.el.hidden = Boolean(parts.phone) && !source;             // a file opens on the Mac
    outside.set({ label: t(source ? 'sideBrowser' : file?.kind === 'text' ? 'sideFinder' : 'sideOpen'), title: source ? linkOf(source.url) : '', disabled: Boolean(source) && !linkOf(source.url) });
  }
  /** The sentence in front of the first mark of this page, so that a tab marks a passage too. */
  function nearOf(id, page) {
    const mark = marks.find((entry) => entry.kind === 'page' && entry.file === id && entry.page === page);
    return mark?.near;
  }

  /** The panel stands in another chat now. */
  function start() {
    chat = state.open?.id ?? null;
    marks = [];
    now = null;
    shown = null;
    trouble = null;
    opener = null;
    loaded = '';
    turn += 1;
  }
  function readMarks() {
    const { open } = state;
    marks = open ? open.messages.filter((message) => message.role === 'model').flatMap((message) => usedMarks(message, open.sources, open.files).map((mark) => ({ ...mark, near: nearIn(message.text, mark) }))) : [];
  }

  return {
    el,
    /** The frame calls it for go('side', { mark, near }). Without a mark: what fits best. */
    show({ mark, near, close: gone } = {}) {
      if (gone) return;
      if (state.open?.id !== chat) start();
      readMarks();
      if (!el.contains(document.activeElement)) opener = document.activeElement;
      if (mark) look(placeOf(mark, near));
      else if (!thing()) look(first());
      // The frame shows the panel now, also when it draws it only later.
      active = true;
      if (now) void load();
      draw();
      requestAnimationFrame(() => { if (active) heading.focus({ preventScroll: true }); });
    },
    draw(_state, note) {
      active = true;
      const other = state.open?.id !== chat;
      if (other) start();
      if (other || note.has('path', 'sources', 'files') || (note.has('messages') && !note.onlyGrew)) readMarks();
      if (!thing()?.file && !thing()?.source) look(first());
      if (now && loaded !== JSON.stringify([chat, now])) void load();
      if (other || note.has('open', 'path', 'files', 'sources', 'messages') || !scroll.firstChild) draw();
    },
    escape() {
      if (!active || el.hidden || !el.getClientRects().length) return false;
      close();
      return true;
    },
    hide() { active = false; turn += 1; if (!shown) loaded = ''; },
  };
}

/** The words in front of a mark in the raw text, for chat.file.page. The view of the answer gives the sentence exactly; this is for the tabs. */
function nearIn(text, mark) {
  const at = text.search(new RegExp(mark.kind === 'source' ? `\\[[^\\]]*\\bw${mark.n}\\b` : `\\[[^\\]]*\\bd${mark.n}${mark.page ? ` ?p\\.? ?${mark.page}\\b` : '\\b'}`));
  if (at < 0) return undefined;
  const line = text.slice(text.lastIndexOf('\n', at) + 1, at);
  return line.replace(/\[[dw][^\]]*\]/g, ' ').replace(/[*_`|#>]/g, ' ').replace(/\s+/g, ' ').trim().slice(-1000) || undefined;
}
