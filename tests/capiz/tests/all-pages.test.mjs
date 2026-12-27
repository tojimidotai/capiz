// The page "All pages" (studio/pages/pages/): the twelve cards, the pins and the switch. The real page with the real kit and
// style sheets runs in an offscreen WebKit view, on the bare page of the Chat demo (tests/chat/web/tool.mjs; without a Mac
// with swiftc these tests are skipped and say so). A small stand-in for the sidebar takes the place of ctx.panel.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as registry from '../../../Capiz/Web/studio/registry.mjs';
import strings from '../../../Capiz/Web/studio/pages/pages/strings.mjs';
import { build, play, skip } from '../../chat/web/tool.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const AUDIT = `const audit = async () => { ${read('../../chat/web/demo/audit.js')} };`;
const PAGES = [
  ['inbox', 'Inbox', 'work'], ['routines', 'Routines', 'work'], ['agents', 'Team', 'work'], ['kanban', 'Kanban', 'work'], ['library', 'Library', 'work'],
  ['connections', 'Connections', 'setup'], ['skills', 'Skills', 'setup'], ['tools', 'Tools', 'setup'], ['memory', 'Memory', 'setup'],
  ['market', 'Hermes Market', 'setup'], ['local-models', 'Models for Hermes', 'setup'], ['system', 'System', 'setup'],
];
// Every page that can have a badge has one: the most that the page ever has to show.
const ALL_BADGES = {
  inbox: { count: 3, tone: 'accent', dot: false, label: '3 new results' },
  routines: { count: 1, tone: 'danger', dot: false, label: '1 routine needs attention' },
  kanban: { count: null, tone: 'danger', dot: true, label: 'A card has a critical problem' },
  connections: { count: 1, tone: 'warn', dot: false, label: '1 person asks to write to Bumble' },
  market: { count: 2, tone: 'neutral', dot: false, label: '2 updates' },
  system: { count: null, tone: 'danger', dot: true, label: 'Hermes needs attention' },
};

const HOST = `
const FOLDER = '/web/studio/pages/pages/';
await new Promise((done, failed) => {
  const link = document.createElement('link');
  Object.assign(link, { rel: 'stylesheet', href: FOLDER + 'pages.css', onload: done, onerror: () => failed(new Error('pages.css')) });
  document.head.append(link);
});
const [{ mount, page }, strings, i18n] = await Promise.all([import(FOLDER + 'index.mjs'), import(FOLDER + 'strings.mjs'), import('/web/studio/i18n.mjs')]);
const { kit } = demo;
const side = { all: false, pins: ['inbox', 'routines', 'agents'], badges: {}, names: {}, refuse: false, listeners: new Set(), asked: [] };
const tell = () => { for (const fn of side.listeners) fn(); };
const change = async (what, apply) => { side.asked.push(what); await wait(5); if (side.refuse) throw new Error('The disk is full'); apply(); tell(); };
const panel = {
  get: () => ({ all: side.all, pins: [...side.pins] }),
  setAll: (on) => change(['all', on], () => { side.all = on; }),
  setPinned: (id, on) => change([id, on], () => { side.pins = PAGES.map(([page]) => page).filter((page) => (page === id ? on : side.pins.includes(page))); }),
  onChange: (fn) => { side.listeners.add(fn); return () => side.listeners.delete(fn); },
  pages: () => PAGES.map(([id, title, group]) => ({ id, title: side.names[id] ?? title, icon: id, group, badge: side.badges[id] ?? null })),
};
const went = [];
const root = document.querySelector('.hs-page');
root.dataset.page = 'pages';
const open = async () => {
  root.replaceChildren();
  const handle = await mount(root, { kit, panel, t: i18n.pageStrings('pages', strings.default), router: { go: (...where) => went.push(where) }, toast: kit.toast });
  handle.show({});
  await handle.ready;
  await drawn();
  return handle;
};
const drawn = async () => { await wait(20); for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame); };
const $ = (selector) => root.querySelector(selector);
const $$ = (selector) => [...root.querySelectorAll(selector)];
const card = (id) => $('.hs-pages-card[data-id="' + id + '"]');
const pin = (id) => card(id).querySelector('.hs-pages-pin');
const says = () => $('.hs-pages-now').textContent;`;

/** Runs `script` on the open page (`handle`); `size` is the room right of the sidebar and below the title bar. */
async function look(script, { size = { width: 992, height: 768 }, badges = {}, flags = '' } = {}) {
  const { result, noise } = await play(`start,bare${flags}`, `const PAGES = ${JSON.stringify(PAGES)};\n${HOST}\nside.badges = ${JSON.stringify(badges)};\nconst handle = await open();\n${script}`, size);
  assert.equal(noise, '', noise.slice(0, 600));
  return result;
}

