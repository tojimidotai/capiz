import { connectionHeadersAsObject } from './connection-headers.mjs';
// Capiz: REST goes to the gateway listener only (never :8642). See studioRequest() below.
import { STUDIO_NATIVE, isStudioBlockedResponse, rediscoverStudioGateway, studioListener } from './gateway-native.mjs';

export const SESSION_LIST_TIMEOUT_MS = 15_000;
// Ordinary calls (status, session CRUD, run control) answer in seconds. A
// gateway that stops answering must not leave them pending forever, so they get
// this deadline unless the caller passes its own signal or timeoutMs.
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DEFAULT_SESSION_LIMIT = 200;
const DEFAULT_MAX_PAGES = 10;
const MAX_ERROR_BODY = 500;
const AUTH_SCHEME = 'Bearer';
// Streams, uploads and agent turns run as long as the model or the transfer
// does, so they are not bounded by default. A turn is a non-stream chat POST;
// compaction also runs a model call.
const UNBOUNDED_REQUEST_PATH = /\/(?:stream|uploads?|transcribe|chat|compress)(?:[/?]|$)/i;

function normalizeBaseUrl(value = '') {
  return String(value || '').trim().replace(/\/+$/, '');
}

function profileScopedPath(path = '', profile = '') {
  const normalizedPath = String(path || '').startsWith('/') ? String(path || '') : `/${path}`;
  const selectedProfile = String(profile || '').trim();
  if (!selectedProfile || /^\/p\/[^/]+(?:\/|$)/.test(normalizedPath)) return normalizedPath;
  return `/p/${encodeURIComponent(selectedProfile)}${normalizedPath}`;
}

function normalizedRows(payload = {}) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.sessions)) return payload.sessions;
  if (Array.isArray(payload.results)) return payload.results;
  if (Array.isArray(payload.messages)) return payload.messages;
  return [];
}

async function readJson(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function boundedErrorBody(payload = {}) {
  const value = payload?.error?.message || payload?.error || payload?.message || '';
  return String(value || '').replace(/\s+/g, ' ').slice(0, MAX_ERROR_BODY).trim();
}

function httpError(action, response, payload) {
  const detail = boundedErrorBody(payload);
  const error = new Error(`${action} failed (${response.status})${detail ? `: ${detail}` : ''}`);
  error.name = 'HermesClientHttpError';
  error.status = response.status;
  return error;
}

function isBinaryBody(body) {
  if (!body || typeof body !== 'object') return false;
  if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) return true;
  for (const type of [globalThis.Blob, globalThis.FormData, globalThis.ReadableStream]) {
    if (typeof type === 'function' && body instanceof type) return true;
  }
  return false;
}

function isUnboundedRequest(path = '', options = {}) {
  if (UNBOUNDED_REQUEST_PATH.test(String(path || ''))) return true;
  const accept = options.headers?.Accept ?? options.headers?.accept ?? '';
  if (/text\/event-stream/i.test(String(accept))) return true;
  return isBinaryBody(options.body);
}

// The deadline a request runs under: an explicit timeoutMs wins (0 disables
// it), then streams, uploads and turns are unbounded, then the client default.
function requestDeadlineMs(path, options, defaultMs) {
  if (Number.isFinite(options.timeoutMs)) return Math.max(0, Number(options.timeoutMs));
  if (isUnboundedRequest(path, options)) return 0;
  return Math.max(0, Number(defaultMs) || 0);
}

// ---------------------------------------------------------------------------------------------
// Capiz: native REST mapping.
//
// In the app every REST call goes to the gateway listener through the native proxy (a fresh
// native-http ticket per request; no Authorization, no X-Hermes-Profile, no Origin). The :8642
// conventions the extension uses are mapped to the listener's gateway REST:
//   /p/<profile>/<path>         -> <path>?profile=<profile>   (gateway REST takes ?profile=)
//   /api/jobs[/…]               -> /api/cron/jobs[/…]?profile=<profile|default>  (profile required;
//                                  /api/jobs/{id}/run -> /api/cron/jobs/{id}/trigger)
//   /v1/skills                  -> /api/skills?profile=
//   /health                     -> /api/status, answered as {status:'ok', platform:'hermes-agent', …}
//   /v1/models                  -> /api/model/options?profile=, answered as an OpenAI model list
// Anything else keeps its path on the listener (/api/sessions…, /api/media…); :8642-only routes
// (/v1/runs/*, /v1/chat/completions, /api/sessions/{id}/chat*) answer 404 there, which their callers
// already read as "not served" (native chat and run control use the canonical socket instead).

const STUDIO_PROFILE_REQUIRED = /^\/api\/(?:cron\/jobs|profiles\/sessions|profiles\/projects\/tree)(?:[/?]|$)/;

