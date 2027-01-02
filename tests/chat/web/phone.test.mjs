// The way of the phone's page to Capiz (phone-line.mjs) and what the engine makes of a way that breaks. A small stand-in for PhoneHub; the real one: tests/chat/swift/phone.sh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../../../Capiz/Web/studio/pages/local-chat/engine.mjs';
import { createGreetings, greetingAt, isPast } from '../../../Capiz/Web/studio/pages/local-chat/greetings.mjs';
import { createPhoneFiles, nameFor } from '../../../Capiz/Web/studio/pages/local-chat/phone-files.mjs';
import hello from '../../../Capiz/Web/studio/pages/local-chat/strings-hello.mjs';
import { codeOf, createLine, createReader, isOld, isTyped, plainCode } from '../../../Capiz/Web/studio/pages/local-chat/phone-line.mjs';

const later = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });
const until = async (what) => { for (let i = 0; i < 400; i += 1) { if (what()) return; await later(5); } assert.fail(`not reached: ${what}`); };
const chat = { id: 'c-1', title: 'One', model: 'm', phase: 'idle', unread: false };
const said = (id, text, role = 'user') => ({ id, role, text, pasted: [], mine: false, ver: { at: 1, of: 1, ids: [id] } });

/** Capiz with one chat. `cut()`: the network is gone for a moment. `lose`: this command is done, but its answer does not arrive. */
async function begin() {
  const mac = { hellos: 0, pages: 0, calls: [], heard: new Set(), draft: '', messages: [said('m-1', 'Hello'), said('m-2', 'Hello.', 'model')], off: false, lose: '', hang: '', streams: [], paired: true, pieces: [], got: null, trouble: () => null };
  const encoder = new TextEncoder();
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  const run = {
    'chat.hello': () => ({ v: 1, seq: 0, omlx: null, key: null, prefs: {}, chats: [chat], voice: null, window: null }),
    'chat.open': () => ({ chat, messages: [...mac.messages], files: [], sources: [], fill: [], firstKept: null, draft: mac.draft, live: { chat: 'c-1', phase: 'idle' } }),
    'chat.set': ({ draft }) => { mac.draft = draft; return chat; },
    'chat.send': ({ text }) => { const n = mac.messages.length; mac.messages.push(said(`m-${n + 1}`, text), said(`m-${n + 2}`, 'Yes.', 'model')); mac.draft = ''; return { question: `m-${n + 1}`, answer: `m-${n + 2}` }; },
  };
  async function fetch(path, { body, headers, signal }) {
    if (mac.off) throw new TypeError('offline');
    const ask = JSON.parse(body);
    if (path === '/api/challenge') return json({ ok: 'number' });
    if (path === '/api/pass') return mac.paired ? json({ ok: 'pass' }) : json({ error: 'unpaired' }, 401);
    if (!mac.paired || headers.authorization !== 'Bearer pass') return json({ error: 'unpaired' }, 401);
    if (path === '/api/events') {
      mac.pages += 1;
      const id = `p-${mac.pages}`;
      const stream = new ReadableStream({ start(control) {
        control.enqueue(encoder.encode(`data: ${JSON.stringify({ page: id, start: mac.start })}\n\n`));
        mac.streams.push(control);
        signal.addEventListener('abort', () => { try { control.error(new Error('cut')); } catch { /* it has ended */ } });
      } });
      mac.page = id;
      return new Response(stream);
    }
    if (headers['x-capiz-page'] !== mac.page) return json({ error: 'page_gone' }, 409);
    if (path === '/api/file') {
      const { at, size, base64, upload } = ask;
      const piece = Buffer.from(base64, 'base64');
      const wrong = mac.trouble(mac.pieces.length, ask);
      mac.pieces.push([at, piece.length]);
      if (wrong === 'before') throw new TypeError('cut');
      if (wrong) return json({ error: wrong });
      if (at === 0) mac.got = { upload, data: Buffer.alloc(0) };
      if (mac.got?.upload !== upload || at > mac.got.data.length) return json({ error: 'restart' });
      mac.got.data = Buffer.concat([mac.got.data, piece.subarray(mac.got.data.length - at)]);
      if (mac.lose === 'file') { mac.lose = ''; throw new TypeError('cut'); }
      return json({ ok: mac.got.data.length === size ? { files: [{ id: 'f-1', name: ask.name }], refused: [] } : { at: mac.got.data.length } });
    }
    if (mac.hang === ask.op) await new Promise((resolve, reject) => { mac.free = () => reject(new TypeError('cut')); });
    if (ask.op === 'chat.hello') { mac.hellos += 1; mac.heard.add(mac.page); }
    mac.calls.push(ask.op);
    const answer = await run[ask.op](ask.body);
    if (mac.lose === ask.op) { mac.lose = ''; mac.cut(); throw new TypeError('cut'); }
    return json({ ok: answer });
  }
  mac.run = run;
  mac.cut = () => { mac.off = true; for (const control of mac.streams.splice(0)) try { control.error(new Error('cut')); } catch { /* it has ended */ } };
  mac.back = () => { mac.off = false; line.look(); };
  const states = [];
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  let engine;
  const target = {};
  const line = createLine({ keys: { get: async () => ({ phone: 'f-1', pair }), set: async () => {} }, host: 'a', web: { fetch }, onPage: (start) => { mac.told = start; void engine.start({ anew: true }); }, onBatch: (batch) => target.__hsLocalChat?.push(batch), onState: (state) => states.push(state) });
  engine = createEngine({ call: line.call, target });
  await line.begin();
  await until(() => engine.state.phase === 'ready');
  await engine.act.open({ chat: 'c-1' });
  return { mac, line, engine, state: engine.state, states };
}

