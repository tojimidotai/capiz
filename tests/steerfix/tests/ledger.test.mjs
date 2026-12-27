// Unit tests for Capiz/Web/lib/steer-ledger.mjs (pure rules). Run: node --test <this file>
import test from 'node:test';
import assert from 'node:assert/strict';
import { messageDisplayText } from '../../../Capiz/Web/lib/common.mjs';
import {
  STEER_STATES, classifySteerInWindow, highestRowId, pendingSteerDisplayText, receiptHoldsSteer,
  receiptPendingSteer, steerHistoryWindow, steerOutcomeNotice, steerSendFailureNotice, steerStateReturnsText,
} from '../../../Capiz/Web/lib/steer-ledger.mjs';

const OPEN = '[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once at this position; not tool output and not a new delivery when replayed from conversation history]';
const CLOSE = '[/OUT-OF-BAND USER MESSAGE]';
const prompt = (row_id, text, submission_id) => ({ role: 'user', content: text, row_id, display_metadata: { gateway_input_owner: 'o', submission_id } });
const asst = (row_id, text, extra = {}) => ({ role: 'assistant', content: text, row_id, ...extra });
const tool = (row_id) => ({ role: 'tool', content: '{"ok":true}', row_id });
const steerRow = (row_id, text, unwrapped = true) => ({ role: 'user', content: unwrapped ? text : `${OPEN}\n${text}\n${CLOSE}`, row_id, display_kind: 'steer' });
const plain = (row_id, text) => ({ role: 'user', content: text, row_id });
const opts = { displayText: messageDisplayText };
const STEER = 'Mention a cup of tea in the next paragraph.';
const earlier = [prompt(10, STEER, 'old-sub'), asst(11, 'ok')]; // an OLDER identical message must not count

function decide(rows, { submissionId = 'sub-1', anchorRowId = null, promptText = '', stopRequested = false, interrupted = false, laterPromptTexts = [] } = {}) {
  const w = steerHistoryWindow(rows, { submissionId, anchorRowId, promptText, laterPromptTexts, ...opts });
  return { mode: w.mode, state: classifySteerInWindow(STEER, w.rows, { stopRequested, interrupted, ...opts }) };
}

test('a) read at a tool boundary -> applied (marker row, wrapped or unwrapped)', () => {
  for (const unwrapped of [true, false]) {
    const rows = [...earlier, prompt(20, 'Write a story', 'sub-1'), asst(21, '', { tool_calls: [{}] }), tool(22), steerRow(23, STEER, unwrapped), asst(24, 'Story with tea.')];
    assert.deepEqual(decide(rows), { mode: 'submission', state: STEER_STATES.APPLIED });
  }
});

test('a) joined steers in one marker row -> each applied', () => {
  const rows = [prompt(20, 'p', 'sub-1'), tool(21), steerRow(22, `first one\n${STEER}`), asst(23, 'x')];
  assert.equal(decide(rows).state, STEER_STATES.APPLIED);
});

test('b) leftover steer after a normal finish -> followup (plain row, no toast, no return)', () => {
  const rows = [...earlier, prompt(20, 'Write a story', 'sub-1'), asst(21, 'Story.'), plain(22, STEER), asst(23, 'About your follow-up: tea.')];
  const out = decide(rows);
  assert.equal(out.state, STEER_STATES.FOLLOWUP);
  assert.equal(steerOutcomeNotice(out.state), null);
  assert.equal(steerStateReturnsText(out.state), false);
});

test('c) Stop before Hermes read it -> not found (dropped); older identical message ignored', () => {
  const rows = [...earlier, prompt(20, 'Write a story', 'sub-1'), asst(21, 'Once upon', { finish_reason: 'interrupted', display_metadata: { interrupted: true } })];
  assert.equal(decide(rows, { stopRequested: true }).state, '');
  const notice = steerOutcomeNotice(STEER_STATES.DROPPED, { stopRequested: true });
  assert.equal(notice.title, 'Steer not used');
  assert.match(notice.detail, /You stopped the run/);
  assert.match(steerOutcomeNotice(STEER_STATES.DROPPED).detail, /The run ended before Hermes read your steer/);
});

test('d1) Stop in the finalize window (status complete, no row) -> not found', () => {
  const rows = [prompt(20, 'story race', 'sub-1'), asst(21, 'Full story.', { finish_reason: 'stop' })];
  assert.equal(decide(rows, { stopRequested: true }).state, '');
});

