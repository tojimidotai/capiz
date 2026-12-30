// A stand-in for Capiz itself, for the tests of the page of "Chat" and for its demo: it sits where HSNative.call (or the message handler of a
// small window) and window.__hsLocalChat sit, so the real engine.mjs runs on top of it. It needs no file and no Node: a page can load it too.
//
//   const bridge = createMockBridge(world);                // `world` from demo/world.mjs or a scene of demo/samples.mjs
//   const engine = createEngine({ call: bridge.call });    // in a test with more than one engine: also { target: bridge.target }
//   await engine.start();
//   bridge.emit([{ t: 'live', live }]);                    // any events of CHAT-PLAN.md 7.4, as one batch
//   await bridge.quiet();                                  // until everything that was set going has been told
//
// Like Capiz it keeps the truth (events change it, chat.hello and chat.open give it out again), refuses every payload with a wrong key or
// value (bad_request) and tells what belongs to one chat only to a view that has it open. A question plays a whole answer: starting,
// reading, thinking, the web when it is on, writing. Words in the question change it:
//   table · code · list · long · short · rich (sample/rich.md of the kit) · think · slowly · quiet · cut · length · nothing · error <code>
//   with the web on, and with less than 999 sources, also: search (with x.com or another of the five sites: only there) · open · picture (the answer shows pictures of the page) · private (the first words are not sent) ·
//   research (eight searches and fifteen pages, until "Answer now")
// A temporary chat is an ordinary one here, but it goes away as in Capiz: when it is erased, or when nothing is in it and another chat is opened.
// options: { window: chat } a small window · { slow: true } nothing but hello and open is answered · { fail: code } they are refused ·
//          { wait: ms } for each answer and each step of the play · { target } where __hsLocalChat is
// bridge.calls has every command as { command, payload }; bridge.lose(n) swallows the next n batches; bridge.world is the truth.
import { accepts } from './mock-rules.mjs';
import { REPLIES, NEW_FILES, RESEARCH, SEARCH, WEB_PAGES } from './demo/stories.mjs';
import RICH from './rich.mjs';

const ONLY_OPEN = ['path', 'message', 'text', 'think', 'file', 'refused', 'heard', 'level', 'sources', 'room', 'draft'];
/** The pictures that every page has which is opened here. */
const PICTURES = [{ k: 1, alt: 'The kitchen', w: 1200, h: 800 }, { k: 2, alt: '', w: 640, h: 960 }];
const SITES = ['reddit.com', 'x.com', 'github.com', 'news.ycombinator.com', 'stackoverflow.com'];
const SHOWN = '\n\n[w1 i1]\n\nThe other picture shows the same room in the evening [w1 i2].';
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mM8c+bMfwAGiAL+M0B1NwAAAABJRU5ErkJggg==';
/** A room with a window, in the size that the source names; only a grey dot in a test without a page. */
function paint({ k, w, h }) {
  if (typeof document === 'undefined') return { mime: 'image/png', base64: DOT, w, h, marks: [] };
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const pen = canvas.getContext('2d');
  for (const [colour, x, y, wide, high] of [[k === 1 ? '#e8e0d0' : '#4a4e69', 0, 0, 1, 1], [k === 1 ? '#a8cce5' : '#f2cc8f', 0.55, 0.12, 0.3, 0.35], ['#8c613d', 0, 0.62, 1, 0.06], ['#3d6b66', 0, 0.68, 1, 0.32]]) { pen.fillStyle = colour; pen.fillRect(x * w, y * h, wide * w, high * h); }
  return { mime: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], w, h, marks: [] };
}
const copy = (value) => structuredClone(value);
const chatOf = (e) => e.chat?.id ?? e.live?.chat ?? e.file?.chat ?? e.snapshot?.chat.id ?? e.chat;

