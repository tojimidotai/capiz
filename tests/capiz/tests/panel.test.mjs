// The side panel (studio/registry.mjs, studio/shell.mjs, native/layout.mjs): the switch Agents, Chat, Code, the rows of the
// pages, what waits, and what the title bar is told. The rules are pure functions. The panel itself runs with the real
// layout, shell, direct chats and style sheets in an offscreen WebKit view (tests/chat/web/tool.mjs; without a Mac with
// swiftc these tests are skipped and say so). Hermes, the chat core and the native side are small stand-ins.
import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, play, skip } from '../../chat/web/tool.mjs';

const WEB = new URL('../../../Capiz/Web/', import.meta.url);
const registry = await import(new URL('studio/registry.mjs', WEB).href);
const { sectionMarks, strongestTone } = await import(new URL('studio/shell.mjs', WEB).href);
const { NAV_ITEMS, PANEL_PAGES, SECTIONS, defaultPanel, isFootPage, normalisePanel, panelRows, sectionOf } = registry;
const STATES = JSON.parse(readFileSync(new URL('../../setup/contract/states.json', import.meta.url), 'utf8')); // what the app says about the models on this Mac
const ids = (items) => items.map((item) => item.id);

const WORK = ['inbox', 'routines', 'agents', 'kanban', 'library'];
const SETUP = ['connections', 'skills', 'tools', 'memory', 'market', 'local-models', 'system'];

// ---------- the rules ----------
test('sections: every page belongs to one, and what is neither Chat nor Code is Hermes’s', () => {
  assert.deepEqual(SECTIONS.map(({ id, page }) => [id, page]), [['hermes', 'chat'], ['chat', 'local-chat'], ['code', 'code']]);
  assert.deepEqual(['chat', 'local-chat', 'code', 'inbox', 'pages', '_kit', 'nothing', undefined].map(sectionOf),
    ['hermes', 'chat', 'code', 'hermes', 'hermes', 'hermes', 'hermes', 'hermes']);
});

test('Models: a page at the foot that belongs to no section and lies over the open one', () => {
  assert.deepEqual(NAV_ITEMS.map(({ id }) => id).filter(isFootPage), ['models']);
  assert.deepEqual(['hermes', 'chat', 'code'].map((open) => sectionOf('models', open)), ['hermes', 'chat', 'code']);
  assert.deepEqual(['hermes', 'chat', 'code'].map((open) => sectionOf('inbox', open)), ['hermes', 'hermes', 'hermes'], 'every other page has its own');
  assert.deepEqual([sectionOf('models'), registry.pageEntry('models').shortcut], ['hermes', undefined]);
});

test('pages: twelve in two groups, then All pages and Models at the foot, and each has an icon', async () => {
  const { hasIcon } = await import(new URL('studio/icons.mjs', WEB).href);
  assert.deepEqual(ids(PANEL_PAGES), [...WORK, ...SETUP]);
  assert.deepEqual(ids(NAV_ITEMS), ['chat', 'local-chat', 'code', ...WORK, ...SETUP, 'pages', 'models']);
  for (const item of NAV_ITEMS) assert.ok(hasIcon(item.icon), item.id);
});

test('panel: whatever was stored becomes a valid state, in the order of the sidebar', () => {
  assert.deepEqual(defaultPanel(), { all: false, pins: ['inbox', 'routines', 'agents'], folded: [] });
  for (const nothing of [null, undefined, 'all', 7, true]) assert.deepEqual(normalisePanel(nothing), defaultPanel());
  assert.deepEqual(normalisePanel({}), defaultPanel());
  assert.deepEqual(normalisePanel({ all: true, pins: ['system', 'inbox', 'system', 'chat', 'code', 'pages', 'gone', 4], folded: ['setup', 'all', 'work', 'work'] }),
    { all: true, pins: ['inbox', 'system'], folded: ['work', 'setup'] });
  assert.deepEqual(normalisePanel({ all: 'yes', pins: [], folded: 'work' }), { all: false, pins: [], folded: [] }, 'no pins is a choice, not a fault');
  assert.notEqual(defaultPanel().pins, defaultPanel().pins, 'nobody can change the default for the others');
});

test('rows above All pages: the pinned pages, or all of them in two groups that fold', () => {
  assert.deepEqual(ids(panelRows(defaultPanel()).short), ['inbox', 'routines', 'agents']);
  assert.deepEqual(panelRows({ all: false, pins: [] }), { short: [] });
  assert.deepEqual(ids(panelRows({ all: false, pins: ['system', 'kanban'], folded: ['work'] }).short), ['kanban', 'system']);
  const { short, groups } = panelRows({ all: true, pins: ['inbox'], folded: ['setup'] });
  assert.equal(short, undefined);
  assert.deepEqual(groups.map((group) => [group.id, ids(group.items), group.folded]), [['work', WORK, false], ['setup', SETUP, true]]);
});

test('badges: the strongest one counts, and one that says nothing is none', () => {
  const badge = (tone, count = null) => ({ tone, count, dot: count === null, label: '' });
  assert.equal(strongestTone([]), '');
  assert.equal(strongestTone([undefined, { tone: 'danger', count: 0, dot: false }]), '');
  assert.equal(strongestTone([badge('neutral', 2)]), 'accent');
  assert.equal(strongestTone([badge('accent'), badge('warn', 1), badge('neutral')]), 'warn');
  assert.equal(strongestTone([badge('warn', 1), badge('danger'), badge('accent')]), 'danger');
});

