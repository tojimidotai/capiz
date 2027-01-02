// Capiz › Chat: the field. What is written here is never lost: it is a draft of its chat at once, it stays when sending fails, and the next
// question can be typed while an answer runs. Above it which model answers, what goes along and what is in the way, below it where the words go.
// Besides { el, draw, hide } it has `focus()`, `put(text, { quote })` and `edit(question, { pages })`, and for a temporary chat that takes over what was
// begun in another one `words`, `take(words, from)` and `tellLeft({ files, text, back })`.
import { createShared, say, show } from './talk-parts.mjs';
import { createTray } from './composer-files.mjs';
import { clipboardOf, createWords, isOwnable, pictureOf, piecesOf, quoteOf, wordsAfter, wordsBelow, wordsOf } from './composer-paste.mjs';
import { createVoice } from './composer-voice.mjs';

/** From here on the model's memory gets a line with words. */
const NEARLY_FULL = 0.8;
/** So long after the last letter somebody is still typing. */
const TYPING = 3000;
const NOTHING = Object.freeze({ text: '', parts: [] });

export function create(parts) {
  const { kit, h, t, fmt, engine, act, go, small, phone, mac, onWay = null } = parts;
  const { state } = engine;
  const shared = createShared(parts);
  const { icon } = shared;

  // ---------- the parts ----------
  // What Capiz can set up itself, and otherwise what is wrong with oMLX. Holding Return must not press the button to which it moved the cursor.
  const setupBox = h('div', { hidden: true, on: { keydown: (event) => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); } } });
  let setup = null;
  let instead = null;                    // somebody with the oMLX app: true, he wants to see Capiz's own; false, back to the app; null, neither
  const toApp = kit.button({ label: t('composerOffBack'), kind: 'plain', size: 'small', className: 'hs-lc-off-back', onClick: () => { instead = false; draw(state, null); } });
  // Somebody got an oMLX of his own meanwhile, or a model for it: this finds it. The card stays while Capiz looks.
  let looking = false;
  const toOwn = kit.button({ label: t('button_omlx_missing'), kind: 'plain', size: 'small', className: 'hs-lc-off-back', onClick: (_event, me) => { void lookAgain(me); } });
  const banner = h('section', { class: 'hs-lc-off', aria: { label: t('composerOffName') }, hidden: true });
  const lines = h('div', { class: 'hs-lc-lines', role: 'status', hidden: true });
  const model = h('button', { class: 'hs-lc-pick hs-lc-model', aria: { haspopup: 'dialog' }, on: { click: () => go('menus', { menu: 'model', at: model }) } });
  const status = h('span', { class: 'hs-lc-status' });
  const place = h('p', { class: 'hs-lc-where' });
  // Another model can only be chosen in Capiz, so the small window has the line about where the words go here.
  const top = h('div', { class: 'hs-lc-comp-top' }, ...(small ? [place] : [model, h('span', { class: 'hs-lc-grow' })]), status);
  const tray = createTray(parts, shared, { changed: () => draw(state, null) });
  let field = h('textarea', { class: 'hs-lc-field', attrs: { rows: '1', spellcheck: 'true', dir: 'auto' }, aria: { label: t('composerField') } });
  const written = createWords();         // what stands in the field, and which of it was pasted
  const voice = createVoice(parts, shared, { field: () => field, changed: typed, trouble: (code) => { trouble = code; draw(state, null); } });
  const plus = h('button', { class: 'hs-lc-round', title: t('composerAdd'), aria: { label: t('composerAdd') }, on: { click: () => { void shared.ask(act.filePick({ chat: state.open.id })); } } }, icon('plus', { size: 14 }));
  const mic = h('button', { class: 'hs-lc-round', title: t('composerSpeakTitle'), aria: { label: t('composerSpeakTitle') }, on: { click: () => voice.listen() } }, icon('mic', { size: 14 }));
  const web = h('button', { class: 'hs-lc-web', role: 'switch', aria: { checked: 'false' }, title: t('composerWebTitle'), on: { click: () => {
    if (shared.other()) { hint = 'composerWebOther'; drawLines(); return; }
    void shared.ask(act.set({ chat: state.open.id, web: !state.open.chat?.web }));
  } } }, icon('globe', { size: 14 }), h('span', { text: t('composerWeb') }), h('i'));
  const stop = h('button', { class: 'hs-lc-stop', title: t('composerStopTitle'), hidden: true, on: { click: () => halt() } }, icon('stop', { size: 12 }), h('span', { text: t('composerStop') }));
  const send = h('button', { class: 'hs-lc-send', title: t('composerSend'), aria: { label: t('composerSend') }, on: { click: () => { void submit(); } } }, icon('send', { size: 16 }));
  // The microphone is the one of the Mac. On the phone its keyboard writes down what somebody says.
  const idle = h('div', { class: 'hs-lc-tools' }, plus, phone ? null : mic, web);
  const row = h('div', { class: 'hs-lc-comp-row' }, idle, voice.row, small ? null : place, h('span', { class: 'hs-lc-grow' }), voice.stop, stop, send);
  const card = h('div', { class: 'hs-lc-comp', role: 'group', aria: { label: t('composerName') }, dataset: { hsDrop: 'local-chat' } }, top, lines, tray.el, onWay?.el ?? null, field, voice.words, row);
  const passing = h('p', { class: 'hs-lc-passing-note', hidden: true }, icon('local-chat:temporary', { size: 14 }), h('span', { text: t('composerTemporary') }));
  const el = h('div', { class: 'hs-lc-comp-box' }, setupBox, banner, card, passing);

  // ---------- what the page keeps about it ----------
  let chat = '';                         // the chat whose text stands in the field
  let editing = null;                    // { id, before }: the question that is being changed, and the words that stood in the field before
  const edits = new Map();               // chat → a question that was being changed when the person went to another chat
  const drafts = new Map();              // chat → the words of its draft. Capiz keeps the text of it, but not what of it was pasted.
  let loose = NOTHING;                   // typed before there was a chat for it
  let sending = false;
  let lastTyped = 0;
  let hint = '';                         // why Return did nothing
  let trouble = '';                      // why speaking did not start
  let failure = null;                    // { code }: why the question could not be sent
  let left = null;                       // { chat, files, text, back }: what was begun stayed in the ordinary chat, and the way back to it

  // ---------- the text ----------
  function fit() {
    // The card keeps its height for a moment, or the conversation above would move for one picture.
    card.style.height = `${card.offsetHeight}px`;
    field.style.height = '0';
    field.style.height = `${field.scrollHeight}px`;
    card.style.height = '';
  }
  function save() {
    if (!chat) { loose = written.now; return; }
    // While a question is changed the draft stays what it was, unless there was none: then the changed words are kept as one.
    const draft = editing?.before.text ? editing.before : written.now;
    drafts.set(chat, draft);
    engine.saveDraft(draft.text);
  }
  /** how: where the new words come from (createWords). */
  function typed(how = {}) { written.change(field.value, { at: field.selectionEnd, ...how }); lastTyped = Date.now(); hint = ''; failure = null; save(); fit(); drawSend(); drawLines(); }
  /**
   * Other words in the field, and each time a new field for them: what undo knows belongs to the field in which it was typed, and that can be a question
   * of another chat, or of one that was erased.
   */
  function setWords(next) {
    const old = field;
    const cursor = document.activeElement === old;
    field = old.cloneNode();
    field.value = next.text;
    listen();
    written.set(next);
    old.replaceWith(field);
    if (cursor) field.focus({ preventScroll: true });
    field.setSelectionRange(next.text.length, next.text.length);
    fit();
  }
  /** At the cursor. partsIn(text): which parts of it nobody typed; without it the text counts as pasted. */
  function insert(text, partsIn) {
    const { selectionStart: start, selectionEnd: to } = field;
    field.setRangeText(text, start, to, 'end');
    typed({ start, partsIn });
    focus();
    field.scrollTop = field.scrollHeight;
  }
  const all = (text) => [[0, text.length]];
  /**
   * What a button puts there, a quote on lines of its own. A quote comes out of a file or a page, and "About …" can hold the name of a file: those are
   * no words of the person.
   */
  function put(text, { quote = false } = {}) {
    if (!text) { focus(); return; }
    const left = field.value.slice(0, field.selectionStart);
    // Only the quote itself: what is typed in front of it, or on the empty lines below, is the person's own.
    const lead = left && !left.endsWith('\n') ? '\n' : '', piece = quoteOf(text);
    if (quote) insert(`${lead}${piece}\n\n`, () => [[lead.length, lead.length + piece.length]]);
    else insert(text, state.open?.files.length ? all : () => []);
  }
  function focus() { if (!field.disabled && field.offsetParent) field.focus({ preventScroll: true }); }

  // ---------- changing a question ----------
  function edit(id, { pages = false } = {}) {
    const question = state.open?.find(id);
    if (!question || question.role !== 'user') return;
    if (editing?.id === id) { focus(); if (pages) tray.askPages(); return; }
    const before = editing ? editing.before : written.now;
    editing = { id, before };
    tray.keep(question.files ?? []);
    setWords(wordsOf(question));
    save();
    draw(state, null);
    focus();
    if (pages) tray.askPages();
  }
  function endEdit(next) {
    editing = null;
    tray.keep(null);
    setWords(next);
    save();
    draw(state, null);
  }

  // ---------- sending ----------
  const busy = () => Boolean(state.open) && state.open.live.phase !== 'idle';
  /** Whether oMLX can take a question now. A question to Capiz's own one can also wait in Capiz: for the set-up, the start, or the model. */
  function answers() {
    const { omlx } = state;
    if (!omlx || shared.coming()) return Boolean(omlx);
    if (noModel()) return false;
    if (shared.other() && !omlx.models.length) return false;
    if (shared.own()) return ['ready', 'loading', 'searching'].includes(omlx.state);
    // While oMLX loads another model the chosen one can answer all the same.
    return omlx.state === 'ready' || (omlx.state === 'loading' && Boolean(omlx.models.find((entry) => entry.id === state.open?.chat?.model)?.loaded));
  }
  const ready = () => state.phase === 'ready' && Boolean(state.open) && !state.open.loading && answers();
  const canSend = () => ready() && !busy() && !sending && !voice.on() && !tray.blocked && !onWay?.busy(state.open.id) && (Boolean(field.value.trim()) || tray.count > 0);
  async function submit() {
    if (!canSend()) {
      if (busy() && field.value.trim()) hint = 'composerLater'; else if (tray.blocked) hint = 'composerBlocked';
      // Something has to be done first, and its button is the next step. What was written stays.
      else if (field.value.trim() && !answers()) (setupBox.hidden ? banner : setupBox).querySelector('.is-primary, .hs-lc-off-back:not([hidden])')?.focus();
      drawLines();
      return;
    }
    const mine = state.open.id;
    // Only what is seen goes out.
    written.change(field.value, { at: field.selectionEnd });
    const { text } = written.now;
    const pasted = piecesOf(written.now);
    const mine_ = piecesOf({ text, parts: written.now.mine ?? [] });
    const files = tray.chosen;
    const change = editing;
    sending = true;
    failure = null;
    drawSend();
    try {
      await act.send({ chat: mine, text, pasted, ...(mine_.length ? { mine: mine_ } : {}), ...(files.length ? { files } : {}), ...(change ? { replace: change.id } : {}) });
      if (chat === mine) {
        // What was typed while it was on its way is the next question.
        if (editing === change && change) endEdit(field.value === text ? change.before : written.now);
        else if (field.value === text) { setWords(NOTHING); save(); }
        else save();
        left = null;
      } else if (change) edits.delete(mine);
    } catch (error) {
      if (chat === mine) failure = { code: shared.known(error) };
      else shared.tell(error);
    }
    sending = false;
    draw(state, null);
  }
  function halt() { if (busy()) void shared.ask(act.stop({ chat: state.open.id })); }

  // ---------- lines above the field: what is in the way, what goes along ----------
  function wanted() {
    const out = [];
    const { open } = state;
    const now = open?.chat;
    if (editing) out.push({ key: 'edit', icon: 'edit', text: t('composerEditing'), button: { label: t('composerEditStop'), run: () => { endEdit(editing.before); focus(); } } });
    for (const [i, file] of (open?.refused ?? []).entries()) out.push({ key: `refused${i}`, tone: 'warn', icon: 'file', text: t('composerRefused', { name: file.name, why: t(`error_${shared.known(file.code)}`) }), close: () => engine.forgetRefused() });
    const known = state.omlx?.models?.find((entry) => entry.id === now?.model);
    // The card says it better, but the small window has none.
    if (shared.coming() && setupBox.hidden && !busy()) out.push({ key: 'coming', icon: 'clock', text: t('composerComing') });
    if (failure) out.push({ key: 'failure', tone: 'warn', icon: 'warning', text: shared.words(failure.code, !now?.model), button: shared.help(failure.code, { chat: open?.id, model: now?.model }), close: () => { failure = null; drawLines(); } });
    else if (now && ['ready', 'loading'].includes(state.omlx?.state) && answers()) {
      // The end of the last answer says the same, with the same button.
      const told = known && !known.loaded && ['not_loaded', 'loading'].includes(open.messages.at(-1)?.error);
      if (!known) {
        // While oMLX does not answer nobody knows which models it has.
        if (state.omlx.state === 'ready' || state.omlx.models?.length) out.push({ key: 'model', tone: 'warn', icon: 'local-chat:chip', text: shared.words('no_model', !now.model), button: shared.help('no_model') });
      // Capiz's own oMLX gets the model by itself, and so does another engine, so only pictures are left to say something about.
      } else if (known.loading && !told && !shared.own() && !shared.other()) out.push({ key: 'model', busy: true, text: t('error_loading') });
      else if (!known.sees && tray.pictures) out.push({ key: 'model', tone: 'warn', icon: 'image', text: t('error_no_eyes'), button: shared.help('no_eyes') });
      else if (!known.loaded && !known.loading && !told && !shared.own() && !shared.other()) out.push({ key: 'model', icon: 'local-chat:chip', text: t('error_not_loaded'), button: shared.help('not_loaded', { model: known.id }) });
    }
    if (trouble) out.push({ key: 'voice', tone: 'warn', icon: 'mic', text: t(`error_${trouble}`), button: shared.help(trouble, { chat: open?.id, language: state.voice?.language }), close: () => { trouble = ''; drawLines(); } });
    if (left) out.push({ key: 'left', icon: 'info', text: t(left.text ? 'composerLeftBoth' : 'composerLeftFiles', { count: left.files }), button: { label: t('composerLeftBack'), run: () => left.back() }, close: () => { left = null; drawLines(); focus(); } });
    // Only where it changes something: without the web nothing of a question leaves the Mac.
    if (now?.web && !shared.other()) {
      const claim = (on) => () => { written.claim(on); save(); drawLines(); focus(); };
      if (piecesOf(written.now).some(isOwnable)) out.push({ key: 'pasted', icon: 'lock', text: t('composerPasted'), button: { label: t('talkOwnText'), run: claim(true) } });
      else if (written.now.mine) out.push({ key: 'mine', icon: 'globe', text: t('composerMine'), button: { label: t('composerMineBack'), run: claim(false) } });
    }
    if (hint) out.push({ key: 'hint', icon: 'info', text: t(hint), close: () => { hint = ''; drawLines(); } });
    const memory = now?.memory;
    if (memory?.max && memory.used / memory.max > NEARLY_FULL) {
      out.push({ key: 'memory', icon: 'info', text: t(open.firstKept ? 'composerFull' : 'composerNearlyFull', { share: fmt.pct(Math.min(1, memory.used / memory.max)) }), button: { label: small ? t('buttonMain') : t('composerFullShow'), run: (event) => go('menus', { menu: 'memory', at: event.currentTarget }) } });
    }
    return out;
  }
  let drawn = '';
  let running = [];
  function drawLines() {
    running = wanted();
    const says = JSON.stringify(running.map((line) => [line.key, line.tone, line.text, line.button?.label, line.busy]));
    if (says === drawn) return;
    drawn = says;
    const row_ = (line, i) => h('div', { class: ['hs-lc-line', line.tone === 'warn' && 'is-warn'] },
      line.busy ? kit.spinner({ size: 12 }) : icon(line.icon, { size: 13 }), h('p', { text: line.text }),
      // The words of a line stay while what stands behind them changes, so its function is looked up in the click.
      line.button ? kit.button({ label: line.button.label, kind: 'plain', size: 'small', onClick: (event) => running[i]?.button?.run(event) }).el : null,
      line.close ? h('button', { class: 'hs-lc-x', title: t('composerDismiss'), aria: { label: t('composerDismiss') }, on: { click: () => running[i]?.close?.() } }, icon('close', { size: 10 })) : null);
    lines.replaceChildren(...running.map(row_));
    show(lines, running.length > 0);
  }

  // ---------- oMLX is not there ----------
  /** oMLX has an answer, but no model, and the card is there to get one. */
  const noModel = () => !setupBox.hidden && (looking || ['missing', 'ready'].includes(state.omlx?.state)) && !state.omlx?.models?.length;
  /** The app does not answer. A job for Capiz's own is shown there by itself, its offer only to somebody who asks. */
  const besideApp = (now, omlx) => now.use !== 'own' && (['off', 'needs-key', 'bad-key'].includes(omlx.state) || (now.use === 'app' && omlx.state === 'missing' && omlx.error === 'omlx_other'));
  /** Whether the card of the set-up (mac-models.mjs) says better than the banner what is missing. */
  function wantsSetup() {
    const now = mac?.get();
    const { omlx } = state;
    if (!now || !omlx || state.phase !== 'ready') return false;
    // Another engine answers. Whoever wants Capiz's own instead finds it on the page Models.
    if (now.use === 'other' || shared.other()) return false;
    if (now.use === 'own') return mac.needs(now);
    if (besideApp(now, omlx)) return instead ?? Boolean(now.job);
    // Whoever has an oMLX that works sees nothing of a job here.
    return omlx.state === 'ready' ? !omlx.models.length && !mac.cannot(now) : omlx.state === 'missing' || (looking && omlx.state === 'searching');
  }
  async function lookAgain(button) {
    looking = true;
    button.set({ busy: true });
    try {
      const { state: now, error, models } = await act.omlxFind();
      await mac.refresh();             // it knows whether the app is here since
      // The card says nothing about it, and it stays.
      if (now === 'missing') kit.toast({ title: shared.words(shared.known(error ?? 'omlx_missing')) });
      else if (now === 'ready' && !models.length) kit.toast({ title: t('composerOffEmpty') });
    } catch (error) { shared.tell(error); }
    looking = false;
    button.set({ busy: false });
    draw(state, null);
  }
  /** True: somebody stood in the card, and it is gone. */
  function drawSetup() {
    const now = mac?.get();
    // A job shows itself, and without one there is nothing to come back from.
    if (now?.use === 'own' || instead === Boolean(now?.job)) instead = null;
    const wanted_ = wantsSetup();
    const inside = setupBox.contains(document.activeElement);
    if (wanted_) {
      if (!setup) { setup = mac.card(); setupBox.append(setup.node, toApp.el, toOwn.el); }
      setup.update(now);
      const beside = besideApp(now, state.omlx);
      show(toApp.el, beside);
      show(toOwn.el, now.use !== 'own' && !beside);
    }
    // The card hides itself when there is nothing to set up.
    show(setupBox, wanted_ && !setup.node.hidden);
    return inside && setupBox.hidden;
  }
  /** What the banner says and what one can do: [title, sentence]. */
  const OFF = { omlx_missing: ['composerOffMissing', 'composerOffMissingNote'], omlx_off: ['composerOffOff', 'composerOffOffNote'], needs_key: ['composerOffKey', 'composerOffKeyNote'], bad_key: ['composerOffBadKey', 'composerOffKeyNote'], omlx_other: ['composerOffOther', 'error_omlx_other'] };
  /** Somebody has the app, but it is off or wants a key: Capiz can get its own instead. */
  const INSTEAD = ['omlx_off', 'needs_key', 'bad_key'];
  /** The same for another engine: nobody opens oMLX or enters a key there. `engines`: the way to the page Models stands below the words. */
  function otherOff({ state: now, models, other }) {
    const look = shared.help('omlx_off');
    if (['searching', 'unknown'].includes(now)) return { busy: true, words: 'composerOtherSearching' };
    if (now === 'loading') return answers() ? null : { busy: true, words: 'composerOtherBusy', note: 'composerOtherBusyNote', help: look };
    if (now === 'ready') return models.length ? null : { words: 'composerOtherEmpty', note: other?.kind === 'ollama' ? 'composerOtherEmptyOllama' : 'composerOtherEmptyNote', help: look, engines: true };
    if (now === 'missing') return { words: 'composerOtherGone', note: 'composerOtherGoneNote', help: shared.help('omlx_other') };
    if (['needs-key', 'bad-key'].includes(now)) return { words: 'composerOtherKey', note: 'composerOtherKeyNote', help: shared.help('needs_key') };
    return { words: 'composerOtherOff', note: 'composerOtherOffNote', help: look, engines: true };
  }
  function offNow() {
    const { omlx } = state;
    if (state.phase !== 'ready' || !omlx || !setupBox.hidden) return null;
    if (shared.other()) return otherOff(omlx);
    if (omlx.state === 'ready') return null;
    if (['searching', 'unknown'].includes(omlx.state)) return shared.own() ? { busy: true, words: 'composerOffStarting', note: 'composerOffStartingNote' } : { busy: true, words: 'composerOffSearching' };
    if (omlx.state === 'loading') return answers() ? null : { busy: true, words: 'composerStateLoading', note: 'composerOffLoadingNote' };
    if (shared.coming()) return null;
    if (shared.own()) return { words: 'composerOffStopped', note: 'composerOffStoppedNote', help: shared.help('omlx_off') };
    const code = shared.known(omlx.error ?? { missing: 'omlx_missing', off: 'omlx_off' }[omlx.state] ?? omlx.state.replace('-', '_'));
    const [words, note] = OFF[code] ?? ['composerOffUnready', `error_${code}`];
    const now = mac?.get();
    return { words, note, help: shared.help(code), instead: INSTEAD.includes(code) && Boolean(now) && !mac.cannot(now) && !now.job };
  }
  function drawBanner() {
    const lost = drawSetup();
    const off = offNow();
    const name = shared.other();
    const says = JSON.stringify(off && [off.words, off.note, off.help?.label, off.instead, off.engines, name]);
    if (banner.dataset.says === says) { if (lost) focus(); return; }
    banner.dataset.says = says;
    const inside = banner.contains(document.activeElement);
    show(banner, Boolean(off));
    banner.setAttribute('aria-label', name || t('composerOffName'));
    banner.classList.toggle('is-calm', Boolean(off?.busy));
    if (off) {
      const words = h('div', null, h('b', { text: t(off.words, { name }) }), h('p', { text: [off.note && t(off.note, { name }), t('composerOffNote')].filter(Boolean).join(' ') }),
        off.engines && mac ? kit.button({ label: t('buttonEngine'), kind: 'plain', size: 'small', className: 'hs-lc-off-instead', onClick: () => mac.open() }).el : null,
        off.instead ? kit.button({ label: t('composerOffInstead'), kind: 'plain', size: 'small', className: 'hs-lc-off-instead', onClick: () => { instead = true; draw(state, null); } }).el : null);
      banner.replaceChildren(h('div', { class: ['hs-lc-off-sign', !off.busy && 'is-warn'] }, off.busy ? kit.spinner({ size: 16 }) : icon('plug', { size: 18 })), words,
        ...(off.help ? [kit.button({ label: off.help.label, kind: 'primary', onClick: off.help.run }).el] : []));
    }
    // The button that was used is gone. The next step is in the card, or in the banner that came back for it, or now one can write.
    if (!lost && !(inside && (banner.hidden || !banner.contains(document.activeElement)))) return;
    const next = !setupBox.hidden ? setup.node.querySelector('h2') : lost ? banner.querySelector('.is-primary') : null;
    if (next) next.focus({ preventScroll: true }); else focus();
  }

  // ---------- drawing ----------
  const LIVE = { waiting: 'composerNow_waiting', starting: 'composerNow_starting', reading: 'composerNow_reading', thinking: 'composerNow_thinking', writing: 'composerNow_writing', searching: 'composerNow_searching', opening: 'composerNow_opening', stopping: 'composerNow_stopping' };
  /** The tone and the words. */
  function statusOf() {
    const now = mac?.get();
    // The download has the better words for it: "Downloading, 38%".
    if (state.phase === 'ready' && now?.job && !voice.on() && shared.coming()) { const { tone, text } = mac.line(now); return [tone === 'accent' ? 'live' : tone, text]; }
    const [tone, words] = stateOf();
    return [tone, t(words, { name: shared.other() })];
  }
  function stateOf() {
    const { open, omlx } = state;
    if (state.phase !== 'ready') return state.phase === 'failed' ? ['warn', 'composerStateNotReady'] : ['live', 'composerStateWaiting'];
    if (voice.on()) return ['live', 'composerStateListening'];
    const phase = open?.live.phase ?? 'idle';
    if (LIVE[phase]) return ['live', open.live.quiet ? 'composerNow_quiet' : LIVE[phase]];
    if (omlx?.state === 'searching' || (omlx?.state === 'unknown' && shared.other())) return ['live', shared.own() ? 'composerStateWaiting' : shared.other() ? 'composerOtherSearching' : 'composerStateSearching'];
    if (shared.coming()) return ['live', 'composerNow_waiting'];
    if (noModel()) return ['', 'composerStateNoModel'];
    if (!['ready', 'loading'].includes(omlx?.state)) return ['warn', 'composerStateNotReady'];
    const known = omlx.models.find((entry) => entry.id === open?.chat?.model);
    if (omlx.state === 'loading' && !known?.loaded) return shared.other() ? ['warn', 'composerStateNotReady'] : ['live', 'composerStateLoading'];
    if (!open?.chat) return ['live', 'composerStateWaiting'];
    if (!known) return ['warn', 'composerStateNoModel'];
    return known.loading ? ['live', 'composerStateLoading'] : known.loaded || shared.own() || shared.other() ? ['ok', 'composerStateReady'] : ['', 'composerStateNotLoaded'];
  }
  function drawTop() {
    const [tone, words] = statusOf();
    status.dataset.tone = tone;
    say(status, words);
    status.title = words;
    if (small) return;
    const now = state.open?.chat;
    const levels = state.omlx?.models?.find((entry) => entry.id === now?.model)?.thinking ?? [];
    const level = levels.length > 1 ? { off: 'composerThink_off', low: 'composerThink_low', medium: 'composerThink_medium', high: 'composerThink_high', xhigh: 'composerThink_xhigh' }[now?.thinking] : '';
    const says = `${now?.model ?? ''}|${level}`;
    if (model.dataset.look !== says) {
      model.dataset.look = says;
      model.replaceChildren(icon('local-chat:chip', { size: 13 }), h('span', { text: shared.modelName(now?.model) }), ...(level ? [h('span', { class: 'hs-lc-soft', text: t(level) })] : []), icon('chevron-down', { size: 8 }));
      model.title = now?.model ?? '';
      model.setAttribute('aria-label', t('composerModelTitle', { name: `${shared.modelName(now?.model)}${level ? `, ${t(level)}` : ''}` }));
    }
    // The chat takes the model that is on its way; the name of another one would be wrong until then.
    show(model, Boolean(now?.model) && !noModel());
  }
  function drawSend() {
    const running_ = busy();
    show(stop, running_);
    stop.disabled = state.open?.live.phase === 'stopping';
    send.disabled = !canSend();
    send.setAttribute('aria-busy', String(sending));
    const label = t(editing ? 'composerSendEdit' : 'composerSend');
    send.title = label;
    send.setAttribute('aria-label', label);
  }
  function drawRow() {
    const { open } = state;
    const listening = voice.on();
    const on = Boolean(open?.chat) && !open.loading;
    show(idle, !listening);
    show(field, !listening);
    show(send, !listening);
    for (const button of [plus, mic, web]) button.disabled = !on;
    const temporary = Boolean(open?.chat?.temporary);
    card.classList.toggle('is-temporary', temporary);
    show(passing, temporary);
    // Only oMLX can search. With another engine the switch is off and says so, and what the chat had is kept for later.
    const engine = shared.other();
    const noWeb = Boolean(engine);
    const searches = Boolean(open?.chat?.web) && !noWeb;
    web.setAttribute('aria-checked', String(searches));
    if (noWeb) web.setAttribute('aria-disabled', 'true'); else web.removeAttribute('aria-disabled');
    // With the search on, where the words go stands in the switch's title: the line itself would be too long for the box.
    web.title = t(noWeb ? 'composerWebOther' : searches ? 'composerPlaceWeb' : 'composerWebTitle');
    show(place, listening || !searches);
    const words = listening ? 'composerListenNote' : engine ? 'composerPlaceOther' : 'composerPlaceMac';
    const says = t(words, { name: engine });
    if (place.dataset.words !== says) {
      place.dataset.words = says;
      place.replaceChildren(icon('local-chat:laptop', { size: 13 }), h('span', { text: says }));
    }
    const hintOf = busy() ? 'composerHintNext' : open?.files.some((file) => file.sent && file.kept) ? 'composerHintFile' : 'composerHint';
    field.placeholder = t(hintOf);
  }
  /** Another chat: its draft comes into the field, and what stood there is with its own chat. */
  function change(open) {
    if (chat && editing) edits.set(chat, { ...editing, words: written.now, files: tray.kept });
    chat = open?.id ?? '';
    editing = null;
    tray.keep(null);
    hint = '';
    trouble = '';
    failure = null;
    if (left?.chat !== chat) left = null;
    const saved = edits.get(chat);
    edits.delete(chat);
    if (saved && open.find(saved.id)) { editing = { id: saved.id, before: saved.before }; tray.keep(saved.files); setWords(saved.words); return; }
    const early = loose;
    loose = NOTHING;
    // Of a draft that comes back after a new start, or out of the other window, nobody knows what was pasted: from 80 letters on it counts as that.
    setWords(wordsBelow(wordsAfter(drafts.get(chat) ?? NOTHING, open?.draft ?? ''), early));
    if (early.text) save();
  }
  /** Nothing of a chat that is gone stays here. */
  function forgetGone() { for (const kept of [edits, drafts]) for (const id of kept.keys()) if (id !== chat && !state.chats.some((known) => known.id === id)) kept.delete(id); }
  /** note: null when only this view itself changed something. */
  function draw(now, note) {
    const { open } = now;
    const here = open && !open.loading ? open.id : '';
    if (here !== chat) {
      // Between two chats the old words are not to be seen, and new ones are kept for the chat that comes.
      if (!here && chat) { change(null); }
      if (here) change(open);
    } else if (note?.has('draft') && !sending && open && !editing && open.draft !== field.value && !(document.activeElement === field && Date.now() - lastTyped < TYPING)) setWords(wordsAfter(written.now, open.draft));
    if (now.phase === 'ready' && note?.has('chats')) forgetGone();
    if (editing && !open?.find(editing.id)) endEdit(editing.before.text ? editing.before : written.now);
    if (hint === 'composerLater' && !busy()) hint = '';
    if (hint === 'composerBlocked' && !tray.blocked) hint = '';
    if (hint === 'composerWebOther' && !shared.other()) hint = '';
    if (trouble === 'voice_load' && now.voice?.can === 'yes') trouble = '';
    tray.draw(open);
    onWay?.draw(here);
    const ended = note ? voice.draw(note) : false;
    drawBanner();
    drawTop();
    drawLines();
    drawRow();
    drawSend();
    if (ended) { fit(); focus(); }
    else if (note?.all) fit();
  }

  // ---------- keys, pasting, dropping ----------
  let start;                             // where a paste begins that is about to come in
  const beforeInput = (event) => { start = event.inputType === 'insertFromPaste' ? field.selectionStart : undefined; };
  function input(event) {
    let from = start;
    start = undefined;
    // What was dropped is selected. If it was dragged from another place of the field, it goes from there first: both at once would look like one new text.
    if (event.inputType === 'insertFromDrop' && field.selectionStart < field.selectionEnd) {
      from = field.selectionStart;
      written.change(field.value.slice(0, from) + field.value.slice(field.selectionEnd), { at: from });
    }
    typed({ start: from, back: /^history/.test(event.inputType ?? '') });
  }
  function keydown(event) {
    // A key that belongs to an input method (Japanese, Chinese) is none for the field.
    if (event.isComposing || event.keyCode === 229) return;
    // On a phone there is no other key for a new line, and the button to send is beside it.
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !phone) { event.preventDefault(); void submit(); }
    else if (event.key === 'Escape' && editing) {
      event.preventDefault();
      event.stopPropagation();
      // Only a question that was not touched: what somebody wrote goes with "Cancel", not with a key.
      if (field.value === state.open?.find(editing.id)?.text) endEdit(editing.before);
    }
  }
  /** Pictures one after another, so that they stand in the order in which they were copied. */
  async function attach(id, pictures) {
    for (const picture of pictures) {
      try { await act.filePaste({ chat: id, ...await pictureOf(picture) }); } catch (error) { shared.tell(error); return; }
    }
  }
  function paste(event) {
    if (!event.clipboardData) return;
    const { text, pictures, others, nothing } = clipboardOf(event.clipboardData);
    if (text !== undefined) {
      if (event.target === field) return;
      event.preventDefault();
      insert(text);
      return;
    }
    event.preventDefault();
    const here = Boolean(state.open) && !state.open.loading;
    hint = nothing ? 'composerPasteNone' : !here ? 'composerPasteEarly' : others ? 'composerPasteFile' : '';
    drawLines();
    focus();
    if (here) void attach(state.open.id, pictures);
  }
  function listen() { for (const [name, run] of [['beforeinput', beforeInput], ['input', input], ['keydown', keydown], ['paste', paste]]) field.addEventListener(name, run); }
  listen();
  // The cursor stands nowhere, for example after a click in the conversation: then the field is meant. Such a paste must not go on to the page of
  // Hermes, which listens on the document as well and would take the picture along to its agent without a word.
  const inField = (node) => node instanceof Element && Boolean(node.closest('input, textarea, select, [contenteditable]'));
  function pasteAround(event) {
    if (inField(event.target)) return;
    event.stopPropagation();
    if (field.offsetParent) paste(event);
  }
  /** Outside of a field WebKit offers "Paste" only to a page that asks for it, and this is how it is asked. */
  function offerPaste(event) { if (!inField(event.target) && field.offsetParent) event.preventDefault(); }
  const AROUND = [['paste', pasteAround], ['beforepaste', offerPaste]];
  card.addEventListener('hs:drop', (event) => { if (event.detail?.text) insert(String(event.detail.text)); });
  card.addEventListener('mousedown', (event) => {
    if (!(event.target instanceof Element) || event.target.closest('input, textarea, a, .hs-lc-live, .hs-lc-line p')) return;
    // All buttons of the card belong to a question that is being written: the cursor stays where it is. A click beside them means the field.
    const button = event.target.closest('button');
    if (!button || document.activeElement === field) event.preventDefault();
    if (!button) focus();
  });
  onWay?.onChange(() => drawSend());
  const width = new ResizeObserver(() => fit());

  let seen = false;
  return {
    el, focus, put, edit,
    get words() { return written.now; },
    /** A question of another chat was being changed. Only this page knows the new words. */
    get pending() { return edits.size > 0; },
    take(given, from) { drafts.delete(from); insert(given.text, () => [...given.parts, ...(given.mine ?? [])]); },
    tellLeft(given) { left = { chat: state.open.id, ...given }; drawLines(); },
    /** The same key everywhere on the page: ⌘. stops an answer. */
    halt,
    /** The last spoken words can come when the field is already out of sight. */
    hear: voice.hear,
    draw(now, note) { if (!seen) { seen = true; width.observe(el); for (const [name, run] of AROUND) document.addEventListener(name, run, true); } draw(now, note); },
    hide() { seen = false; width.disconnect(); for (const [name, run] of AROUND) document.removeEventListener(name, run, true); voice.hide(); shared.closeMenu(); },
  };
}
