// Capiz › Chat: the conversation. It scrolls by itself and needs nothing around it, so the small window shows it the same way.
// Besides { el, draw, hide } it has `reveal(messageId)`, `jump(anchor)` (the list of questions) and `questions` (how many there are).
import { guessSpeechLanguage } from '../../../lib/read-aloud.mjs';
import { createShared, say, show } from './talk-parts.mjs';
import { createPlace } from './talk-place.mjs';
import { createSlip } from './talk-slip.mjs';
import { createQuestion, tighten } from './talk-question.mjs';
import { createAnswer } from './talk-answer.mjs';
import { JUMP_FROM, openJump } from './talk-jump.mjs';

/** So many of the last turns are drawn at once. The ones before follow in small portions, without moving the place. */
const AT_ONCE = 8;
const PORTION = 4;
/** From this distance on the button "Further down" is there. */
const BELOW = 60;

export function create(parts) {
  const { kit, h, t, fmt, engine, act } = parts;
  const shared = createShared(parts);
  const column = h('div', { class: 'hs-lc-col' });
  const scroll = h('div', { class: 'hs-lc-thread', tabIndex: 0, role: 'region', aria: { label: t('talkName') } }, column);
  const down = h('button', { class: 'hs-lc-down', title: t('talkDown'), aria: { label: t('talkDown') }, hidden: true, on: { click: () => place.toEnd() } }, shared.icon('chevron-down', { size: 12 }));
  const readingWords = h('b');
  const reading = h('div', { class: 'hs-lc-reading', role: 'group', aria: { label: t('talkReadingAloud') }, hidden: true },
    h('span', { class: 'hs-lc-bars', attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'), h('i'), h('i')), readingWords,
    kit.button({ label: t('talkReadStop'), icon: 'stop', kind: 'plain', size: 'small', onClick: () => { void shared.ask(act.voiceQuiet()); } }).el);
  const loading = h('div', { class: 'hs-lc-loading', hidden: true }, kit.spinner({ size: 16 }), h('span', { text: t('talkOpeningChat') }));
  const told = h('p', { class: 'hs-lc-unseen', role: 'status' });
  const el = h('section', { class: 'hs-lc-talk', aria: { label: t('talkName') } }, scroll, h('div', { class: 'hs-lc-over' }, reading, down), loading, told);

  const place = createPlace({ el: scroll, column, moved });
  const slip = createSlip(parts, shared, place);

  let open = null;                       // the chat that is drawn: { id, turns: Map, order: [ids], wanted }
  let timer = null;                      // counts the seconds while something runs
  let portion = null;                    // draws the older turns
  let running = false;                   // between a drawing and hide()
  const places = new Map();              // chat → where the person was, and what the last message was
  let phase = '';

  // ---------- turns ----------
  /** The messages in pairs: a question and its answer. */
  function pairs(messages) {
    const out = [];
    for (const message of messages) {
      if (message.role === 'user') out.push({ id: message.id, question: message, answer: null });
      else if (out.length && !out.at(-1).answer) out.at(-1).answer = message;
      else out.push({ id: message.id, question: null, answer: message });
    }
    return out;
  }
  const onStep = (id) => { void shared.ask(act.open({ chat: open.id, message: id })); };
  function makeTurn(id) {
    const limit = h('p', { class: 'hs-lc-limit', role: 'note', hidden: true });
    const turn = { id, el: h('article', { class: 'hs-lc-turn', dataset: { id } }, limit), limit, question: null, answer: null, drawn: false };
    return turn;
  }
  function drawTurn(turn, pair, chat, live) {
    let measure = false;
    if (pair.question) {
      if (!turn.question) { turn.question = createQuestion(parts, shared, { onStep, keep: (change) => place.keep(change, turn.question.el) }); turn.limit.after(turn.question.el); }
      measure = turn.question.draw(pair.question, chat);
    }
    if (turn.answer && turn.answer.id !== pair.answer?.id) { turn.answer.stop(); turn.answer.el.remove(); turn.answer = null; }
    if (pair.answer) {
      if (!turn.answer) { turn.answer = createAnswer(parts, shared, slip, { onStep, readAloud }); turn.el.append(turn.answer.el); }
      turn.answer.draw(pair.answer, chat, pair.question, live.message === pair.answer.id && live.phase !== 'idle' ? live : null);
    }
    turn.drawn = true;
    return measure;
  }
  /** What the model still sees of a chat that has become too long, and whether it still reads the documents. */
  function drawLimit(turn, here, chat) {
    show(turn.limit, here);
    if (!here) return;
    const files = chat.files.filter((file) => file.sent && file.kind !== 'picture');
    const kept = files.filter((file) => file.kept && !file.out);
    const gone = files.filter((file) => !kept.includes(file));
    const names = (list) => fmt.list(list.map((file) => file.name));
    say(turn.limit, [t('talkLimit'), kept.length ? t('talkLimitReads', { names: names(kept) }) : '', gone.length ? t('talkLimitNoFile', { names: names(gone) }) : ''].filter(Boolean).join(' '));
  }

  /** Draws the turns of `list` that changed or were never drawn. `only`: ids of messages, null for all. */
  function drawTurns(chat, list, only = null) {
    const measure = [];
    for (const [i, pair] of list.entries()) {
      const turn = open.turns.get(pair.id);
      if (turn.drawn ? only && !only.has(pair.question?.id) && !only.has(pair.answer?.id) : i < open.from) continue;
      if (drawTurn(turn, pair, chat, chat.live)) measure.push(turn.question.bubble);
    }
    tighten(measure);
  }
  function drawOlder() {
    portion = null;
    const chat = engine.state.open;
    if (!running || !open || chat?.id !== open.id || !open.from) return;
    open.from = Math.max(0, open.from - PORTION);
    const list = pairs(chat.messages);
    place.keep(() => { drawShape(chat, list); drawTurns(chat, list, new Set()); });
    if (open.from) portion = setTimeout(drawOlder, 16);
  }
  /** Which turns there are, in which order, the last one and the line where the model stops seeing. */
  function drawShape(chat, list) {
    const ids = new Set(list.map((pair) => pair.id));
    for (const [id, turn] of open.turns) if (!ids.has(id)) { turn.question?.stop(); turn.answer?.stop(); turn.el.remove(); open.turns.delete(id); }
    let before = null;
    list.forEach((pair, i) => {
      if (!open.turns.has(pair.id)) open.turns.set(pair.id, makeTurn(pair.id));
      const { el: node, limit } = open.turns.get(pair.id);
      if (i < open.from) { node.remove(); return; }
      if ((before ? before.nextSibling : column.firstChild) !== node) { if (before) before.after(node); else column.prepend(node); }
      node.classList.toggle('is-last', i === list.length - 1);
      if (limit) drawLimit(open.turns.get(pair.id), i > 0 && Boolean(chat.firstKept) && [pair.question?.id, pair.answer?.id].includes(chat.firstKept), chat);
      before = node;
    });
  }

  // ---------- drawing ----------
  function leave() {
    if (!open) return;
    const at = place.save();
    if (at) places.set(open.id, { ...at, last: open.last });
    slip.close();
    shared.closeMenu();
    clearTimeout(portion);
    portion = null;
    for (const turn of open.turns.values()) { turn.question?.stop(); turn.answer?.stop(); }
    open = null;
    column.replaceChildren();
    place.clear();
  }
  function enter(chat) {
    const list = pairs(chat.messages);
    open = { id: chat.id, turns: new Map(), from: Math.max(0, list.length - AT_ONCE), last: chat.messages.at(-1)?.id, asked: list.at(-1)?.question?.id };
    const saved = places.get(chat.id);
    // Where the person was, unless something new was written since.
    const back = saved && saved.last === open.last ? list.findIndex((pair) => pair.id === saved.id) : -1;
    if (back >= 0) open.from = Math.min(open.from, back);
    drawShape(chat, list);
    drawTurns(chat, list);
    if (!(back >= 0 && place.restore(saved))) { const last = open.turns.get(list.at(-1)?.id); if (last) place.toTop(last.el); }
    if (open.from) portion = setTimeout(drawOlder, 16);
  }
  function update(chat, note) {
    const list = pairs(chat.messages);
    const whole = note.has('path', 'open', 'files', 'sources', 'room', 'voice', 'chat', 'omlx', 'search');
    const last = list.at(-1);
    const before = open.turns.get(last?.id)?.answer?.id;
    const turnTop = open.turns.get(last?.id)?.el;
    place.keep(() => {
      drawShape(chat, list);
      const live = [chat.live.message, open.live].filter(Boolean);
      drawTurns(chat, list, whole ? null : new Set([...note.messages, ...live]));
    });
    open.live = chat.live.phase === 'idle' ? null : chat.live.message;
    open.last = chat.messages.at(-1)?.id;
    // A new question goes to the top, and so does the start of another version when it is out of sight.
    const asked = last?.question?.id;
    const other = before && last?.answer && before !== last.answer.id && turnTop?.isConnected && turnTop.getBoundingClientRect().top < scroll.getBoundingClientRect().top;
    if ((asked && asked !== open.asked) || other) place.toTop(open.turns.get(last.id).el);
    open.asked = asked;
  }
  function grow(chat, note) {
    for (const id of note.messages) {
      const message = chat.find(id);
      const turn = [...open.turns.values()].find((entry) => entry.answer?.id === id);
      if (message && turn) turn.answer.grow(message, chat, chat.live.message === id ? chat.live : null);
    }
    slip.check();
    moved();
  }
  function tightenAll() { if (open) tighten([...open.turns.values()].filter((turn) => turn.question).map((turn) => turn.question.bubble)); }
  function draw(state, note) {
    const chat = state.open;
    if (!running) { running = true; place.start(tightenAll); }
    const size = `${state.prefs?.textSize ?? 15}px`;
    if (el.style.getPropertyValue('--lc-text') !== size) place.keep(() => { el.style.setProperty('--lc-text', size); tightenAll(); });
    show(loading, Boolean(chat?.loading));
    if (!chat || chat.loading || (open && open.id !== chat.id)) leave();
    if (chat && !chat.loading) {
      if (!open) enter(chat);
      else if (note.onlyGrew) grow(chat, note);
      else update(chat, note);
      slip.check();
    }
    drawReading(state);
    announce(chat);
    count(chat);
  }

  // ---------- the seconds, and what VoiceOver hears ----------
  function count(chat) {
    const on = Boolean(chat && chat.live.phase !== 'idle');
    if (on && !timer) timer = setInterval(() => { for (const turn of open?.turns.values() ?? []) turn.answer?.tick(); }, 1000);
    if (!on) { clearInterval(timer); timer = null; }
  }
  const PHASES = { waiting: 'talkWaiting', reading: 'talkReading', thinking: 'talkTellThinking', writing: 'talkTellWriting', searching: 'talkSearching' };
  function announce(chat) {
    const now = chat && !chat.loading ? chat.live.phase : '';
    if (now === phase) return;
    const was = phase;
    phase = now;
    const ended = now === 'idle' && was && was !== 'idle' ? chat.messages.at(-1)?.end : '';
    if (ended) say(told, t(ended === 'done' ? 'talkTellDone' : 'talkTellEnded')); else if (PHASES[now]) say(told, t(PHASES[now]));
  }

  // ---------- reading aloud ----------
  function readAloud(message, sentences) {
    if (engine.state.voice?.reading?.message === message) { void shared.ask(act.voiceQuiet()); return; }
    if (!sentences.length) { kit.toast({ kind: 'info', title: t('talkReadNothing') }); return; }
    const language = guessSpeechLanguage(sentences.join(' '), engine.state.voice?.language || navigator.language) || 'en-US';
    void shared.ask(act.voiceRead({ chat: open.id, message, parts: sentences, language }));
  }
  function drawReading(state) {
    const now = state.voice?.reading;
    show(reading, Boolean(now));
    if (now) say(readingWords, t(now.chat === state.open?.id ? 'talkReadingAloud' : 'talkReadingOther'));
  }

  // ---------- further down, and the list of questions ----------
  function moved() { show(down, Boolean(open) && place.end() > BELOW); }
  function reveal(message) {
    const chat = engine.state.open;
    if (!open || !chat) return;
    const list = pairs(chat.messages);
    const at = list.findIndex((pair) => pair.question?.id === message || pair.answer?.id === message);
    if (at < 0) return;
    if (at < open.from) { open.from = at; drawShape(chat, list); drawTurns(chat, list, new Set()); }
    const turn = open.turns.get(list[at].id);
    const node = list[at].answer?.id === message && turn.answer ? turn.answer.el : turn.el;
    // An answer is only half of what one looks for: its question comes along if both fit.
    place.toTop(node !== turn.el && turn.question && turn.question.el.offsetHeight < scroll.clientHeight / 3 ? turn.el : node);
    node.classList.add('is-found');
    node.addEventListener('animationend', () => node.classList.remove('is-found'), { once: true });
  }
  const asked = () => engine.state.open?.messages.filter((message) => message.role === 'user') ?? [];

  return {
    el, draw, reveal,
    /** How many questions the list has, 0 when a list is not worth it. */
    get questions() { const count_ = asked().length; return count_ >= JUMP_FROM ? count_ : 0; },
    jump(anchor) {
      const chat = engine.state.open;
      const list = pairs(chat.messages);
      const first = list.find((pair) => [pair.question?.id, pair.answer?.id].includes(chat.firstKept));
      openJump(parts, shared, { anchor, questions: asked(), current: place.turn?.dataset.id, first: first?.question?.id ?? null, model: shared.modelName(chat.chat?.model), onPick: reveal });
    },
    hide() {
      leave();
      running = false;
      phase = '';
      clearInterval(timer);
      timer = null;
      place.stop();
    },
  };
}
