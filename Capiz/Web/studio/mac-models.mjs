// Capiz: the set-up on this Mac, for the page. Capiz can get its own oMLX, a model and oh-my-pi with one click; this module holds what the
// app says about it (one state for the whole web view), and builds the card that Chat, Code and Models show, and the short text for the row
// "Models". The other side of the contract is SetupTypes.swift; tests/setup/contract/states.json has examples. The page never sends an address,
// a size or a path, only the id of a model from the app's own list. Look: kit.css, section 19.

import * as kit from './kit.mjs';
import * as fmt from './format.mjs';
import { commonStrings } from './i18n.mjs';

const t = commonStrings();
const { h } = kit;

// ---------- the state ----------

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** The name of another engine, safe to show on one line: it comes from a program that Capiz did not make. */
export const engineName = (other) => kit.cleanText(other?.name, 40) || t('setupLineOther');
/** Another engine that Capiz knows, or null. */
export const otherEngine = (state) => (isObject(state?.other) || state?.use === 'other' ? { ...state.other, name: engineName(state.other) } : null);
/** The same, but only while that one answers in Chat and Code. */
export const otherInUse = (state) => (state?.use === 'other' ? otherEngine(state) : null);

/** The state if it looks like one, else null: then everything behaves as if there were no set-up. */
export function readState(value) {
  const state = isObject(value) && isObject(value.state) ? value.state : value;
  const good = isObject(state) && isObject(state.mac) && isObject(state.engine) && isObject(state.uses) && typeof state.use === 'string'
    && Array.isArray(state.models) && state.models.every((model) => isObject(model) && typeof model.id === 'string' && typeof model.name === 'string')
    && (state.job === undefined || state.job === null || (isObject(state.job) && Array.isArray(state.job.parts) && typeof state.job.at === 'string' && typeof state.job.state === 'string'));
  return good ? state : null;
}

export const macModels = (() => {
  let state = null;
  let listening = false;
  const listeners = new Set();
  const take = (value) => {
    state = readState(value);
    for (const fn of [...listeners]) { try { fn(state); } catch (error) { console.error('Capiz set-up: a listener failed', error); } }
    return state;
  };
  // A bridge that is not there or says no rejects with the code as its text.
  const native = async (op, body = {}) => globalThis.HSNative.call(`setup.${op}`, body);
  const refresh = async () => { begin(false); try { return take(await native('get')); } catch { return state; } };
  function begin(ask = true) {
    if (listening) return;
    listening = true;
    try { globalThis.Capiz?.on?.('setup-changed', (payload) => take(payload)); } catch { /* no app around the page */ }
    if (ask) void refresh();
  }
  return Object.freeze({
    get() { begin(); return state; },
    onChange(fn) { begin(); listeners.add(fn); return () => listeners.delete(fn); },
    refresh,
    async call(op, body = {}) {
      begin();
      try {
        const reply = await native(op, body);          // the app answers with the state after the command
        if (readState(reply)) take(reply);
        // The search for other engines is the one command that answers with something else: what it found.
        return isObject(reply) && !readState(reply) ? { ok: true, error: null, reply } : { ok: true, error: null };
      } catch (error) { return { ok: false, error: String(error?.message || error || 'not_now') }; }
    },
    /** Capiz's own oMLX can't answer before its set-up is through: a question may be written now and waits. Only the app knows that. */
    isComing: (value) => value?.coming === true,
  });
})();

// ---------- what is shown: plain functions, no page needed ----------

const UNPACKED = 1_900_000_000;        // the engine beside its download
const AIR = 2_000_000_000;             // SetupLimit.air
const SPEED = 50_000_000 / 8;          // the example in "About 16 minutes at 50 Mbit/s", bytes in a second
const FAILED = ['no_space', 'bad_file', 'gone', 'server_busy', 'start_failed', 'no_memory', 'omp_failed'];

const byId = (state, id) => state.models.find((model) => model.id === id);
const nameOf = (state, id) => byId(state, id)?.name || (id ? fmt.modelName(id) : '');
const sum = (list) => list.reduce((all, part) => all + part.size, 0);

/** The address of its maker's rules of use, or ''. It comes from the app's own list (SetupCatalog.swift); this page knows none. */
const rulesOf = (model) => (typeof model?.rules === 'string' && model.rules.startsWith('https://') ? model.rules : '');

