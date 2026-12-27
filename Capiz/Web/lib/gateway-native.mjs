// Capiz: native-mode helpers for the protocol/support modules (stream lib-protocol).
//
// Inside Capiz the page talks to exactly one Hermes endpoint: the gateway listener
// (`studioListenerOrigin()`, e.g. http://127.0.0.1:<port>), through the native proxy, which mints a
// one-use ticket per REST request and an interactive host-scope ticket per /api/ws dial, and strips
// Origin, X-Hermes-Session-Token and Authorization (see native/HOOKS.md). So in native mode:
//   * no dashboard discovery, no common-port scan, never :9119 / :8642;
//   * no session-token scraping (`window.__HERMES_SESSION_TOKEN__`) and no token header;
//   * :8642-only routes are replaced with gateway equivalents;
//   * verbs the canonical (session-authority) socket blocks are translated to their canonical form.
// Outside Capiz every helper here is inert (returns the browser behaviour's inputs).
//
// MIT, part of the Capiz adaptation of the Hermes Browser Extension. Nothing in this module
// throws at evaluation time.

import { IS_CAPIZ, refreshStudioGateway, studioListenerOrigin, emitStudioEvent, studioGateway } from './studio-native.mjs';

/** True inside Capiz (native bridge present). */
export const STUDIO_NATIVE = IS_CAPIZ;

/**
 * A placeholder credential for code paths that insist on "a token" before they make a request.
 * It is never sent: native-mode request builders omit the header, and the native proxy strips any
 * X-Hermes-Session-Token / Authorization aimed at the listener anyway.
 */
export const STUDIO_NATIVE_TOKEN = 'hermes-studio-native-ticket';

/** The legacy fixed dashboard port the extension falls back to (never used in native mode). */
export const LEGACY_LOCAL_DASHBOARD_URL = 'http://127.0.0.1:9119';

