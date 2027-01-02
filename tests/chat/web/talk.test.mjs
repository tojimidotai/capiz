// The conversation: the page with its field, in the real WebKit (index.mjs, talk*.mjs, composer*.mjs, start.mjs). mock-bridge.mjs plays Capiz.
// What counts here: the place where somebody reads, that nothing written is lost, that a temporary chat can't be taken for a saved one, that
// whatever is pasted lands somewhere, and that a hidden page is quiet. A window of the picture tool is never the active one, so the tests ask for document.activeElement and not for :focus.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { build, play, skip } from './tool.mjs';
import { createWords, isOwnable, partsOfPaste, piecesOf, quoteOf, wordsAfter, wordsBelow, wordsOf } from '../../../Capiz/Web/studio/pages/local-chat/composer-paste.mjs';

const HELP = `
  const $ = (what) => document.querySelector('.hs-page ' + what) ?? document.querySelector(what);
  const $$ = (what) => [...document.querySelectorAll(what)];
  const { page, bridge, engine, state, act, go } = demo;
  const sent = (name) => bridge.calls.filter((entry) => entry.command === 'chat.' + name).map((entry) => entry.payload);
  const until = async (check, what) => { for (let i = 0; i < 400; i += 1) { const found = check(); if (found) return found; await wait(20); } throw new Error('never: ' + what); };
  // Other words are a new field, so it is looked up each time.
  Object.defineProperty(globalThis, 'field', { get: () => $('.hs-lc-field') });
  const type = (text) => { field.value = text; field.setSelectionRange(text.length, text.length); field.dispatchEvent(new Event('input', { bubbles: true })); };
  const press = (el, key, more = {}) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); el.dispatchEvent(event); return event.defaultPrevented; };
  const thread = $('.hs-lc-thread');
  const topOf = (el) => Math.round((el.getBoundingClientRect().top - thread.getBoundingClientRect().top) * 10) / 10;
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const button = (words, within = document) => [...within.querySelectorAll('button')].find((entry) => shown(entry) && entry.textContent.trim() === words);
  const idle = () => until(() => state.open?.live.phase === 'idle' && !state.open.loading, 'idle');
  const ask = async (text) => { type(text); $('.hs-lc-send').click(); await until(() => state.open.live.phase !== 'idle', 'an answer'); };
  // On a busy Mac the next picture can take longer than that, so it is waited for as well.
  const settle = async () => { await wait(150); for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame); };
`;
/** Runs `script` on the real page; every line in the console is a fault. */
async function look(scene, script, size) {
  const { result, noise } = await play(scene, `${HELP}\n${script}`, size);
  assert.equal(noise, '', `${scene}: ${noise.slice(0, 600)}`);
  return result;
}
const AUDIT = `const audit = async () => { ${readFileSync(new URL('./demo/audit.js', import.meta.url), 'utf8')} };`;

test('only index.mjs knows the shell, and no text becomes HTML', () => {
  const folder = new URL('../../../Capiz/Web/studio/pages/local-chat/', import.meta.url);
  const mine = readdirSync(folder).filter((name) => /^(index|start|(talk|composer)[a-z-]*|strings-talk)\.mjs$/.test(name));
  assert.ok(mine.length >= 14);
  for (const name of mine) {
    const text = readFileSync(new URL(name, folder), 'utf8');
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|localStorage|sessionStorage|\bfetch\(|XMLHttpRequest|WebSocket/.test(text), name);
    if (name !== 'index.mjs') assert.ok(!/HSNative|\bctx\b|__hs/.test(text), name);
  }
});

await build();

describe('the place where somebody reads', { skip, concurrency: 4 }, () => {
  test('a new question goes to the top and stays there while the answer grows', async () => {
    const seen = await look('file', `
      await ask('Tell me a long story');
      await until(() => state.open.live.phase === 'writing', 'writing');
      const said = () => $('.hs-lc-turn.is-last .hs-lc-said');
      const tops = [];
      while (state.open.live.phase !== 'idle') { tops.push(topOf(said())); await wait(25); }
      await settle();
      tops.push(topOf(said()));
      return { tops: [...new Set(tops)], count: tops.length, letters: state.open.messages.at(-1).text.length, below: thread.scrollHeight - thread.clientHeight - thread.scrollTop, down: shown($('.hs-lc-down')) };`);
    assert.ok(seen.count > 5, `${seen.count} looks`);
    assert.ok(Math.max(...seen.tops) - Math.min(...seen.tops) <= 1, JSON.stringify(seen.tops));
    assert.ok(seen.tops[0] >= 0 && seen.tops[0] < 40, `${seen.tops[0]} px from the top`);
    assert.ok(seen.below > 0 && seen.down, 'a long answer goes on below the edge, and the button says so');
  });

  test('a field that becomes taller or shorter moves nothing', async () => {
    const seen = await look('file', `
      const lines = 'one\\ntwo\\nthree\\nfour\\nfive\\nslowly';
      await ask(lines);
      await settle();
      const said = $('.hs-lc-turn.is-last .hs-lc-said');
      const tops = [topOf(said)];
      const heights = [thread.clientHeight];
      type('a\\nb\\nc\\nd\\ne\\nf'); await settle(); tops.push(topOf(said)); heights.push(thread.clientHeight);
      type(''); await settle(); tops.push(topOf(said)); heights.push(thread.clientHeight);
      return { tops, heights };`);
    assert.ok(seen.heights[1] < seen.heights[0] - 40, JSON.stringify(seen.heights));
    assert.ok(seen.tops[0] >= 0 && seen.tops[0] < 40, JSON.stringify(seen.tops));
    assert.ok(Math.max(...seen.tops) - Math.min(...seen.tops) <= 1, JSON.stringify(seen.tops));
  });

  test('a chat begins with its last question at the top, whatever the field had to say before', async () => {
    for (const scene of ['unloaded', 'error', 'old-model', 'stopped', 'full']) {
      const top = await look(scene, 'await wait(300); return topOf($(".hs-lc-turn.is-last"));');
      assert.ok(Math.abs(top - 14) <= 1, `${scene}: ${top}`);
    }
  });

  test('who has scrolled up stays there while the answer grows', async () => {
    const seen = await look('long', `
      await ask('Tell me a long story');
      await until(() => state.open.live.phase === 'writing', 'writing');
      thread.scrollTop = 900;
      await wait(120);
      const held = $$('.hs-lc-answer > .hs-lc-prose > *').find((el) => topOf(el) > 20);
      const at = topOf(held);
      const tops = [];
      while (state.open.live.phase !== 'idle') { tops.push(topOf(held)); await wait(25); }
      await settle();
      return { at, tops: [...tops, topOf(held)] };`);
    assert.ok(seen.tops.length > 5);
    for (const top of seen.tops) assert.ok(Math.abs(top - seen.at) <= 1, `${seen.at} became ${top}`);
  });

  test('older turns that are drawn later, a slip, the thoughts and larger letters move nothing', async () => {
    const seen = await look('long', `
      const last = () => $('.hs-lc-turn.is-last .hs-lc-said');
      const first = topOf(last());
      await until(() => $$('.hs-lc-turn').length === state.open.messages.filter((entry) => entry.role === 'user').length, 'all turns');
      const all = topOf(last());
      const turns = $$('.hs-lc-turn').length;
      await act.open({ chat: demo.state.chats.find((chat) => chat.id !== state.open.id && !chat.empty).id });
      return { first, all, turns };`);
    assert.ok(seen.turns > 8, `${seen.turns} turns`);
    assert.ok(Math.abs(seen.first - seen.all) <= 1, `${seen.first} became ${seen.all}`);
    const fold = await look('file', `
      const mark = $('.hs-lc-mark');
      const hold = async (el, change) => { const from = topOf(el); change(); await wait(400); return Math.abs(topOf(el) - from); };
      const moves = {};
      moves.slip = await hold(mark, () => mark.click());
      const open = shown($('.hs-lc-slip'));
      moves.shut = await hold(mark, () => mark.click());
      const thought = $$('.hs-lc-how button').find((entry) => /Thought/.test(entry.textContent));
      moves.unfold = await hold(thought, () => thought.click());
      moves.fold = await hold(thought, () => thought.click());
      return { moves, open, shut: !shown($('.hs-lc-slip')) };`);
    assert.ok(fold.open && fold.shut);
    for (const [name, by] of Object.entries(fold.moves)) assert.ok(by <= 1, `${name} moved it by ${by}`);
  });

  test('back in a chat, the place is the old one', async () => {
    const seen = await look('long', `
      const id = state.open.id;
      await until(() => $$('.hs-lc-turn').length > 8, 'turns');
      await wait(200);
      thread.scrollTop = 700;
      await wait(120);
      const words = () => $$('.hs-lc-said .hs-lc-words').find((el) => topOf(el) > 0);
      const before = [words().textContent, topOf(words())];
      await go('talk', { chat: state.chats.find((chat) => chat.id !== id && !chat.empty).id });
      await settle();
      await go('talk', { chat: id });
      await settle();
      return { before, after: [words().textContent, topOf(words())] };`);
    assert.equal(seen.after[0], seen.before[0]);
    assert.ok(Math.abs(seen.after[1] - seen.before[1]) <= 1, JSON.stringify(seen));
  });
});

describe('nothing written is lost', { skip, concurrency: 4 }, () => {
  test('the next question can be typed while an answer runs, and Return keeps it', async () => {
    const seen = await look('file', `
      await ask('slowly please');
      type('And the next one?');
      press(field, 'Enter');
      await settle();
      const hint = $('.hs-lc-lines').textContent;
      const during = field.value;
      const count = sent('send').length;
      $('.hs-lc-stop').click();
      await idle(); await settle();
      const after = field.value;
      const draft = sent('set').filter((entry) => 'draft' in entry).at(-1)?.draft ?? null;
      press(field, 'Enter');
      await until(() => sent('send').length === 2, 'the second question');
      await settle();
      return { hint, during, count, after, draft, second: sent('send')[1].text, left: field.value };`);
    assert.deepEqual([seen.during, seen.after, seen.second, seen.left], ['And the next one?', 'And the next one?', 'And the next one?', '']);
    assert.equal(seen.count, 1, 'Return sends nothing while an answer runs');
    assert.ok(seen.hint.length > 10, 'and says why');
  });

  test('a question that could not be sent stays in the field, with the reason', async () => {
    const seen = await look('file,fail=offline', `
      type('Is this kept?');
      $('.hs-lc-send').click();
      await until(() => $('.hs-lc-lines .hs-lc-line'), 'the reason');
      return { text: field.value, says: $('.hs-lc-lines').textContent, turns: state.open.messages.length, ready: !$('.hs-lc-send').disabled };`);
    assert.equal(seen.text, 'Is this kept?');
    assert.ok(seen.says.length > 10 && seen.ready);
  });

  test('every chat has its own words, also across hiding the page', async () => {
    const seen = await look('file', `
      const [one, two] = [state.open.id, state.chats.find((chat) => chat.id !== state.open.id && !chat.empty).id];
      type('for the first');
      await go('talk', { chat: two }); await settle();
      const other = field.value;
      type('for the second');
      await go('talk', { chat: one }); await settle();
      const back = field.value;
      page.hide(); await wait(300);
      await page.show({}); await until(() => state.open?.id === one && !state.open.loading, 'the chat again'); await settle();
      const again = field.value;
      await go('talk', { chat: two }); await settle();
      return { other, back, again, second: field.value };`);
    assert.deepEqual(seen, { other: '', back: 'for the first', again: 'for the first', second: 'for the second' });
  });

  // Real typing, so that WebKit writes its own list for undo.
  const KEYS = `
      const write = (text) => { field.focus(); document.execCommand('insertText', false, text); };
      const undo = () => document.execCommand('undo'), redo = () => document.execCommand('redo');`;
  test('undo knows only the words of this field: nothing of another chat, of an erased one or of a question that was sent comes back', async () => {
    const seen = await look('temporary', `${KEYS}
      const erase = async () => { $$('.hs-lc-passing')[1].click(); await settle(); $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Erase')).click(); await until(() => shown($('.hs-lc-start')), 'the empty chat'); await settle(); };
      const all = () => { const out = []; for (const step of [undo, undo, undo, undo, redo, redo, redo, redo]) { step(); out.push(field.value); } return [...new Set(out)].sort(); };
      write('first secret'); $('.hs-lc-send').click(); await until(() => state.open.live.phase !== 'idle', 'an answer'); await idle(); await settle();
      const sentBefore = all();
      write('second secret'); await settle();
      await erase();
      write('milk'); await settle();
      const erased = all();
      const drafts = sent('set').slice(-1);
      return { sentBefore, erased, focus: document.activeElement === field, value: field.value, drafts: sent('set').filter((entry) => entry.chat === state.open.id).map((entry) => entry.draft) };`);
    assert.deepEqual(seen.sentBefore, [''], 'a question that was sent is no draft again');
    assert.deepEqual(seen.erased, ['', 'milk'], 'only the new word goes and comes');
    assert.ok(!seen.drafts.some((draft) => /secret/.test(draft)), JSON.stringify(seen.drafts));
    assert.deepEqual([seen.focus, seen.value], [true, 'milk']);
    const other = await look('file', `${KEYS}
      const first = state.open.id;
      write('about the lease'); await settle();
      const second = state.chats.find((chat) => chat.id !== first && !chat.empty).id;
      await go('talk', { chat: second }); await settle();
      write('bread'); undo(); undo(); undo(); const undone = field.value; redo(); redo(); redo(); const redone = field.value;
      await go('talk', { chat: first }); await settle();
      return { undone, redone, back: field.value, rows: $$('.hs-lc-field').length };`);
    assert.deepEqual(other, { undone: '', redone: 'bread', back: 'about the lease', rows: 1 });
  });

  test('changing a question makes a new version, and the words that stood there come back', async () => {
    const seen = await look('file', `
      type('half a thought');
      const question = state.open.messages.find((entry) => entry.role === 'user');
      button('Change').click(); await settle();
      const inField = field.value;
      const focus = document.activeElement === field;
      press(field, 'Escape'); await settle();
      const given = field.value;
      button('Change').click(); await settle();
      type('What does it cost in a year?');
      press(field, 'Enter');
      await until(() => sent('send').length, 'sent'); await idle(); await settle();
      const { replace, text, files } = sent('send')[0];
      const steps = $('.hs-lc-said .hs-lc-under').textContent;
      return { same: inField === question.text, focus, given, replaces: replace === question.id, text, files: files?.length, after: field.value, steps, turns: state.open.messages.length };`);
    assert.ok(seen.same && seen.focus && seen.replaces);
    assert.deepEqual([seen.given, seen.text, seen.files, seen.after], ['half a thought', 'What does it cost in a year?', 1, 'half a thought']);
    assert.match(seen.steps, /2 of 2/);
  });

  test('spoken words go into the field and are never sent by themselves', async () => {
    const seen = await look('file', `
      type('Tell me: ');
      $('[aria-label="' + $$('.hs-lc-tools .hs-lc-round')[1].getAttribute('aria-label') + '"]').click();
      await until(() => $('.hs-lc-live').textContent.includes('happens'), 'words');
      const live = $('.hs-lc-live').textContent;
      await until(() => state.open.heard?.done || $('.hs-lc-live').textContent.includes('early'), 'the last word');
      button('Stop listening').click();
      await until(() => !shown($('.hs-lc-live')), 'the end'); await wait(400);
      const kept = field.value;
      return { live, kept, sends: sent('send').length, listening: state.voice.listening };`);
    assert.ok(seen.live.startsWith('Tell me:'));
    assert.match(seen.kept, /^Tell me: and what happens/);
    assert.deepEqual([seen.sends, seen.listening], [0, null]);
  });
});

