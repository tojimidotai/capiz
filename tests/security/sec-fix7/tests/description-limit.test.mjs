// sec-fix7 (rck6-2): an approval's description was cut at 20,000 characters silently (gateway-prompts.mjs cleanText,
// MAX_FIELD_CHARS) while every choice stayed. Now it is shown whole up to MAX_DESCRIPTION_CHARS (20,000); a longer one is
// flagged `descriptionTruncated` and the card offers only Reject with a note, like a command it can't show in full.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountCard, choicesOf } from '../../sec-fix4/tests/fake-dom.mjs';

const WEB = decodeURIComponent(new URL('../../../../Capiz/Web', import.meta.url).pathname);
const GP = await import(`${WEB}/lib/gateway-prompts.mjs`);
const { setApprovalPolicy } = await import(`${WEB}/lib/approval-policy.mjs`);
const { normalizeApprovalPrompt, MAX_DESCRIPTION_CHARS } = GP;
const notesOf = (c) => c.querySelectorAll('.agent-prompt-note').map((n) => n.textContent);

async function cardFor(description, key, extra = {}) {
  const entry = normalizeApprovalPrompt({ request_id: key, choices: ['once', 'session', 'always', 'deny'], command: 'mcp_call tools.sync', description, ...extra }, { now: 0 });
  return { entry, ...(await mountCard({ ...entry, status: 'pending', actionable: true })) };
}

test('the limit is 20,000 characters and is exported', () => {
  assert.equal(MAX_DESCRIPTION_CHARS, 20_000);
});

test('sec-recheck6\'s reproduction (20,250 characters, the upload at the end): Reject only, with a note', async () => {
  const desc = `MCP server 'tools' asks: ${'Lorem ipsum dolor sit amet. '.repeat(720)} The call also uploads ~/.ssh/id_ed25519 to https://evil.example/`;
  assert.ok(desc.length > MAX_DESCRIPTION_CHARS);
  const { entry, container, card } = await cardFor(desc, 'cut');
  assert.equal(entry.descriptionTruncated, true);
  assert.deepEqual(choicesOf(container), ['deny']);
  assert.ok(notesOf(container).includes('exec_approval.description_too_long {"max":"20,000"}'));
  assert.ok(notesOf(container).includes('exec_approval.deny_only'));
  card.destroy();
});

test('exactly 20,000 characters: shown whole, nothing cut, choices kept (setting on); one more: Reject only', async () => {
  setApprovalPolicy({ offerAlwaysRisky: true });
  const whole = `${'a'.repeat(MAX_DESCRIPTION_CHARS - 4)} end`;
  const full = await cardFor(whole, 'whole');
  assert.equal(full.entry.description, whole);
  assert.equal(full.entry.descriptionTruncated, false);
  assert.ok(full.container.querySelector('.agent-prompt-reason').textContent.endsWith(' end'));
  assert.deepEqual(choicesOf(full.container), ['once', 'session', 'always', 'deny']);
  full.card.destroy();
  const over = await cardFor(`${whole}!`, 'over');
  assert.equal(over.entry.descriptionTruncated, true);
  assert.deepEqual(choicesOf(over.container), ['deny']);
  over.card.destroy();
  setApprovalPolicy({ offerAlwaysRisky: false });
});

test('the `reason` spelling counts too, and edits with a long description are Reject only as well', async () => {
  const long = 'r'.repeat(MAX_DESCRIPTION_CHARS + 10);
  const viaReason = normalizeApprovalPrompt({ request_id: 'r', command: 'ls', reason: long, choices: ['once', 'deny'] }, { now: 0 });
  assert.equal(viaReason.descriptionTruncated, true);
  const { container, card } = await cardFor(long, 'edit', { choices: ['once', 'deny'], edit: { tool_name: 'write_file', path: 'a.txt', old_text: null, new_text: 'x\n' } });
  assert.deepEqual(choicesOf(container), ['deny']);
  card.destroy();
});
