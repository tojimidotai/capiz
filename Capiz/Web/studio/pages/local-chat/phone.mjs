// Capiz › Chat on the owner's phone: the real page of "Chat" (index.mjs) in a frame for a small screen. The list of chats is a drawer, the first
// visit asks for the code that stands in Capiz on the Mac, and copying, links and the size of the letters are things of the phone. Everything else
// goes to Capiz (phone-line.mjs), which decides what a phone may do (ChatRule.phone).
import * as kit from '../../kit.mjs';
import * as fmt from '../../format.mjs';
import { commonStrings, pageStrings } from '../../i18n.mjs';
import { SIZES } from './around.mjs';
import { createDress } from './dress.mjs';
import { createEngine, linkOf } from './engine.mjs';
import { mountWith } from './index.mjs';
import { GROUP, findMarks, judgeMark, shortName } from './marks.mjs';
import { createPhoneFiles } from './phone-files.mjs';
import { codeOf, createLine, isOld, isTyped, keyStore, plainCode } from './phone-line.mjs';
import strings from './strings.mjs';

kit.registerIcons({
  'local-chat:phone-menu': '<path d="M2.5 4.75h11M2.5 8h11M2.5 11.25h7"/>',
  'local-chat:phone-share': '<path d="M8 9.75V1.9M5.4 4.3 8 1.75l2.6 2.55M5.25 6.75h-1a1.25 1.25 0 0 0-1.25 1.25v5A1.25 1.25 0 0 0 4.25 14.25h7.5A1.25 1.25 0 0 0 13 13V8a1.25 1.25 0 0 0-1.25-1.25h-1"/>',
});
const { h } = kit;
const root = document.documentElement;
const app = document.querySelector('#phone');
/** Here "this Mac" is the one at home, and what needs a file has other words. */
const OWN_WORDS = { composerHint: 'phoneHint', helloHome: 'phoneHome', composerPlaceMac: 'phonePlace' };
const words = pageStrings('local-chat', strings);
const t = (key, params) => words(OWN_WORDS[key] ?? key, params).replaceAll('this Mac', 'your Mac');
const wide = matchMedia('(min-width: 900px)');
const atHome = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

// ---------- what the phone does itself ----------
/** The letters are as large as the owner wants them here, whatever they are on the Mac. */
const SIZE = 'capiz-phone-letters';
const FRESH = 'capiz-phone-fresh';         // the version for which this tab was loaded anew: once, whatever comes back
const DEAD = 'capiz-phone-dead-code';     // the last code that was used or refused here: it is worth nothing any more
const kept = { get(name) { try { return localStorage.getItem(name); } catch { return null; } }, set(name, value) { try { localStorage.setItem(name, value); } catch { /* it counts until the page is closed */ } } };
let letters = SIZES.includes(Number(kept.get(SIZE))) ? Number(kept.get(SIZE)) : 17;
const mine = (prefs) => (prefs ? { ...prefs, textSize: letters } : prefs);

