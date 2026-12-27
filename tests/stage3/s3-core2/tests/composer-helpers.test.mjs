// s3-core2 (C2): the pure composer helpers in lib/common.mjs — URL rules (Add a Link, dropped links), drop targets on a
// DOM-like fixture (DESIGN-3 §9.5), staged-item cleaning, the drop refusal toast, the model menu (§7.6, §10.2) and
// the "/" palette data (§7.5).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  studioLinkCheck, studioCleanLine, studioCleanStagedItems, studioDropTarget, studioDropRefusalText,
  studioModelMenuItems, studioModelMenuChoice, studioPaletteCommands,
} from '../../../../Capiz/Web/lib/common.mjs';
import { tStudio } from '../../../../Capiz/Web/lib/studio-core-strings.mjs';

// sidepanel.js studioCoreKey: a prefix and a code → a camelCase studio.core key.
const coreKey = (prefix, code) => `studio.core.${`${prefix}_${code}`.split(/[_\s]+/).filter(Boolean).map((part, index) => (index ? part.charAt(0).toUpperCase() + part.slice(1) : part)).join('')}`;

test('URL rules: https; http with "Not secure"; every other scheme, credentials, spaces and invisibles refused', () => {
  const ok = studioLinkCheck('https://example.com/plans/kitchen?v=2#top');
  assert.equal(ok.ok, true);
  assert.equal(ok.secure, true);
  assert.equal(ok.label, 'Link: example.com/plans/kitchen?v=2');
  assert.equal(ok.promptText, 'Link: https://example.com/plans/kitchen?v=2#top');
  assert.equal(studioLinkCheck('http://example.com').secure, false);
  assert.equal(studioLinkCheck('http://example.com').label, 'Link: example.com');
  assert.equal(studioLinkCheck('example.com/plan').url, 'https://example.com/plan', 'a bare host is read as https');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'hermes://x',
    'vscode://open', 'ftp://example.com', 'blob:https://x/1', 'about:blank']) {
    assert.equal(studioLinkCheck(bad).ok, false, bad);
  }
  assert.equal(studioLinkCheck('https://user:pw@example.com').code, 'credentials');
  assert.equal(studioLinkCheck('https://exa mple.com').code, 'invalid');
  assert.equal(studioLinkCheck('https://example.com/\u202Egnp.exe').code, 'invalid', 'bidi controls refused');
  assert.equal(studioLinkCheck('https://exa\u200Bmple.com').code, 'invalid', 'zero-width refused');
  assert.equal(studioLinkCheck('').code, 'empty');
  assert.equal(studioLinkCheck(`https://x.com/${'a'.repeat(3000)}`).code, 'too_long');
  assert.equal(studioLinkCheck('//example.com').ok, false);
  // An international look-alike host is shown in its unambiguous ASCII form.
  const idn = studioLinkCheck('https://аpple.com/login');
  assert.equal(idn.ok, true);
  assert.match(idn.host, /^xn--/);
  assert.ok(!idn.label.includes('аpple'));
});

test('studioCleanLine removes invisibles, collapses whitespace, caps graphemes', () => {
  assert.equal(studioCleanLine('  Plan\u202E for\n\tlunch\u200B  '), 'Plan for lunch');
  assert.equal(studioCleanLine('x'.repeat(300), 10), `${'x'.repeat(9)}…`);
  assert.equal(studioCleanLine('🇫🇷'.repeat(5), 2), '🇫🇷…', 'grapheme-safe (a flag is not cut in half)');
  assert.equal(studioCleanLine(null), '');
});

// A tiny DOM-like fixture: nodes with attributes, parents, closest() and contains().
function node(attrs = {}, parent = null) {
  const self = {
    attrs, parent,
    getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
    closest(selector) {
      const want = selector.match(/^\[([a-z-]+)\]$/)[1];
      let at = self;
      while (at) { if (Object.prototype.hasOwnProperty.call(at.attrs, want)) return at; at = at.parent; }
      return null;
    },
    contains(other) { let at = other; while (at) { if (at === self) return true; at = at.parent; } return false; },
  };
  return self;
}

const say = (key, vars = {}) => tStudio(coreKey('', key), vars);
const baseCtx = { say, served: (name) => ['bumble', 'desk'].includes(name), agentName: (name) => ({ bumble: 'Bumble', desk: 'Desk' }[name] || name), chatTitle: (id) => (id === 'chat-1' ? 'Floor plans' : ''), agent: 'bumble' };

