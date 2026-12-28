// Capiz › Code: the composer (VIEWS.md). One card: where it works and with which model, what stands in the way,
// what goes along (plan first, until it is done, on the side, a pointed part, files, pictures), the field, and one row of
// buttons. What is written belongs to its conversation (a "box"); the words also survive a restart.
//   composer-logic.mjs decides (no DOM) · composer-menus.mjs has the menus · composer-slash.mjs the list behind "/".

import { createMenus, MODE_ICONS, WHEN_ICONS, LIMITS_OF_USE } from './composer-menus.mjs';
import { createSlash } from './composer-slash.mjs';
import * as logic from './composer-logic.mjs';
import { createTrust } from './start-trust.mjs';
import { macModels } from '../../mac-models.mjs';

const START = 'start';                     // the box of the start page, before there is a conversation
const SAVE_MS = 500;
const RELEVANT = ['omp', 'omlx', 'key', 'prefs', 'projects', 'sessions', 'session', 'asks', 'preview', 'point', 'open', 'live', 'commands', 'ui', 'draft'];
let numbers = 0;

export function create(ctx) {
  const { h, t, kit, fmt, store, parts, act, page, model } = ctx;
  let state = ctx.state;

  // ---------- what is written, by conversation ----------
  const boxes = new Map();
  const newBox = (key) => ({
    key, text: '', loaded: false, files: [], pictures: [], point: null, side: false, goal: false, limit: 'none', plan: false, when: 'now',
    placed: '', trouble: null, hidden: new Set(), sending: false, warmed: false, tasks: new Set(), wish: {},
  });
  let box = newBox(START);
  boxes.set(START, box);
  let carried = null;                      // the start page's box while its conversation is being made
  let saving = 0;
  let seenPoint = null;
  let pointing = false;                    // "Point at a part" was pressed before the preview was open

  const draftKey = (key) => `composer.draft.${key}`;
  function save(one = box) {
    clearTimeout(saving);
    saving = 0;
    const text = one.text.trim() ? one.text : '';
    (text ? store.set(draftKey(one.key), text) : store.remove(draftKey(one.key))).catch(() => {});
  }
  const saveSoon = () => { clearTimeout(saving); saving = setTimeout(save, SAVE_MS); };
  function load(one) {
    if (one.loaded) return;
    one.loaded = true;
    store.get(draftKey(one.key), '').then((text) => {
      if (typeof text !== 'string' || !text || one.text) return;
      one.text = text;
      if (one === box) { field.value = text; grow(); draw(); }
    }).catch(() => {});
  }
  function switchTo(key) {
    if (box.key === key) return;
    if (saving) save();
    menus.close();
    slash.close();
    pointing = false;
    if (carried && key !== START) adopt(key);
    if (!boxes.has(key)) boxes.set(key, newBox(key));
    box = boxes.get(key);
    load(box);
    field.value = box.text;
    grow();
  }
  /** The first message was written on the start page: its box moves into the new conversation. */
  function adopt(key) {
    if (!carried) return;
    boxes.delete(carried.key);
    store.remove(draftKey(carried.key)).catch(() => {});
    if (!boxes.has(START)) boxes.set(START, { ...newBox(START), loaded: true });
    carried.key = key;
    carried.loaded = true;
    boxes.set(key, carried);
    carried = null;
  }

  /** Capiz's own oMLX is not running. Asking it would start it, and a look at the menu is no reason for that. */
  const rests = () => logic.isResting(macModels.get());
  const listed = () => logic.modelsListed(state.omlx.models, macModels.get());

  // ---------- facts: everything that is drawn or decided from ----------
  function facts() {
    const open = state.ui?.screen === 'session' ? state.open : null;
    const session = open?.session || null;
    const project = state.projects.find((entry) => entry.id === (session ? session.project : state.ui?.project)) || null;
    const wanted = box.wish.model ?? (session?.model || state.prefs.model || '');
    const models = listed();
    const phase = session?.phase || 'asleep';
    const busy = model.isBusy(phase);
    return {
      open, session, project, projects: state.projects, models, wanted, engine: page.other(), phase, busy, idle: phase === 'idle' || phase === 'asleep', waiting: phase === 'waiting',
      model: models.find((entry) => entry.id === wanted) || null,
      thinking: box.wish.thinking ?? ((session ? session.thinking : state.prefs.thinking) || 'auto'),
      mode: box.wish.mode ?? ((session ? session.mode : state.prefs.mode) || 'ask-commands'),
      cloud: session?.cloud ? fmt.modelName(model.cloudOf(kit.cleanText(session.cloud, 160)).model) : '', onlyMac: Boolean(state.prefs.onlyMac),
      context: open?.live?.context || null, tidying: Boolean(open?.live?.tidying),
      plan: box.wish.plan ?? (session ? Boolean(open.live?.plan?.on) : box.plan),
      when: box.when, limit: box.limit, steering: logic.lane(phase) === 'steer',
      other: session ? logic.otherAtWork(state.sessions, session.project, session.id) : project ? logic.otherAtWork(state.sessions, project.id, '') : null,
    };
  }
  const wall = (now) => logic.obstacle({
    other: Boolean(now.engine),
    setup: state.ui?.setup, omp: state.omp, omlx: state.omlx, project: now.project, session: now.session, model: now.model, wanted: now.wanted,
    pictures: box.pictures.length, busy: now.other, percent: now.idle ? now.context?.percent || 0 : 0, tidying: now.idle && now.tidying,
  });
  const next = (now = facts(), block = wall(now)) => logic.decide({
    phase: now.phase, text: box.goal ? logic.messageText(field.value, box.files, t('composerFiles')) : field.value, pictures: box.pictures.length, files: box.files.length, point: Boolean(box.point), side: box.side, goal: box.goal, when: box.when, blocked: Boolean(block?.stops),
  });

  // ---------- the card ----------
  const projectPick = parts.pick({ glyph: 'folder', strong: true, menu: true, onClick: () => openMenu('project') });
  const modelPick = parts.pick({ glyph: 'code:chip', menu: true, onClick: () => openMenu('model') });
  const macSign = h('span', { class: 'hs-code-comp-mac', title: t('composerOnlyMacNote'), hidden: true }, kit.icon('lock', { size: 12 }), h('span', { text: t('composerOnlyMac') }));
  const status = parts.status({});
  const top = h('div', { class: 'hs-code-comp-top' }, h('span', { class: 'hs-code-comp-in', text: t('composerIn') }), projectPick.el, h('span', { class: 'hs-code-comp-dot', attrs: { 'aria-hidden': 'true' }, text: '·' }), modelPick.el, macSign,
    h('span', { class: 'hs-code-grow' }), h('span', { class: 'hs-code-comp-status', role: 'status' }, status.el));
  const strip = h('div', { class: 'hs-code-comp-strip', hidden: true });
  const chips = h('div', { class: 'hs-code-comp-chips', role: 'group', aria: { label: t('composerAdded') }, hidden: true });
  const field = h('textarea', { class: 'hs-code-comp-field', aria: { label: t('composerField') }, attrs: { rows: 2, autocomplete: 'off' } });
  const addButton = parts.round({ glyph: 'plus', label: t('composerAdd'), onClick: () => openMenu('add') });
  addButton.setAttribute('aria-haspopup', 'dialog');
  addButton.setAttribute('aria-expanded', 'false');
  const slashButton = parts.round({ glyph: 'slash', label: t('composerSlash'), onClick: () => (slash.open ? slash.close() : openMenu('slash')) });
  slashButton.setAttribute('aria-haspopup', 'listbox');
  slashButton.setAttribute('aria-expanded', 'false');
  const modePick = parts.pick({ menu: true, onClick: () => openMenu('mode') });
  modePick.el.classList.add('hs-code-comp-mode');
  const planPick = parts.pick({ glyph: 'code:checklist', label: t('composerPlan'), title: t('composerPlan'), pressed: false, onClick: () => setPlan(!facts().plan) });
  const pointPick = parts.pick({ glyph: 'code:point', label: t('composerPoint'), title: t('composerPointTip'), pressed: false, onClick: () => setPoint(!state.preview.point) });
  for (const pick of [planPick, pointPick]) pick.el.classList.add('hs-code-comp-short');
  const whenPick = parts.pick({ menu: true, onClick: () => openMenu('when') });
  whenPick.el.classList.add('hs-code-comp-when');
  const stopButton = h('button', { class: 'hs-code-comp-stop', title: t('composerStop'), aria: { label: t('composerStop') }, on: { click: () => void stop() } }, kit.icon('stop', { size: 14 }), h('span', { text: t('composerStop') }));
  const sendButton = h('button', { class: 'hs-code-comp-send', on: { click: () => void submit() } });
  const row = h('div', { class: 'hs-code-comp-row' }, addButton, slashButton, modePick.el, planPick.el, pointPick.el, h('span', { class: 'hs-code-grow' }), whenPick.el, stopButton, sendButton);
  const el = h('div', { class: 'hs-code-comp', role: 'group', aria: { label: t('composerField') }, dataset: { hsDrop: 'code' } }, top, strip, chips, field, row);
  const trust = createTrust(ctx, { after: () => field.focus({ preventScroll: true }) });          // what the folder brings along is asked right above the card, on the start page too
  const outer = h('div', { class: 'hs-code-comp-outer' }, trust.el, el);

  const menus = createMenus(ctx, {
    card: el, facts,
    does: {
      project: (id) => void chooseProject(id), folder: () => void chooseFolder(), fresh: (id) => void page.newSession(id),
      model: (entry) => void setModel(entry), thinking: (level) => void setThinking(level), look: () => act.omlxFind({}), rests, tidy: () => void tidy(),
      mode: (id) => void setMode(id), when(id) { box.when = id; draw(); field.focus(); }, limit(id) { box.limit = id; draw(); field.focus(); },
      file: () => void addFiles(), point: (on) => setPoint(on),
    },
  });
  const slash = createSlash(ctx, {
    field, host: el, take: takeCommand,
    facts() { const now = facts(); return { session: now.session?.id || null, busy: now.busy }; },
    changed(open) { slashButton.setAttribute('aria-expanded', String(open)); },
  });

  let lone = false;                        // the "/" in the field came from the button: Escape takes it out again
  let sendAfterChoice = false;             // Return was pressed before a project was chosen
  function openMenu(name, { asking = false } = {}) {
    slash.close();
    if (name === 'slash') {
      menus.close();
      field.focus({ preventScroll: true });
      if (!field.value) { field.value = '/'; box.text = '/'; lone = true; slash.show(); } else slash.show({ button: true });
      draw();
      return;
    }
    sendAfterChoice = asking;
    const button = { project: projectPick.el, model: modelPick.el, mode: modePick.el, when: whenPick.el, add: addButton, limit: chips.querySelector('.hs-code-pick') }[name];
    if (button) menus[name](button, { asking });
  }

  // ---------- the field ----------
  /** As high as its text, up to the limit in composer.css. */
  function grow() {
    if (!el.isConnected || !el.clientWidth) return;
    // The card keeps its height while the field is measured, or the conversation above would jump.
    el.style.setProperty('--comp-card', `${el.getBoundingClientRect().height}px`);
    field.style.setProperty('--comp-text', '0px');
    const height = field.value.length > 6000 ? 400 : field.scrollHeight;
    field.style.setProperty('--comp-text', `${height}px`);
    el.style.removeProperty('--comp-card');
  }
  /** The conversation stays at its end when the composer gets higher or lower. */
  const resized = new ResizeObserver(() => { ctx.scroll.follow(); });

  field.addEventListener('input', (event) => {
    box.text = field.value;
    box.trouble = null;
    lone = false;
    saveSoon();
    grow();
    warm(event);
    if (!event.isComposing) slash.typed();
    draw();
  });
  field.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;                 // Return ends a Japanese or Chinese word
    if (slash.key(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && lone && field.value === '/') { field.value = ''; box.text = ''; draw(); }
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    void submit();
  });
  field.addEventListener('paste', (event) => {
    const data = event.clipboardData;
    const pictures = [...(data?.files || [])].filter((file) => file.type.startsWith('image/'));
    if (!pictures.length || data.getData('text/plain').trim()) return;      // text with a picture of itself: the text counts
    event.preventDefault();
    void addPictures(pictures);
  });
  // Dropped on the card: Capiz sends files with their place on this Mac (or text) with hs:drop, see sidepanel.js.
  el.addEventListener('hs:drop', (event) => takeDrop(event.detail || {}));
  // Where files come from the page itself they have no place, so only pictures can go along.
  el.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files || [])];
    if (!files.length) return;
    event.preventDefault();
    const pictures = files.filter((file) => file.type.startsWith('image/'));
    if (pictures.length) takeDrop({ pictures });
    if (pictures.length < files.length) tell('composerDropPlace');
  });
  el.addEventListener('mousedown', (event) => {
    if (event.target !== el && event.target !== row && event.target !== top) return;
    event.preventDefault();
    field.focus({ preventScroll: true });
  });

  /** oh-my-pi starts with the first letter, so that it is ready when the request goes out (plan, section 2.3). */
  function warm(event) {
    const now = facts();
    if (!event.isTrusted || !now.session || now.phase !== 'asleep' || box.warmed || wall(now)?.stops) return;
    box.warmed = true;
    act.sessionWarm({ session: now.session.id }).catch(() => {});           // what is wrong shows as the session's own state
  }

  // ---------- sending ----------
  /** A refused command: its friendly text stands in the composer until something is typed or done. */
  function refuse(one, error, again = null) {
    const told = page.errorText(error);
    one.trouble = { ...told, action: logic.helpFor(told.code), again, tone: 'warn' };
    if (one === box) draw(); else page.fail(error);
    return false;
  }
  /** Something was sent while a question is open: that is no answer to it. Said once for each question. */
  function remind(one) {
    const ask = one === box && state.open?.id === one.key ? state.open.asks[0] : null;
    if (!ask || one.reminded === ask.id) return;
    one.reminded = ask.id;
    tell('composerStillAsks');
    one.trouble.ask = ask.id;
  }
  const tell = (key, params) => { box.trouble = { code: key, text: t(key, params), action: '', tone: 'info' }; draw(); };

  /** A setting on its way (mode, model, plan). Sending waits for it, and does not go out when it was refused. */
  function task(one, wish, work) {
    Object.assign(one.wish, wish);
    const run = work().then(() => true, (error) => refuse(one, error)).then((ok) => {
      for (const [name, value] of Object.entries(wish)) if (one.wish[name] === value) delete one.wish[name];
      one.tasks.delete(run);
      if (one === box) draw();
      return ok;
    });
    one.tasks.add(run);
    draw();
    return run;
  }

  async function submit() {
    if (box.sending || asking) return;
    slash.close();
    if (!await useTyped() || box.sending) return;
    const now = facts();
    const block = wall(now);
    const what = next(now, block);
    if (what.kind === 'none') { field.focus(); return; }
    if (what.kind === 'hold') { if (what.why !== 'blocked' && !block?.stops) tell(`composerHold_${what.why}`); return; }
    if (!now.session && !now.project) {
      if (state.projects.length) openMenu('project', { asking: true }); else { sendAfterChoice = true; void chooseFolder(); }
      return;
    }
    await dispatch(box, now, what);
  }

  // ---------- commands typed out by hand (plan of the abilities, section 5) ----------
  const put = (value) => { field.value = value; box.text = value; saveSoon(); grow(); field.focus({ preventScroll: true }); field.setSelectionRange(value.length, value.length); };
  let asking = false;                      // the question before a risky command is open

  /** Capiz does what it can do itself, asks before what is risky, and says why something can't go out. False: there is nothing left to send. */
  async function useTyped() {
    const typed = box.side || box.goal ? null : logic.typedCommand(field.value);
    if (!typed) return true;
    const { session, busy } = facts();
    const { kind, entry, rest } = typed;
    const hold = (why) => { tell(`composerHold_${why}`); return false; };
    if (kind === 'only') {
      const known = session && slash.about(session.id, typed.name);
      if (known && known.from !== 'omp') return true;                        // the project has a command of this name
      tell(`composerOnly_${typed.only}`, { name: typed.name });
      return false;
    }
    if (!session && !entry?.fresh && kind !== 'plan') return hold('early');
    if (busy && (entry?.idle || kind === 'plan')) return hold('later');
    if (kind === 'ask') return sure(typed);
    if (kind === 'here' && entry.id === 'new') { await startNew(rest); return false; }
    put(kind === 'own' ? rest : '');
    if (kind === 'plan') setPlan(typed.on);
    else if (kind === 'goal') await goalDoes(typed.action);
    else run(entry);
    draw();
    return kind === 'own' && Boolean(rest);
  }
  /** One of Capiz's own commands, chosen in the list or typed. */
  function run({ id, part }) {
    if (part) page.openAbilities(part);
    else if (id === 'plan') setPlan(true);
    else if (id === 'compact') void tidy();
    else if (id === 'new') void startNew(field.value);
    else if (id === 'copy') void copyLast();
    else if (id === 'tree') page.openSide('history');
    else if (id === 'model') openMenu('model');
    else { box.goal = id === 'goal'; box.side = id === 'btw'; if (box.goal && facts().plan) setPlan(false); }
  }
  /** What a risky command does, in plain words, before it goes out. */
  async function sure({ ask, send }) {
    const one = box;
    asking = true;
    const yes = await kit.confirm({
      title: t(`composerAsk_${ask}`), message: t(`composerAskText_${ask}`), bullets: [t(`composerAskFirst_${ask}`), t(`composerAskThen_${ask}`)], confirmLabel: t(`composerAskYes_${ask}`),
    });
    asking = false;
    if (one !== box) return false;
    put(yes ? send : field.value);
    return yes;
  }
  /** A new conversation in the same project. The words behind the command wait there to be sent. */
  async function startNew(words = '') {
    const one = box;
    const { session } = facts();
    if (!session) { put(words); draw(); return; }
    const id = await page.newSession(session.project);                       // says itself when it did not work; the words stay then
    if (!id) return;
    one.text = '';
    if (one === box) field.value = '';
    save(one);
    if (!words) return;
    if (box.key === id) { place({ text: words }); return; }
    boxes.set(id, { ...newBox(id), text: words, loaded: true });
    save(boxes.get(id));
  }
  async function copyLast() {
    const text = state.open.items.findLast((item) => item.kind === 'answer' && !item.gone && item.text?.trim())?.text;
    if (!text) { tell('composerCopyNone'); return; }
    try { await page.copy(text); tell('composerCopied'); } catch { refuse(box, 'not_now'); }
  }
  async function goalDoes(action) {
    const one = box;
    const { id, live } = state.open;
    if (!live.goal) { tell('composerGoalNone'); return; }
    if (action === 'show') { tell(live.goal.state === 'paused' ? 'composerGoalRests' : 'composerGoalNow', { goal: kit.cleanText(live.goal.objective, 300) }); return; }
    try { await act.goalSet({ session: id, action }); } catch (error) { refuse(one, error); }
  }

  async function dispatch(one, now, what) {
    one.sending = true;
    one.trouble = null;
    draw();
    const sent = field.value;
    const out = { text: logic.messageText(sent, one.files, t('composerFiles')), files: [...one.files], pictures: [...one.pictures], point: one.point };
    let session = now.session?.id || null;
    try {
      const ready = await Promise.all([...one.tasks]);
      if (ready.includes(false)) return;
      if (!session) {
        carried = one;
        session = await page.newSession(now.project.id);                     // says itself when it did not work
        if (!session) { carried = null; return; }
        adopt(session);
        if (one.plan && what.kind === 'send') await act.planSet({ session, on: true });
        one.plan = false;
      }
      if (what.kind === 'aside') await act.aside({ session, question: sent.trim() });
      else if (what.kind === 'goal') {
        const budget = LIMITS_OF_USE[one.limit];
        await act.goalSet({ session, action: 'create', objective: out.text, ...(budget ? { budget } : {}) });
      } else {
        await act.send({
          session, text: out.text, when: what.when,
          ...(out.pictures.length ? { images: out.pictures.map(({ mime, base64 }) => ({ mime, base64 })) } : {}), ...(out.point ? { point: out.point } : {}),
        });
      }
      one.text = logic.restAfter(one === box ? field.value : one.text, sent);
      if (one === box) { field.value = one.text; parts.rise(field); }        // the words have gone up into the conversation
      one.placed = '';
      if (what.kind !== 'aside') {
        one.files = one.files.filter((file) => !out.files.includes(file));
        for (const picture of out.pictures) URL.revokeObjectURL(picture.url);
        one.pictures = one.pictures.filter((picture) => !out.pictures.includes(picture));
        if (one.point === out.point) one.point = null;
        one.goal = false;
        one.limit = 'none';
      }
      one.side = false;
      save(one);
      ctx.scroll.toEnd();
      if (what.kind !== 'aside') remind(one);
    } catch (error) {
      refuse(one, error, () => void submit());
    } finally {
      one.sending = false;
      if (one === box) { grow(); draw(); }
    }
  }

  let stopping = false;
  async function stop() {
    const { session } = facts();
    if (!session || stopping) return;
    const one = box;
    stopping = true;
    draw();
    try {
      const { waiting = [] } = await act.stop({ session: session.id }) || {};
      if (waiting.length) takeBack(one, waiting);
    } catch (error) { refuse(one, error); } finally { stopping = false; draw(); }
  }
  /** What was still waiting when the work was stopped goes back in front of what is written now. */
  function takeBack(one, waiting) {
    one.text = logic.joinTexts(waiting.map((entry) => entry.text), one === box ? field.value : one.text);
    for (const { mime, base64 } of waiting.flatMap((entry) => entry.images || [])) keepPicture(one, { mime, base64, size: logic.base64Size(base64) });
    if (one !== box) { save(one); return; }
    field.value = one.text;
    save(one);
    grow();
    field.focus({ preventScroll: true });
    tell('composerBack');
  }

  // ---------- project, model, mode ----------
  async function chooseProject(id) {
    const goOn = sendAfterChoice;
    sendAfterChoice = false;
    const now = facts();
    if (now.session) { if (id !== now.session.project) page.goStart({ project: id }); return; }
    page.pickProject(id);
    await Promise.resolve();                                                 // the state's project is the new one from here on
    if (goOn) void submit(); else field.focus({ preventScroll: true });
  }
  async function chooseFolder() {
    const goOn = sendAfterChoice;
    sendAfterChoice = false;
    const inSession = Boolean(facts().session);
    const project = await page.addProject();
    if (!project) return;
    if (inSession) page.goStart({ project: project.id });
    else if (goOn) void submit();
    else field.focus({ preventScroll: true });
  }
  async function setModel(entry) {
    const one = box;
    const { session, thinking } = facts();
    const level = logic.levelFor(entry, thinking);
    const set = { model: entry.id, ...(level && logic.levelsOf(entry).length ? { thinking: level } : {}) };
    const known = (state.omlx.models || []).some((other) => other.id === state.prefs.model);
    const ok = await task(one, set, async () => {
      if (!session || !known) await act.prefsSet(set);
      if (session) await act.modelSet({ session: session.id, ...set });
    });
    menus.redraw();
    // Another engine loads a model with the first question, and so does Capiz's own that is not running.
    if (ok && !entry.loaded && !entry.loading && !page.other() && !rests()) await loadModel(one, entry.id);
  }
  async function loadModel(one, id) {
    try { await act.omlxLoad({ model: id }); } catch (error) { refuse(one, error, () => void loadModel(one, id)); }
  }
  async function setThinking(level) {
    const { session, wanted } = facts();
    await task(box, { thinking: level }, () => (session ? act.modelSet({ session: session.id, model: wanted, thinking: level }) : act.prefsSet({ thinking: level })));
    menus.redraw();
  }
  const setMode = (mode) => { const { session } = facts(); return task(box, { mode }, () => (session ? act.modeSet({ session: session.id, mode }) : act.prefsSet({ mode }))); };
  async function findModels() {
    const one = box;
    // Capiz's own is started again, also when it gave up; looking for it does not do that.
    try { await (state.omlx.own ? page.startOwn() : act.omlxFind({})); one.trouble = null; if (one === box) draw(); } catch (error) { refuse(one, error, () => void findModels()); }
  }
  async function download(version = 'tested') {
    const one = box;
    try { await act.ompDownload({ version }); } catch (error) { refuse(one, error); }
  }
  async function tidy() {
    const one = box;
    const { session } = facts();
    if (session) { try { await act.compact({ session: session.id }); } catch (error) { refuse(one, error); } }
  }
  function setPlan(on) {
    const { session } = facts();
    if (on) { box.goal = false; box.side = false; }
    field.focus({ preventScroll: true });
    if (!session) { box.plan = on; draw(); return; }
    void task(box, { plan: on }, () => act.planSet({ session: session.id, on }));
  }

  // ---------- "/" ----------
  function takeCommand(entry) {
    const text = field.value;
    if (!entry.own) { put(logic.withCommand(text, entry.name)); if (entry.subs) slash.typed(); draw(); return; }
    put(logic.readSlash(text) ? '' : text);
    run(entry);
    draw();
  }

  // ---------- files, pictures, a pointed part ----------
  async function addFiles() {
    const one = box;
    const { session } = facts();
    if (!session) return;
    try {
      keepFiles(one, (await act.pick({ session: session.id }))?.files);
    } catch (error) { refuse(one, error, () => void addFiles()); return; }
    if (one === box) { draw(); field.focus({ preventScroll: true }); }
  }
  function keepFiles(one, files = []) {
    for (const file of files) if (file?.path && !one.files.some((entry) => entry.path === file.path)) one.files.push(file);
  }
  function takeDrop({ files = [], pictures = [], text = '' }) {
    keepFiles(box, files);
    if (text) {
      field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    draw();
    if (pictures.length) void addPictures(pictures);
    field.focus({ preventScroll: true });
  }
  function keepPicture(one, { mime, base64, size, name = '' }) {
    const problem = logic.pictureProblem(one.pictures, { mime, size });
    if (problem) return problem;
    const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    one.pictures.push({ id: numbers += 1, mime, base64, size: bytes.length, name, url: URL.createObjectURL(new Blob([bytes], { type: mime })) });
    return '';
  }
  async function addPictures(list) {
    const one = box;
    let problem = '';
    for (const file of list) {
      try {
        const early = logic.pictureProblem(one.pictures, { mime: logic.PICTURE_TYPES[0], size: 0 });
        if (early) { problem = early; break; }
        const blob = logic.PICTURE_TYPES.includes(file.type) ? file : await asPng(file);
        const mime = blob.type;
        problem = logic.pictureProblem(one.pictures, { mime, size: blob.size }) || keepPicture(one, { mime, base64: await base64Of(blob), size: blob.size, name: /^image\.\w+$/.test(file.name) ? '' : file.name }) || problem;
      } catch { problem = 'kind'; }
    }
    if (one !== box) return;
    if (problem) tell(`composerPicture_${problem}`); else draw();
  }
  function removePicture(picture) {
    URL.revokeObjectURL(picture.url);
    box.pictures = box.pictures.filter((entry) => entry !== picture);
  }
  /** Pointing happens in the preview: it opens first when it is not there yet. */
  function setPoint(on) {
    const { side } = state.ui;
    pointing = false;
    if (!on) { act.previewSet({ point: false }).catch((error) => refuse(box, error)); return; }
    if (!side.open || side.tab !== 'preview') page.openSide('preview');
    if (state.preview.state === 'open') act.previewSet({ point: true }).catch((error) => refuse(box, error));
    else pointing = true;
  }

  // ---------- drawing ----------
  const drawn = new Map();
  /** Runs `fn` only when `value` is another one than last time: focus and hover stay where they are. */
  function once(name, value, fn) {
    const key = JSON.stringify(value);
    if (drawn.get(name) === key) return;
    drawn.set(name, key);
    fn();
  }

  function draw() {
    const now = facts();
    const block = wall(now);
    const what = next(now, block);
    const has = Boolean(field.value.trim() || box.pictures.length || box.files.length);
    drawTop(now, block);
    trust.update({ project: now.project, session: now.session, busy: now.busy });
    drawStrip(now, block, has);
    drawChips(now);
    drawPlaceholder(now);
    drawRow(now, what, has);
    once('sending', box.sending, () => el.classList.toggle('is-sending', box.sending));
    once('steering', now.steering, () => el.classList.toggle('is-steering', now.steering));
  }

  function drawTop(now, block) {
    const name = now.project ? kit.cleanText(now.project.name, 60) : '';
    once('project', name, () => projectPick.set({ label: name || t('composerProjectNone'), title: name ? t('composerProjectTip', { name }) : '' }));
    const chosen = now.model ? kit.cleanText(now.model.name || now.model.id, 60) : now.wanted && !now.models.length ? (now.engine ? kit.cleanText(fmt.fileModelName(now.wanted), 60) : fmt.modelName(now.wanted)) : '';
    const level = logic.levelsOf(now.model).includes(now.thinking) ? now.thinking : '';
    const thinks = !level ? '' : level === 'off' ? t('composerThinkNone') : t('composerThinkWith', { level: t(`composerThink_${level}`) });
    // A model that is not on this Mac is always named, whatever was chosen.
    once('model', [chosen, thinks, now.cloud], () => modelPick.set(now.cloud ? { label: now.cloud, extra: t('composerCloud'), glyph: 'globe', title: `${kit.cleanText(now.session.cloud, 160)}, ${t('composerCloud')}` }
      : { label: chosen || t('composerModelNone'), extra: thinks, glyph: 'code:chip', title: chosen ? t('composerModelTip', { name: [chosen, thinks].filter(Boolean).join(', ') }) : '' }));
    macSign.hidden = !now.onlyMac || Boolean(now.cloud);                   // the switch counts from the next start on
    const phase = model.statusOf(now.open);
    const told = box.sending && !now.busy ? { tone: 'accent', live: true, text: t('composerSending') }
      : now.idle && now.model?.loading ? { tone: 'accent', live: true, text: t('composerLoading') }
        : now.idle && block?.stops && block.key !== 'composerBlind' ? { tone: 'quiet', live: false, text: t('composerNotYet') } : { tone: phase.tone, live: phase.live, text: t(phase.key) };
    once('status', told, () => { status.set(told); status.el.title = told.text; });
  }

  /** The one line between the head and the field: what was refused, what is missing, or that room gets short. */
  function drawStrip(now, block, has) {
    if (box.trouble?.ask && !state.open?.asks.some((ask) => ask.id === box.trouble.ask)) box.trouble = null;     // it is answered
    const { trouble } = box;
    // The conversation above already tells these two; here they matter once there is something to send.
    const told = block && (block.code === 'folder_gone' || now.phase === 'broken') && !has && now.open?.items.length > 0;
    // The words fit the engine that is used now, also when it was changed after that.
    const known = trouble?.tone === 'warn' && trouble.code !== 'unknown' ? page.errorText(trouble.code) : null;
    const line = (known ? { ...trouble, action: logic.helpFor(trouble.code, Boolean(now.engine)) } : trouble) || (block && !told && !box.hidden.has(block.code || block.key) ? block : null);
    const text = trouble ? known?.text ?? trouble.text : line?.code ? page.errorText(line.code).text : line ? t(line.key === 'composerOther' && !now.other?.name ? 'composerOtherNameless' : line.key, { model: now.model?.name || '', engine: now.engine, size: fmt.num(now.model?.context || 0), least: fmt.num(logic.LEAST), name: kit.cleanText(now.other?.name, 48) }) : '';
    once('strip', [text, line?.tone, line?.action, Boolean(trouble), Boolean(line?.live), line?.stops, now.idle, now.other?.id], () => {
      strip.hidden = !line;
      strip.replaceChildren(...(line ? [lineOf(line, text, now)] : []));
    });
  }
  const small = (label, onClick) => kit.button({ label, kind: 'plain', size: 'small', onClick }).el;
  const cross = (label, onClick) => h('button', { class: 'hs-code-comp-x', title: label, aria: { label }, on: { click: onClick } }, kit.icon('close', { size: 10 }));
  function lineOf(line, text, now) {
    const help = helpOf(line, now);
    const again = line.again && !help ? small(t('tryAgain'), () => { box.trouble = null; draw(); line.again(); }) : null;
    return h('div', { class: ['hs-code-comp-line', `is-${line.tone}`], role: line.tone === 'info' ? 'status' : 'alert' },
      line.live ? kit.spinner({ size: 12 }) : kit.icon(line.tone === 'info' ? 'info' : 'warning', { size: 14 }), h('p', { text }),
      help ? small(help.label, help.run) : again,
      line.stops ? null : cross(t('composerHide'), () => { if (box.trouble) box.trouble = null; else box.hidden.add(line.code || line.key); draw(); field.focus({ preventScroll: true }); }));
  }
  /** What helps against it: the label (section 8 of the plan has most of them) and what it does. */
  function helpOf(line, now) {
    const named = line.code ? page.errorText(line.code).button : '';
    const clear = (run) => () => { box.trouble = null; draw(); run(); };
    switch (line.action) {
      case 'setup': return { label: named || t('composerOmpShow'), run: clear(() => page.goStart()) };
      case 'download': return { label: named || t('composerOmpShow'), run: clear(() => void download()) };
      case 'newest': return { label: named, run: clear(() => void download('latest')) };
      case 'engine': return { label: named || t('composerChooseEngine'), run: clear(() => page.leave('models')) };
      case 'size': return { label: t('composerEngineSize'), run: clear(() => page.leave('models')) };
      case 'find': return { label: named || t('composerLookAgain'), run: clear(() => void findModels()) };
      case 'model': return { label: named || t('composerChooseModel'), run: clear(() => openMenu('model')) };
      case 'load': return { label: named || t('tryAgain'), run: clear(() => { if (now.model) void loadModel(box, now.model.id); }) };
      case 'projects': return { label: named, run: clear(() => page.goStart()) };
      case 'other': return now.other ? { label: named || t('composerOpenIt'), run: clear(() => void page.openSession(now.other.id)) } : null;
      case 'retry': return now.session ? { label: named || t('tryAgain'), run: clear(() => void retry(line.code)) } : null;
      case 'tidy': return now.idle ? { label: t('composerTidy'), run: () => void tidy() } : null;
      case 'again': return line.again ? { label: named || t('tryAgain'), run: clear(line.again) } : null;
      default: return null;
    }
  }
  /** Starts oh-my-pi again. "Continue" also puts the words for it into an empty field; the person sends them. */
  async function retry(code) {
    const one = box;
    const { session } = facts();
    try {
      await act.sessionRetry({ session: session.id });
      if (code !== 'start_failed' && one === box && !field.value.trim()) place({ text: t('composerCarryOn') });
    } catch (error) { refuse(one, error); }
  }
  /** What goes along with the message. */
  function drawChips(now) {
    const list = [];
    if (now.plan) list.push({ id: 'plan', glyph: 'code:checklist', name: t('composerPlan'), note: t(now.mode === 'full-speed' ? 'composerPlanFast' : 'composerPlanNote'), off: now.busy ? '' : t('composerPlanOff'), drop: () => setPlan(false) });
    if (box.goal) list.push({ id: 'goal', glyph: 'code:goal', name: t('composerGoal'), note: t('composerGoalNote'), limit: box.limit, off: t('composerGoalOff'), drop() { box.goal = false; box.limit = 'none'; } });
    if (box.side) list.push({ id: 'side', glyph: 'message', name: t('composerAside'), note: t('composerAsideNote'), off: t('composerAsideOff'), drop() { box.side = false; } });
    const command = /^\/(\S+)\s/.exec(field.value)?.[1];
    const about = command && now.session ? slash.about(now.session.id, command) : null;
    if (about?.about) list.push({ id: 'command', glyph: 'slash', name: kit.cleanText(about.about, 80), note: /[[\]<>|]|^arguments$/.test(about.hint || '') ? '' : kit.cleanText(about.hint, 60) });
    if (box.point) list.push({ id: 'point', glyph: 'code:point', name: pointName(box.point), quoted: true, tip: t('composerPointed'), drop() { box.point = null; } });
    for (const file of box.files) list.push({ id: `file:${file.path}`, glyph: file.image ? 'image' : 'file', name: kit.cleanText(file.name, 80), note: Number.isFinite(file.size) ? fmt.bytes(file.size) : '', tip: file.path, drop() { box.files = box.files.filter((entry) => entry !== file); } });
    box.pictures.forEach((picture, i) => list.push({
      id: `picture:${picture.id}`, thumb: picture.url, name: kit.cleanText(picture.name, 60) || (box.pictures.length > 1 ? `${t('composerPicture')} ${i + 1}` : t('composerPicture')), note: fmt.bytes(picture.size), warn: Boolean(now.model && !now.model.sees), drop() { removePicture(picture); },
    }));
    once('chips', list, () => {
      chips.hidden = !list.length;
      const had = chips.contains(document.activeElement);
      chips.replaceChildren(...list.map((chip) => h('div', { class: ['hs-code-comp-chip', chip.warn && 'is-warn', chip.quoted && 'is-quoted'], title: chip.tip },
        chip.thumb ? h('img', { attrs: { src: chip.thumb, alt: '' } }) : kit.icon(chip.glyph, { size: 13 }), h('b', { text: chip.quoted ? `“${chip.name}”` : chip.name }), chip.note ? h('span', { text: chip.note }) : null,
        chip.limit ? limitPick(chip.limit) : null,
        chip.drop && chip.off !== '' ? cross(chip.off || t('composerTakeOut', { name: chip.name }), () => { chip.drop(); box.trouble = null; draw(); field.focus({ preventScroll: true }); }) : null)));
      if (had) field.focus({ preventScroll: true });
    });
  }
  function limitPick(limit) {
    const name = t(`composerLimit_${limit}`);
    return parts.pick({ label: name, title: t('composerLimitTip', { name }), menu: true, onClick: () => openMenu('limit') }).el;
  }
  const pointName = (point) => kit.cleanText(point.text, 60).trim() || kit.cleanText(point.selector || point.tag, 60);

  function drawPlaceholder(now) {
    const empty = !now.open || (!now.open.loading && !now.open.items.length);
    const key = box.goal ? 'composerPlaceGoal' : box.side || (now.steering && box.when === 'side') ? 'composerPlaceAside' : box.point ? 'composerPlacePoint'
      : now.waiting ? 'composerPlaceAnswer' : now.steering ? 'composerPlaceSteer' : now.phase === 'wrapping' ? 'composerPlaceNext' : empty ? 'composerPlaceNew' : 'composerPlaceChange';
    once('place', key, () => { field.placeholder = t(key); });
  }

  function drawRow(now, what, has) {
    once('mode', now.mode, () => { const name = t(`composerMode_${now.mode}`); modePick.set({ label: name, glyph: MODE_ICONS[now.mode], title: t('composerModeTip', { name }) }); });
    once('plan', now.plan, () => planPick.set({ pressed: now.plan }));
    planPick.el.hidden = now.busy || box.goal || box.side;
    const canPoint = Boolean(now.session) && state.preview.state === 'open';
    once('point', [canPoint, state.preview.point], () => { pointPick.el.hidden = !canPoint; pointPick.set({ pressed: state.preview.point, title: t(state.preview.point ? 'composerPointStop' : 'composerPointTip') }); });
    once('when', [now.steering, box.when, box.side], () => {
      whenPick.el.hidden = !now.steering || box.side;
      const name = t(`composerWhen_${box.when}`);
      whenPick.set({ label: name, glyph: WHEN_ICONS[box.when], title: t('composerWhenTip', { name }) });
    });
    once('stop', [now.phase, stopping], () => {
      const ending = stopping || now.phase === 'stopping';
      stopButton.hidden = !(model.canStop(now.phase) || ending);
      stopButton.disabled = ending;
      const label = t(ending ? 'composerStopping' : 'composerStop');
      stopButton.lastElementChild.textContent = label;
      stopButton.title = label;
      stopButton.setAttribute('aria-label', label);
    });
    const kind = what.kind === 'send' && now.steering ? what.when : what.kind;
    const off = !has || what.why === 'blocked' || box.sending;
    once('send', [kind, off, box.sending], () => {
      const label = t({ aside: 'composerSendAside', goal: 'composerSendGoal', now: 'composerSendNow', after: 'composerSendAfter' }[kind] || 'composerSend');
      sendButton.disabled = off;
      sendButton.title = kind === 'send' ? t('composerSendTip') : label;
      sendButton.setAttribute('aria-label', label);
      sendButton.setAttribute('aria-busy', String(box.sending));
      sendButton.replaceChildren(box.sending ? kit.spinner({ size: 14 }) : kit.icon('send', { size: 16 }));
    });
  }

  // ---------- from outside ----------
  /** Puts something into the field for the person to send: an idea, "Ask to fix it", a text that was taken out of the queue. */
  function place({ text = '', append = false, point = null, images = [], files = [] } = {}) {
    if (text) {
      const value = logic.placeText(field.value, text, { append, earlier: box.placed });
      if (value === text) box.placed = text;
      field.value = value;
      box.text = value;
      box.loaded = true;
      save();
    }
    if (point) box.point = point;
    for (const image of images) keepPicture(box, { ...image, size: logic.base64Size(image.base64 || '') });
    box.files.push(...files);
    box.trouble = null;
    grow();
    draw();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollTop = field.scrollHeight;
  }

  function takeEvents() {
    if (box.key === START) return;
    if (state.point && state.point !== seenPoint) {
      seenPoint = state.point;
      box.point = state.point;
      if (page.narrow() && state.ui.side.open) page.closeSide();
      requestAnimationFrame(() => { if (!menus.open) field.focus({ preventScroll: true }); });
    }
    const draft = state.takeDraft(box.key);  // for this conversation: from oh-my-pi, the request that was set back, or what was never read
    if (draft) place(draft);
    if (pointing && state.preview.state === 'open') { pointing = false; act.previewSet({ point: true }).catch((error) => refuse(box, error)); }
    if (pointing && !state.ui.side.open) pointing = false;
  }
  /** What is kept for a conversation that was deleted goes with it. */
  function forget() {
    for (const [key, one] of boxes) {
      if (key === START || one === box || one === carried || state.sessions.some((entry) => entry.id === key)) continue;
      for (const picture of one.pictures) URL.revokeObjectURL(picture.url);
      boxes.delete(key);
      store.remove(draftKey(key)).catch(() => {});
    }
  }

  return {
    el: outer,
    update(next, change) {
      state = next;
      const key = state.ui.screen === 'session' && state.open ? state.open.id : START;
      const moved = key !== box.key;
      switchTo(key);
      load(box);
      if (!moved && !change.has(...RELEVANT)) return;
      if (facts().phase !== 'asleep') box.warmed = false;
      takeEvents();
      if (change.has('sessions')) forget();
      draw();
      slash.update({ stale: change.has('commands') && !change.all });
      if (menus.open && change.has('omlx', 'prefs', 'projects', 'session', 'live')) menus.redraw({ news: !change.has('prefs', 'projects', 'session', 'live') });
    },
    show() { resized.observe(outer); grow(); },
    hide() { resized.disconnect(); menus.close(); slash.close(); if (saving) save(); },
    focus() { field.focus({ preventScroll: true }); },
    compose: place,
    open(name) { openMenu(name); },
  };
}

// ---------- pictures as the bridge wants them ----------
/** Other kinds (a screenshot can be TIFF, a photo HEIC) become PNG, when the Mac's own web view can read them. */
async function asPng(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
  if (!blob) throw new Error('kind');
  return blob;
}
function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
