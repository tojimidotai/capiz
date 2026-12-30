// Capiz › Chat: small parts that the frame, the conversation, the field and the start page share: glyphs, a list in a popover,
// the words of an error and what its button does. No view, and it knows none.
import { helpOf } from './engine.mjs';

const ICONS = {
  'local-chat:brain': '<path d="M8 3.6v8.9"/><path d="M8 4a1.9 1.9 0 0 0-3.65-.6A2.05 2.05 0 0 0 2.7 6.2a2.3 2.3 0 0 0-.2 3.6 2.2 2.2 0 0 0 2.05 2.85A1.85 1.85 0 0 0 8 12.4"/><path d="M8 4a1.9 1.9 0 0 1 3.65-.6 2.05 2.05 0 0 1 1.65 2.8 2.3 2.3 0 0 1 .2 3.6 2.2 2.2 0 0 1-2.05 2.85A1.85 1.85 0 0 1 8 12.4"/>',
  'local-chat:chip': '<rect x="4" y="4" width="8" height="8" rx="1.75"/><path d="M6.25 1.75V4M9.75 1.75V4M6.25 12v2.25M9.75 12v2.25M1.75 6.25H4M1.75 9.75H4M12 6.25h2.25M12 9.75h2.25"/>',
  'local-chat:panel': '<rect x="2" y="2.75" width="12" height="10.5" rx="1.75"/><path d="M10 2.75v10.5"/>',
  'local-chat:window': '<rect x="2" y="2.75" width="12" height="10.5" rx="1.75"/><path d="M2 5.75h12M4.25 4.25h.01M6 4.25h.01"/>',
  'local-chat:pin': '<path d="M5.75 2.25h4.5M6.5 2.25v3.9L4.25 9h7.5L9.5 6.15v-3.9M8 9v4.75"/>',
  // The bubble of "Chats", dashed: a chat that is not saved.
  'local-chat:temporary': '<path stroke-dasharray="2.1 2.05" d="M3.25 3.25h9.5a1.5 1.5 0 0 1 1.5 1.5v5.5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.25v-2.25h-.75a1.5 1.5 0 0 1-1.5-1.5v-5.5a1.5 1.5 0 0 1 1.5-1.5z"/>',
  'local-chat:laptop': '<rect x="3" y="3.25" width="10" height="7.25" rx="1.25"/><path d="M1.5 12.75h13"/>',
};
/**
 * With Capiz's own oMLX nobody opens an app, enters a key or makes room for another model, so these errors have another button and other words
 * there: code → [what the button does, the text].
 */
const OWN = Object.freeze({
  omlx_missing: ['chat.again', 'ownNotHere'], not_loaded: ['chat.again', 'ownNotLoaded'], loading: ['chat.again', 'ownNotLoaded'], no_memory: ['chat.again', 'ownNoMemory'],
  omlx_off: ['setup.engine.start', 'ownStopped'], omlx_other: ['setup.engine.start', 'ownStopped'], needs_key: ['setup.engine.start', 'ownStopped'], bad_key: ['setup.engine.start', 'ownStopped'],
  web_setup: ['chat.again', 'error_web_none'], web_full: ['chat.again', 'error_web_none'],
});
/**
 * Another engine (Ollama, LM Studio …) has its name in these texts. Capiz neither opens it nor has a key for it: one can look again, or choose who answers
 * on the page Models. `page:models` is that page.
 */
