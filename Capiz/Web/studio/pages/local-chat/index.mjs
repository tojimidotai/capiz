// Capiz › Chat: talking with a model that runs on this Mac (CHAT-PLAN.md, CHAT-DESIGN.md). This file is the frame: which view shows, the column
// with the field below it, the side panel with its divider, and what happens when the page comes and goes. VIEWS.md is the contract with the
// views; data comes from engine.mjs. The shell keeps the page mounted and only hides it: after hide() nothing is drawn, runs, listens or
// speaks any more, and Capiz tells nothing about the open chat. Only the dot in the sidebar goes on.
import { keepChat } from './around.mjs';
import { collect, createEngine } from './engine.mjs';
import { cannotSetUp, macModels, needsSetup, setupCard, setupErrorText, setupLine } from '../../mac-models.mjs';
import { createShared, say, show } from './talk-parts.mjs';
import { create as createComposer } from './composer.mjs';
import { follow as followSpeed } from '../../speed.mjs';
import { create as createStart } from './start.mjs';
import { create as createTalk } from './talk.mjs';

export const page = Object.freeze({
  id: 'local-chat',
  title: 'Chat',
  icon: 'chats',
  scope: 'machine',
  css: ['page.css', 'start.css', 'talk.css', 'talk-prose.css', 'rich/figure.css', 'composer.css', 'list.css', 'find.css', 'side.css', 'menus.css'],
  mount,
});

/** The views around the conversation. A part that is missing or broken must not take the conversation with it. */
const AROUND = { list: './list.mjs', find: './find.mjs', side: './side.mjs', menus: './menus.mjs' };
const PANEL = { min: 330, max: 720, first: 420, talk: 380 };
/** Below this width the side panel lies over the conversation instead of beside it. */
const NARROW = 780;
/** "Chat" was clicked twice: the second half of a double click is not meant. */
const DOUBLE = 700;
/** So long the page waits for the last spoken words before it lets go of a chat. */
const LAST_WORDS = 1200;

export function mount(root, ctx) { return mountWith(root, ctx, createEngine({ call: (command, payload) => globalThis.HSNative.call(command, payload) })); }

