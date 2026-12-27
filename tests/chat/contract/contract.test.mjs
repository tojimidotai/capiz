// The examples of the "Chat" contract, seen from the page's side. `main.swift` checks the same files against the Swift types.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const [commands, shapes, events, errors, refused, marks] = ['commands', 'shapes', 'events', 'errors', 'refused', 'marks'].map((n) => read(`${n}.json`));
const codes = new Set(errors.map((e) => e.code));

/** "=Chat" is the first example of that shape, "=Chat/1" the next; "=repeat", "=list" and "=units" are written out. The same as in kit/Check.swift. */
function expand(value) {
  if (typeof value === 'string' && value.startsWith('=')) {
    const [name, at = '0'] = value.slice(1).split('/');
    assert.ok(shapes[name] && Number(at) in shapes[name], `no shape ${value}`);
    return expand(shapes[name][at]);
  }
  if (Array.isArray(value)) return value.map(expand);
  if (!value || typeof value !== 'object') return value;
  if ('=repeat' in value) return value['=repeat'][0].repeat(value['=repeat'][1]);
  if ('=units' in value) return String.fromCharCode(...value['=units']);
  if ('=list' in value) return Array(value['=list'][1]).fill(expand(value['=list'][0]));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v)]));
}
function* objects(value) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value)) yield value;
  for (const v of Object.values(value)) yield* objects(v);
}
const all = [...objects(expand([Object.values(shapes), events, Object.values(commands).map((c) => c.examples)]))];
const seen = (key, of = all) => new Set(of.map((o) => o[key]).filter((v) => typeof v === 'string'));
const need = (set, ...values) => { for (const v of values) assert.ok(set.has(v), v); };

test('every command has an example, and no payload has a key "op" (preload.js would take it for the command)', () => {
  assert.equal(Object.keys(commands).length, 37);
  for (const [name, c] of Object.entries(commands)) {
    assert.match(name, /^chat(\.[a-z]+)+$/);
    assert.deepEqual(Object.keys(c), ['from', 'gate', 'examples'], name);
    need(new Set(['both', 'main', 'window']), c.from);
    need(new Set(['none', 'here', 'click']), c.gate);
    assert.ok(c.examples.length, name);
    for (const e of c.examples) {
      assert.ok('with' in e && 'answer' in e && !('op' in expand(e.with)), name);
      assert.equal(typeof expand(e.answer), 'object', name);
    }
  }
});

test('every event says what it is', () => {
  for (const [name, examples] of Object.entries(events)) {
    assert.ok(examples.length, name);
    for (const e of examples) assert.equal(e.t, name);
  }
});

test('every error has a text and a button that leads somewhere, and only known codes are used', () => {
  assert.equal(codes.size, errors.length);
  for (const e of errors) {
    assert.ok(e.text.length > 10 && typeof e.details === 'boolean', e.code);
    assert.equal(e.button === null, e.do === null, e.code);
    if (e.do) assert.ok(e.do in commands || ['page:model', 'page:edit', 'page:again'].includes(e.do), e.do);
    assert.ok(!/[\u2013\u2014!]/.test(e.text), e.code);
  }
  for (const o of all) for (const key of ['error', 'code']) if (typeof o[key] === 'string') assert.ok(codes.has(o[key]), o[key]);
});

test('all roles, phases, ends, states and kinds are there', () => {
  need(seen('role'), 'user', 'model');
  need(seen('phase'), 'idle', 'waiting', 'starting', 'reading', 'thinking', 'writing', 'searching', 'opening', 'stopping');
  need(seen('end'), 'done', 'length', 'stopped', 'cut', 'error', 'closed');
  need(seen('state', shapes.File.map(expand)), 'reading', 'ready', 'failed');
  need(seen('kind', shapes.File.map(expand)), 'pdf', 'picture', 'document', 'text');
  need(seen('state', shapes.Omlx.map(expand)), 'ready', 'searching', 'off', 'missing', 'needs-key', 'bad-key', 'loading');
});

test('ids look like ids, and places are numbers that belong together', () => {
  for (const o of all) {
    if (o.ver) assert.ok(o.ver.at >= 1 && o.ver.at <= o.ver.of && o.ver.of === o.ver.ids.length && o.ver.ids[o.ver.at - 1] === o.id, o.id);
    if (typeof o.message === 'string' && 'chat' in o) assert.match(o.message, /^[A-Za-z0-9-]{1,64}$/);
  }
});

test('refused payloads say why, belong to known commands, and are all wrong', () => {
  assert.ok(refused.length > 380);
  for (const r of refused) {
    assert.ok(r.why && r.payload && typeof r.payload === 'object', r.command);
    assert.ok(r.command in commands || ['unknown command', 'other bridge', 'no command'].includes(r.why), r.command);
    expand(r.payload);
  }
  for (const [name, c] of Object.entries(commands)) {
    if (c.from !== 'window') assert.ok(refused.some((r) => r.command === name), `${name}: nothing refused`);
    if (c.from === 'main') assert.ok(refused.some((r) => r.command === name && r.window), `${name}: not refused in a small window`);
  }
});

test('nothing speaks of what is gone, and what came is there', () => {
  const words = JSON.stringify([commands, shapes, events, errors]);
  for (const gone of ['ssistant', 'askWeb', 'asking', 'web.answer', '"ask"']) assert.ok(!words.includes(gone), gone);
  const chats = shapes.Chat.map(expand);
  assert.ok(chats.every((c) => typeof c.temporary === 'boolean') && chats.some((c) => c.temporary) && chats.some((c) => !c.temporary));
  const pictures = shapes.Source.map(expand).flatMap((s) => s.pictures ?? []);
  assert.deepEqual(pictures.map((p) => p.k), [1, 2]);
  assert.ok(pictures.every((p) => typeof p.alt === 'string' && p.w >= 200 && p.h >= 200 && Math.max(p.w, p.h) <= 1200));
});

test('what the page has to do with a link before it sends it does what ChatText does', () => {
  // engine.mjs needs the same line (README of the kit)
  const link = (href) => { try { return new URL(href).href; } catch { return ''; } };
  assert.equal(link('https://de.example/Größe a?q=ä#ü'), 'https://de.example/Gr%C3%B6%C3%9Fe%20a?q=%C3%A4#%C3%BC');
  assert.equal(link('https://\u0430.example/\u202ex'), 'https://xn--80a.example/%E2%80%AEx');
});

test('the marks of the model are found, with the letters of ChatMark', () => {
  const source = readFileSync(new URL('../../../Capiz/Sources/App/ChatTypes.swift', import.meta.url), 'utf8');
  const one = JSON.parse(source.match(/static let one = (".*")/)[1]);
  assert.ok(source.includes('static let group = "\\\\[" + one + "(?: ?[,;] ?" + one + ")*\\\\]"'));
  const group = `\\[${one}(?: ?[,;] ?${one})*\\]`;
  for (const { text, marks: wanted } of marks) {
    const found = [...text.matchAll(new RegExp(group, 'g'))]
      .flatMap(([bracket]) => [...bracket.matchAll(new RegExp(one, 'g'))].map((m) => (m[4] ? `w${m[4]}${m[5] ? ` i${m[5]}` : ''}` : `d${m[2]}${m[3] ? ` p${m[3]}` : ''}`)));
    assert.deepEqual(found, wanted, text);
  }
});

test('the rich answer that the page can load is the one of the kit', async () => {
  const { default: rich } = await import('../web/rich.mjs');
  assert.equal(rich, readFileSync(new URL('../kit/sample/rich.md', import.meta.url), 'utf8'));
});
