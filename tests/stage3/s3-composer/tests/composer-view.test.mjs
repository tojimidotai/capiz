// s3-composer (K1): the composer view model (DESIGN-3 §7): state → control label, aria and keycap; widths → meter
// percentage shown or hidden; placeholders, descriptions, notice stack, Add a Link rules, palette data, menus, tiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, '../../../../Capiz/Web');
const m = await import(path.join(WEB, 'native/composer.mjs'));
const { capsuleState, CAPSULE_IDS } = await import(path.join(WEB, 'lib/composer-capsule.mjs'));
const STRINGS = (await import(path.join(WEB, 'native/composer-strings.mjs'))).default;

const cv = (id, opts = {}) => m.controlView(m.capsuleFrom(id), { name: 'Bumble', width: 820, ...opts });

test('every capsule id maps to a control with the §7.3 label, aria name and keycap', () => {
  const expect = {
    idle_empty: { kind: 'circle', label: '', aria: 'Send', keycap: '', disabled: true },
    idle_draft: { kind: 'circle', label: '', aria: 'Send', keycap: '', disabled: false },
    running_empty: { kind: 'pill', label: 'Stop', aria: 'Stop the reply', keycap: '⌘.', disabled: false },
    running_steer: { kind: 'split', label: 'Steer', aria: "Steer Bumble's reply", keycap: '⏎', disabled: false },
    running_queue: { kind: 'split', label: 'Queue', aria: 'Send after this reply', keycap: '⏎', disabled: false },
    steer_in_flight: { kind: 'pill', label: 'Steering…', aria: 'Steering the reply', keycap: '', disabled: true },
    room_answering: { kind: 'pill', label: 'Stop', aria: 'Stop the room', keycap: '⌘.', disabled: false },
    routine_results: { kind: 'pill', label: 'Start new chat', aria: 'Start a new chat', keycap: '⏎', disabled: false },
    not_connected: { kind: 'circle', label: '', aria: 'Send', keycap: '', disabled: true },
    read_only: { kind: 'circle', label: '', aria: 'Send', keycap: '', disabled: true },
    agent_gone: { kind: 'circle', label: '', aria: 'Send', keycap: '', disabled: true },
    foreign_read_only: { kind: 'notice', label: '', aria: '', keycap: '', disabled: true },
  };
  assert.deepEqual(Object.keys(expect).sort(), [...CAPSULE_IDS].sort());
  for (const [id, want] of Object.entries(expect)) {
    const view = cv(id);
    assert.equal(view.id, id);
    for (const [key, value] of Object.entries(want)) assert.equal(view[key], value, `${id}.${key}`);
  }
});

test('tooltips name the reason; aria-keyshortcuts carry the key', () => {
  assert.equal(cv('not_connected').tooltip, "Hermes isn't answering. Your message stays here.");
  assert.equal(cv('read_only').tooltip, "Read-only test: chats can't be sent");
  assert.equal(cv('agent_gone').tooltip, "Bumble isn't served by Hermes any more.");
  assert.equal(cv('running_empty').keyshortcuts, 'Meta+Period');
  assert.equal(cv('idle_draft').keyshortcuts, 'Enter');
});

test('split menus follow the state: ⌥⏎ queues while steering is possible', () => {
  assert.deepEqual(cv('running_steer').menu.map((item) => item.id || '-'), ['steer', 'queue', 'btw', '-', 'stop']);
  assert.deepEqual(cv('running_steer').menu.map((item) => item.key || ''), ['⏎', '⌥⏎', '', '', '⌘.']);
  assert.deepEqual(cv('running_queue').menu.map((item) => item.id || '-'), ['queue', 'btw', '-', 'stop']);
  assert.equal(cv('running_queue').menu[0].key, '⏎');
  assert.equal(cv('running_steer').menu[0].title, 'Steer this reply');
  assert.ok(cv('running_steer').smallStop && cv('running_queue').smallStop && !cv('running_empty').smallStop);
});

