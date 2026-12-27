// s3-composer-fix (K1S-1): the drop card states chat-core's dropTargetAt answer for the point under the pointer
// (DESIGN-3 §7.8, §9.5): never the current chat's agent over another agent's pin, refused over rooms and over places
// nothing takes the drop, and the scrim stays off the sidebar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, '../../../../Capiz/Web');
const m = await import(path.join(WEB, 'native/composer.mjs'));
const STRINGS = (await import(path.join(WEB, 'native/composer-strings.mjs'))).default;
const names = { bumble: 'Bumble', juniper: 'Juniper' };
const agentName = (id) => names[id] || id;

test('composer target: names the target\'s own agent, item count, checked first', () => {
  const v = m.dropCardView({ kind: 'composer', agent: 'juniper', label: 'Drop to add to your message' }, { count: 2, agentName });
  assert.deepEqual(v, { show: true, refused: false, title: 'Drop to add to your message', sub: 'For Juniper · 2 items · checked first' });
  const one = m.dropCardView({ kind: 'composer', agent: 'bumble' }, { count: 1, agentName });
  assert.equal(one.sub, 'For Bumble · 1 item · checked first');
  const unknown = m.dropCardView({ kind: 'composer' }, { count: 0, agentName });
  assert.equal(unknown.sub, 'checked first');
  const bad = m.dropCardView({ kind: 'composer', agent: '<b>x</b>' }, { agentName });
  assert.equal(bad.sub, 'checked first', 'an invalid agent id is never shown');
  assert.equal(m.dropCardView({ kind: 'composer', agent: 'a' }, { count: 5000 }).sub.includes('99 items'), true);
});

test('agent and chat targets show chat-core\'s label, not the current chat\'s agent', () => {
  const pin = m.dropCardView({ kind: 'agent', agent: 'juniper', target: 'direct', label: 'Send to Juniper' }, { count: 1, agentName: () => 'Bumble' });
  assert.deepEqual(pin, { show: true, refused: false, title: 'Send to Juniper', sub: '1 item · checked first' });
  assert.ok(!JSON.stringify(pin).includes('Bumble'));
  const roster = m.dropCardView({ kind: 'agent', agent: 'juniper', target: 'new', label: 'Drop to start a chat with Juniper' });
  assert.equal(roster.title, 'Drop to start a chat with Juniper');
  const chat = m.dropCardView({ kind: 'chat', sessionId: '20261222_185507_b35c19', label: 'Drop to add to “Morning briefing”' });
  assert.equal(chat.title, 'Drop to add to “Morning briefing”');
  assert.equal(m.dropCardView({ kind: 'agent', agent: 'juniper', label: '' }).show, false, 'no label → no card (the pin marks itself)');
});

test('labels are cleaned text: bidi and invisible characters removed, markup stays text', () => {
  const v = m.dropCardView({ kind: 'agent', agent: 'x', label: 'Send to <img src=x onerror=alert(1)>\u202Eevil\u200B' });
  assert.ok(v.show);
  assert.ok(!/[\u202E\u200B]/.test(v.title));
  assert.ok(v.title.startsWith('Send to <img'));
});

test('rooms are refused (as target and as the composer in a room)', () => {
  assert.deepEqual(m.dropCardView({ kind: 'room', roomId: 'room-launch', label: 'Rooms take text only for now.' }, { count: 3 }),
    { show: true, refused: true, title: 'Rooms take text only for now.', sub: '' });
});

test('no target: refused over the chat column (hint only when the message box takes files), no card elsewhere', () => {
  assert.deepEqual(m.dropCardView(null, { inColumn: true, composerTakes: true }), { show: true, refused: true, title: STRINGS.dropNotHere, sub: STRINGS.dropHint });
  assert.deepEqual(m.dropCardView(null, { inColumn: true, composerTakes: false }), { show: true, refused: true, title: STRINGS.dropNotHere, sub: '' });
  assert.equal(m.dropCardView(null, { inColumn: false }).show, false);
  assert.equal(m.dropCardView(undefined, { inColumn: false }).show, false);
  assert.equal(m.dropCardView({ kind: 'picture', label: 'Drop a picture' }, { inColumn: true }).show, false, 'the picture well marks itself');
  assert.equal(m.dropCardView({ kind: 'code', label: 'Drop to add to your request' }, { inColumn: true }).show, false, 'the Code section marks its message box itself');
  assert.equal(m.dropCardView({ kind: 'local-chat', label: 'Add to this chat' }, { inColumn: true }).show, false, 'so does Chat');
  assert.equal(m.dropCardView({ kind: 'mystery', label: 'x' }, { inColumn: true }).show, false);
});

test('the view asks chat-core per point and bounds the scrim to the chat column, not main.shell', () => {
  const src = readFileSync(path.join(WEB, 'native/composer.mjs'), 'utf8');
  assert.ok(src.includes("callHook('dropTargetAt', x, y)"));
  assert.ok(!src.includes('main.shell'), 'the overlay no longer measures main.shell (whole window incl. sidebar)');
  assert.ok(!/function inChatColumn/.test(src));
  assert.ok(/function dropColumnRect\(\)/.test(src) && src.includes("byId('appScroll')"));
});
