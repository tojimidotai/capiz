// Capiz › Chat: the page's side of the bridge (CHAT-PLAN.md 7). It keeps the state that Capiz tells it. No DOM, no texts, nothing
// about how the page looks. The main page and the small window use the same engine; only `call` differs:
//
//   const engine = createEngine({ call: (command, payload) => HSNative.call(command, payload) });                                    // main page
//   const engine = createEngine({ call: (op, payload) => webkit.messageHandlers.chatWindow.postMessage({ ...payload, op }) });        // window
//   const off = engine.subscribe((note) => { … });
//   await engine.start();                              // never rejects: state.phase is 'ready', or 'failed' with state.error
//   await engine.act.open({ chat });                   // opens a chat: state.open is filled when this resolves
//   await engine.act.send({ chat, text, files });
//
// act       every command of 7.2; "chat.file.pick" is act.filePick. Resolves the command's answer and rejects with an Error whose
//           message is a code of section 8. What an answer says is in `state` before the promise resolves.
// state     phase 'waiting' | 'ready' | 'failed', error · omlx, key, search, prefs, chats, voice, window · open. Read only, shapes as
//           in 7.3. A message that changes becomes a new object and keeps its place.
// open      null | { id, loading, chat, messages, find(id), files, file(id), sources, source(n), live, firstKept, fill, draft, refused,
//           heard, level }. loading: the chat was chosen, its content is on the way.
// notes     { all: true } or { key, id?, add? }, always after the state has changed. Keys: the names in `state` and in `open`, and
//           'show' (id = chat): the main page has to open this chat. A new or changed message: 'messages' with its id; without an id
//           look at the whole list. 'text' and 'think': `add` came to the end of the message `id`.
// The rest  is explained in VIEWS.md: collect (one drawing for each picture), saveDraft, takeHeard, forgetRefused, helpOf.

export const COMMANDS = Object.freeze([
  'hello', 'open', 'new', 'set', 'delete', 'send', 'again', 'more', 'stop', 'enough', 'find', 'copy', 'save', 'link',
  'file.pick', 'file.paste', 'file.remove', 'file.scan', 'file.page', 'file.picture', 'file.use', 'file.open',
  'web.page', 'web.picture', 'prefs.set', 'omlx.find', 'omlx.load', 'omlx.open', 'key.set', 'search.key',
  'voice.listen', 'voice.stop', 'voice.load', 'voice.read', 'voice.quiet', 'window.open', 'window.set', 'window.main', 'look',
]);
/** All that a small window may ask for (7.2). */
export const WINDOW_COMMANDS = Object.freeze([
  'hello', 'open', 'set', 'send', 'again', 'more', 'stop', 'enough', 'copy', 'link', 'file.pick', 'file.paste', 'file.remove', 'file.picture', 'file.page',
  'web.page', 'web.picture', 'voice.listen', 'voice.stop', 'voice.read', 'voice.quiet', 'window.set', 'window.main', 'omlx.find',
]);
/** All that the page on the owner's phone may ask for (ChatRule.phone in ChatTypes.swift). `copy`, `link`, `file.pick` and `file.paste` are done on the phone itself (phone.mjs). */
export const PHONE_COMMANDS = Object.freeze([
  'hello', 'open', 'new', 'set', 'delete', 'send', 'again', 'more', 'stop', 'enough', 'find', 'file.page', 'file.picture', 'file.use', 'file.remove', 'file.scan',
  'web.page', 'web.picture', 'omlx.find', 'omlx.load', 'prefs.set',
]);
const actionName = (command) => command.replace(/\.([a-z])/g, (_, letter) => letter.toUpperCase());