test('the pill drops its keycap below a 600 px column (§7.10)', () => {
  assert.equal(cv('running_steer', { width: 599 }).keycap, '');
  assert.equal(cv('running_steer', { width: 600 }).keycap, '⏎');
  assert.equal(cv('running_steer', { width: 560 }).label, 'Steer', 'the label stays');
});

test('meter: percentage only at ≥ 600 px, tones at 80 and 95, hidden for an unsaved chat or no stats', () => {
  assert.equal(m.meterView({ pct: 12, width: 820 }).showValue, true);
  assert.equal(m.meterView({ pct: 12, width: 560 }).showValue, false);
  assert.equal(m.meterView({ pct: 79, width: 820 }).tone, 'normal');
  assert.equal(m.meterView({ pct: 80, width: 820 }).tone, 'warn');
  assert.equal(m.meterView({ pct: 95, width: 820 }).tone, 'danger');
  assert.equal(m.meterView({ pct: 12, unsaved: true }).hidden, true);
  assert.equal(m.meterView({ pct: null }).hidden, true);
  assert.equal(m.meterView({ pct: 'abc' }).hidden, true);
  assert.equal(m.meterView({ pct: 140 }).pct, 100);
  assert.equal(m.meterView({ pct: 31 }).tooltip, '31% of the context window used');
  assert.match(m.meterView({ pct: 85 }).tooltip, /Getting full\. Compact this chat to keep going\./);
  assert.match(m.meterView({ pct: 12 }).label, /^Context: /);
});

test('placeholders and descriptions (§7.12, §7.13)', () => {
  assert.equal(m.placeholderFor({ name: 'Bumble' }), 'Message Bumble…');
  assert.equal(m.placeholderFor({ name: 'Bumble', capsuleId: 'running_steer' }), 'Bumble is replying. Type to steer.');
  assert.equal(m.placeholderFor({ kind: 'room' }), 'Message the room. Type @ to pick who answers.');
  assert.equal(m.placeholderFor({ kind: 'room', thread: 'Thursday timing' }), 'Reply in “Thursday timing”…');
  assert.equal(m.placeholderFor({ capsuleId: 'routine_results' }), 'Routine results are read-only. Type here to start a new chat.');
  assert.equal(m.placeholderFor({ capsuleId: 'not_connected' }), "Hermes isn't answering. You can keep typing.");
  assert.equal(m.placeholderFor({ listening: true }), 'Listening… speak, then press Done.');
  assert.equal(m.placeholderFor({ name: '<b>x</b>\u202Eevil' }), 'Message <b>x</b>evil…', 'markup stays text; bidi controls removed');
  assert.equal(m.describeFor('idle_draft'), 'Return sends. Shift-Return adds a line.');
  assert.equal(m.describeFor('running_steer'), 'Return steers the reply. Option-Return sends after it.');
  assert.equal(m.describeFor('running_queue'), 'Return sends after this reply.');
});

test('notice stack: the approval card is always first and visible; at most two, then "and n more"', () => {
  const entries = [
    { id: 'queueNotice', shown: true }, { id: 'runControlRecovery', shown: true }, { id: 'gatewayQueueNotice', shown: true },
    { id: 'agentPromptCard', shown: true },
  ];
  const layout = m.noticeLayout(entries);
  assert.equal(layout.order[0], 'agentPromptCard');
  assert.deepEqual(layout.visible, ['agentPromptCard', 'queueNotice']);
  assert.equal(layout.more, 2);
  assert.deepEqual(m.noticeLayout(entries, { expanded: true }).collapsed, []);
  assert.deepEqual(m.noticeLayout([{ id: 'agentPromptCard', shown: true }], { max: 0 }).visible, ['agentPromptCard'], 'never hidden');
  assert.equal(m.noticeLayout([{ id: 'queueNotice', shown: false }]).more, 0);
});