export function createMockBridge(world, { window = '', slow = false, fail = '', wait = 0, target = globalThis } = {}) {
  world.search ??= { tavily: { saved: false, error: null }, firecrawl: { saved: false, error: null } };
  const calls = [];
  let seq = 0;
  let lost = 0;
  let open = window || null;
  let running = 0;
  let quietWaiters = [];
  let count = 100;
  const nextId = (kind) => { count += 1; return `${kind}-${count}`; };
  const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const talk = (id) => world.talks[id];
  const find = (id) => { const found = talk(id); if (!found) throw new Error('gone'); return found; };

  // ---------- the tree of a chat ----------
  const children = (t, parent) => t.tree.filter((node) => node.parent === parent).map((node) => node.message.id);
  const node = (t, id) => t.tree.find((entry) => entry.message.id === id);
  /** What of a question was pasted (ChatMessage.strange). If nobody knows, a long text counts as a whole, and one with more than one line. */
  const closed = (id, pieces) => (talk(id).chat.web ? [...new Set(pieces.flatMap((piece) => piece.match(/https?:\/\/[^\s/]+/g) ?? []).map((link) => link.replace(/^https?:\/\//, '')))] : []);
  const strange = ({ text, pasted }) => pasted ?? (text.length > 300 || /\n/.test(text) ? [text] : []);
  function shown(t, entry) {
    const ids = children(t, entry.parent);
    return { ...entry.message, ...(entry.message.role === 'user' ? { pasted: strange(entry.message), mine: Boolean(entry.message.mine), unopened: entry.message.unopened ?? [] } : {}), ver: { at: ids.indexOf(entry.message.id) + 1, of: ids.length, ids } };
  }
  function pathOf(t) {
    const path = [];
    for (let at = node(t, t.leaf); at; at = node(t, at.parent)) path.unshift(shown(t, at));
    return path;
  }
  const lastUnder = (t, id) => { const next = children(t, id).at(-1); return next ? lastUnder(t, next) : id; };
  const snapshot = (id) => { const t = find(id); return copy({ chat: t.chat, messages: pathOf(t), files: t.files, sources: t.sources, live: t.live, firstKept: t.firstKept, fill: t.fill, draft: t.draft }); };

  // ---------- telling ----------
  /** What an event changes in the truth. */
  const learn = {
    omlx: (e) => { world.omlx = e.omlx; },
    key: (e) => { world.key = { saved: e.saved }; },
    searchKey: (e) => { world.search = e.search; },
    prefs: (e) => { world.prefs = e.prefs; },
    voice: (e) => { world.voice = e.voice; },
    chat: (e) => { if (talk(e.chat.id)) talk(e.chat.id).chat = e.chat; else world.talks[e.chat.id] = { chat: e.chat, tree: [], leaf: null, files: [], sources: [], live: resting(e.chat.id), firstKept: null, fill: [], draft: '' }; },
    chatGone: (e) => { delete world.talks[e.chat]; },
    message: (e, t) => { const known = node(t, e.message.id); if (known) known.message = e.message; else { t.tree.push({ message: e.message, parent: t.leaf }); t.leaf = e.message.id; } },
    text: (e, t) => { node(t, e.message).message.text += e.add; },
    think: (e, t) => { node(t, e.message).message.thinking += e.add; },
    live: (e, t) => { t.live = e.live; t.chat = { ...t.chat, phase: e.live.phase }; },
    sources: (e, t) => { t.sources = [...t.sources.filter((old) => !e.sources.some((source) => source.n === old.n)), ...e.sources].sort((a, b) => a.n - b.n); },
    room: (e, t) => { t.firstKept = e.firstKept; t.fill = e.fill; },
    draft: (e, t) => { t.draft = e.text; },
    file: (e, t) => { const at = t.files.findIndex((file) => file.id === e.file.id); if (at < 0) t.files.push(e.file); else t.files[at] = e.file; },
  };
  const resting = (chat) => ({ chat, phase: 'idle', since: Date.now(), message: null, read: null, quiet: false, research: false, speed: null });
  /** Whether this view hears of it (7.1). */
  function hears(e) {
    const chat = e.t === 'show' || typeof chatOf(e) !== 'string' ? null : chatOf(e);
    if (ONLY_OPEN.includes(e.t)) return chat === open;
    if (window) return e.t !== 'show' && (chat === null || chat === window);
    return e.t !== 'window';
  }
  function emit(events) {
    for (const event of events) learn[event.t]?.(copy(event), talk(chatOf(event)));
    const heard = events.filter(hears);
    if (!heard.length) return;
    seq += 1;
    if (lost > 0) { lost -= 1; return; }
    target.__hsLocalChat?.push(copy({ v: 1, seq, events: heard }));
  }
  const say = (...events) => emit(events);
  /** The chat's own data: from here it reaches the list as well. */
  const chat = (id, change) => say({ t: 'chat', chat: { ...talk(id).chat, updated: Date.now(), ...change } });
  /** Something that goes on by itself: quiet() waits for it. */
  function run(work) {
    running += 1;
    work().catch((error) => { if (error.message !== 'over') console.error('the stand-in failed', error); }).finally(() => { running -= 1; if (!running) { quietWaiters.forEach((done) => done()); quietWaiters = []; } });
  }

  // ---------- an answer, played ----------
  const plays = new Map();              // chat: { over }
  function start(id, answer, question, how = 'same') {
    const play = { over: false };
    plays.set(id, play);
    run(() => perform(id, answer, question.toLowerCase(), how, play).finally(() => { if (plays.get(id) === play) plays.delete(id); }));
  }
  async function perform(id, answerId, words, how, play) {
    const beat = async (times = 1) => { await sleep((words.includes('slowly') ? 400 : wait) * times); if (play.over || !talk(id)) throw new Error('over'); };
    const live = (phase, more = {}) => say({ t: 'live', live: { ...resting(id), phase, message: answerId, ...more } });
    const message = (change) => say({ t: 'message', chat: id, message: { ...shown(talk(id), node(talk(id), answerId)), ...change } });
    const pieces = async (t, text) => {
      const size = Math.max(40, Math.ceil(text.length / 60));
      for (let at = 0; at < text.length; at += size) { say({ t, chat: id, message: answerId, add: text.slice(at, at + size) }); await beat(); }
    };
    const from = Date.now();
    const finish = (change) => {
      message({ ms: Math.max(1, Date.now() - from), end: 'done', ...change });
      live('idle', { message: null });
      const t = talk(id);
      chat(id, { unread: open !== id, memory: { used: Math.round(JSON.stringify(pathOf(t)).length / 4) + 1200, max: 131072 } });
      say({ t: 'room', chat: id, firstKept: t.firstKept, fill: [...t.files.filter((file) => file.kept).map((file) => ({ kind: 'file', file: file.id, size: Math.max(300, file.pages * 590) })), { kind: 'talk', size: 1900 }, { kind: 'fixed', size: 1200 }] });
    };

    // Capiz's own oMLX is still being got: the question waits for it.
    const waits = () => world.omlx?.own && world.omlx.state === 'missing';
    if (waits()) live('waiting');
    while (waits()) { await sleep(20); await beat(0); }
    live('starting');
    await beat(2);
    const code = /error ([a-z_]+)/.exec(words)?.[1];
    if (code && !words.includes('later')) { finish({ end: code === 'cut' ? 'cut' : 'error', error: code, ...(code === 'model_error' ? { detail: 'RuntimeError: metal::malloc failed' } : {}) }); return; }
    const total = 17200;
    for (const done of [2048, 9000, total]) { live('reading', { read: { done, total } }); await beat(); }
    if (words.includes('quiet')) { live('reading', { quiet: true }); await beat(6); }
    const { thinking } = talk(id).chat;
    const web = talk(id).chat.web && talk(id).sources.length < 999;
    if (thinking !== 'off') {
      live('thinking');
      await pieces('think', words.includes('think') ? REPLIES.thinking.repeat(12) : REPLIES.thinking);
      message({ thinkMs: Math.max(1, Date.now() - from) });
    }
    const has = (word) => new RegExp(`\\b${word}\\b`).test(words);
    const named = Object.keys(REPLIES).find(has);
    let text = REPLIES[named ?? (talk(id).files.some((file) => file.sent && file.kind === 'pdf') ? 'file' : 'plain')];
    if (has('rich')) text = RICH;
    if (web && has('research')) text = await research(id, { beat, live, message, play });
    else if (web && /search|open|picture|private/.test(words)) text = await surf(id, { beat, live, message, words });
    if (how === 'shorter') text = REPLIES.short;
    if (how === 'simpler') text = REPLIES.simple;
    if (words.includes('nothing')) text = '';
    live('writing');
    const ends = words.includes('length') ? 'length' : words.includes('cut') ? 'cut' : code ? 'error' : 'done';
    await pieces('text', ends === 'done' ? text : text.slice(0, Math.max(60, Math.floor(text.length * 0.6))));
    finish({ end: ends, ...(ends === 'cut' ? { error: 'cut' } : code ? { error: code } : {}) });
  }
  /** Many searches and pages, one after the other. "Answer now" ends them, and what is under way then is dropped. */
  async function research(id, { beat, live, message, play }) {
    const first = Math.max(0, ...talk(id).sources.map((source) => source.n)) + 1;
    const sources = RESEARCH.sources(first);
    const steps = [];
    for (const { state, found, error, ...step } of RESEARCH.steps(first)) {
      if (play.enough) break;
      steps.push({ ...step, state: 'running' });
      message({ steps: copy(steps) });
      live(step.kind === 'search' ? 'searching' : 'opening', { research: true });
      await beat(2);
      const done = !play.enough;
      if (done && found) say({ t: 'sources', chat: id, sources: sources.filter((source) => found.includes(source.n)).map((source) => ({ ...source, read: false })) });
      if (done && step.n && state === 'done') say({ t: 'sources', chat: id, sources: sources.filter((source) => source.n === step.n) });
      steps[steps.length - 1] = done ? { ...step, state, ...(found ? { found } : {}), ...(error ? { error } : {}) } : { ...step, state: 'failed' };
      message({ steps: copy(steps), sources: talk(id).sources.map((source) => source.n) });
    }
    live('starting');
    await beat();
    return RESEARCH.text(first);
  }
  /** A search and a page with its pictures. Words that are private are not sent; then the model tries others. */
  async function surf(id, { beat, live, message, words }) {
    const steps = [];
    const step = (entry) => { const at = steps.findIndex((old) => old.id === entry.id); if (at < 0) steps.push(entry); else steps[at] = entry; message({ steps: copy(steps) }); };
    // "only private words": the model gives up, and answers without the web.
    if (words.includes('private')) { step({ id: nextId('s'), kind: 'search', words: 'deposit dispute anna@mail.example', state: 'refused' }); live('starting'); await beat(2); if (words.includes('only private')) return REPLIES.plain; }
    const site = SITES.find((one) => words.split(/\s+/).includes(one));
    const search = { id: nextId('s'), kind: 'search', words: SEARCH.words, ...(site ? { site } : {}) };
    step({ ...search, state: 'running' });
    live('searching');
    await beat(3);
    const first = Math.max(0, ...talk(id).sources.map((source) => source.n)) + 1;
    const found = SEARCH.sources.map((source, i) => ({ ...source, n: first + i }));
    say({ t: 'sources', chat: id, sources: found });
    message({ sources: found.map((source) => source.n) });
    step({ ...search, state: 'done', found: found.map((source) => source.n) });
    const page = { id: nextId('s'), kind: 'page', n: found[0].n };
    step({ ...page, state: 'running' });
    live('opening');
    await beat(3);
    say({ t: 'sources', chat: id, sources: [{ ...found[0], read: true, pictures: PICTURES }] });
    step({ ...page, state: 'done' });
    live('starting');
    await beat();
    return (SEARCH.text + (words.includes('picture') ? SHOWN : '')).replace(/\[w(\d)/g, (_, n) => `[w${first + Number(n) - 1}`);
  }
  function stop(id) {
    // A scene can stand still in the middle of an answer that nobody plays.
    const { phase, message } = talk(id).live;
    if (phase === 'idle') return false;
    const play = plays.get(id);
    if (play) { play.over = true; plays.delete(id); }
    // A search that was under way has no error then: nothing went wrong, it was only ended.
    const ended = (step) => (step.state !== 'running' ? step : { ...step, state: 'failed', ...(step.kind === 'page' ? { error: 'page_none' } : {}) });
    if (message) { const known = shown(talk(id), node(talk(id), message)); say({ t: 'message', chat: id, message: { ...known, steps: known.steps.map(ended), end: 'stopped', ms: 4200 } }); }
    say({ t: 'live', live: resting(id) });
    return true;
  }
  const newAnswer = (t, how) => ({
    id: nextId('m'), role: 'model', at: Date.now(), text: '', thinking: '', thinkMs: 0, ms: 0, model: t.chat.model, steps: [],
    given: t.files.filter((file) => file.sent && file.kept && file.kind !== 'picture').map((file) => ({ n: file.n, file: file.id, name: file.name, pages: file.pages, from: file.pages && 1, to: file.pages && file.fits })), sources: [], how,
  });
  const LEVELS = ['off', 'low', 'high', 'xhigh'];
  const mayAnswer = (id) => { if (plays.has(id) || find(id).live.phase !== 'idle') throw new Error('not_now'); return find(id); };
  const plain = (words) => words.replace(/\s+/g, ' ').trim();

  // ---------- files and pages ----------
  function addFile(id, sample) {
    const t = talk(id);
    const file = { id: nextId('f'), chat: id, n: Math.max(0, ...t.files.map((old) => old.n)) + 1, noText: 0, sent: false, kept: true, out: false, ...sample, state: 'reading', done: 0, fits: 0 };
    run(async () => {
      await sleep(wait);
      for (const part of [0.3, 0.7]) { if (!talk(id)?.files.some((known) => known.id === file.id)) return; say({ t: 'file', file: { ...file, done: Math.floor(file.pages * part) } }); await sleep(wait * 4); }
      if (talk(id)?.files.some((known) => known.id === file.id)) say({ t: 'file', file: { ...file, state: 'ready', done: file.pages || 1, fits: file.pages || 1 } });
    });
    t.files.push(file);
    chat(id, { files: t.files.filter((known) => known.kind !== 'picture').length, pictures: t.files.filter((known) => known.kind === 'picture').length });
    return file;
  }
  /** The sentence of a page that has most words of `near`: roughly what Capiz does. */
  function passageOf(text, near) {
    const words = new Set((near ?? '').toLowerCase().match(/[\p{L}$%\d]+(?:[.,]\d+)*/gu) ?? []);
    let best = null;
    for (const part of text.matchAll(/[^\n]+?(?:[.!?](?=\s|$)|$)/gm)) {
      // An amount says more than a word.
      const score = (part[0].toLowerCase().match(/[\p{L}$%\d]+(?:[.,]\d+)*/gu) ?? []).filter((word) => words.has(word)).reduce((sum, word) => sum + (/\d/.test(word) ? 5 : word.length > 3 ? 1 : 0), 0);
      if (score > (best?.score ?? 1)) best = { score, at: part.index + (/^\s*/.exec(part[0])[0].length), length: part[0].trim().length };
    }
    return best && [best.at, best.length];
  }
  const fileOf = ({ chat: id, file }) => { const known = find(id).files.find((entry) => entry.id === file); if (!known) throw new Error('gone'); return known; };
  const pageText = (file, page) => world.pages[file.name]?.[page - 1] ?? `Page ${page} of ${file.name}.`;

  // ---------- commands ----------
  const answers = {
    hello: () => ({
      v: 1, seq, omlx: world.omlx, key: world.key, search: world.search, prefs: world.prefs, voice: world.voice,
      chats: Object.values(world.talks).map((t) => t.chat).filter((entry) => (window ? entry.id === window : true)),
      window: window ? { chat: window, front: false, look: world.look ?? { theme: 'studio', mode: 'dark', effective: 'dark', vars: {} } } : null,
    }),
    open({ chat: id, message }) {
      if (id === null) { open = null; return null; }
      const t = find(id);
      if (message) { if (!node(t, message)) throw new Error('gone'); if (!plays.has(id)) t.leaf = lastUnder(t, message); }
      open = id;
      for (const { chat: left, tree, files, draft } of Object.values(world.talks)) if (left.temporary && left.id !== id && !tree.length && !files.length && !draft) say({ t: 'chatGone', chat: left.id });
      if (t.chat.unread) chat(id, { unread: false });
      return snapshot(id);
    },
    new({ web = false, temporary = false }) {
      const known = Object.values(world.talks).find((t) => t.chat.empty && Boolean(t.chat.temporary) === temporary && !(temporary && (t.files.length || t.draft)))?.chat;
      const now = Date.now();
      const made = { ...(known ?? { id: nextId('c'), title: '', pinned: false, empty: true, created: now, phase: 'idle', unread: false, files: 0, pictures: 0, memory: null }), temporary, model: world.prefs.model, thinking: world.prefs.thinking, web, updated: now };
      say({ t: 'chat', chat: made });
      return made;
    },
    set({ chat: id, draft, ...change }) {
      const t = find(id);
      if (change.pinned && t.chat.temporary && change.temporary !== false) throw new Error('not_now');
      if (draft !== undefined) t.draft = draft;
      if (Object.keys(change).length) chat(id, change);
      return t.chat;
    },
    delete({ chat: id }) { find(id); stop(id); say({ t: 'chatGone', chat: id }); if (open === id) open = null; return { removed: true }; },
    send({ chat: id, text, files = [], replace, pasted, mine }) {
      const t = mayAnswer(id);
      if (plays.size >= 2) throw new Error('too_many');
      const used = files.map((file) => { const known = fileOf({ chat: id, file: file.id }); if (known.state === 'failed') throw new Error('bad_request'); return { id: file.id, from: known.pages && (file.from ?? 1), to: known.pages && (file.to ?? known.pages), of: known.pages }; });
      for (const file of used) say({ t: 'file', file: { ...fileOf({ chat: id, file: file.id }), sent: true } });
      if (replace && node(t, replace)?.message.role !== 'user') throw new Error('gone');
      const question = { id: nextId('m'), role: 'user', at: Date.now(), text, files: used, pasted: strange({ text, pasted: pasted?.filter((piece) => text.includes(piece)) }) };
      Object.assign(question, { mine: Boolean(mine?.length) && !question.pasted.length, unopened: closed(id, question.pasted) });
      const answer = newAnswer(t, 'same');
      t.draft = '';
      if (replace) {
        t.tree.push({ message: question, parent: node(t, replace).parent }, { message: answer, parent: question.id });
        t.leaf = answer.id;
        say({ t: 'path', snapshot: snapshot(id) });
      } else {
        const one = (message) => ({ ...message, ver: { at: 1, of: 1, ids: [message.id] } });
        say({ t: 'message', chat: id, message: one(question) }, { t: 'message', chat: id, message: one(answer) });
      }
      if (t.chat.empty) chat(id, { empty: false, title: plain(text).split(' ').slice(0, 6).join(' ') || used.length + ' files' });
      start(id, answer.id, text);
      return { question: question.id, answer: answer.id };
    },
    again({ chat: id, message, how, own }) {
      const t = mayAnswer(id);
      const old = node(t, message);
      if (old?.message.role !== 'model') throw new Error('gone');
      if (own) Object.assign(node(t, old.parent).message, { pasted: [], mine: true, unopened: [] });
      const answer = newAnswer(t, how);
      const step = how === 'more' ? 1 : how === 'less' ? -1 : 0;
      if (step) chat(id, { thinking: LEVELS[Math.min(3, Math.max(0, LEVELS.indexOf(t.chat.thinking) + step))] });
      t.tree.push({ message: answer, parent: old.parent });
      if (!old.message.text) t.tree.splice(t.tree.indexOf(old), 1);
      t.leaf = answer.id;
      say({ t: 'path', snapshot: snapshot(id) });
      start(id, answer.id, node(t, old.parent).message.text.replace(/\b(?:error \w+|cut|length)\b/g, ''), how);
      return { answer: answer.id };
    },
    more({ chat: id, message }) {
      const t = mayAnswer(id);
      const old = node(t, message)?.message;
      if (old?.role !== 'model' || message !== t.leaf) throw new Error('not_now');
      const { end, error, ...rest } = shown(t, node(t, message));
      say({ t: 'message', chat: id, message: rest });
      start(id, message, 'short');
      return { answer: message };
    },
    stop: ({ chat: id }) => { find(id); return { stopped: stop(id) }; },
    enough({ chat: id }) {
      const { live } = find(id);
      if (!live.research) return { enough: false };
      if (plays.has(id)) plays.get(id).enough = true;
      say({ t: 'live', live: { ...live, research: false } });
      return { enough: true };
    },
    find({ text, limit = 50 }) {
      const wanted = text.toLowerCase();
      const hits = Object.values(world.talks).filter((t) => !t.chat.temporary).flatMap((t) => {
        const visible = new Set(pathOf(t).map((message) => message.id));
        return t.tree.flatMap(({ message }) => {
          const at = message.text.toLowerCase().indexOf(wanted);
          if (at < 0) return [];
          const from = Math.max(0, at - 40);
          return [{ chat: t.chat.id, title: t.chat.title, message: message.id, role: message.role, at: message.at, before: plain(message.text.slice(from, at)) + (/\s$/.test(message.text.slice(from, at)) ? ' ' : ''), match: message.text.slice(at, at + text.length), after: message.text.slice(at + text.length, at + text.length + 80).replace(/\s+/g, ' '), seen: visible.has(message.id) }];
        });
      }).sort((a, b) => b.at - a.at);
      return { hits: hits.slice(0, limit), more: hits.length > limit };
    },
    copy: ({ chat: id }) => { if (id) find(id); return { copied: true }; },
    save: ({ chat: id }) => { find(id); return { saved: true }; },
    link: () => ({ opened: true }),
    'file.pick': ({ chat: id }) => { const t = find(id); return { files: [addFile(id, NEW_FILES[t.files.length % NEW_FILES.length])], refused: t.files.length === 2 ? [{ name: 'server.key', code: 'file_secret' }] : [] }; },
    'file.paste': ({ chat: id, mime, base64 }) => { find(id); return { files: [addFile(id, { name: `Picture.${mime.slice(6)}`, kind: 'picture', size: Math.floor(base64.length * 0.75), pages: 0 })], refused: [] }; },
    'file.remove'(body) { const file = fileOf(body); if (file.sent) throw new Error('not_now'); const t = talk(body.chat); t.files = t.files.filter((known) => known !== file); chat(body.chat, { files: t.files.length }); return { removed: true }; },
    'file.scan'(body) {
      const file = fileOf(body);
      if (!file.noText) throw new Error('not_now');
      const reading = { ...file, state: 'reading', error: undefined, done: 0 };
      run(async () => { await sleep(wait * 8); say({ t: 'file', file: { ...file, error: undefined, state: 'ready', done: file.pages, fits: file.pages, noText: Math.max(0, file.noText - 100) } }); });
      say({ t: 'file', file: reading });
      return reading;
    },
    'file.page'(body) {
      const file = fileOf(body);
      const page = file.pages ? body.page ?? 1 : 0;
      if (page > file.pages) throw new Error('gone');
      const text = pageText(file, page || 1);
      return { page, of: file.pages, text, passage: passageOf(text, body.near) };
    },
    'file.picture'(body) { const file = fileOf(body); return world.picture(file, body.page ?? 0, file.kind === 'picture' ? '' : pageText(file, body.page ?? 1), body.passage, body.small); },
    'file.use'(body) { const file = fileOf(body); if (!file.sent) throw new Error('not_now'); say({ t: 'file', file: { ...file, kept: body.use, out: !body.use } }); return fileOf(body); },
    'file.open': (body) => { fileOf(body); return { opened: true }; },
    'web.picture'({ chat: id, n, k }) {
      const picture = find(id).sources.find((entry) => entry.n === n)?.pictures?.find((entry) => entry.k === k);
      if (!picture) throw new Error('gone');
      return paint(picture);
    },
    'web.page'({ chat: id, n, near }) {
      const source = find(id).sources.find((entry) => entry.n === n);
      if (!source) throw new Error('gone');
      const text = source.read ? WEB_PAGES[source.url] ?? source.snippet : source.snippet;
      return { source, text, passage: passageOf(text, near), cut: Boolean(source.cut) };
    },
    'prefs.set': (body) => { say({ t: 'prefs', prefs: { ...world.prefs, ...body } }); return world.prefs; },
    // As in the app: one that was not there is looked for first, and that is told. `world.found`: what the look finds instead.
    async 'omlx.find'() {
      const found = world.found ?? world.omlx;
      if (!found.own && ['missing', 'off'].includes(world.omlx.state)) { say({ t: 'omlx', omlx: { state: 'searching', models: [], ...(found.other ? { other: found.other } : {}) } }); await sleep(wait); }
      say({ t: 'omlx', omlx: found });
      return found;
    },
    'omlx.load'({ model }) {
      const set = (change) => say({ t: 'omlx', omlx: { ...world.omlx, models: world.omlx.models.map((entry) => (entry.id === model ? { ...entry, ...change } : entry)) } });
      if (!world.omlx.models.some((entry) => entry.id === model)) throw new Error('no_model');
      set({ loading: true });
      run(async () => { await sleep(wait * 20); set({ loading: false, loaded: true }); });
      return world.omlx;
    },
    'omlx.open': () => ({ opened: true }),
    'key.set': () => { say({ t: 'key', saved: true }); if (['needs-key', 'bad-key'].includes(world.omlx.state)) say({ t: 'omlx', omlx: world.ready }); return { saved: true }; },
    'search.key': ({ service, key }) => { say({ t: 'searchKey', search: { ...world.search, [service]: { saved: key !== null, error: null } } }); return world.search; },
    'voice.listen'({ chat: id }) {
      find(id);
      if (world.voice.can !== 'yes') throw new Error({ load: 'voice_load', no: 'voice_no', denied: 'voice_denied' }[world.voice.can]);
      say({ t: 'voice', voice: { ...world.voice, listening: id, reading: null } });
      run(async () => {
        const words = 'and what happens if I leave early'.split(' ');
        for (let i = 1; i <= words.length && world.voice.listening === id; i += 1) { say({ t: 'level', chat: id, level: 0.2 + (i % 4) * 0.2 }, { t: 'heard', chat: id, text: words.slice(0, i).join(' '), final: i === words.length }); await sleep(wait * 3); }
      });
      return world.voice;
    },
    'voice.stop': () => { say({ t: 'voice', voice: { ...world.voice, listening: null } }); return world.voice; },
    'voice.load'({ language }) { const known = world.voice.languages.map((entry) => (entry.id === language ? { ...entry, state: 'ready' } : entry)); say({ t: 'voice', voice: { ...world.voice, can: 'yes', languages: known } }); return world.voice; },
    'voice.read': ({ chat: id, message }) => { find(id); say({ t: 'voice', voice: { ...world.voice, listening: null, reading: { chat: id, message } } }); return world.voice; },
    'voice.quiet': () => { say({ t: 'voice', voice: { ...world.voice, reading: null } }); return world.voice; },
    'window.open': ({ chat: id }) => { find(id); return { opened: true }; },
    'window.set': ({ front }) => ({ front }),
    'window.main': () => ({ opened: true }),
    look: () => ({ taken: true }),
  };
  async function call(command, payload = {}) {
    calls.push({ command, payload: copy(payload) });
    await sleep(wait);
    if (!accepts(command, payload, { window })) throw new Error('bad_request');
    const name = command.slice(5);
    const first = name === 'hello' || name === 'open';
    if (slow && !first) return new Promise(() => {});
    if (fail && !first) throw new Error(fail);
    // In a window no command names a chat: Capiz puts in the window's own.
    return copy((await answers[name](window ? { chat: window, ...payload } : payload)) ?? null);
  }

  return {
    world, target, calls, emit, call, snapshot,
    lose: (n = 1) => { lost += n; },
    quiet: () => (running ? new Promise((resolve) => { quietWaiters.push(resolve); }) : Promise.resolve()),
  };
}
