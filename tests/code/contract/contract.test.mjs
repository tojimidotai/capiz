// The examples of the "Code" contract, seen from the page's side. `main.swift` checks the same files against the Swift types.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const commands = read('commands.json'), events = read('events.json'), errors = read('errors.json'), refused = read('refused.json');
const codes = new Set(errors.map((e) => e.code));

function* objects(value) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value)) yield value;
  for (const v of Object.values(value)) yield* objects(v);
}

test('every command has an example, and no payload has a key "op" (preload.js would take it for the command)', () => {
  for (const [name, examples] of Object.entries(commands)) {
    assert.match(name, /^code(\.[a-z]+)+$/);
    assert.ok(examples.length, name);
    for (const e of examples) {
      assert.deepEqual(Object.keys(e), ['payload', 'answer'], name);
      assert.ok(!('op' in e.payload), name);
    }
  }
  for (const e of refused) assert.ok(!('op' in e.payload), e.command);
});

test('every event says what it is', () => {
  for (const [name, examples] of Object.entries(events)) {
    assert.ok(examples.length, name);
    for (const e of examples) assert.equal(e.t, name);
  }
});

test('every error has a text, and only known codes are used', () => {
  assert.equal(codes.size, errors.length);
  for (const e of errors) assert.ok(e.text.length > 10 && (e.button === null || e.button.length > 2) && typeof e.details === 'boolean', e.code);
  for (const o of objects([commands, events])) {
    for (const key of ['error', 'code', 'copiesWhy']) if (typeof o[key] === 'string') assert.ok(codes.has(o[key]), o[key]);
  }
});

test('all kinds of items and questions, all phases and all step states are there', () => {
  const all = [...objects(events)];
  const seen = (key, of = all) => new Set(of.map((o) => o[key]).filter((v) => typeof v === 'string'));
  const need = (set, ...values) => { for (const v of values) assert.ok(set.has(v), v); };
  need(seen('kind', events.item.map((e) => e.item)), 'user', 'thinking', 'answer', 'step', 'notice', 'result');
  need(seen('state', events.item.map((e) => e.item)), 'writing', 'waiting', 'running', 'done', 'failed', 'refused', 'stopped', 'completed');
  need(seen('kind', events.ask.map((e) => e.ask)), 'approve', 'form', 'choose', 'confirm', 'text', 'plan');
  need(seen('phase', events.session.map((e) => e.session)),
    'asleep', 'starting', 'idle', 'saving', 'working', 'waiting', 'stopping', 'wrapping', 'restoring', 'broken');
});
