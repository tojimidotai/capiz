// Capiz › Chat on the owner's phone: the line to Capiz on the Mac (docs/phone.md). No DOM and no texts.
//
//   const line = createLine({ keys: keyStore(indexedDB), onPage, onBatch, onState });
//   await line.begin();                      // 'new': this phone has to be paired first
//   await line.pair(code, name);             // rejects with an Error whose message is a code: code_wrong, code_gone, too_many, away
//   await line.call('chat.open', { chat });  // as the bridge of the main page does it
//   await line.file({ chat, name, blob });    // a photo or a file of the phone
//
// The phone makes a pair of keys. The private one can't be read, not even by this page, and never leaves the phone. With it the phone signs a number that
// Capiz made up a moment ago, and gets a pass for some hours, which stands in no file and in no cookie. One request stays open: through it Capiz says what
// happens. It has a number (`page`) that goes with every command, and when it breaks the page asks for everything again.

const KEY = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
/** Capiz sends something at least every 20 seconds. */
const SILENT_MS = 50_000;
/** After this the phone was asleep, and the line is looked at when it wakes up. */
const STALE_MS = 24_000;
const WAIT_MS = 12_000;
const LONGEST_MS = 10_000;
/** A file goes in pieces, larger ones the faster they arrive: Capiz waits 15 seconds for one, and takes 1 MB at most. */
const PIECE = { first: 256 * 1024, least: 64 * 1024, most: 1024 * 1024, fast: 1500, slow: 4000 };
const PIECE_TRIES = 6;
/** These only look, so they can be asked twice. For all others nobody knows whether the first one arrived. */
const LOOKS = new Set(['chat.hello', 'chat.open', 'chat.find', 'chat.file.page', 'chat.file.picture', 'chat.web.page', 'chat.web.picture', 'chat.omlx.find']);

const text64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fail = (code, status = 0) => Object.assign(new Error(code), { status });

/** One entry: { pair, phone }. A CryptoKey is stored as it is, without its content. */
export function keyStore(db) {
  const open = () => new Promise((resolve, reject) => {
    const ask = db.open('capiz-phone', 1);
    ask.onupgradeneeded = () => ask.result.createObjectStore('me');
    ask.onsuccess = () => resolve(ask.result);
    ask.onerror = () => reject(ask.error);
  });
  async function run(mode, use) {
    const base = await open();
    try {
      return await new Promise((resolve, reject) => {
        const work = base.transaction('me', mode);
        const ask = use(work.objectStore('me'));
        work.oncomplete = () => resolve(ask.result);
        work.onerror = work.onabort = () => reject(work.error);
      });
    } finally { base.close(); }
  }
  return { get: () => run('readonly', (store) => store.get('me')), set: (value) => run('readwrite', (store) => store.put(value, 'me')) };
}

/**
 * Did the owner type this address himself? As on the Mac (ChatMessage.own): what he pasted is a stranger's text, and if nobody knows, only a short line counts
 * as typed. Then a link of the model to the same address opens without a question.
 */