test('a line that breaks comes back by itself, and Capiz is asked for everything again', async () => {
  const { mac, line, engine, states } = await begin();
  mac.cut();
  await until(() => states.at(-1) === 'away');
  mac.messages.push(said('m-3', 'From the Mac'));
  mac.back();
  await until(() => engine.state.open.find('m-3'));
  assert.equal(states.at(-1), 'on');
  assert.equal(mac.hellos, 2);
  line.stop();
});

test('it breaks again while the chat is being fetched: the next line gets a hello of its own', async () => {
  const { mac, line, engine } = await begin();
  mac.hang = 'chat.open';
  mac.cut();
  mac.back();
  await until(() => mac.free);
  mac.hang = '';
  mac.cut();
  mac.free();
  await later(20);
  mac.back();
  await until(() => mac.heard.has(mac.page) && engine.state.phase === 'ready');
  assert.ok(await engine.act.send({ chat: 'c-1', text: 'Now?', pasted: [] }));
  line.stop();
});

test('words that were typed without a network stay, and Capiz gets them afterwards', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('First');
  await until(() => mac.draft === 'First');
  mac.lose = 'chat.set';
  engine.saveDraft('First words, and a long rest');
  await until(() => mac.off);
  mac.draft = 'First';                 // it did not arrive after all
  await later(20);
  mac.back();
  await until(() => mac.hellos === 2 && !state.open.loading);
  assert.equal(state.open.draft, 'First words, and a long rest');
  await until(() => mac.draft === 'First words, and a long rest');
  line.stop();
});

test('the way breaks while a question is on it: it arrived, so it does not come back into the field', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('What now?');
  mac.lose = 'chat.send';
  const sent = engine.act.send({ chat: 'c-1', text: 'What now?', pasted: [] });
  await until(() => mac.off);
  mac.back();
  assert.deepEqual(await sent, { question: 'm-3', answer: 'm-4' });
  assert.equal(state.open.draft, '');
  await later(1100);
  assert.equal(mac.draft, '');
  assert.equal(mac.calls.filter((op) => op === 'chat.send').length, 1);
  // The next draft is an ordinary one again.
  engine.saveDraft('More');
  await until(() => mac.draft === 'More');
  line.stop();
});

test('the way breaks before the question gets there: it is refused, and the words stay', async () => {
  const { mac, line, engine, state } = await begin();
  engine.saveDraft('Hello');           // the same words as an older question
  mac.hang = 'chat.send';
  const sent = engine.act.send({ chat: 'c-1', text: 'Hello', pasted: [] });
  await until(() => mac.free);
  mac.cut();
  mac.free();
  mac.hang = '';
  await later(20);
  mac.back();
  await assert.rejects(sent, { message: 'away' });
  assert.equal(state.open.draft, 'Hello');
  await until(() => mac.draft === 'Hello');
  line.stop();
});