/** The model of the offer: what the person picked, else one that is here (the one in use, the best), else the one Capiz begins with. */
function offeredModel(state, goal, picked) {
  const here = state.models.filter((model) => model.here);
  const fits = state.models.filter((model) => model.fits !== 'no');
  return fits.find((model) => model.id === picked) ?? here.find((model) => model.id === state.uses[goal]) ?? here.find((model) => model.best) ?? here[0]
    ?? fits.find((model) => model.start) ?? fits[0] ?? null;
}

/** What has to be got for this goal, in the order of a job. */
function missingParts(state, goal, model) {
  return [
    goal === 'code' && !state.omp ? { part: 'omp', name: 'oh-my-pi', about: t('setupPart_omp'), size: state.ompSize || 0 } : null,
    state.engine.version ? null : { part: 'engine', name: 'oMLX', about: t('setupPart_engine'), size: state.engine.download || 0 },
    model.here ? null : { part: 'model', name: model.name, about: t('setupPart_model', { maker: model.maker }), size: Math.max(0, model.bytes - (model.got || 0)) },
  ].filter(Boolean);
}

/** What the main button does. "Set up oMLX" would be wrong where it is here already. */
function startLabel(has) {
  if (has('engine')) return t('setupStart');
  return t(has('omp') ? 'setupStartRest' : has('model') ? 'setupStartModel' : 'setupStartHere');
}

function offerView(state, goal, picked, whole) {
  const model = offeredModel(state, goal, picked);
  const missing = model ? missingParts(state, goal, model) : [];
  if (!model || (!missing.length && state.use === 'own')) return { id: 'none' };
  const has = (part) => missing.some((entry) => entry.part === part);
  const size = sum(missing);
  const numbers = missing.length ? t('setupNumbers', { size: fmt.bytes(size), count: Math.max(1, Math.round(size / SPEED / 60)), free: fmt.bytes(state.mac.free) }) : t('setupHereLine');
  const which = has('engine') && has('model') ? 'Both' : has('model') ? 'Model' : has('engine') ? 'Engine' : '';
  const view = { id: 'offer', tone: 'accent', icon: 'download', model: model.id, parts: [], notes: [], better: null, rules: null, quiet: [],
    buttons: [{ key: 'start', label: startLabel(has), kind: 'primary' }, { key: 'select', label: t('setupSelect') }] };
  if (!missing.length) view.title = t('setupHere', { model: model.name });
  // With the app or another engine something answers already, so nothing is "needed". The page Models is about the engine; Chat and Code say what they miss.
  else if (state.use === 'app' || state.use === 'other' || (whole && has('engine'))) view.title = t('setupOwn');
  else if (whole && missing.length === 1 && has('model')) view.title = t('setupEngineModel');
  else if (goal === 'code') view.title = t(missing.length > 1 ? 'setupCodeParts' : 'setupCodePart');
  else view.title = t(has('model') ? 'setupChatModel' : 'setupChatPart');
  view.line = goal === 'chat' && which ? `${t(`setupGets${which}`, { model: model.name })} ${numbers}` : numbers;
  if (model.fits === 'slow') view.notes.push({ icon: 'cpu', text: `${model.name}: ${t('setupFit_slow')}.` });
  if (has('model') && rulesOf(model)) view.rules = { text: t('setupRules', { model: model.name, maker: model.maker }), url: rulesOf(model) };
  if (goal === 'code') {
    view.parts = missing.map(({ name, about, size: bytes }) => ({ name, about, size: fmt.bytes(bytes) }));
    // Seen in the trial: the small one that is offered first makes mistakes as soon as a project grows. One that is loaded has its row right above.
    const best = state.models.find((entry) => entry.best && entry.fits !== 'no');
    if (best && best.bytes > model.bytes && !best.here) view.better = { id: best.id, text: t(model.here ? 'setupBiggerHere' : 'setupBigger', { model: model.name, name: best.name, size: fmt.bytes(best.bytes) }) };
    view.notes.push({ icon: 'folder', text: t('setupAgent') });
  } else {
    if (which) view.quiet.push(t(`setupFrom${which}`, { model: model.name, maker: model.maker }));
    view.quiet.push(t('setupStays'));
  }
  const other = otherInUse(state);
  if (other) view.quiet.push(t('setupOtherStays', { name: other.name }));
  else if (state.app) view.quiet.push(t('setupAppStays'));
  return view;
}

