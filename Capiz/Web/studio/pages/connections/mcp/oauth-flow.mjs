// Capiz: MCP sign-in (OAuth) for Connections › MCP servers (P-mcp; DESIGN §6.2, connections.md §3.4).
//
// Capiz uses the RPC flow without `client_redirect_uri`, so Hermes binds its own one-shot receiver on
// http://127.0.0.1:<port>/callback and Capiz needs no listener:
//   mcp.servers.oauth.start {name} → {session_id, auth_url}; Capiz checks that auth_url's redirect_uri comes back
//   to this Mac, opens it in the browser, then polls mcp.servers.oauth.poll {name, session_id} every 1 s (360 s cap;
//   3 failed polls in a row = lost) until approved or error; mcp.servers.oauth.cancel {name, session_id} when the
//   sheet closes before the end. An RPC approval saves the tokens but leaves the live server to the next reconcile,
//   so the sheet offers "Connect now" (reload.mcp {confirm:true}).
//
// The state machine and the link check at the top are pure (node-tested); the sheet below gets kit/api via ctx.

export const POLL_MS = 1000;
export const CAP_MS = 360_000;
export const MAX_FAILURES = 3;
export const TERMINAL = Object.freeze(['approved', 'failed', 'expired', 'lost', 'timedOut', 'cancelled', 'badUrl']);

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Check a sign-in link before opening it: the provider page must be https (or http on this Mac), and its
 * redirect_uri must be a loopback http://127.0.0.1|localhost|[::1]:<port>/callback with no userinfo, query or hash
 * (the receiver Hermes bound). Returns { ok, reason, redirect }.
 */