/** What the button of an error does (section 8): a command, or something that the page does itself. */
const HELP = Object.freeze({
  omlx_missing: 'chat.omlx.find', omlx_off: 'chat.omlx.open', omlx_other: 'chat.omlx.open', needs_key: 'chat.key.set', bad_key: 'chat.key.set',
  no_model: 'page:model', not_loaded: 'chat.omlx.load', loading: 'chat.again', busy: 'chat.again', too_many: 'chat.again', no_memory: 'page:model',
  model_refused: 'page:model', too_long: 'page:edit', cut: 'chat.more', model_error: 'chat.again', no_eyes: 'page:model', file_empty: 'chat.file.scan',
  web_busy: 'chat.again', web_none: 'chat.again', web_setup: 'chat.omlx.open', web_full: 'chat.omlx.open', web_key: 'chat.again', web_used: 'chat.again',
  page_none: 'chat.link', page_kind: 'chat.link', page_gone: 'chat.link', page_refused: 'chat.link', page_slow: 'chat.link', page_empty: 'chat.link',
  voice_load: 'chat.voice.load', offline: 'page:again', no_space: 'page:again',
});
/**
 * null: the text says it all. In a small window what it may not do itself becomes "chat.window.main" (the button "Open in Capiz"). On the phone
 * nothing can be done about what only this Mac can do.
 */
export function helpOf(code, { small = false, phone = false } = {}) {
  const does = Object.hasOwn(HELP, code) ? HELP[code] : null;
  if (phone && does) return does.startsWith('page:') || does === 'chat.link' || PHONE_COMMANDS.includes(does.slice(5)) ? does : null;
  if (!small || !does) return does;
  // There is no choice of models in the window either.
  const here = does.startsWith('page:') ? does !== 'page:model' : WINDOW_COMMANDS.includes(does.slice(5));
  return here ? does : 'chat.window.main';
}

// ---------- what Capiz would refuse although the person did nothing wrong ----------
/** The beginning, at most `size` letters as JavaScript counts them, never half a letter. */
const cut = (text, size) => (text.length > size ? text.slice(0, size).replace(/[\ud800-\udbff]$/, '') : text);
/** One line, for names and titles. */
export const oneLine = (text, size) => cut(String(text).toWellFormed().replace(/[\s\p{Cc}]+/gu, ' ').trim(), size).trim();
/** The address that would really open, '' if Capiz opens none like it. Show this one: a look-alike letter then stands there as "xn--". */
export function linkOf(href) {
  let url;
  try { url = new URL(String(href)); } catch { return ''; }
  if (!['http:', 'https:', 'mailto:'].includes(url.protocol) || url.username || url.password || (url.protocol === 'mailto:' && !url.pathname)) return '';
  // The letters that `ChatField.link` takes: only what can be seen, and only ASCII.
  return url.href.length <= 2048 && /^[!-~]+$/.test(url.href) ? url.href : '';
}
const isStyle = (value) => {
  if (typeof value !== 'string' || value.length > 200 || /[\p{Cc}\u2028\u2029]/u.test(value) || (value && !value.trim())) return false;
  const plain = value.replace(/[^\0-\x7f]/g, '').toLowerCase();
  return !/[;{}\\]/.test(plain) && !['url(', 'src(', 'image(', 'image-set(', '/*', '<!--'].some((part) => plain.includes(part));
};
/** Only values that Capiz takes. */
export const lookBody = (body) => ({ ...body, vars: Object.fromEntries(Object.entries(body.vars).filter(([name, value]) => /^--[a-z0-9-]{1,60}$/.test(name) && isStyle(value)).slice(0, 120)) });
const PREPARE = {
  set: (body) => (typeof body.title === 'string' ? { ...body, title: oneLine(body.title, 120) } : body),
  // The same file twice in one question would be refused.
  send: (body) => (body.files ? { ...body, files: body.files.filter((file, i, all) => all.findIndex((other) => other.id === file.id) === i) } : body),
  find: (body) => ({ ...body, text: cut(body.text, 200) }),
  link: (body) => ({ ...body, url: linkOf(body.url) }),
  filePage: (body) => (typeof body.near === 'string' ? { ...body, near: cut(body.near, 1000) } : body),
  // A page without a fitting passage has `passage: null`, and that is how it comes back here.
  filePicture: ({ passage, ...body }) => (passage ? { ...body, passage } : body),
  webPage: (body) => (typeof body.near === 'string' ? { ...body, near: cut(body.near, 1000) } : body),
  look: lookBody,
  voiceRead(body) {
    let left = 200000;
    return { ...body, parts: body.parts.filter((part) => part.trim()).slice(0, 2000).filter((part) => (left -= part.length) >= 0) };
  },
};
/** Half letters (`slice` can leave them) become "\ufffd", everywhere in a payload. */
function whole(value) {
  if (typeof value === 'string') return value.toWellFormed();
  if (Array.isArray(value)) return value.map(whole);
  return value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, whole(entry)])) : value;
}