test('dots: a question of Hermes comes first, then the pages, then a reply; the open section has none', () => {
  const badges = (entries) => new Map(Object.entries(entries));
  const marks = (state) => { const { hermes, chat, code } = sectionMarks(state); return [hermes, chat, code]; };
  const danger = { tone: 'danger', count: null, dot: true };
  assert.deepEqual(marks({ page: 'chat' }), ['', '', '']);
  // From another section
  assert.deepEqual(marks({ page: 'code', waiting: true, busy: true, badges: badges({ system: danger }) }), ['warn', '', '']);
  assert.deepEqual(marks({ page: 'code', busy: true, badges: badges({ system: danger }) }), ['danger', '', '']);
  assert.deepEqual(marks({ page: 'code', busy: true, badges: badges({ inbox: { tone: 'neutral', count: 2 } }) }), ['accent', '', '']);
  assert.deepEqual(marks({ page: 'local-chat', busy: true }), ['busy', '', '']);
  assert.deepEqual(marks({ page: 'inbox', badges: badges({ code: { tone: 'accent', count: 1 }, 'local-chat': { tone: 'accent', dot: true } }) }), ['', 'accent', 'warn']);
  assert.deepEqual(marks({ page: 'inbox', badges: badges({ code: { tone: 'accent', dot: true } }) }), ['', '', 'accent']);
  // Without Hermes since the start its absence is no alarm
  assert.deepEqual(marks({ page: 'code', there: false, badges: badges({ system: danger }) }), ['', '', '']);
  // In the open section the rows below say it, except that the conversation waits behind one of the pages
  const all = { waiting: true, busy: true, badges: badges({ system: danger, code: { count: 1 }, 'local-chat': { dot: true } }) };
  assert.deepEqual(marks({ ...all, page: 'chat' }), ['', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'chat', elsewhere: true }), ['warn', 'accent', 'warn'], 'the question is one of another conversation');
  assert.deepEqual(marks({ ...all, page: 'inbox' }), ['warn', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'inbox', waiting: false }), ['', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'code' }), ['warn', 'accent', '']);
  // Without the panel nothing else says it
  assert.deepEqual(marks({ ...all, page: 'code', panel: false }), ['warn', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'inbox', waiting: false, panel: false }), ['danger', 'accent', 'warn']);
  assert.deepEqual(marks({ page: 'chat', busy: true, panel: false }), ['', '', ''], 'the reply runs in front of the eyes');
  // Models lies over a section: the rows of Hermes stay in view, the list of Chat or Code does not
  assert.deepEqual(marks({ ...all, page: 'models', section: 'hermes', waiting: false }), ['', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'models', section: 'hermes' }), ['warn', 'accent', 'warn']);
  assert.deepEqual(marks({ ...all, page: 'models', section: 'code' }), ['warn', 'accent', 'warn']);
});

test('names: the sections and pages have the words of the plan, and nothing is left of More', async () => {
  const { nav, shell } = await import(new URL('studio/strings.mjs', WEB).href);
  assert.deepEqual(['chat', 'local-chat', 'code', 'agents', 'pages'].map((id) => nav[id]), ['Agents', 'Chat', 'Code', 'Team', 'All pages']);
  for (const item of NAV_ITEMS) assert.equal(nav[item.id], item.title);
  for (const text of Object.values({ ...nav, ...shell }).flatMap((value) => (typeof value === 'string' ? [value] : Object.values(value)))) assert.doesNotMatch(text, /\bMore\b|\bAsk\b/);
});

// ---------- the panel in WebKit ----------
/**
 * Clears the page of the demo and builds Capiz's window in it: the markup of sidepanel.html, then the modules in the order
 * of boot.mjs. The double slash in their address makes them new ones, which find the stand-ins below.
 * `stored` is what chrome.storage has, `setup` what the app says about the models, `startup` and `setupOpen` are the startup screen and the first-run setup.
 */