test('Add a Link: https, http "Not secure"; javascript:, data:, file:, custom schemes and tricks refused', () => {
  const ok = m.validateLink('https://example.com/plan?x=1');
  assert.equal(ok.ok, true);
  assert.equal(ok.insecure, false);
  assert.equal(ok.host, 'example.com');
  assert.equal(ok.path, '/plan');
  assert.equal(m.validateLink('http://example.com').insecure, true);
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'hermes://x', 'ftp://example.com',
    'vbscript:x', 'https://user:pw@example.com', 'https://exa mple.com', 'https://example.com/\u202Egpj.exe', 'example.com', '//example.com',
    'https:example.com', ' ', '', `https://example.com/${'a'.repeat(2100)}`, 'https://', null, 42]) {
    assert.equal(m.validateLink(bad).ok, false, String(bad).slice(0, 40));
  }
  const idn = m.validateLink('https://аpple.com/login');
  assert.equal(idn.ok, true);
  assert.equal(idn.idn, true, 'a look-alike host is flagged');
  assert.equal(idn.host, 'аpple.com', 'shown as typed');
  assert.equal(idn.asciiHost, 'xn--pple-43d.com', 'and with its real (ASCII) form');
  assert.equal(m.validateLink('https://xn--pple-43d.com').idn, true);
});

test('"/" palette: chat-core rows become cleaned sections; tokens are plain command names; nothing unknown passes', () => {
  const rows = [
    { section: 'run', id: 'cmd:steer', token: '/steer', title: 'Guide the reply while it runs', run: 'native' },
    { section: 'chat', id: 'cmd:retry', token: '/retry', title: 'Send your last message again', run: 'native' },
    { section: 'skills', id: 'skill:recipe-planner', token: '/recipe-planner', title: 'Plans meals\u202E <img src=x onerror=1>', run: 'insert' },
    { section: 'studio', id: 'page:routines', token: '/routines', title: 'Open Routines', run: 'native' },
    { section: 'evil', id: 'x', token: '/x', title: 'x', run: 'native' },
    { section: 'run', id: 'y', token: '/<script>', title: 'y', run: 'native' },
    { section: 'run', id: 'z', token: '/ok', title: 'z', run: 'eval' },
    null, 'text',
  ];
  const sections = m.paletteSectionsFrom(rows, { name: 'Bumble' });
  assert.deepEqual(sections.map((section) => section.id), ['run', 'chat', 'skills', 'studio']);
  assert.equal(sections[2].title, "Bumble's skills");
  const skill = sections[2].items[0];
  assert.equal(skill.title, '/recipe-planner');
  assert.equal(skill.subtitle, 'Plans meals <img src=x onerror=1>', 'bidi removed; markup is plain text (set with textContent)');
  assert.equal(skill.run, 'insert');
  assert.equal(skill.ref, 'skill:recipe-planner');
  assert.equal(m.paletteSectionsFrom(Array.from({ length: 900 }, (_, i) => ({ section: 'chat', id: `c${i}`, token: `c${i}`, title: 't', run: 'insert' })))[0].items.length, 300);
});

test('fallback palette rows: Run only while running; unsupported commands left out; Capiz pages', () => {
  const idle = m.fallbackPaletteRows({ running: false, pages: [{ id: 'routines', title: 'Routines', place: 'main' }, { id: '_kit', title: 'Kit', place: 'dev' }, { id: 'chat', title: 'Agents' }] });
  assert.ok(!idle.some((row) => row.section === 'run'));
  assert.ok(!idle.some((row) => ['rollback', 'quit'].includes(row.token)));
  assert.ok(idle.some((row) => row.section === 'studio' && row.token === 'routines'));
  assert.ok(!idle.some((row) => row.token === '_kit' || row.token === 'chat'));
  const running = m.fallbackPaletteRows({ running: true });
  assert.deepEqual(running.filter((row) => row.section === 'run').map((row) => row.token).sort(), ['btw', 'queue', 'steer', 'stop']);
  assert.equal(running.find((row) => row.token === 'steer').run, 'insert', 'commands that need words are inserted');
  assert.equal(running.find((row) => row.token === 'stop').run, 'native');
});

