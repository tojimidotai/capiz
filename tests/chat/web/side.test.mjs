// The views around the conversation: the chats in the sidebar, the search, the panel, the menus and the small window.
// What is pure is checked here; the rest runs in the real WebKit, in a small frame of its own (side-frame.js) on the bare page of the demo, so
// that a fault of another view does not show up here. The small window is the real window.html.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelsOf } from '../../../Capiz/Web/studio/pages/local-chat/around.mjs';
import SIDE_WORDS from '../../../Capiz/Web/studio/pages/local-chat/strings-side.mjs';
import TALK_WORDS from '../../../Capiz/Web/studio/pages/local-chat/strings-talk.mjs';
import { afterOf, beforeOf, groupHits } from '../../../Capiz/Web/studio/pages/local-chat/find.mjs';
import { groupsOf } from '../../../Capiz/Web/studio/pages/local-chat/list.mjs';
import { keyOf, otherOf, pictureOf } from '../../../Capiz/Web/studio/pages/local-chat/menus-setup.mjs';
import { pagesUsed, thingsOf, wasRead } from '../../../Capiz/Web/studio/pages/local-chat/side.mjs';
import { build, play, skip } from './tool.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const FRAME = read('./side-frame.js');
const AUDIT = `const audit = async () => { ${read('./demo/audit.js')} };`;
/** Runs `script` with the views on the page: `views`, `go`, `went`, `sent()`, `engine`, `$`, `$$`, `settle()`, `model` (a button in the composer). */
async function look(scene, script, size) {
  const { result, noise } = await play(`${scene},bare`, `${FRAME}\n${script}`, size);
  assert.equal(noise, '', `${scene}: ${noise.slice(0, 600)}`);
  return result;
}
/** `m`: the real marks of the last answer. */
const MARKS = "const m = (await import(FOLDER + 'marks.mjs')).usedMarks(engine.state.open.messages.at(-1), engine.state.open.sources);";

// ---------- pure ----------
const chat = (id, change = {}) => ({ id, title: id, pinned: false, empty: false, temporary: false, updated: 0, ...change });

test('every level of thinking that Chat can show has its words, in the order from short to long', () => {
  assert.deepEqual(levelsOf({ thinking: ['xhigh', 'medium', 'low', 'high'] }), ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(levelsOf({ thinking: ['off', 'low', 'high', 'xhigh', 'max'] }), ['off', 'low', 'high', 'xhigh'], 'what Chat has no words for is not offered');
  assert.deepEqual(levelsOf(undefined), []);
  for (const level of ['off', 'low', 'medium', 'high', 'xhigh']) {
    for (const words of [SIDE_WORDS[`menusThink_${level}`], SIDE_WORDS[`menusThinkHelp_${level}`], TALK_WORDS[`composerThink_${level}`]]) assert.ok(words, level);
  }
});

test('chats stand by day, and a day is a day of the calendar', () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  const at = (...date) => new Date(...date).getTime();
  const groups = groupsOf([
    chat('old', { updated: at(2025, 10, 3) }), chat('today', { updated: at(2026, 11, 25, 0, 10) }), chat('minutes', { updated: at(2026, 11, 24, 23, 50) }), chat('pin', { updated: at(2025, 1, 1), pinned: true }),
    chat('six', { updated: at(2026, 11, 19) }), chat('seven', { updated: at(2026, 11, 18) }), chat('later', { updated: at(2026, 11, 25, 9) }), chat('november', { updated: at(2026, 10, 2) }),
  ], now);
  assert.deepEqual(groups.map((group) => [group.key, group.chats.map((entry) => entry.id)]), [
    ['pinned', ['pin']], ['today', ['later', 'today']], ['yesterday', ['minutes']], ['week', ['six']], ['month', ['seven']], ['2026-10', ['november']], ['2025-10', ['old']],
  ]);
  // The night in which the clocks change has 23 hours; the day before it is still yesterday.
  assert.equal(groupsOf([chat('a', { updated: at(2027, 2, 27, 23) })], at(2027, 2, 28, 12))[0].key, 'yesterday');
  const [first, second] = groupsOf([chat('pin', { pinned: true, updated: now }), chat('old secret', { temporary: true, updated: at(2026, 11, 20) }), chat('secret', { temporary: true, updated: now })], now);
  assert.deepEqual([first.key, first.chats.map((entry) => entry.id), second.key], ['temporary', ['secret', 'old secret'], 'pinned'], 'the temporary ones stand at the top, however old they are');
});

test('hits of a search stand under their chat, and neither one that is gone nor a temporary one is there', () => {
  const chats = [chat('a', { title: 'Rent', updated: 5 }), chat('b', { title: 'The deposit', updated: 1 }), chat('c', { title: 'Deposit', empty: true }), chat('d', { title: 'My deposit', temporary: true })];
  const groups = groupHits(chats, [{ chat: 'a', message: 1 }, { chat: 'gone', message: 2 }, { chat: 'a', message: 3 }, { chat: 'd', message: 4 }], 'DEPOSIT');
  assert.deepEqual(groups.map((group) => [group.chat.id, group.named, group.hits.length]), [['b', true, 0], ['a', false, 2]]);
});

test('a place that Capiz cut in the middle of a word begins and ends with a whole one', () => {
  assert.equal(beforeOf('The [d1 p3]** rent** is '), 'The rent is ');
  assert.equal(beforeOf('ting is not in the document at all, so please do ask the nice '), '… is not in the document at all, so please do ask the nice ');
  assert.equal(afterOf(` has to keep it${' in an account'.repeat(8)} of its own yo`), ` has to keep it${' in an account'.repeat(8)} of its own …`);
  assert.equal(afterOf(' come in?'), ' come in?');
  assert.equal(beforeOf('x'.repeat(60)), 'x'.repeat(60));
});

test('the panel offers what can be shown: files that could be read, and sources that an answer used', () => {
  const marks = [{ kind: 'page', file: 'f', page: 18 }, { kind: 'page', file: 'f', page: 3 }, { kind: 'page', file: 'f', page: 18 }, { kind: 'page', file: 'g', page: 0 }, { kind: 'source', n: 2 }];
  assert.deepEqual(pagesUsed(marks, 'f'), [3, 18]);
  assert.deepEqual(pagesUsed(marks, 'g'), []);
  const open = { files: [{ id: 'f', state: 'ready' }, { id: 'x', state: 'failed' }], sources: [{ n: 1 }, { n: 2 }] };
  assert.deepEqual(thingsOf(open, marks).map((thing) => thing.key), ['f', 'w2']);
});

test('a page counts as read if an answer was given it, whatever would fit into the next question', () => {
  const answers = [{ role: 'user' }, { role: 'model', given: [{ file: 'a', from: 1, to: 4 }, { file: 'b', from: 3, to: 9 }] }];
  const sent = (id) => ({ id, sent: true, fits: 0 });
  assert.deepEqual([1, 4, 5].map((page) => wasRead(sent('a'), page, answers)), [true, true, false]);
  assert.deepEqual([2, 3].map((page) => wasRead(sent('b'), page, answers)), [false, true]);
  assert.ok(wasRead(sent('c'), 2, answers), 'nobody knows, so nothing is claimed');
  assert.deepEqual([3, 4].map((page) => wasRead({ id: 'd', sent: false, fits: 3 }, page, answers)), [true, false], 'one that is not sent yet');
});