const STAGE = String.raw`
const root = document.documentElement;
const stage = async ({ theme = 'studio', mode = 'dark', zoom = 1, width = 288, stored = {}, agents = 2, chats = 14, setup = null, startup = false, setupOpen = false } = {}) => {
  const page = new DOMParser().parseFromString(await (await fetch('/web/sidepanel.html')).text(), 'text/html');
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  document.head.querySelectorAll('link, style').forEach((node) => node.remove());
  root.classList.add('hs-native', 'hs-macos');
  root.style.setProperty('--hs-titlebar-height', '52px');
  root.style.setProperty('--hermes-text-zoom', String(zoom));
  Object.assign(root.dataset, { hermesTheme: theme, hermesMode: mode, hermesEffectiveMode: mode });
  const links = [...page.querySelectorAll('link[rel="stylesheet"]')].map((link) => '/web/' + link.getAttribute('href'));
  await Promise.all(links.map((href) => new Promise((done) => {
    const link = document.createElement('link');
    Object.assign(link, { rel: 'stylesheet', href, onload: done, onerror: done });
    document.head.append(link);
  })));
  document.body.replaceChildren(page.querySelector('main.shell'));
  document.body.className = startup ? 'startup-active' : '';
  document.querySelector('#startupScreen').hidden = !startup;
  document.querySelector('#onboardingFlow').hidden = !setupOpen;
  document.querySelector('.app-scroll').id ||= 'appScroll';

  // The native side: it keeps what it is told.
  const told = [];
  const menus = [];
  globalThis.HSNative = { call: async (op, args) => {
    told.push([op, args]);
    if (op === 'menu.popup') { menus.push(args.items.map((item) => item.title ?? (item.separator ? '-' : ''))); return stand.choose; }
    if (op === 'setup.get' && setup) return structuredClone(setup);
    if (/^(chat|code)\./.test(op)) throw new Error('nobody_there'); // the engines of Chat and Code
    return op.startsWith('extras.') ? null : {};
  } };
  const kept = { 'hs.layout.sidebarWidth': width, ...stored };
  const listeners = new Set();
  globalThis.chrome = { storage: { local: {
    get: async (keys) => Object.fromEntries([].concat(keys ?? Object.keys(kept)).filter((key) => key in kept).map((key) => [key, structuredClone(kept[key])])),
    set: async (items) => { if (stand.full) throw new Error('The disk is full'); Object.assign(kept, structuredClone(items)); },
    remove: async (keys) => { for (const key of [].concat(keys)) delete kept[key]; },
  }, onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) } } };
  localStorage.clear();
  const handlers = new Map();
  const commands = [];
  globalThis.Capiz = {
    boot: {}, gateway: { listener: '', profiles: [], version: '', activeProfile: '' },
    on: (name, fn) => { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); return () => handlers.get(name).delete(fn); },
    command: (name, payload = {}) => { commands.push(name); for (const fn of handlers.get(name) ?? []) fn(payload); return handlers.has(name); },
  };
  // The chat core.
  const names = ['Bumble', 'Desk', 'Researcher of long and winding questions'].slice(0, agents);
  const team = { agents: names.map((title, i) => ({ id: title.split(' ')[0].toLowerCase(), profile: title.split(' ')[0].toLowerCase(), title, state: { available: true }, directChat: { exists: true } })), rooms: [], agentForNewChats: 'bumble' };
  globalThis.__hsApp = { getTeam: () => team, getState: () => ({ botMode: true, profile: 'bumble', profiles: team.agents.map((agent) => agent.id), sessionTitle: '' }), newChat: () => { commands.push('newChat'); }, closeFloatingPanels() {}, openSettings() {} };
  document.querySelector('#sessionRecentsFooter').hidden = false;
  const list = document.querySelector('#sessionMenuList');
  list.innerHTML = '<div class="session-group-title">Today</div>' + Array.from({ length: chats }, (_, i) =>
    '<div class="session-option-row' + (i ? '' : ' selected') + '" data-session-id="c' + i + '"><button type="button" class="session-option' + (i ? '' : ' selected') + '"><span class="session-option-name">Chat number ' + (i + 1) + '</span><span class="session-option-meta"></span></button><span class="session-actions"></span></div>').join('');

  const stand = { told, menus, kept, commands, team, choose: null, full: false, sections: () => told.filter(([op]) => op === 'window.setSections').map(([, args]) => args) };
  await import('/web//native/layout.mjs');
  const { router } = await import('/web//studio/shell.mjs');
  await import('/web//studio/team/shelf.mjs');
  await import('/web//studio/team/switcher.mjs');
  await (await import('/web//lib/i18n.mjs')).initI18n();
  if (!startup && !setupOpen) dispatchEvent(new CustomEvent('hs:ready', { detail: { connected: true } }));
  for (let i = 0; i < 80 && !document.querySelector('#hsSwitch'); i += 1) await wait(25);
  await drawn();
  return Object.assign(stand, { router });
};
const drawn = async (ms = 60) => { await wait(ms); for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame); };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const seen = (el) => { const box = el?.getBoundingClientRect(); return Boolean(box && box.width && box.height); };
/** The rows and captions from top to bottom, as they are read. */
const rows = () => $$('#hsNav .hs-nav-item, #hsNav .hs-nav-cap').filter(seen).map((el) => el.querySelector('.hs-side-label').textContent);
const switchNow = () => Object.fromEntries($$('#hsSwitch button').map((el) => [el.id.slice(10), [el.getAttribute('aria-pressed') === 'true' ? 'on' : '', el.querySelector('.hs-nav-badge').className.replace('hs-nav-badge', '').trim(), el.title, el.getAttribute('aria-label')]]));
`;

/** Runs `script` in the window of STAGE. What the page can't load over its doubled slash, two pictures, doesn't count. */
async function look(script, size = {}) {
  const { result, noise } = await play('window,bare', `${STAGE}\n${script}`, { width: 1280, height: 820, ...size });
  assert.equal(noise.split('\n').filter((line) => line && !line.startsWith('csp: img-src')).join('\n'), '');
  return result;
}
const full = '{ stored: { "hs.studio.nav.panel": { all: true, pins: ["inbox"], folded: [] } } }';

await build();

