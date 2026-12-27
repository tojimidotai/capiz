// s3-sidebar-fix: tests for the security fix pass of T1 s3-sidebar.
//  M-1: the shelf, rooms list, New chat ▾ and the switcher stay off behind chat-core's own modal dialogs.
//  M-2: agents that could be taken for each other show their id next to the name; an exact id query ranks first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const WEB = new URL('../../../../Capiz/Web/', import.meta.url);
const shelf = await import(new URL('studio/team/shelf.mjs', WEB).href);
const sw = await import(new URL('studio/team/switcher.mjs', WEB).href);
const kit = await import(new URL('studio/kit.mjs', WEB).href);
const read = (rel) => readFileSync(new URL(rel, WEB), 'utf8');

// ---------- M-1 ----------

function fakeNode({ hidden = false, ariaHidden = null, inSlot = false, rects = 1 } = {}) {
  return {
    hidden,
    getAttribute: (name) => (name === 'aria-hidden' ? ariaHidden : null),
    closest: (selector) => (inSlot && selector.includes('#hsChatInspectorSlot') ? {} : null),
    getClientRects: () => ({ length: rects }),
  };
}
function fakeDoc(nodes) {
  const seen = [];
  return { seen, querySelectorAll: (selector) => { seen.push(selector); return nodes; } };
}

test('M-1 modalDialogOpen: only a shown, drawn modal outside the sidebar slots counts', () => {
  assert.equal(shelf.modalDialogOpen(fakeDoc([])), false);
  assert.equal(shelf.modalDialogOpen(fakeDoc([fakeNode({ hidden: true })])), false, 'hidden attribute');
  assert.equal(shelf.modalDialogOpen(fakeDoc([fakeNode({ ariaHidden: 'true' })])), false, 'aria-hidden (closed updateDialog)');
  assert.equal(shelf.modalDialogOpen(fakeDoc([fakeNode({ inSlot: true })])), false, 'in a T1 slot');
  assert.equal(shelf.modalDialogOpen(fakeDoc([fakeNode({ rects: 0 })])), false, 'not drawn');
  const doc = fakeDoc([fakeNode({ hidden: true }), fakeNode()]);
  assert.equal(shelf.modalDialogOpen(doc), true, 'modelSwitchDialog shown');
  assert.deepEqual(doc.seen, ['[aria-modal="true"], dialog[open]']);
  assert.equal(shelf.modalDialogOpen(null), false, 'no document (node, other hosts)');
});

test('M-1 every chat-core modal named by the review is aria-modal; non-modal popovers (and #sessionMenu) are not', () => {
  const html = read('sidepanel.html');
  const tag = (id) => (html.match(new RegExp(`<(?:section|div|dialog)[^>]*\\bid="${id}"[^>]*>`)) || [''])[0];
  for (const id of ['modelSwitchDialog', 'profileSwitchDialog', 'botModeSheet', 'botModeLeaveDialog', 'newGroupModal',
    'groupSettingsModal', 'yoloModeDialog', 'addConnectionDialog', 'deleteConnectionDialog', 'updateDialog', 'webappDialog', 'settingsDialog']) {
    assert.match(tag(id), /aria-modal="true"/, id);
  }
  for (const id of ['sessionMenu', 'botModePanel', 'attachMenu', 'modelMenu', 'contextPopover']) {
    assert.ok(tag(id), id);
    assert.doesNotMatch(tag(id), /aria-modal="true"/, `${id} must not block the shortcuts`);
  }
});

test('M-1 layout.mjs mirrors the same test for ⌥⌘1-6; the switcher, shelf, rooms list and ▾ use it', () => {
  const layout = read('native/layout.mjs');
  assert.ok(layout.includes(`const MODAL_DIALOG_SELECTOR = '${shelf.MODAL_DIALOG_SELECTOR}';`), 'same selector');
  assert.ok(layout.includes("const OWN_SLOTS = '#hsShelfSlot, #hsRoomsSlot, #hsChatTopSlot, #hsChatInspectorSlot';"));
  assert.match(layout, /function modalOpen\(\) \{[\s\S]*?return modalDialogOpen\(\);\n\}/);
  assert.match(layout, /if \(!slot \|\| slot\.hidden \|\| modalOpen\(\)\) return;/, '⌥⌘n checks modalOpen');
  const switcher = read('studio/team/switcher.mjs');
  assert.match(switcher, /if \(kit\.openSheetCount\(\) > 0 \|\| modalDialogOpen\(\)\) return 'blocked';/, 'openSwitcher (⌘J, ⇧⌘N, +N)');
  assert.match(switcher, /if \(menuOpen \|\| modalDialogOpen\(\)\) return null;/, 'New chat ▾');
  assert.match(read('studio/team/shelf.mjs'), /hideTip\(\);\n  if \(modalDialogOpen\(\)\) return;/, 'shelf openPin (click, keys, menu)');
  assert.match(read('studio/team/rooms-list.mjs'), /if \(rl\.openingId \|\| modalDialogOpen\(\)\) return;/, 'rooms list openRoom');
});

// ---------- M-2 ----------

const A = (profile, title, description = '', extra = {}) => ({ profile, title, description, state: { available: true }, directChat: { exists: true }, ...extra });
const CLASH = () => shelf.normaliseTeam({
  agents: [A('bumble', 'Bumble', 'Household helper'), A('juniper', 'Bumble', 'Plans trips'), A('desk', 'Desk'), A('atlas', 'Atlas')],
  rooms: [{ id: 'room-a', name: 'Launch', members: ['bumble', 'juniper', 'desk'] }],
  agentForNewChats: 'bumble',
});
const byId = (team) => Object.fromEntries(team.agents.map((a) => [a.id, a]));