test('the set-up says what is missing, and takes only what can be a key', () => {
  const state = (name, more = {}) => pictureOf({ state: name, models: [], ...more });
  assert.deepEqual([pictureOf(null), state('unknown'), state('searching'), state('missing'), state('missing', { error: 'omlx_other' }), state('off'), state('needs-key'), state('bad-key'), state('ready'), state('ready', { models: [{}] })],
    ['looking', 'looking', 'looking', 'missing', 'other', 'off', 'key', 'key', 'empty', 'ready']);
  assert.deepEqual(['  example-key-0000 \n', 'two words', 'kéy', '', 'x'.repeat(513)].map(keyOf), ['example-key-0000', '', '', '', '']);
  // A key that belongs to the other search service is not sent to this one. What nobody knows may be a key.
  assert.deepEqual([['firecrawl', 'tvly-made-up'], ['tavily', 'FC-made-up'], ['tavily', 'tvly-made-up'], ['firecrawl', 'fc-made-up'], ['tavily', 'made-up']].map(([id, key]) => otherOf(id, key)), ['tavily', 'firecrawl', '', '', '']);
});

test('the page of the small window has no script in it, and its policy forbids every connection', () => {
  const page = read('../../../Capiz/Web/studio/pages/local-chat/window.html');
  assert.deepEqual([...page.matchAll(/<script\b[^>]*>([^<]*)<\/script>/g)].map((found) => [found[0].includes('src="window.mjs"'), found[1]]), [[true, '']]);
  assert.ok(!/\son\w+=|javascript:|https?:|<style|<iframe|<base/i.test(page));
  const policy = page.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const part of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'"]) assert.ok(policy.includes(part), part);
});

await build();

// ---------- the chats in the sidebar ----------
describe('the chats in the sidebar', { skip, concurrency: 4 }, () => {
  test('groups, the open chat, a dot for what is new, and a chat that is being written', async () => {
    const seen = await look('unread,side', `
      return { groups: $$('.hs-lc-list-group').map((group) => [group.firstChild.textContent, group.querySelectorAll('.hs-side-row').length]), here: $$('[aria-current="true"]').map((row) => row.title), busy: $$('.hs-lc-list-row .hs-k-spinner').map((sign) => sign.closest('.hs-side-row').dataset.row), dots: $$('.hs-lc-list-dot').map((dot) => [dot.closest('.hs-side-row').dataset.row, dot.getAttribute('aria-label')]),
        named: $$('.hs-side-more').every((button) => button.getAttribute('aria-label').startsWith('Options for ')) };`, { width: 1280, height: 800 });
    assert.deepEqual(seen.here, ['Rental contract for the studio']);
    assert.equal(seen.groups[0][0], 'Pinned');
    assert.equal(seen.groups.reduce((sum, [, count]) => sum + count, 0), 6);
    assert.deepEqual(Object.fromEntries(seen.dots), { 'c-soup': 'Finished, not looked at yet', 'c-moving': 'Finished, not looked at yet' });
    assert.deepEqual(seen.busy, ['c-interest']);
    assert.ok(seen.named);
  });

  test('the menu at a name: right-click or "…", and what each point does', async () => {
    const seen = await look('file,side', `
      const row = $('[data-row="c-soup"]');
      const open = async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })); await settle(); return $$('.hs-k-menu-item'); };
      const points = (await open()).map((item) => item.textContent);
      const asked = row.classList.contains('is-asked');
      const choose = async (text) => { const items = $$('.hs-k-menu-item').length ? $$('.hs-k-menu-item') : await open(); items.find((item) => item.textContent === text).click(); await settle(); };
      const after = [];
      for (const text of ['Pin to the top', 'Open in its own window', 'Save as a file…', 'Larger letters', 'Smaller letters']) { await choose(text); after.push(sent().at(-1)); }
      const pinned = row.closest('.hs-lc-list-group').dataset.group;
      row.querySelector('.hs-side-more').click(); await settle();
      await choose('Delete…');
      return { points, asked, after, pinned, gone: !$('[data-row="c-soup"]'), deleted: sent().at(-1), focus: document.activeElement.closest('.hs-side-row')?.dataset.row ?? document.activeElement.tagName };`, { width: 1280, height: 800 });
    assert.deepEqual(seen.points, ['Rename', 'Pin to the top', 'Open in its own window', 'Save as a file…', 'Larger letters', 'Smaller letters', 'Delete…']);
    assert.ok(seen.asked && seen.gone);
    assert.equal(seen.pinned, 'pinned');
    assert.deepEqual(seen.after, [['set', { chat: 'c-soup', pinned: true }], ['window.open', { chat: 'c-soup' }], ['save', { chat: 'c-soup' }], ['prefs.set', { textSize: 17 }], ['prefs.set', { textSize: 15 }]]);
    assert.deepEqual(seen.deleted, ['delete', { chat: 'c-soup' }]);
    assert.notEqual(seen.focus, 'BODY');
  });

  test('a name is changed where it stands: Return keeps it, Esc does not, and an empty one changes nothing', async () => {
    const seen = await look('file,side', `
      const row = $('[data-row="c-soup"]');
      const rename = async (words, key) => {
        row.querySelector('.hs-side-more').click(); await settle();
        $$('.hs-k-menu-item')[0].click(); await settle();
        const field = $('.hs-lc-list-name');
        const was = [field.value, document.activeElement === field];
        field.value = words;
        // Something else in the list changes meanwhile: the field stays.
        await engine.act.set({ chat: 'c-words', pinned: true }); await settle();
        const kept = field.isConnected && document.activeElement === field && field.value === words;
        await demoPress(key); await settle();
        return [...was, kept, row.querySelector('.hs-side-label').textContent, document.activeElement === row.firstChild, Boolean($('.hs-lc-list-name'))];
      };
      const first = await rename('Lentils', 'Enter');
      const second = await rename('Something else', 'Escape');
      const third = await rename('   ', 'Enter');
      return { first, second, third, calls: sent().filter(([name, body]) => name === 'set' && body.title) };`, { width: 1280, height: 800 });
    assert.deepEqual(seen.first, ['Soup without milk', true, true, 'Lentils', true, false]);
    assert.deepEqual(seen.second, ['Lentils', true, true, 'Lentils', true, false]);
    assert.deepEqual(seen.third, ['Lentils', true, true, 'Lentils', true, false]);
    assert.deepEqual(seen.calls, [['set', { chat: 'c-soup', title: 'Lentils' }]]);
  });

  test('a name is only text, a chat without one can still be found, and a click opens the chat', async () => {
    const seen = await look('file,side', `
      await engine.act.set({ chat: 'c-soup', title: '<img src=x onerror=alert(1)> ' + 'long'.repeat(25) }); await settle();
      const row = $('[data-row="c-soup"]');
      row.firstChild.click(); await settle();
      return { text: row.querySelector('.hs-side-label').textContent, images: row.querySelectorAll('img').length, wide: row.scrollWidth <= row.clientWidth, went: went.at(-1), open: engine.state.open.id };`, { width: 1280, height: 800 });
    assert.ok(seen.text.startsWith('<img src=x onerror=alert(1)> long'));
    assert.deepEqual([seen.images, seen.wide, seen.went, seen.open], [0, true, ['talk', { chat: 'c-soup' }], 'c-soup']);
  });

  test('rows that stay the same are not touched, also with a hundred chats', async () => {
    const seen = await look('long,side', `
      const rows = new Set($$('.hs-side-item > .hs-side-label'));
      await engine.act.set({ chat: 'c-soup', title: 'New name' }); await settle();
      const now = $$('.hs-side-item > .hs-side-label');
      return { rows: now.length, fresh: now.filter((row) => !rows.has(row)).map((row) => row.textContent) };`, { width: 1280, height: 800 });
    assert.equal(seen.rows, 66);
    assert.deepEqual(seen.fresh, ['New name']);
  });
});