/** The words of an answer as they are read, like `ChatExport` on the Mac: a mark becomes the name of what it stands for. Code stays as it is. */
function plain(message) {
  if (message.role !== 'model') return message.text;
  const { open } = engine.state;
  const name = (mark) => {
    const real = judgeMark(mark, message, open.sources, open.files);
    if (!real) return t('phoneNoSource');
    return real.kind === 'source' ? real.source.site : real.page ? `${shortName(real.name, 200)}, p. ${real.page}` : shortName(real.name, 200);
  };
  return message.text.replace(new RegExp(`\`\`\`[\\s\\S]*?(?:\`\`\`|$)|\`[^\`\\n]*\`|${GROUP}`, 'g'), (piece) => (piece.startsWith('`') ? piece : `(${findMarks(piece)[0].marks.map(name).join('; ')})`));
}
async function copy({ text, message }) {
  const words = text ?? plain(engine.state.open.find(message));
  try { await navigator.clipboard.writeText(words); } catch {
    // The older way, for a browser that does not allow the first one.
    const field = h('textarea', { attrs: { readonly: '' }, style: 'position: fixed; top: 0; opacity: 0' });
    field.value = words;
    document.body.append(field);
    field.select();
    const done = document.execCommand('copy');
    field.remove();
    if (!done) throw new Error('no_copy');
  }
  return { copied: true };
}
/** What Capiz asks on the Mac before it opens an address that the model wrote (ChatBridge, `isKnown`): with it words of the chat could leave the phone. */
function isKnown(url) {
  const { open } = engine.state;
  if (open?.sources.some((source) => source.url === url)) return true;
  return Boolean(open?.messages.some((message) => isTyped(message, url)));
}
function openLink(url) {
  if (!linkOf(url)) return { opened: false };
  // Without the address of this page, and without a way back to it.
  if (isKnown(url)) { window.open(url, '_blank', 'noopener,noreferrer'); return { opened: true }; }
  const go = h('a', { class: 'hs-phone-go', href: url, attrs: { target: '_blank', rel: 'noopener noreferrer' }, text: t('phoneLinkOpen'), on: { click: () => setTimeout(() => sheet.close('open'), 0) } });
  const sheet = kit.sheet({ title: t('phoneLinkTitle'), size: 'small', role: 'alertdialog', body: [h('p', { text: t('phoneLinkNote') }), h('p', { class: 'hs-phone-address', text: url }), go], actions: [{ id: 'cancel', label: t('phoneLinkCancel'), kind: 'cancel', isDefault: true }] });
  return { opened: false };
}
const own = {
  'chat.copy': copy,
  'chat.link': ({ url }) => openLink(url),
  async 'chat.prefs.set'({ textSize, ...rest }) {
    if (SIZES.includes(textSize)) { letters = textSize; kept.set(SIZE, String(letters)); }
    return mine(Object.keys(rest).length ? await line.call('chat.prefs.set', rest) : { ...engine.state.prefs });
  },
  'chat.file.pick': ({ chat }) => files.pick(chat),
  'chat.file.paste': ({ chat, mime, base64 }) => files.paste(chat, new Blob([Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))], { type: mime })),
  async 'chat.hello'() { const hello = await line.call('chat.hello'); return { ...hello, prefs: mine(hello.prefs) }; },
};
const ON_MAC = /^chat\.(save|key\.|search\.|voice\.|window\.|omlx\.open|look|file\.open)/;
const engine = createEngine({
  call: (command, payload) => {
    if (Object.hasOwn(own, command)) return own[command](payload);
    if (ON_MAC.test(command)) return Promise.reject(new Error('on_mac'));
    return line.call(command, payload);
  },
});

const files = createPhoneFiles({ kit, t, send: (file) => line.file(file), undo: (file) => engine.act.fileRemove(file) });

// ---------- the look ----------
const HUGE = 1.14;                       // letters of buttons and lists: a phone is held closer than a Mac, but a finger is larger than a mouse
root.style.setProperty('--hermes-text-zoom', String(HUGE));
const dress = createDress({ host: () => app, keeps: ['--hermes-text-zoom'] });
function wear() {
  dress(engine.state.window?.look);
  // The strip with the clock has the colour of the page.
  const colour = getComputedStyle(app).backgroundColor;
  if (/^rgb/.test(colour)) document.querySelector('meta[name="theme-color"]').content = colour;
}
for (const [query, name] of [['(prefers-reduced-motion: reduce)', 'hs-reduced-motion'], ['(prefers-reduced-transparency: reduce)', 'hs-reduced-transparency']]) {
  const wish = matchMedia(query);
  const mirror = () => root.classList.toggle(name, wish.matches);
  wish.addEventListener('change', mirror);
  mirror();
}
/** The keyboard of an iPhone lies over the page and moves it. The page gets the part that can be seen, so that the field stands on the keyboard. */
const seen = window.visualViewport;
function fit() {
  if (!seen || seen.scale > 1.01) return;
  root.style.setProperty('--phone-height', `${Math.round(seen.height)}px`);
  root.style.setProperty('--phone-top', `${Math.round(seen.offsetTop)}px`);
  root.classList.toggle('has-keyboard', innerHeight - seen.height > 120);
}
seen?.addEventListener('resize', fit);
seen?.addEventListener('scroll', fit);
fit();

