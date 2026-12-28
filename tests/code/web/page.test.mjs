// The page "Code" as a whole. Part 1 runs in Node: the seam between the real engine and the page, the pure helpers, the texts, the
// source rules. Part 2 is the real page with the real engine on mock-bridge.mjs, in an offscreen web view with the content policy of
// Capiz (demo/shot.sh, needs a Mac with swiftc; without it these tests are skipped and say so).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../../../Capiz/Web/studio/pages/code/engine.mjs';
import { Change, connect } from '../../../Capiz/Web/studio/pages/code/glue.mjs';
import * as model from '../../../Capiz/Web/studio/pages/code/model.mjs';
import strings from '../../../Capiz/Web/studio/pages/code/strings.mjs';
import { createMockBridge, shopWorld, SESSION, OLDER } from './mock-bridge.mjs';
import { SCENES, IDS } from './demo/samples.mjs';

const folder = new URL('../../../Capiz/Web/studio/pages/code/', import.meta.url);
const source = (name) => readFileSync(new URL(name, folder), 'utf8');
const files = (end) => readdirSync(folder).filter((name) => name.endsWith(end));
const later = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

// ==================== part 1: without a window ====================

/** The page's seam on a real engine. `on.screen = false` hides the page; drawings and everything that was heard are written down. */
async function begin(world = shopWorld()) {
  const bridge = createMockBridge(world, { target: {} });
  const engine = createEngine({ call: bridge.call, target: bridge.target });
  const on = { screen: true };
  const drawn = [];
  const heard = [];
  const link = connect(engine, { draw: (change) => drawn.push(change), heard: (note) => heard.push(note), paused: () => !on.screen, setTimer: (fn) => setTimeout(fn, 1) });
  await link.start();
  await link.act.watch({ session: SESSION });
  await later(10);
  return { bridge, engine, link, on, drawn, heard };
}

test('many events become one drawing, and a hidden page draws and keeps nothing', async () => {
  const { bridge, link, on, drawn, heard } = await begin();
  drawn.length = 0;
  for (let i = 0; i < 50; i += 1) bridge.emit({ t: 'live', session: SESSION, set: { steps: i } });
  await later(10);
  assert.ok(drawn.length >= 1 && drawn.length <= 3, `${drawn.length} drawings for 50 events`);
  assert.ok(drawn[0].has('live') && !drawn[0].has('projects'));

  on.screen = false;
  drawn.length = 0;
  heard.length = 0;
  for (let i = 0; i < 50; i += 1) bridge.emit({ t: 'live', session: SESSION, set: { steps: 100 + i } });
  await later(10);
  assert.equal(drawn.length, 0);
  assert.equal(heard.length, 50, 'the badge has to hear about it');

  on.screen = true;
  link.note({ all: true });
  link.flush();
  assert.equal(drawn.length, 1);
  assert.ok(drawn[0].all);
  assert.equal(link.state.open.live.steps, 149);
  link.stop();
  bridge.emit({ t: 'live', session: SESSION, set: { steps: 1 } });
  await later(10);
  assert.equal(drawn.length, 1, 'nothing after stop()');
});

test('a change says what changed, and everything after "all"', () => {
  const change = new Change().take({ key: 'text', id: 'a', add: 'one ' }).take({ key: 'text', id: 'a', add: 'two' }).take({ key: 'items', id: 'b' });
  assert.equal(change.texts.get('a'), 'one two');
  assert.deepEqual([...change.items], ['a', 'b']);
  assert.ok(change.has('live', 'items') && !change.has('live'));
  assert.ok(change.take({ all: true }).has('live'));
});

test('a text for the composer is given once', async () => {
  const { bridge, link } = await begin();
  bridge.emit({ t: 'draft', session: SESSION, text: 'Make it blue' });
  await later(10);
  assert.deepEqual(link.state.takeDraft(SESSION), { text: 'Make it blue', images: [] });
  assert.ok(!link.state.takeDraft(SESSION));
  link.stop();
});

test('set-up: the first missing thing, and a newer oh-my-pi is no reason to show it again', () => {
  const omlx = { state: 'ready', models: [{ id: 'a' }] };
  const good = { omp: { state: 'ready', version: '17.2.0' }, omlx, key: { saved: true }, prefs: { model: 'a' } };
  assert.equal(model.setupOf(good), null);
  for (const state of ['looking', 'downloading', 'checking', 'failed']) assert.equal(model.setupOf({ ...good, omp: { state, version: '17.2.0' } }), null, state);
  for (const state of ['none', 'looking', 'downloading', 'checking', 'failed']) assert.equal(model.setupOf({ ...good, omp: { state } }).step, 'omp', state);
  assert.equal(model.setupOf({ ...good, omlx: { state: 'missing', models: [] } }).step, 'omlx');
  assert.equal(model.setupOf({ ...good, omlx: { state: 'needs-key', models: [] } }).step, 'key');
  assert.equal(model.setupOf({ ...good, prefs: { model: 'gone' } }).step, 'model');
  assert.equal(model.setupOf().step, 'omp');
  // Capiz's own oMLX: whatever it says, nobody is asked for a key.
  for (const state of ['needs-key', 'bad-key', 'off', 'missing', 'searching']) assert.equal(model.setupOf({ ...good, omlx: { state, own: true, models: [] } }).step, 'omlx', state);
  assert.equal(model.setupOf({ ...good, key: { saved: false }, omlx: { ...omlx, own: true } }), null);
});

test('the badge: questions first, then results that nobody has seen', () => {
  const state = { asks: [], sessions: [{ id: 'a', unread: false }, { id: 'b', unread: true }] };
  assert.deepEqual(model.badgeOf(state), { asks: 0, unread: 1 });
  assert.deepEqual(model.badgeOf({ ...state, asks: [{}, {}] }), { asks: 2, unread: 1 });
});

test('every error of the contract has a text, and a button where the contract has one', () => {
  const errors = JSON.parse(readFileSync(new URL('../contract/errors.json', import.meta.url), 'utf8'));
  for (const { code, button } of errors) {
    assert.ok(strings[`error_${code}`], `no text for ${code}`);
    assert.equal(Boolean(strings[`button_${code}`]), Boolean(button), `button of ${code}`);
  }
  assert.ok(strings.error_unknown);
});