describe('temporary chats in the sidebar', { skip, concurrency: 4 }, () => {
  const WIDE = { width: 1280, height: 800 };
  test('a group of their own at the top with the dashed bubble, a menu without a pin, erased at once', async () => {
    const seen = await look('temporary,side', `
      const group = $('.hs-lc-list-group');
      const row = group.querySelector('.hs-side-row');
      const signs = $$('.hs-lc-list-sign').map((sign) => [sign.closest('.hs-side-row').dataset.row, sign.getAttribute('aria-label')]);
      const title = group.firstChild.textContent;
      const count = group.querySelectorAll('.hs-side-row').length;
      row.querySelector('.hs-side-more').click(); await settle();
      const points = $$('.hs-k-menu-item').map((item) => item.textContent);
      $$('.hs-k-menu-item').find((item) => item.textContent === 'Erase').click(); await settle();
      return { title, count, signs, points, gone: !$('[data-row="c-secret"]'), call: sent().find(([command]) => command === 'delete'), left: $$('.hs-lc-list-sign').length, dialog: $$('[role="alertdialog"]').length };`, WIDE);
    assert.deepEqual([seen.title, seen.count, seen.signs], ['Temporary', 1, [['c-secret', 'Not saved']]]);
    assert.deepEqual(seen.points, ['Rename', 'Keep this chat', 'Open in its own window', 'Save as a file…', 'Larger letters', 'Smaller letters', 'Erase']);
    assert.deepEqual([seen.gone, seen.call, seen.left, seen.dialog], [true, ['delete', { chat: 'c-secret' }], 0, 0]);
  });

  test('"Keep this chat" puts it among the others', async () => {
    const seen = await look('temporary,side', `
      $('[data-row="c-secret"] .hs-side-more').click(); await settle();
      $$('.hs-k-menu-item').find((item) => item.textContent === 'Keep this chat').click(); await settle();
      return { group: $('[data-row="c-secret"]').closest('.hs-lc-list-group').dataset.group, call: sent().findLast(([command]) => command === 'set'), signs: $$('.hs-lc-list-sign').length };`, WIDE);
    assert.deepEqual(seen, { group: 'today', call: ['set', { chat: 'c-secret', temporary: false }], signs: 0 });
  });

  test('the arrow beside "New chat" begins one; it stands in the list while it is empty, and an ordinary empty chat does not', async () => {
    const seen = await look('file,side', `
      const rows = () => $$('.hs-side-row').length;
      const before = rows();
      $('.hs-lc-list-ways').click(); await settle();
      const titles = $$('.hs-k-menu-item').map((item) => item.innerText.replace(/\\s+/g, ' ').trim());
      $$('.hs-k-menu-item')[1].click(); await settle();
      const fresh = [went.at(-1), rows() - before, $('.hs-lc-list-group').dataset.group, $('[aria-current="true"]')?.title];
      $('.hs-side-new').click(); await settle();
      return { titles, fresh, plain: [went.at(-1), rows() - before] };`, WIDE);
    assert.deepEqual(seen.titles, ['New chat', 'Temporary chat Not saved']);
    assert.deepEqual(seen.fresh, [['start', { temporary: true }], 1, 'temporary', 'New temporary chat']);
    assert.deepEqual(seen.plain, [['start', {}], 0]);
  });

  test('a search shows neither its name nor its words, and leads back to it', async () => {
    const seen = await look('temporary,side', `
      const field = $('.hs-lc-list input');
      const type = async (text) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); await settle(); await settle(); };
      await type('friend');
      const found = [$$('.hs-lc-list-group').length, $$('.hs-lc-find article').length];
      await type('');
      return { found, back: went.at(-1), open: engine.state.open.id };`, WIDE);
    assert.deepEqual(seen, { found: [0, 0], back: ['talk', { chat: 'c-secret' }], open: 'c-secret' });
  });
});

// ---------- the search ----------
describe('the search', { skip, concurrency: 4 }, () => {
  test('the page changes only after the first letter, the names in the sidebar follow, and clearing goes back', async () => {
    const seen = await look('file,side', `
      const field = $('.hs-lc-list input');
      const type = async (text) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); await settle(); };
      field.focus(); await settle();
      const before = went.length;
      await type('  ');
      const blank = went.length;
      await type('deposit');
      const found = { went: went.at(-1), count: $('.hs-lc-find header p').textContent, names: $$('.hs-side-item').map((row) => row.title), field: !$('.hs-lc-find-field').hidden, marks: $$('.hs-lc-find-hit mark').map((mark) => mark.textContent), raw: $('.hs-lc-find-list').textContent.includes('[d1') };
      await type('');
      return { before, blank, found, back: went.at(-1), names: $$('.hs-side-item').length, focus: document.activeElement === field, hidden: views.find.el.hidden };`, { width: 1280, height: 800 });
    assert.equal(seen.blank, seen.before);
    assert.deepEqual(seen.found.went, ['find', { text: 'deposit' }]);
    assert.equal(seen.found.count, '4 places in 3 chats');
    assert.deepEqual(seen.found.names, ['How interest on a deposit works']);
    assert.equal(seen.found.field, false);
    assert.ok(seen.found.marks.length === 3 && seen.found.marks.every((mark) => mark === 'deposit'));
    assert.equal(seen.found.raw, false);
    assert.deepEqual([seen.back, seen.names, seen.focus, seen.hidden], [['talk', { chat: 'c-lease' }], 6, true, true]);
  });

  test('a click lands on the message, also in another version; without a sidebar the page has the field', async () => {
    const seen = await look('versions', `
      await go('find', { text: 'six rents' }); await settle();
      const hit = $('.hs-lc-find-hit');
      const field = $('.hs-lc-find-field input');
      const out = { who: hit.firstChild.textContent, field: field.getClientRects().length > 0 && field.value };
      const open = $('.hs-lc-find h3 button').title;
      hit.click(); await settle();
      return { ...out, open, went: went.at(-1) };`);
    assert.equal(seen.field, 'six rents');
    assert.ok(seen.who.startsWith('Answer'), seen.who);
    assert.equal(seen.open, 'Open “Rental contract for the studio”');
    assert.deepEqual([seen.went[0], seen.went[1].chat], ['talk', 'c-lease']);
    assert.ok(seen.went[1].message);
  });

  test('an older answer does not replace a newer one, many places fold, and nothing found says where it looked', async () => {
    const seen = await look('long,side', `
      void go('find', { text: 'cat' }); await go('find', { text: 'landlord' }); await settle();
      const title = $('.hs-lc-find h2').textContent;
      const lease = $('.hs-lc-find article[data-chat="c-lease"]');
      const few = lease.querySelectorAll('.hs-lc-find-hit').length;
      const more = lease.querySelector('.hs-lc-find-more').textContent;
      lease.querySelector('.hs-lc-find-more').click(); await settle();
      const hits = $$('.hs-lc-find article[data-chat="c-lease"] .hs-lc-find-hit');
      const focus = hits.indexOf(document.activeElement);
      await demoPress('ArrowUp');
      const up = $$('.hs-lc-find button').indexOf(document.activeElement) >= 0 && hits.indexOf(document.activeElement);
      await go('find', { text: 'zebra' }); await settle();
      const none = $('.hs-lc-find-in').innerText;
      await demoPress('Escape'); await settle();
      return { title, few, more, all: hits.length, focus, up, none, field: $('.hs-lc-list input').value };`, { width: 1280, height: 800 });
    assert.equal(seen.title, '“landlord”');
    assert.equal(seen.few, 3);
    assert.equal(seen.more, `${seen.all - 3} more places`);
    assert.deepEqual([seen.focus, seen.up], [3, 2]);
    assert.ok(seen.none.includes('Nothing found') && seen.none.includes('It does not search inside files.'));
  });

  test('when the search does not work it says so and can be tried again', async () => {
    const seen = await look('file,fail=no_space', `await go('find', { text: 'rent' }); await settle(); return [$('.hs-lc-find-none').textContent, $('.hs-lc-find-list .hs-k-btn').textContent, $('.hs-lc-find-none').getAttribute('role')];`);
    assert.deepEqual(seen, ['The disk is full. Capiz could not save this.', 'Try again', 'alert']);
  });
});