describe('an answer', { skip, concurrency: 4 }, () => {
  test('Stop stands in one place in every phase and is a button with its word', async () => {
    const seen = await look('file', `
      const box = () => { const at = $('.hs-lc-stop').getBoundingClientRect(); return [Math.round(at.left), Math.round(at.top), Math.round(at.width)].join(); };
      await ask('think about it');
      const places = {};
      while (state.open.live.phase !== 'idle') { if (shown($('.hs-lc-stop'))) places[state.open.live.phase] = box(); await wait(15); }
      await settle();
      return { places, words: $('.hs-lc-stop').textContent, gone: !shown($('.hs-lc-stop')) };`);
    assert.ok(Object.keys(seen.places).length >= 3, JSON.stringify(seen.places));
    assert.equal(new Set(Object.values(seen.places)).size, 1, JSON.stringify(seen.places));
    assert.equal(seen.words, 'Stop');
    assert.ok(seen.gone);
  });

  test('stopping keeps what is written; ⌘. does the same', async () => {
    const seen = await look('file', `
      await ask('Tell me a long story');
      await until(() => state.open.messages.at(-1).text.length > 60, 'some text');
      const handled = press(document.body, '.', { metaKey: true });
      await idle(); await settle();
      const last = state.open.messages.at(-1);
      return { handled, end: last.end, letters: last.text.length, seen: $('.hs-lc-turn.is-last .hs-lc-answer > .hs-lc-prose').textContent.length, says: $('.hs-lc-turn.is-last .hs-lc-answer, .hs-lc-turn.is-last').textContent };`);
    assert.ok(seen.handled);
    assert.equal(seen.end, 'stopped');
    assert.ok(seen.letters > 60 && seen.seen > 40);
    assert.match(seen.says, /stopped/i);
  });

  test('trying again adds a version, and the arrows go back to the first', async () => {
    const seen = await look('file', `
      const first = state.open.messages.at(-1).text;
      button('Try again').click(); await settle();
      const choices = $$('.hs-lc-menu button, .hs-lc-pop button, .hs-k-pop button').map((entry) => entry.textContent);
      ($$('.hs-lc-menu button, .hs-lc-pop button, .hs-k-pop button')[0]).click();
      await until(() => sent('again').length, 'again'); await idle(); await settle();
      const stepper = () => $('.hs-lc-turn.is-last .hs-lc-steps, .hs-lc-turn.is-last .hs-lc-acts').textContent;
      const now = $('.hs-lc-turn.is-last').textContent;
      const count = state.open.messages.at(-1).ver;
      return { choices, two: /2 of 2/.test(now), at: count.at, of: count.of, how: sent('again')[0].how };`);
    assert.ok(seen.two && seen.at === 2 && seen.of === 2, JSON.stringify(seen));
    assert.ok(seen.choices.length >= 3 && seen.how);
  });

  test('a search runs without a question, and one with private words is not sent and says so', async () => {
    const seen = await look('file', `
      $('.hs-lc-web').click(); await settle();
      const where = [shown($('.hs-lc-where')), $('.hs-lc-web').title];
      const dialogs = new Set();
      await ask('search, but not the private words');
      while (state.open.live.phase !== 'idle') { for (const el of $$('.hs-lc-turn.is-last button')) if (shown(el) && !el.closest('.hs-lc-how, .hs-lc-under')) dialogs.add(el.textContent); await wait(15); }
      await settle();
      const line = $$('.hs-lc-turn.is-last .hs-lc-how-part').find((entry) => entry.textContent.includes('Searched'));
      const words = line.textContent;
      line.click(); await settle();
      const box = $('.hs-lc-turn.is-last .hs-lc-found');
      return { where, dialogs: [...dialogs], words, first: box.children[0].textContent, allow: box.children[1].textContent, second: box.children[2].textContent, states: state.open.messages.at(-1).steps.filter((step) => step.kind === 'search').map((step) => step.state) };`);
    assert.deepEqual(seen.where, [false, 'Search words go to the search service. Then the pages it finds are visited, with their pictures.'], 'no line in the box; the switch says it');
    assert.deepEqual(seen.dialogs.filter((words) => /search|web|yes|no/i.test(words)), [], 'nobody is asked');
    assert.deepEqual(seen.states, ['refused', 'done']);
    assert.match(seen.first, /^Not searched: these words stayed on this Mac, because they may be private\. \S/);
    assert.equal(seen.allow, 'If they may go out, write them in your question.');
    assert.match(seen.second, /^These words went to the search service: \S/);
    assert.match(seen.words, /^Searched the web for .+, 1 search held back$/, 'without a click');
  });

  test('a page range goes along with the question, and a wrong one does not', async () => {
    const seen = await look('file', `
      button('Change').click(); await settle();
      const choose = await until(() => button('Choose pages', $('.hs-lc-tray')), 'the button at the file');
      choose.click(); await settle();
      const [from, to] = $$('.hs-lc-pages input');
      const use = button('Use these pages');
      const set = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); };
      set(from, '9'); set(to, '3'); use.click(); await settle();
      const wrong = shown($('.hs-lc-pages-wrong')) && shown(from);
      set(from, '3'); set(to, '9'); use.click(); await settle();
      const says = $('.hs-lc-tray').textContent;
      press(field, 'Enter');
      await until(() => sent('send').length, 'the question');
      return { wrong, says, closed: !shown(from), files: sent('send')[0].files.map((file) => [file.from, file.to]) };`);
    assert.ok(seen.wrong && seen.closed, 'a range that ends before it begins is not taken');
    assert.deepEqual(seen.files, [[3, 9]]);
    assert.match(seen.says, /3.+9.+24/);
  });

  test('all pages fit: nobody is asked about pages; they do not: the button is there', async () => {
    const seen = await look('file-ready', `
      const before = Boolean(button('Choose pages'));
      const file = state.open.files.find((entry) => entry.kind === 'pdf');
      bridge.emit([{ t: 'file', chat: state.open.id, file: { ...file, pages: 240, done: 240, fits: 120 } }]);
      await settle();
      return { before, after: Boolean(button('Choose pages')) };`);
    assert.deepEqual(seen, { before: false, after: true });
  });
});

describe('a hidden page is quiet', { skip, concurrency: 4 }, () => {
  test('after hide() nothing is drawn, counted, heard or spoken, and no chat is open', async () => {
    const seen = await look('file', `
      const message = state.open.messages.at(-1).id;
      const chat = state.open.id;
      await act.voiceRead({ chat, message, parts: ['One.'], language: 'en-US' });
      await ask('slowly please');
      page.hide();
      await wait(500);
      let changes = 0;
      const watch = new MutationObserver((list) => { changes += list.length; });
      watch.observe($('.hs-lc'), { subtree: true, childList: true, characterData: true, attributes: true });
      const calls = bridge.calls.length;
      await wait(1600);
      watch.disconnect();
      return { changes, calls: bridge.calls.length - calls, reading: state.voice.reading, quiet: sent('voice.quiet').length, closed: sent('open').at(-1).chat, moving: document.getAnimations().filter((entry) => entry.playState === 'running' && $('.hs-lc').contains(entry.effect?.target) && entry.effect.target.getClientRects().length).length };`);
    assert.deepEqual([seen.changes, seen.calls, seen.reading, seen.closed], [0, 0, null, null]);
    assert.equal(seen.quiet, 1);
  });

  test('hiding while somebody speaks turns the microphone off and keeps the words', async () => {
    const seen = await look('file', `
      const chat = state.open.id;
      $$('.hs-lc-tools .hs-lc-round')[1].click();
      await until(() => /happens/.test($('.hs-lc-live').textContent), 'words');
      page.hide();
      await until(() => sent('open').at(-1).chat === null, 'closed');
      const off = state.voice.listening;
      await page.show({}); await until(() => state.open?.id === chat && !state.open.loading, 'the chat again'); await settle();
      return { off, stops: sent('voice.stop').length, listening: state.voice.listening, sends: sent('send').length };`);
    assert.deepEqual(seen, { off: null, stops: 1, listening: null, sends: 0 });
  });

  test('without the views around it the conversation still works', async () => {
    // As the page is after an import that failed: no view under that name.
    const seen = await look('file', `
      const { views } = demo;
      const kept = { ...views };
      for (const name of ['list', 'find', 'side', 'menus']) delete views[name];
      go('side', {}); go('find', {}); go('menus', { menu: 'model' });
      await settle();
      const told = document.body.textContent.includes('This part of Chat could not be loaded') || $$('.hs-k-toast').length > 0;
      await ask('short please'); await idle(); await settle();
      const answered = $('.hs-lc-turn.is-last .hs-lc-answer > .hs-lc-prose').textContent.length;
      page.hide(); await wait(200); await page.show({}); await until(() => state.open && !state.open.loading, 'again');
      return { told, answered, place: page.debugState() };`);
    assert.ok(seen.told, 'a missing part says so');
    assert.ok(seen.answered > 10);
    assert.deepEqual([seen.place.screen, seen.place.errors], ['talk', []]);
  });
});

describe('the small window', { skip, concurrency: 4 }, () => {
  test('one can ask and stop in it, and every command is for its own chat', async () => {
    const seen = await look('window', `
      const box = document.querySelector('.hs-lc-field');
      box.value = 'slowly please'; box.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.hs-lc-send').click();
      await until(() => state.open.live.phase !== 'idle', 'an answer');
      document.querySelector('.hs-lc-stop').click();
      await until(() => state.open.live.phase === 'idle', 'the end');
      return { others: bridge.calls.filter((entry) => 'chat' in entry.payload && entry.payload.chat !== state.window.chat).length, calls: bridge.calls.length, end: state.open.messages.at(-1).end, model: Boolean(document.querySelector('.hs-lc-model')), web: document.querySelector('.hs-lc-web').textContent.trim(), where: document.querySelector('.hs-lc-where').textContent };`, { width: 420, height: 480 });
    assert.equal(seen.end, 'stopped');
    assert.deepEqual([seen.model, seen.web, seen.where], [false, 'Web search', 'Stays on this Mac']);
    assert.equal(seen.others, 0);
    assert.ok(seen.calls >= 4);
  });
});

describe('names, focus, contrast and room', { skip, concurrency: 5 }, () => {
  const scenes = ['start', 'start,light', 'file', 'file,light', 'web,light', 'refusal', 'temporary', 'temporary,light', 'temporary-new', 'temporary-new,light', 'pictures', 'question', 'question,light', 'web-pictures,light', 'rich', 'rich,light', 'writing,light', 'versions', 'error,light', 'file-ready', 'file-scan,light', 'refused', 'voice', 'voice,light', 'omlx-off,light', 'full', 'code,light', 'key', 'stopped', 'research,light', 'researching', 'researching,light', 'search-none', 'search-none,light', 'search-site', 'search-full,light'];
  const sizes = [[992, 768], [720, 640]];
  const all = [...scenes.flatMap((scene) => sizes.map((size) => [scene, size])), ...['window', 'window-refusal', 'window-temporary', 'window-pictures', 'window-rich', 'window-error', 'window-new', 'window-researching', 'window-search-none', 'window-search-full'].map((scene) => [scene, [420, 480]])];
  for (const [scene, [width, height]] of all) {
    test(`${scene} at ${width}`, async () => {
      // "Change", "Copy" and the row under an older answer appear on pointing and with the keyboard; here they are looked at as they are then.
      const seen = await look(scene, `${AUDIT}
        const style = document.createElement('style');
        style.textContent = 'html.hs-studio .hs-lc-under > .hs-k-btn, html.hs-studio .hs-lc-acts > .hs-lc-act { opacity: 1 !important; transition: none !important; }';
        document.head.append(style);
        await settle();
        return JSON.parse(await audit());`, { width, height });
      assert.deepEqual([seen.wrong, seen.errors], [[], []]);
      assert.ok(seen.controls > 5 && seen.texts > 5);
    });
  }
  // The words of a theme are tuned by the shell (contrast.mjs), so the tuner runs here as it does there.
  for (const theme of ['nous', 'anti-nous', 'cyberpunk', 'mono', 'slate', 'midnight', 'ember', 'solstice', 'senter-space', 'everforest', 'classic', 'aurora']) {
    test(`the theme ${theme} in light and dark`, async () => {
      for (const mode of ['light', 'dark']) {
        const seen = await look('temporary-new', `${AUDIT}
          const { dataset } = document.documentElement;
          dataset.hermesTheme = '${theme}';
          dataset.hermesMode = dataset.hermesEffectiveMode = '${mode}';
          const style = document.createElement('style');
          style.textContent = 'html.hs-studio .hs-lc-under > .hs-k-btn, html.hs-studio .hs-lc-acts > .hs-lc-act { opacity: 1 !important; transition: none !important; }';
          document.head.append(style);
          const { installContrastTuner } = await import('/web/studio/contrast.mjs');
          installContrastTuner({ host: () => $('#hsPageHost') }).run({ force: true });
          await wait(500);
          const { wrong } = JSON.parse(await audit());
          return wrong;`);
        assert.deepEqual(seen, [], mode);
      }
    });
  }
  test('larger letters and long words stay in their column', async () => {
    const seen = await look('file', `
      await act.prefsSet({ textSize: 22 });
      const word = 'Donaudampfschifffahrtsgesellschaft'.repeat(6);
      await ask('short ' + word); await idle(); await settle();
      const bubble = $('.hs-lc-turn.is-last .hs-lc-bubble').getBoundingClientRect();
      const column = $('.hs-lc-col').getBoundingClientRect();
      return { in: bubble.left >= column.left - 1 && bubble.right <= column.right + 1, sideways: thread.scrollWidth - thread.clientWidth };`, { width: 720, height: 640 });
    assert.ok(seen.in);
    assert.ok(seen.sideways <= 0, `${seen.sideways}`);
  });
});