const OTHER = Object.freeze({
  omlx_missing: ['chat.omlx.find', 'otherOff'], omlx_off: ['chat.omlx.find', 'otherOff'], omlx_other: ['page:models', 'otherGone'], needs_key: ['page:models', 'otherKey'], bad_key: ['page:models', 'otherKey'],
  no_model: ['page:model', 'otherNoModel'], not_loaded: ['chat.again', 'ownNotLoaded'], loading: ['chat.again', 'otherLoading'], busy: ['chat.again', 'otherBusy'], model_refused: ['page:model', 'otherRefused'],
  cut: ['chat.more', 'otherCut'], web_setup: ['chat.again', 'error_web_none'], web_full: ['chat.again', 'error_web_none'],
});
/** The name of the other engine that answers, or '' while it is oMLX. It comes from a program that Capiz did not make, so it is one short line of text. */
export function otherName({ kit, t, engine, mac }) {
  const { state, other: named } = engine.state.omlx ?? { state: 'unknown' };
  // Before the first look only the set-up knows it.
  const now = state === 'unknown' ? mac?.get() : null;
  const other = named ?? (now?.use === 'other' ? now.other ?? {} : null);
  return other ? kit.cleanText(other.name, 40) || t('otherNameless') : '';
}
/** The words of a code that has some, for the one that answers now. `none`: no model was chosen at all, so none can be missing. */
export function wordsOf(parts, code, none = false) {
  const { t, engine } = parts;
  const name = otherName(parts);
  if (name && none && code === 'no_model') return t('otherPickModel', { name });
  if (name && OTHER[code]) return t(OTHER[code][1], { name });
  return t(engine.state.omlx?.own === true && OWN[code] ? OWN[code][1] : `error_${code}`);
}
/** The name of a model for people. Capiz's own list has better ones than what can be made of an id. Another engine names its models itself. */
export function modelName({ kit, t, fmt, engine, mac }, id) {
  const { omlx } = engine.state;
  const other = otherName({ kit, t, engine, mac });
  const given = (omlx?.own || other) && omlx?.models.find((model) => model.id === id)?.name;       // before the first look there is a name, but no list
  return mac?.get()?.models.find((model) => model.id === id)?.name || (other ? kit.cleanText(given || fmt.fileModelName(id), 80) : given || fmt.modelName(id));
}
/** The first letters of a text on one line, for a list or a title. */
export const brief = (text, size = 140) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > size ? `${line.slice(0, size).toWellFormed().trimEnd()}…` : line; };
/** "Nov 3, 2026": when a page of the web was published, or ''. The day comes from a stranger, so whatever is no day is nothing. */
export function dayOf({ day }, fmt) {
  const at = /^\d{4}-\d\d-\d\d$/.test(day ?? '') ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isNaN(at) ? '' : fmt.dateTime(at, { style: 'date', timeZone: 'UTC' });
}
/** The only sites that a search can be meant for (`step.site`). Anything else in its place is dropped. */
const SITES = ['reddit.com', 'x.com', 'github.com', 'news.ycombinator.com', 'stackoverflow.com'];
/** "on x.com": stands behind the words of a search that looked on this one site only, or ''. */
export const onSite = (t, { site }) => (SITES.includes(site) ? t('talkOnSite', { site }) : '');
/** The services that search with a key of the owner's own. */
export const SERVICES = Object.freeze({ tavily: 'Tavily', firecrawl: 'Firecrawl' });
/** Those with a key in the order in which Capiz asks them: [{ id, name, error }]. */
export function servicesOf({ search, prefs }) {
  const saved = Object.entries(SERVICES).map(([id, name]) => ({ id, name, ...search?.[id] })).filter((one) => one.saved);
  return saved.sort((a, b) => (b.id === prefs?.searchFirst) - (a.id === prefs?.searchFirst));
}
/** "Tavily and Firecrawl": who was given the words of these searches (`step.by`), or '' for an old answer that does not know it. */
export const whoSearched = (t, fmt, steps) => fmt.list([...new Set(steps.flatMap((step) => step.by ?? []))].map((id) => SERVICES[id] ?? t('talkSearchFree')));
/** Motion is only for people who want it. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('hs-reduced-motion');
/** Keeps an element in the document only while there is something in it to see. */
export function show(node, on) { if (node.hidden === on) node.hidden = !on; }
/** Words of an element, touched only when they change, so that a selection in them stays. */
export function say(node, text) { if (node.textContent !== text) node.textContent = text; }