// ---------- the panel ----------
describe('the panel', { skip, concurrency: 4 }, () => {
  test('the real page with its passage, tabs for the pages of the answers, and "Ask about this passage"', async () => {
    const seen = await look('file', `${MARKS}
      const at = m.find((mark) => mark.page === 5);
      await go('side', { mark: at, near: 'The deposit is $7,350, three months rent' }); await settle();
      const image = $('.hs-lc-side-paper img');
      const out = { src: image.src.slice(0, 23), alt: image.alt, drawn: image.naturalWidth, spots: $$('.hs-lc-side-spot').length, caption: $('.hs-lc-side-caption').textContent, tabs: $$('.hs-lc-side-tabs button').map((tab) => [tab.textContent, tab.getAttribute('aria-current')]), focus: document.activeElement.tagName };
      $$('.hs-lc-side footer button')[0].click(); await settle();
      const ask = went.at(-1);
      $$('.hs-lc-side-tabs button')[0].click(); await settle();
      const page = $('.hs-lc-side-steps input').value;
      const near = sent().findLast(([name]) => name === 'file.page')[1].near;
      $$('.hs-lc-side-line button').at(-1).click(); await settle();
      return { ...out, ask, page, near, text: $('.hs-lc-side-text')?.textContent.length > 40, picture: Boolean($('.hs-lc-side-paper')) };`, { width: 1280, height: 800 });
    assert.equal(seen.src, 'data:image/jpeg;base64,');
    assert.ok(seen.drawn > 900 && seen.spots >= 1);
    assert.equal(seen.alt, 'Page 5 of Studio lease 2027.pdf. “Show text” gives its words.');
    assert.equal(seen.caption, 'Closest passage on page 5');
    assert.deepEqual(seen.tabs, [['3', null], ['4', null], ['5', 'page'], ['18', null]]);
    assert.equal(seen.focus, 'H2');
    assert.equal(seen.ask[0], 'composer');
    assert.ok(seen.ask[1].quote && seen.ask[1].text.includes('$7,350'));
    assert.equal(seen.page, '3');
    assert.ok(seen.near.length > 5 && !seen.near.includes('['));
    assert.deepEqual([seen.text, seen.picture], [true, false]);
  });

  test('going through the pages: buttons, arrow keys, a number; and only the last wish is drawn', async () => {
    const seen = await look('file', `${MARKS}
      await go('side', { mark: m[0] }); await settle();
      const field = $('.hs-lc-side-steps input');
      const [before, next] = $$('.hs-lc-side-steps button');
      next.click(); next.click(); next.click(); await settle();
      const three = [field.value, $('.hs-lc-side-paper img').alt.split(' of ')[0]];
      const type = async (text) => { field.focus(); field.value = text; await demoPress('Enter'); await settle(); return field.value; };
      const typed = [await type('24'), next.disabled, await type('99'), await type('x'), await type('1'), before.disabled];
      $('.hs-lc-side-scroll').focus(); await demoPress('ArrowRight'); await settle();
      return { three, typed, arrow: field.value };`, { width: 1280, height: 800 });
    assert.deepEqual(seen.three, ['6', 'Page 6']);
    assert.deepEqual(seen.typed, ['24', true, '24', '24', '1', true]);
    assert.equal(seen.arrow, '2');
  });

  test('a web source: the text that the model got, the true address, and that a page was not opened', async () => {
    const seen = await look('web', `${MARKS}
      const sources = m.filter((mark) => mark.kind === 'source');
      await go('side', { mark: sources.find((mark) => mark.source.read), near: 'one month of rent at most' }); await settle();
      const read = { caption: $('.hs-lc-side-caption').textContent, text: $('.hs-lc-side-text').textContent.length > 20, steps: $('.hs-lc-side-steps').hidden };
      await go('side', { mark: sources.find((mark) => !mark.source.read) }); await settle();
      const listed = { caption: $('.hs-lc-side-caption').textContent, address: $('.hs-lc-side-address').textContent };
      $$('.hs-lc-side footer button')[1].click(); await settle();
      return { read, listed, link: sent().at(-1), outside: (await demoNet()).asked };`, { width: 1280, height: 800 });
    assert.ok(seen.read.text && seen.read.steps && seen.read.caption.startsWith('Text the model got'), seen.read.caption);
    assert.equal(seen.listed.caption, 'From the list of results. This page was not opened.');
    assert.deepEqual(seen.link, ['link', { chat: 'c-lease', url: seen.listed.address }]);
    assert.deepEqual(seen.outside, []);
  });

  test('text of files is never HTML, a file that was taken out says so, and a picture has no pages', async () => {
    const hostile = await look('files', `
      const lease = engine.state.open.files.find((file) => file.kind === 'text');
      demo.bridge.world.pages[lease.name] = ['<img src=x onerror=alert(1)><script>document.title = "changed"</script> [link](https://attacker.example/)'];
      await go('side', { mark: { kind: 'page', key: 'd2', n: 2, page: 0, file: lease.id, name: lease.name, pages: 0 } }); await settle();
      const box = $('.hs-lc-side-text');
      const out = { text: box.textContent.slice(0, 28), inside: box.children.length, title: document.title };
      $('.hs-lc-side-name').click(); await settle();
      return { ...out, things: $$('.hs-k-menu-item').map((item) => item.textContent), finder: $$('.hs-lc-side footer button')[1].textContent };`, { width: 1280, height: 800 });
    assert.deepEqual([hostile.text, hostile.inside], ['<img src=x onerror=alert(1)>', 0]);
    assert.notEqual(hostile.title, 'changed');
    assert.deepEqual(hostile.things, ['Studio lease 2027.pdf', 'Questions.txt', 'Letter to the landlord.docx']);
    assert.equal(hostile.finder, 'Show in Finder');
    const out = await look('file-out', `await go('side'); await settle(); return $('.hs-lc-side-caption').textContent;`);
    assert.equal(out, 'Taken out. The model does not read this file any more.');
    const picture = await look('pictures', `await go('side'); await settle(); return [$('.hs-lc-side-steps').hidden, $('.hs-lc-side-paper img').alt, $$('.hs-lc-side footer button')[0].textContent];`);
    assert.deepEqual(picture, [true, 'Picture.png', 'Ask about this picture'], 'the one that the last answer shows');
  });

  test('Esc closes it and gives the focus back, another chat empties it, and nothing goes on after hide()', async () => {
    const seen = await look('file', `${MARKS}
      model.focus();
      await go('side', { mark: m[0] }); await settle();
      const inside = views.side.el.contains(document.activeElement);
      const closed = views.side.escape(); await settle();
      const out = { inside, closed, focus: document.activeElement === model, again: views.side.escape() };
      await go('side', { mark: m[1] });
      views.side.hide();
      const before = sent().length;
      await settle();
      const quiet = [$('.hs-lc-side-paper')?.className ?? null, sent().length - before];
      await engine.act.open({ chat: 'c-soup' });
      views.side.draw(engine.state, all); await settle();
      return { ...out, quiet, empty: $('.hs-lc-side-empty').textContent };`, { width: 1280, height: 800 });
    assert.deepEqual([seen.inside, seen.closed, seen.focus, seen.again], [true, true, true, false]);
    assert.equal(seen.quiet[0], null);
    assert.ok(seen.empty.includes('are shown here'));
  });

  test('a page that can not be read says why, and "Try again" asks once more', async () => {
    const seen = await look('file,fail=file_broken', `${MARKS} await go('side', { mark: m[0] }); await settle(); const before = sent().length; const text = $('.hs-lc-side-note').textContent; $('.hs-lc-side-scroll .hs-k-btn').click(); await settle(); return [text, sent().length > before, $('.hs-lc-side footer').hidden];`);
    assert.deepEqual(seen, ["This file can't be opened. It may be damaged.", true, true]);
  });
});

