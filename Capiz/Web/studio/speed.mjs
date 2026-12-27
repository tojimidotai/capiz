// Capiz: how fast the model writes, as a small number in the head of the input box ("42 tok/s"), in Agents, Chat and Code.
// While an answer comes it is the speed of that answer, afterwards the average of the conversation. The wait for the first word, tools and
// pauses do not count. Nothing is asked for and nothing is saved, except whether the number is shown (Settings › Appearance).
//
//   follow(engine, node)    Chat and Code: puts the number before `node` and keeps it up to date. Capiz measures there: live.speed.
//   agents                  Agents: Hermes tells no speed, so it is guessed from the text and gets a "~". sidepanel.js reaches it as
//                           globalThis.__hsSpeed, because a module of the pages must not be part of its own imports (native/boot.mjs).
//
// The upper part is pure and tested in tests/capiz/tests/speed.test.mjs.

import { h, loadTabStylesheet } from './kit.mjs';
import { pageStore } from './store.mjs';
import { pageStrings } from './i18n.mjs';
import STRINGS from './speed-strings.mjs';

const t = pageStrings('speed', STRINGS);

// ---------- pure ----------
/** A longer silence is a pause (a tool, a question), not slow writing. */
const PAUSE_MS = 3000;
/** Shorter than this nothing can be said yet. */
const ENOUGH = { ms: 500, tokens: 5 };
const WIDE = /[\u0e00-\u0e7f\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uffef]/g;

/** Tokens of a text, roughly: four letters each, but one or two for Chinese, Japanese, Korean and Thai. */
export function guess(text) {
  const wide = text.match(WIDE)?.length ?? 0;
  return (text.length - wide) / 4 + wide * 0.7;
}

/** Measures one answer by the pieces of its text. */
export function createMeter(clock = () => performance.now()) {
  let last = null;
  const sum = { tokens: 0, ms: 0 };
  return {
    sum,
    add(text) {
      const at = clock(), gap = last === null ? null : at - last, tokens = guess(text);
      last = at;
      // The time before the first piece is the wait. Much text at once is an answer that was already there.
      if (gap === null || gap > PAUSE_MS || (tokens > 50 && tokens > gap * 2)) return;
      sum.tokens += tokens;
      sum.ms += gap;
    },
    pause() { last = null; },
    get rate() { return sum.ms >= ENOUGH.ms && sum.tokens >= ENOUGH.tokens ? (sum.tokens / sum.ms) * 1000 : 0; },
  };
}

/** "42", and "4.2" below ten. */
export const short = (n) => (n < 9.95 ? n.toFixed(1) : String(Math.round(n)));

/** What the number and its explanation say; null: there is nothing to show. */
export function wordsOf({ now = 0, average = 0, last = 0, guessed = false }, say = t) {
  const n = now || average;
  if (!(n > 0) || !Number.isFinite(n)) return null;
  const more = [now && say('now', { n: short(now) }), average && say('average', { n: short(average) }), last && say('last', { n: short(last) }), guessed && say('how')];
  return { text: say(guessed ? 'guessed' : 'value', { n: short(n) }), title: more.filter(Boolean).join(' ') };
}

/** Agents: the numbers of each conversation, from the events of Hermes. */
export function createAgents(clock) {
  const all = new Map();
  let open = '', changed = () => {};
  const of = (id) => {
    if (!all.has(id)) {
      all.set(id, { tokens: 0, ms: 0, last: 0, meter: createMeter(clock) });
      if (all.size > 200) all.delete(all.keys().next().value);
    }
    return all.get(id);
  };
  function end(one) {
    const { sum, rate } = one.meter;
    if (rate) { one.tokens += sum.tokens; one.ms += sum.ms; one.last = rate; }
    one.meter = createMeter(clock);
  }
  return {
    /** Every event of a connection to Hermes, with the lasting id of its conversation. */
    heard(event, id) {
      const type = String(event?.type || event?.name || '');
      if (!id || !/^(message|reasoning|tool)\./.test(type)) return;
      const text = event.payload?.text;
      if (type === 'message.delta' || type === 'reasoning.delta') { if (typeof text === 'string' && text) of(id).meter.add(text); }
      else if (type === 'message.start' || type === 'message.complete') { if (all.has(id)) end(all.get(id)); }
      else { all.get(id)?.meter.pause(); return; }
      if (id === open) changed(type.endsWith('.delta'));
    },
    /** The conversation that is on the screen now. */
    open(id) { if (id !== open) { open = id; changed(false); } },
    onChange(fn) { changed = fn; },
    get now() {
      const one = all.get(open);
      return one ? { now: one.meter.rate, average: one.ms ? (one.tokens / one.ms) * 1000 : 0, last: one.last, guessed: true } : { guessed: true };
    },
  };
}