// ---------- the drawer with the chats ----------
const slots = { top: h('div', { class: 'hs-phone-top' }), body: h('div', { class: 'hs-phone-body' }) };
const drawer = h('nav', { class: 'hs-phone-drawer', aria: { label: t('phoneMenu') } }, slots.top, slots.body);
const shade = h('div', { class: 'hs-phone-shade', on: { click: () => slide(false) } });
const place = h('div', { class: 'hs-page hs-phone-page', dataset: { page: 'local-chat' } });
const menu = h('button', { class: 'hs-lc-tool is-icon hs-phone-tool', title: t('phoneMenu'), aria: { label: t('phoneMenu'), expanded: 'false' }, on: { click: () => slide(!out) } }, kit.icon('local-chat:phone-menu', { size: 20 }), h('i', { class: 'hs-phone-dot', hidden: true }));
const fresh = h('button', { class: 'hs-lc-tool is-icon hs-phone-tool', title: t('phoneNew'), aria: { label: t('phoneNew') }, on: { click: () => { void page?.inner.go('start', {}); } } }, kit.icon('compose', { size: 20 }));
let out = false;
function slide(open) {
  out = open;
  const side = wide.matches;
  app.classList.toggle('is-out', out && !side);
  drawer.inert = !out && !side;
  place.inert = out && !side;
  menu.setAttribute('aria-expanded', String(out));
  if (out) document.activeElement?.blur?.();
}
wide.addEventListener('change', () => slide(false));
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && out && !event.defaultPrevented) slide(false); });
/** A finger that comes from the left edge, or goes back to it. Only sideways, so that reading never opens the list. */
let from = null;
app.addEventListener('touchstart', (event) => { const [touch] = event.touches; from = event.touches.length === 1 && (out || touch.clientX < 28) ? { x: touch.clientX, y: touch.clientY } : null; }, { passive: true });
app.addEventListener('touchend', (event) => {
  if (!from) return;
  const [touch] = event.changedTouches;
  const [x, y] = [touch.clientX - from.x, touch.clientY - from.y];
  from = null;
  if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) slide(x > 0);
}, { passive: true });
Object.defineProperty(globalThis, '__hsLayout', { value: Object.freeze({ state: () => ({ sidebarVisible: wide.matches }), closeDrawerIfNarrow: () => { if (!wide.matches) slide(false); } }) });

// ---------- the page ----------
let page = null;
let mounting = null;
const store = new Map();
const ctx = {
  kit, fmt, t, common: commonStrings(), readOnly: false, toast: kit.toast,
  store: { get: async (key, fallback = null) => store.get(key) ?? fallback, set: async (key, value) => { store.set(key, value); } },
  router: { go: async () => {} },
  badge: { set: (entry) => { menu.lastElementChild.hidden = !entry; } },
  sidebar: { set() {}, own: (part) => { for (const [name, slot] of Object.entries(slots)) slot.replaceChildren(...(part?.[name] ? [part[name]] : [])); } },
  phone: { lead: menu, trail: fresh, files },
};
async function mount() {
  app.replaceChildren(drawer, place, shade, bar);
  slide(false);
  page = await mountWith(place, ctx, engine);
  page.show({});
}
engine.subscribe((entry) => { if (entry.all || entry.key === 'window') wear(); });

// ---------- the line ----------
const barWords = h('span');
const bar = h('div', { class: 'hs-phone-bar', role: 'status', hidden: true }, kit.spinner({ size: 13 }), barWords, kit.button({ label: t('phoneRetry'), kind: 'plain', size: 'small', onClick: () => line.look() }).el);
let late = null;
let newest = '';
/** Capiz was replaced on the Mac while this page stayed open: it is loaded anew, but never away from under something that is being written or sent, or that only
 *  this page knows. Then it waits for the next new line. Called only when Capiz has just answered: without it there would be nothing to load. */
function renew() {
  if (!isOld(newest, location.pathname) || engine.pending || page?.pending || files.pending) return false;
  // The number of a page in the side panel is nothing that somebody wrote.
  if ([...document.querySelectorAll('textarea, input:is([type="text"], [type="search"]):not([inputmode="numeric"])')].some((field) => field.value.trim())) return false;
  try {
    if (sessionStorage.getItem(FRESH) === newest) return false;
    sessionStorage.setItem(FRESH, newest);
  } catch { return false; }                // it could not remember that, and would be loaded again and again
  location.reload();
  return true;
}
const line = createLine({
  keys: keyStore(indexedDB),
  onPage: (start) => { newest = start; if (renew()) return; if (page) void engine.start({ anew: true }); else mounting ??= mount(); },
  onBatch: (batch) => window.__hsLocalChat?.push({ ...batch, events: batch.events?.map((event) => (event.t === 'prefs' ? { ...event, prefs: mine(event.prefs) } : event)) }),
  onState: show,
});
function show(state) {
  clearTimeout(late);
  if (state === 'new') { welcome.open(); return; }
  if (state === 'on') { bar.hidden = true; return; }
  if (!page) { waitFor(state); return; }
  // Shortly gone is nothing: that happens each time the phone was asleep.
  late = setTimeout(() => { barWords.textContent = t('phoneBack'); bar.hidden = false; late = setTimeout(() => { barWords.textContent = t(state === 'refused' ? 'phoneRefused' : 'phoneAway'); }, 8000); }, 900);
}
function waitFor(state) {
  const text = h('p', { role: 'status', text: t('phoneJoining') });
  const again = kit.button({ label: t('phoneRetry'), onClick: () => line.look() });
  again.el.hidden = true;
  app.replaceChildren(h('div', { class: 'hs-phone-door' }, mark(), text, again.el));
  if (state === 'joining') { late = setTimeout(() => waitFor('away'), 12_000); return; }
  text.textContent = t(state === 'refused' ? 'phoneRefused' : 'phoneAway');
  again.el.hidden = false;
}