// ---------- the menus ----------
describe('the menus', { skip, concurrency: 4 }, () => {
  const OPEN = "await go('menus', { menu: 'model', at: model }); await settle(); const pop = () => $('.hs-lc-menus'); const button = (text) => [...pop().querySelectorAll('button')].find((entry) => entry.textContent === text);";
  test('the model with its own levels of thinking; what is chosen counts for this chat', async () => {
    const seen = await look('file', `${OPEN}
      const out = { focus: document.activeElement.getAttribute('aria-checked'), models: $$('.hs-lc-menus-model').map((row) => row.innerText.replaceAll('\\n', ' ')), levels: [...pop().querySelectorAll('.hs-k-seg-item')].map((item) => item.textContent), expanded: model.getAttribute('aria-expanded') };
      button('High').click(); await settle();
      const level = [sent().at(-1), pop().querySelector('.hs-k-seg + p').textContent];
      $$('.hs-lc-menus-model')[1].click(); await settle();
      const calls = sent().slice(-2);
      const load = [Boolean(button('Load it')), sent().some(([command]) => command === 'omlx.load'), pop().innerText.includes('does not let you choose')];
      button('Load it').click(); await settle();
      const loading = sent().filter(([command]) => command === 'omlx.load');
      await settle(); await settle(); await settle(); await settle();
      const ready = $$('.hs-lc-menus-model')[1].innerText.includes('Ready.');
      await demoPress('Escape'); await settle();
      return { ...out, level, calls, load, loading, ready, closed: !pop(), back: document.activeElement === model, after: model.getAttribute('aria-expanded') };`);
    assert.equal(seen.focus, 'true');
    assert.deepEqual(seen.models, ['Sample 35B A3B Quality OQ4 Mtp Ready. Can look at pictures.', "Demo 24B 4bit Not loaded. Can't look at pictures."]);
    assert.deepEqual(seen.levels, ['Off', 'Low', 'High', 'Very high']);
    assert.deepEqual(seen.level, [['set', { chat: 'c-lease', thinking: 'high' }], 'Takes longer. Better for plans and comparing.']);
    assert.deepEqual(seen.calls, [['set', { chat: 'c-lease', model: 'Demo-24B-4bit' }], ['prefs.set', { model: 'Demo-24B-4bit' }]]);
    assert.deepEqual(seen.load, [true, false, true]);
    assert.deepEqual(seen.loading, [['omlx.load', { model: 'Demo-24B-4bit' }]]);
    assert.deepEqual([seen.ready, seen.closed, seen.back, seen.expanded, seen.after], [true, true, true, 'true', 'false']);
  });

  test('a model with a level in the middle and none for "off" shows what it has, and the middle one can be chosen', async () => {
    const seen = await look('file', `const omlx = structuredClone(bridge.world.omlx); omlx.models[0].thinking = ['low', 'medium', 'high', 'xhigh']; bridge.emit([{ t: 'omlx', omlx }]); await settle();
      ${OPEN}
      const levels = [...pop().querySelectorAll('.hs-k-seg-item')].map((item) => item.textContent);
      button('Medium').click(); await settle();
      return { levels, level: [sent().at(-1), pop().querySelector('.hs-k-seg + p').textContent] };`);
    assert.deepEqual(seen.levels, ['Low', 'Medium', 'High', 'Very high']);
    assert.deepEqual(seen.level, [['set', { chat: 'c-lease', thinking: 'medium' }], 'Thinks a little longer. Good for questions with a few steps.']);
  });

  test('each opening asks oMLX again, quietly: what is new comes in, and the focus stays', async () => {
    const seen = await look('file', `
      const rows = () => $$('.hs-lc-menus-model'); const open = async () => { await go('menus', { menu: 'model', at: model }); };
      let questions = 0, held = null, release; const hold = () => { held = new Promise((done) => { release = done; }); }; const plain = bridge.call; bridge.call = async (command, payload) => { if (command === 'chat.omlx.find') { questions += 1; await held; } return plain(command, payload); };
      const omlx = structuredClone(engine.state.omlx);
      await open(); const first = rows(); await settle();
      const out = { asked: questions, kept: first.every((row, i) => row === rows()[i]), count: first.length };
      await open(); await settle();                                                  // closes it
      bridge.world.found = { ...omlx, models: [{ ...omlx.models[0], id: 'Brand-New-4B', loaded: false }, omlx.models[0], { ...omlx.models[1], loaded: true }] };
      hold(); await open(); await shown(20); rows()[1].focus(); release(); await settle();
      out.new = [rows().length, rows().indexOf(document.activeElement), rows()[2].innerText.includes('Ready.'), questions];
      await open(); await settle();
      bridge.world.found = { ...omlx, models: [omlx.models[0]] };
      hold(); await open(); await shown(20); rows()[2].focus(); release(); await settle();
      out.gone = [rows().length, $('.hs-lc-menus').contains(document.activeElement)];
      // The answer takes its time: no second question, and no empty menu while oMLX is looked for.
      await open(); hold(); const before = questions;
      await open(); await open(); await open();
      bridge.emit([{ t: 'omlx', omlx: { ...omlx, state: 'searching', models: [] } }]); await new Promise((done) => setTimeout(done, 120));
      out.held = [questions - before, rows().length];
      release(); await settle(); out.after = [questions - before, rows().length];
      return out;`);
    assert.deepEqual([seen.asked, seen.kept, seen.count], [1, true, 2], 'nothing new: nothing is drawn again');
    assert.deepEqual(seen.new, [3, 2, true, 2], 'the row with the focus keeps it, also with another one above it');
    assert.deepEqual([seen.gone, seen.held, seen.after], [[1, true], [1, 1], [1, 1]]);
  });

  test('what fills the memory, "Take out" and "Put back"', async () => {
    const seen = await look('full', `await go('menus', { menu: 'memory', at: model }); await settle();
      const list = () => $$('.hs-lc-menus li').map((row) => row.innerText.replace(/\\s+/g, ' '));
      const out = { full: $('.hs-lc-menus-line > span').textContent, before: list(), note: $('[data-part="memory"] > p').textContent, focus: document.activeElement.textContent };
      $('.hs-lc-menus li button').click(); await settle();
      const taken = [sent().at(-1), list()];
      $$('.hs-lc-menus li button').at(-1).click(); await settle();
      return { ...out, taken, back: sent().at(-1) };`);
    assert.equal(seen.full, '99% full');
    assert.deepEqual(seen.before, ['Studio lease 2027 about 90% Take out', 'This conversation about 7%', 'Instructions from Capiz about 1%']);
    assert.ok(seen.note.startsWith('It is full, so the model no longer reads the beginning'));
    assert.equal(seen.focus, "What fills the model's memory");
    assert.deepEqual(seen.taken[0], ['file.use', { chat: 'c-lease', file: 'f-lease-1', use: false }]);
    assert.ok(seen.taken[1].includes('Studio lease 2027 Taken out Put back'), JSON.stringify(seen.taken[1]));
    assert.deepEqual(seen.back, ['file.use', { chat: 'c-lease', file: 'f-lease-1', use: true }]);
  });

  test('larger and smaller letters, also with the keys, and not at all after hide()', async () => {
    const seen = await look('file', `${OPEN}
      const press = (code, key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, key, metaKey: true, altKey: true, bubbles: true, cancelable: true }));
      const sizes = () => sent().filter(([command]) => command === 'prefs.set').map(([, body]) => body.textSize);
      const [smaller, larger] = $$('.hs-lc-menus-letters button');
      larger.click(); await settle(); $$('.hs-lc-menus-letters button')[1].click(); await settle(); $$('.hs-lc-menus-letters button')[1].click(); await settle();
      const end = $$('.hs-lc-menus-letters button')[1].disabled;
      press('Minus', '–'); await settle();
      const some = sizes();
      views.menus.hide();
      const closed = !$('.hs-lc-menus');
      press('Minus', '–'); press('Equal', '≠'); await settle();
      return { some, end, closed, after: sizes().length };`);
    assert.deepEqual(seen.some, [17, 19, 22, 19]);
    assert.deepEqual([seen.end, seen.closed, seen.after], [true, true, 4]);
  });

  test('a model that is no longer there, and no model at all', async () => {
    const old = await look('old-model', `${OPEN} return [$('.hs-lc-menus-warn').textContent, $$('.hs-lc-menus-model').map((row) => row.tabIndex)];`);
    assert.deepEqual(old, ['This model is no longer in oMLX. Choose another one.', [0, -1]]);
    assert.ok((await look('omlx-off', `${OPEN} return pop().innerText;`)).includes('There is no model right now.'));
  });

  test('the key: a password field, Return is no click, and the field is empty afterwards', async () => {
    const seen = await look('key', `await go('menus', { menu: 'setup', at: model }); await settle();
      const field = $('.hs-lc-menus input');
      const save = $('.hs-lc-menus-buttons button');
      const out = { type: field.type, fill: field.autocomplete, focus: document.activeElement === field };
      save.click(); await settle();
      const empty = $('.hs-k-field-error').textContent;
      field.value = 'example-key-0000'; field.focus();
      await demoPress('Enter'); await settle();
      const enter = [document.activeElement === save, sent().filter(([command]) => command === 'key.set').length];
      save.click();
      const gone = field.value;
      await settle();
      const ready = $('.hs-lc-menus h2').textContent;
      $('.hs-lc-menus-buttons button').click(); await settle();
      return { ...out, empty, enter, gone, call: sent().filter(([command]) => command === 'key.set'), ready, closed: !$('.hs-lc-menus'), left: document.documentElement.innerHTML.includes('example-key-0000') };`);
    assert.deepEqual([seen.type, seen.fill, seen.focus], ['password', 'new-password', true]);
    assert.ok(seen.empty.startsWith('Please enter the key.'));
    assert.deepEqual(seen.enter, [true, 0]);
    assert.deepEqual([seen.gone, seen.call, seen.ready, seen.closed, seen.left], ['', [['key.set', { key: 'example-key-0000' }]], 'oMLX is ready', true, false]);
  });

  test('the keys for the web search: who searches, where the words go, saved and removed with a click, never shown again', async () => {
    const seen = await look('web', `await go('menus', { menu: 'model', at: model }); await settle();
      const out = { short: $('.hs-lc-menus-web').textContent };
      $('.hs-lc-menus-web button').click(); await settle();
      const card = $('.hs-lc-menus-setup');
      const [tavily, firecrawl] = ['tavily', 'firecrawl'].map((id) => card.querySelector('[data-service="' + id + '"]'));
      const now = () => card.querySelector('[role="status"]').textContent;
      const shownIn = (el, what) => [...el.querySelectorAll(what)].filter((entry) => entry.checkVisibility());
      const seen = (el) => [el.querySelector('span').textContent, ...shownIn(el, 'button').map((entry) => entry.textContent)];
      const press = (el, words) => shownIn(el, 'button').find((entry) => entry.textContent === words).click();
      const focused = () => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent;
      const calls = () => sent().filter(([command]) => ['search.key', 'prefs.set'].includes(command));
      const none = { saved: false, error: null }, saved = { saved: true, error: null };
      const says = async (search) => { demo.bridge.emit([{ t: 'searchKey', search }]); await settle(); };
      Object.assign(out, { free: now(), first: [seen(tavily), seen(firecrawl)], choice: shownIn(card, '[role="radio"]').length, fields: shownIn(card, 'input').length, at: focused(), picture: card.dataset.picture });
      press(tavily, 'Add key'); await settle();
      const field = shownIn(card, 'input')[0], save = shownIn(tavily, 'button').find((entry) => entry.textContent === 'Save');
      out.field = [field.type, field.autocomplete, document.activeElement === field, shownIn(card, 'input').length]; out.where = shownIn(tavily, 'p').map((entry) => entry.textContent); out.form = seen(tavily);
      save.click(); await settle(); out.empty = tavily.querySelector('.hs-k-field-error').textContent;
      field.value = 'example-key-0000'; field.focus();
      await demoPress('Enter'); await settle(); out.enter = [document.activeElement === save, calls().length];
      // What Capiz says in the meantime does not take away what is being typed.
      await says({ tavily: none, firecrawl: none }); out.typed = [field.value, field.checkVisibility()];
      save.click(); out.gone = field.value; await settle();
      const clean = () => !document.documentElement.innerHTML.includes('example-key-0000') && !JSON.stringify(engine.state).includes('example-key-0000');
      Object.assign(out, { one: now(), clean: clean(), row: seen(tavily), onDone: focused(), words: shownIn(card, 'p').map((entry) => entry.textContent), ready: card.dataset.picture });
      press(firecrawl, 'Add key'); await settle(); const other = shownIn(card, 'input')[0]; out.own = [other === field, shownIn(firecrawl, 'p')[0].textContent];
      press(firecrawl, 'Cancel'); await settle(); out.cancel = [seen(firecrawl), focused()];
      press(firecrawl, 'Add key'); other.value = 'example-key-0000'; press(firecrawl, 'Save'); await settle();
      const choices = () => shownIn(card, '[role="radio"]').map((entry) => [entry.textContent.trim(), entry.getAttribute('aria-checked')]);
      Object.assign(out, { both: now(), choices: choices(), help: shownIn(card, '.hs-lc-menus-note').map((entry) => entry.textContent) });
      shownIn(card, '[role="radio"]')[1].click(); await settle(); out.turned = [now(), choices().map(([, on]) => on)];
      await says({ tavily: saved, firecrawl: { saved: true, error: 'web_used' } }); out.used = [now(), seen(firecrawl), card.dataset.picture];
      await says({ tavily: { saved: true, error: 'web_key' }, firecrawl: { saved: true, error: 'web_used' } }); out.none = [now(), seen(tavily)[0], card.dataset.picture];
      await says({ tavily: saved, firecrawl: saved });
      const remove = shownIn(firecrawl, 'button').find((entry) => entry.textContent === 'Remove'); remove.focus(); remove.click(); await settle();
      Object.assign(out, { removed: [now(), seen(firecrawl), focused(), shownIn(card, '[role="radio"]').length], calls: calls(), clean2: clean() });
      shownIn(card, 'button').find((entry) => entry.textContent === 'Done').click(); await settle();
      return { ...out, closed: !$('.hs-lc-menus-setup') };`);
    assert.match(seen.short, /^Web search\s*Free search\s*Set up$/);
    assert.match(seen.free, /free search/);
    assert.deepEqual([seen.first, seen.choice, seen.fields, seen.at, seen.picture], [[['1,000 free searches a month', 'Add key'], ['500 free searches a month', 'Add key']], 0, 0, 'Add key: Tavily', 'key']);
    assert.deepEqual([seen.field, seen.form], [['password', 'new-password', true, 1], ['1,000 free searches a month', 'Save', 'Cancel']]);
    assert.equal(seen.where[0], 'You get a key at tavily.com. Then your search words go to Tavily, and Tavily may keep them.');
    assert.ok(seen.empty.startsWith('Please enter the key.'));
    assert.deepEqual([seen.enter, seen.typed, seen.gone, seen.clean, seen.clean2], [[true, 0], ['example-key-0000', true], '', true, true]);
    // A saved key is plain to see: no empty field that asks for it again, and no more words than that.
    assert.deepEqual([seen.one, seen.words, seen.row, seen.onDone, seen.ready], ['Your key is saved. Capiz searches with Tavily.', ['Your key is saved. Capiz searches with Tavily.'], ['Key saved', 'Change', 'Remove'], 'Done', 'ready']);
    assert.deepEqual([seen.own, seen.cancel], [[false, 'You get a key at firecrawl.dev. Then your search words go to Firecrawl, and Firecrawl may keep them.'], [['500 free searches a month', 'Add key'], 'Add key: Firecrawl']]);
    assert.deepEqual([seen.both, seen.choices, seen.help], ['Your keys are saved. Capiz searches with Tavily, then with Firecrawl.', [['Tavily', 'true'], ['Firecrawl', 'false']], ['The other one steps in if the first finds nothing, fails or is used up.']]);
    assert.deepEqual(seen.turned, ['Your keys are saved. Capiz searches with Firecrawl, then with Tavily.', ['false', 'true']]);
    assert.deepEqual([seen.used, seen.none], [['Your key is saved. Capiz searches with Tavily.', ['Used up for now', 'Change', 'Remove'], 'ready'], [seen.free, 'Key not accepted', 'key']]);
    assert.deepEqual([seen.removed, seen.closed], [['Your key is saved. Capiz searches with Tavily.', ['500 free searches a month', 'Add key'], 'Add key: Firecrawl', 0], true]);
    assert.deepEqual(seen.calls, [['search.key', { service: 'tavily', key: 'example-key-0000' }], ['search.key', { service: 'firecrawl', key: 'example-key-0000' }], ['prefs.set', { searchFirst: 'firecrawl' }], ['search.key', { service: 'firecrawl', key: null }]]);
  });

  test('the line "Web search" says in a few words who searches and what is wrong, and is not there with an engine that never searches', async () => {
    const seen = await look('web', `const out = [];
      const none = { saved: false, error: null }, good = { saved: true, error: null }, used = { saved: true, error: 'web_used' }, bad = { saved: true, error: 'web_key' };
      for (const [tavily, firecrawl] of [[good, none], [none, good], [good, good], [used, good], [bad, used]]) { demo.bridge.emit([{ t: 'searchKey', search: { tavily, firecrawl } }]); await go('menus', { menu: 'model', at: model }); await settle(); out.push([$('.hs-lc-menus-web span').textContent, ...$$('.hs-lc-menus-web p').map((entry) => entry.textContent)].join(' / ')); views.menus.hide(); await settle(); }
      demo.bridge.emit([{ t: 'omlx', omlx: { ...engine.state.omlx, other: true } }]); await settle();
      await go('menus', { menu: 'model', at: model }); await settle(); out.push(Boolean($('.hs-lc-menus')), Boolean($('.hs-lc-menus-web'))); views.menus.hide(); await settle();
      await go('menus', { menu: 'search', at: model }); await settle(); out.push(Boolean($('.hs-lc-menus-setup')));
      return out;`);
    assert.deepEqual(seen, ['Tavily', 'Firecrawl', 'Tavily, then Firecrawl', 'Firecrawl / Tavily: used up for now', 'Free search / Tavily: key not accepted / Firecrawl: used up for now', true, false, false]);
  });

  test('without oMLX: what is missing, one step that helps, and back in Capiz it looks again by itself', async () => {
    const titles = {};
    await Promise.all(['omlx-missing', 'omlx-other', 'omlx-searching', 'bad-key'].map(async (scene) => { titles[scene] = await look(scene, "await go('menus', { menu: 'setup', at: model }); await settle(); return [$('.hs-lc-menus h2').textContent, ...$$('.hs-lc-menus-buttons button').map((entry) => entry.textContent)];"); }));
    assert.deepEqual(titles, { 'omlx-missing': ['oMLX is needed', 'Search again', 'Open oMLX'], 'omlx-other': ['This is not the oMLX app', 'Open oMLX', 'Search again'], 'omlx-searching': ['Looking for oMLX'], 'bad-key': ['Enter the key of oMLX', 'Save the key', 'Open oMLX'] });
    const seen = await look('omlx-off', `await go('menus', { menu: 'setup', at: model }); await settle();
      const count = () => sent().filter(([command]) => command === 'omlx.find').length;
      dispatchEvent(new Event('focus')); await settle();
      const before = count();
      $('.hs-lc-menus-buttons button').click(); await settle();
      dispatchEvent(new Event('focus')); await settle();
      const after = count();
      views.menus.hide();
      dispatchEvent(new Event('focus')); await settle();
      return [before, after, count(), sent().filter(([command]) => command === 'omlx.open').length];`);
    assert.deepEqual(seen, [0, 1, 1, 1]);
  });
});