/** Models that would do with the space there is, smaller than the one that did not. */
function smallerModels(state, need) {
  const { job } = state;
  const now = byId(state, job.model);
  if (!now || !job.parts.includes('model')) return [];
  const rest = need - Math.max(0, now.bytes - (now.got || 0));
  return state.models.filter((model) => model.fits !== 'no' && model.bytes < now.bytes && rest + (model.here ? 0 : model.bytes - (model.got || 0)) <= state.mac.free);
}

function leftText(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return t('setupLeftSoon');
  return minutes < 120 ? t('setupLeftMinutes', { count: minutes }) : t('setupLeftHours', { count: Math.round(minutes / 60) });
}

function jobView(state, goal) {
  const { job } = state;
  const at = job.parts.indexOf(job.at);
  const model = nameOf(state, job.model) || 'oMLX';
  const got = fmt.bytes(job.got || 0);
  const amount = job.size > 0 ? t('setupGot', { got, size: fmt.bytes(job.size) }) : '';
  const halted = ['waiting', 'stopped', 'failed'].includes(job.state);
  const share = job.at === 'start' ? 0 : job.state === 'checking' ? 1 : job.size > 0 ? Math.min(1, (job.got || 0) / job.size) : 0;
  const view = { tone: 'accent', icon: 'download', line: '', buttons: [], quiet: [],
    stages: job.parts.map((part, i) => ({ part, label: t(`setupStage_${part}`), mood: i < at ? 'done' : i > at ? 'next' : halted ? 'halted' : 'now', share: i < at ? 1 : i > at ? 0 : share })) };
  const again = { key: 'resume', label: t('retry'), kind: 'primary' };
  if (goal === 'code' && !state.omp && !job.parts.includes('omp')) view.quiet.push(t('setupThenOmp', { size: fmt.bytes(state.ompSize) }));

  if (job.state === 'waiting' || (job.state === 'failed' && job.error === 'offline')) {
    const goesOn = job.state === 'waiting';
    return { ...view, id: 'waiting', tone: 'warn', icon: 'globe', title: t('setupWaiting'), buttons: [{ key: 'resume', label: t('tryNow'), kind: 'primary' }],
      line: [goesOn ? t('setupWaitingLine') : '', job.got > 0 ? t('setupWaitingHere', { got }) : ''].filter(Boolean).join(' ') };
  }
  if (job.state === 'stopped') {
    return { ...view, id: 'stopped', tone: 'plain', icon: 'pause', title: t(job.at === 'start' ? 'setupStoppedStart' : 'setupStopped'), line: job.got > 0 && amount ? t('setupKept', { amount }) : '',
      buttons: [{ key: 'resume', label: t('continue'), kind: 'primary' }, { key: 'cancel', label: t('setupCancel') }] };
  }
  if (job.state === 'failed') {
    if (job.error === 'system') return systemView(state);
    const id = FAILED.includes(job.error) ? job.error : 'other';
    const failed = { ...view, id, tone: 'danger', icon: 'warning', title: t(`setupTitle_${id}`), line: '', buttons: [again] };
    if (id === 'no_space') {
      const unpack = job.parts.includes('engine') && at <= job.parts.indexOf('engine') ? UNPACKED : 0;
      const need = Math.max(0, (job.allSize || 0) - (job.allGot || 0)) + unpack + AIR;
      // Space that was made in the meantime: the old sentence would be wrong.
      if (need > state.mac.free) failed.title = t('setupNeeds', { need: fmt.bytes(need), free: fmt.bytes(state.mac.free) });
      failed.buttons[0].label = t('continue');         // what the line says one can do
      Object.assign(failed, { tone: 'warn', icon: 'disk', line: t('setupLine_no_space'), smaller: smallerModels(state, need).map((entry) => entry.id) });
      if (!job.allGot) failed.stages = [];
      if (failed.smaller.length) failed.buttons.push({ key: 'smaller', label: t('setupSmaller') });
    } else if (id === 'start_failed') { if (!state.mac.problem) failed.buttons.push({ key: 'install', label: t('setupInstallAgain') }); }
    else if (id === 'no_memory') Object.assign(failed, { tone: 'warn', icon: 'cpu', line: t('setupLine_no_memory') });
    else if (id === 'bad_file') failed.line = t('setupLine_bad_file');
    else if (id === 'gone' || id === 'server_busy') failed.line = t('setupLine_gone');
    return failed;
  }
  if (job.at === 'start') return { ...view, id: 'start', icon: 'cpu', title: t('setupStarting', { model }), line: t('setupStartingLine') };
  const stop = [{ key: 'stop', label: t('stop') }];
  if (job.state === 'checking') return { ...view, id: `checking-${job.at}`, title: t('setupChecking'), line: t('setupCheckingLine'), buttons: stop };
  const left = leftText(job.left);
  return { ...view, id: job.at, title: job.at === 'model' ? t('setupLoading', { model }) : t(`setupStage_${job.at}`), line: amount && left ? t('setupGotLeft', { amount, left }) : amount, buttons: stop };
}