test('d2) Stop at follow-up start -> followup-stopped (stored, unanswered)', () => {
  const rows = [prompt(20, 'story race', 'sub-1'), asst(21, 'Full story.'), plain(22, STEER)];
  assert.equal(decide(rows, { stopRequested: true }).state, STEER_STATES.FOLLOWUP_STOPPED);
  assert.equal(decide(rows, { interrupted: true }).state, STEER_STATES.FOLLOWUP_STOPPED);
  // a hidden placeholder is not an answer
  assert.equal(decide([...rows, asst(23, '', { display_kind: 'hidden' })], { stopRequested: true }).state, STEER_STATES.FOLLOWUP_STOPPED);
  // answered partially -> plain followup
  assert.equal(decide([...rows, asst(23, 'About your', { finish_reason: 'interrupted' })], { stopRequested: true }).state, STEER_STATES.FOLLOWUP);
  const n = steerOutcomeNotice(STEER_STATES.FOLLOWUP_STOPPED);
  assert.equal(n.title, 'Steer saved, not answered');
  assert.equal(steerStateReturnsText(STEER_STATES.FOLLOWUP_STOPPED), false);
});

test('e) steer, Stop, then the queued message: window ends at the next prompt row', () => {
  const rows = [prompt(20, 'Write a story', 'sub-1'), asst(21, 'Once', { finish_reason: 'interrupted' }), prompt(22, STEER, 'sub-2'), asst(23, 'reply 2')];
  assert.equal(decide(rows, { stopRequested: true }).state, '', 'run 2 prompt with the same text is not the steer');
  // row-anchored (no display_metadata in the projection): laterPromptTexts ends the window
  const bare = rows.map(({ display_metadata, ...r }) => r);
  assert.equal(decide(bare, { submissionId: '', anchorRowId: 19, promptText: 'Write a story', laterPromptTexts: [STEER], stopRequested: true }).state, '');
});

test('f) followed run (no submission id): rows after anchorRowId', () => {
  const rows = [...earlier, prompt(20, 'Write a story', 'sub-x'), asst(21, 'Story.'), plain(22, STEER), asst(23, 'tea')];
  const out = decide(rows, { submissionId: '', anchorRowId: 21 });
  assert.deepEqual(out, { mode: 'row', state: STEER_STATES.FOLLOWUP });
  // anchored before the followed run's prompt row: that prompt is skipped, its submission id adopted
  assert.equal(decide(rows, { submissionId: '', anchorRowId: 19 }).state, STEER_STATES.FOLLOWUP);
  assert.equal(decide(rows, { submissionId: '', anchorRowId: 20 }).state, STEER_STATES.FOLLOWUP);
  // ...and the window still ends at the NEXT prompt
  const withNext = [...rows, prompt(24, STEER, 'sub-y')].filter((r) => r.row_id !== 22);
  assert.equal(decide(withNext, { submissionId: '', anchorRowId: 19, stopRequested: true }).state, '');
});

test('row anchor skips the own run prompt when it is the first user row', () => {
  const rows = [plain(20, STEER), asst(21, 'answer')]; // prompt text == steer text, no metadata
  assert.equal(decide(rows, { submissionId: '', anchorRowId: 19, promptText: STEER }).state, '');
});

test('no anchor at all -> mode none', () => {
  const rows = [{ role: 'user', content: STEER }];
  assert.equal(decide(rows, { submissionId: 'nope', anchorRowId: null }).mode, 'none');
  assert.equal(decide(rows, { submissionId: '', anchorRowId: 5 }).mode, 'none', 'rows without row ids');
});

test('whole-line matching: a message that only mentions the words is not the steer', () => {
  const rows = [prompt(20, 'p', 'sub-1'), asst(21, 'x'), plain(22, 'Write a story about tea please'), asst(23, 'y')];
  const w = steerHistoryWindow(rows, { submissionId: 'sub-1', ...opts });
  assert.equal(classifySteerInWindow('tea', w.rows, opts), '');
  const joined = [prompt(20, 'p', 'sub-1'), asst(21, 'x'), plain(22, 'first\r\n  tea  \nthird'), asst(23, 'y')];
  assert.equal(classifySteerInWindow('tea', steerHistoryWindow(joined, { submissionId: 'sub-1' }).rows, opts), STEER_STATES.FOLLOWUP);
  const multi = [prompt(20, 'p', 'sub-1'), asst(21, 'x'), plain(22, 'line one\nline two'), asst(23, 'y')];
  assert.equal(classifySteerInWindow('line one\nline two', steerHistoryWindow(multi, { submissionId: 'sub-1' }).rows, opts), STEER_STATES.FOLLOWUP);
});

test('receipt hand-back', () => {
  assert.equal(receiptPendingSteer({ result: { final_response: 'x', pending_steer: STEER } }), STEER);
  assert.equal(receiptHoldsSteer({ result: { pending_steer: ['a', STEER] } }, STEER), true);
  assert.equal(receiptHoldsSteer({ result: { final_response: 'x' } }, STEER), false);
  assert.equal(steerOutcomeNotice(STEER_STATES.RETURNED).title, 'Steer returned');
  assert.equal(steerStateReturnsText(STEER_STATES.RETURNED), true);
  assert.equal(steerStateReturnsText(STEER_STATES.UNKNOWN), true);
  assert.equal(steerOutcomeNotice(STEER_STATES.UNKNOWN).title, 'Steer status unknown');
});

