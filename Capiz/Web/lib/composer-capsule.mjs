// Capiz, Stage 3 (F2 s3-model): the composer's one action control (DESIGN-3 §7.3). Pure rules, no DOM.
//
// `capsuleState(input)` says what the control is (a circle when Return simply sends, a labelled pill whenever Return
// does something else, a split pill with a menu while a reply runs) and `capsuleAction(state, keys)` says what a key
// press does. The keydown handler and the button both use them, so Return and the visible control always agree.
// It wraps today's rules (lib/common.mjs `busyComposerSubmitAction`: steer / queue while a reply runs), so the
// classification of a running draft is exactly today's.
//
// Labels, tooltips and accessible names are codes (the copy lives in native/composer-strings.mjs, K1):
//   label:   send · stop · steer · queue · steering · new_chat
//   tooltip: not_connected · read_only · agent_gone · (none)
//   aria:    send · stop_reply · steer_reply · queue · stop_room · new_chat · steering
// Actions: send · steer · queue (send after this reply) · btw (ask a side question) · stop · stop_room ·
// room_queue (queue the next room message) · new_chat · newline (let the textarea insert it) · none (swallow the key)
// · pass (not ours: IME composition, other keys).

import { busyComposerSubmitAction } from './common.mjs';

export const CAPSULE_IDS = Object.freeze([
  'foreign_read_only', 'read_only', 'agent_gone', 'routine_results', 'not_connected',
  'room_answering', 'steer_in_flight', 'running_empty', 'running_steer', 'running_queue', 'idle_draft', 'idle_empty',
]);

const MENU = Object.freeze({
  running_steer: Object.freeze(['steer', 'queue', 'btw', '-', 'stop']),
  running_queue: Object.freeze(['queue', 'btw', '-', 'stop']),
});

// What each key does per situation (the §7.3 table). Return, ⌘Return (also Ctrl), ⌥Return. A dash in the table is
// 'none' (the key is swallowed so it neither sends nor inserts a line).
const KEYS = Object.freeze({
  foreign_read_only: { enter: 'none', meta: 'none', alt: 'none' },
  read_only: { enter: 'none', meta: 'none', alt: 'none' },
  agent_gone: { enter: 'none', meta: 'none', alt: 'none' },
  routine_results: { enter: 'new_chat', meta: 'none', alt: 'none' },
  not_connected: { enter: 'none', meta: 'none', alt: 'newline' },
  room_answering: { enter: 'room_queue', meta: 'none', alt: 'none' },
  steer_in_flight: { enter: 'none', meta: 'none', alt: 'none' },
  running_empty: { enter: 'none', meta: 'none', alt: 'none' },
  running_steer: { enter: 'steer', meta: 'steer', alt: 'queue' },
  running_queue: { enter: 'queue', meta: 'queue', alt: 'queue' },
  idle_draft: { enter: 'send', meta: 'send', alt: 'newline' },
  idle_empty: { enter: 'none', meta: 'none', alt: 'newline' },
});

function hasText(value) {
  return Boolean(String(value ?? '').trim());
}

/**
 * The control for the composer's situation. Input (all optional; DESIGN-3 §7.3): `{ connected, sending, draftText,
 * attachmentCount, canSteer, steerInFlight, room, roomAnswering, readOnlyTest, routineResults, foreignReadOnly,
 * agentGone, startupReady }` (`startupReady` defaults to true).
 * → `{ id, kind: 'circle'|'pill'|'split'|'notice', label, glyph, fill, disabled, busy, tooltip, aria, keyshortcuts,
 *      smallStop, menu, hasText, hasDraft }`.
 */