test('drop targets: composer, pin → direct chat, roster row → new chat, chat row, room, picture well (DESIGN-3 §9.5)', () => {
  const composer = node({ 'data-hs-drop': 'composer' });
  const field = node({}, composer);
  assert.deepEqual(studioDropTarget(field, baseCtx), { kind: 'composer', agent: 'bumble', label: 'Drop to add to your message' });
  const pin = node({ 'data-hs-drop': 'agent', 'data-hs-agent': 'desk', 'data-hs-target': 'direct' });
  assert.deepEqual(studioDropTarget(node({}, pin), baseCtx), { kind: 'agent', agent: 'desk', target: 'direct', label: 'Send to Desk' });
  const row = node({ 'data-hs-drop': 'agent', 'data-hs-agent': 'bumble', 'data-hs-target': 'new' });
  assert.equal(studioDropTarget(row, baseCtx).label, 'Drop to start a chat with Bumble');
  assert.equal(studioDropTarget(row, baseCtx).target, 'new');
  const chat = node({ 'data-hs-drop': 'chat', 'data-session-id': 'chat-1' });
  assert.deepEqual(studioDropTarget(chat, baseCtx), { kind: 'chat', sessionId: 'chat-1', label: 'Drop to add to “Floor plans”' });
  const room = node({ 'data-hs-drop': 'room', 'data-hs-room': 'room-launch' });
  assert.deepEqual(studioDropTarget(room, baseCtx), { kind: 'room', roomId: 'room-launch', label: 'Rooms take text only for now.' });
  // In a room, the composer is a room target (files refused there).
  assert.equal(studioDropTarget(field, { ...baseCtx, room: true, roomId: 'room-trip' }).kind, 'room');
  // The message box of the Code section, also while a room is open behind it: its files go to no chat and no room.
  const code = node({}, node({ 'data-hs-drop': 'code' }));
  assert.deepEqual(studioDropTarget(code, { ...baseCtx, room: true, routineReadOnly: true }), { kind: 'code', label: 'Drop to add to your request' });
  assert.equal(studioDropTarget(code, { ...baseCtx, sheetOpen: true }), null, 'behind a sheet');
  const local = node({}, node({ 'data-hs-drop': 'local-chat' }));
  assert.deepEqual(studioDropTarget(local, { ...baseCtx, room: true }), { kind: 'local-chat', label: 'Add to this chat' }, 'nor do those of Chat');
  // Nothing outside a target.
  assert.equal(studioDropTarget(node({}), baseCtx), null);
  assert.equal(studioDropTarget(null, baseCtx), null);
});

test('drop targets are refused behind a sheet (except the open card\'s picture well), for unserved agents and read-only chats', () => {
  const card = node({ 'aria-modal': 'true' });
  const well = node({ 'data-hs-drop': 'picture' }, card);
  const composer = node({ 'data-hs-drop': 'composer' });
  assert.equal(studioDropTarget(composer, { ...baseCtx, sheetOpen: true, cardRoot: card }), null, 'behind the card');
  assert.deepEqual(studioDropTarget(well, { ...baseCtx, sheetOpen: true, cardRoot: card }), { kind: 'picture', label: 'Drop a picture' });
  assert.equal(studioDropTarget(well, { ...baseCtx }), null, 'a picture well outside an open card is no target');
  const ghost = node({ 'data-hs-drop': 'agent', 'data-hs-agent': 'ghost' });
  assert.equal(studioDropTarget(ghost, baseCtx), null, 'unserved agent');
  assert.equal(studioDropTarget(node({ 'data-hs-drop': 'agent', 'data-hs-agent': '../x' }), baseCtx), null, 'bad id');
  assert.equal(studioDropTarget(composer, { ...baseCtx, routineReadOnly: true }), null, 'routine results');
  assert.equal(studioDropTarget(composer, { ...baseCtx, foreignReadOnly: true }), null, 'foreign read-only chat');
  assert.equal(studioDropTarget(node({ 'data-hs-drop': 'chat', 'data-session-id': '<img src=x>' }), baseCtx), null);
  assert.equal(studioDropTarget(node({ 'data-hs-drop': 'shelf' }), baseCtx), null, 'unknown kind');
  const markup = node({ 'data-hs-drop': 'agent', 'data-hs-agent': 'bumble' });
  const label = studioDropTarget(markup, { ...baseCtx, agentName: () => '<b onmouseover=x>Bumble\u202E</b>' }).label;
  assert.equal(label, 'Send to <b onmouseover=x>Bumble</b>', 'names are plain text (set with textContent), bidi removed');
});