// ---------- what the review of 25 December found ----------
describe('what the review found', { skip, concurrency: 4 }, () => {
  test('a title that begins in Arabic or Hebrew runs from the right: in the list of chats, under "Sources" and in the panel', async () => {
    const seen = await look('web,side', `
      const [arabic, hebrew] = ['\\u062F\\u0644\\u064A\\u0644 \\u0627\\u0644\\u0625\\u064A\\u062C\\u0627\\u0631 2027 (New York)', '\\u05DE\\u05D3\\u05E8\\u05D9\\u05DA 2027 (New York)'];
      const { open } = state;
      const used = open.messages.at(-1).sources;
      const titles = [arabic, hebrew];
      const row = (id) => $('[data-row="' + id + '"] .hs-side-label');
      const others = state.chats.filter((chat) => chat.id !== open.id && !chat.empty).map((chat) => chat.id);
      const side = [];
      for (const title of [...titles, 'Ordinary ' + arabic]) {
        await act.set({ chat: others[0], title });
        bridge.emit([{ t: 'sources', chat: open.id, sources: open.sources.filter((source) => used.includes(source.n)).map((source) => ({ ...source, title })) }]); await settle();
        const line = $('.hs-lc-turn.is-last .hs-lc-source');
        await go('side', { mark: { kind: 'source', key: 'w' + used[0], n: used[0], source: state.open.source(used[0]) } }); await settle();
        const heading = $('.hs-lc-side-source h3');
        side.push([row(others[0]), line.querySelector('b'), heading].map((el) => [el.textContent === title, getComputedStyle(el).direction]));
        await go('side', { close: true });
      }
      return side;`, { width: 1280, height: 800 });
    const all = (way) => Array(3).fill([true, way]);
    assert.deepEqual(seen, [all('rtl'), all('rtl'), all('ltr')]);
  });
  test('"Back to Capiz" opens the chat of the small window, from every place of the page', async () => {
    const seen = await look('file', `
      const [first, second] = state.chats.filter((chat) => !chat.empty).map((chat) => chat.id);
      const show = async (chat) => { bridge.emit([{ t: 'show', chat }]); await until(() => state.open?.id === chat && !state.open.loading, 'the chat'); await settle(); return [state.open.id === chat, shown($('.hs-lc-talk'))]; };
      const other = state.open.id === first ? second : first;
      const here = await show(other);
      await go('find', { text: 'rent' }); await settle();
      const behind = await show(other === first ? second : first);
      await go('find', { text: 'rent' }); await settle();
      page.hide(); bridge.emit([{ t: 'show', chat: other }]); await settle(); page.show({}); await until(() => state.open?.id === other && !state.open.loading, 'the chat after hiding'); await settle();
      return { here, behind, hidden: shown($('.hs-lc-talk')) };`);
    assert.deepEqual(seen, { here: [true, true], behind: [true, true], hidden: true });
  });
  const ANSWER = `
      await ask('hello'); await idle();
      const last = state.open.messages.at(-1);
      const say = async (change) => { bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last, ...change } }]); await settle(); };`;
  test('what was in the way is gone: then "Try again" stands beside the repair', async () => {
    const seen = await look('file', `${ANSWER}
      const out = {};
      for (const code of ['omlx_off', 'omlx_missing', 'omlx_other', 'needs_key', 'bad_key', 'no_model', 'no_eyes', 'no_memory', 'model_refused', 'busy', 'file_locked', 'too_long']) {
        await say({ text: '', end: 'error', error: code });
        out[code] = [...$('.hs-lc-turn.is-last .hs-lc-note').querySelectorAll('button')].filter(shown).map((entry) => entry.textContent.trim());
      }
      await say({ text: '', end: 'error', error: 'omlx_off' });
      button('Try again', $('.hs-lc-turn.is-last .hs-lc-note')).click(); await settle();
      return { out, again: sent('again').length };`);
    for (const code of ['omlx_off', 'omlx_missing', 'omlx_other', 'needs_key', 'bad_key', 'no_model', 'no_eyes', 'no_memory', 'model_refused']) assert.deepEqual([seen.out[code].length, seen.out[code][1]], [2, 'Try again'], code);
    assert.deepEqual([seen.out.busy, seen.out.file_locked, seen.out.too_long.length], [['Try again'], [], 1]);
    assert.equal(seen.again, 1);
  });
  test('the line above an answer says what really left the Mac', async () => {
    const seen = await look('file', `${ANSWER}
      const search = (state, more = {}) => ({ kind: 'search', words: 'rent law', state, found: [], ...more });
      const opened = (state) => ({ kind: 'page', n: 1, state, ...(state === 'failed' ? { error: 'page_private' } : {}) });
      const out = {};
      const cases = { searched: [search('done')], twice: [search('done'), search('failed', { error: 'web_none' })], once: [search('done'), search('refused')], often: [search('refused'), search('done'), search('refused'), search('done')], openedOnly: [opened('done'), search('refused')], notOpened: [opened('failed')], notFound: [search('failed', { error: 'web_none' }), search('failed', { error: 'web_none' })], openedThen: [search('failed', { error: 'web_none' }), opened('done')], no: [search('refused')], ended: [search('failed')], endedToo: [search('done'), search('failed')], endedAndNot: [search('failed'), search('failed', { error: 'web_none' })], site: [search('done', { site: 'x.com' })], siteHeld: [search('done', { site: 'reddit.com' }), search('refused')], noSite: [search('done', { site: 'example.com' })], 
        by: [search('done', { by: ['tavily'] })], byTwo: [search('done', { by: ['tavily', 'firecrawl'] }), search('done', { site: 'reddit.com', by: ['firecrawl'] }), opened('done')], byFree: [search('done', { by: ['free'], site: 'x.com' }), search('refused')], byAll: [search('failed', { error: 'web_none', by: ['firecrawl', 'tavily', 'free'] }), search('done', { by: ['firecrawl'] })], byOdd: [search('done', { by: [] })], setting: [search('failed', { error: 'web_setup' })] };
      for (const [name, steps] of Object.entries(cases)) { await say({ text: 'Fine.', end: 'done', steps }); out[name] = [...$('.hs-lc-turn.is-last .hs-lc-how').querySelectorAll('.hs-lc-how-part')].filter(shown).map((entry) => entry.textContent.trim()).filter((text) => !/^(Thought|Read) /.test(text)).join(' | '); }
      $$('.hs-lc-turn.is-last .hs-lc-how-part').find((entry) => entry.textContent.includes('setting')).click(); await settle();
      return { out, help: Boolean(button('Open oMLX', $('.hs-lc-turn.is-last'))) };`);
    assert.deepEqual(seen.out, { searched: 'Searched the web for rent law', twice: '2 searches', once: 'Searched the web for rent law, 1 search held back', often: '2 searches, 2 searches held back', openedOnly: 'Opened 1 web page, 1 search held back', notOpened: 'This page could not be opened.', notFound: 'The web search did not work', openedThen: 'Opened 1 web page', no: 'Not searched: the words may be private', setting: 'Web search needs a setting in oMLX', ended: 'Search ended', endedToo: '2 searches', endedAndNot: 'The web search did not work', site: 'Searched rent law on x.com', siteHeld: 'Searched rent law on reddit.com, 1 search held back', noSite: 'Searched the web for rent law',
      by: 'Searched the web for rent law with Tavily', byTwo: '2 searches with Tavily and Firecrawl, 1 page read', byFree: 'Searched rent law on x.com with the free search, 1 search held back', byAll: '2 searches with Firecrawl, Tavily, and the free search', byOdd: 'Searched the web for rent law' });
    assert.ok(seen.help, 'the button stands where the reason stands');
  });
  test('a search on one site only says so, now and in the list, and the same words on another site are another search', async () => {
    const seen = await look('search-site', `
      const how = $('.hs-lc-turn.is-last .hs-lc-how-box');
      const line = how.querySelector('.is-live').textContent;
      const last = state.open.messages.at(-1);
      const list = async (words, steps) => {
        bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last, text: 'Fine.', end: 'done', steps } }]);
        const part = await until(() => [...how.querySelectorAll('.hs-lc-how-part')].find((entry) => entry.textContent.startsWith(words)), words);
        part.click(); await until(() => how.querySelector('.hs-lc-found'), 'the list');
        const out = [...how.querySelectorAll('.hs-lc-found > p:not(.hs-lc-slip-says)')].map((entry) => entry.textContent.trim());
        const says = [...how.querySelectorAll('.hs-lc-found .hs-lc-slip-says')].map((entry) => entry.textContent);
        part.click(); await until(() => !how.querySelector('.hs-lc-found'), 'the end of the list');
        return { out, says };
      };
      const [first, second] = last.steps;
      bridge.emit([{ t: 'live', live: { ...state.open.live, phase: 'idle', message: null, research: false } }]);
      return { line, two: await list('2 searches', [first, { ...second, state: 'done', found: [] }]), by: await list('2 searches with', [{ ...first, by: ['firecrawl'] }, { ...second, state: 'done', found: [], by: ['tavily', 'firecrawl'] }]), odd: await list('Searched the web for', [{ ...first, site: 'reddit.com.example' }]), ended: await list('Search ended', [{ ...second, state: 'failed' }]),
        failedBy: await list('The web search did not work', [{ ...second, state: 'failed', error: 'web_none', by: ['tavily', 'firecrawl', 'free'] }]), endedBy: await list('Search ended', [{ ...second, state: 'failed', by: ['tavily', 'firecrawl'] }]) };`);
    assert.match(seen.line, /^Searching Acorn Notes on news\.ycombinator\.com(, \d+ .*)?$/);
    assert.deepEqual(seen.two.out, ['These words went to the search service: Acorn Notes on reddit.com', 'These words went to the search service: Acorn Notes on news.ycombinator.com']);
    assert.deepEqual(seen.by.out, ['These words went to Firecrawl: Acorn Notes on reddit.com', 'These words went to Tavily and Firecrawl: Acorn Notes on news.ycombinator.com']);
    assert.deepEqual(seen.odd.out, ['These words went to the search service: Acorn Notes'], 'only the five sites are shown');
    assert.deepEqual(seen.ended, { out: ['Search ended: Acorn Notes on news.ycombinator.com'], says: [] }, 'it was ended, so nothing went wrong and nobody knows what it would have found');
    assert.deepEqual(seen.endedBy, { out: ['These words went to Tavily and Firecrawl, then the search was ended: Acorn Notes on news.ycombinator.com'], says: [] }, 'who had the words by then');
    assert.deepEqual(seen.failedBy, { out: ['These words went to Tavily, Firecrawl, and the free search, but the search did not work: Acorn Notes on news.ycombinator.com'], says: ['The search did not work.'] }, 'all three had them');
  });
  test('where there is little room, who searched goes first, and what was searched, where, and what was held back stay', async () => {
    for (const [width, words] of [[360, 'best running shoes for flat feet'], [420, 'best running shoes for flat feet'], [900, 'flat feet']]) {
      const seen = await look('search-site', `
        const last = state.open.messages.at(-1), [first] = last.steps;
        bridge.emit([{ t: 'live', live: { ...state.open.live, phase: 'idle', message: null, research: false } }]);
        const step = { ...first, words: '${words}', site: 'reddit.com', state: 'done', by: ['firecrawl', 'tavily', 'free'] };
        bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last, text: 'Fine.', end: 'done', steps: [step, { ...step, id: 's-9', state: 'refused', found: undefined, by: undefined }] } }]);
        const part = await until(() => [...document.querySelectorAll('.hs-lc-turn.is-last .hs-lc-how-part')].find((entry) => entry.textContent.startsWith('Searched')), 'the line'); await settle();
        const size = (name) => { const el = part.querySelector(name); return [el.clientWidth, el.scrollWidth]; };
        return { text: part.textContent.trim(), site: size('.hs-lc-how-site'), by: size('.hs-lc-how-by'), tail: size('.hs-lc-how-tail'), over: part.scrollWidth - part.clientWidth, out: part.getBoundingClientRect().right - part.closest('.hs-lc-how-box').getBoundingClientRect().right };`, { width, height: 640 });
      assert.equal(seen.text, `Searched ${words} on reddit.com with Firecrawl, Tavily, and the free search, 1 search held back`);
      assert.ok(seen.site[0] >= seen.site[1] && seen.tail[0] >= seen.tail[1], `${width}: the site and what was held back are whole ${JSON.stringify(seen)}`);
      assert.ok(seen.over <= 0 && seen.out <= 1, `${width}: nothing stands outside ${JSON.stringify(seen)}`);
      if (width === 900) assert.ok(seen.by[0] >= seen.by[1], `with room everybody is named ${JSON.stringify(seen)}`);
    }
  });
  test('"Stop" in the middle of a search: neither the line above nor the one below says that it failed', async () => {
    const seen = await look('search-none', `
      if (!state.open.chat.web) { $('.hs-lc-web').click(); await settle(); }
      await ask('slowly search x.com'); await until(() => state.open.live.phase === 'searching', 'the search');
      await act.stop({ chat: state.open.id }); await idle(); await settle();
      const turn = $('.hs-lc-turn.is-last');
      const { steps, end } = state.open.messages.at(-1);
      return { steps: steps.map(({ state: how, error, site }) => [how, error ?? null, site]), end, line: [...turn.querySelectorAll('.hs-lc-how-part')].filter(shown).map((entry) => entry.textContent.trim()), below: shown(turn.querySelector('.hs-lc-nofinds')) };`);
    assert.deepEqual([seen.steps, seen.end, seen.below], [[['failed', null, 'x.com']], 'stopped', false]);
    assert.equal(seen.line[0], 'Search ended');
  });
  test('many searches and pages are only counted, and unfolded stands first what was opened', async () => {
    const seen = await look('research', `
      const part = $('.hs-lc-turn.is-last .hs-lc-how-part');
      const line = part.textContent.trim();
      part.click(); await settle();
      const slip = $('.hs-lc-turn.is-last .hs-lc-slip');
      const rows = [...slip.querySelectorAll('.hs-lc-rows li')];
      const open = () => rows.filter((row) => !row.closest('details:not([open])'));
      const text = (el) => el.textContent.replace(/\\s+/g, ' ').trim();
      const more = [...slip.querySelectorAll('details')];
      const out = { line, seen: open().length, all: rows.length, more: [more.length, text(more[0].querySelector('summary'))], first: open().slice(0, 2).map(text), shut: rows.map(text).filter((entry) => entry.includes('does not let programs')).length };
      more[0].querySelector('summary').click(); await settle();
      return { ...out, then: open().length };`);
    assert.deepEqual([seen.line, seen.seen, seen.all, seen.more, seen.shut, seen.then], ['8 searches, 12 pages read, 3 not opened', 15, 40, [8, '3 more results'], 1, 18]);
    assert.match(seen.first[0], /makers\.example, read$/);
    assert.match(seen.first[1], /forum\.example, read, Jan 3, 2026$/);
  });
  test('the day of a page is shown if it is one, and whatever else a stranger writes there is not', async () => {
    const seen = await look('research', `
      const source = state.open.source(2);
      const row = () => [...$('.hs-lc-turn.is-last .hs-lc-sources').querySelectorAll('li, button')].map((entry) => entry.textContent).join(' ');
      const out = [];
      const named = state.open.messages.at(-1);
      bridge.emit([{ t: 'message', chat: state.open.id, message: { ...named, text: 'Fine [w2].' } }]); await settle();
      for (const day of ['2026-11-03', '2026-13-40', '<b>new</b>', 'yesterday', null, undefined]) { bridge.emit([{ t: 'sources', chat: state.open.id, sources: [{ ...source, day }] }]); await settle(); out.push(row().match(/forum\\.example(.*?)(?= |$)(.*)/)?.[0] ?? row()); }
      return { out, bold: Boolean($('.hs-lc-sources b b')) };`);
    assert.match(seen.out[0], /forum\.example, Nov 3, 2026/);
    for (const other of seen.out.slice(1)) assert.doesNotMatch(other, /forum\.example,|13-40|<b>|yesterday|Invalid/);
    assert.equal(seen.bold, false);
  });
  test('a source that was never opened says so below the answer', async () => {
    const seen = await look('research', `
      const source = state.open.source(2);
      const named = state.open.messages.at(-1);
      const rows = () => [...$('.hs-lc-turn.is-last .hs-lc-sources').querySelectorAll('.hs-lc-source > span:not(.hs-k-icon)')].map((entry) => entry.textContent);
      bridge.emit([{ t: 'message', chat: state.open.id, message: { ...named, text: 'Fine [w2].' } }]); await settle();
      const out = [];
      for (const read of [false, true]) { bridge.emit([{ t: 'sources', chat: state.open.id, sources: [{ ...source, read, day: '2026-11-03' }] }]); await settle(); out.push(rows().join('|')); }
      return out;`);
    assert.deepEqual(seen, ['forum.example, Nov 3, 2026, not opened', 'forum.example, Nov 3, 2026']);
  });
  for (const [scene, size] of [['researching', undefined], ['window-researching', { width: 420, height: 480 }]]) {
    test(`${scene}: the line says how far it is, and "Answer now" goes with the click`, async () => {
      const seen = await look(scene, `
        const how = $('.hs-lc-turn.is-last .hs-lc-how-box');
        const now = button('Answer now', how);
        const line = how.textContent;
        const box = now.getBoundingClientRect();
        now.focus(); now.click();
        const gone = !shown(now), focus = how.contains(document.activeElement) && document.activeElement !== now;
        await settle();
        // Words of Capiz from before the click may still arrive: they don't bring it back.
        bridge.emit([{ t: 'live', live: { ...state.open.live, research: true } }]); await settle();
        return { line, inside: box.right <= innerWidth && box.height >= 24, gone, focus, still: !shown(now), sent: sent('enough').length, chat: sent('enough')[0].chat === state.open.id };`, size);
      assert.match(seen.line, /3 searches, 4 pages read, 1 not opened.*Reading page 5: forum\.example/);
      assert.deepEqual([seen.inside, seen.gone, seen.focus, seen.still, seen.sent, seen.chat], [true, true, true, true, 1, true]);
    });
  }
  test('"Answer now" is there only while something is searched, and comes back if Capiz did not hear it', async () => {
    const seen = await look('web', `
      const there = () => Boolean(button('Answer now'));
      const before = there();
      if (!state.open.chat.web) { $('.hs-lc-web').click(); await settle(); }
      await ask('research'); await until(there, 'the button');
      button('Answer now').click();
      await idle(); await settle();
      return { before, after: there(), sent: sent('enough').length, steps: state.open.messages.at(-1).steps.length, end: state.open.messages.at(-1).end };`);
    assert.deepEqual([seen.before, seen.after, seen.sent, seen.steps < 23, seen.end], [false, false, 1, true, 'done']);
    const failed = await look('researching,fail=busy', `
      button('Answer now').click(); const gone = !button('Answer now'); await settle();
      return [gone, Boolean(button('Answer now'))];`);
    assert.deepEqual(failed, [true, true]);
  });
  test('nothing came of the searches and nobody has a key: one quiet line, and its button opens the place for it', async () => {
    const seen = await look('search-none', `
      const line = () => shown($('.hs-lc-turn.is-last .hs-lc-nofinds'));
      const last = state.open.messages.at(-1);
      const search = (state_, more) => ({ id: 's-1', kind: 'search', words: 'x', state: state_, ...more });
      const cases = { nothing: [search('done', { found: [] })], failed: [search('failed', { error: 'web_none' })], found: [search('failed', { error: 'web_busy' }), search('done', { found: [1] })], offline: [search('failed', { error: 'offline' })], held: [search('refused')], ended: [search('failed')], endedToo: [search('failed'), search('failed', { error: 'web_none' })], none: [] };
      const out = { first: line() };
      const said = $('.hs-lc-turn.is-last .hs-lc-nofinds').textContent;
      for (const [name, steps] of Object.entries(cases)) { bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last, steps } }]); await settle(); out[name] = line(); }
      bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last, end: 'stopped' } }]); await settle(); out.stopped = line();
      bridge.emit([{ t: 'message', chat: state.open.id, message: { ...last } }]); await settle();
      const opener = button('Set up web search'); opener.focus(); opener.click(); await settle();
      const card = $('.hs-lc-menus-setup');
      const menu = [card.querySelector('h2').textContent, document.activeElement.getAttribute('aria-label')];
      document.activeElement.click(); await settle();
      // The menu hangs on this line: it stays where it is until it is closed, and then the cursor goes into the field.
      const pop = () => { const { left, top } = $('.hs-k-pop').getBoundingClientRect(); return [Math.round(left), Math.round(top)]; };
      const before = pop();
      const key = card.querySelector('input'); key.value = 'example-key-0000';
      button('Save', card).click(); await until(() => state.search.tavily.saved, 'the key'); await settle();
      dispatchEvent(new Event('resize')); await settle();
      const after = pop();
      const saved = [line(), Math.abs(after[0] - before[0]) < 3, after[1] > 40];
      await demoPress('Escape'); await settle();
      return { out, said, menu, saved, closed: [Boolean($('.hs-k-pop')), line(), document.activeElement === field] };`);
    assert.deepEqual(seen.out, { first: true, nothing: true, failed: true, found: false, offline: false, held: false, ended: false, endedToo: true, none: false, stopped: false });
    assert.match(seen.said, /^The free web search found nothing this time\./);
    assert.deepEqual([seen.menu, seen.saved, seen.closed], [['Web search', 'Add key: Tavily'], [true, true, true], [false, false, true]]);
    const small = await look('window-search-none', `button('Open in Capiz', $('.hs-lc-nofinds')).click(); await settle(); return sent('window.main').length;`, { width: 420, height: 480 });
    assert.equal(small, 1);
  });
  test('Escape without a new key: the line is still there, and the button has the focus again', async () => {
    const seen = await look('search-none', `
      const opener = button('Set up web search'); opener.focus(); opener.click(); await settle();
      await demoPress('Escape'); await settle();
      return [Boolean($('.hs-k-pop')), shown(opener), document.activeElement === opener];`);
    assert.deepEqual(seen, [false, true, true]);
  });
  test('a key that does not work: the same line says why, also when something was found, but only if this answer has searched', async () => {
    const script = `
      const line = () => { const el = $('.hs-lc-turn.is-last .hs-lc-nofinds'); return shown(el) ? [el.querySelector('p').textContent, ...[...el.querySelectorAll('button')].filter(shown).map((entry) => entry.textContent.trim())] : null; };
      const last = state.open.messages.at(-1);
      const say = async (error, steps, firecrawl = { saved: false, error: null }) => { bridge.emit([{ t: 'searchKey', search: { tavily: { saved: true, error }, firecrawl } }, { t: 'message', chat: state.open.id, message: { ...last, steps } }]); await settle(); return line(); };
      const found = { id: 's-1', kind: 'search', words: 'x', state: 'done', found: [1] };
      return { key: await say('web_key', [found]), used: await say('web_used', [found]), works: await say(null, [{ ...found, found: [] }]), held: await say('web_key', [{ ...found, state: 'refused' }]), none: await say('web_key', []), other: await say('web_used', [found], { saved: true, error: null }), both: await say('web_used', [found], { saved: true, error: 'web_key' }) };`;
    const words = ['The search service does not accept your key. Capiz searches without it, and tries it again in a few hours at the earliest.', 'The searches with your key are used up. Capiz uses the free search and tries your key again in a few hours at the earliest.'];
    const expected = (label) => ({ key: [words[0], label], used: [words[1], label], works: null, held: null, none: null, other: null, both: [words[1], label] });
    assert.deepEqual(await look('search-none', script), expected('Set up web search'));
    assert.deepEqual(await look('window-search-none', script, { width: 420, height: 480 }), expected('Open in Capiz'));
  });
  test('a chat with 999 sources says that it has no room, before anything else, and its button starts a new chat', async () => {
    const seen = await look('search-full', `
      const line = () => { const el = $('.hs-lc-turn.is-last .hs-lc-nofinds'); return shown(el) ? [el.querySelector('p').textContent, ...[...el.querySelectorAll('button')].filter(shown).map((entry) => entry.textContent.trim())] : null; };
      const { id } = state.open;
      const last = state.open.messages.at(-1);
      const out = { first: line() };
      bridge.emit([{ t: 'searchKey', search: { tavily: { saved: true, error: 'web_used' }, firecrawl: { saved: false, error: null } } }, { t: 'message', chat: id, message: { ...last, steps: [{ id: 's-1', kind: 'search', words: 'x', state: 'done', found: [] }] } }]); await settle();
      out.wins = line();
      await act.set({ chat: id, web: false }); await settle(); out.off = line();
      await act.set({ chat: id, web: true }); await settle();
      button('New chat', $('.hs-lc-nofinds')).click(); await settle();
      return { ...out, fresh: state.open.id !== id && state.open.chat.empty, field: document.activeElement === field };`);
    const full = 'This chat has no room for more sources. Start a new chat to search again.';
    assert.deepEqual([seen.first, seen.wins, seen.off?.[1], seen.fresh, seen.field], [[full, 'New chat'], [full, 'New chat'], 'Set up web search', true, true]);
    assert.deepEqual(await look('window-search-full', "const el = $('.hs-lc-turn.is-last .hs-lc-nofinds'); return [shown(el), el.querySelector('p').textContent, [...el.querySelectorAll('button')].filter(shown).length];", { width: 420, height: 480 }), [true, full, 0]);
  });
  test('that a search was held back can be read without a click in the smallest window too, however long the words are', async () => {
    const seen = await look('window', `${ANSWER}
      const steps = [{ kind: 'search', words: 'security deposit limit for a furnished studio in New York with heating', state: 'done', found: [] }, { kind: 'search', words: 'x', state: 'refused' }];
      const out = [];
      for (const size of [15, 22]) {
        bridge.emit([{ t: 'prefs', prefs: { ...state.prefs, textSize: size } }]);
        await say({ text: 'Fine.', end: 'done', steps }); await settle();
        const part = $$('.hs-lc-turn.is-last .hs-lc-how-part').find((entry) => entry.textContent.includes('held back'));
        const tail = part.querySelector('.hs-lc-how-tail');
        const at = tail.getBoundingClientRect(), box = part.getBoundingClientRect();
        out.push([tail.textContent, tail.scrollWidth <= tail.clientWidth + 1, at.right <= box.right && box.right <= innerWidth, at.width > 60]);
      }
      return out;`, { width: 420, height: 480 });
    for (const one of seen) assert.deepEqual(one, [', 1 search held back', true, true, true]);
  });
  test('Esc leaves a question that was not touched, and never throws away what was written', async () => {
    const seen = await look('file', `
      const id = state.open.messages.find((entry) => entry.role === 'user').id;
      const old = state.open.find(id).text;
      await go('composer', { edit: id }); await settle();
      const began = field.value === old;
      press(field, 'Escape'); await settle();
      const left = field.value;
      await go('composer', { edit: id }); type('A long new question'); await settle();
      press(field, 'Escape'); await settle();
      const kept = field.value;
      await go('composer', { edit: id }); await settle();
      const again = field.value;
      button('Cancel').click(); await settle();
      return { began, left, kept, again, cancelled: field.value };`);
    assert.deepEqual(seen, { began: true, left: '', kept: 'A long new question', again: 'A long new question', cancelled: '' });
  });
  test('a question that is only a file has nothing to copy, and the list of questions counts its files', async () => {
    const seen = await look('file', `
      const file = state.open.files[0];
      for (const text of ['one', 'two', 'three']) { await ask(text); await idle(); }
      const { ver, ...question } = state.open.messages.findLast((entry) => entry.role === 'user');
      bridge.emit([{ t: 'message', chat: state.open.id, message: { ...question, ver, text: '', files: [{ id: file.id, from: 1, to: file.pages, of: file.pages }] } }]); await settle();
      const copy = shown([...$('.hs-lc-turn.is-last .hs-lc-under').querySelectorAll('button')].find((entry) => entry.textContent.trim() === 'Copy'));
      const opener = $$('button').find((entry) => shown(entry) && /^\\d+ questions$/.test(entry.textContent.trim()));
      opener?.click(); await settle();
      return { copy, opener: Boolean(opener), rows: $$('.hs-lc-jump button, .hs-lc-jump [role^="menuitem"]').map((entry) => entry.textContent.trim()) };`);
    assert.equal(seen.copy, false);
    assert.ok(seen.opener);
    assert.ok(seen.rows.some((row) => row.includes('With 1 file')), JSON.stringify(seen.rows));
    assert.ok(!seen.rows.some((row) => row.includes('{')));
  });
  test('the Return that ends a word of an input method is no Return', async () => {
    const seen = await look('file', `
      const method = (el, key) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); Object.defineProperty(event, 'keyCode', { value: 229 }); el.dispatchEvent(event); return event.defaultPrevented; };
      type('かな');
      const field_ = method(field, 'Enter');
      await settle();
      return { taken: field_, sends: sent('send').length, text: field.value };`);
    assert.deepEqual(seen, { taken: false, sends: 0, text: 'かな' });
  });
  test('in the smallest window nothing of the conversation lies over the head', async () => {
    const seen = await look('file', `
      const box = $('.hs-lc-talk');
      box.style.flex = 'none'; box.style.height = '0px';
      await settle();
      const down = $('.hs-lc-down'), reading = $('.hs-lc-reading'); down.hidden = reading.hidden = false;
      const edge = box.getBoundingClientRect().top;
      const seen = (el, y) => { const at = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(at.left + at.width / 2, y)); };
      const at = reading.getBoundingClientRect();
      return { above: at.bottom < edge, reading: seen(reading, at.top + at.height / 2), down: seen(down, edge - 4) };`);
    assert.deepEqual(seen, { above: true, reading: false, down: false });
  });
  test('in narrow widths the button "further down" covers nothing that can be read: no line, no number in a table, no word of the field', async () => {
    for (const [scene, width, height, web] of [['rich', 720, 640, true], ['window-rich', 460, 640, false], ['window-rich', 420, 480, false], ['window-rich', 420, 480, true]]) {
      const seen = await look(scene, `const WEB = ${web};
        const place = $('.hs-lc-thread'), down = $('.hs-lc-down');
        place.scrollTop = 900; place.dispatchEvent(new Event('scroll')); await settle();
        if (WEB) $('.hs-lc-web').click(); await settle();
        const at = down.getBoundingClientRect(), end = place.getBoundingClientRect().bottom, field = $('.hs-lc-comp').getBoundingClientRect();
        // Above its letters a line has 5 px of nothing.
        const words = []; for (const el of [$('.hs-lc-model'), $('.hs-lc-status'), $('.hs-lc-where')]) if (shown(el)) { const range = document.createRange(); range.selectNodeContents(el); for (const box of range.getClientRects()) if (box.width && box.left < at.right && box.right > at.left && box.top + 5 < at.bottom && box.bottom > at.top) words.push([el.className, box.top, at.bottom]); }
        const hit = document.elementFromPoint(at.left + at.width / 2, at.bottom - 5);
        down.click(); await until(() => down.hidden, 'the end');
        return { shown: at.width, over: Math.round(end - at.top), middle: Math.abs(at.left + at.width / 2 - (field.left + field.width / 2)) <= 1, words, whole: down.contains(hit) || hit === down };`, { width, height });
      // The last 16 px of the conversation fade out already.
      assert.deepEqual({ ...seen, over: seen.over <= (web && width < 560 ? 23 : 16) }, { shown: 30, over: true, middle: true, words: [], whole: true }, `${scene} ${width}x${height}: ${seen.over}`);
    }
  });
  test('the button "Copy" of a box with code, and of the code of a figure, is solid: no letter shines through it', async () => {
    for (const scene of ['code', 'question', 'window-rich,light', 'rich']) {
      const seen = await look(scene, `
      for (const el of $$('.hs-lc-fig-top > button')) if (/code/i.test(el.textContent)) el.click();
      await settle();
      return $$('.md-code-copy, .hs-lc-fig-code > button').filter(shown).map((el) => { const { opacity, backgroundColor } = getComputedStyle(el); const pen = document.createElement('canvas').getContext('2d'); pen.fillStyle = backgroundColor; pen.fillRect(0, 0, 1, 1); return [opacity, pen.getImageData(0, 0, 1, 1).data[3]]; });`);
      assert.ok(seen.length, `${scene}: there is one`);
      for (const one of seen) assert.deepEqual(one, ['1', 255], scene);
    }
  });
});

