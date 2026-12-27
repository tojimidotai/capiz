// Capiz › Chat: the page of a small window: one chat, with the conversation and the field of the main page. Capiz knows which chat belongs to
// this window and takes only a short list of commands from it. There is no bridge of the main page here, no sidebar and nothing that is stored.
import * as kit from '../../kit.mjs';
import * as fmt from '../../format.mjs';
import { installContrastTuner } from '../../contrast.mjs';
import { pageStrings } from '../../i18n.mjs';
import { errorText, tell } from './around.mjs';
import { create as createComposer } from './composer.mjs';
import { collect, createEngine } from './engine.mjs';
import strings from './strings.mjs';
import { create as createTalk } from './talk.mjs';

const { h } = kit;
const root = document.documentElement;
const main = document.querySelector('.hs-lc-window');
const t = pageStrings('local-chat', strings);
const engine = createEngine({ call: (op, payload) => webkit.messageHandlers.chatWindow.postMessage({ ...payload, op }) });
const { act, state } = engine;
const failed = tell({ kit, t, engine });
// The look of the views is not kept here: the next window starts like this one did.
const looks = new Map();
const store = { get: async (key, fallback = null) => looks.get(key) ?? fallback, set: async (key, value) => { looks.set(key, value); } };

/** What the views of the main page can open is there and not here. */
function go(view, params = {}) {
  if (view === 'composer') return params.edit ? composer.edit(params.edit, params) : composer.put(params.text, params);
  return act.windowMain().catch(failed);
}
const parts = { kit, h, t, fmt, engine, act, store, go, mac: null, small: true };
const talk = createTalk(parts);
const composer = createComposer(parts);

// ---------- the head ----------
let front = false;
// Keeping and erasing a temporary chat is done in Capiz: "Back to Capiz" opens it there.
const passing = h('p', { class: 'hs-lc-window-passing', hidden: true }, kit.icon('local-chat:temporary', { size: 14 }), h('span', { text: t('pageTemporary') }));
const inFront = kit.button({ label: t('windowFront'), icon: 'local-chat:around-front', kind: 'plain', size: 'small', title: t('windowFrontTitle'), onClick: () => {
  act.windowSet({ front: !front }).then((answer) => { front = answer.front; draw(); }, failed);
} });
const back = kit.button({ label: t('windowBack'), icon: 'chats', kind: 'plain', size: 'small', onClick: () => {
  // The last letters come along: a draft is only sent once a second.
  if (state.open?.draft) act.set({ chat: state.open.id, draft: state.open.draft }).catch(() => {});
  act.windowMain().catch(failed);
} });
const title = h('h1', { class: 'hs-k-title hs-lc-unseen', tabIndex: -1, text: t('windowTitle') });
const say = h('div', { class: 'hs-lc-window-say', role: 'status' });
const views = h('div', { class: 'hs-lc-views' }, talk.el);
main.append(h('header', { class: 'hs-lc-window-head' }, title, passing, h('span', { class: 'hs-lc-grow' }), inFront.el, back.el), h('div', { class: 'hs-lc-window-main hs-lc-column' }, views, h('div', { class: 'hs-lc-dock' }, composer.el)));

/** Theme and colours of the main window. They are only values of variables, and only names that begin with "--". */
let worn = [];
const contrast = installContrastTuner({ host: () => main });
function dress() {
  const look = state.window?.look;
  if (!look) return;
  root.dataset.hermesTheme = look.theme;
  root.dataset.hermesMode = look.mode;
  root.dataset.hermesEffectiveMode = look.effective;
  const names = Object.keys(look.vars ?? {}).filter((name) => name.startsWith('--'));
  for (const name of worn) if (!names.includes(name)) root.style.removeProperty(name);
  for (const name of names) root.style.setProperty(name, look.vars[name]);
  worn = names;
  contrast.run({ force: true });
}
function drawHead() {
  const chat = state.open?.chat;
  document.title = chat?.title || t('listNew');
  title.textContent = document.title;
  passing.hidden = !chat?.temporary;
  inFront.el.setAttribute('aria-pressed', String(front));
}
/** While there is no conversation: why. */
function words() {
  if (state.phase === 'waiting' || state.open?.loading) return t('windowWaiting');
  if (state.phase === 'failed') return errorText(t, state.error);
  if (!state.open) return t('windowGone');
  return state.open.messages.length ? '' : t('startTitle');
}
let first = true;
function draw(note) {
  if (first || note?.has('window')) { front = state.window?.front ?? front; dress(); }
  drawHead();
  const text = words();
  // What goes out of sight stops: a menu, the microphone.
  if (text && !talk.el.hidden) talk.hide();
  // And what comes into sight is drawn as a whole.
  if (!text && talk.el.hidden) note?.take({ all: true });
  talk.el.hidden = Boolean(text);
  if (say.textContent !== text) say.textContent = text;
  if (text && !say.isConnected) views.append(say); else if (!text) say.remove();
  const none = state.phase !== 'ready' || !state.open;
  if (none && !composer.el.hidden) composer.hide();
  if (!none && composer.el.hidden) note?.take({ all: true });
  composer.el.hidden = none;
  if (!note) return;
  if (!talk.el.hidden) talk.draw(state, note);
  if (!composer.el.hidden) composer.draw(state, note);
  if (!composer.el.hidden && first) { first = false; composer.focus(); }
}

// The shell of the main page does this there.
for (const [query, name] of [['(prefers-reduced-motion: reduce)', 'hs-reduced-motion'], ['(prefers-reduced-transparency: reduce)', 'hs-reduced-transparency']]) {
  const wish = matchMedia(query);
  const mirror = () => root.classList.toggle(name, wish.matches);
  wish.addEventListener('change', mirror);
  mirror();
}

// A window that is covered or in the Dock draws nothing; spoken words still go into the field.
const pictures = collect(engine, { draw, heard: (entry) => { if (entry.key === 'heard' && document.hidden) composer.hear(); } });
document.addEventListener('keydown', (event) => {
  if (event.key === '.' && event.metaKey && !event.shiftKey && !event.altKey && !event.defaultPrevented && !event.isComposing) { event.preventDefault(); composer.halt(); }
});
window.addEventListener('pagehide', () => engine.stop());
pictures.redraw();
await engine.start();
if (state.window) await act.open({ chat: state.window.chat }).catch(() => {});
pictures.redraw();
// For the tests, which show this page outside of Capiz.
if (location.protocol !== 'hermes-studio:') window.demo = { state, act, engine };