test('staged items: store ids, cleaned names, closed key set, at most 10', () => {
  const items = studioCleanStagedItems([
    { id: 'f8384c54-0844-4fda-9c3c-bce4a699a81d', name: '../../photo\u202E.png', mime: 'image/png', size: 12, kind: 'image', token: '47ccdc3a-935b-4a9a-9c1d-e2072525bc00/photo.png', fromInternet: true, origin: 'drop', path: '/Users/x/photo.png' },
    { id: 'cap-1234', name: 'screen.png', mime: 'image/png', size: 9, origin: 'capture', source: { kind: 'window', app: 'Safari\u0007' } },
    { id: '../etc', name: 'x' },
    { id: 'ok-1', name: 'a', mime: 'text/html;evil', token: '../../x' },
    ...Array.from({ length: 20 }, (_, index) => ({ id: `id-${index}x`, name: `f${index}` })),
  ]);
  assert.equal(items.length, 10);
  assert.deepEqual(items[0], { id: 'f8384c54-0844-4fda-9c3c-bce4a699a81d', name: '.._.._photo.png', mime: 'image/png', size: 12, kind: 'image', origin: 'drop', fromInternet: true, token: '47ccdc3a-935b-4a9a-9c1d-e2072525bc00/photo.png' });
  assert.ok(!('path' in items[0]));
  assert.deepEqual(items[1], { id: 'cap-1234', name: 'screen.png', mime: 'image/png', size: 9, kind: 'image', origin: 'capture', fromInternet: false, app: 'Safari' });
  assert.equal(items[2].id, 'ok-1');
  assert.equal(items[2].mime, 'application/octet-stream');
  assert.ok(!('token' in items[2]));
});

test('drop refusal toast: one per drop, the first item named, "+n more"', () => {
  assert.equal(studioDropRefusalText([], say), null);
  assert.deepEqual(studioDropRefusalText([{ name: '.env', reason: 'secret' }], say), { title: '1 item not added', detail: '“.env” usually holds keys or passwords, so Capiz doesn’t attach it.' });
  const many = studioDropRefusalText([{ name: 'photo.png', reason: 'link' }, { name: 'Tool.app', reason: 'package' }, { name: 'x', reason: 'weird' }], say);
  assert.equal(many.title, '3 items not added');
  assert.equal(many.detail, '“photo.png” is a link to another file. Drag the original file instead. +2 more');
  assert.equal(studioDropRefusalText([{ name: 'a', reason: 'nope' }], say).detail, 'Capiz couldn’t read “a”.');
});

test('model menu: provider headers, friendly titles, raw-id subtitles, check, effort, "More models…" past 30', () => {
  const groups = [
    { label: 'Anthropic', models: [{ id: 'anthropic::claude-haiku-4-5', raw: 'claude-haiku-4-5' }, { id: 'anthropic::claude-sonnet-4-5', raw: 'claude-sonnet-4-5', selectable: false }] },
    { label: 'Local', models: [{ id: 'local::qwen', raw: 'qwen3-8b-instruct-q4_k_m' }] },
  ];
  const friendly = (raw) => ({ 'claude-haiku-4-5': 'Haiku 4.5', 'claude-sonnet-4-5': 'Sonnet 4.5' }[raw] || raw);
  const sayModel = (key) => tStudio(coreKey('model', key));
  const items = studioModelMenuItems({ groups, currentId: 'anthropic::claude-haiku-4-5', effort: 'high', effortSupported: true, friendly, say: sayModel });
  assert.deepEqual(items.slice(0, 3), [
    { header: true, title: 'Anthropic' },
    { id: 'model:anthropic::claude-haiku-4-5', title: 'Haiku 4.5', subtitle: 'claude-haiku-4-5', checked: true },
    { id: 'model:anthropic::claude-sonnet-4-5', title: 'Sonnet 4.5', subtitle: 'claude-sonnet-4-5', enabled: false },
  ]);
  assert.ok(items.some((item) => item.header && item.title === 'Local'));
  const effort = items.filter((item) => String(item.id || '').startsWith('effort:'));
  assert.deepEqual(effort.map((item) => [item.title, item.checked === true]), [['Low', false], ['Medium', false], ['High', true]]);
  assert.ok(!items.some((item) => item.id === 'more'));
  assert.ok(!studioModelMenuItems({ groups, currentId: 'x', effortSupported: false, friendly, say: sayModel }).some((item) => String(item.id || '').startsWith('effort:')));
  const big = [{ label: 'Many', models: Array.from({ length: 40 }, (_, index) => ({ id: `m${index}`, raw: `model-${index}` })) }, { label: 'Other', models: [{ id: 'o1', raw: 'o1' }] }];
  const capped = studioModelMenuItems({ groups: big, currentId: 'm3', friendly, say: sayModel });
  assert.ok(capped.length <= 64);
  assert.equal(capped.at(-1).id, 'more');
  assert.equal(capped.at(-1).title, 'More models…');
  assert.ok(!capped.some((item) => item.title === 'Other'), 'only the current provider when there are too many');
  const hostile = studioModelMenuItems({ groups: [{ label: '<b>P</b>\u202E', models: [{ id: 'x', raw: 'evil\u202Etxt.exe' }] }], friendly: (raw) => raw, say: sayModel });
  assert.equal(hostile[0].title, '<b>P</b>');
  assert.equal(hostile[1].title, 'eviltxt.exe');
  assert.deepEqual(studioModelMenuChoice('model:anthropic::claude-haiku-4-5'), { kind: 'model', id: 'anthropic::claude-haiku-4-5' });
  assert.deepEqual(studioModelMenuChoice('effort:high'), { kind: 'effort', value: 'high' });
  assert.equal(studioModelMenuChoice('effort:ultra'), null);
  assert.deepEqual(studioModelMenuChoice('more'), { kind: 'more' });
  assert.equal(studioModelMenuChoice('rm -rf'), null);
});