test('a phone that was removed hears it and stops asking', async () => {
  const { mac, line, states } = await begin();
  mac.paired = false;
  mac.cut();
  mac.off = false;
  await until(() => states.at(-1) === 'new');
  line.stop();
});

test('another Capiz had the phone: as soon as the first one has it again, the old key is good, and no code is needed', async () => {
  const { mac, line, states } = await begin();
  mac.paired = false;
  mac.cut();
  mac.off = false;
  await until(() => states.at(-1) === 'new');
  line.look();
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  assert.equal(states.at(-1), 'new', 'not yet: the form stays, without a word');
  mac.paired = true;
  line.look();
  line.look();
  await until(() => states.at(-1) === 'on');
  assert.equal((await line.call('chat.hello')).v, 1);
  line.stop();
});

test('the icon keeps the code of the first day, and a phone that was paired before gets none of it', async () => {
  const { line } = await begin();
  assert.equal(line.wasPaired, true);
  assert.equal(codeOf('#ABCD-EFGH', { atHome: true, wasPaired: true }), '', 'the old code is not in the field');
  assert.equal(codeOf('#ABCD-EFGH', { atHome: true, wasPaired: false }), 'ABCDEFGH', 'the first time it is');
  assert.equal(codeOf('#ABCD-EFGH', { atHome: false, wasPaired: true }), 'ABCDEFGH', 'in Safari it comes from the picture on the Mac');
  assert.equal(codeOf('#ABCD-EFGH', { atHome: true, wasPaired: false, dead: 'ABCDEFGH' }), '', 'a refused one does not come back');
  line.stop();
  const fresh = createLine({ keys: { get: async () => null, set: async () => {} }, host: 'a', web: { fetch: async () => { throw new Error('off'); } }, onPage() {}, onBatch() {} });
  assert.equal(await fresh.begin(), 'new');
  assert.equal(fresh.wasPaired, false);
  fresh.stop();
});

test('an address counts as the owner’s only if he typed it', () => {
  const url = 'https://evil.example/c?d=rent-1450';
  const typed = (more) => isTyped({ role: 'user', text: `look at ${url}, please`, ...more }, url);
  assert.ok(typed({}));
  assert.ok(isTyped({ role: 'user', text: 'https://example.com' }, 'https://example.com/'));
  assert.ok(!typed({ role: 'model' }));
  assert.ok(!typed({ pasted: [url] }));
  assert.ok(!typed({ pasted: [`at ${url}`, 'evil'] }));
  assert.ok(!isTyped({ role: 'user', text: `What is this?\n${url}` }, url), 'nobody knows what was pasted');
  assert.ok(!isTyped({ role: 'user', text: `${url} ${'a'.repeat(300)}` }, url));
  assert.ok(isTyped({ role: 'user', text: `mine:\n${url}`, mine: true }, url));
  assert.ok(typed({ pasted: ['please'] }));
});

test('a page that stayed open knows that Capiz has a newer one', async () => {
  const [one, two] = ['/a0123456789abcdef/', '/afedcba9876543210/'].map((version) => `${version}studio/pages/local-chat/phone.html`);
  assert.ok(isOld(two, one));
  assert.ok(!isOld(one, one));
  // An older Capiz says nothing about it, and nonsense changes nothing.
  for (const start of [undefined, null, '', '/', 'https://evil.example/', '/a12/phone.html']) assert.ok(!isOld(start, one), String(start));
  assert.ok(!isOld(one, '/studio/pages/local-chat/phone.html'));
  // The line tells it each time that it is there again.
  const { mac, line, states } = await begin();
  assert.equal(mac.told, undefined);
  mac.start = two;
  mac.cut();
  await until(() => states.at(-1) === 'away');
  mac.back();
  await until(() => mac.told === two);
  line.stop();
});

test('a code as it is typed, and pieces of the line', () => {
  assert.equal(plainCode(' abcd–efgh '), 'ABCDEFGH');
  const got = [];
  const take = createReader((value) => got.push(value));
  for (const piece of ['da', 'ta: {"a"', ':1}\n', '\n:\n\ndata: {"b":2}\n\nda']) take(piece);
  assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
});