test('every text exists, and the page writes no HTML, no style sheet and no code from text', () => {
  for (const name of files('.mjs').filter((entry) => !entry.startsWith('strings'))) {
    const text = source(name);
    for (const [, key] of text.matchAll(/\bt\('([A-Za-z_]+)'/g)) assert.ok(strings[key], `${name}: t('${key}') has no text`);
    const has = (pattern) => text.match(pattern)?.[0];
    assert.equal(has(/\.(innerHTML|outerHTML|srcdoc)\s*=|insertAdjacentHTML|document\.write|createContextualFragment|new Function|\beval\(|setAttribute\('(on\w+|style)'|createElement\('(script|style)'\)|insertRule/), undefined, name);
    assert.equal(has(/console\.(log|debug)|debugger/), undefined, name);
    assert.equal(has(/https?:\/\/(?!127\.0\.0\.1|localhost|www\.w3\.org\/2000\/svg)[^\s'"]*/), undefined, `${name} has an address in it`);
  }
  for (const name of files('.css')) assert.equal(source(name).match(/@import|url\(\s*['"]?(https?:)?\/\//)?.[0], undefined, name);
});

test('no text promises protection, uses an emoji or is empty', () => {
  for (const [key, value] of Object.entries(strings)) {
    for (const text of typeof value === 'string' ? [value] : [value?.one, value?.other]) {
      assert.ok(text, `"${key}" has no text`);
      assert.doesNotMatch(text, /\p{Extended_Pictographic}/u, key);
      assert.doesNotMatch(text, /\b(is|are|you're|completely|fully|totally) (safe|secure|protected)\b|\b(safely|securely)\b|sandbox|\bguarantee/i, key);
    }
  }
});

test('10,000 items: put into order once, one drawing for a burst', async () => {
  const world = structuredClone(SCENES.long());
  const { bridge, link, drawn } = await (async () => {
    const mock = createMockBridge(world, { target: {} });
    const engine = createEngine({ call: mock.call, target: mock.target });
    const all = [];
    const seam = connect(engine, { draw: (change) => all.push(change), setTimer: (fn) => setTimeout(fn, 1) });
    await seam.start();
    await seam.act.watch({ session: IDS.S1 });
    return { bridge: mock, link: seam, drawn: all };
  })();
  const from = performance.now();
  while (link.state.open.older) await link.act.items({ session: IDS.S1, before: link.state.open.items[0].id, limit: 200 });
  const { items } = link.state.open;
  assert.ok(items.length > 9900, `${items.length} items`);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  const read = performance.now();
  assert.equal(model.byRequest(items).length, 400);
  assert.ok(performance.now() - read < 100, 'grouping is slow');
  await later(10);
  drawn.length = 0;
  for (let i = 0; i < 500; i += 1) bridge.emit({ t: 'live', session: IDS.S1, set: { steps: i } });
  await later(10);
  assert.ok(drawn.length < 20, `${drawn.length} drawings`);
  assert.ok(performance.now() - from < 15000);
  link.stop();
});

// ==================== part 2: the real page ====================

const demo = fileURLToPath(new URL('./demo/', import.meta.url));
const tool = process.env.CODE_SHOT_BIN || fileURLToPath(new URL('../../../.cache/test-bin/code-shot/code-shot', import.meta.url));
const run = (args, timeout = 45000) => new Promise((resolve) => { execFile(join(demo, 'shot.sh'), args, { env: { ...process.env, CODE_SHOT_BIN: tool }, timeout, maxBuffer: 1 << 24 }, (error, out, err) => resolve({ error, out, err })); });

const skip = process.platform !== 'darwin' ? 'the real page needs a Mac (WebKit)'
  : spawnSync('/usr/bin/xcrun', ['--find', 'swiftc']).status !== 0 && !existsSync(tool) ? 'the real page needs swiftc, which is not on this Mac' : false;
if (!skip) await run(['-', '720', '640', 'start'], 115000);          // builds the tool once, so that no test has to wait for it

const HELP = `
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what, test, ms = 5000) => { const from = performance.now(); for (;;) { const value = test(); if (value) return value; if (performance.now() - from > ms) throw new Error('waited too long for ' + what); await wait(20); } };
const $ = (selector) => document.querySelector(selector);
const shown = (selector) => [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length);
const button = (label, root = document) => [...root.querySelectorAll('button')].find((el) => el.getClientRects().length && ((el.getAttribute('aria-label') || '').startsWith(label) || el.textContent.trim().startsWith(label)));
const field = $('.hs-code-comp-field');
const type = (text) => { field.focus(); field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
const sent = (name) => demo.bridge.calls.filter((entry) => entry.command === 'code.' + name).map((entry) => entry.payload);
const thread = $('.hs-code-thread');
const left = () => Math.round(thread.scrollHeight - thread.clientHeight - thread.scrollTop);
const S = '${IDS.S1}';
`;
/** Runs `script` in the scene and gives back what it returns. Any error of the console, missing file or broken policy fails the test. */
async function play(scene, script, { width = 992, height = 768, noise = false } = {}) {
  const { out, err, error } = await run(['-', String(width), String(height), scene, `${HELP}\nreturn 'RESULT' + JSON.stringify(await (async () => { ${script} })() ?? null);`]);
  const at = out.indexOf('RESULT');
  assert.ok(at >= 0, `${scene}: ${out || err || error}`);
  if (!noise) assert.equal(out.slice(0, at).trim(), '', scene);
  return JSON.parse(out.slice(at + 6));
}
const page = (name, fn) => test(name, { skip }, fn);

page('a request from the start page to its result, with a question on the way', async () => {
  const seen = await play('start', `
    const out = {};
    type('Make a price page and ask for a command'); await demoPress('Enter');
    const row = await until('the list of projects', () => shown('.hs-code-pop .hs-code-menu-row').find((el) => el.textContent.includes('Focus timer')));
    out.before = sent('send').length;
    row.click();
    await until('the question', () => shown('.hs-code-ask-view h2')[0]);
    out.screen = demo.page.debugState().screen; out.question = $('.hs-code-ask-view h2').textContent; out.field = field.value; out.typing = document.activeElement === field;
    out.badge = demo.badges.at(-1)?.count;
    button('Yes', $('.hs-code-ask-view')).click(); await wait(60); out.early = sent('answer').length;
    await wait(900);
    button('Yes', $('.hs-code-ask-view')).click();
    await until('the result', () => shown('.hs-code-tile').length === 2);
    await wait(200);
    out.answer = sent('answer')[0]; out.sent = sent('send').map((entry) => [entry.text, entry.session]); out.end = left();
    out.words = thread.innerText; out.badges = demo.badges.at(-1); out.side = demo.sidebars.at(-1).current.session === demo.state.open.id; out.errors = demo.page.debugState().errors;
    return out;`);
  assert.equal(seen.before, 0, 'nothing is sent before a project is chosen');
  assert.equal(seen.screen, 'session');
  assert.equal(seen.question, 'May it run this command?');
  assert.equal(seen.field, '');
  assert.ok(seen.typing, 'a question must not take the focus');
  assert.equal(seen.badge, 1);
  assert.equal(seen.early, 0, 'a click right after the question came up is a slip');
  assert.equal(seen.sent.length, 1);
  assert.equal(seen.sent[0][0], 'Make a price page and ask for a command');
  assert.ok(seen.answer.value && seen.answer.value !== 'Deny');
  assert.match(seen.words, /Finished/);
  assert.match(seen.words, /In its own words/);
  assert.match(seen.words, /2 files changed/);
  assert.match(seen.words, /1 needs a look/);
  assert.equal(seen.badges, null);
  assert.ok(seen.side && seen.end <= 1);
  assert.deepEqual(seen.errors, []);
});

page('a new project: the first "Save version" begins the versions under the name that was typed', async () => {
  const seen = await play('versions-none', `
    const out = {};
    const card = await until('the result', () => shown('.hs-code-talk-done').at(-1));
    const save = await until('the button', () => button('Save version', card));
    save.click();
    const sheet = await until('the sheet', () => shown('dialog, [role="dialog"]').find((el) => el.textContent.includes('Name what works now')));
    out.help = sheet.innerText; out.early = sent('git.begin').length;
    const input = sheet.querySelector('input'); input.focus(); input.value = 'The budget works'; input.dispatchEvent(new Event('input', { bubbles: true }));
    button('Save version', sheet).focus(); button('Save version', sheet).click();
    await until('the note', () => shown('.hs-code-talk-kept')[0]);
    await wait(300);
    out.begun = sent('git.begin'); out.saved = sent('git.save').length; out.again = Boolean(button('Save version', card)); out.errors = demo.page.debugState().errors;
    return out;`, { width: 1280, height: 800 });
  assert.match(seen.help, /first version, so the whole project goes in/);
  assert.equal(seen.early, 0, 'nothing begins before the name is there');
  assert.deepEqual(seen.begun.map((entry) => entry.text), ['The budget works']);
  assert.equal(seen.saved, 0);
  assert.equal(seen.again, false, 'nothing is left to save');
  assert.deepEqual(seen.errors, []);
});

page('everything works with the keyboard alone', async () => {
  const seen = await play('done', `
    const name = () => { const el = document.activeElement; return (el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent).trim(); };
    const out = { order: [], menus: [] };
    field.focus();
    for (let i = 0; i < 60; i += 1) { await demoPress('Tab'); if (document.activeElement === field) break; if (document.activeElement !== document.body) out.order.push(name()); }
    out.round = document.activeElement === field;
    const all = shown('.hs-code button, .hs-code textarea, .hs-code input, .hs-code [tabindex="0"]').filter((el) => !el.disabled && !el.closest('[inert]') && el.tabIndex >= 0);
    out.controls = all.length;
    out.jumps = all.filter((el) => el.tabIndex > 0).length;
    for (const label of ['Project:', 'Model and thinking', 'How much to ask', 'Add a file']) {
      const from = button(label, $('.hs-code-dock')); from.focus();
      await demoPress('Space'); await wait(250);
      const pop = $('.hs-k-pop'); const inside = Boolean(pop?.contains(document.activeElement)); const first = document.activeElement;
      await demoPress('ArrowDown'); const moved = document.activeElement !== first;
      await demoPress('Escape'); await wait(250);
      out.menus.push([label, inside, moved, !$('.hs-k-pop'), document.activeElement === from]);
    }
    field.focus(); await demoPress('/'); await wait(200);
    if (field.value !== '/') type('/');
    await wait(200); out.slash = shown('.hs-code-comp-slash [role="option"]').length; const was = field.getAttribute('aria-activedescendant');
    await demoPress('ArrowDown'); out.slashMoved = field.getAttribute('aria-activedescendant') !== was;
    await demoPress('Escape'); await wait(60); out.slashShut = shown('.hs-code-comp-slash').length === 0 && document.activeElement === field;
    return out;`, { width: 1280, height: 800 });
  assert.ok(seen.round, 'Tab does not come back to the field');
  assert.equal(seen.jumps, 0);
  assert.equal(seen.order.length + 1, seen.controls, `Tab reaches ${seen.order.length + 1} of ${seen.controls}: ${seen.order.join(' | ')}`);
  for (const [label, inside, moved, shut, back] of seen.menus) assert.deepEqual([inside, moved, shut, back], [true, true, true, true], `menu "${label}": inside, arrows, Escape closes, focus comes back`);
  assert.ok(seen.slash > 3 && seen.slashMoved && seen.slashShut);
});

page('the menu of models asks oMLX again each time it opens, quietly: what is new comes in, and focus and place stay', async () => {
  const seen = await play('done', `
    const world = demo.bridge.world;
    const more = (name) => ({ id: name, name, loaded: false, loading: false, sees: false, context: 32768, thinking: [] });
    world.omlx = { ...world.omlx, models: [...world.omlx.models, ...Array.from({ length: 12 }, (_, i) => more('model-' + i))] };
    demo.bridge.emit([{ t: 'omlx', omlx: world.omlx }]); await wait(60);
    const opener = () => button('Model and thinking', $('.hs-code-dock')); const pop = () => $('.hs-code-comp-menu'); const rows = () => [...pop().querySelectorAll('.hs-code-comp-many [role="radio"]')];
    // Answers come only when the test lets them.
    let questions = 0, held = null, release = () => {}; const plain = demo.bridge.call;
    demo.bridge.call = async (command, payload) => { if (command === 'code.omlx.find') { questions += 1; await held; } return plain(command, payload); };
    const hold = () => { held = new Promise((done) => { release = done; }); };
    const out = {};
    opener().click(); const same = rows(); out.first = same.length; await wait(200);
    out.kept = same.every((row, i) => row === rows()[i]); out.asked = questions; out.words = pop().innerText;
    // Closed and opened again: asked again. Another model is there by now, above the row with the focus.
    opener().click(); await wait(60);
    world.found = { ...world.omlx, models: [more('brand-new'), ...world.omlx.models.map((entry) => entry.id === 'model-9' ? { ...entry, loaded: true } : entry)] };
    hold(); opener().click(); await wait(40); const row = rows().find((el) => el.textContent.includes('model-9')); row.focus({ preventScroll: true }); const list = pop().querySelector('.hs-code-comp-many'); list.scrollTop = 90; release();
    await until('the new model', () => rows().length === out.first + 1); await wait(40);
    out.new = [document.activeElement !== row, document.activeElement.textContent.includes('model-9'), pop().querySelector('.hs-code-comp-many').scrollTop, questions];
    // The row with the focus goes: the focus stays in the menu.
    opener().click(); await wait(60); world.found = { ...world.omlx, models: world.omlx.models.filter((entry) => entry.id !== 'model-9') };
    hold(); opener().click(); await wait(40); rows().find((el) => el.textContent.includes('model-9')).focus(); release(); await until('it is gone', () => rows().length === out.first); await wait(40);
    out.gone = pop().contains(document.activeElement);
    // For a moment oMLX has none, because it is looked for: the menu does not go empty.
    // The answer takes its time, and the menu is closed and opened meanwhile: that is no second question.
    opener().click(); await wait(60);
    hold(); questions = 0; opener().click(); await wait(40); opener().click(); await wait(40); opener().click(); await wait(40);
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'searching', models: [] } }]); await wait(80);
    out.meanwhile = [rows().length, questions];
    release(); await wait(80); out.after = [rows().length, questions];
    opener().click(); await wait(40); opener().click(); await wait(40); out.next = questions;
    // No answer at all: the menu and the composer say nothing about it.
    demo.bridge.call = async (command, payload) => { if (command === 'code.omlx.find') throw new Error('not_now'); return plain(command, payload); };
    opener().click(); await wait(40); opener().click(); await wait(80); out.refused = [rows().length, shown('.hs-code-comp-strip').length];
    return out;`);
  assert.deepEqual([seen.meanwhile, seen.after, seen.next], [[seen.first, 1], [seen.first, 1], 2], 'one question at a time, and never an empty menu in between');
  assert.deepEqual([seen.kept, seen.asked], [true, 1], 'nothing new: nothing is drawn again');
  assert.doesNotMatch(seen.words, /Look for/);
  assert.deepEqual(seen.new, [true, true, 90, 2]);
  assert.deepEqual([seen.gone, seen.refused], [true, [seen.first, 0]]);
});

page('a question is answered with keys, and never by a slip', async () => {
  const seen = await play('ask-command', `
    await wait(700);
    const out = { focus: document.activeElement === document.body };
    field.focus();
    for (let i = 0; i < 20 && document.activeElement.textContent.trim() !== 'No'; i += 1) await demoPress('shift+Tab');
    await demoPress('Space'); await wait(300);
    return { ...out, answers: sent('answer'), left: demo.state.open.asks.length, focusStays: $('.hs-code').contains(document.activeElement) };`);
  assert.ok(seen.focus);
  assert.equal(seen.answers.length, 1);
  assert.equal(seen.answers[0].value, 'Deny');
  assert.equal(seen.left, 0);
  assert.ok(seen.focusStays);
});

page('hide() stops everything and watches nothing, the badge goes on, show() draws what came in', async () => {
  const seen = await play('working-preview', `
    const watched = () => sent('watch').map((payload) => payload.session);
    let pictures = 0, changes = 0, timers = 0;
    const frame = window.requestAnimationFrame, clock = window.setInterval, late = window.setTimeout;
    window.requestAnimationFrame = (fn) => { pictures += 1; return frame.call(window, fn); };
    window.setInterval = (...args) => { timers += 1; return clock.apply(window, args); };
    new MutationObserver((list) => { changes += list.length; }).observe($('.hs-code'), { subtree: true, childList: true, attributes: true, characterData: true });
    await wait(1200);
    const on = { pictures, changes, preview: sent('preview.place').at(-1).visible };
    demo.page.hide(); await wait(60);
    const off = { preview: sent('preview.place').at(-1).visible, watched: watched().at(-1), open: demo.state.open };
    pictures = 0; changes = 0; timers = 0; const calls = demo.bridge.calls.length; const badges = demo.badges.length;
    for (let i = 0; i < 20; i += 1) {
      demo.bridge.emit([{ t: 'live', session: S, set: { steps: 40 + i } }, { t: 'item', session: S, item: { id: 'new' + i, kind: 'step', request: 3, at: Date.now(), tool: 'read', title: 'Read', target: 'x' + i, state: 'done', long: false } }]);
      await wait(20);
    }
    // Its own work ends behind the hidden page: Capiz says so, and only the badge shows it.
    const own = demo.state.sessions.find((entry) => entry.id === S);
    demo.bridge.emit([{ t: 'session', session: { ...own, unread: true } }]);
    await wait(1300);
    Object.assign(off, { pictures, changes, timers, calls: demo.bridge.calls.length - calls, badge: demo.badges.length > badges && demo.badges.at(-1) });
    demo.page.show({}); await demo.page.ready; await wait(250);
    return { on, off, back: { preview: sent('preview.place').at(-1).visible, changes, end: left(), watched: watched().at(-1) === S, news: demo.state.open.items.some((item) => item.id === 'new19'), badge: demo.badges.at(-1) } };`);
  assert.ok(seen.on.pictures > 0 && seen.on.changes > 0 && seen.on.preview);
  assert.equal(seen.off.preview, false, 'the preview has to go with the page');
  assert.deepEqual([seen.off.watched, seen.off.open], [null, null], 'nothing is watched behind a hidden page');
  assert.deepEqual([seen.off.pictures, seen.off.changes, seen.off.timers, seen.off.calls], [0, 0, 0, 0], 'pictures, changes, timers, calls behind a hidden page');
  assert.ok(seen.off.badge?.dot);
  assert.ok(seen.back.preview && seen.back.changes > 0);
  assert.ok(seen.back.end <= 1);
  assert.deepEqual([seen.back.watched, seen.back.news, seen.back.badge ?? null], [true, true, null], 'looked at again');
});

page('back on the page the reader is where he was, with an answer on the side that came meanwhile', async () => {
  const seen = await play('long', `
    const watched = () => sent('watch').map((payload) => payload.session);
    await demo.act.items({ session: S, before: demo.state.open.items[0].id, limit: 200 }); await wait(100);
    thread.dispatchEvent(new WheelEvent('wheel')); thread.scrollTop = 300; await wait(60);
    const from = demo.state.open.items[0].id; const top = thread.scrollTop;
    demo.page.hide(); await wait(60);
    demo.page.show({}); await demo.page.ready; await wait(200);
    const out = { same: demo.state.open.items[0].id === from, top: Math.abs(thread.scrollTop - top) < 2, session: demo.page.debugState().session === S };
    demo.engine.state.open.aside = { id: 'b-9', question: 'How long is it?', text: '', done: false };
    const before = watched().length;
    demo.page.hide(); out.waits = watched().length === before;
    demo.bridge.emit([{ t: 'aside', session: S, id: 'b-9', add: 'Short.', done: true }]); await wait(100);
    out.rests = watched().at(-1);
    demo.page.show({}); await demo.page.ready; await wait(100);
    return { ...out, aside: demo.state.open.aside };`);
  assert.deepEqual([seen.same, seen.top, seen.session, seen.waits, seen.rests], [true, true, true, true, null]);
  assert.deepEqual([seen.aside?.text, seen.aside?.done], ['Short.', true]);
});

page('a conversation asked for behind a hidden page, and one that is gone', async () => {
  const seen = await play('working', `
    const watched = () => sent('watch').map((payload) => payload.session);
    const other = demo.state.sessions.find((entry) => entry.id !== S).id;
    demo.page.hide(); await wait(60);
    demo.page.show({ params: { session: other } }); await demo.page.ready; await wait(100);
    const out = { opened: demo.page.debugState().session === other };
    // Hidden and shown again faster than Capiz answers: it still comes back as it was.
    demo.page.hide(); demo.page.show({}); demo.page.hide(); demo.page.show({}); await demo.page.ready; await wait(60);
    out.quick = [demo.page.debugState().session === other, demo.state.open.loading === false, watched().at(-1) === other];
    demo.page.hide(); demo.page.inner.go.openSession(S); demo.page.show({}); await demo.page.ready; await wait(60);
    out.asked = demo.page.debugState().session === S;
    await demo.page.inner.go.openSession(other); await wait(60);
    demo.page.hide(); await wait(60);
    demo.bridge.world.sessions = demo.bridge.world.sessions.filter((entry) => entry.id !== other);
    demo.bridge.emit([{ t: 'sessionGone', id: other }]); await wait(60);
    const count = watched().length;
    demo.page.show({}); await demo.page.ready; await wait(500);
    return { ...out, count: watched().length - count, screen: demo.page.debugState().screen, nodes: Boolean($('.hs-code')) };`);
  assert.equal(seen.opened, true);
  assert.deepEqual(seen.quick, [true, true, true]);
  assert.equal(seen.asked, true, 'what was asked for behind the hidden page');
  assert.equal(seen.screen, 'start', 'the start page instead of a conversation that is gone');
});

page('files, pictures and text dropped on the composer', async () => {
  const seen = await play('done', `
    const card = $('[data-hs-drop="code"]'); const field = $('.hs-code-comp-field');
    const drop = (detail) => card.dispatchEvent(new CustomEvent('hs:drop', { detail }));
    const file = { path: '/Users/x/list.csv', name: 'list.csv', size: 12, image: false };
    drop({ files: [file, file] }); await wait(100);
    const out = { files: shown('.hs-code-comp-chip').map((el) => el.textContent.trim()) };
    field.value = 'Read  please'; field.setSelectionRange(5, 5); drop({ text: 'this' }); await wait(60);
    out.text = field.value;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 4; canvas.getContext('2d').fillRect(0, 0, 4, 4);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    drop({ pictures: [new File([blob], 'photo.png', { type: 'image/png' })] }); await until('the picture', () => shown('.hs-code-comp-chip').length === 2);
    const data = new DataTransfer(); data.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    card.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); await wait(100);
    out.place = card.textContent.includes('Please add it with');
    return out;`);
  assert.equal(seen.files.length, 1, 'the same file only once');
  assert.match(seen.files[0], /list\.csv/);
  assert.equal(seen.text, 'Read this please');
  assert.equal(seen.place, true);
});

page('unmount() leaves nothing behind', async () => {
  const seen = await play('working', `
    const root = $('.hs-code').parentElement;
    await demo.page.unmount();
    const calls = demo.bridge.calls.length;
    demo.bridge.emit([{ t: 'live', session: S, set: { steps: 9 } }]); await wait(300);
    return { left: root.querySelectorAll('.hs-code').length, pops: document.querySelectorAll('.hs-k-pop').length, calls: demo.bridge.calls.length - calls };`);
  assert.deepEqual(seen, { left: 0, pops: 0, calls: 0 });
});

page('10,000 items stay fast, and older requests come without a jump', async () => {
  const seen = await play('long', `
    const out = {};
    thread.dispatchEvent(new WheelEvent('wheel')); thread.scrollTop = 0; await wait(60);
    const line = () => $('.hs-code-talk-pasts .hs-code-talk-past'); const first = line(); const at = first.getBoundingClientRect().top;
    const had = shown('.hs-code-talk-past').length;
    button('Show earlier requests').click(); await until('older requests', () => line() !== first); await wait(100);
    out.older = [shown('.hs-code-talk-past').length > had, Math.abs(first.getBoundingClientRect().top - at) < 2];
    while (demo.state.open.older) await demo.act.items({ session: S, before: demo.state.open.items[0].id, limit: 200 });
    await wait(100);
    out.items = demo.state.open.items.length; out.nodes = document.querySelectorAll('.hs-code *').length;
    // The time for the work of one picture with everything in it.
    demo.link.note({ all: true }); let from = performance.now(); demo.link.flush(); out.all = performance.now() - from;
    let last = performance.now(), longest = 0, on = true; const tick = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (on) requestAnimationFrame(tick); };
    await wait(100); last = performance.now(); requestAnimationFrame(tick);
    demo.bridge.emit([{ t: 'item', session: S, item: { id: 'w', kind: 'answer', request: 400, at: Date.now(), text: '', done: false } }]);
    for (let i = 0; i < 100; i += 1) { demo.bridge.emit([{ t: 'text', session: S, id: 'w', add: 'some words ' }, { t: 'live', session: S, set: { steps: i } }]); await wait(10); }
    on = false; out.longest = longest;
    return out;`);
  assert.deepEqual(seen.older, [true, true], 'more requests, and the reader stays where he was');
  assert.ok(seen.items > 9900);
  assert.ok(seen.nodes < 3000, `${seen.nodes} elements`);
  assert.ok(seen.all < 250, `drawing everything took ${seen.all} ms`);
  assert.ok(seen.longest < 250, `one picture took ${seen.longest} ms`);
});

page('a question from inside another step keeps its own text; the step around it stands apart', async () => {
  const frame = readFileSync(new URL('../fixtures/frames/nested.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).out).find((out) => out?.parentToolCallId && out.approval);
  const [ask] = SCENES['ask-inside']().asks;
  assert.deepEqual([`Allow tool: ${ask.tool}\n${ask.detail}`, ask.options.map((option) => option.value)], [frame.title, frame.options], 'the scene is the recorded question');
  const seen = await play('ask-inside', `
    await wait(500);
    const card = $('.hs-code-ask-card'); const own = () => $('.hs-code-ask-wide > .hs-code-ask-box > pre').textContent;
    const out = { before: own(), text: card.innerText, all: Boolean(button('Show all of it')), calls: sent('output').length, buttons: shown('.hs-code-ask-card .hs-code-actions button').map((el) => [el.textContent.trim(), el.classList.contains('is-primary')]) };
    const step = button('The step it belongs to'); step.click(); await until('the step', () => $('.hs-code-ask-lines pre'));
    return { ...out, after: own(), step: $('.hs-code-ask-lines pre').textContent, open: step.getAttribute('aria-expanded'), item: sent('output')[0]?.item };`);
  assert.equal(seen.before, 'product: tea');
  assert.equal(seen.after, 'product: tea', 'what the yes is about is never exchanged');
  assert.deepEqual([seen.all, seen.calls], [false, 0]);
  assert.match(seen.text, /This comes from inside another step\./);
  assert.doesNotMatch(seen.text, /does not have all of it/);
  assert.doesNotMatch(seen.text, /~\/Projects/, 'no folder is named that nobody gave');
  assert.deepEqual(seen.buttons, [['Yes, go ahead', true], ['Yes to this tool in this conversation', false], ['No', false], ['No, because…', false]]);
  assert.deepEqual([seen.step, seen.open, seen.item], ['mcp__stock_count --product tea', 'true', 's3e']);
  const cut = await play('ask-inside', `
    demo.bridge.emit([{ t: 'askGone', session: S, id: 'ask1', why: 'answered' }, { t: 'ask', ask: { ...demo.state.open.asks[0], id: 'ask2', tool: 'edit', detail: 'File: index.html', cut: true } }]); await wait(500);
    return { text: $('.hs-code-ask-card').innerText, buttons: shown('.hs-code-ask-card .hs-code-actions button').map((el) => [el.textContent.trim(), el.classList.contains('is-primary')]) };`);
  assert.match(cut.text, /Capiz does not have all of it\. Say no if you are not sure\./);
  assert.deepEqual(cut.buttons, [['Yes, go ahead', false], ['No', false], ['No, because…', false]]);
});

page('a command from inside another step: Capiz says what it does not see', async () => {
  const seen = await play('ask-inside', `
    demo.bridge.emit([{ t: 'askGone', session: S, id: 'ask1', why: 'answered' }, { t: 'ask', ask: { ...demo.state.open.asks[0], id: 'ask2', tool: 'bash', detail: 'Command: ls', cut: false } }]); await wait(500);
    return $('.hs-code-ask-card').innerText;`);
  assert.match(seen, /Capiz sees the whole command, but not the folder and the settings it runs with\./);
  assert.doesNotMatch(seen, /does not have all of it/);
});

page('yes/no cards: yes, no, and one that is skipped again', async () => {
  const seen = await play('question-cards', `
    await wait(500);
    const cards = shown('.hs-code-ask-card [role=radiogroup]');
    const out = { names: cards.map((el) => document.getElementById(el.getAttribute('aria-labelledby')).textContent), words: cards.map((el) => [...el.querySelectorAll('.hs-code-ask-option')].map((label) => label.textContent.trim())),
      text: $('.hs-code-ask-card').innerText, skip: Boolean(button('Skip this one')) };
    cards[0].querySelectorAll('input')[0].click(); cards[1].querySelectorAll('input')[1].click(); cards[2].querySelectorAll('input')[0].click(); await wait(50);
    const skip = button('Skip this one', cards[2]); skip.click(); await wait(50);
    Object.assign(out, { gone: !button('Skip this one', cards[2]), none: ![...cards[2].querySelectorAll('input')].some((input) => input.checked), focus: cards[2].contains(document.activeElement) });
    button('Send', $('.hs-code-ask-card')).click(); await wait(100);
    return { ...out, data: sent('answer').at(-1)?.data };`);
  assert.deepEqual(seen.names, ['The list loads slowly', 'The badge shows an old number', 'The help page has no title']);
  assert.deepEqual(seen.words, [['Repair it', 'Leave it'], ['Repair it', 'Leave it'], ['Give it one', 'Leave it']]);
  assert.match(seen.text, /It asks the server 200 times\./);
  assert.match(seen.text, /What you leave open is skipped\./);
  assert.deepEqual([seen.skip, seen.gone, seen.none, seen.focus], [false, true, true, true]);
  assert.deepEqual(seen.data, { slow: true, badge: false });
});

page('the key: where to find it, and a button that opens oMLX', async () => {
  const seen = await play('setup-key', `
    await wait(300);
    const out = { text: $('.hs-code-start-setup').innerText, steps: shown('.hs-code-start-find > li').length, calls: sent('omlx.open').length };
    button('Open oMLX').click(); await wait(100);
    out.opened = sent('omlx.open').length; out.trouble = shown('.hs-code-start-problem').length;
    demo.bridge.world.omlx.state = 'missing'; button('Open oMLX').click(); await wait(100);
    return { ...out, after: shown('.hs-code-start-problem').map((el) => el.textContent) };`);
  assert.match(seen.text, /That is a kind of password/);
  assert.match(seen.text, /Choose “Security” on the left\./);
  assert.deepEqual([seen.steps, seen.calls, seen.opened, seen.trouble], [3, 0, 1, 0]);
  assert.deepEqual(seen.after, ['oMLX was not found on this Mac.']);
});

page('a version that GitHub no longer has: the newest one is offered', async () => {
  const seen = await play('setup-gone', `
    await wait(300);
    const text = $('.hs-code-start-setup').innerText; button('Get the newest version').click(); await wait(50);
    return { text, asked: sent('omp.download') };`);
  assert.match(seen.text, /GitHub no longer has this version/);
  assert.match(seen.text, /It was not tested with Capiz/);
  assert.deepEqual(seen.asked, [{ version: 'latest' }]);
});

page('one click brings everything, and then the page goes on by itself', async () => {
  const seen = await play('setup-mac', `
    await until('the card', () => shown('.hs-k-setup').length);
    const look = () => ({ title: $('.hs-code-start-title').textContent, note: $('.hs-code-start-note').textContent, card: shown('.hs-k-setup')[0]?.innerText ?? '', steps: shown('.hs-code-start-steps').length, field: Boolean(field.getClientRects().length) });
    const out = { before: look(), first: structuredClone(demo.mac.calls) };
    const { E4B, macState, macJob } = await import('/demo/samples.mjs');
    button('Set up oMLX on this Mac').focus(); button('Set up oMLX on this Mac').click(); await wait(60);
    out.asked = demo.mac.calls.slice(out.first.length); out.downloads = sent('omp.download').length;
    // What Capiz tells while it works.
    demo.bridge.emit([{ t: 'omp', omp: { state: 'downloading', tested: '19.8.14', size: 362722368, got: 80000000 } }, { t: 'omlx', omlx: { state: 'missing', models: [], own: true } }]);
    demo.mac.push(macState({ use: 'own', job: macJob() })); await wait(60);
    out.omp = look(); out.focus = $('.hs-code-start-setup').contains(document.activeElement);
    demo.bridge.emit([{ t: 'omp', omp: { state: 'ready', version: '19.8.14', tested: '19.8.14' } }]);
    demo.mac.push(macState({ use: 'own', omp: true, job: macJob({ at: 'model', got: 2100000000, size: 5618390000 }) })); await wait(60);
    out.model = look();
    // The last part: the engine answers, and only then the model for new conversations is set.
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'ready', port: 52314, own: true, models: [{ id: E4B, name: 'Gemma 4 E4B', loaded: true, loading: false, sees: true, context: 131072, thinking: ['off'] }] } }]);
    demo.mac.push(macState({ use: 'own', here: true, omp: true, uses: { chat: '', code: '' }, job: macJob({ at: 'start', state: 'checking' }) })); await wait(60);
    out.start = look();
    demo.bridge.world.prefs.model = E4B;
    demo.mac.push(macState({ use: 'own', here: true, omp: true })); await wait(100);
    return { ...out, after: look(), model_: $('.hs-code-comp-top').innerText, hello: sent('hello').length, errors: demo.page.debugState().errors };`);
  assert.deepEqual([seen.before.title, seen.before.steps, seen.before.field], ['Make things by talking', 0, false]);
  assert.doesNotMatch(seen.before.note, /steps/);
  assert.match(seen.before.card, /Code needs a few parts[\s\S]*oh-my-pi[\s\S]*363 MB[\s\S]*oMLX[\s\S]*406 MB[\s\S]*Gemma 4 E4B[\s\S]*5\.6 GB/);
  assert.deepEqual(seen.first, [['setup.get', {}]], 'nothing is loaded without a click');
  assert.deepEqual([seen.asked, seen.downloads], [[['setup.start', { goal: 'code', model: 'gemma-4-E4B-it-oQ4e-mtp' }]], 0], 'one command for all of it');
  assert.match(seen.omp.card, /Installing oh-my-pi\s+80 MB of 363 MB/);
  assert.ok(seen.focus, 'the focus stays on the card');
  assert.match(seen.model.card, /Downloading Gemma 4 E4B/);
  assert.match(seen.start.card, /Starting Gemma 4 E4B/, 'nobody is asked to choose a model in between');
  assert.deepEqual([seen.after.title, seen.after.card, seen.after.field, seen.hello, seen.errors], ['What would you like to make?', '', true, 2, []]);
  assert.match(seen.model_, /Gemma 4 E4B/);
});

page('with the oMLX app the steps stay, and Capiz’s own is a second way that can be looked at first', async () => {
  const seen = await play('setup-app', `
    await until('the second way', () => button('Let Capiz set up its own instead'));
    const text = () => $('.hs-code-start-setup').innerText;
    const out = { before: text(), steps: shown('.hs-code-start-steps li').length };
    button('Let Capiz set up its own instead').focus(); button('Let Capiz set up its own instead').click(); await wait(60);
    out.offer = text(); out.focus = document.activeElement.textContent; out.calls = demo.mac.calls.map(([op]) => op);
    button('Use the oMLX app').focus(); button('Use the oMLX app').click(); await wait(60);
    out.back = text(); out.again = document.activeElement.textContent;
    const { macState, macJob } = await import('/demo/samples.mjs');
    demo.mac.push({ ...macState({ use: 'app', app: true, omp: true }), mac: { memory: 16, system: '14.6', free: 1, problem: 'system' } }); await wait(60);
    out.old = text();
    // Capiz gets its own meanwhile. The app stays the chosen one: whoever wants to can give it its key all the same.
    const job = macState({ use: 'app', app: true, omp: true, job: macJob({ at: 'model', got: 2100000000, size: 5618390000 }) });
    demo.mac.push(job); await wait(60);
    out.job = text(); button('Use the oMLX app').click(); await wait(60);
    out.aside = text();
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'ready', port: 8000, models: [{ id: 'mine', name: 'Mine', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }] } }]); await wait(60);
    out.works = [shown('.hs-k-setup').length, text()];
    return out;`);
  assert.match(seen.before, /Enter the key of oMLX/);
  assert.equal(seen.steps, 4);
  assert.match(seen.offer, /oMLX\s[\s\S]*406 MB[\s\S]*5\.6 GB[\s\S]*Your oMLX app stays as it is\./);
  assert.doesNotMatch(seen.offer, /Enter the key|oh-my-pi/);
  assert.deepEqual(seen.calls, ['setup.get'], 'the size is shown before anything is loaded');
  assert.ok(seen.offer.startsWith(seen.focus) && seen.focus.length > 9, `the focus is on ${seen.focus}`);
  assert.equal(seen.again, 'Enter the key of oMLX');
  assert.equal(seen.back, seen.before);
  assert.match(seen.old, /Enter the key of oMLX/);
  assert.doesNotMatch(seen.old, /its own instead/, 'not on a Mac where it can’t run');
  assert.match(seen.job, /^Downloading Gemma 4 E4B[\s\S]*Stop[\s\S]*Use the oMLX app$/);
  assert.match(seen.aside, /Enter the key of oMLX/);
  assert.doesNotMatch(seen.aside, /its own instead/, 'it is on its way already');
  assert.equal(seen.works[0], 0, 'an app that works has no card in the way');
});

page('whoever has Ollama or LM Studio goes from the card to the page Models, where the sheet opens', async () => {
  const seen = await play('setup-mac', "await until('the card', () => shown('.hs-k-setup').length); button('Use another engine').click(); await wait(60); return [demo.went, demo.mac.calls.filter(([op]) => op !== 'setup.get')];");
  assert.deepEqual(seen, [[['models', { params: { add: true } }]], []]);
});

page('without the app: “Search again” and the port are there for an oMLX of one’s own, and the way back to the one click', async () => {
  const OWN = "{ state: 'ready', port: 8123, models: [{ id: 'mine', name: 'Mine', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }] }";
  const seen = await play('setup-mac', `
    await until('the card', () => shown('.hs-k-setup').length);
    const names = () => shown('.hs-code-start-setup button').map((el) => el.textContent.trim());
    const look = () => ({ title: shown('.hs-code-start-setup h2')[0].textContent, names: names(), steps: shown('.hs-code-start-steps li').length, focus: document.activeElement.textContent.trim() });
    const out = { before: look() };
    button('Search again').focus(); button('Search again').click();
    await until('the answer', () => button('Choose port…')); await wait(60);
    out.none = look(); out.asked = [sent('omlx.find'), demo.mac.calls.map(([op]) => op)];
    // The news of the set-up do not take it away again.
    demo.mac.push(structuredClone(await HSNative.call('setup.get'))); await wait(60);
    out.stays = look().title;
    button('Let Capiz set up its own instead').click(); await wait(60);
    out.back = look();
    button('Search again').click(); await until('the port', () => button('Choose port…')); await wait(60);
    button('Choose port…').click();
    const port = shown('.hs-code-start-port input')[0]; port.value = '8123'; port.dispatchEvent(new Event('input', { bubbles: true }));
    demo.bridge.world.found = ${OWN};
    button('Use this port').click(); await until('oh-my-pi', () => button('Download')); await wait(60);
    out.found = look(); out.port = sent('omlx.find').at(-1);
    return { ...out, loads: demo.mac.calls.filter(([op]) => op !== 'setup.get').length + sent('omp.download').length };`);
  assert.deepEqual([seen.before.title, seen.before.names, seen.before.steps], ['Code needs a few parts', ['Set up oMLX on this Mac', 'Select model', 'Use another engine', 'Search again'], 0]);
  assert.deepEqual([seen.none.title, seen.none.names, seen.none.steps, seen.none.focus], ['Now you need oMLX', ['Search again', 'Choose port…', 'Let Capiz set up its own instead'], 4, 'Now you need oMLX']);
  assert.deepEqual(seen.asked, [[{}], ['setup.get', 'setup.get']], 'and the set-up is asked whether the app is here now');
  assert.equal(seen.stays, 'Now you need oMLX');
  assert.deepEqual([seen.back.title, seen.back.names], [seen.before.title, seen.before.names]);
  assert.deepEqual([seen.port, seen.found.steps, seen.loads], [{ port: 8123 }, 4, 0]);

  // A macOS that Capiz can't set anything up for: the app, a server by hand or another engine are the only ways there.
  const old = await play('setup-mac', `
    const { macState } = await import('/demo/samples.mjs');
    demo.mac.push({ ...macState(), mac: { memory: 16, system: '14.6', free: 1, problem: 'system' } }); await wait(60);
    const names = () => shown('.hs-code-start-setup button').map((el) => el.textContent.trim());
    const first = [shown('.hs-code-start-setup h2')[0].textContent, names()];
    button('Search again').click(); await until('the port', () => button('Choose port…')); await wait(60);
    return [first, names()];`);
  assert.deepEqual(old, [['Models on this Mac need macOS 15 or newer', ['Use another engine', 'Search again']], ['Search again', 'Choose port…']]);
});

page('oh-my-pi did not come: Code says so and can try again', async () => {
  const seen = await play('setup-omp-failed', `
    const card = (await until('the card', () => shown('.hs-k-setup')[0])).innerText;
    button('Try again').click(); await wait(60);
    return { card, calls: demo.mac.calls.slice(1) };`);
  assert.match(seen.card, /^oh-my-pi could not be installed/);
  assert.deepEqual(seen.calls, [['setup.resume', {}]]);
});

page('Capiz’s own engine has stopped: it is started again, on the start page and in a conversation', async () => {
  const seen = await play('setup-own-off', `
    await until('the state', () => demo.mac.calls.length); await wait(60);
    const text = () => $('.hs-code-start-setup').innerText;
    const out = { before: text(), buttons: shown('.hs-code-start-setup button').map((el) => el.textContent) };
    demo.mac.refuse = 'start_failed'; button('Start again').click(); await wait(60);
    out.refused = text(); demo.mac.refuse = '';
    button('Start again').click(); await wait(60);
    out.calls = demo.mac.calls.slice(1); out.found = sent('omlx.find');
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'searching', models: [], own: true } }]); await wait(60);
    out.starts = text();
    const { macState } = await import('/demo/samples.mjs');
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'off', error: 'omlx_off', models: [], own: true } }]);
    demo.mac.push(macState({ use: 'own', here: true, omp: true, engine: { broken: true } })); await wait(60);
    return { ...out, broken: text() };`);
  assert.match(seen.before, /oMLX has stopped\s+It runs the model on this Mac\./);
  assert.deepEqual(seen.buttons, ['Start again'], 'no app to open, no port, no key');
  assert.match(seen.refused, /oMLX did not start/);
  assert.deepEqual([seen.calls, seen.found], [[['setup.engine.start', {}], ['setup.engine.start', {}]], []], 'looking for one that gave up does not start it');
  assert.match(seen.starts, /Starting oMLX…/);
  assert.match(seen.broken, /Start again\s+Install it again/);
  const talk = await play('own-off', `
    const line = await until('the line', () => shown('.hs-code-comp-line')[0]);
    const out = { text: line.innerText };
    button('Start again', line).click(); await wait(60);
    out.found = demo.mac.calls.slice(1);
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'missing', models: [], own: true } }]); await wait(60);
    return { ...out, coming: shown('.hs-code-comp-line')[0].innerText };`);
  assert.match(talk.text, /^oMLX has stopped\. Start it again, then try again\.\s+Start again$/);
  assert.deepEqual(talk.found, [['setup.engine.start', {}]]);
  assert.match(talk.coming, /^The model on this Mac is not ready yet\..*\s+Show$/);
});

page('it stops while the sheet with the parts is open: the row has the same button', async () => {
  const seen = await play('own-off', `
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'ready', port: 52314, own: true, models: [{ id: 'gemma-4-E4B-it-oQ4e-mtp', name: 'Gemma 4 E4B', loaded: true, loading: false, sees: true, context: 131072, thinking: ['off'] }] } }]);
    demo.go.goStart(); (await until('the gear', () => shown('.hs-code-start-gear')[0])).click();
    const sheet = await until('the sheet', () => shown('.hs-code-start-tool')[0]?.parentElement);
    demo.bridge.emit([{ t: 'omlx', omlx: { state: 'off', error: 'omlx_off', models: [], own: true } }]);
    const again = await until('the button', () => [...sheet.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Start again'));
    demo.mac.refuse = 'no_memory'; again.click(); await wait(60);
    return { calls: demo.mac.calls.slice(1), found: sent('omlx.find').length, told: sheet.innerText };`);
  assert.deepEqual([seen.calls, seen.found], [[['setup.engine.start', {}]], 0]);
  assert.match(seen.told, /Other apps use too much memory right now/);
});

page('"Show all of it" goes on from what is shown, or says that the rest is missing', async () => {
  const look = `const buttons = () => shown('.hs-code-ask-card .hs-code-actions button').map((el) => [el.textContent.trim(), el.classList.contains('is-primary')]); const text = () => $('.hs-code-ask-wide pre').textContent;`;
  const seen = await play('ask-cut', `${look} await wait(300); const out = { before: text(), first: buttons() }; button('Show all of it').click(); await until('all of it', () => !button('Show all of it')); return { ...out, after: text(), then: buttons(), means: $('.hs-code-ask-card').innerText };`);
  assert.ok(seen.after.startsWith(seen.before) && seen.after.endsWith('ls -la reports'));
  assert.deepEqual(seen.first, [['Yes, go ahead', false], ['No', false], ['No, because…', false]], 'no yes to all, and no strong yes, for a text with an unseen part');
  assert.deepEqual(seen.then, [['Yes, go ahead', true], ['Yes to all commands in this conversation', false], ['No', false], ['No, because…', false]]);
  assert.match(seen.means, /“Yes to all” means: it no longer asks before any command in this conversation\./);
  const other = await play('ask-cut', `${look} demo.bridge.world.output.s3e = 'ls'; await wait(300); const before = text(); button('Show all of it').click(); await until('the answer', () => !button('Show all of it')); return { same: text() === before, all: $('.hs-code-ask-card').innerText, buttons: buttons() };`);
  assert.ok(other.same, 'another text never takes its place');
  assert.match(other.all, /Capiz does not have the rest of this command\. Say no if you are not sure\./);
  assert.deepEqual(other.buttons, [['Yes, go ahead', false], ['No', false], ['No, because…', false]]);
});

page('a question that is too tall for the window starts at its title and stays there', async () => {
  for (const scene of ['ask-odd', 'question-form', 'ask-edit']) {
    const seen = await play(scene, `
      await wait(400);
      const title = () => { const [a, b] = [$('.hs-code-ask-card h2').getBoundingClientRect(), thread.getBoundingClientRect()]; return Math.round(a.top - b.top); };
      const out = { title: title(), high: $('.hs-code-ask-card').offsetHeight > thread.clientHeight, hint: shown('.hs-code-rest').length + shown('.hs-code-rest button').length };
      demo.bridge.emit([{ t: 'live', session: S, set: { steps: 77 } }]); type('one\\ntwo\\nthree'); await wait(200); out.later = title();
      button('The question goes on below').click(); await wait(100); const last = [...$('.hs-code-ask-card').querySelectorAll('button')].at(-1).getBoundingClientRect(); out.buttons = last.bottom <= thread.getBoundingClientRect().bottom && !shown('.hs-code-rest button').length; out.focus = document.activeElement === $('.hs-code-ask-card h2');
      thread.dispatchEvent(new WheelEvent('wheel')); thread.scrollTop -= 60; await wait(80); const at = thread.scrollTop;
      demo.bridge.emit([{ t: 'live', session: S, set: { steps: 78 } }]); await wait(200); out.stays = Math.abs(thread.scrollTop - at) < 2;
      demo.bridge.emit([{ t: 'askGone', session: S, id: 'ask1', why: 'answered' }]); await wait(300); out.end = left();
      return out;`, { width: 720, height: 640 });
    assert.ok(seen.high, `${scene} fits, so it shows nothing`);
    for (const at of [seen.title, seen.later]) assert.ok(at >= 0 && at < 90, `${scene}: the title is at ${at}`);
    assert.ok(seen.hint && seen.buttons && seen.focus, `${scene}: the way to its buttons`);
    assert.ok(seen.stays, `${scene}: whoever reads on is not pulled back`);
    assert.ok(seen.end <= 1, `${scene}: after the answer it goes on at the end (${seen.end})`);
  }
});

page('a narrow window: the side panel names the question below it, has a way back, and Escape closes it', async () => {
  const size = { width: 720, height: 640 };
  const seen = await play('ask-command', `
    button('Changes').click(); await wait(300);
    const over = () => $('.hs-code-over'); const out = { bar: over().innerText, over: $('.hs-code').classList.contains('is-over') };
    button('Show the question').click(); await wait(200);
    out.open = demo.state.ui.side.open; out.focus = document.activeElement === $('.hs-code-ask-card h2'); const box = $('.hs-code-ask-card h2').getBoundingClientRect(); out.sight = box.top > thread.getBoundingClientRect().top && box.bottom < innerHeight;
    button('Changes').click(); await wait(200); document.activeElement.blur(); await demoPress('Escape'); await wait(150); out.escape = demo.state.ui.side.open;
    button('Changes').click(); await wait(200); button('Back to the conversation').click(); await wait(200); out.back = demo.state.ui.side.open; out.inside = $('.hs-code-talk').contains(document.activeElement);
    return out;`, size);
  assert.ok(seen.over);
  assert.match(seen.bar, /Back to the conversation[\s\S]*It is waiting for your answer[\s\S]*Show the question/);
  assert.deepEqual([seen.open, seen.focus, seen.sight], [false, true, true]);
  assert.deepEqual([seen.escape, seen.back, seen.inside], [false, false, true]);
  const ended = await play('working', `
    button('Changes').click(); await wait(300); const out = { before: $('.hs-code-over').innerText };
    demo.bridge.emit([{ t: 'item', session: S, item: { id: 'r3', kind: 'result', request: 3, at: Date.now(), state: 'completed', summary: 'Done.', files: 1, ms: 9000, checks: [], point: true } }, { t: 'session', session: { ...demo.state.open.session, phase: 'idle' } }]); await wait(250);
    out.after = $('.hs-code-over').innerText; button('Show the result').click(); await wait(300); out.open = demo.state.ui.side.open; out.end = left(); return out;`, size);
  assert.doesNotMatch(ended.before, /Finished/);
  assert.match(ended.after, /Finished/);
  assert.ok(!ended.open && ended.end <= 1);
  const wide = await play('ask-command', `button('Changes').click(); await wait(300); return shown('.hs-code-over').length;`);
  assert.equal(wide, 0, 'beside the conversation the bar is not needed');
});

page('something sent while a question is open does not count as its answer, and that is said once', async () => {
  const seen = await play('ask-command', `
    const said = () => $('.hs-code-comp').innerText.includes('Sent. The question above still needs your answer.');
    const out = { place: field.placeholder };
    type('Use port 4000'); await demoPress('Enter'); await wait(400); out.first = said();
    type('And be quick'); await wait(60); await demoPress('Enter'); await wait(400); out.second = said();
    return { ...out, sent: sent('send').length, answers: sent('answer').length };`);
  assert.equal(seen.place, 'Use the buttons above to answer. You can also say something here.');
  assert.deepEqual([seen.first, seen.second, seen.sent, seen.answers], [true, false, 2, 0]);
});

page('what the agent says is marked as its words, and only finished work gets a check', async () => {
  for (const [scene, by] of [['question', true], ['question-confirm', true], ['question-secret', true], ['question-form', true], ['ask-command', false], ['plan', false]]) {
    const seen = await play(scene, `await wait(250); return { by: shown('.hs-code-ask-by').map((el) => el.textContent), text: $('.hs-code-ask-card').innerText };`);
    assert.deepEqual(seen.by, by ? ['The agent asks'] : [], scene);
    assert.equal(/Capiz never asks for your Mac password here\./.test(seen.text), scene === 'question-secret', scene);
  }
  assert.match(await play('working-aside', `return $('.hs-code-talk-aside').innerText;`), /In its own words/);
  const two = await play('question', `
    demo.bridge.emit([{ t: 'ask', ask: { id: 'ask2', session: S, at: Date.now(), cut: false, kind: 'confirm', title: 'Your Mac password is needed' } }]); await wait(400);
    return { line: $('.hs-code-ask-other').innerText, said: $('.hs-code-ask-view .hs-code-unseen[role="status"]').textContent };`);
  assert.match(two.line, /The agent asks: “Your Mac password is needed”/);
  assert.equal(two.said, 'The agent asks: “How should I warn you when you go over?”');
  for (const [scene, look] of [['done', 'completed'], ['stopped', 'stopped'], ['error', 'error'], ['broken', 'error']]) assert.deepEqual(await play(scene, `return shown('.hs-code-talk-alone').map((el) => el.dataset.look);`), [look], scene);
});

page('the conversation stays at its end while things grow, and stays put when the person scrolled up', async () => {
  const seen = await play('working', `
    const out = [left()];
    for (const lines of [6, 14, 1]) { type(Array.from({ length: lines }, (_, i) => 'line ' + i).join('\\n')); await wait(120); out.push(left()); }
    thread.dispatchEvent(new WheelEvent('wheel')); thread.scrollTop = 0; await wait(80);
    demo.bridge.emit([{ t: 'item', session: S, item: { id: 'later', kind: 'notice', level: 'info', code: 'tidied', request: 3, at: Date.now(), text: '' } }]); await wait(150);
    return { ends: out, top: thread.scrollTop };`, { width: 720, height: 640 });
  assert.ok(seen.ends.every((value) => value <= 1), seen.ends.join(', '));
  assert.equal(seen.top, 0);
});

page('no answer, a refusal, and a bridge that never says hello', async () => {
  const slow = await play('done,slow', `button('Changes').click(); await wait(300); return { side: $('.hs-code-panel').innerText, busy: shown('.hs-code-panel .hs-k-spinner, .hs-code-panel [role="status"]').length };`);
  assert.ok(slow.busy > 0, `nothing says that the list is on its way: ${slow.side}`);
  const refused = await play('done,fail=busy', `button('Changes').click(); await wait(400); const text = $('.hs-code-panel').innerText; type('Go on'); await demoPress('Enter'); await wait(400); return { text, retry: Boolean(button('Try again', $('.hs-code-panel'))), field: field.value, sent: sent('send').length };`);
  assert.ok(refused.text.trim().length > 20);
  assert.ok(refused.retry, `no way to try again: ${refused.text}`);
  assert.equal(refused.field, 'Go on', 'a refused message stays in the field');
  const failed = await play('failed', `return { text: $('.hs-code').innerText, again: shown('.hs-code button').some((el) => /again/i.test(el.textContent)) };`);
  assert.ok(failed.again, failed.text);
  const loading = await play('loading', `return { text: $('.hs-code').innerText, status: shown('.hs-code [role="status"], .hs-code [aria-busy="true"]').length, controls: shown('.hs-code-dock').length };`);
  assert.ok(loading.text.trim() && loading.status > 0);
  assert.equal(loading.controls, 0);
});

page('the options of a conversation and of a project stand in the menu for the sidebar, and no title above the conversation', async () => {
  const seen = await play('done-closed', `
    const menu = (what) => demo.sidebars.at(-1).menu(what);
    const list = (what) => menu(what).map((item) => (item.separator ? '-' : item.title + (item.enabled === false ? ' (off)' : '')));
    const pick = (what, id) => menu(what).find((item) => item.id === id).onSelect();
    const out = { title: shown('.hs-code-head h1').map((el) => el.getBoundingClientRect().width), head: $('.hs-code-head').innerText.split('\\n').filter(Boolean) };
    const { project } = demo.state.open.session;
    out.session = list({ session: S }); out.project = list({ project }); out.none = list({ session: 'gone' });
    await pick({ session: S }, 'finder'); out.show = sent('show').at(-1).project === project;
    void pick({ session: S }, 'rename'); await wait(300); out.name = $('.hs-k-sheet input')?.value === demo.state.open.session.name; button('Cancel').click(); await wait(400);
    await pick({ session: S }, 'tidy'); out.tidy = sent('compact').at(-1).session === S;
    await wait(700);
    demo.page.show({ params: { session: S }, reason: 'tab', again: true }); await wait(100); out.asked = demo.page.debugState().screen;
    demo.page.show({ params: {}, reason: 'tab' }); await wait(100); out.menuBar = demo.page.debugState().screen;
    demo.page.show({ params: {}, reason: 'tab', again: true }); await wait(200); out.again = demo.page.debugState().screen;
    out.focus = $('.hs-k-title') === $('.hs-code-head h1');
    return out;`);
  assert.deepEqual(seen.title, [1], 'the name is there for screen readers only');
  assert.deepEqual(seen.head.filter((text) => !/^(Abilities|Saved copies|Preview|Changes|Checks|\d+)$/.test(text)).length, 1, 'nothing else is drawn there');
  assert.deepEqual(seen.session, ['New conversation', 'Rename…', 'Show the folder in Finder', 'Shorten the conversation to make room', '-', 'All projects', 'Delete this conversation…']);
  assert.deepEqual(seen.project, ['New conversation', 'Show the folder in Finder', '-', 'All projects', 'Remove from this list…']);
  assert.deepEqual([seen.none, seen.show, seen.name, seen.tidy, seen.asked, seen.menuBar, seen.again, seen.focus], [[], true, true, true, 'session', 'session', 'start', true]);
});

page('a finished Mac app gets a button that opens it', async () => {
  const script = `await wait(300); button('Open Focus Timer').click(); await wait(100); return sent('open').at(-1);`;
  const told = await play('mac-app', script);
  assert.equal(told?.path, 'build/Focus Timer.app');
});

page('a wide window opens the side panel by itself, but not again after the person closed it', async () => {
  const script = `await wait(300); const out = [demo.state.ui.side.open]; if (out[0]) { button('Hide the side panel').click(); await wait(300); }
    demo.act.watch({ session: null }); await wait(100); await demo.go.openSession(S); await wait(500); return [...out, demo.state.ui.side.open, sent('preview.place').at(-1)?.visible ?? false];`;
  assert.deepEqual(await play('done-closed', script, { width: 1280, height: 800 }), [true, false, false]);
  assert.deepEqual(await play('done-closed', script), [false, false, false], 'a small window stays as it is');
});

// Every scene once in a small dark window and once in a normal light one: names, focus, contrast, room (demo/audit.js), and
// neither an error in the console nor a missing file nor a broken content policy.
const audit = readFileSync(new URL('./demo/audit.js', import.meta.url), 'utf8');
for (const [about, width, height, flags] of [['720 px, dark', 720, 640, ''], ['992 px, light', 992, 768, ',light']]) {
  page(`all scenes hold up: ${about}`, async () => {
    const scenes = Object.keys(SCENES);
    const wrong = [];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let scene = scenes.shift(); scene; scene = scenes.shift()) {
        const { out, err } = await run(['-', String(width), String(height), scene + flags, audit]);
        let told = null;
        try { told = JSON.parse(out); } catch { /* told below */ }
        if (!told) wrong.push(`${scene}: ${out || err}`);
        else if (told.wrong.length || told.errors.length) wrong.push(`${scene}: ${[...told.errors, ...told.wrong].join('; ')}`);
      }
    }));
    assert.deepEqual(wrong, []);
  });
}