test('palette data: sections, Run only while running, skills inserted, cleaned text, Capiz pages, rooms', () => {
  const sayPalette = (key, vars) => tStudio(coreKey('palette', key), vars);
  const skills = [
    { name: 'recipe-planner', command: '/recipe-planner', description: 'Plans meals\u202E from what\u0007 is in the cupboard' },
    { name: 'bad name', command: '/bad name' },
    { name: 'hack', command: '/hack', description: `<img src=x onerror=alert(1)>${'y'.repeat(400)}` },
    { name: 'recipe-planner', command: '/recipe-planner', description: 'dup' },
  ];
  const pages = [{ id: 'routines', title: 'Routines', place: 'main' }, { id: '_kit', title: 'Kit', place: 'dev' }, { id: 'chat', title: 'Agents' }, { id: 'agents', title: 'Team', place: 'more' }];
  const idle = studioPaletteCommands({ running: false, agentName: 'Bumble', skills, pages, say: sayPalette });
  assert.ok(!idle.some((row) => row.section === 'run'), 'no Run section while idle');
  const running = studioPaletteCommands({ running: true, agentName: 'Bumble', skills, pages, say: sayPalette });
  assert.deepEqual(running.filter((row) => row.section === 'run').map((row) => [row.token, row.run]), [['/steer', 'insert'], ['/queue', 'insert'], ['/btw', 'insert'], ['/stop', 'native']]);
  assert.deepEqual(idle.filter((row) => row.section === 'chat').map((row) => row.token), ['/new', '/retry', '/reset', '/compact', '/bg']);
  assert.equal(idle.find((row) => row.id === 'cmd:new').title, 'Start a new chat');
  assert.equal(idle.find((row) => row.id === 'cmd:skills').title, 'Show Bumble’s skills');
  const skillRows = idle.filter((row) => row.section === 'skills');
  assert.deepEqual(skillRows.map((row) => row.token), ['/recipe-planner', '/hack']);
  assert.ok(skillRows.every((row) => row.run === 'insert'), 'skills are inserted, never run');
  assert.equal(skillRows[0].title, 'Plans meals from what is in the cupboard');
  assert.equal(skillRows[0].sectionTitle, 'Bumble’s skills');
  assert.ok(skillRows[1].title.length <= 200);
  assert.deepEqual(idle.filter((row) => row.section === 'studio').map((row) => [row.id, row.title]), [['page:routines', 'Open Routines'], ['page:agents', 'Open Team']]);
  assert.ok(!idle.some((row) => /rollback|quit/.test(row.id)), 'unsupported commands left out');
  const room = studioPaletteCommands({ running: true, room: true, agentName: 'Bumble', skills, pages, say: sayPalette });
  assert.deepEqual(room.map((row) => row.id), ['cmd:new', 'page:routines', 'page:agents']);
});