/** Is the open page of another version than the one that Capiz gives out now? `start`: "/a…/studio/…/phone.html". Only the part with the letters of the version counts. */
export function isOld(start, path) {
  const version = (text) => /^\/a[0-9a-f]{16}\//.exec(text ?? '')?.[0];
  return Boolean(version(start) && version(path) && version(start) !== version(path));
}
export function isTyped({ role, text, pasted = [], mine = false }, url) {
  if (role !== 'user' || (!pasted.length && !mine && (text.length > 300 || /\n/.test(text)))) return false;
  const short = url.replace(/\/$/, '');
  // The longest first, so that nothing of it is left if a shorter one is a part of it.
  const own = [...pasted].sort((a, b) => b.length - a.length).reduce((left, piece) => (piece ? left.replaceAll(piece, '\n') : left), text);
  return own.split(/\s+/).map((word) => word.replace(/^[<>()[\]"'.,;!?]+|[<>()[\]"'.,;!?]+$/g, '')).some((word) => word === url || word === short);
}

const plain64 = (bytes) => { let out = ''; for (let at = 0; at < bytes.length; at += 32_768) out += String.fromCharCode(...bytes.subarray(at, at + 32_768)); return btoa(out); };

/** "abcd efgh" → "ABCDEFGH", without what no code has. */
export const plainCode = (typed) => String(typed).toUpperCase().replace(/[^A-HJKMNP-Z2-9]/g, '').slice(0, 8);

/**
 * The code in the address. The icon on the Home Screen keeps the address of the day on which it was made, and the code in it is good for one phone and ten minutes.
 * So a phone that was paired before gets none of it: it would only stand in the way of the new one. `dead`: the last one that was used or refused here.
 */
export function codeOf(hash, { atHome, wasPaired, dead = '' }) {
  const code = plainCode(hash.slice(1));
  return (atHome && wasPaired) || code === dead ? '' : code;
}

/** What stands between two empty lines: `take(value)` for each "data:" line. A line that begins with ":" only says that Capiz is there. */
export function createReader(take) {
  let rest = '';
  return (more) => {
    rest += more;
    for (let end = rest.indexOf('\n\n'); end >= 0; end = rest.indexOf('\n\n')) {
      const piece = rest.slice(0, end);
      rest = rest.slice(end + 2);
      if (piece.startsWith('data: ')) take(JSON.parse(piece.slice(6)));
    }
  };
}

/**
 * onState   'new' (has to be paired) | 'joining' | 'on' | 'away' (the Mac does not answer) | 'refused' (Capiz lets nobody in this way)
 * onPage    a new line is there: the page has to say hello again. onBatch: what Capiz tells (engine.mjs, push).
 */
export function createLine({ keys, onPage, onBatch, onState = () => {}, host = location.host, web = globalThis, crypto = globalThis.crypto, now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let me = null;
  let refused = null;                  // the key that Capiz does not know: another Capiz on the Mac may, as soon as it has the phone again
  let [pairing, asking] = [false, false];
  let wasPaired = false;               // this phone had a key once, also if Capiz does not know it any more
  let pass = '';
  let state = '';
  let page = '';                       // the number of the open line
  let known = '';                      // the line on which Capiz has answered `chat.hello`
  let heard = 0;                       // when something came last
  let running = false;
  let cut = null;                      // ends the open request
  let wake = () => {};                 // ends the pause before the next try
  const waiting = new Set();

  const say = (next) => { if (next !== state) { state = next; onState(next); } };
  /** Resolves with the number of the line as soon as `which()` has one. */
  const settle = () => { for (const look of [...waiting]) look(); };
  const until = (which, patience = WAIT_MS) => new Promise((resolve, reject) => {
    const timer = Number.isFinite(patience) ? setTimer(() => { waiting.delete(look); reject(fail('away')); }, patience) : null;
    const look = () => {
      const value = which();
      if (!value) return;
      waiting.delete(look);
      clearTimer(timer);
      resolve(value);
    };
    waiting.add(look);
    look();
  });

  // ---------- asking ----------
  async function post(path, body, more = {}, signal = undefined) {
    let answer;
    try {
      answer = await web.fetch(path, {
        method: 'POST', body: JSON.stringify(body), cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
        headers: { 'content-type': 'application/json', 'x-capiz': '1', ...(pass ? { authorization: `Bearer ${pass}` } : {}), ...more },
      });
    } catch { throw fail('away'); }
    // Tailscale answers itself while Capiz is closed.
    if (answer.status >= 500) throw fail('away', answer.status);
    return answer;
  }
  async function read(answer) {
    let value;
    try { value = await answer.json(); } catch { throw fail('away', answer.status); }
    if (value && Object.hasOwn(value, 'ok')) return value.ok;
    throw fail(String(value?.error ?? 'unknown'), answer.status);
  }
  const ask = async (path, body, more, signal) => read(await post(path, body, more, signal));
  const sign = async (words, pair) => text64(await crypto.subtle.sign(SIGN, pair.privateKey, new TextEncoder().encode(words)));

  // ---------- the pass ----------
  let entering = null;
  async function getPass({ phone, pair } = me) {
    const challenge = await ask('/api/challenge', {});
    return ask('/api/pass', { phone, challenge, proof: await sign(`capiz-phone-pass|${host}|${phone}|${challenge}`, pair) });
  }
  function enter() {
    pass = '';
    entering ??= (async () => {
      // Capiz may have been closed between the two questions, so one refusal alone says nothing.
      try { pass = await getPass(); } catch (error) { if (error.message !== 'unpaired') throw error; pass = await getPass(); }
    })().finally(() => { entering = null; });
    return entering;
  }
  async function withPass(run) {
    if (!pass) await enter();
    try { return await run(); } catch (error) { if (error.message !== 'unpaired') throw error; }
    await enter();
    return run();
  }

  // ---------- the open line ----------
  function drop() { cut?.abort(); }
  async function listen() {
    cut = new AbortController();
    const { signal } = cut;
    try {
      const answer = await withPass(async () => {
        const got = await post('/api/events', {}, {}, signal);
        return got.status === 200 ? got : read(got);
      });
      heard = now();
      const reader = answer.body.getReader();
      const letters = new TextDecoder();
      const take = createReader((value) => {
        if (value.page) { page = value.page; say('on'); settle(); onPage(value.start); } else if (page) onBatch(value);
      });
      for (;;) {
        const { done, value } = await reader.read();
        if (done || signal.aborted) return;
        heard = now();
        take(letters.decode(value, { stream: true }));
      }
    } finally {
      cut?.abort();
      page = '';
    }
  }
  async function run() {
    running = true;
    let wait = 0;
    while (running) {
      const since = now();
      let code = 'away';
      try { await listen(); } catch (error) { code = error.message; }
      if (!running) return;
      if (code === 'unpaired') { [running, refused, me] = [false, me, null]; say('new'); return; }
      say(code === 'forbidden' ? 'refused' : 'away');
      // A line that was there for a while is tried again at once.
      wait = now() - since > 5000 ? 0 : Math.min(LONGEST_MS, wait * 2 || 1000);
      await new Promise((resolve) => { const timer = setTimer(resolve, wait || 100); wake = () => { clearTimer(timer); wait = 0; resolve(); }; });
      wake = () => {};
    }
  }
  /** Does Capiz know the old key again? Without a word if it does not: somebody may be typing a code. */
  async function lookBack() {
    if (state !== 'new' || !refused || pairing || asking) return;
    asking = true;
    const known = refused;
    try {
      const got = await getPass(known);
      if (state !== 'new' || pairing) return;
      [me, pass, refused] = [known, got, null];
      say('joining');
      void run();
    } catch { /* it stays as it is */ } finally { asking = false; }
  }
  /** The phone is awake again, or has a network again. */
  function look() {
    if (!running) { void lookBack(); return; }
    if (page && now() - heard > STALE_MS) drop();
    wake();
  }
  const watch = web.setInterval?.(() => { if (page && now() - heard > SILENT_MS) drop(); }, 10_000);

  // ---------- commands ----------
  let hellos = 0;
  // Each command is a request of its own, and one can overtake another: a draft must not arrive after the question that was made of it.
  let drafts = Promise.resolve();
  async function call(command, payload = {}) {
    if (command === 'chat.send') await drafts;
    const answer = carry(command, payload);
    if (command === 'chat.set') drafts = Promise.allSettled([drafts, answer]);
    return answer;
  }
  async function carry(command, payload) {
    if (command === 'chat.hello') hellos += 1;
    const turn = hellos;
    for (let tries = 0; ; tries += 1) {
      // The page has said hello anew meanwhile, on a newer line.
      if (command === 'chat.hello' && turn !== hellos) throw fail('away');
      // After a new line `chat.hello` comes first: until then Capiz does not know what this page wants to hear.
      const mine = await (command === 'chat.hello' ? until(() => page, Infinity) : until(() => known === page && page));
      try {
        const answer = await withPass(() => ask('/api/call', { op: command, body: payload }, { 'x-capiz-page': mine }));
        if (command === 'chat.hello' && mine === page) { known = mine; settle(); }
        return answer;
      } catch (error) {
        const { message } = error;
        if (message !== 'page_gone' && message !== 'away') throw error;
        if (page === mine) drop();
        if (command !== 'chat.hello' && (tries >= 2 || (message === 'away' && !LOOKS.has(command)))) throw fail('away');
      }
    }
  }

  // ---------- files ----------
  /**
   * A photo or a file of the phone, piece by piece. onShare(0…1). → { files, refused }, as "chat.file.pick" on the Mac. A piece that is sent twice changes nothing,
   * so whatever breaks on the way is tried again; if Capiz has forgotten the first pieces meanwhile, it begins anew. signal: ends it, but not while the last piece
   * is on its way: Capiz may have the file already, so the answer says what is there.
   */
  async function file({ chat, name, blob, onShare = () => {}, signal }) {
    if (!blob.size) throw fail('file_empty');
    const upload = text64(crypto.getRandomValues(new Uint8Array(18)));
    let [at, size, failed, begun, last] = [0, PIECE.first, 0, 0, false];
    for (;;) {
      if (signal?.aborted && !last) throw fail('stopped');
      try {
        const mine = await until(() => known === page && page, 3 * WAIT_MS);
        let base64;
        try { base64 = plain64(new Uint8Array(await blob.slice(at, at + size).arrayBuffer())); } catch { throw fail('file_broken'); }
        const since = now();
        last ||= at + size >= blob.size;
        if (last) onShare(1);
        const answer = await withPass(() => ask('/api/file', { upload, chat, name, size: blob.size, at, base64 }, { 'x-capiz-page': mine }, last ? undefined : signal));
        if (answer.files) return answer;
        // Capiz may have more of it than this page knows.
        at = Math.min(Number.isInteger(answer.at) ? answer.at : at + size, blob.size);
        const took = now() - since;
        size = took < PIECE.fast ? Math.min(size * 2, PIECE.most) : took > PIECE.slow ? Math.max(size / 2, PIECE.least) : size;
        failed = 0;
        onShare(at / blob.size);
      } catch (error) {
        if (signal?.aborted && !last) throw fail('stopped');
        if (error.message === 'restart') {
          if (begun >= 3) throw fail('away');
          [begun, at, last] = [begun + 1, 0, false];
          onShare(0);
          continue;
        }
        if (!['page_gone', 'away'].includes(error.message)) throw error;
        failed += 1;
        if (failed >= PIECE_TRIES) throw fail('away');
        size = Math.max(size / 2, PIECE.least);
        // Only a line that is there can be the broken one.
        if (error.message === 'page_gone' && page && known === page) drop();
        await new Promise((resolve) => { setTimer(resolve, 300 * failed); });
      }
    }
  }

  return {
    call,
    file,
    look,
    get state() { return state; },
    get wasPaired() { return wasPaired; },
    async begin() {
      me = await keys.get().catch(() => null) ?? null;
      wasPaired = Boolean(me?.phone);
      if (!me?.phone || !me.pair?.privateKey) { say('new'); return 'new'; }
      say('joining');
      void run();
      return 'joining';
    },
    async pair(typed, name) {
      const code = plainCode(typed);
      const pair = await crypto.subtle.generateKey(KEY, false, ['sign', 'verify']);
      const key = text64(await crypto.subtle.exportKey('raw', pair.publicKey));
      pairing = true;
      try {
        const phone = await ask('/api/pair', { code, key, name, proof: await sign(`capiz-phone-pair|${code}`, pair) });
        [me, wasPaired, refused] = [{ pair, phone }, true, null];
      } finally { pairing = false; }
      pass = '';
      // Without it the phone would have to be paired again next time; now it works all the same.
      await keys.set(me).catch(() => {});
      say('joining');
      if (!running) void run();
    },
    stop() { running = false; clearInterval(watch); drop(); wake(); },
  };
}
