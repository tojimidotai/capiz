// F2 s3-model: lib/composer-capsule.mjs, every row of DESIGN-3 §7.3 including IME and modifier keys.
// Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import { capsuleAction, capsuleClick, capsuleMenu, capsuleState, CAPSULE_IDS } from '../../../../Capiz/Web/lib/composer-capsule.mjs';
import { busyComposerSubmitAction } from '../../../../Capiz/Web/lib/common.mjs';

const ENTER = { key: 'Enter' };
const META = { key: 'Enter', metaKey: true };
const CTRL = { key: 'Enter', ctrlKey: true };
const ALT = { key: 'Enter', altKey: true };
const SHIFT = { key: 'Enter', shiftKey: true };
const on = { connected: true };

// [situation, input, id, kind, disabled, Return, ⌘Return, ⌥Return, menu]
const ROWS = [
  ['not connected', { connected: false, draftText: 'hi' }, 'not_connected', 'circle', true, 'none', 'none', 'newline', []],
  ['startup not ready', { ...on, startupReady: false, draftText: 'hi' }, 'not_connected', 'circle', true, 'none', 'none', 'newline', []],
  ['idle, empty', { ...on }, 'idle_empty', 'circle', true, 'none', 'none', 'newline', []],
  ['idle, draft text', { ...on, draftText: 'hello' }, 'idle_draft', 'circle', false, 'send', 'send', 'newline', []],
  ['idle, attachments only', { ...on, attachmentCount: 2 }, 'idle_draft', 'circle', false, 'send', 'send', 'newline', []],
  ['running, empty', { ...on, sending: true }, 'running_empty', 'pill', false, 'none', 'none', 'none', []],
  ['running, text, steerable', { ...on, sending: true, draftText: 'go left', canSteer: true }, 'running_steer', 'split', false, 'steer', 'steer', 'queue', ['steer', 'queue', 'btw', '-', 'stop']],
  ['running, text + attachments', { ...on, sending: true, draftText: 'x', attachmentCount: 1 }, 'running_queue', 'split', false, 'queue', 'queue', 'queue', ['queue', 'btw', '-', 'stop']],
  ['running, canSteer false', { ...on, sending: true, draftText: 'x', canSteer: false }, 'running_queue', 'split', false, 'queue', 'queue', 'queue', ['queue', 'btw', '-', 'stop']],
  ['steer in flight', { ...on, sending: true, steerInFlight: true, draftText: 'x' }, 'steer_in_flight', 'pill', true, 'none', 'none', 'none', []],
  ['room answering, text', { ...on, room: true, roomAnswering: true, draftText: '@Desk next' }, 'room_answering', 'pill', false, 'room_queue', 'none', 'none', []],
  ['room answering, empty', { ...on, room: true, roomAnswering: true }, 'room_answering', 'pill', false, 'none', 'none', 'none', []],
  ['room idle, text', { ...on, room: true, draftText: 'hi all' }, 'idle_draft', 'circle', false, 'send', 'send', 'newline', []],
  ['routine results', { ...on, routineResults: true, draftText: 'x' }, 'routine_results', 'pill', false, 'new_chat', 'none', 'none', []],
  ['read-only test', { ...on, readOnlyTest: true, draftText: 'x' }, 'read_only', 'circle', true, 'none', 'none', 'none', []],
  ['agent gone', { ...on, agentGone: true, draftText: 'x' }, 'agent_gone', 'circle', true, 'none', 'none', 'none', []],
  ['foreign read-only chat', { ...on, foreignReadOnly: true, draftText: 'x' }, 'foreign_read_only', 'notice', true, 'none', 'none', 'none', []],
];

for (const [situation, input, id, kind, disabled, enter, meta, alt, menu] of ROWS) {
  test(`§7.3 row: ${situation}`, () => {
    const state = capsuleState(input);
    assert.equal(state.id, id);
    assert.equal(state.kind, kind);
    assert.equal(state.disabled, disabled);
    assert.equal(capsuleAction(state, ENTER), enter, 'Return');
    assert.equal(capsuleAction(state, META), meta, '⌘Return');
    assert.equal(capsuleAction(state, CTRL), meta, 'Ctrl+Return = ⌘Return');
    assert.equal(capsuleAction(state, ALT), alt, '⌥Return');
    assert.deepEqual(capsuleMenu(state), menu);
    assert.equal(capsuleAction(input, ENTER), enter, 'the raw input works too');
  });
}

test('every capsule id is reachable and documented', () => {
  assert.deepEqual([...new Set(ROWS.map((row) => row[2]))].sort(), [...CAPSULE_IDS].sort());
});