/** The page with a given engine (the demo and the tests bring one that talks to a stand-in for Capiz). */
export async function mountWith(root, ctx, engine) {
  const { kit, fmt, store, t } = ctx;
  const { h } = kit;
  const { state, act } = engine;
  const errors = [];
  // The page on the owner's phone (phone.mjs): { lead, trail }, its buttons in the head, and { files }, those on their way. What only this Mac can do is not there.
  const phone = ctx.phone ?? null;
  // The set-up on this Mac (mac-models.mjs), for the views. The small window and the phone have none: there it is null.
  const mac = phone ? null : Object.freeze({
    get: macModels.get, refresh: macModels.refresh, call: macModels.call, line: setupLine, errorText: setupErrorText, isComing: macModels.isComing, cannot: cannotSetUp,
    needs: (setup) => needsSetup(setup, 'chat'),
    card: () => setupCard({ goal: 'chat', state: macModels.get(), open: (to, options) => { void ctx.router.go(to, options); } }),
    open: () => { void ctx.router.go('models'); },     // the page where one chooses who answers
  });
  const parts = Object.freeze({ kit, h, t, fmt, engine, act, store, go, mac, small: false, phone: Boolean(phone), onWay: phone?.files ?? null });
  const shared = createShared(parts);
  const fault = (name, error) => { errors.push(name); console.warn(`Capiz Chat: ${name}`, error); };

  // ---------- what the person sees ----------
  let place = 'chat';                    // chat | find
  let screen = 'start';                  // start | talk | find
  let visible = false;
  let since = 0;
  let back = null;                       // the chat that comes back when the page is shown again
  let reveal = '';                       // a message to go to as soon as its chat is drawn
  let wish = 0;                          // counts what was asked for, so that a late answer changes nothing
  let going = null;                      // the first chat, for `ready`
  let under = 0;                         // so many chats are on their way
  let stuck = false;                     // no chat could be opened: it is not tried again by itself
  let panel = { open: false, chat: '' };
  let narrow = false;
  let width = PANEL.first;
  let begun = null;                      // { chat, from }: a temporary chat, and the ordinary one in which something was begun and stayed

  // ---------- the frame ----------
  const title = h('h1', { class: ['hs-k-title', phone ? 'hs-lc-head-title' : 'hs-lc-unseen'], tabIndex: -1, text: t('pageName') });    // the shell puts the focus here
  const tool = (glyph, words, onClick, more = {}) => h('button', { class: ['hs-lc-tool', words === null && 'is-icon'], on: { click: onClick }, ...more }, shared.icon(glyph, { size: 14 }), words === null ? null : h('span', { text: words }));
  const jump = tool('chats', '', () => views.talk.jump(jump), { hidden: true, aria: { haspopup: 'dialog', expanded: 'false' } });
  // On an empty chat it turns "temporary" on and off; once there is a conversation it only says it, and has the two ways out.
  const passing = tool('local-chat:temporary', t('pageTemporary'), () => { void toggleTemporary(); }, { class: 'hs-lc-tool hs-lc-passing', hidden: true, title: t('pageTemporaryTitle'), aria: { pressed: 'false' } });
  const ways = tool('local-chat:temporary', t('pageTemporary'), () => chooseWay(), { class: 'hs-lc-tool hs-lc-passing', hidden: true, title: t('pageTemporaryMenu'), aria: { haspopup: 'menu', expanded: 'false' } });
  ways.append(shared.icon('chevron-down', { size: 8 }));
  const own = tool('local-chat:window', t('pageWindowShort'), () => { void shared.ask(act.windowOpen({ chat: state.open.id })); }, { title: t('pageWindow'), aria: { label: t('pageWindow') } });
  const side = tool('local-chat:panel', null, () => (panel.open ? closeSide() : go('side', {})), { hidden: true, aria: { expanded: 'false' } });
  const head = h('header', { class: 'hs-lc-head' }, phone?.lead, title, h('div', { class: 'hs-lc-head-tools', role: 'group', aria: { label: t('pageTools') } }, passing, ways, jump, own, side), phone?.trail);
  const places = h('div', { class: 'hs-lc-views' });
  const dock = h('div', { class: 'hs-lc-dock' });
  const column = h('section', { class: 'hs-lc-column', aria: { label: t('pageName') } }, places, dock);
  const grip = h('div', { class: 'hs-lc-grip', role: 'separator', tabIndex: 0, aria: { orientation: 'vertical', label: t('pageDivider'), valuemin: PANEL.min } });
  const panelIn = h('div', { class: 'hs-lc-panel-in' });
  const aside = h('aside', { class: 'hs-lc-panel', aria: { label: t('pagePanel') } }, panelIn);
  const main = h('div', { class: 'hs-lc-main' }, column, grip, aside);
  const app = h('div', { class: 'hs-lc' }, h('div', { class: 'hs-lc-art', attrs: { 'aria-hidden': 'true' } }), head, main);
  root.append(app);

  // ---------- the views ----------
  const views = { start: createStart(parts), talk: createTalk(parts), composer: createComposer(parts) };
  followSpeed(engine, views.composer.el.querySelector('.hs-lc-status'));
  places.append(views.start.el, views.talk.el);
  dock.append(views.composer.el);
  const around = Promise.allSettled(Object.entries(AROUND).map(async ([name, file]) => {
    const view = (await import(file)).create(parts);
    if (name === 'find') { view.el.hidden = true; places.append(view.el); } else if (name === 'side') panelIn.append(view.el); else if (name === 'menus') app.append(view.el);
    views[name] = view;
  })).then((made) => {
    made.forEach((entry, i) => { if (entry.status === 'rejected') fault(`${Object.keys(AROUND)[i]} is missing`, entry.reason); });
    if (!visible) return;
    ownSidebar();
    pictures.redraw();
  });
  const call = (name, ...rest) => { const view = views[name]; if (!view) return; try { view.draw(...rest); } catch (error) { fault(`${name}.draw`, error); } };
  /** A view that did not load says so instead of doing nothing. */
  async function viewOf(name) {
    if (!views[name]) await around;
    if (!views[name]) kit.toast({ kind: 'error', title: t('pageMissing') });
    return views[name] ?? null;
  }

  // ---------- from one place to another ----------
  /** Speaking belongs to one chat, and in another window it goes on. Its last words come after the microphone is off, and they still go into its field. */
  let heardLast = null;
  async function endListening(but = '') {
    if (!state.voice?.listening || state.voice.listening !== state.open?.id || state.voice.listening === but) return;
    const last = new Promise((resolve) => { heardLast = resolve; setTimeout(resolve, LAST_WORDS); });
    const stopped = act.voiceStop().then(() => true, () => false);
    if (await stopped && state.open?.heard?.now) await last;
    views.composer.hear();
    heardLast = null;
  }
  const opening = {
    async start({ temporary = false } = {}) {
      place = 'chat';
      closeSide();
      if (state.phase !== 'ready') { pictures.redraw(); return; }
      await toChat(async (still) => {
        const chat = await act.new(temporary ? { temporary: true } : {});
        await endListening(chat.id);
        if (still()) await act.open({ chat: chat.id });
      });
    },
    async talk({ chat, message } = {}) {
      place = 'chat';
      const id = chat ?? state.open?.id;
      if (!id) return;
      if (panel.chat !== id) closeSide();
      const other = state.open?.id !== id;
      await toChat(async (still) => {
        await endListening(id);
        if (!still()) return;
        reveal = message ?? '';
        if (other || message) await act.open(message ? { chat: id, message } : { chat: id });
      }, { focus: !message });
    },
    composer({ text = '', quote = false, edit = '', pages = false } = {}) {
      if (place !== 'chat') { place = 'chat'; }
      if (narrow && panel.open) closeSide();
      pictures.redraw();
      if (edit) views.composer.edit(edit, { pages }); else views.composer.put(text, { quote });
    },
    async side(params = {}) {
      if (params.close) { closeSide(); return; }
      const view = await viewOf('side');
      if (!view || !state.open) return;
      panel = { open: true, chat: state.open.id };
      drawPanel();
      view.show(params);
      pictures.redraw();
    },
    async find(params = {}) {
      const mine = ++wish;
      const view = await viewOf('find');
      if (!view || mine !== wish) return;
      await endListening();
      place = 'find';
      closeSide();
      decide();
      view.show(params);
      pictures.redraw();
    },
    async menus(params = {}) { const at = params.at?.isConnected ? params.at : views.composer.el; (await viewOf('menus'))?.show({ ...params, at }); },
  };
  /** The one way from a view to another place. */
  function go(name, params) { return opening[name]?.(params ?? {}); }
  /** Opens a chat with `how`; then its picture at once, and the cursor in the field, unless a message is looked for. */
  async function toChat(how, { focus = true } = {}) {
    const mine = ++wish;
    under += 1;
    stuck = false;
    back = null;
    try {
      await how(() => mine === wish);
    } catch (error) {
      if (mine === wish) { stuck = true; reveal = ''; shared.tell(error); }
    }
    under -= 1;
    if (mine !== wish || !visible) return;
    pictures.redraw();
    // On a phone the keyboard would come up over half of the chat.
    if (focus && place === 'chat' && !phone) views.composer.focus();
  }

  // ---------- a chat that is not saved ----------
  /**
   * Off means an ordinary chat: what stands in the field already comes along, so then this one is kept. On: a new one, and the words go over into it.
   * A file can't, so then everything stays where it is, and the field says so with the way back.
   */
  async function toggleTemporary() {
    const { open } = state;
    if (!open?.chat) return;
    // One that is still on its way from the phone belongs to this chat as well.
    const files = Math.max(open.files.length, parts.onWay?.count(open.id) ?? 0);
    const filled = Boolean(open.draft || files);
    if (open.chat.temporary) { if (filled) void keep(open.id); else void (begun?.chat === open.id ? go('talk', { chat: begun.from }) : go('start', {})); return; }
    const { words } = views.composer;
    await go('start', { temporary: true });
    if (!state.open?.chat?.temporary) return;
    if (files) {
      begun = { chat: state.open.id, from: open.id };
      views.composer.tellLeft({ files, text: Boolean(words.text), back: () => go('talk', { chat: open.id }) });
    } else if (words.text) {
      views.composer.take(words, open.id);
      act.set({ chat: open.id, draft: '' }).catch(() => {});
    }
  }
  /** A click on one of the two buttons takes the cursor away, and the one with the menu is gone then. It belongs into the field, unless somebody is somewhere else already. */
  async function keep(id) {
    await keepChat(parts, id);
    pictures.redraw();
    if (visible && place === 'chat' && state.open?.id === id && !state.open.chat?.temporary && [document.body, ways, passing].includes(document.activeElement)) views.composer.focus();
  }
  function chooseWay() {
    const { id } = state.open;
    shared.menu({ anchor: ways, label: t('pageTemporary'), width: 270, placement: 'bottom', rows: [
      { label: t('pageKeep'), note: t('pageKeepNote'), icon: 'check', onPick: () => { void keep(id); } },
      { label: t('pageErase'), note: t('pageEraseNote'), icon: 'trash', onPick: () => { void shared.ask(act.delete({ chat: id })); } },
    ] });
  }

  // ---------- the side panel ----------
  const limit = () => Math.max(PANEL.min, Math.min(PANEL.max, main.clientWidth - PANEL.talk));
  const widthNow = () => Math.min(limit(), Math.max(PANEL.min, width));
  function drawPanel() {
    const open = panel.open && place === 'chat';
    const over = open && narrow;
    app.classList.toggle('is-open', open);
    app.classList.toggle('is-over', over);
    column.inert = over;
    aside.inert = !open;
    app.style.setProperty('--panel', `${widthNow()}px`);
    grip.setAttribute('aria-valuenow', String(widthNow()));
    grip.setAttribute('aria-valuemax', String(limit()));
    side.setAttribute('aria-expanded', String(open));
    side.title = t(open ? 'pagePanelHide' : 'pagePanelShow');
    side.setAttribute('aria-label', side.title);
    if (views.side) views.side.el.hidden = !open;
  }
  function closeSide() {
    if (!panel.open) return;
    const inside = aside.contains(document.activeElement);
    panel = { open: false, chat: '' };
    drawPanel();
    views.side?.hide();
    if (inside) (side.hidden ? views.composer.el.querySelector('textarea') : side)?.focus({ preventScroll: true });
  }
  const remember = () => { store.set('panel', width).catch(() => {}); };
  function setWidth(value) { width = Math.round(Math.min(limit(), Math.max(PANEL.min, value))); drawPanel(); }
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const [from, first] = [event.clientX, widthNow()];
    grip.setPointerCapture(event.pointerId);
    app.classList.add('is-dragging');
    const move = (next) => setWidth(first + from - next.clientX);
    const end = () => {
      for (const name of ['pointerup', 'pointercancel']) grip.removeEventListener(name, end);
      grip.removeEventListener('pointermove', move);
      app.classList.remove('is-dragging');
      remember();
    };
    grip.addEventListener('pointermove', move);
    for (const name of ['pointerup', 'pointercancel']) grip.addEventListener(name, end);
  });
  grip.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: 24, ArrowRight: -24 }[event.key];
    if (!step) return;
    event.preventDefault();
    setWidth(widthNow() + step);
    remember();
  });
  grip.addEventListener('dblclick', () => { width = PANEL.first; drawPanel(); remember(); });

  // ---------- drawing ----------
  function decide() {
    const { open } = state;
    if (state.phase !== 'ready') place = 'chat';
    const empty = !open || (open.loading ? open.chat?.empty !== false : !open.messages.length);
    screen = place !== 'chat' ? place : empty ? 'start' : 'talk';
    app.dataset.screen = screen;
    show(views.start.el, screen === 'start');
    show(views.talk.el, screen === 'talk');
    if (views.find) show(views.find.el, screen === 'find');
    show(dock, place === 'chat');
  }
  const pictures = collect(engine, { draw, heard, paused: () => !visible });
  if (mac) macModels.onChange(() => pictures.take({ key: 'mac' }));
  let shown = '';
  function draw(note) {
    const { open } = state;
    // At the start, and when the open chat was deleted, the place is empty: the empty chat takes it.
    if (state.phase === 'ready' && !open && place === 'chat' && !under && !stuck) going = back ? opening.talk({ chat: back }) : opening.start();
    if (open) back = null;
    if (panel.open && panel.chat !== open?.id) closeSide();
    decide();
    if (screen !== shown) {
      // What is out of sight stops, and what comes into sight is drawn as a whole.
      const gone = shown;
      shown = screen;
      if (gone) views[gone]?.hide();
      note.take({ all: true });
    }
    call('list', state, note);
    call(screen, state, note);
    if (place === 'chat') call('composer', state, note);
    call('menus', state, note);
    drawHead();
    drawPanel();
    if (panel.open && !open?.loading) call('side', state, note);
    if (reveal && screen === 'talk' && open && !open.loading) { const message = reveal; reveal = ''; views.talk.reveal(message); }
    drawBadge();
  }
  function drawHead() {
    const { open } = state;
    const chat = place === 'chat' && open?.chat;
    say(title, screen === 'talk' && chat ? chat.title || t('startNameless') : t('pageName'));
    const count = screen === 'talk' ? views.talk.questions : 0;
    show(jump, count > 0);
    if (count) say(jump.querySelector('span:last-child'), t('pageQuestions', { count }));
    const temporary = Boolean(chat?.temporary);
    show(passing, screen === 'start' && Boolean(chat) && !open.loading);
    passing.setAttribute('aria-pressed', String(temporary));
    const other = shared.other();
    passing.title = other ? t('pageTemporaryOther', { name: other }) : t('pageTemporaryTitle');
    show(ways, screen === 'talk' && temporary);
    if (ways.hidden && ways.getAttribute('aria-expanded') === 'true') shared.closeMenu();
    show(own, screen === 'talk' && !phone);
    // Only when there is something to show in it.
    show(side, screen === 'talk' && (panel.open || Boolean(open?.files.some((file) => file.state !== 'failed')) || Boolean(open?.sources.length)));
  }
  let badge = false;
  function drawBadge() {
    const unread = state.chats.some((chat) => chat.unread && (!visible || chat.id !== state.open?.id));
    if (unread === badge) return;
    badge = unread;
    ctx.badge.set(unread ? { dot: true, tone: 'accent', label: t('pageUnread') } : null);
  }
  function heard(entry) {
    if (entry.key === 'prefs' && mac) void macModels.refresh();               // it says which model new chats use
    if (entry.key === 'show' && entry.id) { if (visible) void opening.talk({ chat: entry.id }); else { place = 'chat'; back = entry.id; } }
    if (entry.key === 'heard') {
      if (!visible || place !== 'chat') views.composer.hear();
      if (!state.open?.heard?.now) heardLast?.();
    }
    if (!visible && (entry.all || entry.key === 'chats')) drawBadge();
  }

  // ---------- what the shell knows ----------
  function ownSidebar() { ctx.sidebar.own(visible && views.list ? { top: views.list.top, body: views.list.body } : null); lookAtSidebar(); }
  /** The recent chats stand on the start page only while the list can't be seen. */
  function lookAtSidebar() { app.dataset.sidebar = globalThis.__hsLayout?.state().sidebarVisible && views.list ? 'shown' : 'hidden'; }
  const sized = new ResizeObserver(() => {
    if (!main.clientWidth) return;
    narrow = main.clientWidth < NARROW;
    lookAtSidebar();
    drawPanel();
  });

  // One key press, one thing: a menu, a sheet or Capiz's drawer comes first, then the panel.
  let above = false;
  const beforeKey = (event) => { if (event.key === 'Escape') above = document.documentElement.classList.contains('hs-drawer-open') || Boolean(document.querySelector('.hs-k-pop, .hs-k-pal-layer, .hs-k-sheet-layer > *')); };
  function onKey(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === '.' && event.metaKey && !event.shiftKey && !event.altKey) { event.preventDefault(); views.composer.halt(); }
    if (event.key === 'Escape' && !above && panel.open && (narrow || aside.contains(document.activeElement)) && views.side?.escape()) event.preventDefault();
  }

  // ---------- coming and going ----------
  const saved = store.get('panel', PANEL.first).then((value) => { if (Number(value) >= PANEL.min) width = Math.min(PANEL.max, Number(value)); }, () => {});
  const ready = Promise.all([engine.start(), saved]).then(() => { pictures.redraw(); return going; });
  pictures.redraw();

  return {
    ready,
    /** Something that only this page knows (phone.mjs asks before it loads itself anew). */
    get pending() { return views.composer.pending; },
    show({ params = {}, again = false } = {}) {
      const asked = params?.chat ? String(params.chat) : '';
      if (visible) {
        if (asked) void opening.talk({ chat: asked });
        else if (again && performance.now() - since > DOUBLE) void opening.start();
        return;
      }
      visible = true;
      since = performance.now();
      app.classList.add('is-still');
      requestAnimationFrame(() => app.classList.remove('is-still'));
      sized.observe(main);
      document.addEventListener('keydown', beforeKey, true);
      document.addEventListener('keydown', onKey);
      window.addEventListener('hs:layout-ready', lookAtSidebar);
      ownSidebar();
      if (asked) { place = 'chat'; back = asked; }
      // Behind the search the chat is there again too.
      const chat = back;
      if (state.phase === 'ready' && place !== 'chat' && chat) { back = null; act.open({ chat }).catch(() => {}); }
      stuck = false;
      pictures.redraw();
    },
    hide() {
      if (!visible) return;
      visible = false;
      wish += 1;
      back = state.open?.id ?? back;
      sized.disconnect();
      document.removeEventListener('keydown', beforeKey, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hs:layout-ready', lookAtSidebar);
      ctx.sidebar.own(null);
      if (state.voice?.reading) act.voiceQuiet().catch(() => {});
      if (state.voice?.listening && state.voice.listening !== state.open?.id) act.voiceStop().catch(() => {});
      const listened = endListening();
      for (const [name, view] of Object.entries(views)) { try { view.hide(); } catch (error) { fault(`${name}.hide`, error); } }
      shown = '';
      shared.closeMenu();
      void listened.then(() => { if (!visible) act.open({ chat: null }).catch(() => {}); });
    },
    debugState: () => ({ screen: state.phase === 'ready' ? screen : state.phase, chat: state.open?.id ?? null, panel: panel.open, errors: errors.slice(-20) }),
    // For the demo and the tests: the same things that the views have.
    inner: { go, engine, views },
  };
}