// ---------- the first visit ----------
const mark = () => h('img', { class: 'hs-phone-mark', attrs: { src: new URL('../../../assets/brand/phone-icon.png', import.meta.url).href, alt: '', width: 76, height: 76 } });
const welcome = {
  /** The code from the picture on the Mac. It stays in the address until the phone is paired: the icon on the Home Screen takes it along. */
  code: '',
  here: atHome || !/iPhone|iPad|iPod/.test(navigator.userAgent),
  open() {
    // What the last one saw goes away with it.
    if (page) { location.reload(); return; }
    this.code = codeOf(location.hash, { atHome, wasPaired: line.wasPaired, dead: kept.get(DEAD) });
    this.draw();
  },
  draw() {
    const pretty = this.code.length === 8 ? `${this.code.slice(0, 4)}-${this.code.slice(4)}` : '';
    app.replaceChildren(h('div', { class: 'hs-phone-door' }, mark(), h('h1', { text: t(this.here ? 'phoneHello' : 'phoneHomeTitle') }), ...(this.here ? this.form(pretty) : this.steps(pretty))));
  },
  /** A page in Safari and the one on the Home Screen share nothing, so the code is for the one that stays. */
  steps(pretty) {
    const step = (icon, words) => h('li', null, kit.icon(icon, { size: 18 }), h('span', { text: words }));
    return [
      h('ol', { class: 'hs-phone-steps' }, step('local-chat:phone-share', t('phoneHomeShare')), step('plus', t('phoneHomeAdd')), step('check', t(pretty ? 'phoneHomeOpen' : 'phoneHomeOpenNoCode'))),
      pretty ? h('p', { class: 'hs-phone-code', text: pretty }) : null,
      h('p', { class: 'hs-phone-note', text: t('phoneHomeThere') }),
      kit.button({ label: t('phoneHere'), kind: 'plain', onClick: () => { this.here = true; this.draw(); } }).el,
    ];
  },
  form(pretty) {
    const wrong = h('p', { class: 'hs-phone-wrong', role: 'alert', hidden: true });
    const input = h('input', { class: 'hs-k-input hs-phone-typed', type: 'text', value: pretty, placeholder: 'ABCD-EFGH', aria: { label: t('phoneCode') }, attrs: { autocomplete: 'one-time-code', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', inputmode: 'text', enterkeyhint: 'go', maxlength: 20 } });
    const connect = kit.button({ label: t('phoneConnect'), kind: 'primary', onClick: () => join() });
    const look = () => { connect.set({ disabled: plainCode(input.value).length !== 8 }); };
    const join = async () => {
      if (plainCode(input.value).length !== 8) return;
      connect.set({ busy: true });
      wrong.hidden = true;
      try {
        const kind = /iPad/.test(navigator.userAgent) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser';
        await line.pair(input.value, atHome ? kind : `${kind}, in the browser`);
        kept.set(DEAD, plainCode(input.value));
        history.replaceState(null, '', location.pathname);
        void navigator.storage?.persist?.().catch(() => {});
      } catch (error) {
        connect.set({ busy: false });
        // A code that is no good any more goes out of the field and out of the address, so that the new one can be typed at once.
        if (error.message === 'code_gone' || (error.message === 'code_wrong' && input.value === pretty)) {
          kept.set(DEAD, plainCode(input.value));
          [this.code, input.value] = ['', ''];
          history.replaceState(null, '', location.pathname);
          look();
          input.focus();
        }
        const key = `phone_${error.message}`;
        wrong.textContent = t(key) === key ? t('phone_unknown') : t(key);
        wrong.hidden = false;
      }
    };
    input.addEventListener('input', look);
    look();
    return [
      h('form', { class: 'hs-phone-form', on: { submit: (event) => { event.preventDefault(); void join(); } } }, input, connect.el), wrong, h('p', { class: 'hs-phone-note', text: t(line.wasPaired && !pretty ? 'phoneCodeAnew' : 'phoneCodeWhere') }),
      atHome || !/iPhone|iPad|iPod/.test(navigator.userAgent) ? null : kit.button({ label: t('phoneHomeInstead'), kind: 'plain', onClick: () => { this.code = plainCode(input.value); this.here = false; this.draw(); } }).el,
    ];
  },
};

for (const name of ['pageshow', 'online', 'focus']) window.addEventListener(name, () => line.look());
document.addEventListener('visibilitychange', () => { if (!document.hidden) line.look(); });
window.addEventListener('hashchange', () => { if (!page) { welcome.code = plainCode(location.hash.slice(1)); if (line.state === 'new') welcome.draw(); } });
wear();
await line.begin();