// ---------- the words of the person ----------
describe('a question', { skip, concurrency: 4 }, () => {
  test('is read like an answer: lists, code, tables, and every line break stays; the bubble is as wide as its words', async () => {
    const seen = await look('question', `
      const box = [...document.querySelectorAll('.hs-lc *')].find((el) => el.scrollTop > 0);
      if (box) { box.scrollTop = 0; await wait(400); }
      const [first, code, letter, arabic] = $$('.hs-lc-said .hs-lc-bubble');
      const slack = (bubble) => { const range = document.createRange(); let right = 0; for (const p of bubble.querySelectorAll('p, li')) { range.selectNodeContents(p); right = Math.max(right, ...[...range.getClientRects()].map((at) => at.right)); } return Math.round(bubble.getBoundingClientRect().right - right); };
      return { items: first.querySelectorAll('ol > li, ul > li').length, bold: first.querySelector('strong').textContent, code: code.querySelector('pre').textContent.includes('rooms.reduce'), cells: code.querySelectorAll('td').length, inside: code.scrollWidth <= code.clientWidth, lines: letter.innerText.split('\\n'), slack: [first, letter].map(slack), arabic: getComputedStyle(arabic.querySelector('p')).direction };`);
    assert.deepEqual([seen.items, seen.bold, seen.code, seen.cells, seen.inside, seen.lines, seen.arabic], [4, 'three months', true, 4, true, ['Dear Anna,', 'the rent is late.', 'Kind regards'], 'rtl']);
    assert.ok(seen.slack.every((free) => free >= 14 && free <= 19), JSON.stringify(seen.slack));
  });
  test('has no marks: what looks like one stays the letters that were typed, and "Copy" gives the text as it was written', async () => {
    const seen = await look('question', `
      const said = $('.hs-lc-said');
      const text = state.open.messages[0].text;
      [...said.querySelectorAll('.hs-lc-under button')].find((entry) => entry.textContent === 'Copy').click(); await settle();
      return { marks: document.querySelectorAll('.hs-lc-said .hs-lc-mark').length, typed: said.textContent.includes('where does [d1 p3] come from?'), copied: sent('copy').at(-1)?.text === text };`);
    assert.deepEqual(seen, { marks: 0, typed: true, copied: true });
  });
  test('can not run or load anything', async () => {
    const seen = await look('file', `
      await ask('<img src=x onerror="document.title=1"><script>document.title=2</script> ![a](https://attacker.example/a.png) [b](javascript:alert(1))'); await idle();
      const said = $('.hs-lc-turn.is-last .hs-lc-said');
      return { tags: said.querySelectorAll('img, script, iframe, a[href]').length, words: said.textContent.includes('<img src=x'), title: /^[12]$/.test(document.title) };`);
    assert.deepEqual(seen, { tags: 0, words: true, title: false });
  });
});