// ---------- the number ----------
/** While text comes, the number changes only so often: nobody can read more. */
const CALM_MS = 400;

function createNumber() {
  const el = h('span', { class: 'hs-speed', hidden: true });
  void loadTabStylesheet(new URL('./speed.css', import.meta.url).href);
  let drawn = -Infinity;
  return {
    el,
    /** hurry: false for each new piece of text. */
    show(values, hurry = true) {
      const at = performance.now();
      if (!hurry && at - drawn < CALM_MS) return;
      drawn = at;
      const words = wordsOf(values);
      el.hidden = !words;
      if (!words) return;
      if (el.textContent !== words.text) el.textContent = words.text;
      if (el.title !== words.title) el.title = words.title;
    },
  };
}

const RESTING = new Set(['idle', 'asleep', 'broken']);

export function follow(engine, node) {
  const number = createNumber();
  let chat = '', known = 0, meter = createMeter();
  let scale = 1;                          // how far the guess was off the last time: tokens of code are shorter than those of a letter
  function draw(hurry) {
    const { open } = engine.state;
    const speed = open?.live?.speed ?? null;
    const total = speed?.tokens ?? 0;
    if (open?.id !== chat) { chat = open?.id; known = total; meter = createMeter(); }
    if (total !== known) {
      if (total > known && meter.rate) scale = Math.min(3, Math.max(0.3, speed.last / meter.rate));
      known = total;
      meter = createMeter();
    }
    if (RESTING.has(open?.live?.phase ?? 'idle')) meter = createMeter();
    number.show({ now: meter.rate * scale, average: speed?.ms ? (speed.tokens / speed.ms) * 1000 : 0, last: speed?.last }, hurry);
  }
  node.before(number.el);
  engine.subscribe(({ all, key, add }) => {
    if (key === 'text' || key === 'think') { meter.add(add); draw(false); } else if (all || key === 'open' || key === 'live') draw(true);
  });
  draw(true);
}

export const agents = createAgents();

/** The number in the head of the input box of Agents. */
export function agentNumber() {
  const number = createNumber();
  agents.onChange((typing) => number.show(agents.now, !typing));
  number.show(agents.now);
  return number.el;
}

// ---------- the switch in Settings › Appearance ----------
function show(on) { document.documentElement.classList.toggle('hs-speed-off', !on); }

async function addSwitch() {
  const store = pageStore('speed');
  const input = h('input', { class: 'settings-switch-input', id: 'hsSpeedShown', attrs: { type: 'checkbox' } });
  const row = h('label', { class: 'settings-toggle-card', attrs: { for: 'hsSpeedShown' } },
    h('span', { class: 'settings-toggle-copy' }, h('strong', { text: t('setting') }), h('small', { text: t('settingHint') })), input,
    h('span', { class: 'settings-switch', attrs: { 'aria-hidden': 'true' } }));
  input.checked = (await store.get('shown', true)) !== false;
  show(input.checked);
  input.addEventListener('change', async () => {
    show(input.checked);
    try { await store.set('shown', input.checked); } catch { input.checked = !input.checked; show(input.checked); }
  });
  document.querySelector('#settingsPane-appearance .text-zoom-setting')?.after(row);
}

if (typeof document !== 'undefined' && document.querySelector?.('#settingsPane-appearance')) {
  globalThis.__hsSpeed = agents;
  void addSwitch();
}
