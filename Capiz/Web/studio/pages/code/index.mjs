// Capiz › Code: building something by talking with the coding agent oh-my-pi (CODE-PLAN.md, CODE-DESIGN.md).
// This file is the frame: header, conversation column with the composer below it, side panel with its divider, and which of
// the two screens (start page, conversation) shows. What is inside comes from the views; VIEWS.md is the contract:
//   start.mjs (set-up, projects, ideas) · talk.mjs (the conversation) · asks.mjs (its questions) · composer.mjs · side.mjs.
// Two sheets lie over it: abilities.mjs (what the agent can do) and abilities-search.mjs (all conversations).
// Data comes from engine.mjs through glue.mjs. The shell keeps the page mounted and only hides it: in hide() nothing is
// drawn or moved any more, the preview (a second web view on top of this one) goes away, and Capiz tells no more about the
// open conversation (stopWatching), so that what ends meanwhile counts as not seen. Only the badge goes on.

import strings from './strings.mjs';
import { createEngine } from './engine.mjs';
import { connect } from './glue.mjs';
import { createParts } from './parts.mjs';
import { createPlace } from './place.mjs';
import { createScroll } from './scroll.mjs';
import { createOver } from './over.mjs';
import { engineName, macModels, otherInUse, setupErrorText } from '../../mac-models.mjs';
import * as model from './model.mjs';
import * as start from './start.mjs';
import * as talk from './talk.mjs';
import * as asks from './asks.mjs';
import * as composer from './composer.mjs';
import { follow as followSpeed } from '../../speed.mjs';
import * as side from './side.mjs';
import { createAbilities } from './abilities.mjs';
import { createSearch } from './abilities-search.mjs';
import { writtenSoFar } from './side-model.mjs';

export const page = Object.freeze({
  id: 'code',
  title: 'Code',
  icon: 'code',
  scope: 'machine',
  css: ['page.css', 'start.css', 'talk.css', 'asks.css', 'composer.css', 'side.css', 'abilities.css'],
});

const TAB_ICONS = { preview: 'eye', changes: 'code:diff', checks: 'code:checked' };
const PANEL = { min: 330, max: 720, talk: 380, preview: 412, changes: 484, checks: 412, history: 412 };
/** The words of a code while another engine answers instead of oMLX: with its name, and nothing about an app of oMLX or its key. */
const OTHER_WORDS = Object.freeze({ omlx_missing: 'other_off', omlx_off: 'other_off', omlx_other: 'other_gone', needs_key: 'other_key', bad_key: 'other_key', no_model: 'other_model', no_memory: 'other_memory', busy: 'other_busy' });
/** Below this width the side panel lies over the conversation instead of beside it. */
const NARROW = 780;
/** Back on the page: so long the last picture stays while the conversation is on its way (ms). */
const STAY = 400;

export const mount = (root, ctx) => mountWith(root, ctx, createEngine({ call: (command, payload) => globalThis.HSNative.call(command, payload) }));