// ---------- the empty chat ----------
describe('the empty chat', { skip, concurrency: 4 }, () => {
  test('adding a file and the web switch leave the cursor in the field, and after the example with a file it is there too', async () => {
    const seen = await look('start', `
      const out = {};
      const press_ = async (el) => { const go_ = el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); if (go_) document.activeElement.blur(); el.click(); await settle(); };
      const plus = $('.hs-lc-tools .hs-lc-round');
      for (const [name, el] of [['plus', plus], ['web', $('.hs-lc-web')]]) { field.focus(); await press_(el); out[name] = document.activeElement === field; }
      field.blur(); await press_(plus); out.elsewhere = document.activeElement === document.body;
      for (const file of [...state.open.files]) await act.fileRemove({ chat: state.open.id, file: file.id });
      await settle(); document.activeElement.blur();
      await press_($$('.hs-lc-try').find((entry) => entry.textContent.includes('Drop a file'))); await settle();
      out.example = [document.activeElement === field, state.open.files.length];
      return out;`);
    assert.deepEqual(seen, { plus: true, web: true, elsewhere: true, example: [true, 1] });
  });
  test('its examples fill the field and never send; the one about a file opens the panel of the Mac', async () => {
    const seen = await look('start', `
      const tries = $$('.hs-lc-try');
      const [box] = $$('.hs-lc-tries');
      const out = [];
      for (const one of tries.filter((entry) => !entry.textContent.includes('Drop a file'))) { one.click(); await wait(300); out.push([field.value, document.activeElement === field, box.inert]); type(''); await settle(); }
      const picks = sent('file.pick').length;
      tries.find((entry) => entry.textContent.includes('Drop a file')).click(); await settle();
      return { out, count: tries.length, picks: [picks, sent('file.pick').length], sends: sent('send').length };`);
    assert.equal(seen.count, 4);
    assert.deepEqual(seen.picks, [0, 1]);
    assert.equal(seen.sends, 0);
    assert.equal(new Set(seen.out.map(([text]) => text)).size, 3);
    for (const [text, focus, away] of seen.out) assert.ok(text.length > 40 && focus && away, 'the words are in the field, the cursor too, and no second example can mix with them');
    assert.match(seen.out[0][0], /diagram/);
    assert.match(seen.out[1][0], /table/);
  });
});

// ---------- a chat that is not saved ----------
describe('a temporary chat', { skip, concurrency: 4 }, () => {
  /** Everything on the page that says whether this chat is saved. */
  const SIGNS = `
      const signs = () => { const [passing, ways] = $$('.hs-lc-passing'); return { temporary: state.open?.chat?.temporary, pressed: shown(passing) ? passing.getAttribute('aria-pressed') : null, menu: shown(ways), dashed: getComputedStyle($('.hs-lc-comp')).borderTopStyle, note: shown($('.hs-lc-passing-note')) ? $('.hs-lc-passing-note').textContent : '' }; };
      const press_ = async (el) => { el.click(); await settle(); };`;
  const NOTE = 'Not saved. It is gone when you erase it or quit Capiz.';
  test('the button at the empty chat turns it on and off, and the words that were begun come along', async () => {
    const seen = await look('start', `${SIGNS}
      const [button_] = $$('.hs-lc-passing');
      const title = button_.title;
      const plain = signs();
      type('Something private');
      await press_(button_);
      const on = { ...signs(), text: field.value, heading: $('.hs-lc-start h2').textContent };
      const secret = state.open.id;

      type(''); await wait(1100);
      await press_(button_);
      const off = signs();
      return { title, plain, on, off, gone: !state.chats.some((chat) => chat.id === secret) };`);
    assert.match(seen.title, /oMLX may keep parts of a chat in its own cache on this Mac\./);
    const ordinary = { temporary: false, pressed: 'false', menu: false, dashed: 'solid', note: '' };
    assert.deepEqual(seen.plain, ordinary);
    assert.deepEqual(seen.on, { temporary: true, pressed: 'true', menu: false, dashed: 'dashed', note: NOTE, text: 'Something private', heading: 'This chat is temporary' });
    assert.deepEqual(seen.off, ordinary);
    assert.ok(seen.gone, 'an empty one leaves nothing behind');
  });
  test('turned off with words in the field, the same chat is kept; files that were added before stay with their chat, and that is said', async () => {
    const seen = await look('start', `${SIGNS}
      const [button_] = $$('.hs-lc-passing');
      await press_(button_);
      const secret = state.open.id;
      type('Worth keeping'); await settle();
      await press_(button_);
      const kept = { same: state.open.id === secret, temporary: state.open.chat.temporary, text: field.value, sets: sent('set').filter((entry) => 'temporary' in entry) };
      await go('start', {}); await settle();
      const plain = state.open.id;
      await act.filePick({ chat: plain }); type('About this file'); await settle();
      await press_(button_);
      const says = () => $('.hs-lc-lines').textContent;
      const other = { new: state.open.id !== plain, temporary: state.open.chat.temporary, text: field.value, files: state.open.files.length, told: says(), toast: $$('.hs-k-toast').some((entry) => /normal chat/.test(entry.textContent)) };
      await wait(5000);
      const late = says();
      button('Go back').click(); await settle();
      const back = [state.open.id === plain, field.value, state.open.files.length, state.open.chat.temporary, says()];
      await press_(button_); type('x'); type(''); await settle();
      const again = [state.open.chat.temporary, says()];
      await press_(button_);
      const twice = [state.open.id === plain, field.value, state.open.files.length, says()];
      type(''); await press_(button_);
      const alone = says();
      await act.send({ chat: state.open.id, text: 'short' }); await idle(); await settle();
      return { kept, other, late, back, again, twice, alone };`);
    assert.deepEqual([seen.kept.same, seen.kept.temporary, seen.kept.text, seen.kept.sets.length, seen.kept.sets[0]?.temporary], [true, false, 'Worth keeping', 1, false]);
    const both = 'Your file and words are still in the normal chat, which is saved.Go back';
    assert.deepEqual(seen.other, { new: true, temporary: true, text: '', files: 0, told: both, toast: false });
    assert.equal(seen.late, both, 'it stays until somebody has read it');
    assert.deepEqual(seen.back, [true, 'About this file', 1, false, ''], 'the button goes back to the file and the words');
    assert.deepEqual([seen.again, seen.twice], [[true, both], [true, 'About this file', 1, '']], 'and so does "Temporary"');
    assert.equal(seen.alone, 'Your file is still in the normal chat, which is saved.Go back');
  });
  test('with a conversation in it the corner has the two ways out: keep, and erase without a question', async () => {
    const seen = await look('temporary', `${SIGNS}
      const [, ways] = $$('.hs-lc-passing');
      const before = signs();
      const id = state.open.id;
      ways.click(); await settle();
      const rows = $$('.hs-lc-menu-row').filter(shown).map((entry) => entry.querySelector('span span').textContent);
      $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Keep this chat')).click(); await settle();
      const kept = { ...signs(), same: state.open.id === id, told: document.body.textContent.includes('This chat is saved now.') };
      const again = await act.new({ temporary: true });
      await go('talk', { chat: again.id }); await ask('short please'); await idle(); await settle();
      ways.click(); await settle();
      $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Erase')).click();
      await until(() => shown($('.hs-lc-start')), 'the empty chat'); await settle();
      return { before, rows, kept, erased: sent('delete').map((entry) => entry.chat === again.id), gone: !state.chats.some((chat) => chat.id === again.id), after: signs(), dialog: $$('.hs-k-sheet, dialog[open], [role="alertdialog"]').filter(shown).length };`);
    assert.deepEqual(seen.before, { temporary: true, pressed: null, menu: true, dashed: 'dashed', note: NOTE });
    assert.deepEqual(seen.rows, ['Keep this chat', 'Erase']);
    assert.deepEqual(seen.kept, { temporary: false, pressed: null, menu: false, dashed: 'solid', note: '', same: true, told: true });
    assert.deepEqual([seen.erased, seen.gone, seen.dialog], [[true], true, 0]);
    assert.deepEqual(seen.after, { temporary: false, pressed: 'false', menu: false, dashed: 'solid', note: '' });
  });
  test('after "Keep this chat" the next words go into the field', async () => {
    const seen = await look('temporary', `
      field.focus();
      $$('.hs-lc-passing')[1].focus(); $$('.hs-lc-passing')[1].click(); await settle();
      const row = $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Keep this chat'));
      row.focus(); row.click(); await settle();
      return { kept: !state.open.chat.temporary, focus: document.activeElement === field };`);
    assert.deepEqual(seen, { kept: true, focus: true });
  });
  test('when it can not be kept it stays temporary, and the page says both', async () => {
    const seen = await look('temporary,fail=no_space', `${SIGNS}
      $$('.hs-lc-passing')[1].click(); await settle();
      $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Keep this chat')).click(); await settle();
      return { ...signs(), says: $$('.hs-k-toast').map((entry) => entry.textContent).join(' ') };`);
    assert.deepEqual([seen.temporary, seen.menu, seen.dashed, seen.note], [true, true, 'dashed', NOTE]);
    assert.match(seen.says, /This chat is still temporary\..*(disk|space|room)/i);
  });
  test('the small window says it too, and leaves keeping and erasing to Capiz', async () => {
    const seen = await look('window-temporary', `
      const box = $('.hs-lc-comp');
      return { dashed: getComputedStyle(box).borderTopStyle, note: shown($('.hs-lc-passing-note')) && $('.hs-lc-passing-note').textContent, head: shown($('.hs-lc-window-passing')) && $('.hs-lc-window-passing').textContent, buttons: $$('button').filter(shown).map((entry) => entry.textContent.trim() || entry.title).filter((words) => /keep|erase/i.test(words)) };`, { width: 460, height: 640 });
    assert.deepEqual(seen, { dashed: 'dashed', note: NOTE, head: 'Temporary', buttons: [] });
    const plain = await look('window', `return { dashed: getComputedStyle($('.hs-lc-comp')).borderTopStyle, note: shown($('.hs-lc-passing-note')), head: shown($('.hs-lc-window-passing')) };`, { width: 460, height: 640 });
    assert.deepEqual(plain, { dashed: 'solid', note: false, head: false });
  });
});