export function capsuleState(input = {}) {
  const value = input && typeof input === 'object' ? input : {};
  const text = hasText(value.draftText);
  const attachments = Math.max(0, Math.floor(Number(value.attachmentCount) || 0));
  const draft = text || attachments > 0;
  const sending = value.sending === true;
  const canSteer = value.canSteer !== false;
  const base = { hasText: text, hasDraft: draft, smallStop: false, menu: [], busy: false, tooltip: '', keyshortcuts: 'Enter' };
  const make = (id, fields) => Object.freeze({ id, ...base, ...fields, menu: Object.freeze([...(fields.menu || [])]) });

  if (value.foreignReadOnly === true) return make('foreign_read_only', { kind: 'notice', label: '', glyph: 'lock', fill: 'none', disabled: true, aria: '', keyshortcuts: '' });
  if (value.readOnlyTest === true) return make('read_only', { kind: 'circle', label: 'send', glyph: 'send', fill: 'signal-dim', disabled: true, tooltip: 'read_only', aria: 'send' });
  if (value.agentGone === true) return make('agent_gone', { kind: 'circle', label: 'send', glyph: 'send', fill: 'signal-dim', disabled: true, tooltip: 'agent_gone', aria: 'send' });
  if (value.routineResults === true) return make('routine_results', { kind: 'pill', label: 'new_chat', glyph: 'new-chat', fill: 'secondary', disabled: false, aria: 'new_chat' });
  if (value.connected !== true || value.startupReady === false) {
    return make('not_connected', { kind: 'circle', label: 'send', glyph: 'send', fill: 'signal-dim', disabled: true, tooltip: 'not_connected', aria: 'send' });
  }
  if (value.room === true && value.roomAnswering === true) {
    return make('room_answering', { kind: 'pill', label: 'stop', glyph: 'stop', fill: 'secondary', disabled: false, aria: 'stop_room', keyshortcuts: 'Meta+Period' });
  }
  if (sending && value.steerInFlight === true) {
    return make('steer_in_flight', { kind: 'pill', label: 'steering', glyph: 'spinner', fill: 'accent', disabled: true, busy: true, aria: 'steering', keyshortcuts: '' });
  }
  if (sending) {
    const action = busyComposerSubmitAction({ sending: true, draftText: value.draftText, attachmentCount: attachments, canSteer });
    if (action === 'ignore') return make('running_empty', { kind: 'pill', label: 'stop', glyph: 'stop', fill: 'secondary', disabled: false, aria: 'stop_reply', keyshortcuts: 'Meta+Period' });
    if (action === 'steer') return make('running_steer', { kind: 'split', label: 'steer', glyph: 'steer', fill: 'accent', disabled: false, aria: 'steer_reply', smallStop: true, menu: MENU.running_steer });
    return make('running_queue', { kind: 'split', label: 'queue', glyph: 'queue', fill: 'accent', disabled: false, aria: 'queue', smallStop: true, menu: MENU.running_queue });
  }
  if (draft) return make('idle_draft', { kind: 'circle', label: 'send', glyph: 'send', fill: 'signal', disabled: false, aria: 'send' });
  return make('idle_empty', { kind: 'circle', label: 'send', glyph: 'send', fill: 'signal-dim', disabled: true, aria: 'send' });
}

/**
 * What a key does in `state` (a `capsuleState` result, or its input). `keys` = a KeyboardEvent or `{ key, shiftKey,
 * altKey, metaKey, ctrlKey, isComposing, keyCode }`. IME composition (isComposing, or Safari's keyCode 229) and keys
 * other than Return are 'pass'. Shift+Return is 'newline' (except on the read-only notice). ⌘. is 'stop' / 'stop_room'
 * while something runs.
 */
export function capsuleAction(state = {}, keys = {}) {
  const capsule = state && typeof state.id === 'string' && KEYS[state.id] ? state : capsuleState(state);
  const event = keys && typeof keys === 'object' ? keys : {};
  if (event.isComposing === true || event.keyCode === 229) return 'pass';
  if (event.key === '.' && event.metaKey === true && !event.altKey && !event.shiftKey && !event.ctrlKey) {
    if (capsule.id === 'room_answering') return 'stop_room';
    if (['running_empty', 'running_steer', 'running_queue', 'steer_in_flight'].includes(capsule.id)) return 'stop';
    return 'pass';
  }
  if (event.key !== 'Enter') return 'pass';
  if (event.shiftKey === true) return capsule.id === 'foreign_read_only' ? 'none' : 'newline';
  const row = KEYS[capsule.id];
  let action;
  if (event.metaKey === true || event.ctrlKey === true) action = row.meta;
  else if (event.altKey === true) action = row.alt;
  else action = row.enter;
  if (action === 'room_queue' && !capsule.hasText) return 'none';
  return action;
}

/** What a click on the control's main part does (the same action as plain Return, except the circle never inserts a
 *  line). Disabled controls do nothing. */
export function capsuleClick(state = {}) {
  const capsule = state && typeof state.id === 'string' && KEYS[state.id] ? state : capsuleState(state);
  if (capsule.disabled) return 'none';
  if (capsule.id === 'running_empty') return 'stop';
  if (capsule.id === 'room_answering') return 'stop_room';
  const action = KEYS[capsule.id].enter;
  return action === 'newline' ? 'none' : action;
}

/** The menu (▾ part or right-click) item ids for a state: action ids plus '-' separators; [] when there is none. */
export function capsuleMenu(state = {}) {
  const capsule = state && typeof state.id === 'string' && KEYS[state.id] ? state : capsuleState(state);
  return [...capsule.menu];
}