function systemView(state) {
  const { system } = state.mac;
  const old = !(Number.parseInt(system, 10) >= 15);
  return { id: 'system', tone: 'plain', icon: 'info', title: old ? t('setupSystemOld') : t('setupSystemNew', { system }), line: old ? t('setupSystemLine', { system }) : '', buttons: [] };
}

/** This macOS can't run the engine that Capiz would get. One that is here already is started all the same, and gets its models. */
export const cannotSetUp = (state) => Boolean(state.mac.problem) && !state.engine.version;

/**
 * The picture of the card: { id, tone, icon, title, line, buttons, stages?, parts?, notes?, better?, rules?, quiet? }. id 'none': nothing to show, because
 * the app says nothing or everything is there. A job is shown whatever its goal is, so Chat and Code see that Capiz is busy.
 * `whole`: the page Models. There a job can also be stopped while it waits, and given up after it failed.
 */
export function setupView(state, goal = 'chat', picked = '', whole = false) {
  const view = pictureOf(state, goal, picked, whole);
  // Whoever has Ollama or LM Studio needs neither oMLX nor a model from here, also with a macOS that is too old for oMLX. The page Models has its own button for it.
  const isMissing = !state?.engine?.version || !state.models.some((model) => model.here);
  if (!whole && ['offer', 'system'].includes(view.id) && isMissing && ['none', 'own'].includes(state.use)) view.buttons.push({ key: 'engines', label: t('setupOtherEngine'), kind: 'plain' });
  return view;
}
function pictureOf(state, goal, picked, whole) {
  if (!state) return { id: 'none' };
  if (state.job) {
    const view = jobView(state, goal);
    const more = !whole ? null : state.job.state === 'waiting' ? { key: 'stop', label: t('stop') } : state.job.state === 'failed' ? { key: 'cancel', label: t('setupCancel') } : null;
    return more ? { ...view, buttons: [...view.buttons, more] } : view;
  }
  if (cannotSetUp(state)) return systemView(state);
  if (state.use === 'own' && state.engine.version && state.engine.broken) {
    const install = state.mac.problem ? [] : [{ key: 'install', label: t('setupInstallAgain') }];
    return { id: 'broken', tone: 'warn', icon: 'warning', title: t('setupBroken'), line: t('setupBrokenLine'), buttons: [{ key: 'again', label: t('setupStartAgain'), kind: 'primary' }, ...install] };
  }
  return offerView(state, goal, picked, whole);
}

/**
 * Whether somebody with Capiz's own oMLX has to see the card in Chat or Code: something for that goal is missing, or the job for it is not over. A job
 * for something else (oh-my-pi while somebody only chats, a second model) stands in nobody's way, unless oMLX could not be started in it.
 */
export function needsSetup(state, goal) {
  if (!state) return false;
  const { job } = state;
  return macModels.isComing(state) || job?.goal === goal || (job?.state === 'failed' && job.at === 'start') || setupView({ ...state, job: null }, goal).id !== 'none';
}

/** What a command answered, in words. The state of the card says the rest. */
export function setupErrorText(code) {
  return t(['in_use', 'offline'].includes(code) ? `setupError_${code}` : FAILED.includes(code) ? `setupTitle_${code}` : 'setupError_other');
}

/** For the row "Models" at the foot of the side panel: { text, tone: '' | 'accent' | 'warn', share: 0…1 or null }. The share counts the whole job, so it never goes back.
 *  `spoken`: for VoiceOver, without the number that changes all the time. */