// ---------- how it looks ----------
describe('names, focus, contrast and room', { skip, concurrency: 5 }, () => {
  const STATES = {
    find: ['find,side', ''], list: ['long,side', ''], temporary: ['temporary,side', ''],
    side: ['file,side', `${MARKS} await go('side', { mark: m[1], near: 'three months rent' });`], source: ['web', `${MARKS} await go('side', { mark: m.at(-1) });`],
    model: ['full', "await go('menus', { menu: 'model', at: model });"], load: ['unloaded', "await go('menus', { menu: 'model', at: model });"], key: ['key', "await go('menus', { menu: 'setup', at: model });"], missing: ['omlx-missing', "await go('menus', { menu: 'setup', at: model });"],
    search: ['search-none', "await go('menus', { menu: 'search', at: model });"], searchkey: ['web', "demo.bridge.emit([{ t: 'searchKey', search: { tavily: { saved: true, error: 'web_key' }, firecrawl: { saved: true, error: null } } }]); await go('menus', { menu: 'search', at: model });"],
    searchform: ['web', "await go('menus', { menu: 'search', at: model }); await settle(); $('.hs-lc-menus-services button').click();"],
  };
  // The ring of the kit's search field is on the field around the input, where the audit does not look (kit.css, .hs-k-search:focus-within).
  const wrongs = (result) => JSON.parse(result).wrong.filter((entry) => !entry.startsWith("focus can't be seen: input.hs-k-search-input"));
  for (const [name, [scene, script]] of Object.entries(STATES)) {
    test(name, async () => {
      await Promise.all([['', 992, 768], [',light', 992, 768], [',light', 720, 640], ['', 1280, 800]].map(async ([flag, width, height]) => {
        const result = await look(scene + flag, `${AUDIT}${script} await settle(); return await audit();`, { width, height });
        assert.deepEqual(wrongs(result), [], `${name}${flag} ${width}x${height}`);
      }));
    });
  }
});