export function createShared({ kit, h, t, fmt, engine, act, go, small, phone = false, mac = null }) {
  kit.registerIcons(ICONS);
  const { icon } = kit;

  // ---------- a list in a popover ----------
  let open = null;
  function closeMenu() { open?.pop.close('close'); }
  /**
   * rows: { label, note, icon, checked, onPick(event) }, 'line' or { head }. The row's function runs inside the click. A second click on
   * `anchor` closes. Arrows go up and down. `above`: an element that stands over the rows (a search field).
   */
  function menu({ anchor, label, rows, width = 260, placement = 'top', above = null }) {
    if (open?.anchor === anchor) { closeMenu(); return null; }
    closeMenu();
    const choose = rows.some((row) => row.checked !== undefined);
    const items = rows.map((row) => {
      if (row === 'line') return h('div', { class: 'hs-lc-menu-line', role: 'separator' });
      if (row.head) return h('p', { class: 'hs-lc-menu-head', text: row.head });
      return h('button', { class: 'hs-lc-menu-row', role: choose && row.checked !== undefined ? 'menuitemradio' : 'menuitem', aria: { checked: row.checked === undefined ? null : row.checked, current: row.current ? 'true' : null }, dataset: { words: row.label }, on: { click: (event) => { closeMenu(); row.onPick(event); } } },
        row.icon ? icon(row.icon, { size: 14 }) : null,
        row.count ? h('small', { text: String(row.count) }) : null,
        h('span', { class: 'hs-lc-menu-text' }, h('span', { text: row.label }), row.note ? h('small', { text: row.note }) : null),
        row.checked ? h('span', { class: 'hs-lc-tick hs-k-icon' }, icon('check', { size: 12 })) : null);
    });
    const list = h('div', { class: 'hs-lc-menu-rows', role: 'menu', aria: { label } }, ...items);
    const body = h('div', { class: 'hs-lc-pop' }, above, list);
    const pop = kit.popover({ anchor, content: body, placement, width, label, onClose: () => { anchor.setAttribute('aria-expanded', 'false'); open = null; } });
    anchor.setAttribute('aria-expanded', 'true');
    open = { anchor, pop };
    body.addEventListener('keydown', (event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      const all = [...body.querySelectorAll('input, .hs-lc-menu-row:not([hidden])')];
      event.preventDefault();
      all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus();
    });
    return { list, pop };
  }

  // ---------- whose oMLX it is ----------
  const own = () => engine.state.omlx?.own === true;
  const other = () => otherName({ kit, t, engine, mac });
  /** The model is being got: a question can be sent now and waits in Capiz. The small window hears nothing of the set-up, only that oMLX is missing. */
  const coming = () => (mac?.get() ? mac.isComing(mac.get()) : own() && engine.state.omlx.state === 'missing');
  /** "Start again", also for one that gave up or hangs: looking for it does not start such a one. What goes wrong are errors of the set-up. */
  async function startOwn() {
    const { ok, error } = await mac.call('engine.start');
    if (!ok) kit.toast({ kind: 'error', title: mac.errorText(error) });
  }

  // ---------- errors ----------
  /** A code that has words; anything else is "something went wrong". */
  const known = (error) => { const code = String(error?.message ?? error ?? ''); return t(`error_${code}`) === `error_${code}` ? 'unknown' : code; };
  /** The words of a code that is `known`. */
  const words = (code, none = false) => wordsOf({ kit, t, engine, mac }, code, none);
  /** What the person asked for did not work, and there is no better place to say so. */
  function tell(error) { kit.toast({ kind: 'error', title: words(known(error)) }); }
  /** Runs a command inside a click and says it if it fails. */
  const ask = (promise) => { promise.catch(tell); return promise.then(() => true, () => false); };
  /**
   * The button of an error, or null. `at` says what it is about: { chat, message, question, file, address, model, language }.
   * `run(event)` has to be called inside the click.
   */
  function help(code, at = {}) {
    const mine = (own() && OWN[code]) || (other() && OTHER[code]);
    // The small window has no command of the set-up, no choice of models and no other pages. The main page has the button.
    // Neither has the phone, and it can't open Capiz here either.
    const onMac = phone && mine && ['setup.engine.start', 'page:models'].includes(mine[0]);
    const does = onMac ? null : !mine ? helpOf(code, { small, phone }) : small && ['setup.engine.start', 'page:models', 'page:model'].includes(mine[0]) ? 'chat.window.main' : mine[0];
    const { chat, message, question, file, address, model, language } = at;
    const run = {
      'chat.window.main': () => act.windowMain(),
      'chat.again': message && (() => act.again({ chat, message, how: 'same' })),
      'page:again': message && (() => act.again({ chat, message, how: 'same' })),
      'chat.more': message && (() => act.more({ chat, message })),
      'page:edit': question && (() => go('composer', { edit: question })),
      'page:model': (event) => go('menus', { menu: 'model', at: event.currentTarget }),
      'page:models': () => mac?.open(),
      'chat.key.set': (event) => go('menus', { menu: 'setup', at: event.currentTarget }),
      'chat.omlx.find': () => act.omlxFind(),
      'setup.engine.start': startOwn,
      'chat.omlx.open': () => act.omlxOpen(),
      'chat.omlx.load': model && (() => act.omlxLoad({ model })),
      'chat.file.scan': file && (() => act.fileScan({ chat, file })),
      'chat.link': address && (() => act.link({ chat, url: address })),
      'chat.voice.load': language && (() => act.voiceLoad({ language })),
    }[does];
    if (!run) return null;
    const label = { 'chat.window.main': 'buttonMain', 'setup.engine.start': 'buttonStart', 'chat.omlx.find': 'buttonLook', 'page:models': 'buttonEngine', 'page:model': 'button_no_model', 'chat.more': 'button_cut' };
    return { does, label: t(does === 'chat.window.main' || mine ? label[does] ?? 'buttonAgain' : `button_${code}`), run: (event) => { Promise.resolve(run(event)).catch(tell); } };
  }

  /** "‹ 2 of 3 ›": the versions of a question or an answer. onStep(id) opens one. */
  function stepper({ before, after, onStep }) {
    const button = (glyph, name, step) => h('button', { title: name, aria: { label: name }, on: { click: () => { const id = ver?.ids[ver.at - 1 + step]; if (id) onStep(id); } } }, icon(glyph, { size: 10 }));
    let ver = null;
    const [back, on] = [button('chevron-left', before, -1), button('chevron-right', after, 1)];
    const count = h('span');
    const el = h('span', { class: 'hs-lc-steps', role: 'group', aria: { label: t('talkVersions') }, hidden: true }, back, count, on);
    return { el, draw(next) {
      ver = next && next.of > 1 ? next : null;
      show(el, Boolean(ver));
      if (!ver) return;
      say(count, t('talkVersion', { at: ver.at, of: ver.of }));
      back.disabled = ver.at <= 1;
      on.disabled = ver.at >= ver.of;
    } };
  }

  /** "12 s", "1 min 5 s" */
  function time(ms) {
    const all = Math.max(0, Math.round(ms / 1000));
    return all < 60 ? t('talkSeconds', { seconds: all }) : t('talkMinutes', { minutes: Math.floor(all / 60), seconds: all % 60 });
  }
  /** "PDF, 24 pages" */
  const KINDS = { pdf: 'talkKindPdf', document: 'talkKindDocument', text: 'talkKindText', picture: 'talkKindPicture' };
  const kindOf = (file) => t(KINDS[file.kind] ?? 'talkKindDocument');
  const about = (file) => (file.pages ? t('talkKindPages', { kind: kindOf(file), count: file.pages }) : kindOf(file));

  /** The small sheet of paper in front of the name of a file. */
  const sheet = () => h('span', { class: 'hs-lc-sheet', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'));
  // ---------- pictures ----------
  /** What Capiz sent as a picture, as an address for <img>. */
  function addressOf({ mime, base64 }) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) throw new Error('bad_picture');
    return `data:${mime};base64,${base64}`;
  }
  /** mark: a picture of a page of the web or of the person (marks.mjs). → its address */
  const picture = (chat, mark) => (mark.kind === 'source' ? act.webPicture({ chat, n: mark.n, k: mark.picture.k }) : act.filePicture({ chat, file: mark.file })).then(addressOf);
  /** The small one in front of the name of a photo. It is asked for once. */
  const thumbs = new Map();
  function thumb(chat, file) {
    const image = h('img', { class: 'hs-lc-thumb', attrs: { alt: '' } });
    if (!thumbs.has(file.id)) thumbs.set(file.id, act.filePicture({ chat, file: file.id, small: true }).then(addressOf).catch(() => { thumbs.delete(file.id); return ''; }));
    thumbs.get(file.id).then((address) => { if (address) image.src = address; else image.replaceWith(sheet()); });
    return image;
  }

  return { icon, menu, closeMenu, own, other, coming, modelName: (id) => modelName({ kit, t, fmt, engine, mac }, id), known, words, tell, ask, help, time, about, kindOf, sheet, picture, thumb, stepper, engine };
}
