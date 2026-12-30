// Capiz › Chat: the menus over the field: the model with thinking, letters and what fills its memory, the set-up of oMLX, and the web search. They are
// the kit's popovers, moved so that they stand on the edge of the composer and never cover what is being typed.
import { SIZES, levelsOf, tell } from './around.mjs';
import { shortName } from './marks.mjs';
import { createSearch, createSetup, pictureOf, searchTrouble, searchWords } from './menus-setup.mjs';
import { modelName, otherName, servicesOf, wordsOf } from './talk-parts.mjs';

const GAP = 7;
const EDGE = 8;
/** With less room than this above the field the menu goes below it. */
const LEAST = 300;
const seen = (el) => Boolean(el?.getClientRects().length);

export function create(parts) {
  const { kit, h, t, fmt, engine, act, go, mac } = parts;
  const { state } = engine;
  const failed = tell(parts);
  let now = null;                          // { menu, handle, root, at, draw, said }
  let frame = 0;
  let details = false;                     // the technical details are unfolded

  // ---------- place ----------
  function dock() {
    if (!now) return;
    const { handle, at } = now;
    const card = at.closest('[data-hs-drop]') ?? at;
    const box = card.getBoundingClientRect();
    const from = at.getBoundingClientRect();
    const above = box.top - GAP - EDGE;
    const below = innerHeight - box.bottom - GAP - EDGE;
    const up = above >= Math.min(LEAST, below);
    handle.body.style.maxHeight = `${Math.max(120, Math.round((up ? above : below) - (handle.el.offsetHeight - handle.body.offsetHeight)))}px`;
    handle.reposition();
    handle.el.style.translate = 'none';
    const pop = handle.el.getBoundingClientRect();
    // On the field the menu ends with it; at a button under an answer there is only the window.
    const right = Math.max(EDGE, (card === at ? innerWidth - EDGE : Math.min(innerWidth - EDGE, Math.max(box.right, from.right))) - pop.width);
    const left = Math.max(EDGE, Math.min(from.left - 8, right));
    handle.el.style.translate = `${Math.round(left - pop.left)}px ${Math.round(up ? box.top - GAP - pop.bottom : box.bottom + GAP - pop.top)}px`;
  }
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = requestAnimationFrame(dock); }); };

  function open(menu, at, { width, label, draw, start, stop }) {
    const anchor = at?.isConnected ? at : document.querySelector('[data-hs-drop="local-chat"]') ?? document.querySelector('.hs-page:not([hidden])') ?? document.body;
    const root = h('div', { class: `hs-lc-around hs-lc-pop hs-lc-menus is-${menu}`, on: { keydown: keys } });
    root.append(...draw());
    if (anchor.matches('button')) anchor.setAttribute('aria-expanded', 'true');
    const handle = kit.popover({ anchor, content: root, placement: 'top', width: Math.min(width, innerWidth - 2 * EDGE), label, onClose: () => {
      if (anchor.matches('button')) anchor.setAttribute('aria-expanded', 'false');
      removeEventListener('resize', later);
      cancelAnimationFrame(frame);
      now = null;
      stop?.();
      // What the menu hung on can't be seen any more, for example because the key is saved now: one goes on in the field.
      if (!parts.phone) setTimeout(() => { if (!now && !seen(anchor) && [document.body, anchor].includes(document.activeElement) && seen(document.querySelector('[data-hs-drop="local-chat"]'))) go('composer'); }, 0);
    } });
    handle.el.firstElementChild.hidden = true;           // no arrow: the menu stands on the field
    handle.body.style.margin = '-7px';                    // the lines between the parts go from edge to edge
    now = { menu, handle, root, at: anchor, draw, said: modelsAsText() };
    dock();
    addEventListener('resize', later);
    setTimeout(() => { if (now?.handle === handle) start?.(root); }, 0);
  }
  function redraw() {
    if (!now) return;
    const { root, draw, handle } = now;
    now.said = modelsAsText();
    const top = handle.body.scrollTop;
    const inside = root.contains(document.activeElement);
    kit.keepFocus(root, () => root.replaceChildren(...draw()));
    // The row with the focus is gone: go on in the menu, never at the top of the page.
    if (inside && !root.contains(document.activeElement)) (root.querySelector('[role="radio"][tabindex="0"]') ?? handle.el).focus({ preventScroll: true });
    handle.body.scrollTop = top;
    dock();
  }

  // ---------- asking oMLX again ----------
  let asking = false;
  const modelsAsText = () => JSON.stringify(state.omlx);
  /** oMLX said something: drawn only if it is new. While it is looked for it can have no models for a moment, then the menu keeps what it shows. */
  function news() {
    if (now && now.said !== modelsAsText() && !(asking && !state.omlx?.models?.length)) redraw();
  }
  /** Capiz's own oMLX is not running. Asking it would start it, and a look at the menu is no reason for that: then the menu shows what is known. */
  const rests = () => { const now_ = mac?.get(); return now_?.use === 'own' && !now_.engine.running; };
  /** The models of the one that answers. While Capiz's own oMLX rests it names none, but the set-up knows which are on this Mac (`rests`: no more than that). */
  function listed() {
    const all = state.omlx?.models ?? [];
    return all.length || !rests() ? all : mac.get().models.filter((entry) => entry.here).map(({ id, name, sees }) => ({ id, name, sees, loaded: false, loading: false, rests: true }));
  }
  /** Each time the menu of models opens: oMLX may have others by now. Never two questions at once, and one without an answer changes nothing here. */
  async function askAgain() {
    if (asking || rests()) return;
    asking = true;
    try { await act.omlxFind(); } catch { /* what is wrong with oMLX stands above the field */ }
    asking = false;
    if (now && !now.redraw) news();
  }
  /** Up and down go through the models, as in a menu of the Mac. */
  function keys(event) {
    const rows = [...now.root.querySelectorAll('[role="radio"].hs-lc-menus-model:not(:disabled)')];
    const at = rows.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (at < 0 || !step) return;
    event.preventDefault();
    rows[(at + step + rows.length) % rows.length].focus();
  }

  // ---------- the model ----------
  const head = (text) => h('h3', { text });
  const note = (text) => h('p', { class: 'hs-lc-menus-note', text });
  const about = (model) => [
    t(model.loading ? 'menusLoading' : model.loaded ? 'menusReady' : model.rests || otherName(parts) ? 'menusRestsOther' : 'menusRests'), t(model.sees ? 'menusSees' : 'menusBlind'),
  ].join(' ');
  function chosenModel() {
    const chat = state.open?.chat;
    const id = chat?.model ?? state.prefs?.model;
    return { id, model: listed().find((entry) => entry.id === id) };
  }
  /** The next chat gets the same model: with another one oMLX would have to change the model in its memory. */
  function takeModel(id) {
    const chat = state.open?.id;
    if (chat) act.set({ chat, model: id }).catch(failed);
    act.prefsSet({ model: id }).catch(failed);
  }
  function takeThinking(level) {
    const chat = state.open?.chat;
    if (chat) act.set({ chat: chat.id, thinking: level }).catch(failed);
    if (!chat || chat.empty) act.prefsSet({ thinking: level }).catch(failed);
  }
  function models() {
    const { id, model } = chosenModel();
    const all = listed();
    const rows = all.map((entry) => h('button', {
      class: 'hs-lc-menus-model', role: 'radio', dataset: { key: entry.id }, tabIndex: entry.id === id || (!model && entry === all[0]) ? 0 : -1, aria: { checked: String(entry.id === id) },
      on: { click: () => { if (entry.id !== id) takeModel(entry.id); } },
    }, h('i', { attrs: { 'aria-hidden': 'true' } }), h('span', null, h('b', { text: modelName(parts, entry.id), title: entry.id }), h('small', { text: about(entry) }))));
    const load = model && !model.rests && !model.loaded && !model.loading && !state.omlx.own && !state.omlx.other
      ? h('div', { class: 'hs-lc-menus-load' }, h('p', { text: t('error_not_loaded') }), kit.button({ label: t('button_not_loaded'), kind: 'primary', size: 'small', onClick: (_event, me) => { me.setBusy(true); act.omlxLoad({ model: id }).catch((error) => { me.setBusy(false); failed(error); }); } }).el)
      : null;
    return h('section', null, head(t('menusModel')),
      all.length ? h('div', { role: 'radiogroup', aria: { label: t('menusModel') } }, ...rows) : note(t('menusNoModels')),
      all.length && !model ? h('p', { class: 'hs-lc-menus-warn', text: wordsOf(parts, 'no_model', !id) }) : null, load);
  }
  function thinking() {
    const { model } = chosenModel();
    // Another engine is not asked for a level, so there is nothing to choose.
    if (!model || model.rests || state.omlx.other) return null;
    const levels = levelsOf(model);
    const level = state.open?.chat?.thinking ?? state.prefs?.thinking;
    if (!levels.length) return h('section', null, head(t('menusThinking')), note(t('menusThinkNone')));
    const seg = kit.segmented({ items: levels.map((id) => ({ id, title: t(`menusThink_${id}`) })), value: level, role: 'radiogroup', ariaLabel: t('menusThinking'), onChange: takeThinking });
    return h('section', null, head(t('menusThinking')), seg.el, levels.includes(level) ? note(t(`menusThinkHelp_${level}`)) : null);
  }
  /** Only a guess, so the words say "about". */
  const share = (size, max) => { const part = size / max; return part < 0.01 ? t('menusLittle') : t('menusAbout', { share: fmt.pct(Math.min(1, part)) }); };
  function memory() {
    const chat = state.open?.chat;
    if (!chat?.memory) return null;
    const { open } = state;
    const { used, max } = chat.memory;
    const part = Math.min(1, used / max);
    const bar = h('div', { class: ['hs-lc-menus-bar', part > 0.8 && 'is-full'], attrs: { 'aria-hidden': 'true' } }, h('i'));
    bar.style.setProperty('--part', String(part));
    const rows = open.fill.map((entry) => {
      const file = entry.kind === 'file' ? open.file(entry.file) : null;
      if (entry.kind === 'file' && !file) return null;
      const words = file ? shortName(file.name, 34) : t(entry.kind === 'talk' ? 'menusTalk' : 'menusFixed');
      return h('li', null, kit.icon(file ? (file.kind === 'picture' ? 'image' : 'file') : entry.kind === 'talk' ? 'message' : 'list', { size: 13 }), h('span', { text: words, title: file?.name }), h('small', { text: share(entry.size, max) }),
        file?.sent ? kit.button({ label: t('menusOut'), size: 'small', ariaLabel: t('menusOutName', { name: file.name }), onClick: () => use(file, false) }).el : h('span'));
    });
    // A file that was taken out needs no room any more, but it has to be there to come back.
    const out = open.files.filter((file) => file.out).map((file) => h('li', { class: 'is-out' }, kit.icon(file.kind === 'picture' ? 'image' : 'file', { size: 13 }), h('span', { text: shortName(file.name, 34), title: file.name }), h('small', { text: t('menusIsOut') }),
      kit.button({ label: t('menusBack'), size: 'small', ariaLabel: t('menusBackName', { name: file.name }), onClick: () => use(file, true) }).el));
    return h('section', { dataset: { part: 'memory' } }, h('div', { class: 'hs-lc-menus-line' }, h('h3', { text: t('menusMemory'), tabIndex: -1 }), h('span', { text: t('menusUsed', { share: fmt.pct(part) }) })), bar,
      h('ul', null, ...rows.filter(Boolean), ...out), note(t(open.firstKept ? 'menusCut' : 'menusMemoryNote')));
  }
  function use(file, on) { act.fileUse({ chat: file.chat, file: file.id, use: on }).catch(failed); }

  // ---------- the web search ----------
  /** Another engine never searches, and a key is only entered in Capiz itself: a phone shows who searches, and no more. */
  const searches = () => Boolean(state.search) && !state.omlx?.other;
  const canSearch = () => searches() && !parts.phone;
  function web() {
    if (!searches()) return null;
    const words = h('span', { text: searchWords(t, state) });
    const wrong = searchTrouble(t, state).map(note);
    if (parts.phone) return h('section', { class: 'hs-lc-menus-line hs-lc-menus-web' }, head(t('menusSearch')), h('div', null, words), ...wrong, note(t('menusSearchMac')));
    const label = t(servicesOf(state).length ? 'menusSearchChange' : 'menusSearchSet');
    const button = kit.button({ label, size: 'small', ariaLabel: `${label}: ${t('menusSearch')}`, onClick: () => show({ menu: 'search', at: now.at }) });
    button.el.dataset.key = 'search';
    return h('section', { class: 'hs-lc-menus-line hs-lc-menus-web' }, head(t('menusSearch')), h('div', null, words, button.el), ...wrong);
  }

  // ---------- letters, details ----------
  function resize(step) {
    const at = SIZES.indexOf(state.prefs?.textSize);
    const size = at < 0 ? undefined : SIZES[at + step];
    if (size) act.prefsSet({ textSize: size }).catch(failed);
  }
  function letters() {
    const at = SIZES.indexOf(state.prefs?.textSize);
    const step = (by, label, words) => { const button = kit.button({ label, size: 'small', ariaLabel: words, title: words, disabled: at < 0 || !SIZES[at + by], onClick: () => resize(by) }); button.el.dataset.key = words; return button.el; };
    return h('section', { class: 'hs-lc-menus-line hs-lc-menus-letters' }, head(t('menusLetters')), h('div', { role: 'group', aria: { label: t('menusLetters') } }, step(-1, 'A', t('listSmaller')), h('span', { role: 'status', text: t('menusSize', { size: at < 0 ? '' : fmt.num(at + 1), of: fmt.num(SIZES.length) }) }), step(1, 'A', t('listLarger'))));
  }
  function technical() {
    const { id, model } = chosenModel();
    const used = state.open?.chat?.memory?.used;
    const rows = [[t('menusName'), id], model?.context && (model.loaded || !state.omlx.other) ? [t('menusContext'), t('menusTokens', { count: fmt.num(model.context) })] : null, used ? [t('menusNow'), t('menusTokens', { count: fmt.num(used) })] : null, state.omlx?.port ? [t('menusPlace'), `127.0.0.1:${state.omlx.port}`] : null].filter(Boolean);
    const node = h('details', { on: { toggle: () => { if (details === node.open) return; details = node.open; dock(); if (details) node.scrollIntoView({ block: 'nearest' }); } } }, h('summary', { dataset: { key: 'details' } }, h('span', { text: t('menusDetails') }), kit.icon('chevron-right', { size: 11 })), h('dl', null, ...rows.flatMap(([term, value]) => [h('dt', { text: term }), h('dd', { text: value })])));
    node.open = details;
    return node;
  }
  const modelMenu = () => [models(), thinking(), memory(), web(), letters(), technical()].filter(Boolean);

  // ---------- opening ----------
  /** closed(): the menu of the web search is gone again. */
  function show({ menu = 'model', at = null, closed = null } = {}) {
    const same = now?.menu === menu;
    now?.handle.close();
    if (same) return;
    if (menu === 'setup') {
      // Capiz's own oMLX has neither an app nor a key to ask for, and another engine gets no key from Capiz.
      if (state.omlx?.own || state.omlx?.other) return;
      const setup = createSetup(parts, { changed: later, done: () => now?.handle.close() });
      open('setup', at, { width: 420, label: t('menusSetup'), draw: () => [setup.el], start: () => setup.focus(), stop: () => {
        setup.stop();
        // All is ready and the menu went by itself: now one can write.
        if (pictureOf(state.omlx) === 'ready') setTimeout(() => { if (!now && document.activeElement === document.body) go('composer'); }, 0);
      } });
      now.redraw = () => setup.draw();
      return;
    }
    if (state.phase !== 'ready') return;
    if (menu === 'search') {
      if (!canSearch()) return;
      const search = createSearch(parts, { changed: later, done: () => now?.handle.close() });
      open('search', at, { width: 420, label: t('menusSearch'), draw: () => [search.el], start: () => search.focus(), stop: () => { search.stop(); closed?.(); } });
      now.redraw = () => search.draw();
      return;
    }
    details = false;
    open(menu, at, { width: 372, label: t(menu === 'memory' ? 'menusMemory' : 'menusModel'), draw: modelMenu, start: (root) => {
      const part = menu === 'memory' ? root.querySelector('[data-part="memory"]') : null;
      if (part) { part.scrollIntoView({ block: 'nearest' }); part.querySelector('h3').focus({ preventScroll: true }); } else root.querySelector('[role="radio"][tabindex="0"]')?.focus({ preventScroll: true });
    } });
    void askAgain();
  }

  /** ⌥⌘+ and ⌥⌘− for the letters of the conversation; ⌘+ alone is the zoom of the whole app. By the key's place: with ⌥ it writes other signs. */
  function shortcut(event) {
    if (event.defaultPrevented || !event.metaKey || !event.altKey || event.ctrlKey) return;
    const step = { Equal: 1, BracketRight: 1, NumpadAdd: 1, Minus: -1, Slash: -1, NumpadSubtract: -1 }[event.code];
    const known = ['+', '=', '±', '≠', '-', '–', '—'].includes(event.key) || event.code.startsWith('Numpad') || event.code === 'Equal' || event.code === 'Minus';
    if (!step || !known) return;
    event.preventDefault();
    resize(step);
  }
  let listening = false;
  function listen(on) {
    if (on === listening) return;
    listening = on;
    if (on) document.addEventListener('keydown', shortcut); else document.removeEventListener('keydown', shortcut);
  }

  return {
    el: h('div', { hidden: true }),
    /** The frame calls it for go('menus', { menu, at }). */
    show,
    draw(_state, note) {
      listen(true);
      if (!now) return;
      if (now.redraw) { if (note.has('omlx', 'key', 'search', 'prefs')) now.redraw(); return; }
      if (note.has('prefs', 'open', 'chat', 'files', 'room', 'search')) redraw(); else if (note.has('omlx')) news();
    },
    escape() { if (!now) return false; now.handle.close('escape'); return true; },
    hide() { listen(false); now?.handle.close(); },
  };
}
