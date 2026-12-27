// P-mcp: OAuth poll state machine (1 s, 360 s cap, 3 consecutive failures) and the auth_url loopback check.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as o from '../../../../Capiz/Web/studio/pages/connections/mcp/oauth-flow.mjs';

const redirect = encodeURIComponent('http://127.0.0.1:53111/callback');
const GOOD = `https://auth.example.invalid/authorize?response_type=code&redirect_uri=${redirect}&state=abc`;
const MOCK = `http://127.0.0.1:49999/mock/oauth/f1?redirect_uri=${redirect}&state=abc`;

test('constants match the spec', () => {
  assert.equal(o.POLL_MS, 1000);
  assert.equal(o.CAP_MS, 360_000);
  assert.equal(o.MAX_FAILURES, 3);
});

test('auth_url check: loopback redirect required, provider page https (or http on this Mac)', () => {
  assert.equal(o.checkAuthUrl(GOOD).ok, true);
  assert.equal(o.checkAuthUrl(MOCK).ok, true, "the mock's own loopback consent page is allowed");
  for (const host of ['localhost', '[::1]']) {
    assert.equal(o.checkAuthUrl(`https://a.invalid/x?redirect_uri=${encodeURIComponent(`http://${host}:4000/callback`)}`).ok, true, host);
  }
  const bad = [
    ['', 'invalid_url'],
    ['not a url', 'invalid_url'],
    [`http://auth.example.invalid/authorize?redirect_uri=${redirect}`, 'insecure_page'],
    [`https://u:p@auth.example.invalid/?redirect_uri=${redirect}`, 'userinfo'],
    ['https://auth.example.invalid/authorize?state=1', 'no_redirect'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('https://127.0.0.1:5/callback')}`, 'redirect_scheme'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://evil.invalid:5/callback')}`, 'redirect_host'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://192.168.1.4:5/callback')}`, 'redirect_host'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://127.0.0.1/callback')}`, 'redirect_port'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://x@127.0.0.1:5/callback')}`, 'redirect_userinfo'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://127.0.0.1:5/other')}`, 'redirect_path'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://127.0.0.1:5/callback?x=1')}`, 'redirect_path'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://127.0.0.1:5/callback#h')}`, 'redirect_path'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('http://127.0.0.1:5/callback?')}`, 'redirect_path'],
    [`https://a.invalid/?redirect_uri=${encodeURIComponent('javascript:alert(1)')}`, 'redirect_scheme'],
  ];
  for (const [url, reason] of bad) assert.deepEqual([o.checkAuthUrl(url).ok, o.checkAuthUrl(url).reason], [false, reason], url);
});

test('happy path: starting → waiting → approved (tools kept), terminal stays put', () => {
  let s = o.oauthInit(0);
  assert.equal(s.phase, 'starting');
  assert.equal(o.shouldPoll(s), false);
  s = o.oauthReduce(s, { type: 'started', sessionId: 'sess1', authUrl: GOOD, now: 1000 });
  assert.equal(s.phase, 'waiting');
  assert.equal(s.startedAt, 1000);
  assert.equal(o.shouldPoll(s), true);
  s = o.oauthReduce(s, { type: 'poll', result: { ok: true, status: 'pending' }, now: 2000 });
  assert.equal(s.phase, 'waiting');
  assert.equal(s.polls, 1);
  s = o.oauthReduce(s, { type: 'poll', result: { ok: true, status: 'approved', tools: [{ name: 'a' }, { name: 'b' }] }, now: 3000 });
  assert.equal(s.phase, 'approved');
  assert.equal(s.tools.length, 2);
  assert.equal(o.isTerminal(s), true);
  assert.equal(o.oauthReduce(s, { type: 'cancel' }), s, 'an approved flow is never cancelled');
  assert.equal(o.oauthReduce(s, { type: 'poll', result: { status: 'error' } }), s);
});

test('a bad link never opens and never polls', () => {
  const s = o.oauthReduce(o.oauthInit(0), { type: 'started', sessionId: 's', authUrl: 'https://a.invalid/?redirect_uri=http%3A%2F%2Fevil.invalid%3A1%2Fcallback', now: 5 });
  assert.equal(s.phase, 'badUrl');
  assert.equal(s.authUrl, null);
  assert.equal(s.sessionId, 's', 'kept so the flow can be cancelled');
  assert.equal(o.shouldPoll(s), false);
});

test('errors: denied → failed with the message; expired session → expired; start failure', () => {
  const waiting = o.oauthReduce(o.oauthInit(0), { type: 'started', sessionId: 's', authUrl: GOOD, now: 0 });
  const denied = o.oauthReduce(waiting, { type: 'poll', result: { ok: true, status: 'error', error_message: 'OAuth authorization failed: access_denied' }, now: 10 });
  assert.equal(denied.phase, 'failed');
  assert.match(denied.error, /access_denied/);
  const expired = o.oauthReduce(waiting, { type: 'poll', result: { ok: true, status: 'error', error_message: 'OAuth session not found or expired' }, now: 10 });
  assert.equal(expired.phase, 'expired');
  const timedOutRemote = o.oauthReduce(waiting, { type: 'poll', result: { status: 'error', error_message: 'Timed out waiting for MCP OAuth callback' }, now: 10 });
  assert.equal(timedOutRemote.phase, 'failed');
  const start = o.oauthReduce(o.oauthInit(0), { type: 'startFailed', error: { message: "MCP OAuth for 'x' is already in progress\n\nmore" } });
  assert.equal(start.phase, 'failed');
  assert.equal(start.error, "MCP OAuth for 'x' is already in progress");
});

test('3 consecutive poll failures → lost; a good poll resets the count', () => {
  let s = o.oauthReduce(o.oauthInit(0), { type: 'started', sessionId: 's', authUrl: GOOD, now: 0 });
  s = o.oauthReduce(s, { type: 'pollError', error: new Error('socket'), now: 1000 });
  s = o.oauthReduce(s, { type: 'pollError', error: new Error('socket'), now: 2000 });
  assert.equal(s.phase, 'waiting');
  assert.equal(s.failures, 2);
  s = o.oauthReduce(s, { type: 'poll', result: { status: 'pending' }, now: 3000 });
  assert.equal(s.failures, 0);
  s = o.oauthReduce(s, { type: 'pollError', error: new Error('a'), now: 4000 });
  s = o.oauthReduce(s, { type: 'pollError', error: new Error('b'), now: 5000 });
  assert.equal(s.phase, 'waiting');
  s = o.oauthReduce(s, { type: 'pollError', error: new Error('c'), now: 6000 });
  assert.equal(s.phase, 'lost');
  assert.equal(s.error, 'c');
});

test('360 s cap: tick or a pending poll past the cap → timedOut; countdown text', () => {
  const s = o.oauthReduce(o.oauthInit(0), { type: 'started', sessionId: 's', authUrl: GOOD, now: 1000 });
  assert.equal(o.remainingMs(s, 1000), 360_000);
  assert.equal(o.countdownText(o.remainingMs(s, 1000)), '6:00');
  assert.equal(o.countdownText(o.remainingMs(s, 1000 + 59_500)), '5:01');
  assert.equal(o.oauthReduce(s, { type: 'tick', now: 1000 + 359_999 }).phase, 'waiting');
  assert.equal(o.oauthReduce(s, { type: 'tick', now: 1000 + 360_000 }).phase, 'timedOut');
  assert.equal(o.oauthReduce(s, { type: 'poll', result: { status: 'pending' }, now: 1000 + 360_001 }).phase, 'timedOut');
  assert.equal(o.oauthReduce(s, { type: 'poll', result: { status: 'approved', tools: [] }, now: 1000 + 400_000 }).phase, 'approved', 'an answer that arrives still counts');
  assert.equal(o.remainingMs(o.oauthInit(0), 5), 0);
  assert.equal(o.countdownText(0), '0:00');
});

test('cancel while waiting or starting; events out of phase are ignored', () => {
  const starting = o.oauthInit(0);
  assert.equal(o.oauthReduce(starting, { type: 'cancel' }).phase, 'cancelled');
  assert.equal(o.oauthReduce(starting, { type: 'poll', result: { status: 'approved' } }), starting, 'no poll before the link opened');
  const waiting = o.oauthReduce(starting, { type: 'started', sessionId: 's', authUrl: GOOD, now: 0 });
  assert.equal(o.oauthReduce(waiting, { type: 'started', sessionId: 't', authUrl: GOOD }), waiting, 'a second start answer is ignored');
  assert.equal(o.oauthReduce(waiting, { type: 'cancel' }).phase, 'cancelled');
  assert.equal(o.oauthReduce(waiting, { type: 'nonsense' }), waiting);
});