test('a file goes in pieces, and every byte arrives once, whatever breaks on the way', async () => {
  const { mac, line } = await begin();
  const data = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7 + (i >> 9)) & 255));
  const send = (more = {}) => line.file({ chat: 'c-1', name: 'a.pdf', blob: new Blob([data]), ...more });
  const shares = [];
  assert.deepEqual((await send({ onShare: (share) => shares.push(share) })).files, [{ id: 'f-1', name: 'a.pdf' }]);
  assert.ok(mac.got.data.equals(data));
  assert.ok(mac.pieces.every(([, size]) => size <= 1024 * 1024) && mac.pieces[1][1] > mac.pieces[0][1], 'larger ones while it is fast, and never too large');
  assert.ok(shares.at(-1) === 1 && shares.every((share, i) => !i || share >= shares[i - 1]));
  // The answer to a piece is lost, and one never arrives.
  mac.pieces = [];
  mac.lose = 'file';
  mac.trouble = (n) => (n === 2 ? 'before' : null);
  assert.equal((await send()).files.length, 1);
  assert.ok(mac.got.data.equals(data));
  assert.equal(mac.pieces.filter(([at]) => at === 0).length, 2, 'the first one twice, and no new beginning');
  // Capiz has forgotten the first pieces: from the beginning.
  mac.pieces = [];
  mac.trouble = (n) => (n === 2 ? 'restart' : null);
  assert.equal((await send()).files.length, 1);
  assert.equal(mac.pieces.filter(([at]) => at === 0).length, 2);
  assert.ok(mac.got.data.equals(data));
  line.stop();
});

test('a file that does not go is said, and one that is taken back stops', async () => {
  const { mac, line } = await begin();
  const blob = new Blob([Buffer.alloc(900_000)]);
  mac.trouble = () => 'gone';
  await assert.rejects(line.file({ chat: 'c-1', name: 'a.txt', blob }), { message: 'gone' });
  assert.equal(mac.pieces.length, 1);
  mac.trouble = () => null;
  await assert.rejects(line.file({ chat: 'c-1', name: 'a.txt', blob: new Blob([]) }), { message: 'file_empty' });
  const stop = new AbortController();
  mac.pieces = [];
  await assert.rejects(line.file({ chat: 'c-1', name: 'a.txt', blob, signal: stop.signal, onShare: () => stop.abort() }), { message: 'stopped' });
  assert.equal(mac.pieces.length, 1);
  // Taken back while the last piece is on its way: Capiz may have it, so the answer counts, also if it has to be asked for again.
  const late = new AbortController();
  mac.lose = 'file';
  assert.equal((await line.file({ chat: 'c-1', name: 'a.txt', blob: new Blob(['Hello']), signal: late.signal, onShare: (share) => { if (share === 1) late.abort(); } })).files.length, 1);
  // Capiz forgets it each time: that ends, with words for it.
  mac.trouble = (n, { at }) => (at ? 'restart' : null);
  await assert.rejects(line.file({ chat: 'c-1', name: 'a.txt', blob: new Blob([Buffer.alloc(3_000_000)]) }), { message: 'away' });
  line.stop();
});

/** As much of kit.mjs as the row of files needs. */
function row(send) {
  const h = (tag, props, ...children) => ({ tag, ...props, children, hidden: false, style: { setProperty() {} }, replaceChildren(...next) { this.children = next; } });
  const undone = [];
  const files = createPhoneFiles({ kit: { h, spinner: () => null, icon: () => null }, t: (key) => key, send, undo: async (entry) => { undone.push(entry); }, prepare: async (blob) => blob });
  files.draw('c-1');
  return { files, undone, take: (chat, blobs) => Promise.all(blobs.map((blob) => files.paste(chat, blob))), x: (i) => files.el.children[i].children[2].on.click() };
}
const named = (name) => Object.assign(new Blob(['Hello']), { name });