// ---------- the cursor ----------
describe('the cursor stays in the field', { skip, concurrency: 4 }, () => {
  // Real mouse and real keys: a script that calls click() takes no cursor away.
  const HANDS = `
      const keys = (text) => demoPress(...text);
      const named = (name) => until(() => $$('button').find((entry) => shown(entry) && (entry.getAttribute('aria-label') ?? entry.textContent.trim()) === name), name);
      const click = async (name) => { await demoClick(await named(name)); await settle(); };
      const cursor = () => (document.activeElement === field ? 'field' : document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName);`;
  test('"Temporary" on and off: what is typed next goes on where it was', async () => {
    const off = await look('temporary-new', `${HANDS}
      field.focus(); await keys('one'); await click('Temporary'); await keys('two');
      return [field.value, cursor(), state.open.chat.temporary];`);
    assert.deepEqual(off, ['onetwo', 'field', false]);
    const both = await look('start', `${HANDS}
      field.focus(); await keys('one'); await click('Temporary'); const on = state.open.chat.temporary; await keys('two'); await click('Temporary'); await keys('three');
      const mouse = [field.value, cursor(), on, state.open.chat.temporary];
      $$('.hs-lc-passing')[0].focus(); await demoPress('Space'); await settle(); $$('.hs-lc-passing')[0].focus(); await demoPress('Space'); await settle();
      return [mouse, [field.value, cursor(), state.open.chat.temporary]];`);
    assert.deepEqual(both, [['onetwothree', 'field', true, false], ['onetwothree', 'field', false]]);
  });
  test('a click on any button of the card leaves it there, and each button still does what it says', async () => {
    const files = await look('file-ready', `${HANDS}
      const names = () => state.open.files.map((file) => file.name);
      field.focus(); await keys('ab'); await click('Remove Questions.txt'); await keys('c');
      const removed = [field.value, cursor(), names()];
      await demoClick($('.hs-lc-web')); await settle(); await keys('d');
      return { removed, web: [field.value, cursor(), state.open.chat.web] };`);
    assert.deepEqual(files.removed, ['abc', 'field', ['Studio lease 2027.pdf', 'Kitchen.jpg']]);
    assert.deepEqual(files.web, ['abcd', 'field', true]);
    const notes = await look('refused', `${HANDS}
      field.focus(); await keys('ab'); const before = $$('.hs-lc-line').length;
      await click('Close this message'); await keys('c');
      return [before > 0, $$('.hs-lc-line').length < before, field.value, cursor()];`);
    assert.deepEqual(notes, [true, true, 'abc', 'field']);
    const other = await look('file', `${HANDS}
      // A menu takes the keys while it is open, and with Esc its button has them.
      field.focus(); await keys('ab'); await demoClick($('.hs-lc-model')); await settle();
      const menu = [shown($('.hs-lc-menus')), $('.hs-lc-menus').contains(document.activeElement)]; await demoPress('Escape'); await settle();
      const back = [shown($('.hs-lc-menus')), field.value, document.activeElement === $('.hs-lc-model')];
      // Nobody was writing: then a click does not begin it.
      field.blur(); await demoClick($('.hs-lc-web')); await settle();
      return { menu, back, away: [cursor() !== 'field', state.open.chat.web] };`);
    assert.deepEqual(other, { menu: [true, true], back: [false, 'ab', true], away: [true, true] });
  });
  test('with the keyboard every button is reached and pressed as before', async () => {
    const seen = await look('file-ready', `${HANDS}
      const names = () => state.open.files.map((file) => file.name);
      const reach = async (name, key) => { for (let i = 0; i < 30 && !cursor().includes(name) && !document.activeElement.textContent.includes(name); i += 1) await demoPress(key); return cursor(); };
      field.focus();
      const chip = await reach('Remove Questions.txt', 'shift+Tab'); await demoPress('Space'); await settle();
      const removed = names();
      field.focus();
      await reach('Web', 'Tab'); await demoPress('Space'); await settle(); const on = [document.activeElement === $('.hs-lc-web'), state.open.chat.web];
      await demoPress('Enter'); await settle(); const off = [document.activeElement === $('.hs-lc-web'), state.open.chat.web];
      return { chip, removed, on, off };`);
    assert.deepEqual(seen, { chip: 'Remove Questions.txt', removed: ['Studio lease 2027.pdf', 'Kitchen.jpg'], on: [true, true], off: [true, false] });
  });
});

// ---------- pictures ----------
/** 900 x 600 px in one colour, as an iPhone stores a photo. Made by tests/chat/swift/docs/pictures.swift. */
const HEIC = 'AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABhm1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAOZpcHJwAAAAxWlwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAADhAAAAlgAAAAJaXJvdAAAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAABd8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwBdcCShAAEAI0IBAQNwAAADALAAAAMAAAMAXaAHIgCYc8uIe5FlU3AgIGAIogABAAlEAcBhcshEU2QAAAAZaXBtYQAAAAAAAAABAAEGgQIDBYaEAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAAboAAAFAAAAAAW1kYXQAAAAAAAABUAAAATwoAa+EzSrqJpIoHnGGFllEkkkQRoF8xfkh3//cI+y+CVT7Fv2elHskxrwGhYcAAAMAAAMAAAMAL6A+bcX844qL8r803ggAAAMAAAMAAAMANuAisWIj7WKd/agAAAMAAAMAAAMAAdUKr16i2EUAAAMAAAMAAAMAAAMBlQLh8IoAAAMAAAMAAAMAAAMAGvAD0sAAAAMAAAMAAAMAAAMAf0AAAAMAAAMAAAMAAAMAAAMBbQAAAwAAAwAAAwAAAwAAwYAAAAMAAAMAAAMAAAMAP8AAAAMAAAMAAAMAAAgIAAADAAADAAADAADLgAAAAwAAAwAAAwAK2AAAAwAAAwAAAwBrwAAAAwAAAwAAAwKSAAADAAADAAALaAAAAwAAAwAAMCAAAAMAAAMAAKKAAAADAAADAAG/AAADAAADAAP6';
/** Pastes that are made here: the clipboard of the Mac is never touched. The lists are filled the way WebKit fills them, from its source; that a real ⌘V does the same can only be seen by hand. */
const PASTE = `
      const bytes = (base64) => Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0));
      const PNG = bytes('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAGCAIAAAB1kpiRAAAAEUlEQVR4nGOIqjiBBzEMXmkA0ahgGRi9JC8AAAAASUVORK5CYII=');
      /** 6 x 4 px, not packed. */
      const tiff = () => { const [w, h] = [6, 4], ifd = 8 + w * h * 3, view = new DataView(new ArrayBuffer(ifd + 2 + 10 * 12 + 4 + 6)); view.setUint16(0, 0x4949); view.setUint16(2, 42, true); view.setUint32(4, ifd, true);
        for (let i = 0; i < w * h; i += 1) { view.setUint8(8 + i * 3, 200); view.setUint8(9 + i * 3, 30); view.setUint8(10 + i * 3, 30); }
        const extra = ifd + 2 + 10 * 12 + 4; [8, 8, 8].forEach((bits, i) => view.setUint16(extra + i * 2, bits, true));
        const tags = [[256, 3, 1, w], [257, 3, 1, h], [258, 3, 3, extra], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 8], [277, 3, 1, 3], [278, 3, 1, h], [279, 4, 1, w * h * 3], [284, 3, 1, 1]];
        view.setUint16(ifd, tags.length, true); tags.forEach(([tag, type_, count, value], i) => { const at = ifd + 2 + i * 12; view.setUint16(at, tag, true); view.setUint16(at + 2, type_, true); view.setUint32(at + 4, count, true); view.setUint32(at + 8, value, true); });
        return new Uint8Array(view.buffer); };
      const file = (name, type_, data = PNG) => new File([data], name, { type: type_ });
      const paste = async (el, files, texts = {}) => {
        const data = new DataTransfer();
        for (const [kind, words] of Object.entries(texts)) data.setData(kind, words);
        for (const one of files) data.items.add(one);
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
        el.dispatchEvent(event);
        await wait(350); await bridge.quiet?.();
        return event.defaultPrevented;
      };
      const pasted = () => sent('file.paste').map((entry) => entry.mime);
      const hint = () => $('.hs-lc-lines').textContent;`;

describe('pictures of the person', { skip, concurrency: 4 }, () => {
  test('every shape of a copied picture lands in the field', async () => {
    const seen = await look('file', `${PASTE}
      const out = {};
      const one = async (name, ...how) => { const before = sent('file.paste').length; const taken = await paste(...how); out[name] = [taken, pasted().slice(before).join(), field.value]; type(''); };
      await one('screenshot', field, [file('image.png', 'image/png')]);
      await one('Safari, with the address of the picture', field, [file('image.png', 'image/png')], { 'text/plain': 'https://pictures.example/cat.jpg', 'text/uri-list': 'https://pictures.example/cat.jpg' });
      await one('Chrome, with a line of HTML', field, [file('image.png', 'image/png')], { 'text/html': '<meta charset="utf-8"><img src="https://pictures.example/cat.jpg" alt="A cat">' });
      await one('files of the Finder, with their names', field, [file('Kitchen.jpg', 'image/jpeg'), file('Bath.webp', 'image/webp')], { 'text/plain': 'Kitchen.jpg\\nBath.webp' });
      await one('TIFF', field, [file('scan.tiff', 'image/tiff', tiff())]);
      await one('HEIC', field, [file('IMG_0001.HEIC', 'image/heic', bytes('${HEIC}'))]);
      const [scan, photo] = await Promise.all(sent('file.paste').slice(-2).map(async (entry) => { const image = new Image(); image.src = 'data:' + entry.mime + ';base64,' + entry.base64; await image.decode(); const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const pen = canvas.getContext('2d'); pen.drawImage(image, 0, 0, 1, 1); return [image.naturalWidth, image.naturalHeight, [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((value) => Math.round(value / 50))]; }));
      return { out, scan, photo, chips: $$('.hs-lc-chip').filter(shown).length, hint: hint() };`);
    const png = [true, 'image/png', ''];
    assert.deepEqual(seen.out, { screenshot: png, 'Safari, with the address of the picture': png, 'Chrome, with a line of HTML': png, 'files of the Finder, with their names': [true, 'image/jpeg,image/webp', ''], TIFF: png, HEIC: png });
    assert.deepEqual([seen.scan, seen.photo], [[6, 4, [4, 1, 1]], [900, 600, [4, 2, 1]]], 'the same picture, only as PNG');
    assert.equal(seen.chips, 7);
    assert.equal(seen.hint, '');
  });
  test('text that brings a picture of itself along stays text, and so does an address alone', async () => {
    const seen = await look('file', `${PASTE}
      const word = await paste(field, [file('image.png', 'image/png')], { 'text/plain': 'The rent is due on the first.', 'text/html': '<p>The rent is due on the first.</p>' });
      const cell = await paste(field, [file('image.png', 'image/png')], { 'text/plain': 'https://bank.example/pay', 'text/html': '<table><tr><td>https://bank.example/pay</td></tr></table>' });
      const alone = await paste(field, [], { 'text/plain': 'https://bank.example/pay' });
      return { word, cell, alone, pasted: pasted(), hint: hint() };`);
    assert.deepEqual(seen, { word: false, cell: false, alone: false, pasted: [], hint: '' });
  });
  test('what can not be pasted says what to do, and a picture beside it still comes', async () => {
    const seen = await look('file', `${PASTE}
      const out = {};
      const one = async (name, ...how) => { const taken = await paste(...how); out[name] = [taken, hint()]; type('x'); type(''); await wait(60); };
      await one('pdf', field, [file('Lease.pdf', 'application/pdf')], { 'text/plain': 'Lease.pdf' });
      await one('nothing', field, []);
      await one('only an address in HTML', field, [], { 'text/html': '<img src="https://pictures.example/cat.jpg">' });
      await one('both', field, [file('Lease.pdf', 'application/pdf'), file('image.png', 'image/png')]);
      const good = pasted();
      await paste(field, [file('broken.tiff', 'image/tiff', new Uint8Array(40))]);
      return { out, good, after: pasted().length, broken: $$('.hs-k-toast').map((entry) => entry.textContent).join(' ') };`);
    const file = [true, 'Drop this file here, or choose it with +'];
    const nothing = [true, 'There was no text and no picture to paste.'];
    assert.deepEqual(seen.out, { pdf: file, nothing, 'only an address in HTML': nothing, both: file });
    assert.deepEqual([seen.good, seen.after], [['image/png'], 1]);
    assert.ok(seen.broken.length > 10, 'a picture that can not be read is told');
  });
  test('with the cursor nowhere the field is meant, and nothing goes on to the page of Hermes', async () => {
    const seen = await look('file', `${PASTE}
      let through = 0;
      const hermes = () => { through += 1; };
      document.addEventListener('paste', hermes);
      field.blur();
      const taken = await paste($('.hs-lc-words'), [file('image.png', 'image/png')]);
      const focus = document.activeElement === field;
      field.blur();
      await paste(document.body, [], { 'text/plain': 'some words' });
      const words = field.value;
      await go('find', { text: 'rent' }); await settle();
      await paste(document.body, [file('image.png', 'image/png')]);
      const here = [taken, focus, words, pasted().length, through];
      page.hide(); await wait(200);
      await paste(document.body, [file('image.png', 'image/png')]);
      return { here, hidden: [pasted().length, through] };`);
    assert.deepEqual(seen, { here: [true, true, 'some words', 1, 0], hidden: [1, 1] }, 'a hidden page lets go of the clipboard');
  });
  test('in the small window it works the same', async () => {
    const seen = await look('window', `${PASTE}
      await paste(field, [file('image.png', 'image/png')]);
      await paste(field, [file('scan.tiff', 'image/tiff', tiff())]);
      return { pasted: pasted(), own: sent('file.paste').every((entry) => entry.chat === state.window.chat) };`, { width: 460, height: 640 });
    assert.deepEqual(seen, { pasted: ['image/png', 'image/png'], own: true });
  });
  test('an answer shows a picture of the person or of a page where it names one; in a sentence the mark unfolds it, and an invented one stays a word', async () => {
    const mine = await look('pictures', `
      const picture = $('.hs-lc-turn.is-last .hs-lc-prose .hs-lc-pic');
      await until(() => !picture.classList.contains('is-coming'), 'the picture');
      return { shown: picture.querySelector('img').src.startsWith('data:image/'), file: sent('file.picture').at(-1).file === state.open.files[1].id, web: sent('web.picture').length };`);
    assert.deepEqual(mine, { shown: true, file: true, web: 0 });
    const web = await look('web-pictures', `
      const prose = $('.hs-lc-turn.is-last .hs-lc-answer > .hs-lc-prose');
      await until(() => prose.querySelector('.hs-lc-pic:not(.is-coming)'), 'the picture');
      const first = sent('web.picture').map((entry) => [entry.n, entry.k]);
      const marks = [...prose.querySelectorAll(':scope > p .hs-lc-mark')];
      const wrong = marks.at(-1).classList.contains('is-none');
      marks.at(-2).click();
      await until(() => $('.hs-lc-slip .hs-lc-pic:not(.is-coming)'), 'the slip');
      return { first, wrong, then: sent('web.picture').slice(1).map((entry) => [entry.n, entry.k]), high: $('.hs-lc-slip img').getBoundingClientRect().height <= 241, outside: [...document.images].filter((image) => !image.src.startsWith('data:')).length };`);
    assert.deepEqual(web, { first: [[1, 1]], wrong: true, then: [[1, 2]], high: true, outside: 0 });
  });
  test('a picture that comes late moves nothing that somebody reads below it', async () => {
    const seen = await look('pictures', `
      await until(() => $$('.hs-lc-shots .hs-lc-pic').length === 3 && !$('.hs-lc-shots .is-coming'), 'all of them');
      await settle();
      const last = $('.hs-lc-turn.is-last');
      const before = topOf(last);
      const above = $('.hs-lc-turn:not(.is-last) .hs-lc-pic');
      const high = above.getBoundingClientRect().height;
      above.style.setProperty('--h', String(Number(above.style.getPropertyValue('--h')) * 2)); await settle();
      return { before: Math.round(before), after: Math.round(topOf(last)), grown: above.getBoundingClientRect().height - high > 60 };`);
    assert.deepEqual(seen, { before: 14, after: 14, grown: true });
  });
  test('neither do diagrams that find their size after the chat was opened', async () => {
    const seen = await look('rich', `
      const id = state.open.id;
      await ask('short please'); await idle(); await settle();
      await go('talk', { chat: 'c-soup' }); await settle();
      await go('talk', { chat: id }); await settle(); await wait(900);
      const last = $('.hs-lc-turn.is-last');
      const figures = $$('.hs-lc-turn:not(.is-last) .hs-lc-fig svg').length;
      const before = Math.round(topOf(last));
      $('.hs-lc-turn:not(.is-last) .hs-lc-fig-stage > *').style.height = '900px'; await settle();
      return { figures: figures > 1, before, after: Math.round(topOf(last)) };`);
    assert.deepEqual(seen, { figures: true, before: 14, after: 14 });
  });
  for (const [scene, size, most] of [['pictures', { width: 992, height: 768 }, 320], ['window-pictures', { width: 460, height: 640 }, 215]]) {
    test(`they stand large and side by side in the conversation, and a click enlarges one (${scene})`, async () => {
      const seen = await look(scene, `
        const box = $('.hs-lc-turn.is-last .hs-lc-shots');
        await until(() => box.querySelectorAll('.hs-lc-pic:not(.is-coming)').length === 2, 'both');
        const all = [...box.querySelectorAll('.hs-lc-pic')];
        const places = all.map((entry) => { const at = entry.getBoundingClientRect(); return [Math.round(at.width), Math.round(at.top)]; });
        const names = all.map((entry) => entry.querySelector('img').alt);
        const opener = all[0].querySelector('button'); opener.focus(); opener.click(); await settle();
        const large = document.querySelector('.hs-lc-big');
        const open = shown(large) && large.contains(document.activeElement);
        press(document.activeElement, 'Escape'); await settle();
        return { places, names, cards: $$('.hs-lc-turn.is-last .hs-lc-file').length, open, shut: !document.querySelector('.hs-lc-big'), focus: document.activeElement === opener };`, size);
      const [[one, top], [two, other]] = seen.places;
      assert.ok(one === two && one > 150 && one <= most && top === other, JSON.stringify(seen.places));
      assert.deepEqual([seen.names, seen.cards, seen.open, seen.shut, seen.focus], [['Kitchen.jpg', 'Picture.png'], 0, true, true, true]);
    });
  }
});

