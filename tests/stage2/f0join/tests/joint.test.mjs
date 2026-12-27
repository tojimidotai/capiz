// f0join: tests for the two integration fixes made in the joint foundation pass.
// Run: node --test tests/stage2/f0join/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { extractFunctions, readSidepanel } from '../../../steerfix/tests/extract.mjs';

const SRC = readSidepanel();
const plain = (value) => JSON.parse(JSON.stringify(value));

function chatStartSandbox() {
  const toasts = [];
  const ctx = vm.createContext({
    toasts,
    t: (key) => key,                                   // catalog without the new keys: English fallbacks
  });
  vm.runInContext(`
    function studioToast(opts) { toasts.push(opts); return { close() {} }; }
    ${extractFunctions(SRC, ['studioText', 'studioIsReadOnlyRefusal', 'studioReportChatStartFailure'])}
    globalThis.__api = { studioIsReadOnlyRefusal, studioReportChatStartFailure };
  `, ctx);
  return { api: ctx.__api, toasts };
}

const rpcError = (message, code, data) => Object.assign(new Error(message), { code, data });

test('chat start refused by the read-only guard (4001 studio_readonly) → read-only warning toast', () => {
  const { api, toasts } = chatStartSandbox();
  const error = rpcError('studio_readonly', 4001, { reason: 'studio_readonly', method: 'session.create', tier: 'write', host: '', rule: 'unlisted' });
  assert.equal(api.studioIsReadOnlyRefusal(error), true);
  api.studioReportChatStartFailure(error);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].kind, 'warning');
  assert.match(toasts[0].title, /^Read-only test/);
  assert.match(toasts[0].detail, /still in the composer/);
});

test('any other chat start failure → error toast without the raw error text', () => {
  const { api, toasts } = chatStartSandbox();
  for (const error of [rpcError('session not found', 4001, { reason: 'not_found' }), new Error('socket hang up: secret-ish detail'), 'plain string']) {
    assert.equal(api.studioIsReadOnlyRefusal(error), false);
    api.studioReportChatStartFailure(error);
  }
  assert.equal(toasts.length, 3);
  for (const toast of plain(toasts)) {
    assert.equal(toast.kind, 'error');
    assert.equal(toast.title, 'Could not start the chat');
    assert.doesNotMatch(toast.detail, /socket hang up|not found|plain string/);
  }
});

test('askHermes calls the toast only in Capiz, right after the existing status line', () => {
  const at = SRC.indexOf("setStatus('error', 'Could not start Hermes session'");
  assert.ok(at > 0);
  const next = SRC.slice(at, at + 600);
  assert.match(next, /if \(IS_CAPIZ\) studioReportChatStartFailure\(error\);\s*\n\s*return false;/);
});

test('shell watchBotDeck counts only a visible → hidden change as a deck close', () => {
  const shell = readFileSync(new URL('../../../../Capiz/Web/studio/shell.mjs', import.meta.url), 'utf8');
  const start = shell.indexOf('(function watchBotDeck()');
  assert.ok(start > 0);
  const block = shell.slice(start, shell.indexOf('})();', start));
  assert.match(block, /attributeOldValue: true/);
  assert.match(block, /record\.oldValue === null/);
  // simulate the observer callback with MutationRecord-like objects
  const state = { botDeckClosedAt: 0 };
  const deck = { hidden: true };
  const callback = (records) => {
    if (!deck.hidden) return;
    if (records.some((record) => record.oldValue === null)) state.botDeckClosedAt = Date.now();
  };
  callback([{ oldValue: '' }]);                      // hidden = true on an already hidden deck
  assert.equal(state.botDeckClosedAt, 0);
  callback([{ oldValue: null }]);                    // it was visible
  assert.ok(state.botDeckClosedAt > 0);
});