function splitPath(path = '') {
  const raw = String(path || '').startsWith('/') ? String(path || '') : `/${path}`;
  const index = raw.indexOf('?');
  return index < 0 ? { pathname: raw, search: '' } : { pathname: raw.slice(0, index), search: raw.slice(index + 1) };
}

/** Exported for tests: the listener path (with query) a native-mode REST call maps to. */
export function studioRestTarget(path = '', activeProfile = '') {
  let { pathname, search } = splitPath(path);
  let profile = String(activeProfile || '').trim();
  const scoped = pathname.match(/^\/p\/([^/]+)(\/.*)?$/);
  if (scoped) {
    try { profile = decodeURIComponent(scoped[1]); } catch { profile = scoped[1]; }
    pathname = scoped[2] || '/';
  }
  let synthetic = '';
  if (/^\/api\/jobs(?:\/|$)/.test(pathname)) {
    // The :8642 Jobs API "run now" is the gateway's /trigger.
    pathname = pathname.replace(/^\/api\/jobs/, '/api/cron/jobs').replace(/^(\/api\/cron\/jobs\/[^/]+)\/run$/, '$1/trigger');
  }
  else if (pathname === '/v1/skills') pathname = '/api/skills';
  else if (pathname === '/health' || pathname === '/health/detailed') { pathname = '/api/status'; synthetic = 'health'; }
  else if (pathname === '/v1/models') { pathname = '/api/model/options'; synthetic = 'models'; }
  const params = new URLSearchParams(search);
  const required = STUDIO_PROFILE_REQUIRED.test(pathname);
  // The aggregate routes take `recents_profile` as their selector; never add a second one.
  if (!params.has('profile') && !params.has('recents_profile') && synthetic !== 'health') {
    if (profile && (required || profile.toLowerCase() !== 'default')) params.set('profile', profile);
    else if (required) params.set('profile', 'default');
  }
  const query = params.toString();
  return { path: `${pathname}${query ? `?${query}` : ''}`, synthetic };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function synthesizeStudioResponse(kind, response) {
  if (!response.ok) return response;
  const payload = await response.clone().json().catch(() => null);
  if (!payload || typeof payload !== 'object') return response;
  if (kind === 'health') {
    return jsonResponse({ ...payload, status: 'ok', platform: 'hermes-agent', version: String(payload.version || '') });
  }
  if (kind === 'models') {
    const data = [];
    const seen = new Set();
    for (const provider of Array.isArray(payload.providers) ? payload.providers : []) {
      const slug = String(provider?.slug || provider?.id || provider?.provider || provider?.name || '').trim();
      for (const model of Array.isArray(provider?.models) ? provider.models : []) {
        const id = String(typeof model === 'string' ? model : model?.id || model?.name || model?.model || '').trim();
        if (!id || seen.has(`${slug}::${id}`)) continue;
        seen.add(`${slug}::${id}`);
        data.push({ id, object: 'model', owned_by: slug || 'provider' });
      }
    }
    return jsonResponse({ object: 'list', data, model: payload.model || '', provider: payload.provider || '' });
  }
  return response;
}

export function createHermesClient({
  fetchImpl = globalThis.fetch,
  getConnection,
  defaultRequestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function.');
  if (typeof getConnection !== 'function') throw new TypeError('getConnection must be a function.');

  // Capiz: the native-mode request (see the mapping above). Same contract as request().
  async function studioRequest(path, options = {}) {
    const connection = getConnection() || {};
    let base = normalizeBaseUrl(studioListener());
    if (!base) base = normalizeBaseUrl(await rediscoverStudioGateway({ reason: 'rest-no-listener' }));
    if (!base) throw new Error('The Hermes gateway is not running (Capiz could not find its listener).');
    const { path: target, synthetic } = studioRestTarget(path, connection.activeProfile);
    const hasBody = typeof options.body !== 'undefined';
    const headers = { ...(hasBody ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
    for (const name of Object.keys(headers)) {
      if (/^(authorization|x-hermes-profile|x-hermes-session-token)$/i.test(name)) delete headers[name];
    }
    const deadlineMs = options.signal ? 0 : requestDeadlineMs(path, options, defaultRequestTimeoutMs);
    const fetchOptions = { ...options };
    delete fetchOptions.redirect;
    delete fetchOptions.timeoutMs;
    const deadline = deadlineMs > 0 && typeof AbortSignal?.timeout === 'function'
      ? { signal: AbortSignal.timeout(deadlineMs) }
      : {};
    const send = (origin) => fetchImpl(`${origin}${target}`, {
      redirect: 'error',
      ...fetchOptions,
      ...deadline,
      headers,
    });
    let response = await send(base);
    // A restarted gateway listens on a new port; the proxy refuses the old one. Re-discover and
    // retry once (bodies are strings/JSON here; streams are never retried).
    if (await isStudioBlockedResponse(response) && !isBinaryBody(options.body)) {
      const moved = normalizeBaseUrl(await rediscoverStudioGateway({ reason: 'rest-blocked' }));
      if (moved && moved !== base) response = await send(moved);
    }
    return synthetic ? synthesizeStudioResponse(synthetic, response) : response;
  }

  async function request(path, options = {}) {
    if (STUDIO_NATIVE) return studioRequest(path, options);
    const connection = getConnection() || {};
    const base = normalizeBaseUrl(connection.gatewayUrl);
    if (!base) throw new Error('Hermes gateway URL is not configured.');
    const hasBody = typeof options.body !== 'undefined';
    const headers = {
      ...connectionHeadersAsObject(connection.connectionHeaders),
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(connection.apiKey ? { Authorization: `${AUTH_SCHEME} ${connection.apiKey}` } : {}),
      ...(connection.activeProfile ? { 'X-Hermes-Profile': connection.activeProfile } : {}),
      ...(options.headers || {}),
    };
    // A caller's own signal always wins; it may be a stream the caller cancels.
    const deadlineMs = options.signal ? 0 : requestDeadlineMs(path, options, defaultRequestTimeoutMs);
    // SECURITY BOUNDARY: Trusted Output — gateway fetch policy. Redirects are
    // always rejected (redirect: 'error' is non-overridable) so a compromised
    // endpoint can never bounce the extension to an attacker-controlled host.
    const fetchOptions = { ...options };
    delete fetchOptions.redirect;
    delete fetchOptions.timeoutMs;
    const deadline = deadlineMs > 0 && typeof AbortSignal?.timeout === 'function'
      ? { signal: AbortSignal.timeout(deadlineMs) }
      : {};
    return fetchImpl(`${base}${profileScopedPath(path, connection.activeProfile)}`, {
      redirect: 'error',
      ...fetchOptions,
      ...deadline,
      headers,
    });
  }

  async function listSessions({
    limit = DEFAULT_SESSION_LIMIT,
    maxPages = DEFAULT_MAX_PAGES,
    requestTimeoutMs = SESSION_LIST_TIMEOUT_MS,
  } = {}) {
    const cleanLimit = Math.max(1, Math.min(500, Number(limit) || DEFAULT_SESSION_LIMIT));
    const cleanMaxPages = Math.max(1, Math.min(20, Number(maxPages) || DEFAULT_MAX_PAGES));
    const merged = [];
    const seen = new Set();
    let offset = 0;
    for (let page = 0; page < cleanMaxPages; page += 1) {
      const response = await request(`/api/sessions?limit=${cleanLimit}&offset=${offset}&include_children=true&order=recent`, {
        method: 'GET',
        signal: typeof AbortSignal?.timeout === 'function'
          ? AbortSignal.timeout(Math.max(1, Number(requestTimeoutMs) || SESSION_LIST_TIMEOUT_MS))
          : undefined,
      });
      const payload = await readJson(response);
      if (!response.ok) throw httpError('Session list', response, payload);
      const rows = normalizedRows(payload);
      for (const row of rows) {
        const id = String(row?.id || row?.session_id || '');
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        merged.push(row);
      }
      // Pins are back-filled outside the server's recency window, and the
      // server may cap the requested limit. Neither changes its next offset.
      const pageLimit = Number(payload.limit ?? payload.pagination?.limit);
      const pageOffset = Number(payload.offset ?? payload.pagination?.offset);
      offset = (Number.isFinite(pageOffset) && pageOffset >= 0 ? pageOffset : offset)
        + (Number.isFinite(pageLimit) && pageLimit > 0 ? pageLimit : rows.length);
      const hasMore = Boolean(payload.has_more ?? payload.hasMore ?? payload.pagination?.hasMore);
      const total = Number(payload.total || payload.pagination?.total || 0);
      if (!rows.length || (!hasMore && (!total || offset >= total))) break;
    }
    return merged;
  }

  async function getSessionMessages(sessionId) {
    const cleanSessionId = String(sessionId || '').trim();
    if (!cleanSessionId) return [];
    const response = await request(`/api/sessions/${encodeURIComponent(cleanSessionId)}/messages`, { method: 'GET' });
    const payload = await readJson(response);
    if (!response.ok) throw httpError('Session messages', response, payload);
    return normalizedRows(payload);
  }

  return Object.freeze({
    fetch: request,
    getSessionMessages,
    listSessions,
    readJson,
  });
}
