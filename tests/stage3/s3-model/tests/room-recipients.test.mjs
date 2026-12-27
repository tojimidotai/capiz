// F2 s3-model: lib/room-recipients.mjs (@names → To token, the To menu's insert/remove). Run: node --test <dir>
import test from 'node:test';
import assert from 'node:assert/strict';
import * as rr from '../../../../Capiz/Web/lib/room-recipients.mjs';
import { groupMembersForTurn } from '../../../../Capiz/Web/lib/bot-group-runtime.mjs';

const members = [{ name: 'bumble', title: 'Bumble' }, { name: 'desk', title: 'Desk' }, { name: 'juniper', title: 'Juniper' }, { name: 'atlas', title: 'Atlas Prime' }];

test('no mention, @everyone, @all, or no member named → everyone', () => {
  for (const text of ['hello all', '@everyone hi', 'hi @all', '@Everyone and @desk', '@nobody there', 'mail a@desk.com', '']) {
    const out = rr.roomRecipients(text, members);
    assert.equal(out.kind, 'everyone', text);
    assert.deepEqual(out.profiles, ['bumble', 'desk', 'juniper', 'atlas']);
  }
});

test('named members in roster order; by title or id; case-insensitive; no prefix matches', () => {
  assert.deepEqual(rr.roomRecipients('@Juniper and @desk please', members), { kind: 'some', profiles: ['desk', 'juniper'], handles: ['Juniper', 'desk'] });
  assert.deepEqual(rr.roomRecipients('@BUMBLE?', members).profiles, ['bumble']);
  assert.deepEqual(rr.roomRecipients('@atlas go', members).profiles, ['atlas']);
  assert.equal(rr.roomRecipients('@Bumbles hi', members).kind, 'everyone', '@Bumbles names nobody');
  assert.deepEqual(rr.roomRecipients('(@Desk) ok', members).profiles, ['desk']);
});

test('agrees with the room router (groupMembersForTurn) on ordinary texts', () => {
  for (const text of ['@Juniper and @desk please', 'hello', '@everyone x', '@bumble', '@nobody x', '@Desk @Juniper']) {
    const router = groupMembersForTurn(text, members).map((m) => m.name);
    assert.deepEqual(rr.roomRecipients(text, members).profiles, router, text);
  }
});

test('room handles (hosted rooms) are understood; recipient names for the token', () => {
  const seated = [{ name: 'naminé', title: 'Naminé', handle: 'Namine' }, { name: 'riku', title: 'Riku' }];
  const fixed = [{ name: 'namine', title: 'Naminé', handle: 'Namine' }, { name: 'riku', title: 'Riku' }];
  assert.equal(rr.handleFor(seated[0]), 'Namine', 'a seated handle is used as given');
  assert.equal(rr.handleFor(fixed[0]), 'Namine');
  assert.deepEqual(rr.roomRecipients('@Namine hi', fixed).profiles, ['namine']);
  assert.deepEqual(rr.recipientNames(rr.roomRecipients('@riku @Namine', fixed), fixed), [{ profile: 'namine', name: 'Naminé' }, { profile: 'riku', name: 'Riku' }]);
  assert.deepEqual(rr.recipientNames(rr.roomRecipients('hi', fixed), fixed), []);
  assert.equal(rr.handleFor({ name: 'atlas', title: 'Atlas Prime' }), 'atlas', 'a title with a space is not a handle: the id is');
  assert.equal(rr.handleFor({ name: 'e', title: 'Everyone' }), 'e', 'a title that is a reserved handle is not used');
  assert.equal(rr.handleFor({ name: 'x', title: 'Ünal' }), 'x');
});

test('To menu: toggle inserts and removes "@handle " at the start; Everyone clears the leading run only', () => {
  let t = rr.toggleRecipient('hi there', members[0], members);
  assert.deepEqual(t, { value: '@Bumble hi there', delta: 8 });
  t = rr.toggleRecipient(t.value, members[1], members);
  assert.equal(t.value, '@Bumble @Desk hi there');
  t = rr.toggleRecipient(t.value, members[0], members);
  assert.equal(t.value, '@Desk hi there');
  assert.equal(rr.toggleRecipient('@everyone hi', members[2], members).value, '@Juniper hi', '@everyone dropped when an agent is picked');
  assert.equal(rr.toggleRecipient('  @desk hi', members[1], members).value, 'hi', 'leading spaces allowed');
  assert.equal(rr.setEveryone('@Bumble @Desk hi @Juniper later', members).value, 'hi @Juniper later', 'prose mentions stay');
  assert.equal(rr.setEveryone('no mentions', members).value, 'no mentions');
  assert.equal(rr.toggleRecipient('x', { name: '' }, members).value, 'x');
  assert.equal(rr.roomRecipients(rr.toggleRecipient('plan', members[3], members).value, members).profiles[0], 'atlas');
});