// ---------- whose words they are ----------
/** Made up, like everything here. */
const LETTER = 'Dear Ms Example,\nyour visit is on Monday at nine. Please bring the results of your blood test.\n\nKind regards\nDr Sample';
const LINE = 'The tenant pays the rent on the first of each month, and the landlord returns the deposit within two weeks.';
const ADDRESS = 'https://pages.example/a/very/long/address/that/is/still/only/an/address/and/no/text/at/all/index.html';

test('a piece is a text of 80 letters or more than one line, and no bare address', () => {
  for (const text of [LETTER, LINE, 'one\ntwo', 'one\u2028two', `${ADDRESS} and more`]) assert.deepEqual(partsOfPaste(text), [[0, text.length]], text);
  for (const text of ['', 'Maria', 'Maria\n', ADDRESS, ` ${ADDRESS}\n`, 'x'.repeat(79)]) assert.deepEqual(partsOfPaste(text), [], text);
  // Nobody knows what of an older question was pasted: a short line is the person's own, everything else is a piece.
  assert.deepEqual([wordsOf({ text: 'Is this ok?' }).parts, wordsOf({ text: LETTER }).parts, wordsOf({ text: 'x'.repeat(301) }).parts], [[], [[0, LETTER.length]], [[0, 301]]]);
  assert.deepEqual(piecesOf(wordsOf({ text: `Is this ok? ${LINE} Thanks`, pasted: [LINE] })), [LINE]);
  assert.deepEqual(piecesOf(wordsOf({ text: `Is this ok? ${LINE} Thanks`, pasted: [] })), []);
  // Capiz takes 20 pieces: the last one goes on to the end of them all.
  const many = Array.from({ length: 23 }, (_, i) => `${LINE} ${i}.`);
  const some = piecesOf(wordsOf({ text: `${many.join(' and ')} and so on`, pasted: many }));
  assert.deepEqual([some.length, some[0], some.at(-1)], [20, many[0], many.slice(19).join(' and ')]);
  assert.deepEqual(piecesOf({ text: 'Maria > Maria', parts: [[0, 5], [6, 13]] }), ['> Maria'], 'a rest of a few letters is a word like any other');
});
test('whatever somebody types, takes away and brings back: a pasted letter is never taken for a typed one', () => {
  let seed = 11;
  const pick = (count) => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return ((seed ^ (seed >>> 12)) >>> 0) % count; };
  const some = () => ['ab', 'aa', 'aaa', 'b ', '\u{1f600}', '\u{1f642}', '\n', 'xyz ', 'a', 'b'][pick(10)];
  let [letters, missed, most] = [0, 0, 0];
  for (let round = 0; round < 150; round += 1) {
    const words = createWords();
    let now = { text: '', from: [] };        // from: of each letter, whether it was pasted; null: typed inside of a piece
    let [past, next] = [[], []];
    const step = (from, to, came, pasted) => {
      past.push(now); next = [];
      now = { text: now.text.slice(0, from) + came + now.text.slice(to), from: [...now.from.slice(0, from), ...Array(came.length).fill(pasted), ...now.from.slice(to)] };
    };
    const whole = (at) => (/^[\udc00-\udfff]/.test(now.text.slice(at)) ? at - 1 : at);
    for (let i = 0; i < 40; i += 1) {
      const kind = pick(10);
      const from = whole(pick(now.text.length + 1));
      const to = pick(3) ? from : whole(Math.min(now.text.length, from + pick(60)));
      if (kind < 6) { const came = pick(4) ? some() : ''; step(from, to, came, now.from[from - 1] !== false && now.from[to] !== false ? null : false); words.change(now.text, { at: from + came.length }); }
      else if (kind < 8) { const came = Array.from({ length: 30 + pick(40) }, some).join(''); step(from, to, came, partsOfPaste(came).length > 0); words.change(now.text, { at: from + came.length, start: from }); }
      else {
        const [take, give] = kind === 8 ? [past, next] : [next, past];
        if (!take.length) continue;
        give.push(now); now = take.pop();
        words.change(now.text, { at: now.text.length, back: true });
      }
      const covered = Array(now.text.length).fill(false);
      for (const [a, b] of words.now.parts) covered.fill(true, a, b);
      letters += now.from.filter((entry) => entry === true).length;
      missed += now.from.filter((entry, at) => entry === true && !covered[at]).length;
      const pieces = piecesOf(words.now);
      most = Math.max(most, pieces.length);
      assert.ok(pieces.length <= 20 && pieces.every((piece) => piece && now.text.includes(piece) && piece.isWellFormed()) && pieces.join('').length <= now.text.length, 'what goes out is what Capiz takes');
    }
  }
  // What is left are rests of at most 8 letters out of a piece that somebody had changed before.
  assert.ok(letters > 500000 && missed / letters < 0.0005, `${missed} of ${letters}`);
  assert.ok(most > 1, String(most));
});

test('a part of a pasted text stays one when it is cut or dragged to another place of the field', () => {
  const [before, half] = [LINE.slice(0, 52), LINE.slice(52)];
  const paste = (words, text, at = words.now.text.length) => words.change(words.now.text.slice(0, at) + text + words.now.text.slice(at), { at: at + text.length, start: at });
  const pasted = () => { const words = createWords(); paste(words, LINE); words.change(`${LINE} Is this ok? `, {}); return words; };
  assert.ok(half.length < 80);
  for (const [name, gone] of Object.entries({ end: half, middle: LINE.slice(20, 60), few: LINE.slice(4, 12) })) {
    const words = pasted();
    words.change(words.now.text.replace(gone, ''), { at: LINE.indexOf(gone) });
    paste(words, gone);
    assert.ok(piecesOf(words.now).includes(gone.trim()), `${name}: ${piecesOf(words.now)}`);
    assert.ok(!piecesOf(words.now).join().includes('Is this ok'), name);
  }
  // With the blank that the Mac puts beside a word that is dragged.
  const spaced = pasted(); spaced.change(`${before} Is this ok? `, { at: before.length }); paste(spaced, `  ${half}  `);
  assert.ok(piecesOf(spaced.now).includes(half.trim()), String(piecesOf(spaced.now)));
  // Fewer letters are a word like any other, and what stands in no piece is the person's own.
  const words = pasted(); paste(words, 'tenant'); paste(words, ' some words of my own');
  assert.deepEqual(piecesOf(words.now), [LINE]);
  // Whoever knows better says so: spoken words are never a piece.
  const spoken = pasted(); spoken.change(`${spoken.now.text}the deposit`, { partsIn: () => [] });
  assert.deepEqual(piecesOf(spoken.now), [LINE]);
});
test('a draft that nobody saw being typed is one piece from 80 letters on or with more than one line, and what is known of it stays', () => {
  const NOTHING = { text: '', parts: [] };
  for (const text of [LINE, 'x'.repeat(80), 'one\ntwo', LETTER]) assert.deepEqual(wordsAfter(NOTHING, text), { text, parts: [[0, text.length]] }, text);
  for (const text of ['', 'Is this ok?', 'x'.repeat(79), 'Is this ok?\n']) assert.deepEqual(wordsAfter(NOTHING, text), { text, parts: [] }, text);
  const known = { text: `Is this ok? ${LINE}`, parts: [[12, 12 + LINE.length]] };
  assert.equal(wordsAfter(known, known.text).parts, known.parts);
  // The other window went on with it: a few words are typed, more of them came from somewhere.
  assert.deepEqual(piecesOf(wordsAfter(known, `${known.text} Thanks for your help`)), [LINE]);
  assert.deepEqual(piecesOf(wordsAfter(known, `${known.text}\n${LETTER}`)), [`${LINE}\n${LETTER}`]);
});

test('"This is my own text" counts for what stands there, and never for what is pasted after it', () => {
  const paste = (words, text, at = words.now.text.length) => words.change(words.now.text.slice(0, at) + text + words.now.text.slice(at), { at: at + text.length, start: at });
  const mine = (words) => piecesOf({ text: words.now.text, parts: words.now.mine ?? [] });
  const own = (text = LINE) => { const words = createWords(); paste(words, text); words.claim(); return words; };
  assert.deepEqual([piecesOf(own().now), mine(own())], [[], [LINE]]);
  // Typed inside of it: still his own.
  const typed = own(); typed.change(LINE.replace('tenant', 'tenants'), { at: 11 });
  assert.deepEqual([piecesOf(typed.now), mine(typed)], [[], [LINE.replace('tenant', 'tenants')]]);
  // A letter behind it, in the middle of it, and in its place
  const behind = own(); paste(behind, `\n${LETTER}`);
  assert.deepEqual([piecesOf(behind.now), mine(behind)], [[LETTER], [LINE]]);
  const middle = own(); paste(middle, LETTER, 20);
  assert.deepEqual(piecesOf(middle.now), [LETTER]);
  const instead = own(); instead.change(LETTER, { at: LETTER.length, start: 0 });
  assert.deepEqual([piecesOf(instead.now), mine(instead)], [[LETTER], []]);
  // Gone and back again, by undo or by hand: it has to be said once more.
  const back = own(); back.change('x', { at: 1 }); back.change(LINE, { back: true });
  assert.deepEqual([piecesOf(back.now), mine(back)], [[], [LINE]], 'undo brings back what was said, too');
  const never = createWords(); paste(never, LETTER); never.change('x', { at: 1 }); paste(never, LINE); never.claim(); never.change(LETTER, { back: true });
  assert.deepEqual([piecesOf(never.now), mine(never)], [[LETTER], []], 'but not what was never said');
  const taken = own(); taken.claim(false);
  assert.deepEqual([piecesOf(taken.now), mine(taken)], [[LINE], []]);
  // Two drafts that come together, and a question that is changed
  const both = wordsBelow(own().now, own(LETTER).now);
  assert.deepEqual([both.parts, piecesOf({ text: both.text, parts: both.mine })], [[], [LINE, LETTER]]);
  assert.deepEqual(wordsOf({ text: LINE, pasted: ['tenant'], mine: true }), { text: LINE, parts: [], mine: [[0, LINE.length]] });
  // A quote out of a file never becomes his own, also right beside a pasted text, and when he types on its line.
  const quote = `> ${LINE}`, quoted = createWords(); paste(quoted, LETTER); paste(quoted, `\n${quote}\n\n`);
  quoted.change(`${LETTER}\n${quote}`, { at: LETTER.length + 1 + quote.length }); quoted.change(`${LETTER}\n${quote} ok?`, {});
  assert.deepEqual(piecesOf(quoted.now), [LETTER, quote]);
  quoted.claim();
  assert.deepEqual([piecesOf(quoted.now), mine(quoted)], [[quote], [LETTER]]);
  quoted.claim(false);
  assert.deepEqual([piecesOf(quoted.now), mine(quoted)], [[LETTER, quote], []]);
  const first = createWords(); paste(first, `${quote}\n\n`); paste(first, LETTER);
  assert.deepEqual(piecesOf(first.now).map(isOwnable), [false, true], 'behind a quote the button is there too');
  const again = wordsOf({ text: `${LETTER}\n${quote} ok?`, pasted: [quote], mine: true });
  assert.deepEqual([piecesOf(again), piecesOf({ text: again.text, parts: again.mine })], [[quote], [LETTER]], 'and when the question is changed');
  // In the middle of his text, and then he types in front of its sign; the button, "Undo" and the button again.
  const [upper, lower] = [LETTER, LETTER.toUpperCase()], inside = createWords(), at = upper.length + 1;
  paste(inside, `${upper}\n\n${lower}`);
  inside.change(`${upper}\n${quote}\n\n\n${lower}`, { at: at + quote.length + 2, start: at, partsIn: () => [[0, quote.length]] });
  inside.change(`${upper}\nlook: ${quote}\n\n\n${lower}`, { at: at + 6 });
  for (const on of [true, false, true]) inside.claim(on);
  assert.deepEqual([piecesOf(inside.now), mine(inside)], [[quote], [upper, lower]], 'a quote in the middle of a text');
  assert.equal(quoteOf(' one\u2028two\r\nthree\ffour '), '> one\n> two\n> three\n> four');
  // A quote and the name of a file come from the page itself. What is left of a pasted text is held back however short it is, so it has the button.
  assert.deepEqual([LINE, LETTER, `> ${LINE}`, ` > ${LETTER}`, 'About “Maria Sample.pdf”:', 'About page 3 of “Maria Sample.pdf”:', 'About the page from pages.example:', ADDRESS, 'a short rest', 'word'].map(isOwnable), [true, true, false, false, false, false, false, true, true, false]);
});

/** As it happened: a person's own question, pasted as a whole. */
const PROMPT = 'hey, help me write a post about my new app, and search the web https://pages.example/capiz';

