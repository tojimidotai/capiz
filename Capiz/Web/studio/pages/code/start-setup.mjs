// Capiz › Code: the set-up card (start.mjs shows it while something is missing). Four steps: oh-my-pi, oMLX, its key, a model.
// The card is built again only when its picture changes (setupScreen in start-logic.mjs); numbers of a download are only written in.
// Another engine than oMLX has only its name, "Look again" and the way to the page Models: Capiz neither opens it nor has a key for it.
// Where Capiz can bring all that is missing itself, the card that Chat and Models have too (mac-models.mjs) takes its place: one click.

import { macModels, setupCard } from '../../mac-models.mjs';
import * as logic from './start-logic.mjs';
import { SETUP_STEPS } from './model.mjs';

export function createSetup(ctx) {
  const { h, t, kit, parts, act, page, fmt, state } = ctx;
  const mark = parts.mark({ size: 52, mood: 'calm' });
  const title = h('h2', { id: 'hsCodeSetupTitle', tabIndex: -1 });
  const sub = h('p');
  const line = parts.line({ total: SETUP_STEPS.length, done: 0, mood: 'live' });
  const body = h('div', { class: 'hs-code-card-body' });
  const list = h('ol', { class: 'hs-code-steps hs-code-start-steps', aria: { label: t('startSteps') } });
  const steps = h('article', { class: 'hs-code-card', aria: { labelledby: 'hsCodeSetupTitle' } },
    h('div', { class: 'hs-code-hero' }, mark.el, h('div', { role: 'status' }, title, sub)), line.el, body, list);
  const why = h('p', { class: 'hs-code-start-small', role: 'status', hidden: true });
  const back = kit.button({ label: t('startOwnBack'), kind: 'plain', onClick: () => { instead = false; page.redraw(); } });
  // Without the app: somebody has an oMLX of his own all the same, or got one meanwhile. The steps say how the search went, and have the port.
  const seek = kit.button({ label: t('startSearchAgain'), kind: 'plain', onClick: (_event, me) => {
    instead = false;
    void run(async () => { await find(); await macModels.refresh(); }, me).finally(page.redraw);
  } });
  const shared = h('div', { class: 'hs-code-start-shared', hidden: true });
  const el = h('div', { class: 'hs-code-start-setup' }, shared, steps);

  let drawn = '';                      // what the card shows, as one text
  let patch = null;                    // writes new numbers into it
  let picked = '';                     // the model that is marked
  let typed = '';                      // a port that was typed
  let portOpen = false;
  let asked = false;                   // oMLX was looked for once by the page itself
  let trouble = null;                  // { text } of a request that did not work
  let card = null;                     // of mac-models.mjs
  let instead = null;                  // true, somebody wants to see what Capiz would set up; false, back to the app, or to the search for one; null, neither

  const small = (text) => h('p', { class: 'hs-code-start-small', text });
  const plain = (text) => h('p', { class: 'hs-code-start-text', text });
  const problem = (text) => h('p', { class: 'hs-code-start-problem', role: 'alert' }, kit.icon('warning', { size: 14 }), h('span', { text }));
  const row = (...nodes) => h('div', { class: 'hs-code-actions' }, ...nodes.filter(Boolean));

  /** A button that asks the bridge: busy while it waits; if it does not work, the card says why. */
  function ask(label, job, { kind = 'secondary' } = {}) {
    return kit.button({ label, kind, size: 'large', onClick: (_event, me) => run(job, me) });
  }
  async function run(job, button = null) {
    trouble = null;
    body.querySelector('.hs-code-start-problem[data-now]')?.remove();
    button?.set({ busy: true });
    try { await job(); } catch (error) {
      trouble = page.errorText(error);
      const note = problem(trouble.text);
      note.dataset.now = 'true';
      body.append(note);
    } finally { button?.set({ busy: false }); }
  }
  const download = () => act.ompDownload({ version: 'tested' });
  const newest = () => act.ompDownload({ version: 'latest' });
  const find = (port) => act.omlxFind(port ? { port } : {});
  /** Opens the oMLX app. Back at Capiz it is looked for again, unless only its key was to be looked up. */
  async function openOmlx() {
    const { opened } = await act.omlxOpen();
    if (!opened) throw new Error('omlx_missing');
    window.addEventListener('focus', () => { if (el.getClientRects().length && ['omlx-failed', 'model-none'].includes(logic.setupScreen(state).id)) void run(() => find()); }, { once: true });
  }

  function portForm(open) {
    const input = kit.textInput({ value: typed || String(state.omlx.port || ''), placeholder: '8000', onInput: (value) => { typed = value; field.setError(''); } });
    input.el.setAttribute('inputmode', 'numeric');
    input.el.setAttribute('maxlength', '5');
    const field = kit.field({ label: t('startPort'), help: t('startPortHelp'), control: input });
    const use = kit.button({ label: t('startPortUse'), onClick: () => go() });
    const go = () => {
      const port = logic.portOf(input.value);
      if (!port) { field.setError(t('startPortBad')); input.focus(); return; }
      field.setError('');
      void run(() => find(port), use);
    };
    input.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); go(); } });
    const box = h('div', { class: 'hs-code-start-port' }, field.el, use.el);
    box.hidden = !open;
    return { el: box, focus: () => input.focus() };
  }

  /** For another engine: look again, or choose who answers on the page Models. The one that helps comes first. */
  const engineButtons = (choose) => {
    const look = ask(t('startLookAgain'), () => find(), { kind: choose ? 'secondary' : 'primary' }).el;
    const engines = kit.button({ label: t('startEngine'), kind: choose ? 'primary' : 'secondary', size: 'large', onClick: () => page.leave('models') }).el;
    return choose ? [engines, look] : [look, engines];
  };

  /** The pictures of the card: each returns { title, note, mood, body: [nodes], patch }. */
  const PICTURES = {
    'omp-get': () => ({
      title: t('startOmpGet'), note: t('startOmpGetNote'), mood: 'calm',
      body: [plain(t('startOmpGetText', { size: fmt.bytes(state.omp.size || 362722368) })), row(ask(t('startOmpGetButton'), download, { kind: 'primary' }).el), state.omp.tested ? small(t('startOmpVersion', { version: state.omp.tested })) : null],
    }),
    'omp-look': () => ({ title: t('startOmpLook'), note: t('startOmpGetNote'), mood: 'live', body: [row(ask(t('startCancel'), () => act.ompCancel()).el)] }),
    'omp-load': () => {
      const meter = kit.meter({ value: 0, max: 100, tones: { warn: 101, danger: 101 }, label: t('startOmpLoad') });
      const got = h('span', { class: 'hs-code-start-got' });
      return {
        title: t('startOmpLoad'), note: t('startOmpLoadNote'), mood: 'live',
        body: [h('div', { class: 'hs-code-start-load' }, meter.el, got), row(ask(t('startCancel'), () => act.ompCancel()).el)],
        patch: ({ share }) => {
          meter.set({ value: Math.round(share * 100) });
          got.textContent = state.omp.size ? t('startOmpGot', { got: fmt.bytes(state.omp.got || 0), size: fmt.bytes(state.omp.size) }) : '';
        },
      };
    },
    'omp-check': () => ({ title: t('startOmpCheck'), note: t('startOmpCheckNote'), mood: 'live', body: [] }),
    'omp-failed': ({ error, share }) => {
      const told = page.errorText(error);
      const label = error === 'no_checksum' ? t('startOmpTested') : told.button || t('tryAgain');
      const gone = error === 'gone';
      return {
        title: t('startOmpFailed'), note: t('startOmpGetNote'), mood: 'rest',
        body: [problem(told.text), share > 0 && share < 1 && error !== 'bad_file' && !gone ? small(t('startOmpKept', { got: fmt.bytes(state.omp.got), size: fmt.bytes(state.omp.size) })) : null, gone ? small(t('startOmpNewest')) : null, row(ask(label, gone ? newest : download, { kind: 'primary' }).el)],
      };
    },
    'omlx-look': () => ({ title: t('startOmlxLook'), note: t('startOmlxNote'), mood: 'live', body: [] }),
    'omlx-failed': ({ error }) => {
      const told = page.errorText(error);
      const other = error === 'omlx_other';
      const port = portForm(other || portOpen);
      const open = other || portOpen ? null : kit.button({ label: t('startPortOpen'), size: 'large', onClick: (_event, me) => { portOpen = true; port.el.hidden = false; me.el.remove(); port.focus(); } });
      return {
        title: t(other ? 'startOmlxOther' : error === 'omlx_missing' ? 'startOmlxMissing' : 'startOmlxOff'), note: t('startOmlxNote'), mood: 'wait',
        body: [problem(told.text), error === 'omlx_missing' ? plain(t('startOmlxGet')) : null, row(error === 'omlx_off' ? ask(t('startOmlxOpen'), openOmlx, { kind: 'primary' }).el : null, ask(other ? t('startSearchAgain') : told.button || t('tryAgain'), () => find(), { kind: other || error === 'omlx_off' ? 'secondary' : 'primary' }).el, open?.el), port.el],
      };
    },
    key: ({ error }) => {
      const input = kit.textInput({ type: 'password', onInput: () => field.setError('') });
      input.el.setAttribute('autocomplete', 'new-password');
      input.el.setAttribute('spellcheck', 'false');
      const field = kit.field({ label: t('startKey'), help: t('startKeyKeep'), control: input });
      const save = kit.button({ label: t('startKeySave'), kind: 'primary', size: 'large', onClick: () => go() });
      const go = () => {
        const key = logic.keyOf(input.value);
        if (!key) { field.setError(t('startKeyBad')); input.focus(); return; }
        void run(async () => { await act.keySet({ key }); input.set(''); await find(); }, save);
      };
      input.el.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); go(); } });
      return { title: t('startKeyTitle'), note: t('startKeyNote'), mood: 'wait', body: [
        error ? problem(page.errorText(error).text) : null,
        h('ol', { class: 'hs-code-start-find', aria: { label: t('startKeyFind') } }, ...[1, 2, 3].map((n) => h('li', { text: t(`startKeyFind${n}`) }))),
        small(t('startKeySame')), row(ask(t('startOmlxOpen'), openOmlx).el),
        h('div', { class: 'hs-code-start-key' }, field.el), row(save.el),
      ] };
    },
    'own-look': () => ({ title: t('startOwnLook'), note: t('startOwnNote'), mood: 'live', body: [] }),
    'own-off': () => ({ title: t('startOwnOff'), note: t('startOwnNote'), mood: 'wait', body: [row(ask(t('startOwnAgain'), page.startOwn, { kind: 'primary' }).el)] }),
    'other-look': () => ({ title: t('startOtherLook', { name: page.other() }), note: t('startOtherNote'), mood: 'live', body: [] }),
    'other-off': ({ error }) => {
      const name = page.other();
      const choose = error !== 'omlx_off' && error !== 'busy';               // looking again helps only where it may answer by now
      const title = { omlx_other: 'startOtherGone', needs_key: 'startOtherKey', bad_key: 'startOtherKey', busy: 'startOtherBusy' }[error] || 'startOtherOff';
      return {
        // Perhaps something else is at its place: that is no program to say anything about.
        title: t(title, { name }), note: error === 'omlx_other' ? '' : t('startOtherNote'), mood: 'wait',
        body: [error === 'omlx_off' ? plain(t('startOtherOffText', { name })) : error === 'busy' ? plain(t('startOtherBusyText')) : title === 'startOtherKey' ? plain(t('startOtherKeyText')) : problem(page.errorText(error).text), row(...engineButtons(choose))],
      };
    },
    'model-none': () => (page.other() ? { title: t('startOtherNone', { name: page.other() }), note: t('startOtherNote'), mood: 'wait', body: [plain(t('startOtherNoneText')), state.omlx.other?.kind === 'ollama' ? small(t('startOtherNoneOllama')) : null, row(...engineButtons(false))] } : isOwn() ? { title: t('startModelNone'), note: t('startOwnNote'), mood: 'wait', body: [row(ask(t('startSearchAgain'), () => find()).el)] } : { title: t('startModelNone'), note: t('startModelNoneText'), mood: 'wait', body: [row(ask(t('startOmlxOpen'), openOmlx, { kind: 'primary' }).el, ask(t('startSearchAgain'), () => find()).el)] }),
    model: ({ error }) => {
      const { models } = state.omlx;
      if (!models.some((model) => model.id === picked)) picked = logic.firstModel(models, state.prefs.model)?.id || '';
      const tiles = models.map((model) => {
        const input = h('input', { type: 'radio', attrs: { name: 'hsCodeModel' }, on: { change: () => { picked = model.id; } } });
        input.checked = model.id === picked;
        const about = [t(model.loading ? 'startModelLoading' : model.loaded ? 'startModelReady' : page.other() ? 'startModelRestOther' : 'startModelRest'), model.sees ? t('startModelSees') : ''].filter(Boolean).join(', ');
        return h('label', { class: 'hs-code-ask-option' }, input, h('i', { attrs: { 'aria-hidden': 'true' } }), h('span', null, h('b', { text: kit.cleanText(model.name || model.id, 80) }), h('small', { text: about })));
      });
      const use = ask(t('startModelUse'), async () => {
        const model = state.omlx.models.find((entry) => entry.id === picked);
        if (!model) throw new Error('no_model');
        // Another engine loads a model with the first question.
        if (!model.loaded && !model.loading && !page.other()) await act.omlxLoad({ model: model.id });
        await act.prefsSet({ model: model.id });
      }, { kind: 'primary' });
      return {
        title: t('startModelTitle'), note: t('startModelNote'), mood: 'wait',
        body: [error ? problem(page.errorText(error).text) : null, h('div', { class: 'hs-code-ask-options hs-code-start-models', role: 'radiogroup', aria: { label: t('startModelTitle') } }, ...tiles), row(use.el, ask(t('startSearchAgain'), () => find()).el)],
      };
    },
  };

  function drawSteps(setup) {
    const name = page.other();
    list.replaceChildren(...SETUP_STEPS.filter((id) => id !== 'key' || !name).map((id) => {
      const done = setup.done.includes(id);
      const now = id === setup.step;
      return h('li', { class: done ? 'is-done' : now ? 'is-now' : null, aria: { current: now ? 'step' : null } }, h('i', { class: 'hs-code-dot' }),
        h('b', null, done || now ? h('span', { class: 'hs-code-unseen', text: t(done ? 'startStepDone' : 'startStepNow') }) : null, id === 'omlx' && name ? t('startStepOther', { name }) : t(done && id === 'key' && !state.key.saved ? 'startStepNoKey' : `startStep_${id}`)));
    }));
  }

  const isOwn = () => !page.other() && (state.omlx.own === true || macModels.get()?.use === 'own');
  /** The card with the one click, for the state `mac` (logic.sharedState), or the steps again. */
  function drawShared(mac) {
    if (shared.hidden && !mac) return;
    const spot = el.contains(document.activeElement) ? document.activeElement : null;
    if (mac) {
      if (!card) { card = setupCard({ goal: 'code', state: mac, open: page.leave }); shared.append(card.node, why, back.el, seek.el); }
      card.update(mac);
      // "oh-my-pi could not be installed" is all that the card knows about it.
      const { omp } = state;
      why.hidden = !(mac.job?.error === 'omp_failed' && omp.state === 'failed');
      const text = why.hidden ? '' : page.errorText(omp.error).text;
      if (why.textContent !== text) why.textContent = text;
      back.el.hidden = mac.use !== 'app';
      seek.el.hidden = mac.use !== 'none';
    }
    shared.hidden = !mac;
    steps.hidden = Boolean(mac);
    if (mac) drawn = '';
    if (spot?.closest('[hidden]')) (mac ? card.node.querySelector('h2') : title).focus({ preventScroll: true });
  }

  return {
    el,
    /** Draws the card. True: these are not the steps for the oMLX app, Capiz does it all. */
    update() {
      const { setup } = state.ui;
      if (!setup) { drawn = ''; return false; }
      const mac = macModels.get();
      // It is chosen now. Or a job shows itself, and without one there is nothing to come back from, but only with the app: else the card comes by itself.
      if (mac?.use === 'own' || (mac?.use !== 'none' && instead === Boolean(mac?.job))) instead = null;
      const facts = { mac, setup, omp: state.omp, omlx: state.omlx, instead };
      const all = logic.sharedState(facts);
      drawShared(all);
      if (all) return true;
      const own = isOwn();
      const other = page.other();
      const step = logic.shownStep(facts);
      const screen = logic.setupScreen(state, own, step, Boolean(other));
      const offer = !own && ['omlx-failed', 'key', 'model-none'].includes(screen.id) && logic.mayHaveOwn(mac) && !mac.job;
      // A model that is loading or was loaded changes its tile, a new version its line; a download only its numbers.
      const picture = JSON.stringify([screen.id, screen.error, step, setup.done, own, other, offer, screen.id === 'model' ? state.omlx.models.map((model) => [model.id, model.loaded, model.loading]) : 0]);
      if (picture !== drawn) {
        const inside = el.contains(document.activeElement);
        drawn = picture;
        trouble = null;
        if (screen.id !== 'omlx-failed') portOpen = false;
        const next = PICTURES[screen.id](screen);
        title.textContent = next.title;
        sub.textContent = next.note;
        sub.hidden = !next.note;
        mark.set({ mood: next.mood });
        steps.dataset.tone = next.mood === 'wait' ? 'wait' : next.mood === 'rest' ? 'bad' : 'work';
        const steps_ = SETUP_STEPS.filter((id) => id !== 'key' || !other);
        line.set({ total: steps_.length, done: steps_.indexOf(step), mood: next.mood === 'calm' ? 'live' : next.mood });
        if (offer) next.body.push(h('div', { class: 'hs-code-start-instead' }, kit.button({ label: t('startOwnInstead'), kind: 'plain', onClick: () => { instead = true; page.redraw(); } }).el));
        const nodes = next.body.filter(Boolean);
        body.replaceChildren(...nodes);
        body.hidden = !nodes.length;
        patch = next.patch || null;
        // The steps are the ones for the oMLX app.
        line.el.hidden = own;
        list.hidden = own;
        if (!own) drawSteps({ ...setup, step });
        if (inside && !el.contains(document.activeElement)) title.focus({ preventScroll: true });
      }
      patch?.(screen);
      // Nobody looked for oMLX yet: Capiz looks once by itself, it only asks programs on this Mac.
      if (['omlx-look', 'own-look', 'other-look'].includes(screen.id) && state.omlx.state === 'unknown' && !asked) { asked = true; void run(() => find()); }
      return own;
    },
  };
}