test('slash query only at the start of an otherwise empty line; insertion replaces the token', () => {
  assert.deepEqual(m.slashQuery('/st', 3), { query: 'st', start: 0, end: 3 });
  assert.deepEqual(m.slashQuery('hello\n/re', 9), { query: 're', start: 6, end: 9 });
  assert.equal(m.slashQuery('hello /re', 9), null);
  assert.equal(m.slashQuery('/re more', 3), null);
  assert.equal(m.slashQuery('/re more', 8), null);
  assert.deepEqual(m.insertToken('hello\n/re', { start: 6, end: 9 }, 'retry'), { value: 'hello\n/retry ', caret: 13 });
  assert.equal(m.insertToken('x', null, '<b>').value, 'x', 'a bad token inserts nothing');
});

test('"+" menu: attach items disabled in rooms with the reason; capture only when available; saved prompts; Commands', () => {
  const plain = m.plusMenuItems({});
  assert.deepEqual(plain.filter((item) => item.id && !item.header).map((item) => item.id), ['attach-files', 'attach-folder', 'add-link', 'commands']);
  const room = m.plusMenuItems({ inRoom: true, captureAvailable: true, snippets: ['Summarise this'] });
  assert.equal(room.find((item) => item.id === 'attach-files').enabled, false);
  assert.equal(room.find((item) => item.id === 'attach-files').disabledReason, 'Rooms take text only for now.');
  assert.equal(room.find((item) => item.id === 'capture-screen').enabled, false);
  assert.equal(room.find((item) => item.id === 'add-link').enabled, undefined, 'links are text: allowed');
  assert.ok(room.some((item) => item.header && item.title === 'Saved Prompts'));
  assert.ok(room.some((item) => item.id === 'snippet:0' && item.title === 'Summarise this'));
});

test('To menus (§7.6): new chat, existing chat and room', () => {
  const agents = [{ profile: 'bumble', title: 'Bumble' }, { profile: 'desk', title: 'Desk\u2066x' }];
  const fresh = m.toMenuItems({ kind: 'new', agents, current: 'bumble' });
  assert.equal(fresh[0].header, true);
  assert.equal(fresh[0].title, 'Send to');
  assert.equal(fresh.find((item) => item.id === 'agent:bumble').checked, true);
  assert.equal(fresh.find((item) => item.id === 'agent:desk').title, 'Deskx', 'isolates removed');
  assert.ok(fresh.some((item) => item.id === 'other') && fresh.some((item) => item.id === 'manage'));
  const existing = m.toMenuItems({ kind: 'existing', agents, current: 'bumble' });
  assert.equal(existing[0].title, 'New chat with Bumble');
  assert.ok(existing.some((item) => item.id === 'customise' && item.title === 'Customise Bumble…'));
  assert.ok(existing.some((item) => item.id === 'show'));
  assert.ok(!existing.some((item) => item.id === 'agent:desk'), 'an existing chat never moves to another agent');
  const room = m.toMenuItems({ kind: 'room', members: [{ profile: 'juniper', title: 'Juniper' }], recipients: { kind: 'some', profiles: ['juniper'] } });
  assert.equal(room[0].id, 'everyone');
  assert.equal(room[0].checked, false);
  assert.equal(room.find((item) => item.id === 'member:juniper').checked, true);
});

test('tiles from chat-core: captures, links, pictures, capsules; unsafe thumbnails dropped', () => {
  assert.equal(m.tileView({ id: 'a', kind: 'capture', name: 'screen.png', app: 'Safari' }).name, 'Screen · Safari');
  assert.equal(m.tileView({ id: 'b', kind: 'link', name: 'x', url: 'https://example.com/a/b' }).name, 'Link: example.com/a/b');
  assert.equal(m.tileView({ id: 'b', kind: 'link', name: 'x', url: 'https://example.com' }).size, null);
  const pic = m.tileView({ id: 'c', kind: 'image', name: 'k.png', size: 2048, thumb: 'data:image/png;base64,AAAA', capsules: ['from_internet', 'location_removed', 'bogus'] });
  assert.equal(pic.kind, 'image');
  assert.equal(pic.thumb, 'data:image/png;base64,AAAA');
  assert.deepEqual(pic.capsules.map((cap) => cap.text), ['From the internet', 'Location removed']);
  assert.equal(m.tileView({ id: 'd', kind: 'image', thumb: 'javascript:alert(1)' }).thumb, '');
  assert.equal(m.tileView({ id: 'e', kind: 'image', thumb: 'data:image/svg+xml;base64,AAAA' }).thumb, '', 'no SVG thumbnails');
  assert.equal(m.tileView({ id: 'f', kind: 'weird', name: '<img src=x>' }).name, '<img src=x>', 'text only, never markup');
  assert.equal(m.tileView({ id: 'g', kind: 'file', error: 'x' }).error, "Couldn't attach");
  assert.equal(m.tileView({ kind: 'file' }), null);
});