test('every page of the panel has its line, and no page is named here', () => {
  assert.deepEqual(registry.PANEL_PAGES.map((item) => [item.id, item.group]), PAGES.map(([id, , group]) => [id, group]));
  assert.deepEqual(Object.keys(strings).filter((key) => key.startsWith('line-')).sort(), PAGES.map(([id]) => `line-${id}`).sort());
  assert.doesNotMatch(JSON.stringify(strings), /\u2014/);
});

await build();

describe('the page', { skip, concurrency: 4 }, () => {
  test('two groups with their cards in the order of the panel; a badge says its label, a card without one keeps no room for it', async () => {
    const seen = await look(`
      return { title: $('h1').textContent, heads: $$('h2').map((head) => head.textContent), groups: $$('.hs-pages-group').map((group) => [...group.querySelectorAll('.hs-pages-card')].map((el) => el.dataset.id)),
        names: $$('h3').map((name) => name.textContent), badges: $$('.hs-pages-badge').filter((badge) => badge.getClientRects().length).map((badge) => [badge.closest('.hs-pages-card').dataset.id, badge.firstChild.className, badge.textContent]),
        named: $$('.hs-pages-name').every((name) => name.getAttribute('aria-describedby').split(' ').every((id) => document.getElementById(id))), says: says(), busy: $$('.hs-k-spinner, .hs-k-skel').filter((el) => el.getClientRects().length).length, state: handle.debugState() };`,
    { badges: { inbox: ALL_BADGES.inbox, connections: ALL_BADGES.connections, routines: { count: 0, tone: 'danger', dot: false, label: '' } } });
    assert.equal(seen.title, 'All pages');
    assert.deepEqual(seen.heads, ['Work', 'Set up']);
    assert.deepEqual(seen.groups, ['work', 'setup'].map((group) => PAGES.filter((entry) => entry[2] === group).map(([id]) => id)));
    assert.deepEqual(seen.names, PAGES.map(([, name]) => name));
    assert.deepEqual(seen.badges, [['inbox', 'hs-k-status is-accent', '3 new results'], ['connections', 'hs-k-status is-warn', '1 person asks to write to Bumble']]);
    assert.ok(seen.named);
    assert.equal(seen.says, 'The sidebar shows the 3 pages with a pin. Click a pin to add or remove a page.');
    assert.equal(seen.busy, 0, 'nothing to load');
    assert.deepEqual([seen.state.loaded, seen.state.all, seen.state.pins], [true, false, ['inbox', 'routines', 'agents']]);
  });

  test('the whole card opens its page, a click on the pin does not, and the focus stays on the pin', async () => {
    const seen = await look(`
      await demoClick(card('kanban'));
      await demoClick(card('local-models'));
      const opened = went.splice(0);
      const box = card('kanban').getBoundingClientRect();
      const corners = [[box.left + 8, box.top + 8], [box.right - 8, box.bottom - 8], [box.left + 8, box.bottom - 8]].map((at) => document.elementFromPoint(...at).textContent);
      const before = pin('kanban');
      const label = () => [before.getAttribute('aria-pressed'), before.getAttribute('aria-label'), before.title];
      const labels = [label()];
      await demoClick(before); await drawn();
      labels.push(label());
      const focus = [document.activeElement === before, before === pin('kanban'), before.isConnected];
      const lines = [says()];
      await demoPress('Space'); await drawn();
      labels.push(label());
      focus.push(document.activeElement === before);
      for (const id of ['inbox', 'routines']) { await demoClick(pin(id)); await drawn(); }
      lines.push(says());
      await demoClick(pin('agents')); await drawn();
      lines.push(says());
      return { opened, corners, wentLater: went, labels, focus, lines, asked: side.asked };`);
    assert.deepEqual(seen.opened, [['kanban'], ['local-models']]);
    assert.deepEqual(seen.corners, ['Kanban', 'Kanban', 'Kanban'], 'the button reaches into the corners');
    assert.deepEqual(seen.wentLater, []);
    const show = ['false', 'Show Kanban in the sidebar', 'Show Kanban in the sidebar'];
    assert.deepEqual(seen.labels, [show, ['true', 'Remove Kanban from the sidebar', 'Remove Kanban from the sidebar'], show]);
    assert.deepEqual(seen.focus, [true, true, true, true]);
    assert.deepEqual(seen.lines, ['The sidebar shows the 4 pages with a pin. Click a pin to add or remove a page.', 'The sidebar shows the 1 page with a pin. Click a pin to add or remove a page.',
      'The sidebar shows none of them now. Click a pin to add a page.']);
    assert.deepEqual(seen.asked, [['kanban', true], ['kanban', false], ['inbox', false], ['routines', false], ['agents', false]]);
  });

  test('while everything is shown there are no pins, also not for the keyboard', async () => {
    const seen = await look(`
      const pins = () => $$('.hs-pages-pin').filter((el) => el.getClientRects().length).length;
      const all = $('[role="switch"]');
      const path = async () => { all.focus(); const names = []; for (let i = 0; i < 3; i += 1) { await demoPress('Tab'); names.push(document.activeElement.className.includes('hs-pages-pin') ? 'pin' : document.activeElement.textContent); } return names; };
      const places = () => JSON.stringify($$('.hs-pages-card').map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; }));
      const stood = places();
      const seen = { before: [pins(), all.getAttribute('aria-checked'), all.getAttribute('aria-label')], short: await path() };
      await demoClick(all); await drawn();
      seen.after = [pins(), all.getAttribute('aria-checked'), says()];
      seen.still = places() === stood;
      seen.full = await path();
      side.pins = []; tell();
      seen.none = says();
      side.all = false; tell();
      seen.back = [pins(), all.getAttribute('aria-checked')];
      return { ...seen, asked: side.asked };`);
    assert.deepEqual(seen.before, [12, 'false', 'Show all pages in the sidebar']);
    assert.deepEqual(seen.short, ['Inbox', 'pin', 'Routines']);
    assert.deepEqual(seen.after, [0, 'true', 'All 12 pages are in the sidebar now. Switched off, it shows only the 3 pages with a pin.']);
    assert.ok(seen.still, 'no card moves when the switch is used');
    assert.deepEqual(seen.full, ['Inbox', 'Routines', 'Team']);
    assert.equal(seen.none, 'All 12 pages are in the sidebar now. Switched off, it shows none of them.');
    assert.deepEqual(seen.back, [12, 'false']);
    assert.deepEqual(seen.asked, [['all', true]]);
  });

  test('a change in the sidebar changes only its own card, and nothing is heard after unmount', async () => {
    const seen = await look(`
      const touched = new Set();
      const watch = new MutationObserver((list) => { for (const { target } of list) touched.add((target.closest?.('.hs-pages-card') ?? target.parentElement?.closest('.hs-pages-card'))?.dataset.id); });
      for (const el of $$('.hs-pages-card')) watch.observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
      const after = async (apply) => { apply(); tell(); await drawn(); const list = [...touched]; touched.clear(); return list; };
      const seen = { badge: await after(() => { side.badges = { system: { count: null, tone: 'danger', dot: true, label: 'Needs attention' } }; }), text: card('system').querySelector('.hs-pages-badge').textContent,
        gone: await after(() => { side.badges = {}; }), empty: card('system').querySelector('.hs-pages-badge').childNodes.length,
        pin: await after(() => { side.pins = ['inbox', 'routines', 'agents', 'library']; }), name: await after(() => { side.names.agents = 'Équipe'; }), named: [card('agents').querySelector('h3').textContent, pin('agents').title], same: await after(() => {}) };
      handle.unmount();
      return { ...seen, left: [side.listeners.size, root.childNodes.length] };`);
    assert.deepEqual([seen.badge, seen.text, seen.gone, seen.empty], [['system'], 'Needs attention', ['system'], 0]);
    assert.deepEqual([seen.pin, seen.name, seen.named, seen.same], [['library'], ['agents'], ['Équipe', 'Remove Équipe from the sidebar'], []]);
    assert.deepEqual(seen.left, [0, 0]);
  });

  test('what could not be saved is said, and the page shows what is true', async () => {
    const seen = await look(`
      side.refuse = true;
      await demoClick(pin('tools')); await drawn();
      await demoClick($('[role="switch"]')); await drawn();
      return { pressed: pin('tools').getAttribute('aria-pressed'), checked: $('[role="switch"]').getAttribute('aria-checked'), told: [...document.querySelectorAll('.hs-k-toast')].map((toast) => toast.textContent) };`);
    assert.deepEqual([seen.pressed, seen.checked], ['false', 'false']);
    assert.equal(seen.told.length, 2);
    for (const text of seen.told) assert.match(text, /The sidebar didn’t change.*The disk is full/);
  });

  // 1280×820 with the sidebar; 900 wide with it; 720 wide, the smallest window, where the sidebar is a drawer.
  for (const [name, size, fits] of [['1280×820', { width: 992, height: 768 }, true], ['900', { width: 612, height: 768 }, false], ['720', { width: 720, height: 468 }, false]]) {
    for (const flags of ['', ',light']) {
      test(`a window of ${name}${flags && ', light'}: ${fits ? 'everything without scrolling' : 'nothing is cut'}, with names, contrast and focus`, async () => {
        const seen = await look(`${AUDIT}
          const body = $('.hs-k-body');
          const cut = $$('button, h1, h2, h3, p, b, .hs-k-status').filter((el) => el.getClientRects().length && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent);
          return { room: body.clientHeight - body.scrollHeight, sideways: body.scrollWidth - body.clientWidth, cut, cards: $$('.hs-pages-card').length, wrong: JSON.parse(await audit()).wrong };`, { size, badges: ALL_BADGES, flags });
        assert.deepEqual([seen.sideways, seen.cut, seen.cards, seen.wrong], [0, [], 12, []]);
        if (fits) assert.equal(seen.room, 0);
      });
    }
  }
});