describe('what was pasted', { skip, concurrency: 4 }, () => {
  // Real input, so that undo is WebKit's own; the paste itself is played, because the clipboard of the Mac is never touched.
  const WORDS = `${PASTE}
      const [LETTER, LINE, ADDRESS] = ${JSON.stringify([LETTER, LINE, ADDRESS])};
      const write = (text) => { field.focus(); for (const sign of text) document.execCommand('insertText', false, sign); };
      const pasteIn = (text) => { field.focus(); field.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertFromPaste', bubbles: true })); field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end'); field.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true })); };
      const drop = (text) => $('.hs-lc-comp').dispatchEvent(new CustomEvent('hs:drop', { detail: { text } }));
      const undo = () => document.execCommand('undo'), redo = () => document.execCommand('redo');
      /** Sends what stands in the field, and says what Capiz heard. */
      const send = async () => { $('.hs-lc-send').click(); await until(() => state.open.live.phase !== 'idle' || $('.hs-lc-line.is-warn'), 'an answer'); await idle(); await settle(); const { text, pasted } = sent('send').at(-1); return { text, pasted }; };`;
  test('goes along with the question as pasted, wherever it came from, and what was typed does not', async () => {
    const seen = await look('file', `${WORDS}
      const out = {};
      write('short: is this ok?'); out.typed = await send();
      write('short '); pasteIn('Maria Sample'); out.few = await send();
      write('short '); pasteIn(ADDRESS); out.address = await send();
      write('short, is this ok? '); pasteIn(LINE); write(' Thanks'); out.between = await send();
      pasteIn(LETTER); write('\\nshort: what now?'); out.behind = await send();
      field.blur(); const passed = await paste(document.body, [], { 'text/plain': LETTER }); write(' short'); out.around = await send();
      drop(LETTER); write(' short'); out.dropped = await send();
      write('short '); drop('blue'); out.word = await send();
      await go('composer', { text: 'Maria Sample', quote: true }); write('short: who is this?'); out.quote = await send();
      await go('composer', { text: 'About “Maria Sample.pdf”: ' }); write('short'); out.about = await send();
      return out;`);
    assert.deepEqual(seen.typed, { text: 'short: is this ok?', pasted: [] });
    assert.deepEqual([seen.few.pasted, seen.address.pasted, seen.word], [[], [], { text: 'short blue', pasted: [] }]);
    assert.deepEqual(seen.between, { text: `short, is this ok? ${LINE} Thanks`, pasted: [LINE] });
    for (const name of ['behind', 'around', 'dropped']) assert.deepEqual([name, seen[name].pasted, seen[name].text.startsWith(LETTER)], [name, [LETTER], true]);
    assert.deepEqual(seen.quote, { text: '> Maria Sample\n\nshort: who is this?', pasted: ['> Maria Sample'] }, 'a passage of a file is not typed, however short it is');
    assert.deepEqual(seen.about.pasted, ['About “Maria Sample.pdf”:'], 'and neither is the name of a file that a button put there');
  });
  const OWN = `${WORDS}
      const PROMPT = ${JSON.stringify(PROMPT)};
      const line = () => { const at = $$('.hs-lc-line').find((entry) => shown(entry) && /text/i.test(entry.textContent)); return at ? at.textContent : ''; };
      const hit = async (words) => { button(words).click(); await settle(); };`;
  test('"This is my own text" stands above the field with web search on, and counts until something else is pasted', async () => {
    const seen = await look('file', `${OWN}
      const out = {}, mine = () => { const { text, pasted, mine } = sent('send').at(-1); return { text, pasted, mine }; };
      pasteIn(PROMPT); await settle(); out.off = line(); type('');
      $('.hs-lc-web').click(); await settle();
      write('short'); await settle(); out.typed = line(); type('');
      await go('composer', { text: LINE, quote: true }); await settle(); out.quote = line(); type('');
      pasteIn(PROMPT); await settle(); out.pasted = line();
      await hit('This is my own text'); out.own = line(); out.cursor = document.activeElement === field;
      await hit('Undo'); out.undone = line(); await hit('This is my own text');
      write(' Thanks'); await settle(); out.goesOn = line();
      await send(); out.first = mine();
      out.after = line();
      pasteIn(PROMPT); await settle(); await hit('This is my own text'); write(' '); pasteIn(LETTER); await settle(); out.more = line();
      await send(); out.second = mine();
      return out;`);
    assert.deepEqual([seen.off, seen.typed, seen.quote], ['', '', ''], 'without the web nothing leaves the Mac, and a quote is nobody’s own text');
    assert.match(seen.pasted, /^Pasted text: its links stay closed, and its words are not searched\.This is my own text$/);
    assert.match(seen.own, /^Your own text: links may be opened and words searched\. Capiz keeps back the passwords, .+ that it recognises\.Undo$/);
    assert.deepEqual([seen.cursor, seen.undone, seen.goesOn, seen.after], [true, seen.pasted, seen.own, '']);
    assert.deepEqual(seen.first, { text: `${PROMPT} Thanks`, pasted: [], mine: [PROMPT] });
    assert.equal(seen.more, seen.pasted, 'a letter behind it is a stranger’s');
    assert.deepEqual(seen.second, { text: `${PROMPT} ${LETTER}`, pasted: [LETTER], mine: [PROMPT] });
  });
  for (const [scene, size] of [['file', undefined], ['window', { width: 420, height: 560 }]]) {
    test(`the line above the answer says that it was pasted, and one click answers again (${scene})`, async () => {
      const seen = await look(scene, `${OWN}
        const out = {}, row = () => $('.hs-lc-turn.is-last .hs-lc-how'), words = () => $$('.hs-lc-turn.is-last .hs-lc-how-part').map((entry) => entry.textContent.trim()).filter((text) => !/^(Thought|Read) /.test(text)).join(' | ');
        if (!state.open.chat.web) { $('.hs-lc-web').click(); await settle(); }
        pasteIn(PROMPT.replace('search the web', 'only private words')); await settle();
        $('.hs-lc-send').click(); await until(() => state.open.live.phase !== 'idle', 'an answer');
        out.early = Boolean(button('This is my own text', row())); await idle(); await settle();
        out.words = words();
        const own = button('This is my own text', row()), at = own.getBoundingClientRect(); out.inside = at.left >= 0 && at.right <= innerWidth && at.height >= 20;
        const why = own.previousElementSibling, said = why.querySelector('span:not(.hs-lc-how-glyph)'); out.whole = why.textContent.includes('pasted') && said.scrollWidth <= said.clientWidth + 1;
        $$('.hs-lc-turn.is-last .hs-lc-how-part').find((entry) => entry.textContent.includes('pasted')).click(); await settle();
        const box = $('.hs-lc-turn.is-last .hs-lc-found'); out.box = box.textContent; out.wide = box.scrollWidth <= box.clientWidth + 1;
        $('.hs-lc-web').click(); await settle(); out.off = Boolean(button('This is my own text', row())); $('.hs-lc-web').click(); await settle();
        button('This is my own text', row()).click(); await until(() => sent('again').length, 'again'); await idle(); await settle();
        out.sent = sent('again'); out.gone = !button('This is my own text', row()); out.version = state.open.messages.at(-1).ver.of; out.mine = state.open.messages.at(-2).mine;
        return out;`, size);
      assert.deepEqual([seen.early, seen.words], [false, 'Not opened or searched: this message was pasted']);
      assert.deepEqual([seen.inside, seen.whole, seen.wide, seen.off], [true, true, true, false], 'the reason can be read whole, and the button stands beside it');
      assert.match(seen.box, /Not searched: these words stayed on this Mac, because they may be private\. .+This link was not opened: pages\.example.+press “This is my own text”/s);
      assert.doesNotMatch(seen.box, /write them in your question/);
      assert.deepEqual(seen.sent.map(({ how, own }) => [how, own]), [['same', true]]);
      assert.deepEqual([seen.gone, seen.version, seen.mine], [true, 2, true]);
    });
  }
  test('of a question from before this version, where only the searches were held back, it can be said too', async () => {
    const seen = await look('file', `${OWN}
      $('.hs-lc-web').click(); await settle(); pasteIn(PROMPT); await send();
      const [question, last] = state.open.messages.slice(-2), out = {};
      const show_ = async (name, change, steps) => { bridge.emit([{ t: 'message', chat: state.open.id, message: { ...question, ...change } }, { t: 'message', chat: state.open.id, message: { ...last, steps } }]); await settle(); out[name] = [$$('.hs-lc-turn.is-last .hs-lc-how-part').map((entry) => entry.textContent.trim()).find((text) => !/^(Thought|Read) /.test(text)), Boolean(button('This is my own text', $('.hs-lc-turn.is-last')))]; };
      const no = [{ id: 's-1', kind: 'search', words: 'capiz', state: 'refused' }], yes = [{ id: 's-1', kind: 'search', words: 'capiz', state: 'done', found: [] }];
      await show_('old', { unopened: [] }, no); await show_('mine', { unopened: [], mine: true, pasted: [] }, no); await show_('secret', { unopened: ['pages.example'], mine: true, pasted: ['x'] }, []);
      await show_('quote', { unopened: [], pasted: ['> a quote'] }, no); await show_('both', { unopened: ['pages.example', 'other.example'] }, yes); await show_('fine', { unopened: [] }, yes); await show_('link', { unopened: ['pages.example'] }, []);
      return out;`);
    assert.deepEqual(seen, { old: ['Not searched, because this message was pasted', true], mine: ['Not searched: the words may be private', false], secret: ['Link not opened: it may be a private one', false],
      quote: ['Not searched: the words may be private', false], both: ['Searched the web for capiz, 2 links not opened', true], fine: ['Searched the web for capiz', false], link: ['Link not opened, because this message was pasted', true] });
  });
  test('stays known while somebody writes in it, and when undo brings it back', async () => {
    const seen = await look('file', `${WORDS}
      const out = {};
      const last = async (name) => { write(' short'); out[name] = (await send()).pasted; };
      pasteIn(LETTER); field.setSelectionRange(5, 7); write('Mrs'); field.setSelectionRange(field.value.length, field.value.length); await last('changed');
      // In this window everything is one step for WebKit's undo, so a step back to the middle is played.
      const back = (text) => { field.value = text; field.dispatchEvent(new InputEvent('input', { inputType: 'historyUndo', bubbles: true })); };
      write('short, my question. '); pasteIn(LETTER); const all = field.value; field.select(); write('x'); back(all); await last('undone');
      document.execCommand('insertText', false, LETTER); undo(); const gone = field.value; redo(); await last('redone');
      pasteIn(LETTER); field.select(); pasteIn(LETTER.replace('Dr Sample', 'Dr Other')); await last('twice');
      pasteIn(LETTER); field.select(); document.execCommand('delete'); await last('deleted');
      return { ...out, gone };`);
    assert.deepEqual(seen.changed, [LETTER.replace('Ms', 'Mrs')]);
    assert.deepEqual([seen.undone, seen.gone, seen.redone], [[LETTER], '', [LETTER]]);
    assert.deepEqual([seen.twice, seen.deleted], [[LETTER.replace('Dr Sample', 'Dr Other')], []]);
  });
  test('a part of it that is dragged to another place is still one, however WebKit tells it', async () => {
    const seen = await look('file', `${WORDS}
      const half = LINE.slice(52), tail = ' Is this ok?';
      const tell = (kind, text, from, to) => { field.value = text; field.setSelectionRange(from, to); field.dispatchEvent(new InputEvent('input', { inputType: kind, bubbles: true })); };
      const start = async () => { write('short '); pasteIn(LINE); write(tail); return 'short ' + LINE.slice(0, 52) + tail; };
      const out = {};
      // Taken out and put in, one after the other. What was dropped is selected then.
      const rest = await start(); const all = rest + half;
      tell('deleteByDrag', rest, 58, 58); tell('insertFromDrop', all, rest.length, all.length); out.two = await send();
      // Both at once.
      await start(); tell('insertFromDrop', all, rest.length, all.length); out.one = await send();
      return out;`);
    const text = `short ${LINE.slice(0, 52)} Is this ok?${LINE.slice(52)}`;
    for (const name of ['two', 'one']) assert.deepEqual([name, seen[name]], [name, { text, pasted: [LINE.slice(0, 52).trim(), LINE.slice(52).trim()] }]);
  });
  test('belongs to the draft of its chat; of a draft that comes from elsewhere only a short line counts as typed', async () => {
    const seen = await look('file', `${WORDS}
      const first = state.open.id;
      write('short, first '); pasteIn(LINE); await settle();
      const [second, third] = state.chats.filter((chat) => chat.id !== first && !chat.empty).map((chat) => chat.id);
      const out = {};
      await go('talk', { chat: second }); await settle(); write('short, second'); out.second = await send();
      await go('talk', { chat: first }); await settle(); page.hide(); await settle(); page.show(); await until(() => state.open?.id === first && field.value, 'the draft'); await settle(); out.first = await send();
      const draft = async (text) => { bridge.world.talks[third].draft = text; await go('talk', { chat: second }); await settle(); await go('talk', { chat: third }); await settle(); return send(); };
      out.line = await draft('short, is this ok?');
      out.letter = await draft('short ' + LETTER);
      out.long = await draft('short ' + LINE);
      return out;`);
    assert.deepEqual(seen.second, { text: 'short, second', pasted: [] });
    assert.deepEqual(seen.first, { text: `short, first ${LINE}`, pasted: [LINE] });
    assert.deepEqual(seen.line, { text: 'short, is this ok?', pasted: [] });
    assert.deepEqual(seen.letter, { text: `short ${LETTER}`, pasted: [`short ${LETTER}`] });
    assert.deepEqual(seen.long, { text: `short ${LINE}`, pasted: [`short ${LINE}`] });
  });
  test('is known again when a question is changed, and goes along into a temporary chat', async () => {
    const seen = await look('start', `${WORDS}
      const out = {};
      write('short, is this ok? '); pasteIn(LETTER); await settle();
      $$('.hs-lc-passing')[0].click(); await settle(); await wait(200);
      out.moved = [state.open.chat.temporary, await send()];
      const question = state.open.messages.at(-2);
      await go('composer', { edit: question.id }); await settle();
      field.setSelectionRange(0, 0); write('Again: '); out.changed = await send();
      write('short'); await send();
      out.known = question.pasted;
      return out;`);
    const text = `short, is this ok? ${LETTER}`;
    assert.deepEqual(seen.moved, [true, { text, pasted: [LETTER] }]);
    assert.deepEqual([seen.known, seen.changed], [[LETTER], { text: `Again: ${text}`, pasted: [LETTER] }]);
  });
  test('nothing of an erased chat stays behind, and the small window does the same', async () => {
    const seen = await look('temporary', `${WORDS}
      const id = state.open.id;
      pasteIn(LETTER); await settle();
      const kept = views => [...views.composer.el.querySelectorAll('*')].some((el) => el.value?.includes?.('blood test'));
      const before = kept(demo.views);
      $$('.hs-lc-passing')[1].click(); await settle(); $$('.hs-lc-menu-row').find((entry) => entry.textContent.includes('Erase')).click(); await until(() => shown($('.hs-lc-start')), 'the empty chat'); await settle();
      write('short'); return { before, after: kept(demo.views), pasted: (await send()).pasted, draft: sent('set').filter((entry) => entry.chat === state.open.id && /blood/.test(entry.draft ?? '')).length };`);
    assert.deepEqual(seen, { before: true, after: false, pasted: [], draft: 0 });
    const small = await look('window', `${WORDS}
      write('short '); pasteIn(LETTER); return send();`, { width: 460, height: 640 });
    assert.deepEqual(small, { text: `short ${LETTER}`, pasted: [LETTER] });
    // Pasted in the one window and sent in the other: that one only gets the words.
    const moved = await look('window', `${WORDS}
      const from = async (text) => { bridge.emit([{ t: 'draft', chat: state.open.id, text }]); await until(() => field.value === text, 'the draft'); await settle(); return (await send()).pasted; };
      return [await from('short ' + LINE), await from('short, is this ok?')];`, { width: 460, height: 640 });
    assert.deepEqual(moved, [[`short ${LINE}`], []]);
  });
});
