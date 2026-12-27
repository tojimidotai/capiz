// Capiz: the Apps sign-in sheet (DESIGN §6.2 "Connect flow", connections.md §2.5).
//
// connectors.connect {owner:{type:'account'}} opens (or reuses) one account operation and answers with a sign-in link
// (connect_url) that Capiz opens in the default browser. Progress then arrives as connection.update broadcasts, which
// never carry connect_url or connection_id, so the reducer keeps those from the reply; connectors.operation.status is
// polled every 2.5 s while the sheet is open as a fallback, and connectors.operation.wake is sent when Capiz becomes
// the active app again (the vendor's done page tries hermes://connections/done, which would open Hermes Desktop: the
// sheet tells the user to choose Cancel there; product decision). Give up = connection.respond {settled_by:'continue'},
// then the half-made account is removed (not for a reconnect).
//
// Pure helpers (reduceOperation, mergeTarget, operationPhase) are node-tested.

const OWNER = Object.freeze({ type: 'account' });
export const POLL_MS = 2500;

// ---------------------------------------------------------------------------------------------------------------
// Pure

/** Merge one target snapshot into the one held: links and account ids survive frames that strip them. */
export function mergeTarget(held, next) {
  const out = { ...(held || {}), ...(next || {}) };
  const url = typeof next?.connect_url === 'string' && next.connect_url ? next.connect_url : null;
  // A link stays while the row is still waiting on it; once the row leaves 'initiated' it is spent (Desktop keeps
  // `new ?? (left initiated ? null : old)`).
  out.connect_url = url ?? (next?.state && next.state !== 'initiated' ? null : (held?.connect_url ?? null));
  out.connection_id = next?.connection_id || held?.connection_id || null;
  return out;
}

/**
 * Fold a frame into the held operation. source: 'reply' (an RPC answer, carries links) or 'event' (a broadcast).
 * Ordering (Desktop's rule): an event with seq ≤ the held seq is stale; a reply with seq < the held seq is stale.
 * Returns { op, accepted }.
 */
export function reduceOperation(held, frame, source = 'event') {
  if (!frame || typeof frame !== 'object' || !frame.op_id) return { op: held || null, accepted: false };
  if (held && held.op_id && held.op_id !== frame.op_id) return { op: held, accepted: false };
  const seq = Number(frame.seq);
  if (held && Number.isFinite(seq) && Number.isFinite(Number(held.seq))) {
    const stale = source === 'reply' ? seq < Number(held.seq) : seq <= Number(held.seq);
    if (stale) return { op: held, accepted: false };
  }
  const byName = new Map((held?.targets || []).map((target) => [target.name, target]));
  const targets = (Array.isArray(frame.targets) ? frame.targets : []).map((target) => mergeTarget(byName.get(target.name), target));
  for (const [name, target] of byName) if (!targets.some((item) => item.name === name)) targets.push(target);
  const op = {
    op_id: frame.op_id,
    seq: Number.isFinite(seq) ? seq : (held?.seq ?? 0),
    deadline_at: frame.deadline_at ?? held?.deadline_at ?? null,
    settled_at: frame.settled_at ?? null,
    settled_by: frame.settled_by ?? null,
    settled: Boolean(frame.settled) || (frame.settled_at !== null && frame.settled_at !== undefined),
    targets,
  };
  return { op, accepted: true };
}

/**
 * Where the sign-in stands for the sheet: { phase, target } with phase minting | waiting | connected | failed |
 * expired | stopped | deadline | gone. failed/expired are retryable while the operation is open.
 */
export function operationPhase(op, slug = null) {
  if (!op) return { phase: 'minting', target: null };
  const target = (slug ? op.targets.find((item) => item.name === slug) : null) || op.targets[0] || null;
  if (target?.state === 'connected') return { phase: 'connected', target };
  if (op.settled) {
    if (op.settled_by === 'continue' || op.settled_by === 'interrupt' || target?.state === 'skipped') return { phase: 'stopped', target };
    if (op.settled_by === 'deadline') return { phase: 'deadline', target };
    return { phase: 'failed', target };
  }
  switch (target?.state) {
    case 'initiated': return { phase: 'waiting', target };
    case 'failed': return { phase: 'failed', target };
    case 'expired': return { phase: 'expired', target };
    case 'skipped': return { phase: 'stopped', target };
    default: return { phase: 'minting', target };
  }
}