// ---------- the small window ----------
describe('the small window', { skip, concurrency: 4 }, () => {
  const small = async (scene, script, size = { width: 420, height: 480 }) => {
    const { result, noise } = await play(scene, script, size);
    assert.equal(noise, '', `${scene}: ${noise.slice(0, 600)}`);
    return result;
  };
  test('one chat, its name as the title, in front only on a click, back to Capiz', async () => {
    const seen = await small('window', `
      const [front, back] = document.querySelectorAll('.hs-lc-window-head button');
      const out = { title: document.title, before: front.getAttribute('aria-pressed'), strip: [...new Set([4, 12, 20, 30].flatMap((y) => [10, 100, 210, 320, 410].map((x) => document.elementFromPoint(x, y)?.closest('button, a, input, textarea, [tabindex]')?.outerHTML ?? '')))] };
      front.click(); await wait(300);
      const after = front.getAttribute('aria-pressed');
      back.click(); await wait(300);
      return { ...out, after, calls: demo.bridge.calls.slice(-2).map(({ command, payload }) => [command, payload]), answer: Boolean(document.querySelector('.hs-lc-answer > .hs-lc-prose')), field: Boolean(document.querySelector('textarea, [contenteditable]')), scripts: [...document.scripts].filter((entry) => !entry.src).length, asked: (await demoNet()).asked };`);
    assert.deepEqual([seen.title, seen.before, seen.after], ['Rental contract for the studio', 'false', 'true']);
    // The strip at the top is the title bar: a click there never reaches the page.
    assert.deepEqual(seen.strip, ['']);
    assert.deepEqual(seen.calls, [['chat.window.set', { front: true }], ['chat.window.main', {}]]);
    assert.deepEqual([seen.answer, seen.field, seen.scripts, seen.asked], [true, true, 0, []]);
  });

  test('it sends nothing that Capiz would refuse, and wears the look of the main window', async () => {
    const seen = await small('window-writing', `
      const { WINDOW_COMMANDS } = await import('/web/studio/pages/local-chat/engine.mjs');
      demo.bridge.emit([{ t: 'window', front: true, look: { theme: 'studio', mode: 'light', effective: 'light', vars: { '--hermes-accent': '#123456', 'color': 'red' } } }]);
      await wait(200);
      return { other: demo.bridge.calls.map((entry) => entry.command.slice(5)).filter((name) => !WINDOW_COMMANDS.includes(name)), mode: document.documentElement.dataset.hermesEffectiveMode, accent: document.documentElement.style.getPropertyValue('--hermes-accent'), colour: document.documentElement.style.color, front: document.querySelector('.hs-lc-window-head button').getAttribute('aria-pressed') };`);
    assert.deepEqual(seen, { other: [], mode: 'light', accent: '#123456', colour: '', front: 'true' });
  });

  test('a chat that is deleted in Capiz leaves only words, and "Back to Capiz" still works', async () => {
    const seen = await small('window', `
      demo.bridge.emit([{ t: 'chatGone', chat: demo.state.open.id }]); await wait(300);
      const talk = document.querySelector('.hs-lc-views > *'), field = document.querySelector('.hs-lc-dock > *');
      document.querySelectorAll('.hs-lc-window-head button')[1].click(); await wait(200);
      return [document.querySelector('.hs-lc-window-say').textContent, talk.hidden, field.hidden, demo.bridge.calls.at(-1).command];`);
    assert.deepEqual(seen, ['This chat is no longer here.', true, true, 'chat.window.main']);
  });

  test('the first question of an empty chat shows up, and command and full stop end the answer', async () => {
    const seen = await small('window-new', `
      const field = document.querySelector('.hs-lc-dock textarea');
      const focus = document.activeElement === field;
      const hint = document.querySelector('.hs-lc-window-say').textContent;
      field.value = 'What is a lease? slowly'; field.dispatchEvent(new Event('input', { bubbles: true }));
      await demoPress('Enter'); await wait(700);
      const shown = [document.querySelector('.hs-lc-views').textContent.includes('What is a lease?'), Boolean(document.querySelector('.hs-lc-window-say'))];
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '.', metaKey: true, bubbles: true, cancelable: true })); await wait(300);
      return { focus, hint, shown, stopped: demo.bridge.calls.some(({ command }) => command === 'chat.stop') };`);
    assert.deepEqual(seen, { focus: true, hint: 'What is on your mind?', shown: [true, false], stopped: true });
  });

  test('head and field are whole at the smallest size and the first one, dark and light, and the conversation has room', async () => {
    // What is inside the conversation and the field is checked with them; here it is out of the way.
    const script = `
      if (LIGHT) demo.bridge.emit([{ t: 'window', front: false, look: { theme: 'studio', mode: 'light', effective: 'light', vars: {} } }]);
      await wait(300);
      const talk = document.querySelector('.hs-lc-views > *'), field = document.querySelector('.hs-lc-dock > *');
      const box = field.getBoundingClientRect();
      const room = { inside: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, talk: talk.clientHeight, wide: document.documentElement.scrollWidth <= innerWidth, mode: document.documentElement.dataset.hermesEffectiveMode };
      talk.style.visibility = field.style.visibility = 'hidden';
      for (const child of [...talk.querySelectorAll('*'), ...field.querySelectorAll('*')]) child.style.visibility = 'hidden';
      const audit = async () => { ${read('./demo/audit.js')} };
      return { ...room, wrong: JSON.parse(await audit()).wrong };`;
    for (const scene of ['window', 'window-refusal', 'window-temporary', 'window-pictures', 'window-rich', 'window-error', 'window-long', 'window-new']) {
      await Promise.all([[420, 480, false], [420, 480, true], [460, 640, true]].map(async ([width, height, light]) => {
        const seen = await small(scene, script.replace('LIGHT', String(light)), { width, height });
        const where = `${scene} ${width}x${height} ${light ? 'light' : 'dark'}`;
        assert.deepEqual([seen.inside, seen.wide, seen.mode, seen.wrong], [true, true, light ? 'light' : 'dark', []], where);
        assert.ok(seen.talk >= 90 || scene === 'window-new', `${where}: ${seen.talk}`);
      }));
    }
  });
});