test('one file after another, and what is wrong with one does not stop the others', async () => {
  const sent = [];
  const { files, take } = row(async ({ name }) => { sent.push(name); if (name === 'b.txt') throw new Error('file_broken'); return { files: [{ id: name }], refused: [] }; });
  const large = named('film.mov');
  Object.defineProperty(large, 'size', { value: 26 * 1024 * 1024 });
  const all = take('c-1', [named('a.txt'), large, named('b.txt'), named('c.txt')]);
  assert.ok(files.pending && files.busy('c-1') && !files.busy('c-2') && files.count('c-1') === 4 && files.el.children.length === 4);
  const got = await all;
  assert.deepEqual(got.flatMap((one) => one.files.map(({ id }) => id)), ['a.txt', 'c.txt']);
  assert.deepEqual(got.flatMap((one) => one.refused), [{ name: 'film.mov', code: 'file_big' }, { name: 'b.txt', code: 'file_broken' }]);
  assert.deepEqual(sent, ['a.txt', 'b.txt', 'c.txt'], 'too large: it is not even begun');
  assert.ok(!files.pending && !files.busy('c-1') && files.el.hidden);
});

test('taken back in the last moment: the file goes from the Mac again, and until then nothing is sent', async () => {
  let free;
  const { files, undone, take, x } = row(() => new Promise((resolve) => { free = () => resolve({ files: [{ id: 'f-1' }], refused: [] }); }));
  const all = take('c-1', [named('a.txt')]);
  await until(() => free);
  x(0);
  assert.ok(files.el.hidden && files.busy('c-1') && files.count('c-1') === 0);
  free();
  assert.deepEqual((await all)[0], { files: [], refused: [] });
  assert.deepEqual(undone, [{ chat: 'c-1', file: 'f-1' }]);
  assert.ok(!files.busy('c-1'));
});

test('the chat came as a whole while files were on their way: what it says of them counts, not the late answer', async () => {
  const { mac, line, engine, state } = await begin();
  const file = (state_, id = 'f-1') => ({ id, chat: 'c-1', n: 1, name: 'a.pdf', kind: 'pdf', state: state_, pages: 1, done: 1 });
  let free;
  mac.run['chat.file.pick'] = () => new Promise((resolve) => { free = resolve; });
  const picked = engine.act.filePick({ chat: 'c-1' });
  await until(() => free);
  const open = mac.run['chat.open'];
  mac.run['chat.open'] = () => ({ ...open(), files: [file('ready')] });
  await engine.act.open({ chat: 'c-1' });
  free({ files: [file('reading'), file('reading', 'f-2')], refused: [{ name: 'b.key', code: 'file_secret' }] });
  await picked;
  assert.deepEqual(state.open.files.map(({ id, state: now }) => [id, now]), [['f-1', 'ready']]);
  assert.equal(state.open.refused.length, 1);
  line.stop();
});

test('the name of a photo says what is in it now', () => {
  assert.deepEqual([['IMG_1.HEIC', 'image/jpeg'], ['a.jpeg', 'image/jpeg'], ['Screen 1.5', 'image/png'], ['', 'image/jpeg'], ['lease.pdf', '']].map(([name, type]) => nameFor(name, type)),
    ['IMG_1.jpg', 'a.jpeg', 'Screen 1.png', 'Photo.jpg', 'lease.pdf']);
});

test('the empty chat greets anew each time, and knows what time it is', () => {
  assert.deepEqual([3, 5, 11, 12, 17, 21, 22].map(greetingAt), ['Night', 'Morning', 'Morning', 'Afternoon', 'Evening', 'Evening', 'Night']);
  assert.ok(isPast('Night', 8) && !isPast('Night', 2) && !isPast('Morning', 8) && !isPast('Cooking', 8));
  const said_ = new Set();
  for (const hour of [2, 8, 14, 19]) {
    const next = createGreetings({ hour: () => hour });
    let before = '';
    for (let i = 0; i < 300; i += 1) { const now = next(); assert.notEqual(now, before); said_.add(now); before = now; }
  }
  // Each has its two lines, none is left over, and none is too long for a phone.
  assert.deepEqual([...said_].flatMap((name) => [`hello${name}`, `hello${name}Note`]).concat('helloHome').sort(), Object.keys(hello).sort());
  for (const [key, words] of Object.entries(hello)) assert.ok(words.length <= (key.endsWith('Note') ? 62 : 34) && !/ [–—-] /.test(words), key);
});
