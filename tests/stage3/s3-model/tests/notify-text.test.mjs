// F2 s3-model: lib/notify-text.mjs against the shared fixture (tests/stage3/fixtures/notify-text.json, also read by
// NotifyText.swift's tests), plus the rules the fixture can't express. Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nt from '../../../../Capiz/Web/lib/notify-text.mjs';
import { graphemes } from '../../../../Capiz/Web/lib/team-model.mjs';

const fixture = JSON.parse(readFileSync(new URL('../../fixtures/notify-text.json', import.meta.url), 'utf8'));

test('fixture shape', () => {
  assert.equal(fixture.version, 1);
  for (const section of ['clean', 'preview', 'program', 'notices']) assert.ok(fixture[section].length >= 10, section);
  const ids = Object.values(fixture).filter(Array.isArray).flat().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'ids unique');
});

for (const c of fixture.clean) test(`clean ${c.id}`, () => assert.equal(nt.cleanNotifyText(c.input), c.expect));
for (const c of fixture.preview) {
  test(`preview ${c.id}`, () => {
    const out = nt.previewText(c.input);
    assert.equal(out.text, c.expect);
    assert.equal(out.redactions > 0, c.redacted);
  });
}
for (const c of fixture.program) test(`program ${c.id}`, () => assert.equal(nt.approvalProgram(c.command), c.expect));
for (const c of fixture.notices) {
  test(`notice ${c.id}`, () => {
    const out = nt.buildNotification(c.kind, c.input, { preview: c.preview });
    assert.deepEqual({ kind: out.kind, title: out.title, subtitle: out.subtitle, body: out.body }, c.expect);
  });
}

test('the DESIGN-3 §14 minimum set is removed from every notice part', () => {
  const minimum = ['\u0000', '\u001F', '\u007F', '\u0080', '\u009F', '\u202A', '\u202E', '\u2066', '\u2069', '\u200B', '\u200F', '\u2060', '\uFEFF', '\u{E0000}', '\u{E0041}', '\u{E007F}'];
  for (const char of minimum) {
    const out = nt.buildNotification('reply', { agent: `Bu${char}mble`, chatTitle: `Pl${char}an`, text: `he${char}llo` });
    assert.deepEqual([out.title, out.subtitle, out.body], ['Bumble replied', 'Plan', 'hello'], `U+${char.codePointAt(0).toString(16)}`);
  }
});

test('approvals never show arguments, paths or environment', () => {
  const secret = 'API_TOKEN=supersecretvalue123 /opt/tools/deploy --password hunter2 --host prod.internal ~/.ssh/id_rsa';
  const out = nt.buildNotification('approval', { agent: 'Bumble', command: secret });
  assert.equal(out.body, 'Bumble wants to run `deploy`');
  for (const leak of ['supersecret', 'hunter2', 'prod.internal', '/opt', 'ssh', 'API_TOKEN']) assert.ok(!JSON.stringify(out).includes(leak), leak);
});

test('caps are grapheme clusters with an ellipsis; preview modes hide names and text', () => {
  const long = nt.buildNotification('reply', { agent: 'B', chatTitle: '\u{1F600}'.repeat(100), text: 'e\u0301'.repeat(500) });
  assert.equal(graphemes(long.subtitle).length, 64);
  assert.ok(long.subtitle.endsWith('…'));
  assert.equal(graphemes(long.body).length, 140);
  const none = nt.buildNotification('approval', { agent: 'Bumble', command: 'curl x' }, { preview: 'none' });
  assert.deepEqual([none.title, none.subtitle, none.body], ['Capiz', '', 'You have an update']);
  const chat = nt.buildNotification('results', { routine: 'Backup', text: 'token=abcdef123456' }, { preview: 'chat' });
  assert.deepEqual([chat.title, chat.body], ['Routine result: Backup', 'New result']);
  assert.equal(nt.buildNotification('reply', { agent: 'B', text: 'x' }, { preview: 'bogus' }).body, 'x', 'unknown mode → short');
});

test('gate kinds; unknown kinds; huge input is bounded', () => {
  assert.equal(nt.gateKindOf('approval'), 'prompt');
  assert.equal(nt.gateKindOf('clarify'), 'prompt');
  assert.equal(nt.gateKindOf('reply'), 'reply');
  assert.equal(nt.gateKindOf('weird'), 'results');
  assert.equal(nt.buildNotification('weird', { routine: 'R' }).kind, 'results');
  const started = Date.now();
  const out = nt.buildNotification('reply', { agent: 'B'.repeat(1_000_000), text: '*'.repeat(1_000_000) + 'a'.repeat(1_000_000) });
  assert.ok(Date.now() - started < 2000, 'fast on megabyte input');
  assert.ok(graphemes(out.body).length <= 140);
  assert.equal(nt.notifyName({ name: 'bumble', ui_meta: { 'hermes-bots': { title: 'Bumble' } } }), 'Bumble');
});

test('redaction counts and the shared mask', () => {
  const { text, count } = nt.redactNotifyText('a sk-ant-api03-ABCDEFGHIJKLMNOP b ghp_' + 'x'.repeat(36) + ' c');
  assert.equal(text, 'a ••• b ••• c');
  assert.equal(count, 2);
  assert.equal(nt.redactNotifyText('nothing secret here').count, 0);
  assert.equal(nt.MASK, '•••');
});