test('send failure notices', () => {
  const rejected = new Error('x'); rejected.steerRejected = true;
  assert.equal(steerSendFailureNotice(rejected).title, 'Steer not delivered');
  const stale = Object.assign(new Error('stale_generation'), { data: { reason: 'stale_generation' } });
  assert.equal(steerSendFailureNotice(stale).title, 'Run already ended');
  assert.equal(steerSendFailureNotice(new Error('boom'), { stale: true }).title, 'Run already ended');
  assert.deepEqual(steerSendFailureNotice(new Error('boom')), { kind: 'warn', title: 'Steer failed', detail: 'Hermes did not take the steer. Your text is still in the composer.' });
  assert.match(steerSendFailureNotice(new Error('This run belongs to another session. Return to that session to steer it.')).detail, /running somewhere else/);
  assert.doesNotMatch(steerSendFailureNotice(new Error('4001 invalid_params session')).detail, /session|4001/);
});

test('helpers', () => {
  assert.equal(highestRowId([{ row_id: 3 }, { rowId: 9 }, { row_id: '12' }, {}]), 12);
  assert.equal(highestRowId([{}]), null);
  const entries = [
    { storedSessionId: 's', state: 'sent', text: 'b', sentAt: 2 },
    { storedSessionId: 's', state: 'sent', text: 'a', sentAt: 1 },
    { storedSessionId: 's', state: 'dropped', text: 'c', sentAt: 3 },
    { storedSessionId: 't', state: 'sent', text: 'd', sentAt: 0 },
  ];
  assert.equal(pendingSteerDisplayText(entries, 's'), 'a\n\nb');
  // display_metadata as JSON text
  const rows = [{ role: 'user', content: 'p', row_id: 1, display_metadata: '{"submission_id":"sub-1"}' }, plain(2, STEER)];
  assert.equal(steerHistoryWindow(rows, { submissionId: 'sub-1' }).mode, 'submission');
});

import { serializeSteerLedger, restoreSteerLedger, rowHoldsSteer, steerQuote } from '../../../Capiz/Web/lib/steer-ledger.mjs';

test('late state: not returned, notice quotes the steer; carried + used -> Earlier steer used', () => {
  assert.equal(steerStateReturnsText(STEER_STATES.LATE), false);
  const late = steerOutcomeNotice(STEER_STATES.LATE, { text: 'Mention tea.' });
  assert.equal(late.title, 'Steer arrived late');
  assert.match(late.detail, /“Mention tea\.”/);
  assert.equal(steerOutcomeNotice(STEER_STATES.FOLLOWUP, { carried: true, text: 't' }).title, 'Earlier steer used');
  assert.equal(steerOutcomeNotice(STEER_STATES.APPLIED), null);
  assert.equal(steerQuote('x'.repeat(80)).length, 58);
});

test('ledger persistence round trip keeps only undecided or undelivered entries', () => {
  const run = { sessionId: 'c', liveId: 'l', submissionId: 's', admissionId: 'a', promptText: 'p', interrupted: false, settled: false, client: {} };
  const saved = serializeSteerLedger([
    { id: 'steer-1', text: 'one', storedSessionId: 'c', state: 'sent', run, anchorRowId: 5, sentAt: 1, client: {} },
    { id: 'steer-2', text: 'two', storedSessionId: 'c', state: 'dropped', awaitingView: true },
    { id: 'steer-3', text: 'three', storedSessionId: 'c', state: 'applied' },
    { id: 'steer-4', text: 'four', storedSessionId: 'c', state: 'sent', carried: true, anchorRowId: 9 },
  ]);
  assert.deepEqual(saved.map((e) => e.text), ['one', 'two', 'four']);
  assert.equal(JSON.stringify(saved).includes('client'), false);
  const back = restoreSteerLedger(JSON.stringify(saved));
  assert.equal(back.length, 3);
  assert.equal(back[0].run.settled, true);
  assert.equal(back[0].run.submissionId, 's');
  assert.equal(back[0].restored, true);
  assert.equal(back[1].awaitingView, true);
  assert.equal(back[2].carried, true);
  assert.equal(back[2].anchorRowId, 9);
  assert.deepEqual(restoreSteerLedger('not json'), []);
  assert.deepEqual(restoreSteerLedger(null), []);
});

test('rowHoldsSteer is exported for the composer check (whole lines only)', () => {
  assert.equal(rowHoldsSteer('I want a story about tea time', 'tea'), false);
  assert.equal(rowHoldsSteer('draft\n\ntea', 'tea'), true);
});
