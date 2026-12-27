// P-conn: the account-operation reducer (connections.md §2.5): highest seq wins, broadcasts strip connect_url and
// connection_id (kept from the reply), a link is dropped once its row leaves 'initiated', and the sheet's phases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reduceOperation, mergeTarget, operationPhase, isConnectorError } from '../../../../Capiz/Web/studio/pages/connections/connect-flow.mjs';

const reply = { op_id: 'op1', seq: 2, deadline_at: 100, settled: false, settled_at: null, settled_by: null,
  targets: [{ name: 'mail', kind: 'connector', action: 'connect', state: 'initiated', resolved: false, connect_url: 'https://vendor/x', connection_id: 'ca_1' }] };
const event = (seq, state, extra = {}) => ({ op_id: 'op1', seq, deadline_at: 100, settled: false, settled_at: null, settled_by: null, owner: { type: 'account' },
  targets: [{ name: 'mail', kind: 'connector', action: 'connect', state, resolved: state === 'connected' }], ...extra });

test('a reply is accepted into an empty slot and keeps its link', () => {
  const { op, accepted } = reduceOperation(null, reply, 'reply');
  assert.equal(accepted, true);
  assert.equal(op.targets[0].connect_url, 'https://vendor/x');
  assert.equal(op.targets[0].connection_id, 'ca_1');
  assert.equal(op.settled, false);
});

test('a broadcast with the same or a lower seq is stale; a reply with the same seq is not', () => {
  let { op } = reduceOperation(null, reply, 'reply');
  assert.equal(reduceOperation(op, event(2, 'initiated'), 'event').accepted, false);
  assert.equal(reduceOperation(op, event(1, 'pending'), 'event').accepted, false);
  assert.equal(reduceOperation(op, { ...reply }, 'reply').accepted, true);
  assert.equal(reduceOperation(op, { ...reply, seq: 1 }, 'reply').accepted, false);
  ({ op } = reduceOperation(op, event(3, 'initiated'), 'event'));
  assert.equal(op.seq, 3);
});

test('a broadcast that strips the link keeps the stored one while the row still waits', () => {
  let { op } = reduceOperation(null, reply, 'reply');
  ({ op } = reduceOperation(op, event(3, 'initiated', { target: 'mail', from: 'initiated', to: 'initiated', actor: 'user' }), 'event'));
  assert.equal(op.targets[0].connect_url, 'https://vendor/x');
  assert.equal(op.targets[0].connection_id, 'ca_1');
});

test('the link is spent once the row leaves initiated; the account id stays', () => {
  let { op } = reduceOperation(null, reply, 'reply');
  ({ op } = reduceOperation(op, event(3, 'failed', { target: 'mail', from: 'initiated', to: 'failed' }), 'event'));
  assert.equal(op.targets[0].connect_url, null);
  assert.equal(op.targets[0].connection_id, 'ca_1');
  // Try again: a fresh reply brings a new link
  ({ op } = reduceOperation(op, { ...reply, seq: 5, targets: [{ ...reply.targets[0], connect_url: 'https://vendor/y' }] }, 'reply'));
  assert.equal(op.targets[0].connect_url, 'https://vendor/y');
});

test('a broadcast that arrives before the reply is merged with the reply later', () => {
  let { op } = reduceOperation(null, event(2, 'initiated'), 'event');
  assert.equal(op.targets[0].connect_url, null);
  ({ op } = reduceOperation(op, reply, 'reply'));
  assert.equal(op.targets[0].connect_url, 'https://vendor/x');
});

test('frames for another operation are ignored', () => {
  const { op } = reduceOperation(null, reply, 'reply');
  assert.equal(reduceOperation(op, { ...event(9, 'connected'), op_id: 'op2' }, 'event').accepted, false);
  assert.equal(reduceOperation(op, null, 'event').accepted, false);
  assert.equal(reduceOperation(op, { seq: 9 }, 'event').accepted, false);
});

test('settle frames: settled flag from settled_at, settled_by kept', () => {
  let { op } = reduceOperation(null, reply, 'reply');
  ({ op } = reduceOperation(op, event(4, 'connected'), 'event'));
  ({ op } = reduceOperation(op, { ...event(5, 'connected'), settled_at: 123, settled_by: 'all_resolved' }, 'event'));
  assert.equal(op.settled, true);
  assert.equal(op.settled_by, 'all_resolved');
  assert.equal(operationPhase(op, 'mail').phase, 'connected');
});

test('mergeTarget keeps unknown fields and prefers the new link', () => {
  assert.deepEqual(mergeTarget({ name: 'a', state: 'initiated', connect_url: 'u1', connection_id: 'c1' }, { name: 'a', state: 'initiated', connect_url: 'u2' }),
    { name: 'a', state: 'initiated', connect_url: 'u2', connection_id: 'c1' });
  assert.equal(mergeTarget(null, { name: 'a', state: 'pending' }).connect_url, null);
});

test('phases for the sheet', () => {
  const op = (state, extra = {}) => ({ op_id: 'x', seq: 1, settled: false, settled_by: null, targets: [{ name: 'mail', state }], ...extra });
  assert.equal(operationPhase(null).phase, 'minting');
  assert.equal(operationPhase(op('pending')).phase, 'minting');
  assert.equal(operationPhase(op('initiated')).phase, 'waiting');
  assert.equal(operationPhase(op('failed')).phase, 'failed');
  assert.equal(operationPhase(op('expired')).phase, 'expired');
  assert.equal(operationPhase(op('connected')).phase, 'connected');
  assert.equal(operationPhase(op('not_connected', { settled: true, settled_by: 'continue' })).phase, 'stopped');
  assert.equal(operationPhase(op('not_connected', { settled: true, settled_by: 'deadline' })).phase, 'deadline');
  assert.equal(operationPhase(op('not_connected', { settled: true, settled_by: 'all_resolved' })).phase, 'failed');
  assert.equal(operationPhase(op('skipped')).phase, 'stopped');
});

test('connector refusals are matched by data.reason', () => {
  assert.equal(isConnectorError({ reason: 'LINK_STILL_VALID' }, 'LINK_STILL_VALID'), true);
  assert.equal(isConnectorError({ detail: { reason: 'ALIAS_TAKEN' } }, 'ALIAS_TAKEN'), true);
  assert.equal(isConnectorError({ reason: 'X' }, 'ALIAS_TAKEN'), false);
});