/** The page with a given engine (the demo and the tests bring one that talks to a stand-in for Capiz). */
export async function mountWith(root, ctx, engine) {
  const { kit, fmt, store } = ctx;
  const { h, icon } = kit;
  const t = ctx.t;
  const parts = createParts({ kit, t });

  // What the person sees, kept by the page: which screen, which side view, what is chosen on the start page.
  const ui = {
    screen: 'waiting',                 // waiting | failed | start | session
    setup: null,                       // null, or { step, done } (model.setupOf)
    side: { open: false, tab: 'preview', request: null },
    project: null,                     // start page: the project the first request is for
    narrow: false,
  };
  const saved = await store.get('side', null).catch(() => null);
  const widths = { ...(saved?.widths || {}) };
  if (saved?.open === true) ui.side.open = true;
  if (model.TABS.includes(saved?.tab)) ui.side.tab = saved.tab;
  let offeredFor = null;               // the project for which the panel opened by itself: that is no choice to remember
  const rememberSide = () => { store.set('side', { open: ui.side.open && !offeredFor, tab: ui.side.tab, widths }).catch(() => {}); };

  let wanted = 'start';                // start | session: where the person is; `ui.screen` says what can be shown of it
  let visible = false;
  let drawing = false;                 // nothing is drawn behind a hidden page, nor before it is back
  let left = null;                     // the conversation that is open behind the hidden page: { id, from, aside }
  let first = true;
  let since = 0;                       // when the page was shown (ms)
  const errors = [];

  // ---------- frame ----------
  const title = h('h1', { class: 'hs-k-title hs-code-unseen', tabIndex: -1 });    // the shell puts the focus here; the names to look at stand in Capiz's sidebar
  const findButton = h('button', { class: 'hs-code-tool is-icon', title: t('abilitiesFindTip'), aria: { label: t('abilitiesFind') }, on: { click: () => search.open() } }, icon('search', { size: 14 }));
  const abilitiesButton = h('button', { class: 'hs-code-tool', title: t('abilitiesOpen'), on: { click: () => abilities.open() } }, icon('spark', { size: 14 }), h('span', { text: t('abilitiesTitle') }));
  const copiesButton = h('button', { class: 'hs-code-tool', aria: { pressed: 'false' }, on: { click: () => toggleSide('history') } }, icon('code:copies', { size: 14 }), h('span', { text: t('headCopies') }));
  const tabButtons = new Map(['preview', 'changes', 'checks'].map((id) => {
    const label = t(id === 'preview' ? 'headPreview' : id === 'changes' ? 'headChanges' : 'headChecks');
    const count = h('small', { hidden: true });
    const el = h('button', { class: 'hs-k-seg-item', title: label, aria: { pressed: 'false', label }, on: { click: () => toggleSide(id) } }, icon(TAB_ICONS[id], { size: 14 }), h('span', { text: label }), count);
    return [id, { el, count, label, value: 0 }];
  }));
  const tabs = h('div', { class: 'hs-k-seg hs-code-tabs', role: 'group', aria: { label: t('headPanel') } }, ...[...tabButtons.values()].map((entry) => entry.el));
  const panelButton = h('button', { class: 'hs-code-tool is-icon', on: { click: () => (ui.side.open ? closeByHand() : openByHand(ui.side.tab)) } }, icon('code:panel', { size: 14 }));
  const tools = h('div', { class: 'hs-code-tools' }, findButton, abilitiesButton, copiesButton, tabs, panelButton);
  const head = h('header', { class: 'hs-code-head' }, title, tools);

  const elsewhere = h('div', { class: 'hs-code-elsewhere', role: 'status', hidden: true });
  const column = h('div', { class: 'hs-code-col' });
  const top = h('div', { class: 'hs-code-above' });
  const thread = h('div', { class: 'hs-code-thread', tabIndex: -1 }, column);
  const dock = h('div', { class: 'hs-code-dock' });
  const rest = h('div', { class: 'hs-code-rest', hidden: true }, kit.button({ label: t('restBelow'), icon: 'chevron-down', size: 'small', onClick: () => { scrolling.toRest(); views.asks.front?.heading.focus({ preventScroll: true }); } }).el);
  const talkColumn = h('section', { class: 'hs-code-talk', aria: { label: t('pageName') } }, elsewhere, top, thread, rest, dock);
  const grip = h('div', { class: 'hs-code-grip', role: 'separator', tabIndex: 0, aria: { orientation: 'vertical', label: t('headDivider'), valuemin: PANEL.min } });
  const panelIn = h('div', { class: 'hs-code-panel-in' });
  const panel = h('aside', { class: 'hs-code-panel', aria: { label: t('headPanel') } }, panelIn);
  const main = h('div', { class: 'hs-code-main' }, talkColumn, grip, panel);

  // The gradient of the contour marks, once for the page.
  const inks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  inks.setAttribute('class', 'hs-code-inks');
  inks.setAttribute('width', '0');
  inks.setAttribute('height', '0');
  inks.setAttribute('aria-hidden', 'true');
  const ink = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
  for (const [name, value] of [['id', 'hsCodeInk'], ['x1', '0'], ['y1', '0'], ['x2', '1'], ['y2', '1']]) ink.setAttribute(name, value);
  for (const [offset, tone] of [['0', 'is-accent'], ['1', 'is-ok']]) {
    const stop = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('class', tone);
    ink.append(stop);
  }
  inks.append(ink);

  const app = h('div', { class: 'hs-code' }, h('div', { class: 'hs-code-art', attrs: { 'aria-hidden': 'true' } }), inks, head, main);
  root.append(app);

  // ---------- data ----------
  const link = connect(engine, { draw, paused: () => !drawing, heard });
  const { state, act } = link;
  state.ui = ui;
  function heard(note) {
    if (note.key === 'prefs') void macModels.refresh();               // it says which model new conversations use
    if (visible) return;
    if (note.all || note.key === 'asks' || note.key === 'sessions') drawBadge();
    if (note.key === 'aside') stopWatching();
  }
  /** The set-up on this Mac went on. The model that it chose for new conversations is not told as an event, so everything is asked again. */
  const macOff = macModels.onChange((mac) => {
    if (mac && state.phase === 'ready' && (mac.uses.code || '') !== (state.prefs.model || '')) void link.start();
    else link.note({ key: 'ui' });
  });
  const rect = createPlace({ place: act.previewPlace, root: app });

  /** The name of the other engine that is used, or '' while it is oMLX. Before the first look only the set-up knows it. */
  function other() {
    const { omlx } = state;
    if (omlx.other) return engineName(omlx.other);
    return omlx.state === 'unknown' ? otherInUse(macModels.get())?.name ?? '' : '';
  }
  /** The friendly text and button of an error code. Anything that is not a known code is "something went wrong". */
  function errorText(error) {
    if (error?.words) return { code: 'unknown', text: error.words, button: '' };      // of the set-up, which has its own codes (startOwn)
    const code = String(error?.message ?? error ?? '');
    const known = Object.prototype.hasOwnProperty.call(strings, `error_${code}`) ? code : 'unknown';
    const name = other();
    // Capiz's own oMLX is started again, there is no app to open.
    const words = name ? OTHER_WORDS[known] ?? known : known === 'omlx_off' && state.omlx.own ? 'own_off' : known;
    return { code: known, text: t(`error_${words}`, { name }), button: Object.prototype.hasOwnProperty.call(strings, `button_${words}`) ? t(`button_${words}`) : '' };
  }
  /** "Start again" for Capiz's own oMLX, inside a click. It also ends one that hangs, and tries again after it gave up. */
  async function startOwn() {
    const { ok, error } = await macModels.call('engine.start');
    if (!ok) throw Object.assign(new Error('unknown'), { words: setupErrorText(error) });
  }
  /** A request did not work and there is no better place to say so. `again` gives the message a button. */
  function fail(error, { again = null, title: over = '' } = {}) {
    const told = errorText(error);
    errors.push(told.code);
    if (told.code === 'unknown') console.warn('Capiz Code: a request failed');
    kit.toast({ kind: 'error', title: over || told.text, detail: over ? told.text : '', action: again ? { label: told.button || t('tryAgain'), onClick: again } : null });
    return told;
  }
  const say = (text, { detail = '', kind = 'info', action = null } = {}) => kit.toast({ kind, title: text, detail, action });

  // ---------- going from place to place ----------
  async function openSession(id, { focus = true } = {}) {
    if (!id) return;
    const here = wanted === 'session' && state.open?.id === id;
    wanted = 'session';
    if (!here) ui.side.request = null;
    store.set('open', id).catch(() => {});
    link.note({ key: 'ui' });
    if (!visible) { left = { id }; return; }                       // show() opens it
    left = null;
    if (!here) {
      try { await act.watch({ session: id }); } catch (error) {
        if (wanted === 'session' && !state.open) { fail(error); goStart(); }
        return;
      }
    }
    if (focus && visible && wanted === 'session' && state.open?.id === id) views.composer.focus();
  }
  function goStart({ project = null } = {}) {
    wanted = 'start';
    left = null;
    ui.project = project ?? ui.project;
    store.remove('open').catch(() => {});
    link.note({ key: 'ui' });
    act.watch({ session: null }).catch(() => {});
  }
  function pickProject(id) { ui.project = id || null; link.note({ key: 'ui' }); }
  /** A new conversation in a project, shown at once. Resolves its id, or null when it did not work. */
  async function newSession(project, { name } = {}) {
    try {
      const session = await act.sessionNew(name ? { project, name } : { project });
      await openSession(session.id);
      return session.id;
    } catch (error) { fail(error); return null; }
  }
  /** Choose a folder with the Mac's own window. Resolves the project, or null. */
  async function addProject() {
    try {
      const project = await act.projectAdd();
      if (project) pickProject(project.id);
      return project;
    } catch (error) { fail(error, { again: addProject }); return null; }
  }
  /** tab: preview | changes | checks | history. request: which one to show there (default: the newest). */
  function openSide(tab, { request = null } = {}) {
    offeredFor = null;
    ui.side = { open: true, tab: model.TABS.includes(tab) ? tab : ui.side.tab, request };
    rememberSide();
    link.note({ key: 'ui' });
  }
  function closeSide() {
    const inside = panel.contains(document.activeElement);
    offeredFor = null;
    ui.side = { ...ui.side, open: false };
    rememberSide();
    link.note({ key: 'ui' });
    if (inside) panelButton.focus({ preventScroll: true });
  }
  /** The panel lay over the conversation: back to it, and to `target()` in it. Nothing to remember for the project. */
  function uncover(target = null) {
    closeSide();
    link.flush();                       // the conversation is there again before it gets the focus
    (target?.() ?? thread).focus({ preventScroll: true });
  }
  // By hand: remembered for the project, so that the preview does not open by itself where the person closed it.
  function openByHand(tab) { openSide(tab); views.side.chosen(true); }
  function closeByHand() { closeSide(); views.side.chosen(false); }
  const toggleSide = (tab) => (ui.side.open && ui.side.tab === tab ? closeByHand() : openByHand(tab));
  /** The page beside the talk (CODE-DESIGN.md): the side view decides whether it opens by itself, for this project only. */
  function offerSide() {
    const project = state.open.session.project;
    if (offeredFor && offeredFor !== project) closeSide();
    if (ui.side.open) return;
    void views.side.offer().then((opened) => { if (opened) { offeredFor = project; rememberSide(); } });
  }

  // ---------- the menus of Capiz's sidebar ----------
  /** The options of a conversation, or of a project, as they are at this moment. */
  function menuOf({ session: id, project: folder }) {
    const session = state.sessions.find((entry) => entry.id === id);
    const project = state.projects.find((entry) => entry.id === (session ? session.project : folder));
    if (!session && !project) return [];
    const here = Boolean(project && !project.missing);
    const top = { id: 'new', title: t('menuNew'), enabled: here, onSelect: () => newSession(project.id) };
    const finder = { id: 'finder', title: t('menuFinder'), enabled: here, onSelect: () => act.show({ project: project.id }).catch(fail) };
    const all = { id: 'all', title: t('menuAll'), onSelect: () => goStart() };
    if (!session) return [top, finder, { separator: true }, all, { id: 'remove', title: t('startMenuRemove'), onSelect: () => act.projectRemove({ project: project.id }).catch(fail) }];
    return [
      top,
      { id: 'rename', title: t('menuRename'), onSelect: () => rename(session) },
      finder,
      { id: 'tidy', title: t('menuTidy'), enabled: session.phase === 'idle' || session.phase === 'asleep', onSelect: () => tidy(session) },
      { separator: true },
      all,
      { id: 'delete', title: t('menuDelete'), onSelect: () => removeSession(session) },
    ];
  }
  /** It is shown first, so that the person sees what happens. */
  async function tidy(session) {
    await openSession(session.id);
    if (state.open?.id === session.id) await act.compact({ session: session.id }).catch(fail);
  }
  async function rename(session) {
    const input = kit.textInput({ value: session.name });
    const field = kit.field({ label: t('renameLabel'), control: input });
    await kit.sheet({
      title: t('renameTitle'), size: 'small', body: field,
      actions: [{ id: 'cancel', label: t('renameCancel'), kind: 'cancel' }, { id: 'save', label: t('renameSave'), kind: 'primary' }],
      onAction: async (id) => {
        const name = String(input.value ?? input.el?.value ?? '').trim().slice(0, 120);
        if (id !== 'save' || !name || name === session.name) return true;
        try { await act.sessionRename({ session: session.id, name }); return true; } catch (error) { fail(error); return false; }
      },
    }).result;
  }
  /** Capiz itself asks first (a native question). */
  async function removeSession(session) {
    try {
      const { removed } = await act.sessionDelete({ session: session.id });
      if (removed && state.open?.id === session.id) goStart();
    } catch (error) { fail(error); }
  }

  /** The text goes through Capiz; nothing here ever reads the clipboard. */
  async function copyText(text) {
    if (globalThis.HSNative?.call) await globalThis.HSNative.call('clipboard.writeText', { text });
    else await navigator.clipboard.writeText(text);
  }

  // Stays at the end while it writes, unless the person scrolled away (scroll.mjs).
  const scrolling = createScroll({ el: thread, column, active: () => visible && ui.screen === 'session', question: () => views.asks?.front?.el ?? null, below: (on) => { rest.hidden = !on; } });

  // ---------- views ----------
  const views = {};
  const viewCtx = Object.freeze({
    kit, h, t, fmt, store, parts, act, scroll: scrolling, model,
    state,
    place: rect,
    slots: { asks: h('div', { class: 'hs-code-slot-asks' }), top },
    page: Object.freeze({
      openSession, goStart, newSession, addProject, pickProject, openSide, closeSide, fail, say, errorText, startOwn, other,
      /** Puts text (and a pointed part) into the composer; the person sends it. */
      compose: (what) => { views.composer.compose(what); },
      /** Opens a menu of the composer: project | model | mode | add | when | slash. */
      openMenu: (name) => { views.composer.open(name); },
      /** Opens and shows request `n` in the conversation. */
      reveal: (n) => { link.flush(); void views.talk.reveal(n); },
      /** The way back: the history opens at request `n` and shows what going back would do. */
      goBack: (n) => { openSide('history', { request: n }); views.side.back(n); },
      /** The sheet "Abilities": skills | servers | rules | project | running | memory | settings. */
      openAbilities: (part) => { abilities.open(part); },
      /** The search in all conversations, with these words in its field. */
      openSearch: (text) => { search.open(text); },
      /** The header's button for preview | changes | checks, where something can arrive; or null. */
      spot: (name) => tabButtons.get(name)?.el ?? null,
      narrow: () => ui.narrow,
      /** Puts a text on the Mac's clipboard; rejects when that did not work. */
      copy: copyText,
      /** Draws again, for something that only a view knows. */
      redraw: () => link.note({ key: 'ui' }),
      /** Another page of Capiz. */
      leave: (to, options) => { void ctx.router.go(to, options); },
    }),
  });
  views.asks = asks.create(viewCtx);
  viewCtx.slots.asks.append(views.asks.el);
  views.start = start.create(viewCtx);
  views.talk = talk.create(viewCtx);
  views.composer = composer.create(viewCtx);
  followSpeed(engine, views.composer.el.querySelector('.hs-code-comp-status'));
  views.side = side.create(viewCtx);
  const abilities = createAbilities(viewCtx);
  const search = createSearch(viewCtx);
  const waiting = parts.waiting(t('loading'));
  const failed = h('div', { class: 'hs-code-middle' });
  column.append(waiting, failed, views.start.el, views.talk.el);
  dock.append(views.start.foot, views.composer.el);
  const over = createOver(viewCtx, {
    back: () => uncover(),
    toAsk: () => uncover(() => views.asks.front?.heading),
    toOther: (id) => { closeSide(); void openSession(id); },
    toEnd: () => uncover(),
  });
  panelIn.append(over.el, views.side.el);

  // ---------- drawing ----------
  function decide() {
    ui.setup = state.phase === 'ready' ? model.setupOf(state) : null;
    if (ui.project && !state.projects.some((entry) => entry.id === ui.project)) ui.project = null;
    if (state.phase === 'failed') ui.screen = 'failed';
    else if (state.phase === 'waiting') ui.screen = 'waiting';
    else {
      if (wanted === 'session' && !state.open) wanted = 'start';     // the conversation was deleted
      ui.screen = wanted;
    }
  }

  let shownSession = null;
  function draw(change) {
    const before = ui.screen;
    const settle = scrolling.redraw();
    decide();
    if (before !== ui.screen) change.keys.add('ui');
    const inSession = ui.screen === 'session';
    app.dataset.screen = ui.screen;
    waiting.hidden = ui.screen !== 'waiting';
    failed.hidden = ui.screen !== 'failed';
    if (ui.screen === 'failed') failed.replaceChildren(parts.failed(errorText(state.error), () => { void link.start(); }));
    views.start.el.hidden = ui.screen !== 'start';
    views.start.foot.hidden = ui.screen !== 'start' || Boolean(ui.setup);
    views.talk.el.hidden = top.hidden = !inSession;
    dock.hidden = !(inSession || (ui.screen === 'start' && !ui.setup));
    if (change.has('ui', 'open', 'sessions', 'projects', 'session')) drawHead();
    if (change.has('ui', 'open', 'items', 'session')) drawCounts();
    if (change.has('ui', 'open', 'sessions', 'asks')) { drawElsewhere(); drawBadge(); }
    if (change.has('ui', 'open', 'sessions', 'projects')) drawSidebar();
    // Chosen, but its content is still on the way: the side view waits, so that it never says "nothing here" too early.
    const loading = inSession && state.open.loading;
    panelIn.setAttribute('aria-busy', String(loading));
    if (inSession && !loading && change.has('ui', 'open', 'session')) offerSide();
    if (change.has('ui', 'open')) drawPanel();
    if (change.has('ui', 'open', 'sessions', 'asks', 'items', 'session')) drawOver();
    if (ui.screen === 'start') call('start', change);
    if (inSession) { call('talk', change); call('asks', change); }
    if (!dock.hidden) call('composer', change);
    if (inSession && !loading && ui.side.open) call('side', change);
    else if (!inSession || !ui.side.open) views.side?.hide();            // nothing is drawn in a closed panel
    if (inSession && state.open?.id !== shownSession) { shownSession = state.open?.id ?? null; scrolling.home(); }
    else if (inSession) settle();
    if (!inSession) { shownSession = null; scrolling.look(); }
    abilities.update(change);
    rect.again();
  }
  function call(name, change) {
    try { views[name].update(state, change); } catch (error) { errors.push(`${name}.update`); console.warn(`Capiz Code: ${name} could not be drawn`, error); }
  }

  function drawHead() {
    const session = ui.screen === 'session' ? state.open?.session : null;
    title.textContent = session ? kit.cleanText(session.name, 120) || t('nameless') : t('pageName');
    tools.hidden = !session;                         // the start page has a search and "Abilities" of its own
  }
  let countedIn = null;
  /** The numbers on the header's buttons. In the conversation on show a number counts up, and its button shows that something came in. */
  function drawCounts() {
    const { open } = state;
    const same = Boolean(open) && countedIn === open.id && !open.loading;
    countedIn = open && !open.loading ? open.id : null;
    const request = open ? model.lastRequest(open.items) : 0;
    const last = open ? model.resultOf(open.items, request) : null;                           // none while it works
    const result = last?.gone ? null : last;                                                  // or when it was set back
    const files = result?.files ?? (last ? 0 : writtenSoFar(open?.items, request).length);
    const look = model.countChecks(result?.checks).look;
    const mark = (id, value, label) => {
      const entry = tabButtons.get(id);
      const was = entry.value;
      if (value === was) return;
      entry.value = value;
      entry.count.hidden = !value;
      entry.el.setAttribute('aria-label', value ? label : entry.label);
      const write = (n) => { entry.count.textContent = n ? fmt.num(n) : ''; };
      if (!same || value < was) { parts.countUp(entry.count, value, value, write); return; }
      write(was || 1);                                   // no empty badge before the first picture
      parts.countUp(entry.count, was || 1, value, write);
      // A dot that is on its way makes a ring when it arrives (talk-work.mjs, talk-end.mjs).
      if (result && !app.querySelector('.hs-code-flow')) parts.pulse(entry.el, { tone: id === 'checks' ? 'signal' : 'ok' });
    };
    mark('changes', files, t('headChangesCount', { count: files }));
    mark('checks', look, t('headChecksLook', { count: look }));
    tabButtons.get('checks').count.classList.toggle('is-warn', look > 0);
  }
  /** Questions in other conversations: { text, id } of the first one, or null. */
  function waitingElsewhere() {
    const others = ui.screen === 'session' ? state.sessions.filter((entry) => entry.asks > 0 && entry.id !== state.open?.id) : [];
    if (!others.length) return null;
    return { id: others[0].id, text: others.length === 1 ? t('elsewhereWaiting', { name: kit.cleanText(others[0].name, 48) || t('nameless') }) : t('elsewhereMore', { count: others.length }) };
  }
  function drawElsewhere() {
    const other = waitingElsewhere();
    elsewhere.hidden = !other;
    elsewhere.replaceChildren(...(other ? [icon('code:hand', { size: 14 }), h('span', { text: other.text }), kit.button({ label: t('elsewhereOpen'), kind: 'plain', size: 'small', onClick: () => openSession(other.id) }).el] : []));
  }
  const isOver = () => ui.screen === 'session' && ui.side.open && ui.narrow;
  function drawOver() {
    over.update({ over: isOver(), ready: ui.screen === 'session' && Boolean(state.open) && !state.open.loading, others: waitingElsewhere() });
  }
  function drawBadge() {
    const { asks: count, unread } = model.badgeOf(state);
    ctx.badge.set(count ? { count, tone: 'accent', label: t('badgeWaiting', { count }) } : unread ? { dot: true, tone: 'accent', label: t('badgeDone') } : null);
  }

  /** The projects in Capiz's own sidebar, as long as this page is open. */
  function drawSidebar() {
    if (state.phase !== 'ready') return;
    const session = ui.screen === 'session' ? state.open.id : null;
    ctx.sidebar.set({
      projects: [...state.projects].sort((a, b) => b.updated - a.updated), sessions: state.sessions,
      current: session ? { session } : { project: ui.project },
      onNew: () => { goStart(); void addProject().then((project) => { if (project) views.composer.focus(); }); },
      onSession: (id) => { void openSession(id); },
      onProject: (id) => { goStart({ project: id }); views.composer.focus(); },
      menu: menuOf,
    });
  }

  // ---------- side panel and its divider ----------
  const limit = () => Math.max(PANEL.min, Math.min(PANEL.max, main.clientWidth - PANEL.talk));
  const widthNow = () => Math.min(limit(), Math.max(PANEL.min, Number(widths[ui.side.tab]) || PANEL[ui.side.tab]));
  function drawPanel() {
    const open = ui.screen === 'session' && ui.side.open;
    app.classList.toggle('is-open', open);
    app.classList.toggle('is-over', isOver());
    talkColumn.inert = isOver();
    panel.inert = !open;
    const width = widthNow();
    app.style.setProperty('--panel', `${width}px`);
    grip.setAttribute('aria-valuenow', String(width));
    grip.setAttribute('aria-valuemax', String(limit()));
    for (const [id, entry] of tabButtons) entry.el.setAttribute('aria-pressed', String(open && ui.side.tab === id));
    for (const [id, entry] of tabButtons) entry.el.classList.toggle('is-selected', open && ui.side.tab === id);
    copiesButton.setAttribute('aria-pressed', String(open && ui.side.tab === 'history'));
    const label = t(open ? 'headPanelHide' : 'headPanelShow');
    panelButton.setAttribute('aria-label', label);
    panelButton.setAttribute('aria-expanded', String(open));
    panelButton.title = label;
  }
  function setWidth(value) {
    widths[ui.side.tab] = Math.round(Math.min(limit(), Math.max(PANEL.min, value)));
    drawPanel();
    rect.again();
  }
  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const from = event.clientX;
    const width = widthNow();
    grip.setPointerCapture(event.pointerId);
    app.classList.add('is-dragging');
    rect.moving(true);
    const move = (next) => setWidth(width + from - next.clientX);
    const end = () => {
      grip.removeEventListener('pointermove', move);
      app.classList.remove('is-dragging');
      rect.moving(false);
      rememberSide();
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end, { once: true });
    grip.addEventListener('pointercancel', end, { once: true });
  });
  grip.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: 24, ArrowRight: -24 }[event.key];
    if (!step) return;
    event.preventDefault();
    setWidth(widthNow() + step);
    rememberSide();
  });
  grip.addEventListener('dblclick', () => { delete widths[ui.side.tab]; drawPanel(); rect.again(); rememberSide(); });
  const sized = new ResizeObserver(() => {
    const narrow = main.clientWidth > 0 && main.clientWidth < NARROW;
    if (narrow !== ui.narrow) { ui.narrow = narrow; link.note({ key: 'ui' }); }
    if (visible) drawPanel();
  });
  sized.observe(main);
  // Escape closes the panel when it lies over the conversation, from anywhere on the page. A menu, a sheet, Capiz's drawer or
  // pointing at a part of the preview comes first: one key press, one thing.
  let above = false;
  const beforeEscape = (event) => { if (event.key === 'Escape') above = document.documentElement.classList.contains('hs-drawer-open') || Boolean(document.querySelector('.hs-k-pop, .hs-k-pal-layer, .hs-k-sheet-layer > *')); };
  function onEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || above || !isOver()) return;
    event.preventDefault();
    if (!views.side.escape()) closeByHand();
  }
  /** Command and F is the shell's key for "the search field of this page". Here that is all conversations, unless the projects show a field of their own. */
  function onFind(event) {
    if (event.key.toLowerCase() !== 'f' || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !state.sessions.length) return;
    if (document.querySelector('.hs-k-pop, .hs-k-pal-layer, .hs-k-sheet-layer > *') || app.querySelector('.hs-k-search-input')?.offsetParent) return;
    event.preventDefault();
    search.open();
  }

  // ---------- coming and going ----------
  /** Behind a hidden page Capiz tells nothing about the open conversation. An answer on the side would be lost, so it is waited for. */
  function stopWatching() {
    const { open } = state;
    if (!open || (open.aside && !open.aside.done)) return;
    // Kept as it is: another one that was asked for meanwhile, and one that was not even back yet.
    if (!left?.from && (left?.id ?? open.id) === open.id) left = { id: open.id, from: open.items[0]?.id, aside: open.aside };
    act.watch({ session: null }).catch(() => {});
  }
  /** Shown again: the conversation comes back as it was left. Until it is there the last picture stays. */
  async function comeBack({ id, from = null, aside = null }) {
    try { await act.watch({ session: id }); } catch (error) {
      if (wanted === 'session' && !state.open) { fail(error); goStart(); }
      return;
    }
    const here = () => (state.open?.id === id ? state.open : null);
    if (here() && aside && !here().aside) here().aside = aside;
    // As far back as the person had read.
    while (from && here()?.older && !here().find(from)) await act.items({ session: id, before: here().items[0].id, limit: 200 });
    if (visible) left = null;
  }
  function appear() {
    if (!visible || drawing) return;
    drawing = true;
    link.note({ all: true });
    link.flush();
    requestAnimationFrame(() => app.classList.remove('is-still'));
  }

  // ---------- the shell's side ----------
  // The conversation that was open last comes back, unless somebody asked for another one meanwhile.
  let ready = Promise.all([store.get('open', null).catch(() => null), link.start()]).then(([id]) => {
    link.note({ all: true });
    if (id && wanted === 'start' && state.sessions.some((entry) => entry.id === id)) return openSession(id, { focus: false });
    return undefined;
  });

  return {
    /** Settles when what was asked for last is there. */
    get ready() { return ready; },
    show({ params = {}, again = false } = {}) {
      const asked = params?.session ? String(params.session) : null;
      // "Code" in the sidebar while Code is already open: all projects. Not for the second half of a double click.
      if (visible && !asked && again && performance.now() - since > 700) goStart();
      let back = null;
      if (!visible) {
        visible = true;
        since = performance.now();
        if (left && (!asked || asked === left.id)) back = left; else left = null;
        app.classList.toggle('is-still', first);
        first = false;
        parts.motion(true);
        for (const view of Object.values(views)) view.show?.();
        rect.show();
        document.addEventListener('keydown', beforeEscape, true);
        document.addEventListener('keydown', onEscape);
        document.addEventListener('keydown', onFind, true);
        if (back) {
          ready = comeBack(back).catch(() => {}).finally(appear);
          setTimeout(appear, STAY);
        } else appear();
      }
      if (asked) ready = back ? ready.then(() => openSession(asked)) : openSession(asked);
    },
    hide() {
      if (!visible) return;
      visible = false;
      drawing = false;
      stopWatching();
      rect.hide();
      document.removeEventListener('keydown', beforeEscape, true);
      document.removeEventListener('keydown', onEscape);
      document.removeEventListener('keydown', onFind, true);
      parts.motion(false);
      for (const view of Object.values(views)) view.hide?.();
    },
    async refresh() { await link.start(); link.note({ all: true }); },
    unmount() {
      this.hide();
      macOff();
      link.stop();
      scrolling.stop();
      sized.disconnect();
      app.remove();
    },
    debugState: () => ({ screen: ui.screen, setup: ui.setup?.step ?? null, session: state.open?.id ?? null, side: { ...ui.side }, preview: rect.visible, errors: errors.slice(-20) }),
    // For the demo and the tests: the same things the views have.
    inner: { state, act, views, go: viewCtx.page, link },
  };
}