export function checkAuthUrl(authUrl) {
  let page;
  try { page = new URL(String(authUrl || '')); } catch { return { ok: false, reason: 'invalid_url', redirect: null }; }
  if (page.username || page.password) return { ok: false, reason: 'userinfo', redirect: null };
  if (page.protocol !== 'https:' && !(page.protocol === 'http:' && LOOPBACK.has(page.hostname))) {
    return { ok: false, reason: 'insecure_page', redirect: null };
  }
  const raw = page.searchParams.get('redirect_uri');
  if (!raw) return { ok: false, reason: 'no_redirect', redirect: null };
  let back;
  try { back = new URL(raw); } catch { return { ok: false, reason: 'bad_redirect', redirect: raw }; }
  if (back.protocol !== 'http:') return { ok: false, reason: 'redirect_scheme', redirect: raw };
  if (!LOOPBACK.has(back.hostname)) return { ok: false, reason: 'redirect_host', redirect: raw };
  if (!back.port) return { ok: false, reason: 'redirect_port', redirect: raw };
  if (back.username || back.password) return { ok: false, reason: 'redirect_userinfo', redirect: raw };
  if (back.pathname !== '/callback' || back.search || back.hash || /[?#]/.test(raw.replace(/^[^?#]*/, ''))) {
    return { ok: false, reason: 'redirect_path', redirect: raw };
  }
  return { ok: true, reason: null, redirect: raw };
}

/** A fresh flow state. */
export function oauthInit(now = Date.now()) {
  return { phase: 'starting', sessionId: null, authUrl: null, createdAt: now, startedAt: null, failures: 0, error: '', tools: [], polls: 0 };
}

export function isTerminal(state) {
  return TERMINAL.includes(state?.phase);
}

/** Whether the next poll should run. */
export function shouldPoll(state) {
  return state?.phase === 'waiting';
}

/** Milliseconds left before the 360 s cap (0 once it passed or before the link opened). */
export function remainingMs(state, now = Date.now()) {
  if (!state?.startedAt) return 0;
  return Math.max(0, CAP_MS - (now - state.startedAt));
}

const EXPIRED_RE = /not found or expired|expired/i;

/**
 * The reducer. Events:
 *   {type:'started', sessionId, authUrl, now}   start answered (the link is checked here)
 *   {type:'startFailed', error}                 start refused or failed (message kept)
 *   {type:'poll', result, now}                  a poll answered {status: pending|approved|error, error_message, tools?}
 *   {type:'pollError', error, now}              a poll failed (transport or refusal)
 *   {type:'tick', now}                          time passes (the 360 s cap)
 *   {type:'cancel'}                             the user closed the sheet
 * A terminal state never changes again.
 */
export function oauthReduce(state, event = {}) {
  const s = state || oauthInit();
  if (isTerminal(s)) return s;
  const now = Number.isFinite(event.now) ? event.now : Date.now();
  switch (event.type) {
    case 'started': {
      if (s.phase !== 'starting') return s;
      const check = checkAuthUrl(event.authUrl);
      if (!check.ok) return { ...s, phase: 'badUrl', sessionId: event.sessionId || null, authUrl: null, error: check.reason };
      return { ...s, phase: 'waiting', sessionId: String(event.sessionId || ''), authUrl: String(event.authUrl), startedAt: now, failures: 0 };
    }
    case 'startFailed':
      return { ...s, phase: 'failed', error: messageOf(event.error) };
    case 'poll': {
      if (s.phase !== 'waiting') return s;
      const result = event.result || {};
      const next = { ...s, polls: s.polls + 1, failures: 0 };
      if (result.status === 'approved') return { ...next, phase: 'approved', tools: Array.isArray(result.tools) ? result.tools : [], error: '' };
      if (result.status === 'error') {
        const message = String(result.error_message || '');
        return { ...next, phase: EXPIRED_RE.test(message) && !/authoriz/i.test(message) ? 'expired' : 'failed', error: message };
      }
      if (now - (s.startedAt ?? now) >= CAP_MS) return { ...next, phase: 'timedOut' };
      return next;
    }
    case 'pollError': {
      if (s.phase !== 'waiting') return s;
      const failures = s.failures + 1;
      if (failures >= MAX_FAILURES) return { ...s, failures, phase: 'lost', error: messageOf(event.error) };
      return { ...s, failures };
    }
    case 'tick':
      if (s.phase === 'waiting' && now - (s.startedAt ?? now) >= CAP_MS) return { ...s, phase: 'timedOut' };
      return s;
    case 'cancel':
      return { ...s, phase: 'cancelled' };
    default:
      return s;
  }
}

function messageOf(error) {
  return String(error?.fullMessage ?? error?.message ?? error ?? '').split(/\n\s*\n/)[0].trim();
}

/** "5:59" style countdown text. */
export function countdownText(ms) {
  const total = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------------------------
// The sheet

function openExternal(url) {
  try {
    const call = globalThis.HSNative?.call?.('shell.openExternal', { url });
    if (call && typeof call.then === 'function') return call.then((ok) => ok !== false, () => false);
    return Promise.resolve(Boolean(call));
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Show the sign-in sheet for one server and run the flow. ctx: { kit, api, t, common }. opts: { name, profile,
 * onApproved(state), onConnect() → Promise } (onConnect runs Apply now). Returns { result: Promise<phase>, state() }.
 */
export function openOAuthFlow(ctx, { name, profile, onApproved = null, onConnect = null } = {}) {
  const { kit, api, t } = ctx;
  const { h } = kit;
  let state = oauthInit();
  let pollTimer = 0;
  let tickTimer = 0;
  let closed = false;
  let generation = 0;
  let openNote = '';

  const phaseEl = h('p', { class: 'hs-mcp-flow-phase' });
  const steps = h('ol', { class: 'hs-mcp-steps' });
  const countdown = h('p', { class: 'hs-mcp-flow-count' });
  const outcome = h('div', { class: 'hs-mcp-flow-outcome', hidden: true });
  const body = h('div', { class: 'hs-mcp-flow' }, phaseEl, steps, countdown, outcome);

  const sheet = kit.sheet({
    title: t('oauthTitle', { name }),
    size: 'medium',
    body,
    actions: [
      { id: 'reopen', label: t('oauthReopen'), kind: 'secondary' },
      { id: 'cancel', label: t('oauthCancel'), kind: 'cancel' },
      { id: 'primary', label: t('oauthWaitingButton'), kind: 'primary', disabled: true },
    ],
    onAction: (id) => onAction(id),
  });
  sheet.el.classList.add('hs-mcp-flow-sheet');

  function step(text, mode) {
    const glyph = mode === 'done' ? kit.icon('check', { size: 13 })
      : mode === 'active' ? kit.spinner({ size: 12 })
        : mode === 'error' ? kit.icon('warning', { size: 13 })
          : h('span', { class: 'hs-mcp-step-dot' });
    return h('li', { class: ['hs-mcp-step', `is-${mode}`] }, h('span', { class: 'hs-mcp-step-glyph' }, glyph), h('span', { text }));
  }

  function setButtons({ reopen = false, cancel = t('oauthCancel'), primary = null, primaryDisabled = false } = {}) {
    const r = sheet.button('reopen');
    if (r) r.el.hidden = !reopen;
    sheet.setActionLabel('cancel', cancel);
    const p = sheet.button('primary');
    if (p) {
      p.el.hidden = !primary;
      if (primary) p.setLabel(primary);
      p.setDisabled(Boolean(primaryDisabled));
    }
  }

  function result(tone, title, text) {
    outcome.replaceChildren(h('div', { class: ['hs-mcp-flow-result', `is-${tone}`] },
      kit.icon(tone === 'ok' ? 'check' : 'warning', { size: 16 }),
      h('div', null, h('strong', { text: title }), text ? h('p', { text }) : null)));
    outcome.hidden = false;
  }

  function render() {
    if (closed) return;
    const phase = state.phase;
    outcome.hidden = true;
    countdown.hidden = true;
    steps.hidden = false;
    if (phase === 'starting') {
      phaseEl.textContent = t('oauthStarting', { name });
      steps.replaceChildren(step(t('oauthStepOpened'), 'active'), step(t('oauthStepWaiting'), 'todo'), step(t('oauthStepDone'), 'todo'));
      setButtons({ primary: t('oauthWaitingButton'), primaryDisabled: true });
    } else if (phase === 'waiting') {
      phaseEl.textContent = openNote || t('oauthHint');
      steps.replaceChildren(step(t('oauthStepOpened'), openNote ? 'error' : 'done'), step(t('oauthStepWaiting'), 'active'), step(t('oauthStepDone'), 'todo'));
      countdown.hidden = false;
      countdown.textContent = t('oauthCountdown', { time: countdownText(remainingMs(state)) });
      setButtons({ reopen: true, primary: t('oauthWaitingButton'), primaryDisabled: true });
    } else if (phase === 'approved') {
      phaseEl.textContent = '';
      steps.replaceChildren(step(t('oauthStepOpened'), 'done'), step(t('oauthStepWaiting'), 'done'), step(t('oauthStepDone'), 'done'));
      const tools = state.tools.length;
      result('ok', t('oauthApproved', { name }), [tools ? t('oauthApprovedTools', { count: tools }) : '', onConnect ? t('oauthApprovedNext') : ''].filter(Boolean).join(' '));
      setButtons({ cancel: onConnect ? t('oauthLater') : ctx.common('done'), primary: onConnect ? t('oauthConnectNow') : null });
    } else {
      phaseEl.textContent = '';
      steps.hidden = true;
      const copy = {
        failed: [t('oauthFailed'), state.error],
        expired: [t('oauthExpired'), t('oauthExpiredText')],
        lost: [t('oauthLost'), t('oauthLostText')],
        timedOut: [t('oauthTimedOut'), t('oauthTimedOutText')],
        badUrl: [t('oauthBadUrl'), t('oauthBadUrlText')],
        cancelled: [t('oauthFailed'), ''],
      }[phase] || [t('oauthFailed'), state.error];
      result('warn', copy[0], copy[1]);
      setButtons({ cancel: t('oauthClose'), primary: phase === 'badUrl' ? null : t('oauthTryAgain') });
    }
  }

  function apply(event) {
    const before = state.phase;
    state = oauthReduce(state, event);
    if (state.phase !== before) {
      if (state.phase === 'approved') { try { onApproved?.(state); } catch (error) { console.warn('Capiz MCP: onApproved failed', error); } }
      if (isTerminal(state)) stopTimers();
      if (state.phase === 'badUrl' || state.phase === 'timedOut' || state.phase === 'lost') void cancelRemote(state.sessionId);
    }
    render();
  }

  function stopTimers() {
    clearTimeout(pollTimer);
    clearInterval(tickTimer);
    pollTimer = 0;
    tickTimer = 0;
  }

  async function cancelRemote(sessionId) {
    if (!sessionId) return;
    try { await api.rpc('mcp.servers.oauth.cancel', { name, session_id: sessionId }, { profile }); } catch { /* the flow ends on its own TTL */ }
  }

  async function start() {
    const mine = ++generation;
    stopTimers();
    openNote = '';
    state = oauthInit();
    render();
    let reply;
    try {
      reply = await api.rpc('mcp.servers.oauth.start', { name }, { profile });
    } catch (error) {
      if (closed || mine !== generation) return;
      apply({ type: 'startFailed', error });
      return;
    }
    if (closed || mine !== generation) { void cancelRemote(reply?.session_id); return; }
    apply({ type: 'started', sessionId: reply?.session_id, authUrl: reply?.auth_url, now: Date.now() });
    if (state.phase !== 'waiting') return;
    const opened = await openExternal(state.authUrl);
    if (closed || mine !== generation) return;
    if (!opened) openNote = t('oauthOpenFailed');
    render();
    tickTimer = setInterval(() => { if (!closed) apply({ type: 'tick', now: Date.now() }); }, 1000);
    schedulePoll(mine);
  }

  function schedulePoll(mine) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => { void poll(mine); }, POLL_MS);
  }

  async function poll(mine) {
    if (closed || mine !== generation || !shouldPoll(state)) return;
    const sessionId = state.sessionId;
    try {
      const reply = await api.rpc('mcp.servers.oauth.poll', { name, session_id: sessionId }, { profile });
      if (closed || mine !== generation) return;
      apply({ type: 'poll', result: reply, now: Date.now() });
    } catch (error) {
      if (closed || mine !== generation) return;
      apply({ type: 'pollError', error, now: Date.now() });
    }
    if (shouldPoll(state)) schedulePoll(mine);
  }

  async function onAction(id) {
    if (id === 'reopen') {
      if (state.authUrl) {
        const opened = await openExternal(state.authUrl);
        openNote = opened ? '' : t('oauthOpenFailed');
        render();
      }
      return false;
    }
    if (id === 'primary') {
      if (state.phase === 'approved') {
        if (typeof onConnect === 'function') await onConnect();
        return true;
      }
      if (isTerminal(state)) { void start(); return false; }
      return false;
    }
    return undefined; // cancel: close (cleanup below)
  }

  const done = sheet.result.then(() => {
    closed = true;
    stopTimers();
    if (!isTerminal(state)) {
      const sessionId = state.sessionId;
      state = oauthReduce(state, { type: 'cancel' });
      void cancelRemote(sessionId);
    }
    return state.phase;
  });

  void start();
  return { result: done, state: () => state, sheet };
}