test('M-2 normaliser: a shared shown name gives every holder its id; other agents are unchanged', () => {
  const a = byId(CLASH());
  assert.equal(a.bumble.label, 'Bumble · bumble');
  assert.equal(a.juniper.label, 'Bumble · juniper');
  assert.equal(a.bumble.title, 'Bumble', 'title stays the plain name');
  assert.equal(a.desk.clash, false);
  assert.equal(a.desk.label, 'Desk');
  assert.deepEqual(CLASH().rooms[0].memberNames, ['Bumble · bumble', 'Bumble · juniper', 'Desk'], 'room members too');
});

test('M-2 clash rules: case and accents fold; a name that is another agent\'s id; look-alike letters; own id is fine', () => {
  const folded = byId(shelf.normaliseTeam({ agents: [A('a1', 'BUMBLE'), A('a2', 'Bümble'), A('a3', 'Bumbles')] }));
  assert.equal(folded.a1.clash, true);
  assert.equal(folded.a2.clash, true);
  assert.equal(folded.a3.clash, false, 'a different name is not a clash');
  const idName = byId(shelf.normaliseTeam({ agents: [A('bumble', 'Jeeves'), A('juniper', 'bumble')] }));
  assert.equal(idName.juniper.label, 'bumble · juniper', 'its name is another agent\'s id');
  assert.equal(idName.bumble.label, 'Jeeves · bumble', 'and the agent whose id it took says so too');
  const look = byId(shelf.normaliseTeam({ agents: [A('juniper', '\u0412umble'), A('zoe', 'Zoë'), A('desk', 'Desk')] }));
  assert.equal(look.juniper.label, '\u0412umble · juniper', 'Cyrillic Ve inside a Latin word');
  assert.equal(look.zoe.clash, false, 'accented Latin is not a look-alike');
  const own = byId(shelf.normaliseTeam({ agents: [A('bumble', 'Bumble'), A('desk', 'desk')] }));
  assert.equal(own.bumble.clash, false);
  assert.equal(own.desk.clash, false, 'a name equal to its own id');
});

test('M-2 shelf: tooltip title, accessible name, drop label and pin menu carry the id; the short pin label does not', () => {
  const a = byId(CLASH());
  const pin = shelf.pinView(a.juniper, 0, { now: 1 });
  assert.equal(pin.name, 'Bumble');
  assert.equal(pin.ariaLabel, 'Bumble · juniper, direct chat');
  assert.equal(pin.tooltip[0], 'Bumble · juniper · Plans trips');
  assert.equal(pin.dropLabel, 'Send to Bumble · juniper');
  const titles = shelf.pinMenuItems(pin).map((item) => item.title).filter(Boolean);
  assert.ok(titles.includes('New chat with Bumble · juniper') && titles.includes('Customise Bumble · juniper…'), titles.join(' | '));
  assert.equal(shelf.pinView(a.desk, 1, { now: 1 }).ariaLabel, 'Desk, direct chat', 'no clash: unchanged');
  const ro = shelf.pinTooltip({ ...a.juniper, directChat: { exists: false } }, { readOnlyBlocked: true });
  assert.ok(ro[1].includes('Bumble · juniper'), ro[1]);
});

test('M-2 switcher rows, ▾ menu and "Show … in direct chats" carry the id', () => {
  const team = CLASH();
  const agents = sw.switcherSections(team, { hidden: ['juniper'] })[0].items;
  assert.deepEqual(agents.map((i) => i.title).sort(), ['Atlas', 'Bumble · bumble', 'Bumble · juniper', 'Desk']);
  assert.equal(agents.at(-1).title, 'Bumble · juniper', 'hidden last');
  const more = sw.switcherSections(team, { hidden: ['juniper'] })[2].items.map((i) => i.title);
  assert.ok(more.includes('Show Bumble · juniper in direct chats'), more.join(' | '));
  const menu = sw.newChatMenuItems(team).filter((i) => i.id?.startsWith('agent:')).map((i) => i.title);
  assert.deepEqual(menu.filter((t) => t.startsWith('Bumble')).sort(), ['Bumble · bumble', 'Bumble · juniper']);
});

test('M-2 ranking: an exact agent-id query ranks that agent first, even when the impostor is first in the shelf order', () => {
  const team = CLASH();
  const order = ['juniper', 'bumble', 'desk', 'atlas'];
  const first = (query, withQuery = true) => kit.paletteFilter(sw.switcherSections(team, { order, query: withQuery ? query : '' }), query)[0].items[0].id;
  assert.equal(first('bumble', false), 'agent:juniper', 'before the fix: shelf order decides inside the title tier');
  assert.equal(first('bumble'), 'agent:bumble');
  assert.equal(first('Bumble'), 'agent:bumble', 'folded like a name');
  assert.equal(first('juniper'), 'agent:juniper');
  assert.equal(first('bum'), 'agent:juniper', 'a partial query keeps the order (both rows show their id)');
  assert.equal(sw.exactAgentId(team.agents, ' DESK '), 'desk');
  assert.equal(sw.exactAgentId(team.agents, 'nobody'), '');
  assert.equal(sw.exactAgentId(team.agents, ''), '');
});