/** After a missing batch everything is asked for again, but not more often than this. */
const AGAIN_MS = 1000;
/** Batches that may wait while `chat.hello` is under way (a minute's worth). */
const EARLY_MAX = 1200;
/** `chat.set` takes a draft once a second. */
const DRAFT_MS = 1000;
const SURE_MS = 20_000;

const byId = (list, id) => list.find((entry) => entry.id === id);
const without = (list, gone) => { for (let i = list.length - 1; i >= 0; i -= 1) if (gone(list[i])) list.splice(i, 1); };
function put(list, value, same = (entry) => entry.id === value.id) {
  const i = list.findIndex(same);
  if (i >= 0) list[i] = value; else list.push(value);
}
const resting = (chat) => ({ chat, phase: 'idle', since: 0, message: null, read: null, quiet: false, research: false, speed: null });

export function createEngine({ call, target = globalThis, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  const state = { phase: 'waiting', error: null, omlx: null, key: null, search: null, prefs: null, chats: [], voice: null, window: null, open: null };
  const listeners = new Set();
  function note(entry) {
    for (const fn of [...listeners]) {
      try { fn(entry); } catch (error) { console.warn('Capiz Chat: a listener failed', error); }
    }
  }
  const set = (key, value) => { state[key] = value; note({ key }); };

  // ---------- commands ----------
  async function send(command, payload = {}) {
    // A key "op" would replace the command's name (7.1), and a key without a value would count as an unknown one.
    if (Object.hasOwn(payload, 'op')) throw new Error('bad_request');
    try { return await call(command, whole(payload)); } catch (error) { throw new Error(String(error?.message ?? error)); }
  }

  // ---------- the open chat ----------
  /** How often each chat came as a whole. */
  const seen = new Map();
  /** `before`: the same chat until now. What Capiz does not tell in a snapshot is kept from it. */
  function makeOpen(id, snapshot = null, before = null) {
    const messages = [...(snapshot?.messages ?? [])];
    const at = new Map(messages.map((message, index) => [message.id, index]));
    const files = [...(snapshot?.files ?? [])];
    const sources = [...(snapshot?.sources ?? [])];
    return {
      id,
      loading: !snapshot,
      messages,
      files,
      sources,
      live: snapshot?.live ?? resting(id),
      firstKept: snapshot?.firstKept ?? null,
      fill: snapshot?.fill ?? [],
      draft: snapshot?.draft ?? '',
      refused: before?.refused ?? [],
      heard: before?.heard ?? { done: '', now: '' },
      level: before?.level ?? 0,
      get chat() { return byId(state.chats, id); },
      find: (messageId) => messages[at.get(messageId)] ?? null,
      file: (fileId) => byId(files, fileId) ?? null,
      source: (n) => sources.find((source) => source.n === n) ?? null,
      put(message) {
        if (at.has(message.id)) messages[at.get(message.id)] = message;
        else { at.set(message.id, messages.length); messages.push(message); }
      },
    };
  }
  /** The open chat if `id` is it. Everything that is only for the open one goes through here. */
  const here = (id) => (state.open && state.open.id === id ? state.open : null);
  const PARTS = ['open', 'chats', 'chat', 'messages', 'files', 'sources', 'live', 'room', 'draft'];

  /** `chat` null closes. */
  let opens = 0;
  function shut() {
    opens += 1;
    if (state.open) set('open', null);
  }
  /** Only the last call counts: when somebody clicks through chats, late answers of earlier ones change nothing. */
  async function open({ chat, message }) {
    flushDraft();
    opens += 1;
    const mine = opens;
    // Another version of the same chat: what stands there stays until the new one is here.
    if (!here(chat)) set('open', chat ? makeOpen(chat) : null);
    let snapshot;
    try { snapshot = await send('chat.open', { chat, message }); } catch (error) {
      if (mine === opens && (state.open?.loading || error.message === 'gone')) shut();
      throw error;
    }
    if (mine === opens && snapshot) take(snapshot);
    return snapshot;
  }
  /** The whole chat as Capiz has it now. What came for it before this is part of it. */
  function take(snapshot) {
    seen.set(snapshot.chat.id, (seen.get(snapshot.chat.id) ?? 0) + 1);
    putChat(snapshot.chat);
    state.open = makeOpen(snapshot.chat.id, snapshot, here(snapshot.chat.id));
    // What was typed a moment ago is newer than what Capiz knew when it wrote this.
    const typed = [waiting, flying, asked].find((draft) => draft?.chat === snapshot.chat.id);
    if (typed) state.open.draft = typed.text;
    for (const key of PARTS) note({ key });
  }
  const putChat = (chat) => put(state.chats, chat);
  function chatChanged(chat) {
    putChat(chat);
    note({ key: 'chats' });
    if (here(chat.id)) note({ key: 'chat' });
  }
  function chatGone(id) {
    without(state.chats, (chat) => chat.id === id);
    if (waiting?.chat === id) forgetDraft();
    note({ key: 'chats' });
    if (here(id)) shut();
  }

  // ---------- the draft ----------
  let waiting = null;                  // { chat, text } that Capiz does not know yet
  let timer = null;
  let sent = -Infinity;
  let flying = null;                   // the same, on its way to Capiz
  let asked = null;                    // the same, on its way as a question: Capiz gets it as a draft again only if the question did not arrive
  function forgetDraft() { waiting = null; clearTimer(timer); timer = null; }
  function flushDraft() {
    if (!waiting) return;
    const { chat, text } = waiting;
    forgetDraft();
    sent = now();
    // It is only a draft: the next letter sends it again.
    const mine = { chat, text };
    flying = mine;
    // On the phone the way to Capiz can break: then it waits for the next hello.
    send('chat.set', { chat, draft: text }).catch((error) => { if (error.message === 'away' && flying === mine) waiting ??= mine; }).then(() => { if (flying === mine) flying = null; });
  }
  /** What stands in the field of the open chat, as often as it changes. It is sent once a second, and before another chat opens. */
  function saveDraft(text) {
    if (!state.open || state.open.loading) return;
    const value = cut(text, 200000);
    if (value === state.open.draft) return;
    // The first letter and the last one: other parts of the page look at whether something was begun.
    if (!value !== !state.open.draft) note({ key: 'draft' });
    state.open.draft = value;
    waiting = { chat: state.open.id, text: value };
    timer ??= setTimer(flushDraft, Math.max(0, sent + DRAFT_MS - now()));
  }

  // ---------- events (7.4) ----------
  const grow = (part) => (e) => {
    const message = here(e.chat)?.find(e.message);
    if (!message) return;
    state.open.put({ ...message, [part]: (message[part] ?? '') + e.add });
    note({ key: part === 'text' ? 'text' : 'think', id: e.message, add: e.add });
  };
  /** How often each file was told about, so that a slow answer does not take a file back to how it was. */
  const told = new Map();
  const inOpen = (id, change, ...keys) => { const chat = here(id); if (!chat) return; change(chat); for (const key of keys) note({ key }); };
  const on = {
    omlx: (e) => set('omlx', e.omlx),
    key: (e) => set('key', { saved: e.saved }),
    searchKey: (e) => set('search', e.search),
    prefs: (e) => set('prefs', e.prefs),
    chat: (e) => chatChanged(e.chat),
    chatGone: (e) => chatGone(e.chat),
    path(e) { if (here(e.snapshot.chat.id)) take(e.snapshot); },
    message: (e) => inOpen(e.chat, (chat) => { chat.put(e.message); note({ key: 'messages', id: e.message.id }); }),
    text: grow('text'),
    think: grow('thinking'),
    live(e) {
      // `chat` does not come for a new phase, so the list learns it here.
      const known = byId(state.chats, e.live.chat);
      if (known && known.phase !== e.live.phase) chatChanged({ ...known, phase: e.live.phase });
      inOpen(e.live.chat, (chat) => { chat.live = e.live; }, 'live');
    },
    sources: (e) => inOpen(e.chat, (chat) => {
      for (const source of e.sources) put(chat.sources, source, (entry) => entry.n === source.n);
      chat.sources.sort((a, b) => a.n - b.n);
    }, 'sources'),
    room: (e) => inOpen(e.chat, (chat) => { chat.firstKept = e.firstKept; chat.fill = e.fill; }, 'room'),
    draft: (e) => inOpen(e.chat, (chat) => { forgetDraft(); chat.draft = e.text; }, 'draft'),
    file(e) {
      told.set(e.file.id, (told.get(e.file.id) ?? 0) + 1);
      inOpen(e.file.chat, (chat) => put(chat.files, e.file), 'files');
    },
    refused: (e) => refuse(e.chat, e.files),
    voice: (e) => set('voice', e.voice),
    heard: (e) => inOpen(e.chat, (chat) => {
      const { done } = chat.heard;
      chat.heard = e.final ? { done: done && e.text && !/^\s/.test(e.text) && !/\s$/.test(done) ? `${done} ${e.text}` : done + e.text, now: '' } : { done, now: e.text };
    }, 'heard'),
    level: (e) => inOpen(e.chat, (chat) => { chat.level = e.level; }, 'level'),
    show: (e) => note({ key: 'show', id: e.chat }),
    window: (e) => set('window', { ...state.window, front: e.front, look: e.look }),
  };
  function refuse(id, files) { if (files.length) inOpen(id, (chat) => { chat.refused = [...chat.refused, ...files]; }, 'refused'); }

  // ---------- batches ----------
  let seq = null;                      // the number of the last batch; null while `chat.hello` is not answered
  let greeting = null;                 // the running `chat.hello`
  let early = [];
  let greeted = -Infinity;
  let again = false;

  /** Called by Capiz. It never throws, because Capiz sends the next batch only after this one was taken. */
  function push(batch) {
    if (seq === null) {
      if (greeting && early.length < EARLY_MAX) early.push(batch);
      return;
    }
    if (batch?.seq !== seq + 1) { missed(); return; }
    seq = batch.seq;
    for (const event of batch.events ?? []) {
      // Only the kind is written down: an event can hold words of a chat.
      try { if (Object.hasOwn(on, event.t)) on[event.t](event); } catch { console.warn(`Capiz Chat: an event "${event?.t}" was not understood`); }
    }
  }
  /** A batch is missing: ask for everything again, after a hello that is still running. */
  function missed() {
    seq = null;
    if (greeting) { again = true; return; }
    const wait = greeted + AGAIN_MS - now();
    if (wait > 0) setTimer(() => start(), wait); else void start();
  }

  let greets = 0;
  async function greet() {
    greets += 1;
    const mine = greets;
    seq = null;
    early = [];
    greeted = now();
    if (state.phase === 'failed') { state.phase = 'waiting'; state.error = null; note({ all: true }); }
    let hello;
    try {
      hello = await send('chat.hello');
      if (mine !== greets) return;
      const chats = [...hello.chats];
      for (const key of ['omlx', 'key', 'search', 'prefs', 'voice', 'window']) state[key] = hello[key];
      state.chats = chats;
    } catch (error) {
      if (mine !== greets) return;
      state.phase = 'failed';
      state.error = error.message;
      note({ all: true });
      return;
    }
    state.phase = 'ready';
    state.error = null;
    seq = hello.seq;
    note({ all: true });
    const late = early;
    early = [];
    for (const batch of late) if (batch?.seq > hello.seq) push(batch);
    // Its failure is not news: the chat is gone, and then nothing is open any more.
    if (state.open) await open({ chat: state.open.id }).catch(() => {});
    if (mine !== greets) return;
    if (waiting) timer ??= setTimer(flushDraft, DRAFT_MS);
    unsure?.();
  }
  const door = { push };
  /** anew: the way to Capiz is another one (phone.mjs). A hello that still runs belongs to the old one, and Capiz tells nothing before it has heard one. */
  function start({ anew = false } = {}) {
    target.__hsLocalChat = door;
    if (anew) { greeting = null; again = false; }
    if (!greeting) {
      const mine = greet().finally(() => {
        if (greeting !== mine) return;
        greeting = null;
        if (again) { again = false; missed(); }
      });
      greeting = mine;
    }
    return greeting;
  }
  /**
   * The way to Capiz broke while a question was on it (only on the phone). Whether it arrived stands in the chat, as soon as Capiz can be asked again.
   * Without this the question would look as if it was not sent, and be asked twice.
   */
  let unsure = null;
  const arrived = ({ chat, text }, before) => new Promise((resolve) => {
    const end = (answer) => { clearTimer(patience); unsure = null; resolve(answer); };
    const patience = setTimer(() => end(null), SURE_MS);
    unsure = () => {
      const messages = here(chat)?.messages ?? [];
      const at = messages.findIndex((message) => message.role === 'user' && !before.has(message.id) && message.text.trim() === text.trim());
      end(at < 0 ? null : { question: messages[at].id, answer: messages[at + 1]?.id ?? '' });
    };
  });

  // ---------- what the answers say ----------
  const taken = (answer, { chat }, before) => {
    // An event can be faster than the answer: then the file that is known is the newer one. So can the whole chat, after which only events count.
    const old = (seen.get(chat) ?? 0) !== before.seen;
    for (const file of answer.files) if (!old && (told.get(file.id) ?? 0) === (before.get(file.id) ?? 0)) inOpen(chat, (known) => put(known.files, file), 'files');
    refuse(chat, answer.refused);
  };
  const oneFile = (answer, payload, before) => taken({ files: [answer], refused: [] }, payload, before);
  const setVoice = (answer) => set('voice', answer);
  const setOmlx = (answer) => set('omlx', answer);
  const answered = {
    new: chatChanged,
    set: chatChanged,
    delete(answer, { chat }) { if (answer.removed) chatGone(chat); },
    send(answer, { chat }) { inOpen(chat, (known) => { if (waiting?.chat === chat) forgetDraft(); known.draft = ''; }, 'draft'); },
    filePick: taken,
    filePaste: taken,
    fileRemove(answer, { chat, file }) { if (answer.removed) inOpen(chat, (known) => without(known.files, (entry) => entry.id === file), 'files'); },
    fileScan: oneFile,
    fileUse: oneFile,
    prefsSet: (answer) => set('prefs', answer),
    omlxFind: setOmlx,
    omlxLoad: setOmlx,
    keySet: (answer) => set('key', answer),
    searchKey: (answer) => set('search', answer),
    voiceListen: setVoice,
    voiceStop: setVoice,
    voiceLoad: setVoice,
    voiceRead: setVoice,
    voiceQuiet: setVoice,
    windowSet: (answer) => set('window', { ...state.window, front: answer.front }),
  };

  const act = Object.fromEntries(COMMANDS.map((command) => {
    const name = actionName(command);
    return [name, async (payload = {}) => {
      const before = Object.assign(new Map(told), { seen: seen.get(payload.chat) ?? 0 });
      const body = PREPARE[name]?.(payload) ?? payload;
      // A draft that is still waiting must not come back after its question was sent.
      if (name === 'send' && waiting?.chat === body.chat) { asked = waiting; forgetDraft(); }
      if (name === 'send' && flying?.chat === body.chat) flying = null;
      const mine = asked;
      const known = name === 'send' ? new Set(here(body.chat)?.messages.map((message) => message.id)) : null;
      let answer;
      try { answer = await send(`chat.${command}`, body); } catch (error) {
        answer = known && error.message === 'away' ? await arrived(body, known) : null;
        if (!answer) {
          if (name === 'send' && mine && asked === mine) {
            asked = null;
            waiting ??= mine;
            timer ??= setTimer(flushDraft, DRAFT_MS);
          }
          throw error;
        }
      }
      if (name === 'send' && asked === mine) asked = null;
      answered[name]?.(answer, body, before);
      return answer;
    }];
  }));
  Object.assign(act, { open, hello: () => start() });
  Object.freeze(act);

  return {
    state,
    act,
    start,
    /** The same as `act`, by the command's own name ("chat.file.pick"). */
    call: async (command, payload) => {
      const name = command.replace(/^chat\./, '');
      if (!COMMANDS.includes(name)) throw new Error('bad_request');
      return act[actionName(name)](payload);
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    saveDraft,
    /** Something was typed that Capiz does not have yet: it would be lost with this page. */
    get pending() { return Boolean(waiting || flying || asked); },
    /** Spoken words: `done` stays and is given once, `now` may still change (show it, but do not keep it). */
    takeHeard() {
      const heard = state.open?.heard ?? { done: '', now: '' };
      if (state.open) state.open.heard = { done: '', now: heard.now };
      return heard;
    },
    /** The files that were refused have been read (open.refused is empty then). */
    forgetRefused() { if (state.open?.refused.length) { state.open.refused = []; note({ key: 'refused' }); } },
    stop() {
      flushDraft();
      listeners.clear();
      if (target.__hsLocalChat === door) delete target.__hsLocalChat;
    },
  };
}

// ---------- from notes to drawings ----------
/** What changed since the last drawing. `has('live', 'messages')` is true when one of them did, or when everything has to be drawn. */
export class Note {
  constructor() { this.all = false; this.keys = new Set(); this.messages = new Set(); }
  has(...keys) { return this.all || keys.some((key) => this.keys.has(key)); }
  /** Whether only the end of messages grew: then `messages` holds the ones to look at. */
  get onlyGrew() { return !this.all && this.keys.size > 0 && [...this.keys].every((key) => key === 'text' || key === 'think'); }
  get empty() { return !this.all && !this.keys.size; }
  take(entry) {
    if (!entry || entry.all || !entry.key) { this.all = true; return this; }
    // `messages` without an id: a list that has to be looked at as a whole.
    if (entry.key === 'messages' && !entry.id) this.keys.add('path');
    this.keys.add(entry.key);
    if (entry.id && ['messages', 'text', 'think'].includes(entry.key)) this.messages.add(entry.id);
    return this;
  }
}

/**
 * Ties an engine to a page: `draw(note)` runs at most once for each picture. While `paused()` says that the page is hidden nothing is drawn
 * and nothing is kept, only that all of it has to be drawn: the page calls redraw() when it is back. `heard(entry)` gets every single
 * note, also then (for the sidebar's dot and for 'show'). take(entry): a note that does not come from the engine.
 */
export function collect(engine, { draw, heard = () => {}, paused = () => false, onFrame = (fn) => requestAnimationFrame(fn) }) {
  let note = new Note();
  let queued = false;
  function flush() {
    queued = false;
    if (note.empty || paused()) return;
    const now = note;
    note = new Note();
    draw(now);
  }
  function take(entry) {
    if (paused()) { note = new Note().take({ all: true }); return; }
    note.take(entry);
    if (!queued) { queued = true; onFrame(flush); }
  }
  const off = engine.subscribe((entry) => { take(entry); heard(entry); });
  return { flush, take, redraw() { note.take({ all: true }); flush(); }, stop: off };
}