// Two at a time: other tests beside these measure how quick something is.
describe('the panel', { skip, concurrency: 2 }, () => {
  test('the switch: three buttons under the name row, one is on, and each section has the lower part for itself', async () => {
    const got = await look(`
      const s = await stage();
      const now = () => ({ on: $$('#hsSwitch button').filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.textContent), section: root.dataset.hsSection, page: s.router.current().page,
        hermes: ['#hsNav', '#hsShelfSlot', '.hs-side-new-wrap', '#sessionMenu'].map((q) => seen($(q))), settings: seen($('#hsSettingsButton')), quiet: seen($('.hs-side-quiet')) ? $('.hs-side-quiet').textContent : '' });
      const out = { group: [$('#hsSwitch').getAttribute('role'), $('#hsSwitch').getAttribute('aria-label')], names: $$('#hsSwitch button').map((el) => el.textContent), above: $('#hsSwitch').previousElementSibling.className, start: now() };
      await demoClick($('#hsSection-code')); await drawn(300); out.code = now();
      await demoClick($('#hsSection-chat')); await drawn(600); out.chat = now(); out.top = $('#hsPageTopSlot').textContent;
      await demoClick($('#hsSection-hermes')); await drawn(300); out.back = now();
      return out;`);
    assert.deepEqual(got.group, ['group', 'Section']);
    assert.deepEqual(got.names, ['Agents', 'Chat', 'Code']);
    assert.match(got.above, /hs-sidebar-brand/);
    const hermes = { on: ['Agents'], section: 'hermes', page: 'chat', hermes: [true, true, true, true], settings: true, quiet: '' };
    const none = [false, false, false, false];
    assert.deepEqual(got.start, hermes);
    // The Code page can't start here (nothing answers for Oh-My-Pi), so its part of the sidebar never comes.
    assert.deepEqual(got.code, { on: ['Code'], section: 'code', page: 'code', hermes: none, settings: true, quiet: 'Your projects appear here.' });
    assert.deepEqual(got.chat, { on: ['Chat'], section: 'chat', page: 'local-chat', hermes: none, settings: true, quiet: '' });
    assert.match(got.top, /New chat⌘N/);
    assert.deepEqual(got.back, hermes);
  });

  test('a section opens as it was left; the label that is on leads to the conversation', async () => {
    const got = await look(`
      const s = await stage();
      const page = () => s.router.current().page;
      const out = [];
      await s.router.go('system');
      for (const id of ['code', 'hermes', 'chat', 'hermes', 'hermes', 'code', 'hermes']) { $('#hsSection-' + id).click(); await drawn(250); out.push(page()); }
      return out;`);
    assert.deepEqual(got, ['code', 'system', 'local-chat', 'system', 'chat', 'code', 'chat']);
  });

  test('keys and commands: ⌘1 to ⌘9, open-section, and New of the open section', async () => {
    const got = await look(`
      const s = await stage();
      const page = () => s.router.current().page;
      const out = { keys: [] };
      await s.router.go('library');
      for (const key of ['3', '1', '1', '2', '4', '5', '6', '7', '8', '9']) { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true })); await drawn(200); out.keys.push(page()); }
      Capiz.command('open-section', { section: 'code' }); await drawn(200); out.code = page();
      Capiz.command('open-section', { section: 'hermes' }); await drawn(200); out.last = page();
      Capiz.command('open-section', { section: 'elsewhere' }); await drawn(200); out.unknown = page();
      const at = s.commands.length;
      Capiz.command('new-in-section'); await drawn(200); out.hermes = s.commands.slice(at);
      await s.router.go('local-chat'); await drawn(400);
      let clicks = 0; $('#hsPageTopSlot .hs-side-new').addEventListener('click', () => { clicks += 1; });
      const before = s.commands.length;
      Capiz.command('new-in-section'); await drawn(100); out.chat = [clicks, s.commands.slice(before)];
      return out;`);
    assert.deepEqual(got.keys, ['code', 'library', 'chat', 'local-chat', 'inbox', 'routines', 'agents', 'kanban', 'library', 'pages']);
    assert.deepEqual([got.code, got.last, got.unknown], ['code', 'pages', 'pages']);
    assert.deepEqual(got.hermes, ['new-in-section', 'new-chat']);
    assert.deepEqual(got.chat, [1, ['new-in-section']]);
  });

  test('Chat on your phone at the foot: only in Chat, above Models, and it asks the Mac for its window and nothing else', async () => {
    const got = await look(`
      const s = await stage({ width: 220 });
      const row = $('#hsPhoneButton'), label = row.querySelector('.hs-side-label');
      const out = { next: row.nextElementSibling.id, text: label.textContent, says: row.getAttribute('aria-haspopup'), seen: [] };
      for (const page of ['chat', 'local-chat', 'models', 'code', 'inbox', 'local-chat']) { await s.router.go(page); await drawn(200); out.seen.push(seen(row)); }
      out.fits = label.scrollWidth <= label.clientWidth;
      const box = row.getBoundingClientRect(), below = $('#hsModelsButton').getBoundingClientRect();
      out.even = [box.left === below.left, box.height === below.height, box.bottom <= below.top];
      s.told.length = 0;
      await demoClick(row); await drawn(100);
      return { ...out, told: s.told.filter(([op]) => op.startsWith('phone')), page: root.dataset.hsSection };`);
    assert.deepEqual([got.next, got.text, got.says], ['hsModelsButton', 'Chat on your phone', 'dialog']);
    assert.deepEqual(got.seen, [false, true, true, false, false, true]);
    assert.deepEqual([got.fits, got.even], [true, [true, true, true]]);
    assert.deepEqual([got.told, got.page], [[['phone.show', null]], 'chat']);
  });

  test('Models at the foot: in every section, above Settings, with what answers on this Mac or how far a download is', async () => {
    const got = await look(`
      const STATES = ${JSON.stringify(STATES)};
      const s = await stage({ setup: STATES.ready });
      const row = $('#hsModelsButton');
      const now = () => { const bar = $('.hs-foot-bar'); return [$('.hs-foot-text').textContent, $('.hs-foot-line').classList.contains('is-warn') ? 'dot' : '', seen(bar) ? Math.round(getComputedStyle(bar, '::before').width.replace('px', '') / bar.clientWidth * 100) : null, row.title, row.getAttribute('aria-label')]; };
      const out = { place: [row.parentElement.className, row.nextElementSibling.id, row.querySelector('.hs-side-label').textContent, row.querySelectorAll(':scope > [aria-hidden="true"]').length], seen: [], states: {} };
      for (const page of ['chat', 'local-chat', 'code', 'inbox']) { await s.router.go(page); await drawn(200); out.seen.push(seen(row) && row.getBoundingClientRect().bottom <= $('#hsSettingsButton').getBoundingClientRect().top); }
      for (const name of ['ready', 'nothing', 'model', 'stopped', 'no-space', 'broken', 'app']) { Capiz.command('setup-changed', { state: STATES[name] }); await drawn(); out.states[name] = now(); }
      Capiz.command('setup-changed', { state: null }); await drawn(); out.states.unknown = now();
      // A long name is cut, the label is not.
      const long = structuredClone(STATES.ready); long.models.find((model) => model.id === long.uses.chat).name = 'A model with a name that is much too long for this row'; Capiz.command('setup-changed', { state: long }); await drawn();
      const [label, text] = [row.querySelector('.hs-side-label'), $('.hs-foot-text')]; out.long = [label.scrollWidth <= label.clientWidth, text.scrollWidth > text.clientWidth, row.scrollWidth <= row.clientWidth];
      return out;`);
    assert.deepEqual(got.place, ['hs-sidebar-foot', 'hsSettingsButton', 'Models', 3]);
    assert.deepEqual(got.seen, [true, true, true, true]);
    assert.deepEqual(got.long, [true, true, true]);
    const { states } = got;
    assert.deepEqual(states.ready, ['Gemma 4 E4B', '', null, 'Gemma 4 E4B', 'Models, Gemma 4 E4B']);
    assert.match(states.model[0], /\d %|\d%/);
    assert.ok(states.model[2] > 0 && states.model[2] < 100, states.model.join());
    assert.doesNotMatch(states.model.slice(3).join(), /\d/, 'VoiceOver is not told every per cent');
    assert.deepEqual(Object.entries(states).filter(([, now]) => now[1]).map(([name]) => name), ['stopped', 'no-space', 'broken'], 'the dot is for what waits for somebody');
    assert.deepEqual(Object.entries(states).filter(([, now]) => now[2] !== null).map(([name]) => name), ['model'], 'the bar is there while something is loaded');
    for (const [name, [text, , , title, spoken]] of Object.entries(states)) assert.equal(spoken ?? 'Models', title ? `Models, ${title}` : 'Models', `${name}: ${text}`);
  });

  test('Models lies over the section it was opened from: that one stays on, keeps its place and its New, and the start page stays', async () => {
    const got = await look(`
      const s = await stage({ setup: ${JSON.stringify(STATES.ready)} });
      const page = () => s.router.current().page;
      const now = () => [page(), root.dataset.hsSection, $$('#hsSwitch button').filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.textContent).join(), $('#hsModelsButton').getAttribute('aria-current'), seen($('#hsNav')), seen($('.hs-side-quiet'))];
      const models = async () => { await demoClick($('#hsModelsButton')); await drawn(300); };
      const out = {};
      const start = () => JSON.stringify(Object.entries(s.kept).filter(([key]) => /start/i.test(key)));
      await s.router.go('library'); await drawn(300); const before = start();
      await models(); out.hermes = now(); out.start = start() === before;
      $('#hsSection-code').click(); await drawn(300); $('#hsSection-hermes').click(); await drawn(300); out.last = page();
      await models(); $('#hsSection-hermes').click(); await drawn(300); out.again = page();
      $('#hsSection-chat').click(); await drawn(500); await models(); out.chat = now(); out.told = s.sections().at(-1).section;
      $('#hsSection-chat').click(); await drawn(400); out.back = now();
      await models(); let clicks = 0; document.addEventListener('click', (event) => { if (event.target.closest?.('.hs-side-new') && event.target.closest('#hsPageTopSlot')) clicks += 1; }, true);
      const at = s.commands.length; Capiz.command('new-in-section'); await drawn(500); out.fresh = [page(), clicks, s.commands.slice(at)];
      $('#hsSection-code').click(); await drawn(300); await models(); out.code = now();
      return out;`);
    assert.deepEqual(got.hermes, ['models', 'hermes', 'Agents', 'page', true, false]);
    assert.equal(got.start, true, 'Capiz does not start with Models');
    assert.deepEqual([got.last, got.again], ['library', 'chat'], 'Agents opens where it was left, and once more leads to the conversation');
    assert.deepEqual([got.chat, got.told], [['models', 'chat', 'Chat', 'page', false, false], 'chat']);
    assert.deepEqual(got.back, ['local-chat', 'chat', 'Chat', null, false, false]);
    assert.deepEqual(got.fresh, ['local-chat', 1, ['new-in-section']]);
    assert.deepEqual(got.code, ['models', 'code', 'Code', 'page', false, false]);
  });

  test('Models closes the drawer of a narrow window', async () => {
    const got = await look(`
      const s = await stage();
      Capiz.command('toggle-sidebar'); await drawn(400); const open = __hsLayout.state().drawerOpen;
      await demoClick($('#hsModelsButton')); await drawn(500);
      return [open, __hsLayout.state().drawerOpen, s.router.current().page];`, { width: 700, height: 640 });
    assert.deepEqual(got, [true, false, 'models']);
  });

  test('rows: the pins and All pages, all of them in two groups, folded, reset; what is stored stays, and a full disk changes nothing', async () => {
    const got = await look(`
      const s = await stage();
      const menu = async (row, choose) => { s.choose = choose; $(row).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })); await drawn(150); return s.menus.at(-1); };
      const kept = () => s.kept['hs.studio.nav.panel'];
      const out = { start: rows(), old: Object.keys(s.kept).filter((key) => key.startsWith('hs.studio.nav')) };
      out.menuPin = await menu('#hsNav-routines', 'remove'); out.removed = rows(); out.keptPins = kept();
      out.menuLast = await menu('#hsNav-pages', 'all'); out.all = rows(); out.glow = $$('#hsNav .is-new').map((el) => el.dataset.page); out.keptAll = kept();
      out.shelf = $('.hs-team-shelf').classList.contains('is-compact');
      $('#hsNavCap-setup').focus(); $('#hsNavCap-setup').click(); await drawn(100);
      out.folded = rows(); out.caps = $$('.hs-nav-cap').map((el) => [el.tagName, el.getAttribute('aria-expanded'), document.getElementById(el.getAttribute('aria-controls')).getAttribute('aria-labelledby') === el.id]); out.focus = document.activeElement.id; out.keptFolded = kept();
      s.full = true; $('#hsNavCap-work').click(); await drawn(100); out.full = [rows(), kept()]; s.full = false;
      out.menuAll = await menu('#hsNavCap-work', 'short'); out.short = rows();
      await menu('#hsNav-pages', 'reset'); out.reset = rows(); out.keptReset = kept();
      return out;`);
    const pins = ['Inbox', 'Routines', 'Team', 'All pages'];
    const work = ['Work', 'Inbox', 'Routines', 'Team', 'Kanban', 'Library'];
    assert.deepEqual(got.start, pins);
    assert.deepEqual(got.old, [], 'looking at the panel stores nothing');
    assert.deepEqual(got.menuPin, ['Remove from sidebar', 'Show all pages', '-', 'Reset sidebar']);
    assert.deepEqual(got.removed, ['Inbox', 'Team', 'All pages']);
    assert.deepEqual(got.keptPins, { all: false, pins: ['inbox', 'agents'], folded: [] });
    assert.deepEqual(got.menuLast, ['Show all pages', '-', 'Reset sidebar'], 'All pages can’t be removed');
    assert.deepEqual(got.all, [...work, 'Set up', 'Connections', 'Skills', 'Tools', 'Memory', 'Hermes Market', 'Models for Hermes', 'System', 'All pages']);
    assert.deepEqual(got.glow, ['routines', 'kanban', 'library', ...SETUP]);
    assert.deepEqual(got.keptAll, { all: true, pins: ['inbox', 'agents'], folded: [] });
    assert.equal(got.shelf, true, 'beside the full list the direct chats take one line');
    assert.deepEqual(got.folded, [...work, 'Set up', 'All pages']);
    assert.deepEqual(got.caps, [['BUTTON', 'true', true], ['BUTTON', 'false', true]]);
    assert.equal(got.focus, 'hsNavCap-setup');
    assert.deepEqual(got.keptFolded, { all: true, pins: ['inbox', 'agents'], folded: ['setup'] });
    assert.deepEqual(got.full, [got.folded, got.keptFolded]);
    assert.deepEqual(got.menuAll, ['Show the short list', '-', 'Reset sidebar']);
    assert.deepEqual(got.short, ['Inbox', 'Team', 'All pages']);
    assert.deepEqual([got.reset, got.keptReset], [pins, defaultPanel()]);
  });

  test('a page without a row: All pages or the folded caption names it and has its badge, seen and heard', async () => {
    const got = await look(`
      const s = await stage();
      const one = (q) => { const el = $(q); return { current: el.getAttribute('aria-current') ?? '', holds: el.classList.contains('is-current-holder'), inside: el.querySelector('.hs-nav-inside')?.textContent ?? '', mark: el.querySelector('.hs-nav-badge').className.replace('hs-nav-badge', '').trim(), tip: el.title, name: el.getAttribute('aria-label') ?? el.querySelector('.hs-side-label').textContent }; };
      const out = { quiet: one('#hsNav-pages') };
      __hsStudio.setBadge('connections', { count: 1, tone: 'warn', label: '1 person asks to write' });
      __hsStudio.setBadge('market', { count: 2, tone: 'neutral', label: '2 updates' });
      __hsStudio.setBadge('inbox', { count: 3, tone: 'accent', label: '3 new results' });
      out.badges = one('#hsNav-pages');
      __hsStudio.setBadge('system', { dot: true, tone: 'danger', label: 'Hermes isn’t running' });
      await s.router.go('skills'); await drawn(200);
      out.open = one('#hsNav-pages');
      out.places = Object.fromEntries((__hsStudio.pages()).map((page) => [page.id, page.place]));
      out.layout = __hsStudio.navLayout();
      s.choose = 'all'; $('#hsNav-pages').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await drawn(100);
      out.shown = [one('#hsNav-pages'), one('#hsNavCap-setup'), one('#hsNav-skills')];
      $('#hsNavCap-setup').click(); await drawn(100);
      out.folded = [one('#hsNav-pages'), one('#hsNavCap-setup')];
      await s.router.go('pages'); await drawn(100);
      out.pages = [one('#hsNav-pages'), one('#hsNavCap-setup').holds];
      return out;`, { height: 1000 }); // high enough for every row
    const row = (over = {}) => ({ current: '', holds: false, inside: '', mark: '', tip: '', name: 'All pages', ...over });
    const news = 'Connections: 1 person asks to write; Hermes Market: 2 updates';
    assert.deepEqual(got.quiet, row());
    assert.deepEqual(got.badges, row({ mark: 'is-dot is-warn', tip: news, name: `All pages, ${news}` }));
    const more = `${news}; System: Hermes isn’t running`;
    assert.deepEqual(got.open, row({ holds: true, inside: 'Skills', mark: 'is-dot is-danger', tip: more, name: `All pages, Skills is open, ${more}` }));
    assert.deepEqual([got.places.inbox, got.places.pages, got.places.system, got.places.chat], ['list', 'list', 'more', 'more']);
    assert.deepEqual(got.layout, { panel: defaultPanel(), rows: ['inbox', 'routines', 'agents', 'pages'] });
    assert.deepEqual(got.shown[0], row());
    assert.deepEqual(got.shown[1], row({ name: 'Set up' }));
    assert.equal(got.shown[2].current, 'page');
    assert.deepEqual(got.folded, [row(), row({ holds: true, inside: 'Skills', mark: 'is-dot is-danger', tip: more, name: `Set up, Skills is open, ${more}` })]);
    assert.deepEqual(got.pages, [row({ current: 'page' }), false]);
  });

  test('a row that is scrolled out of view: All pages has its badge until the row is there again', async () => {
    const got = await look(`
      const s = await stage({ stored: { 'hs.studio.nav.panel': { all: true, pins: [], folded: [] } } });
      const mark = () => { const el = $('#hsNav-pages'); return [el.querySelector('.hs-nav-badge').className.replace('hs-nav-badge', '').trim(), el.title, el.classList.contains('is-current-holder')]; };
      __hsStudio.setBadge('system', { dot: true, tone: 'danger', label: 'Needs attention' }); __hsStudio.setBadge('inbox', { count: 3, tone: 'accent', label: '3 new' }); await drawn(100);
      const rowsBox = $('.hs-nav-scroll'); const out = { scrolls: rowsBox.scrollHeight > rowsBox.clientHeight, top: mark() };
      rowsBox.scrollTop = 9999; await drawn(150); out.end = mark();
      rowsBox.scrollTop = 0; await drawn(150); out.again = mark();
      $('#hsNav-system').focus(); await drawn(150); const row = $('#hsNav-system').getBoundingClientRect(); out.clear = Math.round(rowsBox.getBoundingClientRect().bottom - row.bottom) >= 4;
      return out;`);
    assert.equal(got.scrolls, true);
    assert.deepEqual(got.top, ['is-dot is-danger', 'System: Needs attention', false]);
    assert.deepEqual(got.end, ['is-dot is-accent', 'Inbox: 3 new', false]);
    assert.deepEqual(got.again, got.top);
    assert.equal(got.clear, true, 'a row with the focus is not in the faded edge');
  });

  test('dots on the switch say what waits, also to VoiceOver', async () => {
    const got = await look(`
      const s = await stage();
      __hsStudio.setBadge('code', { count: 2, tone: 'accent', label: '2 questions wait for you' });
      __hsStudio.setBadge('system', { dot: true, tone: 'danger', label: 'Hermes isn’t running' });
      const out = { hermes: switchNow() };
      await s.router.go('code'); await drawn(100); out.code = switchNow();
      dispatchEvent(new CustomEvent('hs:prompt-pending', { detail: { total: 1, sessionId: 'c1', title: 'Plans' } })); await drawn(); out.asks = switchNow().hermes;
      await s.router.go('inbox'); await drawn(100); out.page = switchNow().hermes;
      await s.router.go('chat'); await drawn(100); out.chat = switchNow().hermes;
      // Chat core gives no session id when the question is one of a conversation that is not open.
      dispatchEvent(new CustomEvent('hs:prompt-pending', { detail: { total: 1, sessionId: '', title: '' } })); await drawn(); out.elsewhere = switchNow().hermes;
      dispatchEvent(new CustomEvent('hs:prompt-pending', { detail: { total: 0 } })); __hsStudio.setBadge('system', null);
      await s.router.go('code'); dispatchEvent(new CustomEvent('hs:run-state', { detail: { busy: true } })); await drawn(100); out.busy = switchNow().hermes;
      return out;`);
    assert.deepEqual(got.hermes, { hermes: ['on', '', '', null], chat: ['', '', '', null], code: ['', 'is-dot is-warn', '2 questions wait for you', 'Code, 2 questions wait for you'] });
    // Hermes has not answered since the start here, so nobody is warned that it is missing.
    assert.deepEqual(got.code, { hermes: ['', '', '', null], chat: ['', '', '', null], code: ['on', '', '', null] });
    assert.equal(got.asks[1], 'is-dot is-warn');
    assert.match(got.asks[3], /^Agents, .*Hermes.*answer/);
    assert.deepEqual([got.page[0], got.page[1]], ['on', 'is-dot is-warn']);
    assert.deepEqual(got.chat, ['on', '', '', null]);
    assert.deepEqual([got.elsewhere[1], got.elsewhere[3]], ['is-dot is-warn', got.asks[3]]);
    assert.equal(got.busy[1], 'is-ring');
    assert.notEqual(got.busy[2], '');
  });

  test('the title bar hears of the switch when something changes, not before the window is there, and shows it while the sidebar is hidden', async () => {
    const [wide, narrow, startup, setup] = [
      await look(`
        const s = await stage();
        const out = { start: s.sections() };
        __hsStudio.setBadge('code', { count: 1, tone: 'accent', label: '1 question' });
        __hsStudio.setBadge('code', { count: 1, tone: 'accent', label: '1 question' });
        dispatchEvent(new CustomEvent('hs:run-state', { detail: { busy: true } }));
        await drawn(); out.badge = s.sections().slice(1);
        Capiz.command('toggle-sidebar'); await drawn(400); out.hidden = [__hsLayout.state().sidebarVisible, s.sections().slice(2)];
        Capiz.command('toggle-sidebar'); await drawn(400); out.shown = s.sections().slice(3);
        document.body.classList.add('startup-active'); await drawn(); out.again = s.sections().slice(4).map((told) => told.show);
        return out;`),
      await look(`
        const s = await stage();
        const out = { start: s.sections().at(-1).show };
        Capiz.command('toggle-sidebar'); await drawn(400); out.open = [__hsLayout.state().drawerOpen, s.sections().at(-1).show];
        $('#hsSection-chat').click(); await drawn(500); out.picked = [__hsLayout.state().drawerOpen, s.sections().at(-1).show, s.sections().at(-1).section];
        return out;`, { width: 700, height: 640 }),
      await look(`
        const s = await stage({ startup: true });
        const out = { before: s.sections() };
        document.body.classList.remove('startup-active'); $('#startupScreen').hidden = true; dispatchEvent(new CustomEvent('hs:ready', { detail: { connected: true } })); await drawn(); out.after = s.sections().length;
        return out;`),
      await look(`
        const s = await stage({ setupOpen: true });
        const out = { before: s.sections() };
        $('#onboardingFlow').hidden = true; await drawn(); out.after = s.sections().length;
        return out;`),
    ];
    const quiet = { hermes: '', chat: '', code: '' };
    assert.deepEqual(wide.start, [{ show: false, section: 'hermes', marks: quiet, tips: quiet }]);
    const asked = { show: false, section: 'hermes', marks: { ...quiet, code: 'warn' }, tips: { ...quiet, code: '1 question' } };
    assert.deepEqual(wide.badge, [asked], 'told once, and nothing about a reply that runs in front of the eyes');
    assert.deepEqual(wide.hidden, [false, [{ ...asked, show: true }]]);
    assert.deepEqual(wide.shown, [asked]);
    assert.ok(wide.again.every((show) => !show));
    assert.deepEqual(narrow, { start: true, open: [true, false], picked: [false, true, 'chat'] });
    assert.deepEqual(startup, { before: [], after: 1 });
    assert.deepEqual(setup, { before: [], after: 1 });
  });

  test('New chat says whose chat it starts, as soon as there are two agents and it is sure', async () => {
    const [two, one] = [
      await look(`
        const s = await stage({ agents: 3 });
        const label = $('#hsNewChatButton .hs-side-label');
        const now = async () => { dispatchEvent(new CustomEvent('hs:team-changed')); await drawn(100); return [label.textContent, $('#hsNewChatButton').title, label.dataset.i18n ?? '']; };
        const out = { start: await now() };
        s.team.agentForNewChats = 'researcher'; out.long = await now(); out.cut = [label.scrollWidth > label.clientWidth, getComputedStyle(label).textOverflow, seen($('#hsNewChatButton .hs-kbd')), $('#hsNewChatMore').getBoundingClientRect().right <= $('#hsSidebar').getBoundingClientRect().right];
        s.team.agentForNewChats = ''; out.unsure = await now();
        return out;`),
      await look('await stage({ agents: 1 }); return $("#hsNewChatButton .hs-side-label").textContent;'),
    ];
    assert.deepEqual(two.start, ['New chat with Bumble', 'New chat with Bumble', '']);
    assert.equal(two.long[0], 'New chat with Researcher of long and winding questions');
    assert.deepEqual(two.cut, [true, 'ellipsis', true, true]);
    assert.deepEqual(two.unsure, ['New chat', '', 'ui.new.chat']);
    assert.equal(one, 'New chat');
  });

  test('heights: the chats keep 120 px and three rows of them, whatever is above; Models, Settings and All pages stay in view', async () => {
    const measure = (setup) => `
      const s = await stage(${setup});
      const box = (q) => $(q).getBoundingClientRect();
      $('#hsArchivedButton').hidden = false;                // as with a Hermes on this Mac: it shares the row with Refresh
      await drawn(100);
      const list = box('#hsChatsScroll');
      await s.router.go('system'); await drawn(200);
      const row = $('#hsNav [aria-current], #hsNav .is-current-holder');
      const [marked, part] = [row.getBoundingClientRect(), box(row.id === 'hsNav-pages' ? '#hsNav' : '.hs-nav-scroll')];
      return { list: Math.round(list.height), chats: $$('.session-option-row').filter((el) => el.getBoundingClientRect().bottom <= list.bottom).length, settings: box('#hsSettingsButton').bottom <= innerHeight && seen($('#hsModelsButton')) && box('#hsModelsButton').bottom <= box('#hsSettingsButton').top, pages: seen($('#hsNav-pages')) && box('#hsNav-pages').bottom <= box('#hsNav').bottom + 1,
        marked: marked.top >= part.top - 1 && marked.bottom <= part.bottom + 1, cut: $$('#hsSwitch .hs-switch-label').some((el) => el.getBoundingClientRect().width > el.parentElement.clientWidth) };`;
    const zoomed = (more) => `{ ${more}, ${full.slice(1)}`;
    const cases = [
      [full, {}, 3], [full, { height: 640 }, 3], [full, { width: 1000, height: 520 }, 3], ['{}', { width: 1000, height: 520 }, 3], ['{ zoom: 0.75 }', {}, 3],
      [zoomed('zoom: 2'), {}, 2], [zoomed('zoom: 2, width: 232'), { height: 640 }, 2],
    ];
    for (const [setup, size, chats] of cases) {
      const got = await look(measure(setup), size);
      const at = `${setup} ${JSON.stringify(size)}: ${JSON.stringify(got)}`;
      assert.ok(got.list >= 120 && got.chats >= chats, at);
      assert.deepEqual([got.settings, got.pages, got.marked, got.cut], [true, true, true, false], at);
    }
  });

  test('every theme: the labels, the captions and the rows reach 4.5 : 1, the dots 3 : 1, in Agents and while their part is hidden', async () => {
    const themes = [...new Set(readFileSync(new URL('sidepanel-themes.css', WEB), 'utf8').match(/(?<=data-hermes-theme=")[a-z-]+(?=")/g))];
    assert.ok(themes.length >= 13);
    const low = await look(`
      const s = await stage({ setup: ${JSON.stringify(STATES.ready)}, stored: { 'hs.studio.nav.panel': { all: true, pins: [], folded: ['setup'] } } });
      const { over, contrast } = await import('/web/studio/contrast.mjs');
      const { themeCssVariables } = await import('/web/lib/custom-themes.mjs');
      const still = document.createElement('style'); still.textContent = '* { transition: none !important; animation: none !important; }'; document.head.append(still);
      const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const colour = (el, name) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = getComputedStyle(el).getPropertyValue(name).trim(); pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
      const own = (more) => themeCssVariables({ canvas: '#f7f4ee', paper: '#ffffff', ink: '#1e2430', muted: '#5b6272', primary: '#24527a', primaryDeep: '#12304a', onPrimary: '#ffffff', accent: '#b4531f', onAccent: '#ffffff', line: '#d8d2c6', input: '#ffffff', danger: '#b3261e', onDanger: '#ffffff', shellForeground: '#eef3f8', ...more });
      const looks = [...${JSON.stringify(themes)}.map((name) => [name, {}]), ['custom:dark-side', own({})], ['custom:light-side', own({ primaryDeep: '#efe9dc', shellForeground: '#2b2f38' })], ['custom:middle', own({ primaryDeep: '#5a6b7c', shellForeground: '#ffffff' })]];
      const low = [];
      const plans = new Map();
      for (const page of ['chat', 'code']) {
        await s.router.go(page); await drawn(200);
        for (const [name, inline] of looks) for (const mode of ['dark', 'light']) {
          Object.assign(root.dataset, { hermesTheme: name, hermesMode: mode, hermesEffectiveMode: mode });
          for (const key of Object.keys(own({}))) if (inline[key]) root.style.setProperty(key, inline[key]); else root.style.removeProperty(key);
          __hsStudio.contrast({ run: true });
          const side = over(colour(root, '--hermes-app-bg'), [0, 0, 0, 1]);
          const track = over(colour($('#hsSwitch'), 'background-color'), side);
          const thumb = over(colour($('.hs-switch-thumb'), 'background-color'), track);
          const text = (el, back) => { const ratio = contrast(over(colour(el, 'color'), back), back); if (!(ratio >= 4.5)) low.push([page, name, mode, el.textContent, ratio.toFixed(2)].join(' ')); };
          for (const el of $$('#hsSwitch button')) text(el, el.getAttribute('aria-pressed') === 'true' ? thumb : track);
          const dot = (name, backs) => { const seenAs = colour($('#hsSwitch'), '--hs-nav-dot-' + name); for (const back of backs) { const ratio = contrast(over(seenAs, back), back); if (!(ratio >= 3)) low.push([page, name, mode, 'dot', ratio.toFixed(2)].join(' ')); } };
          dot('accent', [side, track]); dot('warn', [side, track, thumb]); dot('danger', [side, track]);
          for (const el of $$('.hs-nav-cap .hs-side-label, #hsNav-routines .hs-side-label, .hs-side-quiet, .hs-foot-text').filter(seen)) text(el, side);
          // What the theme gets while the rows are hidden is what they need when they come back.
          const plan = JSON.stringify(__hsStudio.contrast().nav);
          if (!plans.has(name + mode)) plans.set(name + mode, plan); else if (plans.get(name + mode) !== plan) low.push([page, name, mode, 'has other colours'].join(' '));
        }
      }
      return low;`);
    assert.deepEqual(low, []);
  });
});