export function setupLine(state, spoken = false) {
  const say = (text, tone = '', share = null) => ({ text, tone, share });
  if (!state) return say('');
  const { job } = state;
  if (job) {
    const share = job.allSize > 0 ? Math.min(1, Math.max(0, (job.allGot || 0) / job.allSize)) : 0;
    if (job.state === 'waiting') return say(t('setupLineWaiting'), '', share);
    if (job.state === 'stopped') return say(t('setupLineStopped'), 'warn');
    if (job.state === 'failed') return say(t(job.error === 'no_space' ? 'setupLineSpace' : 'setupLineFailed'), 'warn');
    if (job.at === 'start') return say(t('setupStage_start'), 'accent', share);
    if (job.state === 'checking') return say(t('setupLineChecking'), 'accent', share);
    return say(spoken ? t(`setupStage_${job.at}`) : t('setupLineLoading', { share: fmt.pct(Math.floor(share * 100) / 100) }), 'accent', share);
  }
  if (state.use === 'app') return say(nameOf(state, state.uses.chat) || t('setupLineApp'));
  if (state.use === 'other') {
    // Of its models only the ids are known here, so the row names the engine. One that reads too little for Code still answers in Chat.
    const { name, problem } = otherEngine(state);
    return problem && problem !== 'too_small' ? say(t('setupLineCant', { name }), 'warn') : say(name);
  }
  if (state.use === 'own' && state.engine.broken) return say(t('setupLineStopped'), 'warn');
  const here = state.models.filter((model) => model.here);
  return say((here.find((model) => model.id === state.uses.chat) ?? here[0])?.name || t('setupLineNone'));
}

/** The models as entries of a menu. One that is too big for this Mac is off, and its line says why. `advice`: the id of the recommended one. */
export function modelMenu(models, { current = null, advice = '', choose }) {
  return models.map((model) => ({ id: model.id, title: `${model.name}, ${fmt.bytes(model.bytes)}`, ...(current === null ? {} : { checked: model.id === current }), enabled: model.fits !== 'no',
    subtitle: [model.id === advice ? t('setupAdvice') : '', model.about, rulesOf(model) ? t('setupRulesShort') : '', t(`setupFit_${model.fits}`, { count: model.needs })].filter(Boolean).join('. '), onSelect: () => choose(model.id) }));
}

/** The way to the rules: opened outside by the app, which checks every address and asks. */
const rulesLink = (url) => kit.button({ label: t('setupRulesRead'), kind: 'plain', size: 'small', icon: 'external', onClick: () => { globalThis.HSNative?.call?.('shell.openExternal', { url })?.catch?.(() => {}); } }).el;

/** For a menu whose choice loads at once: the maker's rules come first, as they do on the card. Whoever loads the model accepts them. */
async function rulesFirst(model, load) {
  const rules = rulesOf(model);
  if (rules) {
    const ask = kit.sheet({ title: t('setupRulesAsk', { model: model.name }), size: 'small', body: [h('p', { text: t('setupRules', { model: model.name, maker: model.maker }) }), rulesLink(rules)],
      actions: [{ id: 'cancel', label: t('cancel'), kind: 'cancel' }, { id: 'load', label: t('setupStartModel'), kind: 'primary' }] });
    if (await ask.result !== 'load') return;
  }
  await load(model.id);
}

const POPULAR = 7;                     // so many are in the first menu
/** The most downloaded ones that fit this Mac. One without a number (an older app says none) comes last, in the order of the app. */
export function popularModels(models) {
  const place = ({ popular }) => (Number.isInteger(popular) && popular > 0 ? popular : Number.MAX_SAFE_INTEGER);
  return models.filter((model) => model.fits !== 'no').sort((a, b) => place(a) - place(b)).slice(0, POPULAR);
}
/** The one that Capiz recommends: while no model is here the one it begins with, as on the card, later the best one for this Mac. */
const advised = (state) => state.models.find((model) => (state.models.some(({ here }) => here) ? model.best : model.start))?.id ?? '';

/** "Select model" and "Download more models": the most downloaded ones that fit, and behind the last entry all of them. `without`: leaves out those that are
 *  here, and a choice loads the model at once. */