test('precedence: foreign > read-only > agent gone > routine > connection > room > steer-in-flight > running > idle', () => {
  const all = { connected: false, foreignReadOnly: true, readOnlyTest: true, agentGone: true, routineResults: true, room: true, roomAnswering: true, sending: true, steerInFlight: true, draftText: 'x' };
  const order = ['foreign_read_only', 'read_only', 'agent_gone', 'routine_results', 'not_connected', 'room_answering', 'steer_in_flight', 'running_steer'];
  const keys = ['foreignReadOnly', 'readOnlyTest', 'agentGone', 'routineResults', 'connected', 'roomAnswering', 'steerInFlight'];
  const input = { ...all };
  for (let i = 0; i < order.length; i += 1) {
    assert.equal(capsuleState(input).id, order[i], `step ${i}`);
    if (keys[i] === 'connected') input.connected = true; else if (keys[i]) input[keys[i]] = false;
  }
});

test('IME composition and Safari keyCode 229 always pass; Shift+Return is a new line; other keys pass', () => {
  for (const [, input] of ROWS) {
    const state = capsuleState(input);
    assert.equal(capsuleAction(state, { key: 'Enter', isComposing: true }), 'pass');
    assert.equal(capsuleAction(state, { key: 'Enter', keyCode: 229 }), 'pass');
    assert.equal(capsuleAction(state, { key: 'a' }), 'pass');
    assert.equal(capsuleAction(state, SHIFT), state.id === 'foreign_read_only' ? 'none' : 'newline');
  }
});

test('⌘. stops a running reply or room, passes otherwise', () => {
  const stop = { key: '.', metaKey: true };
  assert.equal(capsuleAction(capsuleState({ ...on, sending: true }), stop), 'stop');
  assert.equal(capsuleAction(capsuleState({ ...on, sending: true, draftText: 'x' }), stop), 'stop');
  assert.equal(capsuleAction(capsuleState({ ...on, sending: true, steerInFlight: true }), stop), 'stop');
  assert.equal(capsuleAction(capsuleState({ ...on, room: true, roomAnswering: true }), stop), 'stop_room');
  assert.equal(capsuleAction(capsuleState({ ...on, draftText: 'x' }), stop), 'pass');
  assert.equal(capsuleAction(capsuleState({ ...on, sending: true }), { key: '.', metaKey: true, shiftKey: true }), 'pass');
});

test('the button and Return agree: click = plain Return (the circle never inserts a line); disabled does nothing', () => {
  for (const [, input] of ROWS) {
    const state = capsuleState(input);
    const click = capsuleClick(state);
    if (state.disabled) { assert.equal(click, 'none'); continue; }
    if (state.id === 'running_empty') assert.equal(click, 'stop');
    else if (state.id === 'room_answering') assert.equal(click, 'stop_room');
    else assert.equal(click, capsuleAction(state, ENTER));
  }
});

test('running classification is exactly today\'s busyComposerSubmitAction', () => {
  for (const draftText of ['', '  ', 'x']) for (const attachmentCount of [0, 1]) for (const canSteer of [true, false]) {
    const today = busyComposerSubmitAction({ sending: true, draftText, attachmentCount, canSteer });
    const id = capsuleState({ connected: true, sending: true, draftText, attachmentCount, canSteer }).id;
    assert.equal({ ignore: 'running_empty', steer: 'running_steer', queue: 'running_queue' }[today], id, JSON.stringify({ draftText, attachmentCount, canSteer }));
  }
});

test('codes for copy: labels, tooltips, accessible names, key shortcuts', () => {
  assert.equal(capsuleState({ connected: false }).tooltip, 'not_connected');
  assert.equal(capsuleState({ ...on, readOnlyTest: true }).tooltip, 'read_only');
  assert.equal(capsuleState({ ...on, agentGone: true }).tooltip, 'agent_gone');
  assert.equal(capsuleState({ ...on, sending: true }).aria, 'stop_reply');
  assert.equal(capsuleState({ ...on, sending: true }).keyshortcuts, 'Meta+Period');
  assert.equal(capsuleState({ ...on, sending: true, draftText: 'x' }).aria, 'steer_reply');
  assert.equal(capsuleState({ ...on, sending: true, draftText: 'x' }).smallStop, true);
  assert.equal(capsuleState({ ...on, room: true, roomAnswering: true }).aria, 'stop_room');
  assert.equal(capsuleState({ ...on, draftText: 'x' }).fill, 'signal');
  assert.equal(capsuleState({ ...on }).fill, 'signal-dim');
  assert.equal(capsuleState({ ...on, sending: true, steerInFlight: true }).busy, true);
  assert.ok(Object.isFrozen(capsuleState({})));
});