test('capsule input from the DOM snapshot (until chat-core sends its state) and from an id', () => {
  const input = m.capsuleInputFromSnapshot({ connected: true, sending: true, draftText: 'hi', canSteer: true });
  assert.equal(capsuleState(input).id, 'running_steer');
  assert.equal(capsuleState(m.capsuleInputFromSnapshot({ connected: true, room: true, roomAnswering: true, sending: true })).id, 'room_answering');
  assert.equal(capsuleState(m.capsuleInputFromSnapshot({ connected: true, readOnly: true, draftText: 'x' })).id, 'read_only');
  for (const id of CAPSULE_IDS) assert.equal(m.capsuleFrom(id).id, id);
  assert.equal(m.capsuleFrom({ id: 'running_queue', hasText: true }).id, 'running_queue');
  assert.equal(m.capsuleFrom({ id: 'nope' }, { connected: true }).id, 'idle_empty');
  assert.equal(m.capsuleFrom('__proto__', { connected: true }).id, 'idle_empty');
});

test('flag: Capiz only; stored boolean wins; else on', () => {
  assert.equal(m.composerEnabled({ studio: false, stored: true, dev: true }), false);
  assert.equal(m.composerEnabled({ studio: true, stored: undefined, dev: true }), true);
  assert.equal(m.composerEnabled({ studio: true, stored: undefined, dev: false }), true);
  assert.equal(m.composerEnabled({ studio: true, stored: false, dev: true }), false);
  assert.equal(m.composerEnabled({ studio: true, stored: true, dev: false }), true);
});

test('every composer id is kept: the module names them and never creates or removes them', () => {
  const src = readFileSync(path.join(WEB, 'native/composer.mjs'), 'utf8');
  for (const id of m.KEPT_IDS) assert.ok(new RegExp(`'${id}'`).test(src), id);
  assert.ok(!/\.remove\(\)\s*;?\s*\/\/\s*kept/.test(src));
  for (const id of ['promptInput', 'sendButton', 'stopButton', 'steerButton', 'queueButton', 'composerDropZone', 'agentPromptCard']) {
    assert.ok(!new RegExp(`byId\\('${id}'\\)\\??\\.remove\\(`).test(src), `${id} is never removed`);
  }
});

test('strings: every key the module reads exists; plural objects for counts; no HTML in copy', () => {
  const src = readFileSync(path.join(WEB, 'native/composer.mjs'), 'utf8');
  const used = new Set([...src.matchAll(/\bts\('([A-Za-z_]+)'/g)].map((match) => match[1]));
  for (const key of ['tipNotConnected', 'tipReadOnly', 'tipAgentGone', 'menuSteer', 'menuQueue', 'menuBtw', 'menuStop', 'ariaSend', 'ariaStopReply', 'ariaSteerReply', 'ariaQueue', 'ariaStopRoom', 'ariaNewChat', 'ariaSteering', 'send', 'stop', 'steer', 'queue', 'steering', 'newChat', 'keyStop', 'keyReturn', 'keyOptionReturn', 'cmd_new', 'cmd_page', 'fromInternet', 'locationRemoved', 'linkInsecure']) used.add(key);
  for (const key of used) assert.ok(Object.prototype.hasOwnProperty.call(STRINGS, key), `missing studio.composer.${key}`);
  for (const key of ['shelf', 'dropItems', 'noticesMore', 'paletteCount']) assert.equal(typeof STRINGS[key], 'object', key);
  for (const [key, value] of Object.entries(STRINGS)) {
    const text = typeof value === 'string' ? value : Object.values(value).join(' ');
    assert.ok(!/<[a-z]/i.test(text), `${key} has no markup`);
  }
});
