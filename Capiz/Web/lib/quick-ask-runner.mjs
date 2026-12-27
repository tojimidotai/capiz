// Capiz, Stage 3 (C2 s3-core2): the quick-ask runner (EXTRAS §E2.4, DESIGN-3 §9.2).
//
// Each question from the native quick-ask panel becomes a normal Hermes chat, run here on chat-core's own gateway
// connection, independent of the chat on screen: the runner never reads or writes chat-core's settings (no
// `settings.sessionId`), the transcript or the composer, and never moves the connection's current session. It reports
// to native only through `emit(event)` (the `quickask.event` op) with the closed key set
// {id, kind, sessionId, agent, text, title, what, code}: `accepted` first (with the stored chat id), then `delta`s,
// then `done` (with the chat's title) or `error` (`stopped` after a Stop). Approvals and questions are never answered
// here: the run reports `needs-you` and the user reviews it in the window.
//
// Pure module: every outside thing comes in through `createQuickAskRunner(deps)` (node tests use a fake gateway).
//   getClient()        → the gateway client ({request, on, readyPayload, readyState}) or null when Hermes isn't there
//   emit(event)        → hands one event to native
//   isReadOnly()       → the read-only test guard is on (nothing is sent; no RPC at all)
//   isServed(agent)    → Hermes serves this agent now
//   readAttachment(it) → { base64, mime, name } for a staged item id (native attachment store), or null
//   titleFor(id)       → a chat title chat-core already knows ('' when none)
//   onSessionStarted(storedId, agent) → chat-core may refresh its chat list (optional)
//   windowHold(sessionId, client) → null, or { liveId, storedId, profile, running } when the window has that chat
//                                    attached on this same client (liveId '' = the window is opening it). C2S-1: Hermes'
//                                    session.detach drops the whole connection from the chat's event fan-out, so the
//                                    runner never resumes or detaches a chat the window holds. A follow-up on it is
//                                    sent on the window's live id with no subscription of its own (refused `busy` while
//                                    the window's own reply runs there).
// Bounds: text ≤ 6000 characters, ≤ 6 attachments, at most 2 runs at once, ≤ 4 KB of text per event, deltas
// coalesced (≤ 10 events a second), ≤ 64 KB of answer text reported per run (native keeps no more).

import { promptSubmitParamsFor, sessionCreateParamsFor, newPromptSubmissionId } from './gateway-ws.mjs';
import { stripInvisibles } from './text-safety.mjs';

export const QUICK_ASK_LIMITS = Object.freeze({
  textMax: 6000,
  attachmentsMax: 6,
  runsMax: 2,
  eventChars: 1000, // ≤ 4 KB of UTF-8 per delta event
  answerChars: 64 * 1024,
  flushMs: 100,
  titleWaitMs: 1500, // Hermes names a new chat right after its first reply ends (session.title)
  attachmentBytes: 25 * 1024 * 1024,
  keepReleased: 16,
});

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const EVENT_KEYS = new Set(['id', 'kind', 'sessionId', 'agent', 'text', 'title', 'what', 'code']);

function idOf(event) {
  return String(event?.sessionId || event?.session_id || event?.payload?.session_id || '').trim();
}

function generationOf(value) {
  const candidates = [value?.execution_generation, value?.receipt?.execution_generation, value?.payload?.execution_generation];
  for (const candidate of candidates) if (Number.isInteger(candidate) && candidate >= 0) return candidate;
  return null;
}

function cleanTitle(value) {
  return Array.from(stripInvisibles(String(value ?? '').slice(0, 2000)).replace(/\s+/g, ' ').trim()).slice(0, 120).join('');
}

/** Splits text into pieces of at most `size` code points (a surrogate pair is never cut). */
export function splitForEvents(text = '', size = QUICK_ASK_LIMITS.eventChars) {
  const chars = Array.from(String(text || ''));
  const out = [];
  for (let index = 0; index < chars.length; index += size) out.push(chars.slice(index, index + size).join(''));
  return out;
}

/** Text for a submit: at most `max` code points (a longer paste is cut; native caps the panel's draft too). */
export function clipQuestion(text = '', max = QUICK_ASK_LIMITS.textMax) {
  const chars = Array.from(String(text ?? ''));
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('');
}