function originOf(value = '') {
  try {
    const url = new URL(String(value || '').trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin;
  } catch {
    return '';
  }
}

function isLoopbackHostname(hostname = '') {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || host.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/** The gateway listener origin in native mode ('' outside Capiz or before discovery). */
export function studioListener() {
  return IS_CAPIZ ? studioListenerOrigin() : '';
}

/** True in native mode when `url` is on the gateway listener's origin. */
export function isStudioListenerUrl(url = '') {
  if (!IS_CAPIZ) return false;
  const listener = originOf(studioListenerOrigin());
  return Boolean(listener) && originOf(url) === listener;
}

/**
 * The dashboard base to use for a "local dashboard" URL. In native mode an empty or loopback URL
 * (a stale cached Desktop port, :9119, :9120, the listener before a restart moved it) always means
 * the current gateway listener; a non-loopback URL is left alone. Outside Capiz: unchanged.
 */
export function studioDashboardBase(url = '') {
  const raw = String(url || '').trim().replace(/\/+$/, '');
  if (!IS_CAPIZ) return raw;
  const listener = studioListenerOrigin();
  if (!raw) return listener;
  try {
    const parsed = new URL(raw);
    if (isLoopbackHostname(parsed.hostname)) return listener || '';
  } catch {
    return listener;
  }
  return raw;
}

/** True in native mode when the dashboard base for `url` is the gateway listener (the proxy authenticates). */
export function studioAuthenticatesDashboard(url = '') {
  return IS_CAPIZ && isStudioListenerUrl(studioDashboardBase(url));
}

/** The default "local dashboard" URL: the listener in native mode, the legacy :9119 otherwise. */
export function localDashboardDefault() {
  return IS_CAPIZ ? (studioListenerOrigin() || '') : LEGACY_LOCAL_DASHBOARD_URL;
}

/**
 * Dashboard auth headers for a request to `baseUrl`. Native mode against the listener: none (the
 * proxy adds a fresh X-Hermes-Gateway-Ticket). Otherwise `{ [headerName]: token }` when a token is held.
 */
export function dashboardAuthHeaders(baseUrl = '', token = '', headerName = 'X-Hermes-Session-Token') {
  if (studioAuthenticatesDashboard(baseUrl)) return {};
  const value = String(token || '').trim();
  return value ? { [headerName]: value } : {};
}

/** Append `?profile=<name>` (or `&profile=`) to a gateway REST URL; 'default' and '' are left out unless `always`. */
export function withProfileQuery(url = '', profile = '', { always = false } = {}) {
  const name = String(profile || '').trim();
  if (!name || (!always && name.toLowerCase() === 'default')) return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('profile', name);
    return parsed.toString();
  } catch {
    return `${url}${String(url).includes('?') ? '&' : '?'}profile=${encodeURIComponent(name)}`;
  }
}

/**
 * One JSON call to a gateway REST route on the listener (native mode only). The proxy authenticates.
 * Throws an Error carrying `status` and the server's detail on a non-2xx answer.
 */
export async function studioGatewayJson(path = '/', {
  method = 'GET',
  body = undefined,
  profile = '',
  profileRequired = false,
  query = null,
  timeoutMs = 8000,
  fetchFn = globalThis.fetch?.bind(globalThis),
} = {}) {
  const listener = studioListener();
  if (!listener) throw Object.assign(new Error('The Hermes gateway listener is not known yet.'), { status: 0, code: 'no-listener' });
  if (typeof fetchFn !== 'function') throw Object.assign(new Error('fetch is unavailable'), { status: 0, code: 'no-fetch' });
  let url = `${listener}${String(path || '/').startsWith('/') ? '' : '/'}${path}`;
  if (query && typeof query === 'object') {
    const parsed = new URL(url);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      parsed.searchParams.set(key, String(value));
    }
    url = parsed.toString();
  }
  url = withProfileQuery(url, profile, { always: profileRequired });
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const send = (target) => fetchFn(target, {
    method,
    headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    credentials: 'omit',
    cache: 'no-store',
    ...(controller ? { signal: controller.signal } : {}),
  });
  try {
    let response;
    try {
      response = await send(url);
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      response = null;
    }
    // The listener moved (gateway restart) or did not answer: re-discover once and retry there.
    if (!response || await isStudioBlockedResponse(response)) {
      const moved = await rediscoverStudioGateway({ reason: 'rest-refused' });
      if (moved && moved !== listener) response = await send(url.replace(listener, moved));
      if (!response) throw Object.assign(new Error('The Hermes gateway did not answer.'), { status: 0, code: 'unreachable' });
    }
    const text = await response.text().catch(() => '');
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = { detail: text.slice(0, 500) }; }
    if (!response.ok) {
      const detail = payload?.detail ?? payload?.error?.message ?? payload?.error;
      const message = typeof detail === 'string' && detail ? detail : `Hermes gateway request failed (${response.status}).`;
      throw Object.assign(new Error(message), { status: Number(response.status) || 0, payload });
    }
    return payload;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * True when the native proxy refused a request because its target is not the current listener
 * (403 `hermes_studio_blocked`: e.g. the page still holds the port a restarted gateway gave up).
 * Reads a clone; the response stays usable.
 */
export async function isStudioBlockedResponse(response) {
  if (!IS_CAPIZ || Number(response?.status) !== 403 || typeof response?.clone !== 'function') return false;
  try {
    const payload = await response.clone().json();
    return payload?.error?.code === 'hermes_studio_blocked';
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Re-discovery after the gateway restarts (its listener port is ephemeral) or drains.

/** WebSocket close codes after which native mode re-discovers the listener before the next dial. */
export const STUDIO_REDISCOVER_CLOSE_CODES = Object.freeze([1006, 1011, 1012, 1013, 4401, 4403]);

let rediscovery = null;
let lastRediscoveryAt = 0;
// A burst of failures (several sockets closing at once, a stale port refused by the proxy) asks the
// control socket once; a pass that finished this recently is reused.
const REDISCOVERY_MIN_INTERVAL_MS = 1500;

/**
 * Re-discover the gateway listener once (concurrent callers share the same pass). Resolves to the
 * listener origin ('' when the gateway is not answering). Emits `hs:gateway-rediscovered`
 * `{ listener, previous, changed, reason, profiles, profilesChanged, added, removed }` on window: `profiles` the agents
 * the gateway serves (identify), `profilesChanged` true when that list differs from the one known before (an agent was
 * created, renamed or deleted, in Capiz or outside it), `added` / `removed` the names that appeared / went away (both
 * [] when nothing changed). Inert outside Capiz.
 */
export function rediscoverStudioGateway({ reason = '', force = false } = {}) {
  if (!IS_CAPIZ) return Promise.resolve('');
  if (rediscovery) return rediscovery;
  if (!force && lastRediscoveryAt && Date.now() - lastRediscoveryAt < REDISCOVERY_MIN_INTERVAL_MS && studioListenerOrigin()) {
    return Promise.resolve(studioListenerOrigin());
  }
  const previous = studioListenerOrigin();
  const previousProfiles = announcedProfileNames();
  rediscovery = (async () => {
    let listener = '';
    try {
      listener = await refreshStudioGateway();
    } catch {
      listener = '';
    }
    lastRediscoveryAt = Date.now();
    const profiles = servedProfileNames();
    const profilesChanged = Boolean(listener) && profiles.length > 0 && profiles.join('\n') !== previousProfiles.join('\n');
    if (listener && profiles.length) announcedProfiles = profiles;
    emitStudioEvent('hs:gateway-rediscovered', {
      listener,
      previous,
      changed: Boolean(listener && listener !== previous),
      reason: String(reason || ''),
      profiles,
      profilesChanged,
      // fix2 (recheck-2): which agents appeared / went away (made, renamed or deleted in Capiz, a terminal or another
      // app), so pages can drop what they hold for an agent Hermes no longer serves.
      added: profilesChanged ? profiles.filter((name) => !previousProfiles.includes(name)) : [],
      removed: profilesChanged && previousProfiles.length ? previousProfiles.filter((name) => !profiles.includes(name)) : [],
    });
    return listener;
  })().finally(() => {
    rediscovery = null;
  });
  return rediscovery;
}

// fix2 (recheck-2): the served list the last hs:gateway-rediscovered reported (seeded from the boot identify). A change
// is measured against it, not against the list right before the pass, so an identify done by another path
// (refreshStudioGateway: a re-dial, a page's first call) cannot swallow the change.
let announcedProfiles = null;
function announcedProfileNames() {
  if (!announcedProfiles || !announcedProfiles.length) announcedProfiles = servedProfileNames();
  return announcedProfiles;
}
if (IS_CAPIZ) announcedProfileNames(); // boot.mjs set Capiz.gateway before the UI modules load

/** The agent names the gateway serves, sorted (Capiz.gateway.profiles from the last identify). */
function servedProfileNames() {
  try {
    const list = studioGateway()?.profiles;
    if (!Array.isArray(list)) return [];
    return [...new Set(list.map((entry) => String(entry?.name ?? entry ?? '').trim()).filter(Boolean))].sort();
  } catch {
    return [];
  }
}

// Security round 2 (rck-6): an agent made, renamed or deleted outside Capiz (a terminal, Hermes Desktop) triggers no
// failure, so nothing above would notice it. A cheap identify (control socket only, no gateway request) runs every
// 20 s while the window is visible, and when the window gets focus or becomes visible again; only a changed served list
// (or listener) starts a full re-discovery, which emits hs:gateway-rediscovered with `added` / `removed`.
export const SERVED_LIST_CHECK_MS = 20_000;
const SERVED_LIST_MIN_GAP_MS = 5_000;
let servedCheck = null;
let lastServedCheckAt = 0;

/** One served-list check. Resolves true when it started a re-discovery (the list or the listener changed). */
export function checkStudioServedList({ reason = 'served-list-check', refresh = refreshStudioGateway } = {}) {
  if (!IS_CAPIZ) return Promise.resolve(false);
  if (rediscovery || servedCheck) return servedCheck || Promise.resolve(false);
  lastServedCheckAt = Date.now();
  const before = announcedProfileNames().join('\n');
  const previousListener = studioListenerOrigin();
  servedCheck = (async () => {
    let listener = '';
    try { listener = await refresh(); } catch { return false; }
    const now = servedProfileNames();
    const changed = Boolean(listener) && ((now.length > 0 && now.join('\n') !== before) || listener !== previousListener);
    if (!changed) return false;
    await rediscoverStudioGateway({ reason, force: true }).catch(() => '');
    return true;
  })().finally(() => { servedCheck = null; });
  return servedCheck;
}

function pageVisible() {
  try { return globalThis.document?.visibilityState !== 'hidden'; } catch { return true; }
}

let servedWatchTimer = null;
/** Starts the periodic served-list check (once; inert outside Capiz or without a DOM). */
export function startStudioServedListWatch({ intervalMs = SERVED_LIST_CHECK_MS } = {}) {
  if (!IS_CAPIZ || servedWatchTimer || typeof globalThis.document === 'undefined') return false;
  servedWatchTimer = setInterval(() => {
    if (pageVisible()) void checkStudioServedList({ reason: 'served-list-check' });
  }, intervalMs);
  servedWatchTimer?.unref?.();
  const soon = () => {
    if (pageVisible() && Date.now() - lastServedCheckAt > SERVED_LIST_MIN_GAP_MS) void checkStudioServedList({ reason: 'served-list-focus' });
  };
  try {
    globalThis.addEventListener?.('focus', soon);
    globalThis.document.addEventListener?.('visibilitychange', soon);
  } catch { /* no DOM events */ }
  return true;
}
if (IS_CAPIZ) startStudioServedListWatch();

/** Wait for a re-discovery already in flight (no new one is started). */
export async function settledStudioRediscovery() {
  if (rediscovery) {
    try { await rediscovery; } catch { /* the listener stays as it was */ }
  }
  return studioListener();
}

/** Milliseconds since the last re-discovery finished (Infinity when none ran). */
export function msSinceStudioRediscovery() {
  return lastRediscoveryAt ? Date.now() - lastRediscoveryAt : Number.POSITIVE_INFINITY;
}

/** Backoff before re-dialing after a close: draining (1013) waits longer; grows per attempt, capped. */
export function studioReconnectDelayMs(code = 0, attempt = 0) {
  const base = Number(code) === 1013 ? 2_000 : 750;
  const step = Math.min(Math.max(0, Number(attempt) || 0), 5);
  return Math.min(15_000, Math.round(base * (2 ** step)));
}

// ---------------------------------------------------------------------------------------------
// Canonical verb translation for the native (session-authority) socket.
//
// gateway-api.md §4.2: on the authority socket the legacy names `session.title`, `session.usage`,
// `session.status`, `session.compress` and `session.activate` are blocked. Callers still written
// against them (sidepanel.js, bot runtimes) are served here through their canonical equivalents so
// they keep working unchanged:
// The authority addresses a running session by a live id that differs from its stored id (events
// carry the live one); resume and mutate take the stored id, so `context.storedIdFor(id)` (the
// client's live->stored map from session.resume/create answers) is applied where the contract
// means the durable session.
//   session.title {session_id, title}   -> session.resume (revision read) + session.mutate rename
//   session.title {session_id}          -> session.info -> { title }
//   session.usage {session_id}          -> session.stats, reshaped to the session.usage dict
//   session.status {session_id}         -> session.resume omit_messages -> { status, running, model, … , output }
//   session.compress {session_id, focus_topic} -> session.resume + session.mutate compress (660 s)
//   session.activate {...}              -> session.resume {...}

export const STUDIO_TRANSLATED_VERBS = Object.freeze(['session.title', 'session.usage', 'session.status', 'session.compress', 'session.activate']);
export const COMPRESS_RPC_TIMEOUT_MS = 660_000;

function cleanText(value) {
  return String(value ?? '').trim();
}

function mutationRequestId(prefix) {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return `${prefix}-${globalThis.crypto.randomUUID()}`;
  } catch { /* fall through */ }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function nonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function refusal(error) {
  return cleanText(error?.data?.reason || error?.message).toLowerCase();
}

async function canonicalRead(request, sessionId, profile, options) {
  const params = { session_id: sessionId, omit_messages: true };
  if (profile) params.profile = profile;
  const snapshot = await request('session.resume', params, options);
  return snapshot && typeof snapshot === 'object' ? snapshot : {};
}

/** session.stats (canonical) reshaped to the legacy session.usage dict; the stats keys are kept too. */
export function usageFromSessionStats(stats = {}) {
  const s = stats && typeof stats === 'object' ? stats : {};
  const used = Number(s.context_tokens) || Number(s.last_prompt_tokens) || 0;
  const max = Number(s.context_length) || Number(s.config_context_length) || 0;
  return {
    ...s,
    model: cleanText(s.model),
    input: Number(s.input_tokens) || 0,
    output: Number(s.output_tokens) || 0,
    reasoning: Number(s.reasoning_tokens) || 0,
    prompt: Number(s.prompt_tokens) || 0,
    completion: Number(s.completion_tokens) || 0,
    total: Number(s.total_tokens) || 0,
    calls: Number(s.api_calls) || 0,
    compressions: Number.isFinite(Number(s.compression_count)) ? Number(s.compression_count) : null,
    context_used: used || null,
    context_max: max || null,
    context_percent: used && max ? Math.min(100, Math.round((used / max) * 100)) : null,
    ...(s.context_source ? { context_source: s.context_source } : {}),
    cache_read: Number(s.cache_read_tokens) || 0,
    cache_write: Number(s.cache_write_tokens) || 0,
    ...(Number.isFinite(Number(s.avg_latency_s)) ? { avg_latency_s: Number(s.avg_latency_s) } : {}),
    ...(Number.isFinite(Number(s.tokens_per_s)) ? { avg_tps: Number(s.tokens_per_s) } : {}),
    ...(Number.isFinite(Number(s.prompt_cache_warm_until)) ? { cache_warm_until: Number(s.prompt_cache_warm_until) } : {}),
  };
}

/** A resume snapshot reshaped to what session.status callers read (structured + the rendered text). */
export function statusFromSnapshot(snapshot = {}) {
  const info = snapshot?.info && typeof snapshot.info === 'object' ? snapshot.info : {};
  const state = cleanText(snapshot?.execution_state).toLowerCase();
  const running = snapshot?.running === true || ['running', 'waiting', 'starting', 'working'].includes(state);
  const model = cleanText(info.model);
  const provider = cleanText(info.provider);
  const generation = nonNegativeInt(snapshot?.execution_generation);
  const lines = [
    `Session: ${cleanText(snapshot?.stored_session_id || snapshot?.session_id)}`,
    `Model: ${model || '(unknown)'} (${provider || 'unknown'})`,
    `Agent Running: ${running ? 'Yes' : 'No'}`,
  ];
  return {
    output: lines.join('\n'),
    status: running ? 'running' : 'idle',
    running,
    ...(state ? { execution_state: state } : {}),
    ...(generation !== null ? { execution_generation: generation } : {}),
    model,
    provider,
    source: 'session.resume',
  };
}

function durableId(context, id) {
  const value = cleanText(id);
  if (!value || typeof context?.storedIdFor !== 'function') return value;
  return cleanText(context.storedIdFor(value)) || value;
}

async function translateTitle(request, params, options, context) {
  const liveId = cleanText(params.session_id);
  const sessionId = durableId(context, liveId);
  const profile = cleanText(params.profile);
  if (!('title' in params) || params.title === undefined || params.title === null) {
    const info = await request('session.info', { session_id: liveId }, options);
    return { title: cleanText(info?.title), session_key: sessionId };
  }
  const title = String(params.title);
  if (!title.trim()) throw Object.assign(new Error('A session title cannot be empty.'), { code: 4021, rpcCode: 4021 });
  const payload = params.voice_chat === true ? { title, voice_chat: true } : { title };
  for (let attempt = 0; ; attempt += 1) {
    const snapshot = await canonicalRead(request, sessionId, profile, options);
    const revision = nonNegativeInt(snapshot.revision);
    if (revision === null) throw Object.assign(new Error('Hermes answered session.resume without a revision.'), { code: 'malformed-snapshot' });
    const target = cleanText(snapshot.stored_session_id) || sessionId;
    try {
      const receipt = await request('session.mutate', {
        session_id: target,
        request_id: mutationRequestId('hs-rename'),
        expected_revision: revision,
        operation: 'rename',
        payload,
      }, options);
      return { title, session_key: cleanText(snapshot.stored_session_id) || target, pending: false, revision: receipt?.revision ?? null };
    } catch (error) {
      if (attempt < 1 && refusal(error) === 'revision_conflict') continue;
      throw error;
    }
  }
}

async function translateCompress(request, params, options, context) {
  const sessionId = durableId(context, params.session_id);
  const profile = cleanText(params.profile);
  const focus = cleanText(params.focus_topic || params.focus);
  const mutateOptions = { ...(options || {}), timeoutMs: Math.max(Number(options?.timeoutMs) || 0, COMPRESS_RPC_TIMEOUT_MS) };
  for (let attempt = 0; ; attempt += 1) {
    const snapshot = await canonicalRead(request, sessionId, profile, options);
    const revision = nonNegativeInt(snapshot.revision);
    const generation = nonNegativeInt(snapshot.execution_generation);
    if (revision === null || generation === null) {
      throw Object.assign(new Error('Hermes answered session.resume without a revision and execution generation.'), { code: 'malformed-snapshot' });
    }
    if (snapshot.running === true) return { compressed: false, lock_held: false, status: 'busy', message: 'A turn is running in this session.' };
    try {
      const receipt = await request('session.mutate', {
        session_id: cleanText(snapshot.stored_session_id) || sessionId,
        request_id: mutationRequestId('hs-compress'),
        expected_revision: revision,
        operation: 'compress',
        payload: focus ? { focus } : {},
        expected_generation: generation,
      }, mutateOptions);
      const result = receipt && typeof receipt === 'object' ? { ...receipt } : {};
      const status = cleanText(result.status).toLowerCase();
      if (status === 'noop') result.summary = { ...(result.summary || {}), noop: true };
      if (status !== 'aborted' && result.summary?.aborted !== true) result.compressed = true;
      return result;
    } catch (error) {
      const reason = refusal(error);
      if (attempt < 1 && (reason === 'revision_conflict' || reason === 'stale_generation')) continue;
      if (reason === 'session_busy') return { compressed: false, lock_held: true, status: 'busy', message: cleanText(error?.message) };
      throw error;
    }
  }
}

/**
 * Serve one blocked legacy verb through its canonical equivalent. `request(method, params, options)`
 * is the raw socket request. Returns `{ handled: false }` for any method it does not translate.
 */
export async function translateBlockedVerb(method, params = {}, request, options = undefined, context = {}) {
  const p = params && typeof params === 'object' ? params : {};
  switch (method) {
    case 'session.title':
      return { handled: true, result: await translateTitle(request, p, options, context) };
    case 'session.usage':
      return { handled: true, result: usageFromSessionStats(await request('session.stats', { session_id: cleanText(p.session_id) }, options)) };
    case 'session.status':
      return { handled: true, result: statusFromSnapshot(await canonicalRead(request, durableId(context, p.session_id), cleanText(p.profile), options)) };
    case 'session.compress':
      return { handled: true, result: await translateCompress(request, p, options, context) };
    case 'session.activate': {
      const resumeParams = {};
      for (const key of ['session_id', 'profile', 'cols', 'omit_messages']) if (p[key] !== undefined && p[key] !== null && p[key] !== '') resumeParams[key] = p[key];
      if (resumeParams.session_id) resumeParams.session_id = durableId(context, resumeParams.session_id);
      return { handled: true, result: await request('session.resume', resumeParams, options) };
    }
    default:
      return { handled: false };
  }
}

// Capiz: session-bound methods that get the session's profile. On the host-scoped native
// socket a session that belongs to a sibling profile is reached only when the request names that
// profile, so the client adds the profile it learned for that session when the caller left it out.
// Verified against 1.0.7 (gateway/session_controls.py `dispatch`, tui_gateway/contracts): a
// non-empty `profile` routes the frame to the sibling authority before any validation; there the
// key is stripped for the closed-key `_PROFILE_IMPLICIT` verbs (clarify.respond, session.info,
// session.mutate, session.stats, session.detach, session.account_usage, prompt.cancel,
// prompt.receipt, prompt.resolve_unknown, … — their contracts have no `profile` field) and kept for
// every other verb, whose params contract must then declare `profile` (all Params models are
// extra="forbid"). Every verb below is either implicit or declares `profile`. Verbs that are neither
// (cron.status, cron.cancel, session.automation, worker.*, model.disconnect, model.save_key,
// reload.mcp, tools.list, tools.show, toolsets.list) would be refused with the key, so they are
// left out on purpose. Without this, answering a question in another agent's chat got 4001
// not_found. The blocked legacy verbs (session.status/title/usage/compress/activate) never reach
// the wire on the authority socket: they are translated to canonical verbs listed here.
export const STUDIO_PROFILE_SCOPED_METHODS = Object.freeze(new Set([
  // _PROFILE_IMPLICIT (stripped after routing)
  'approval.respond', 'clarify.respond', 'prompt.cancel', 'prompt.receipt', 'prompt.replace_queued',
  'prompt.resolve_unknown', 'prompt.resume_queue', 'prompt.steer_queued', 'prompt.submit',
  'session.account_usage', 'session.detach', 'session.events.since', 'session.info',
  'session.interrupt', 'session.mutate', 'session.resume', 'session.stats',
  // contracts that declare `profile` (kept after routing)
  'approval.pending', 'approval.received', 'command.observe', 'commands.catalog', 'complete.path',
  'config.get', 'config.set', 'file.attach', 'image.attach', 'image.attach_bytes', 'image.detach',
  'llm.oneshot', 'media.attach', 'media.attach_bytes', 'model.options', 'onboarding.skip', 'pdf.attach',
  'prompt.background', 'prompt.btw', 'rollback.diff', 'rollback.list', 'rollback.restore',
  'rollback.session_diff', 'session.active_list', 'session.close', 'session.context_breakdown',
  'session.export', 'session.history', 'session.redirect', 'session.steer', 'session.transcript',
  'session.worktrees', 'shell.exec', 'slash.exec', 'subagent.interrupt', 'subagent.list',
  'subagent.steer', 'subagent.tail', 'voice.record', 'wake.start',
]));

// Capiz: the param that names the session for scoped methods that don't use `session_id`.
export const STUDIO_PROFILE_SESSION_KEYS = Object.freeze({ 'session.active_list': 'current_session_id' });

/** Capiz: the session id a scoped request names (see STUDIO_PROFILE_SESSION_KEYS), or ''. */
export function studioScopedSessionId(method, params) {
  if (!params || typeof params !== 'object') return '';
  return String(params[STUDIO_PROFILE_SESSION_KEYS[method] || 'session_id'] || '').trim();
}

/** True when this socket should translate blocked verbs: native mode on a session-authority socket. */
export function shouldTranslateBlockedVerbs(readyPayload) {
  return IS_CAPIZ && readyPayload?.session_authority === true;
}