/** True when an error is the connector refusal with this data.reason. */
export function isConnectorError(error, reason) {
  return String(error?.reason || error?.detail?.reason || '') === reason;
}

/** Start (or reuse) an account operation for `params` ({connectors, alias?, reconnect?, connection_id?}). */
export function startConnect(ctx, params) {
  return ctx.api.rpc('connectors.connect', { owner: OWNER, ...params }, { profile: ctx.scope.get() });
}

function openExternal(url) {
  try {
    const call = globalThis.HSNative?.call?.('shell.openExternal', { url });
    if (call && typeof call.then === 'function') return call.then((ok) => ok !== false, () => false);
    return Promise.resolve(Boolean(call));
  } catch {
    return Promise.resolve(false);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The sheet

/**
 * Show the sign-in sheet. app {slug, name}; params for connectors.connect; reply = an answer already in hand (the
 * add-account sheet sends the first call itself to catch ALIAS_TAKEN inline). onSettled() runs once the operation
 * settles (the page re-reads its lists). Returns { result } (the sheet's close value).
 */
export function openConnectFlow(ctx, { app, params, reply = null, onSettled = null, resume = false } = {}) {
  const { kit, api, t } = ctx;
  const h = kit.h;
  const profile = ctx.scope.get();
  const slug = app.slug;
  const isReconnect = Boolean(params?.reconnect);
  const frames = new Map(); // op_id → reduced op (broadcasts can arrive before the reply names the op)
  let opId = null;
  let op = null;
  let opened = Boolean(resume);
  let autoOpen = !resume; // a re-shown sheet doesn't open the browser again by itself
  let openFailed = false;
  let closed = false;
  let settledNotified = false;
  let cancelled = false;
  let pollTimer = 0;
  let errorText = '';
  let bgToast = null;

  const phaseText = h('p', { class: 'hs-conn-flow-phase' });
  const steps = h('ol', { class: 'hs-conn-steps' });
  const detail = h('p', { class: 'hs-conn-flow-detail', hidden: true });
  const hint = kit.infoCallout({ tone: 'neutral', icon: 'info', text: t('flowHint') });
  const outcome = h('div', { class: 'hs-conn-flow-outcome', hidden: true });
  const bodyNode = h('div', { class: 'hs-conn-flow' }, phaseText, steps, detail, hint, outcome);

  const sheet = kit.sheet({
    title: t('flowTitle', { app: app.name }),
    size: 'medium',
    body: bodyNode,
    actions: [
      { id: 'giveup', label: t('flowGiveUp'), kind: 'destructive' },
      { id: 'reopen', label: t('flowReopen'), kind: 'secondary' },
      { id: 'retry', label: t('flowTryAgain'), kind: 'secondary' },
      { id: 'done', label: t('flowHide'), kind: 'primary' },
    ],
    onAction: async (id) => {
      if (id === 'reopen') { await openLink(true); return false; }
      if (id === 'retry') { await retry(); return false; }
      if (id === 'giveup') { await giveUp(); return true; }
      return true;
    },
  });

  function step(state, text) {
    const glyph = state === 'done' ? kit.icon('check', { size: 12 }) : state === 'active' ? kit.spinner({ size: 12 }) : state === 'error' ? kit.icon('warning', { size: 12 }) : h('span', { class: 'hs-conn-step-dot' });
    return h('li', { class: ['hs-conn-step', `is-${state}`] }, h('span', { class: 'hs-conn-step-glyph' }, glyph), h('span', { text }));
  }

  function show(id, on) {
    const button = sheet.button(id);
    if (button) button.el.hidden = !on;
  }

  function render() {
    if (closed) return;
    const { phase, target } = operationPhase(op, slug);
    const targetDetail = String(target?.detail || '');
    detail.hidden = true;
    outcome.hidden = true;
    hint.hidden = !(phase === 'waiting' || phase === 'minting');
    steps.hidden = false;
    if (phase === 'minting') {
      phaseText.textContent = t('flowGettingLink', { app: app.name });
      steps.replaceChildren(step('active', t('stepOpen')), step('todo', t('stepWaiting', { app: app.name })), step('todo', t('stepConnected')));
    } else if (phase === 'waiting') {
      phaseText.textContent = t('flowFinish', { app: app.name });
      steps.replaceChildren(step(opened ? 'done' : (openFailed ? 'error' : 'active'), opened ? t('stepOpened') : t('stepOpen')),
        step('active', t('stepWaiting', { app: app.name })), step('todo', t('stepConnected')));
      if (openFailed) { detail.hidden = false; detail.textContent = t('flowOpenFailed'); }
    } else {
      steps.hidden = true;
      outcome.hidden = false;
      const ok = phase === 'connected';
      const title = ok ? t('flowConnected', { app: app.name }) : phase === 'stopped' ? t('flowStoppedTitle') : t('flowFailedTitle');
      const text = ok ? t('flowConnectedText')
        : phase === 'stopped' ? t('flowStoppedText')
          : phase === 'expired' ? t('flowExpiredText')
            : phase === 'deadline' ? t('flowDeadlineText')
              : (targetDetail || errorText || t('flowFailedText', { app: app.name }));
      phaseText.textContent = '';
      outcome.replaceChildren(h('div', { class: ['hs-conn-flow-result', ok ? 'is-ok' : 'is-fail'] }, kit.icon(ok ? 'check' : 'warning', { size: 18 }),
        h('div', null, h('strong', { text: title }), h('p', { text }))));
    }
    const settled = Boolean(op?.settled) || phase === 'gone';
    const retryable = (phase === 'failed' || phase === 'expired') && !settled;
    show('giveup', Boolean(opId) && !settled && phase !== 'connected');
    show('reopen', phase === 'waiting' && Boolean(target?.connect_url));
    show('retry', retryable || (settled && phase !== 'connected'));
    sheet.setActionLabel('done', settled || phase === 'connected' || phase === 'stopped' ? t('flowDone') : t('flowHide'));
  }

  async function openLink(again = false) {
    const target = operationPhase(op, slug).target;
    const url = target?.connect_url;
    if (!url) return;
    const ok = await openExternal(url);
    if (ok) { opened = true; openFailed = false; } else if (!opened) openFailed = true;
    if (again && ok) void wake();
    render();
  }

  function take(frame, source) {
    if (!frame?.op_id) return;
    const held = frames.get(frame.op_id) || null;
    const { op: next, accepted } = reduceOperation(held, frame, source);
    if (!accepted) return;
    frames.set(frame.op_id, next);
    if (opId && frame.op_id !== opId) return;
    op = next;
    const { phase, target } = operationPhase(op, slug);
    // The browser opens once per (re)issued link: armed by begin() and Try again, fired when the link is in hand.
    if (autoOpen && source === 'reply' && phase === 'waiting' && target?.connect_url) { autoOpen = false; void openLink(); }
    render();
    if (op.settled || phase === 'connected') notifySettled(phase);
  }

  function notifySettled(phase) {
    if (!op?.settled || settledNotified) return;
    stopPolling();
    settledNotified = true;
    try { onSettled?.(phase); } catch { /* page refresh only */ }
    bgToast?.close();
    bgToast = null;
    if (closed && phase === 'connected') kit.toast({ kind: 'success', title: t('connectedToast', { app: app.name }) });
  }

  async function accept(answer) {
    opId = answer?.op_id || opId;
    take(answer, 'reply');
    for (const [id, frame] of frames) if (id === opId && frame !== op) take(frame, 'event');
    if (cancelled) { await giveUp(); return; }
    schedulePoll();
  }

  async function begin() {
    try {
      const answer = reply || await startConnect(ctx, params);
      await accept(answer);
    } catch (error) {
      if (closed && cancelled) return;
      if (isConnectorError(error, 'LINK_STILL_VALID')) {
        kit.toast({ kind: 'info', title: t('flowStillValid'), detail: t('flowStillValidText') });
        await openLink(true);
        return;
      }
      errorText = error?.message || '';
      op = { op_id: null, seq: 0, settled: true, settled_by: null, targets: [{ name: slug, state: 'failed', detail: `${kit.errorTitle(error)}. ${errorText}`.trim() }] };
      render();
    }
  }

  async function retry() {
    const { phase } = operationPhase(op, slug);
    if (op?.settled || !opId) {
      // A finished operation can't be re-issued: start a fresh one in place.
      frames.clear(); opId = null; op = null; opened = false; openFailed = false; settledNotified = false; errorText = ''; autoOpen = true;
      render();
      await begin();
      return;
    }
    if (phase !== 'failed' && phase !== 'expired') return;
    autoOpen = true;
    try {
      const answer = await startConnect(ctx, params);
      await accept(answer); // a fresh link opens in the browser as the reply comes in (take())
    } catch (error) {
      if (isConnectorError(error, 'LINK_STILL_VALID')) {
        kit.toast({ kind: 'info', title: t('flowStillValid'), detail: t('flowStillValidText') });
        await openLink(true);
      } else if (isConnectorError(error, 'REISSUE_REFUSED') || error?.kind === 'not_found') {
        op = { ...op, settled: true };
        render();
      } else {
        throw error;
      }
    }
  }

  async function giveUp() {
    if (!opId) { cancelled = true; return; }
    stopPolling();
    const targets = (op?.targets || []).slice();
    try {
      await api.rpc('connection.respond', { owner: OWNER, op_id: opId, result: { settled_by: 'continue' } }, { profile });
    } catch (error) {
      if (error?.kind !== 'not_found') kit.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.message || '' });
    }
    if (!isReconnect) {
      for (const target of targets) {
        if (target.state === 'connected' || !target.connection_id) continue;
        try { await api.rpc('connectors.accounts.remove', { connection_id: target.connection_id }, { profile }); } catch { /* already gone */ }
      }
    }
    kit.toast({ kind: 'info', title: t('flowStoppedTitle'), detail: t('flowStoppedText') });
    settledNotified = false;
    op = op ? { ...op, settled: true, settled_by: 'continue' } : op;
    notifySettled('stopped');
  }

  async function poll() {
    if (closed || !opId || op?.settled) return;
    try {
      const answer = await api.rpc('connectors.operation.status', { owner: OWNER, op_id: opId }, { profile });
      take(answer, 'reply');
    } catch (error) {
      if (error?.kind === 'not_found') {
        // Closed in Hermes: settled while we weren't looking. The page re-reads the accounts to learn the outcome.
        const phase = operationPhase(op, slug).phase;
        op = { ...(op || { targets: [] }), settled: true, settled_by: op?.settled_by || null };
        if (phase !== 'connected' && op.targets[0] && op.targets[0].state !== 'connected') op.targets[0] = { ...op.targets[0], state: 'not_connected' };
        render();
        notifySettled(phase === 'connected' ? 'connected' : 'failed');
        return;
      }
    }
    schedulePoll();
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (closed || op?.settled) return;
    pollTimer = setTimeout(poll, POLL_MS);
  }

  function stopPolling() { clearTimeout(pollTimer); pollTimer = 0; }

  async function wake() {
    if (!opId || op?.settled) return;
    try { await api.rpc('connectors.operation.wake', { owner: OWNER, op_id: opId }, { profile }); } catch { /* the 1 s watcher still runs */ }
  }

  const onFocus = () => { if (operationPhase(op, slug).phase === 'waiting') void wake(); };
  globalThis.addEventListener?.('focus', onFocus);
  const offEvents = ctx.events.on('connection.update', (event) => {
    const payload = event?.payload;
    if (payload?.owner?.type === 'account') take(payload, 'event');
  });

  sheet.result.then(() => {
    closed = true;
    stopPolling();
    globalThis.removeEventListener?.('focus', onFocus);
    const { phase } = operationPhase(op, slug);
    if (!op?.settled && phase !== 'connected' && opId) {
      bgToast = kit.toast({ kind: 'info', title: t('flowBackground', { app: app.name }), duration: 12_000, action: { label: t('flowBackgroundAction'), onClick: () => reopenSheet() } });
      // Keep following broadcasts until the operation settles, so the page refreshes and a success is announced.
      setTimeout(() => offEvents(), 11 * 60 * 1000);
    } else {
      offEvents();
    }
  });

  function reopenSheet() {
    offEvents();
    return openConnectFlow(ctx, { app, params, reply: op ? { ...op, targets: op.targets } : null, onSettled, resume: true });
  }

  render();
  void begin();
  return { result: sheet.result, get op() { return op; } };
}