export function createQuickAskRunner(deps = {}) {
  const getClient = typeof deps.getClient === 'function' ? deps.getClient : async () => null;
  const emitRaw = typeof deps.emit === 'function' ? deps.emit : () => undefined;
  const isReadOnly = typeof deps.isReadOnly === 'function' ? deps.isReadOnly : () => false;
  const isServed = typeof deps.isServed === 'function' ? deps.isServed : () => true;
  const readAttachment = typeof deps.readAttachment === 'function' ? deps.readAttachment : async () => null;
  const titleFor = typeof deps.titleFor === 'function' ? deps.titleFor : () => '';
  const onSessionStarted = typeof deps.onSessionStarted === 'function' ? deps.onSessionStarted : () => undefined;
  const windowHoldRaw = typeof deps.windowHold === 'function' ? deps.windowHold : () => null;
  const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer || ((handle) => clearTimeout(handle));
  const source = typeof deps.source === 'string' ? deps.source : '';

  const runs = new Map(); // id -> run
  const released = []; // recent {storedId, liveId, agent} (follow-ups and the window handoff)

  function emit(event) {
    const out = {};
    for (const [key, value] of Object.entries(event)) if (EVENT_KEYS.has(key) && value !== undefined && value !== null && value !== '') out[key] = value;
    try {
      const result = emitRaw(out);
      if (result && typeof result.catch === 'function') result.catch(() => undefined);
    } catch { /* native went away: the panel times out on its own */ }
  }

  function active() {
    return [...runs.values()].filter((run) => !run.settled);
  }

  /** The window's hold on a chat (by stored or live id) on this client, else null (C2S-1). */
  function windowHold(ids, client) {
    for (const id of ids) {
      if (!id) continue;
      let hold = null;
      try { hold = windowHoldRaw(id, client); } catch { hold = null; }
      if (hold && typeof hold === 'object') {
        const liveId = String(hold.liveId ?? '').trim();
        return {
          liveId: SESSION_RE.test(liveId) ? liveId : '',
          storedId: SESSION_RE.test(String(hold.storedId ?? '')) ? String(hold.storedId) : '',
          profile: String(hold.profile ?? '').trim(),
          running: hold.running === true,
        };
      }
    }
    return null;
  }

  function flush(run) {
    if (run.flushTimer) { clearTimer(run.flushTimer); run.flushTimer = null; }
    if (!run.buffer) return;
    const room = QUICK_ASK_LIMITS.answerChars - run.sentChars;
    let text = run.buffer;
    run.buffer = '';
    if (room <= 0) return;
    if (text.length > room) text = Array.from(text).slice(0, room).join('');
    run.sentChars += text.length;
    for (const piece of splitForEvents(text)) emit({ id: run.id, kind: 'delta', text: piece });
  }

  function queueDelta(run, text) {
    if (!text) return;
    run.buffer += text;
    if (!run.flushTimer) run.flushTimer = setTimer(() => { run.flushTimer = null; flush(run); }, QUICK_ASK_LIMITS.flushMs);
  }

  function unbind(run) {
    for (const off of run.offs.splice(0)) { try { off(); } catch { /* already gone */ } }
    if (run.flushTimer) { clearTimer(run.flushTimer); run.flushTimer = null; }
    if (run.titleTimer) { clearTimer(run.titleTimer); run.titleTimer = null; }
    if (run.finishDone) {
      const done = run.finishDone;
      run.finishDone = null;
      done();
    }
  }

  function settle(run, event) {
    if (run.settled) return;
    flush(run);
    run.settled = true;
    emit({ id: run.id, ...event });
  }

  function remember(run) {
    if (!run.storedId) return;
    const index = released.findIndex((entry) => entry.storedId === run.storedId);
    if (index >= 0) released.splice(index, 1);
    released.push({ storedId: run.storedId, liveId: run.liveId, agent: run.agent, subscriptionId: run.subscriptionId, client: run.client });
    while (released.length > QUICK_ASK_LIMITS.keepReleased) released.shift();
  }

  function bind(run, client) {
    const mine = (event) => {
      const id = idOf(event);
      return Boolean(id) && (id === run.liveId || id === run.storedId);
    };
    const on = (name, fn) => {
      try {
        const off = client.on(name, (event) => { if (!run.released) fn(event); });
        if (typeof off === 'function') run.offs.push(off);
      } catch { /* a client without that event */ }
    };
    on('message.delta', (event) => {
      if (!mine(event) || run.settled) return;
      const generation = generationOf(event);
      if (generation !== null) run.generation = generation;
      queueDelta(run, typeof event.payload?.text === 'string' ? event.payload.text : '');
    });
    on('message.complete', (event) => {
      if (!mine(event) || run.settled) return;
      const payload = event.payload || {};
      const status = String(payload.status || payload.outcome || '').toLowerCase();
      if (run.stopRequested || payload.interrupted === true || ['interrupted', 'cancelled', 'canceled', 'stopped'].includes(status)) {
        settle(run, { kind: 'error', code: 'stopped', sessionId: run.storedId });
        return;
      }
      if (status === 'error' || payload.error) {
        settle(run, { kind: 'error', code: 'failed', sessionId: run.storedId });
        return;
      }
      if (!run.sentChars && !run.buffer && typeof payload.text === 'string') queueDelta(run, payload.text);
      flush(run);
      const done = () => settle(run, { kind: 'done', sessionId: run.storedId, title: run.title || cleanTitle(titleFor(run.storedId)) });
      if (run.title) { done(); return; }
      // The chat's name follows its first reply (session.title); wait a moment for it, then report without one.
      run.finishDone = done;
      run.titleTimer = setTimer(() => { run.titleTimer = null; run.finishDone = null; done(); }, QUICK_ASK_LIMITS.titleWaitMs);
    });
    on('session.title', (event) => {
      if (!mine(event)) return;
      const title = cleanTitle(event.payload?.title);
      if (!title) return;
      run.title = title;
      if (run.finishDone) {
        const done = run.finishDone;
        run.finishDone = null;
        if (run.titleTimer) { clearTimer(run.titleTimer); run.titleTimer = null; }
        done();
      }
    });
    for (const name of ['approval.request', 'clarify.request']) {
      on(name, (event) => {
        if (!mine(event) || run.settled) return;
        flush(run);
        emit({ id: run.id, kind: 'needs-you', what: name.startsWith('clarify') ? 'clarify' : 'approval', sessionId: run.storedId });
      });
    }
    on('error', (event) => {
      if (!mine(event) || run.settled) return;
      settle(run, { kind: 'error', code: run.stopRequested ? 'stopped' : 'failed', sessionId: run.storedId });
    });
    on('close', () => {
      if (run.settled) return;
      settle(run, { kind: 'error', code: 'gateway_down', sessionId: run.storedId });
    });
  }

  async function stageAttachments(client, run, items) {
    const refs = [];
    for (const item of items) {
      const stored = await readAttachment(item).catch(() => null);
      const base64 = typeof stored?.base64 === 'string' ? stored.base64 : '';
      if (!base64 || base64.length > Math.ceil(QUICK_ASK_LIMITS.attachmentBytes / 3) * 4) continue;
      const mime = /^[a-z]+\/[A-Za-z0-9.+-]{1,80}$/.test(String(stored.mime || item.mime || '')) ? String(stored.mime || item.mime) : 'application/octet-stream';
      const dataUrl = `data:${mime};base64,${base64}`;
      const name = String(item.name || stored.name || 'attachment').replace(/[\\/]/g, '_').slice(0, 120);
      if (item.kind === 'image' || mime.startsWith('image/')) {
        // Bytes only, never a path (EXTRAS §E5.4).
        await client.request('image.attach_bytes', { session_id: run.liveId, content_base64: dataUrl, filename: name });
      } else {
        const result = await client.request('file.attach', { session_id: run.liveId, data_url: dataUrl, name });
        if (typeof result?.ref_text === 'string' && result.ref_text.startsWith('@file:')) refs.push(result.ref_text.slice(0, 600));
      }
    }
    return refs;
  }

  function cleanAttachments(list) {
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      if (out.length >= QUICK_ASK_LIMITS.attachmentsMax) break;
      if (!raw || typeof raw !== 'object') continue;
      const id = String(raw.id ?? '');
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) continue;
      out.push({ id, name: String(raw.name ?? '').slice(0, 255), mime: String(raw.mime ?? ''), kind: raw.kind === 'image' ? 'image' : 'file' });
    }
    return out;
  }

  /** quick-ask.submit → { ok, sessionId?, code? }. */
  async function submit(input = {}) {
    const value = input && typeof input === 'object' ? input : {};
    const id = String(value.id ?? '');
    if (!ID_RE.test(id)) return { ok: false, code: 'invalid' };
    if (runs.has(id) && !runs.get(id).settled) return { ok: false, code: 'duplicate' };
    const agent = String(value.agent ?? '').trim();
    const text = clipQuestion(value.text).trim();
    const attachments = cleanAttachments(value.attachments);
    const fail = (code) => { emit({ id, kind: 'error', code }); return { ok: false, code }; };
    if (!text && !attachments.length) return fail('empty');
    // The read-only test: nothing is sent, no RPC at all (refusedTotal stays 0).
    if (isReadOnly()) return fail('readonly');
    if (!PROFILE_RE.test(agent) || !isServed(agent)) return fail('agent_unavailable');
    if (active().length >= QUICK_ASK_LIMITS.runsMax) return fail('busy');
    const followUp = SESSION_RE.test(String(value.sessionId ?? '')) ? String(value.sessionId) : '';
    let client = null;
    try { client = await getClient(); } catch { client = null; }
    if (!client || typeof client.request !== 'function') return fail('not_running');

    const run = {
      id, agent, client, storedId: '', liveId: '', subscriptionId: '', generation: null, title: '',
      buffer: '', sentChars: 0, flushTimer: null, titleTimer: null, finishDone: null, offs: [], settled: false, released: false, stopRequested: false,
    };
    runs.set(id, run);
    try {
      // A follow-up on a chat this runner still holds a subscription for reuses it; one on a chat the window has
      // attached on this client goes out on the window's live id (C2S-1: never resumed, never detached here);
      // otherwise the chat is resumed.
      const listening = followUp
        ? [...runs.values()].find((other) => other !== run && !other.released && other.storedId === followUp && other.client === client && other.liveId)
        : null;
      const hold = followUp && !listening ? windowHold([followUp], client) : null;
      const held = hold?.liveId ? hold : null;
      const known = listening
        || (followUp && !held ? released.find((entry) => entry.storedId === followUp && entry.client === client && entry.subscriptionId) : null);
      if (followUp && known && known.agent !== agent) return failRun(run, 'agent_unavailable');
      if (known) {
        run.storedId = known.storedId;
        run.liveId = known.liveId;
        run.subscriptionId = known.subscriptionId;
      } else if (held) {
        if (held.profile !== agent) return failRun(run, 'agent_unavailable');
        // The window's own reply runs there: this run would read that reply's events as its answer.
        if (held.running) return failRun(run, 'busy');
        run.liveId = held.liveId;
        run.storedId = held.storedId || followUp;
        run.subscriptionId = ''; // the window's subscription carries the events; release has nothing to detach
      } else if (followUp) {
        const snapshot = await client.request('session.resume', { session_id: followUp, omit_messages: true, profile: agent });
        run.liveId = String(snapshot?.session_id || '').trim();
        run.storedId = String(snapshot?.stored_session_id || followUp).trim();
        run.subscriptionId = String(snapshot?.subscription_id || '').trim();
        if (snapshot?.profile && String(snapshot.profile) !== agent) return failRun(run, 'agent_unavailable');
      } else {
        const created = await client.request('session.create', sessionCreateParamsFor(client, {
          profile: agent,
          follow_profile_config: true,
          ...(source ? { source } : {}),
        }));
        run.liveId = String(created?.session_id || '').trim();
        run.storedId = String(created?.stored_session_id || created?.session_id || '').trim();
        run.subscriptionId = String(created?.subscription_id || '').trim();
        const acknowledged = String(created?.profile || created?.info?.profile || '').trim();
        if (acknowledged && acknowledged !== agent) return failRun(run, 'agent_unavailable');
      }
      if (!run.liveId || !run.storedId) return failRun(run, 'failed');
      if (run.released) return { ok: false, code: 'released' };
      bind(run, client);
      emit({ id, kind: 'accepted', sessionId: run.storedId, agent });
      if (!followUp) { try { onSessionStarted(run.storedId, agent); } catch { /* the list refreshes later anyway */ } }
      const refs = attachments.length ? await stageAttachments(client, run, attachments) : [];
      if (run.released || run.settled) return { ok: true, sessionId: run.storedId };
      const prompt = [text || 'Attachment-only question.', ...refs].join('\n\n');
      const receipt = await client.request('prompt.submit', promptSubmitParamsFor(client, { session_id: run.liveId, text: prompt }, newPromptSubmissionId()));
      const generation = generationOf(receipt);
      if (generation !== null) run.generation = generation;
      if (Array.isArray(receipt?.prompts) && receipt.prompts.length && !run.settled) {
        emit({ id, kind: 'needs-you', what: String(receipt.prompts[0]?.kind || '').startsWith('clarify') ? 'clarify' : 'approval', sessionId: run.storedId });
      }
      return { ok: true, sessionId: run.storedId };
    } catch {
      if (!run.settled && !run.released) settle(run, { kind: 'error', code: run.stopRequested ? 'stopped' : 'failed', sessionId: run.storedId || undefined });
      unbind(run);
      remember(run);
      return { ok: false, code: 'failed', sessionId: run.storedId || undefined };
    }
  }

  function failRun(run, code) {
    settle(run, { kind: 'error', code });
    unbind(run);
    runs.delete(run.id);
    return { ok: false, code };
  }

  /** quick-ask.stop → session.interrupt with the run's generation (Hermes refuses an interrupt without one). */
  async function stop(id) {
    const run = runs.get(String(id ?? ''));
    if (!run || run.settled || run.released) return false;
    run.stopRequested = true;
    if (!run.liveId) return true; // not admitted yet: the submit settles as stopped
    try {
      const params = { session_id: run.liveId };
      if (Number.isInteger(run.generation)) params.execution_generation = run.generation;
      await run.client.request('session.interrupt', params);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * quick-ask.release (panel closed with a settled run, or "Open in Capiz"): stop listening and forget the
   * run. The chat itself is untouched: a reply still running keeps running in Hermes, and the window's open
   * live-attaches it. The subscription is let go only for a settled run (the window will open it otherwise), and
   * never while the window holds the chat on the same client (C2S-1).
   */
  async function release(id) {
    const run = runs.get(String(id ?? ''));
    if (!run) return false;
    run.released = true;
    flush(run);
    unbind(run);
    runs.delete(run.id);
    remember(run);
    // Another run still listening to the same chat (a follow-up) keeps the subscription.
    const shared = [...runs.values()].some((other) => !other.released && other.storedId === run.storedId);
    if (run.settled && run.subscriptionId && run.liveId && !shared) {
      // C2S-1: Hermes' detach drops this whole connection from the chat's events, the window's subscription included
      // (and Hermes hands one actor the same subscription id on every resume). A chat the window has open or is
      // opening is left attached; the socket lets the runner's subscription go with it.
      if (!windowHold([run.storedId, run.liveId], run.client)) {
        try { await run.client.request('session.detach', { session_id: run.liveId, subscription_id: run.subscriptionId }); } catch { /* the socket lets go with it */ }
      }
      const entry = released.find((item) => item.storedId === run.storedId);
      if (entry) entry.subscriptionId = '';
    }
    return true;
  }

  /** Whether a chat id came from a quick ask in this launch (the window's open waits for a running reply then). */
  function ownsSession(sessionId) {
    const id = String(sessionId ?? '');
    if (!id) return false;
    return released.some((entry) => entry.storedId === id) || [...runs.values()].some((run) => run.storedId === id);
  }

  /** Harness and tests: the runs as data (never text). */
  function snapshot() {
    return [...runs.values()].map((run) => ({ id: run.id, agent: run.agent, sessionId: run.storedId, settled: run.settled, sentChars: run.sentChars }));
  }

  return { submit, stop, release, ownsSession, snapshot };
}