export function selectModel(state, anchor, { current = null, without = false, choose }) {
  const all = state.models.filter((model) => !without || !model.here);
  const first = popularModels(all);
  const options = { current, advice: advised(state), choose: without ? (id) => rulesFirst(byId(state, id), choose) : choose };
  const showAll = () => kit.showMenu([{ id: ':head', header: true, title: t('setupMemory', { count: state.mac.memory }) }, ...modelMenu(all, options)], anchor);
  if (!first.length) return showAll();
  const more = all.length > first.length ? [{ separator: true }, { id: ':all', title: t('setupShowAll', { count: all.length }), onSelect: showAll }] : [];
  return kit.showMenu([{ id: ':head', header: true, title: t('setupPopular', { count: state.mac.memory }) }, ...modelMenu(first, options), ...more], anchor);
}

// ---------- the card ----------

const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const hide = (node, on) => { if (node.hidden !== on) node.hidden = on; };

/**
 * The card for Chat, Code and Models. goal: 'chat' | 'code'; open(page, options): goes to a page; whole: see setupView. The node is hidden while there is nothing
 * to show. The title is a polite status: it changes only with the stage, so the running numbers in the line are never read out.
 */
export function setupCard({ goal = 'chat', state = null, open = null, whole = false } = {}) {
  let now = state;
  let view = { id: '' };
  let picked = '';                     // the model that was chosen under "Select model"
  let drawn = {};                      // what each part of the card shows, as text
  let buttons = new Map();             // key: { kind, handle }
  let meters = [];
  let busy = false;

  const icon = h('span', { class: 'hs-k-setup-icon' });
  const title = h('h2', { class: 'hs-k-setup-title', tabIndex: -1 });
  const line = h('p', { class: 'hs-k-setup-line' });
  const acts = h('div', { class: 'hs-k-setup-acts' });
  const head = h('div', { class: 'hs-k-setup-head' }, icon, h('div', { class: 'hs-k-setup-text' }, h('div', { role: 'status' }, title), line));
  const stages = h('ol', { class: 'hs-k-setup-stages' });
  const more = h('div', { class: 'hs-k-setup-more' });
  const problem = h('p', { class: 'hs-k-setup-problem', role: 'alert', hidden: true });
  const quiet = h('p', { class: 'hs-k-setup-quiet' });
  const node = h('section', { class: 'hs-k-setup', aria: { label: t('setupCard') } }, head, stages, more, acts, problem, quiet);

  const tell = (text) => { write(problem, text); hide(problem, !text); };
  /** One command at a time; its button is busy until the app answered. */
  async function ask(op, body, handle) {
    if (busy) return;
    busy = true;
    tell('');
    handle?.set({ busy: true });
    const { ok, error } = await macModels.call(op, body);
    busy = false;
    handle?.set({ busy: false });
    if (!ok) tell(setupErrorText(error));
  }

  const start = (model, handle) => ask('start', { goal: ['chat', 'code'].includes(now.job?.goal) ? now.job.goal : goal, model }, handle);
  function smallerMenu(handle) {
    const items = modelMenu(now.models.filter((model) => view.smaller.includes(model.id)), { current: '', choose: (id) => rulesFirst(byId(now, id), (one) => start(one, handle)) });
    if (typeof open === 'function') items.push({ separator: true }, { id: ':models', title: t('setupAllModels'), onSelect: () => open('models') });
    return items;
  }
  const pick = (id) => { picked = id; draw(); };
  const RUN = {
    start: (_event, handle) => start(view.model, handle),
    select: (_event, handle) => selectModel(now, handle.el, { current: view.model, choose: pick }),
    engines: () => open?.('models', { params: { add: true } }),        // with the sheet "Add engine" open
    smaller: (event, handle) => kit.showMenu(smallerMenu(handle), event),
    stop: (_event, handle) => ask('stop', {}, handle),
    resume: (_event, handle) => ask('resume', {}, handle),
    cancel: (_event, handle) => ask('cancel', {}, handle),
    again: (_event, handle) => ask('engine.start', {}, handle),
    install: (_event, handle) => ask('engine.update', {}, handle),
  };

  /** Draws a part again only if it shows something else. */
  const part = (name, value, make) => { const text = JSON.stringify(value ?? null); if (drawn[name] !== text) { drawn[name] = text; make(value); } };

  function drawButtons(specs) {
    const next = new Map();
    for (const spec of specs) {
      const old = buttons.get(spec.key);
      const handle = old && old.kind === spec.kind ? old.handle : kit.button({ label: spec.label, kind: spec.kind || 'secondary', onClick: (event, me) => { void RUN[spec.key](event, me); } });
      if (old?.handle === handle) handle.set({ label: spec.label });
      kit.disableForReadOnly(handle);    // the read-only test loads and removes nothing
      next.set(spec.key, { kind: spec.kind, handle });
    }
    buttons = next;
    acts.replaceChildren(...[...next.values()].map(({ handle }) => handle.el));
    acts.hidden = !specs.length;
  }
  function drawStages(list) {
    meters = list.map(({ label }) => ({ percent: -1, meter: kit.meter({ value: 0, max: 100, tones: { warn: 101, danger: 101 }, label }) }));
    const mark = { done: () => kit.icon('check', { size: 12 }), now: () => kit.spinner({ size: 12 }), halted: () => kit.icon('clock', { size: 12 }), next: () => h('i', { class: 'hs-k-setup-dot' }) };
    stages.replaceChildren(...list.map(({ part: name, label, mood }, i) => h('li', { class: `is-${mood}`, dataset: { part: name }, aria: { current: mood === 'now' || mood === 'halted' ? 'step' : null } }, meters[i].meter.el,
      h('span', { class: 'hs-k-setup-stage' }, mark[mood](), h('span', null, label, h('span', { class: 'hs-k-visually-hidden', text: `, ${t(`setupMood_${mood}`)}` }))))));
    stages.hidden = !list.length;
  }
  function drawMore({ parts, better, rules, notes }) {
    more.replaceChildren(...[
      parts.length ? h('ul', { class: 'hs-k-setup-parts', aria: { label: t('setupParts') } }, ...parts.map(({ name, about, size }) => h('li', null, h('span', null, h('b', { text: name }), h('small', { text: about })), h('span', { class: 'hs-k-setup-size', text: size })))) : null,
      better ? h('p', { class: 'hs-k-setup-better' }, h('span', { text: better.text }), kit.button({ label: t('setupUseThat'), size: 'small', onClick: () => pick(better.id) }).el) : null,
      rules ? h('p', { class: 'hs-k-setup-better' }, h('span', { text: rules.text }), rulesLink(rules.url)) : null,
      ...notes.map(({ icon: name, text }) => h('p', { class: 'hs-k-setup-note' }, kit.icon(name, { size: 14 }), h('span', { text }))),
    ].filter(Boolean));
    more.hidden = !more.childNodes.length;
  }

  function draw() {
    const before = view.id;
    if (now?.job) picked = '';         // the choice was for that offer; what comes after the job begins anew
    view = setupView(now, goal, picked, whole);
    hide(node, view.id === 'none');
    if (node.hidden) return;
    const focused = node.contains(document.activeElement) ? document.activeElement : null;
    if (before !== view.id) { tell(''); node.dataset.picture = view.id; node.dataset.tone = view.tone; }
    part('icon', view.icon, (name) => icon.replaceChildren(kit.icon(name, { size: 17 })));
    write(title, view.title);
    write(line, view.line);
    hide(line, !view.line);
    part('buttons', view.buttons, drawButtons);
    // One button stands beside the title, more of them below what they are about.
    if (view.buttons.length === 1) { if (acts.parentNode !== head) head.append(acts); } else if (acts.parentNode !== node) more.after(acts);
    part('stages', (view.stages ?? []).map(({ share: _share, ...rest }) => rest), drawStages);
    (view.stages ?? []).forEach(({ share }, i) => {
      const percent = Math.floor(share * 100);
      if (meters[i].percent !== percent) { meters[i].percent = percent; meters[i].meter.set({ value: percent }); }
    });
    part('more', { parts: view.parts ?? [], better: view.better ?? null, rules: view.rules ?? null, notes: view.notes ?? [] }, drawMore);
    write(quiet, (view.quiet ?? []).join(' '));
    hide(quiet, !quiet.textContent);
    // Whoever stood on a button that is gone goes on at the title, never at the top of the page.
    if (focused && document.activeElement !== focused) (node.contains(focused) ? focused : title).focus({ preventScroll: true });
  }
  draw();
  return { node, update(next) { now = next; draw(); } };
}
