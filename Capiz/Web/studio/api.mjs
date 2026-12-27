// Capiz: the API client the management pages use (BUILD-PLAN §3, studio-architecture §2-3).
//
//  hermes.rpc   JSON-RPC on ONE management socket per app (never the chat socket: the gateway runs most RPCs one at
//               a time per socket, so a slow management call would hold up the chat's prompt.submit and approval
//               answers). Dialled lazily, re-dialled after studio.reconnect / close, idle-closed after 10 minutes with
//               no calls and no visible page. Every method is classified (RPC_PROFILE) so the profile is sent exactly
//               where its contract declares it; unlisted and forbidden verbs never leave the page.
//  hermes.rest  gateway REST on the listener; ?profile= is always written (default included); the native proxy mints
//               a ticket per request. One retry after re-discovery when the request never reached Hermes.
//  plus downloads, gateway images, remote catalog images (through the native proxy), action/job polling, the shared
//  page scope, read-only flags and a dev call log (metadata only: method, path template, profile, status, ms).
//
// The pure helpers (prepareRpc, buildRestUrl, prepareRestBody, classify*, buildMultipart, actionOutcome, …) are
// exported for the node tests in tests/stage2/f0a/tests. Nothing here logs payloads, tickets or secrets.

import { createGatewayClient, buildDashboardWsEndpoint } from '../lib/gateway-ws.mjs';
import { studioListener, rediscoverStudioGateway, settledStudioRediscovery, studioReconnectDelayMs, isStudioBlockedResponse, msSinceStudioRediscovery } from '../lib/gateway-native.mjs';
import { IS_CAPIZ, nativeCall, refreshStudioGateway, studioGateway } from '../lib/studio-native.mjs';

// ---------------------------------------------------------------------------------------------------------------
// Errors

export class HermesError extends Error {
  /**
   * message: one paragraph, at most 600 characters (what toasts and error cards show). fullMessage: Hermes' whole
   * text, uncut (a scan refusal carries its full report there; P-market hook 2). Defaults to the message.
   */
  constructor(message, { kind = 'server', status = 0, code = '', reason = '', detail = null, method = '', path = '', tier = null, host = '', fullMessage = '' } = {}) {
    super(String(message || 'Hermes request failed'));
    this.name = 'HermesError';
    this.fullMessage = String(fullMessage || '').trim() || this.message;
    this.kind = kind;
    this.status = Number(status) || 0;
    this.code = code === undefined || code === null ? '' : code;
    this.reason = String(reason || '');
    this.detail = detail;
    this.method = String(method || '');
    this.path = String(path || '');
    this.tier = tier || null;
    this.host = String(host || '');
  }
}

export const ERROR_KINDS = Object.freeze(['offline', 'timeout', 'readonly', 'invalid', 'refused', 'scope', 'not_found', 'conflict',
  'unauthorized', 'unavailable', 'unknown_method', 'server', 'forbidden', 'profile_unroutable']);

function abortError() {
  try { return new DOMException('The operation was aborted.', 'AbortError'); } catch {
    const error = new Error('The operation was aborted.');
    error.name = 'AbortError';
    return error;
  }
}

/** True for an AbortError (page hidden/unmounted): pages ignore these. */
export function isAbort(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');
}

// ---------------------------------------------------------------------------------------------------------------
// RPC classification (§3.3-3.5)

const SCOPE_METHODS = ['plugins.manage', 'plugins.catalog.lookup', 'connectors.catalog', 'connectors.list', 'connectors.accounts',
  'connectors.accounts.rename', 'connectors.accounts.remove', 'connectors.policy.get', 'connectors.policy.set', 'connectors.tools',
  'connectors.connect', 'connectors.operation.status', 'connectors.operation.wake', 'connection.respond', 'mcp.servers.list',
  'mcp.servers.status', 'mcp.servers.add', 'mcp.servers.remove', 'mcp.servers.test', 'mcp.servers.set_api_key',
  'mcp.servers.oauth.start', 'mcp.servers.oauth.poll', 'mcp.servers.oauth.cancel', 'reload.mcp', 'inbox.list', 'inbox.read',
  'insights.get', 'model.options', 'session.active_list'];
const EXPLICIT_METHODS = ['profiles.list', 'profiles.describe', 'profiles.configure', 'profiles.create', 'profiles.get_asset', 'profiles.set_asset'];
const NONE_METHODS = ['tools.list', 'toolsets.list', 'tools.show', 'learning.frames', 'learning.detail', 'learning.edit', 'learning.delete',
  'plugins.list', 'runtime.describe'];

export const RPC_PROFILE = Object.freeze(Object.fromEntries([
  ...SCOPE_METHODS.map((m) => [m, 'scope']),
  ...EXPLICIT_METHODS.map((m) => [m, 'explicit']),
  ...NONE_METHODS.map((m) => [m, 'none']),
]));

export const RPC_TIMEOUTS = Object.freeze({
  'plugins.manage:list': 90_000,
  'plugins.manage:inspect': 120_000,
  'plugins.manage:install': 120_000,
  'plugins.manage:update': 120_000,
  'plugins.manage:check': 120_000,
  'plugins.manage:update_all': 600_000,
  'plugins.manage:*': 60_000,
  'connectors.*': 45_000,
  'connection.respond': 45_000,
  'mcp.servers.test': 60_000,
  'mcp.servers.oauth.start': 35_000,
  'reload.mcp': 60_000,
  'profiles.create': 300_000,
  'profiles.configure': 60_000,
  default: 30_000,
});

export const FORBIDDEN_RPC = Object.freeze({
  methods: Object.freeze(['tools.configure', 'skills.manage', 'skills.reload', 'cron.manage', 'reload.env', 'delegation.pause',
    'agents.list', 'process.stop', 'client.capabilities']),
  pluginActions: Object.freeze(['install_desktop', 'remove_desktop', 'presence', 'onboarding']),
  prefixes: Object.freeze(['session.', 'prompt.', 'message.']),
  allowed: Object.freeze(['session.active_list']),
});

/** True when pages may never send this call (§3.5). */
export function isForbiddenRpc(method, params = {}) {
  const name = String(method || '');
  if (FORBIDDEN_RPC.methods.includes(name)) return true;
  if (name === 'plugins.manage' && FORBIDDEN_RPC.pluginActions.includes(String(params?.action || ''))) return true;
  if (FORBIDDEN_RPC.allowed.includes(name)) return false;
  return FORBIDDEN_RPC.prefixes.some((prefix) => name.startsWith(prefix));
}

/** The client timeout for a call (method or method:action keys; plugins.manage defaults to action 'list'). */
export function rpcTimeoutFor(method, params = {}) {
  const name = String(method || '');
  if (name === 'plugins.manage') {
    const action = String(params?.action || 'list');
    return RPC_TIMEOUTS[`plugins.manage:${action}`] ?? RPC_TIMEOUTS['plugins.manage:*'];
  }
  if (RPC_TIMEOUTS[name] !== undefined) return RPC_TIMEOUTS[name];
  if (name.startsWith('connectors.')) return RPC_TIMEOUTS['connectors.*'];
  return RPC_TIMEOUTS.default;
}

function cleanName(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Validate and shape one RPC call. env = { scope, launch }. Returns { method, params, profile, timeoutMs } or throws a
 * HermesError: kind 'forbidden' (never sent by pages), 'invalid' code 'unlisted_method' (not in RPC_PROFILE) or
 * 'scope_all', 'profile_unroutable' (a 'none' verb asked for a non-launch profile: use the REST route).
 */
export function prepareRpc(method, params = {}, opts = {}, env = {}) {
  const name = String(method || '');
  const shaped = params && typeof params === 'object' && !Array.isArray(params) ? { ...params } : {};
  const options = opts && typeof opts === 'object' ? opts : {};
  const launch = cleanName(env.launch) || 'default';
  if (isForbiddenRpc(name, shaped)) {
    throw new HermesError(`Capiz pages don’t send ${name || 'this request'}.`, { kind: 'forbidden', code: 'forbidden_method', method: name });
  }
  const rule = RPC_PROFILE[name];
  if (!rule) {
    throw new HermesError(`${name || 'This method'} isn’t on the Capiz API list.`, { kind: 'invalid', code: 'unlisted_method', method: name });
  }
  let profile = null;
  if (rule === 'scope') {
    if (options.profile === null) {
      profile = cleanName(shaped.profile) || null;
    } else {
      profile = cleanName(options.profile) || cleanName(shaped.profile) || cleanName(env.scope) || launch;
      if (profile === 'all') {
        throw new HermesError('Pick one agent for this request.', { kind: 'invalid', code: 'scope_all', method: name });
      }
      shaped.profile = profile;
    }
  } else if (rule === 'explicit') {
    const asked = cleanName(options.profile);
    if (asked) shaped.profile = asked;
    profile = cleanName(shaped.profile) || null;
  } else {
    const asked = cleanName(options.profile);
    if (Object.prototype.hasOwnProperty.call(shaped, 'profile') || (asked && asked !== launch)) {
      throw new HermesError(`${name} can’t be routed to ${asked || cleanName(shaped.profile) || 'that agent'} over the socket.`, {
        kind: 'profile_unroutable', code: 'profile_unroutable', method: name,
      });
    }
    profile = null;
  }
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : rpcTimeoutFor(name, shaped);
  return { method: name, params: shaped, profile, timeoutMs };
}

// ---------------------------------------------------------------------------------------------------------------
// REST shaping (§3.2)

export const PROFILE_COLLECTION_ROUTES = Object.freeze(['active', 'import', 'sessions', 'sessions/sidebar', 'projects/tree', 'sessions/pull-requests']);
const PROFILE_COLLECTION_HEADS = new Set(['active', 'import', 'sessions', 'projects']);
export const MACHINE_ROUTES = Object.freeze(['/api/health', '/api/system/stats']);

/** '{name}' for /api/profiles/{name}/<suffix> (not a collection route), else null. */
export function profileFromProfilesPath(path) {
  const pathname = String(path || '').split(/[?#]/)[0];
  const match = /^\/api\/profiles\/([^/]+)\/(.+)$/.exec(pathname);
  if (!match) return null;
  let name = match[1];
  try { name = decodeURIComponent(name); } catch { /* keep raw */ }
  if (PROFILE_COLLECTION_HEADS.has(name)) return null;
  return name.trim() || null;
}

/**
 * The full URL and resolved profile for a REST call. env = { scope }. Rules: query values undefined/null/'' dropped;
 * profile undefined → scope, string → that, null → none; /api/profiles/{name}/… forces {name}; the profile is
 * always written as ?profile=, default included.
 */
export function buildRestUrl(listener, path, { query = null, profile } = {}, env = {}) {
  const base = String(listener || '').replace(/\/+$/, '');
  const rawPath = String(path || '/');
  const url = new URL(`${base}${rawPath.startsWith('/') ? '' : '/'}${rawPath}`);
  const params = query && typeof query === 'object' ? { ...query } : {};
  let requested = profile;
  if (requested === undefined && Object.prototype.hasOwnProperty.call(params, 'profile')) requested = params.profile;
  delete params.profile;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      url.searchParams.delete(key);
      for (const item of value) if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item));
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  let resolved = requested === null ? null : (cleanName(requested) || cleanName(env.scope) || 'default');
  const forced = profileFromProfilesPath(url.pathname);
  if (forced) resolved = forced;
  if (resolved === 'all') throw new HermesError('Pick one agent for this request.', { kind: 'invalid', code: 'scope_all', path: url.pathname });
  url.searchParams.delete('profile');
  if (resolved) url.searchParams.set('profile', resolved);
  return { url: url.toString(), profile: resolved, pathname: url.pathname };
}

/**
 * The request body and Content-Type. A JSON body may carry `profile` only if it equals the query profile (else a
 * HermesError kind 'invalid' code 'body_profile_mismatch' before anything is sent).
 */
export function prepareRestBody({ body, bytes, contentType, multipart } = {}, queryProfile = null) {
  if (multipart) {
    const built = buildMultipart(multipart);
    return { body: built.bytes, contentType: built.contentType };
  }
  if (bytes !== undefined && bytes !== null) {
    return { body: toBytes(bytes), contentType: contentType || 'application/octet-stream' };
  }
  if (body === undefined) return { body: undefined, contentType: '' };
  if (body && typeof body === 'object' && !Array.isArray(body) && Object.prototype.hasOwnProperty.call(body, 'profile')) {
    const inBody = body.profile === null || body.profile === undefined ? '' : String(body.profile);
    if (inBody !== String(queryProfile || '')) {
      throw new HermesError('The agent in this request does not match the page’s agent.', { kind: 'invalid', code: 'body_profile_mismatch' });
    }
  }
  return { body: JSON.stringify(body), contentType: 'application/json' };
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  return new Uint8Array(0);
}

function randomBoundary() {
  const bytes = new Uint8Array(12);
  try { globalThis.crypto.getRandomValues(bytes); } catch { for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256); }
  return `----Capiz${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function containsSequence(haystack, needle) {
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** One multipart/form-data body as a single Uint8Array (FormData is untested through the custom scheme). */
export function buildMultipart({ fields = {}, files = [] } = {}, boundary = randomBoundary()) {
  const encoder = new TextEncoder();
  const fileBytes = (Array.isArray(files) ? files : []).map((file) => toBytes(file?.bytes));
  let mark = boundary;
  for (let guard = 0; guard < 5 && fileBytes.some((b) => containsSequence(b, encoder.encode(mark))); guard += 1) mark = randomBoundary();
  const quote = (value) => String(value ?? '').replace(/["\r\n\\]/g, (c) => ({ '"': '%22', '\r': '%0D', '\n': '%0A', '\\': '\\\\' }[c]));
  const chunks = [];
  for (const [name, value] of Object.entries(fields || {})) {
    if (value === undefined || value === null) continue;
    chunks.push(encoder.encode(`--${mark}\r\nContent-Disposition: form-data; name="${quote(name)}"\r\n\r\n${String(value)}\r\n`));
  }
  (Array.isArray(files) ? files : []).forEach((file, index) => {
    const type = String(file?.contentType || 'application/octet-stream').replace(/[\r\n]/g, '');
    chunks.push(encoder.encode(`--${mark}\r\nContent-Disposition: form-data; name="${quote(file?.name || 'file')}"; filename="${quote(file?.filename || 'file')}"\r\nContent-Type: ${type}\r\n\r\n`));
    chunks.push(fileBytes[index]);
    chunks.push(encoder.encode('\r\n'));
  });
  chunks.push(encoder.encode(`--${mark}--\r\n`));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: out, contentType: `multipart/form-data; boundary=${mark}`, boundary: mark };
}

// ---------------------------------------------------------------------------------------------------------------
// Error mapping (§3.6)

function oneParagraph(text, max = 600) {
  // Trailing spaces before a line break go; blank lines stay, so the first paragraph is really the first one (the old
  // /\s+\n/ also ate the blank line and returned up to 600 characters of the whole text).
  const value = String(text || '').replace(/[ \t]+\n/g, '\n').trim();
  const first = value.split(/\n\s*\n/)[0] || '';
  return first.length > max ? `${first.slice(0, max - 1)}…` : first;
}

/** The whole human text of a REST error body, uncut (FastAPI 422 detail arrays are joined). */
export function restErrorText(payload, status = 0) {
  const detail = payload?.detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => (item && typeof item === 'object' ? item.msg || item.message || '' : String(item || ''))).filter(Boolean);
    if (parts.length) return parts.join('; ');
  }
  if (typeof detail === 'string' && detail) return detail;
  if (detail && typeof detail === 'object' && typeof detail.message === 'string') return detail.message;
  if (payload?.error && typeof payload.error === 'object' && typeof payload.error.message === 'string') return payload.error.message;
  if (typeof payload?.message === 'string' && payload.message) return payload.message;
  if (typeof payload?.error === 'string' && payload.error) return payload.error;
  return status ? `Hermes answered ${status}.` : 'Hermes did not answer.';
}

/** The human message from a REST error body: one paragraph, at most 600 characters. */
export function restErrorMessage(payload, status = 0) {
  return oneParagraph(restErrorText(payload, status));
}

/**
 * A REST 409 that is a refusal, not an edit race: Hermes answers 409 for a package-managed install ("Cannot …: this
 * Hermes installation is managed by …"), an administrator-pinned .env key ("Cannot … : it is managed by your
 * administrator …") and other "Cannot …" refusals (hermes_cli/config.py format_managed_message, env_write_refusal;
 * web_routers/_common.py 110-134). P-memory hook 1, P-tools hook 2.
 */
export function isRefusal409(text) {
  const value = String(text || '').trim();
  return /^Cannot\b/i.test(value) || /\bmanaged by\b|\bpackage manager\b|\badministrator\b|\badmin-locked\b|\blocked by\b/i.test(value);
}

/** A HermesError for a non-2xx REST answer (status 0 = no answer). */
export function classifyRestError(status, payload = null, { method = 'GET', path = '' } = {}) {
  const code = Number(status) || 0;
  const fullMessage = restErrorText(payload, code);
  const message = oneParagraph(fullMessage);
  const base = { status: code, method, path, detail: payload, fullMessage };
  const errorField = payload?.error;
  const errorCode = typeof errorField === 'string' ? errorField : (errorField && typeof errorField === 'object' ? String(errorField.code || '') : '');
  const detailText = typeof payload?.detail === 'string' ? payload.detail : '';
  if (code === 0) return new HermesError(message, { ...base, kind: 'offline', code: 'unreachable' });
  if (code === 403 && errorCode === 'studio_readonly') {
    return new HermesError(detailText || message, { ...base, kind: 'readonly', code: 'studio_readonly', reason: 'studio_readonly', tier: payload?.tier || null, host: payload?.host || '' });
  }
  if (code === 403 && errorCode === 'hermes_studio_blocked') return new HermesError(message, { ...base, kind: 'offline', code: 'hermes_studio_blocked' });
  if (code === 403 && (detailText === 'profile_scope_mismatch' || errorCode === 'profile_scope_mismatch')) {
    return new HermesError(message, { ...base, kind: 'scope', code: 'profile_scope_mismatch' });
  }
  if (code === 401) return new HermesError(message, { ...base, kind: 'unauthorized', code: 'unauthorized' });
  if (code === 404) {
    const routeMissing = detailText === 'Not Found' || payload?.mock === 'route not implemented' || /^plugin not found$/i.test(detailText);
    return new HermesError(message, { ...base, kind: routeMissing ? 'unknown_method' : 'not_found', code: routeMissing ? 'route_not_found' : 'not_found' });
  }
  if (code === 409) {
    if (isRefusal409(fullMessage)) return new HermesError(message, { ...base, kind: 'refused', code: errorCode || 'refused' });
    return new HermesError(message, { ...base, kind: 'conflict', code: errorCode || 'conflict' });
  }
  if (code === 503 || errorCode === 'gateway_not_ready') return new HermesError(message, { ...base, kind: 'unavailable', code: errorCode || 'unavailable' });
  if (code === 422) return new HermesError(message, { ...base, kind: 'invalid', code: 'validation' });
  if (code === 400) {
    // A validation problem (FastAPI list, "invalid…", "…required", "must…") is 'invalid'; any other 400 is a refusal.
    const validation = Array.isArray(payload?.detail) || /\b(invalid|required|must|missing|unknown (field|key|parameter))\b/i.test(message);
    return new HermesError(message, { ...base, kind: validation ? 'invalid' : 'refused', code: errorCode || (validation ? 'invalid' : 'refused') });
  }
  if (code >= 500) return new HermesError(message, { ...base, kind: 'server', code: errorCode || 'server' });
  return new HermesError(message, { ...base, kind: 'refused', code: errorCode || 'refused' });
}

/** A HermesError for a failed RPC (the client's Error carries code/data for gateway errors). */
export function classifyRpcError(error, { method = '' } = {}) {
  if (error instanceof HermesError) return error;
  const fullMessage = String(error?.message || 'Gateway RPC failed').trim();
  const message = oneParagraph(fullMessage);
  const code = Number(error?.code ?? error?.rpcCode);
  const data = error?.data && typeof error.data === 'object' ? error.data : {};
  const reason = String(data.reason || '');
  const base = { method, detail: data, reason, fullMessage };
  if (!Number.isFinite(code)) {
    if (/timed out/i.test(message)) return new HermesError(message, { ...base, kind: 'timeout', code: 'timeout' });
    return new HermesError(message, { ...base, kind: 'offline', code: 'socket' });
  }
  if (code === 4001) {
    if (reason === 'studio_readonly' || message === 'studio_readonly') {
      return new HermesError('Read-only live test: this request was not sent to Hermes.', { ...base, kind: 'readonly', code, reason: 'studio_readonly', tier: data.tier || null, host: data.host || '' });
    }
    if (reason === 'invalid_params') return new HermesError(message, { ...base, kind: 'invalid', code });
    if (reason === 'profile_mismatch') return new HermesError(message, { ...base, kind: 'scope', code });
    if (reason === 'runtime_draining') return new HermesError(message, { ...base, kind: 'unavailable', code });
    if (reason === 'not_found') return new HermesError(message, { ...base, kind: 'not_found', code });
    return new HermesError(message, { ...base, kind: 'refused', code });
  }
  if (code === 4000 || code === 4019 || code === 4063) return new HermesError(message, { ...base, kind: 'invalid', code });
  if (code === 4064) {
    // 4064 is "profile unavailable" (scope) unless it names a missing item: reason not_found, or a bare
    // "server 'x' not found" from the legacy MCP verbs (P-mcp hook 2). A message about a profile stays scope.
    const namesItem = !reason && /\bnot found\b/i.test(message) && !/\bprofile\b/i.test(message);
    return new HermesError(message, { ...base, kind: reason === 'not_found' || namesItem ? 'not_found' : 'scope', code });
  }
  if (code === 4041 || code === 4004) return new HermesError(message, { ...base, kind: 'not_found', code });
  if (code === 4090) {
    const org = /^ORG_/.test(reason) || /^ORG_/.test(String(data.code || '')) || /^ORG_/.test(message);
    return new HermesError(message, { ...base, kind: org ? 'refused' : 'conflict', code });
  }
  if (code === 5026 || code === 4031 || code === 4032) return new HermesError(message, { ...base, kind: 'refused', code });
  if (code === -32601) return new HermesError(message, { ...base, kind: 'unknown_method', code });
  if (code >= 5000 && code < 6000) return new HermesError(message, { ...base, kind: 'server', code });
  if (code >= 4000 && code < 5000) return new HermesError(message, { ...base, kind: 'refused', code });
  return new HermesError(message, { ...base, kind: 'server', code });
}

// ---------------------------------------------------------------------------------------------------------------
// Long-running actions (system-usage-localmodels-backups §1.4) and local-model jobs (§1.5)

/** The lines after the last `=== <name> started` header, plus that header (or null). */
export function cutActionLines(lines, name) {
  const list = Array.isArray(lines) ? lines.map((line) => String(line ?? '')) : [];
  const header = `=== ${String(name || '')} started`;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].trimStart().startsWith(header)) return { lines: list.slice(i + 1), header: list[i].trim() };
  }
  return { lines: list, header: null };
}

/** { status: 'running' | 'ok' | 'failed' | 'unknown', exitCode, lines, header, pid } from an action status answer. */
export function actionOutcome(payload, name) {
  const cut = cutActionLines(payload?.lines, name);
  const pid = Number.isFinite(Number(payload?.pid)) && payload?.pid !== null ? Number(payload.pid) : null;
  if (payload?.running === true) return { status: 'running', exitCode: null, lines: cut.lines, header: cut.header, pid };
  const raw = payload?.exit_code;
  if (raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw))) {
    return { status: 'unknown', exitCode: null, lines: cut.lines, header: cut.header, pid };
  }
  const exitCode = Number(raw);
  return { status: exitCode === 0 ? 'ok' : 'failed', exitCode, lines: cut.lines, header: cut.header, pid };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

const TRANSIENT_KINDS = new Set(['offline', 'unavailable', 'timeout']);

/**
 * Poll /api/actions/{name}/status with an injected rest(path, opts) until the action ends.
 * Resolves { status: 'ok' | 'failed' | 'unknown' | 'timeout' | 'gone', exitCode, lines }. While the gateway restarts
 * (offline / unavailable answers) polling continues; a 404 (unknown action) is 'gone'.
 */
export async function pollActionWith(rest, name, { profile, lines = 200, intervalMs = 1200, maxPolls = 240, signal, onUpdate } = {}) {
  let last = { status: 'unknown', exitCode: null, lines: [], header: null };
  let started = false;
  for (let poll = 0; poll < maxPolls; poll += 1) {
    if (signal?.aborted) throw abortError();
    let payload = null;
    try {
      payload = await rest(`/api/actions/${encodeURIComponent(name)}/status`, { query: { lines }, profile, signal, timeoutMs: 15_000 });
    } catch (error) {
      if (isAbort(error)) throw error;
      if (error?.kind === 'not_found' || error?.kind === 'unknown_method') return { status: 'gone', exitCode: null, lines: last.lines };
      if (!TRANSIENT_KINDS.has(error?.kind)) throw error;
      payload = null;
    }
    if (payload) {
      const outcome = actionOutcome(payload, name);
      last = outcome;
      try { onUpdate?.(outcome); } catch { /* a page callback must not stop the poll */ }
      if (outcome.status === 'running') started = true;
      else if (outcome.status !== 'unknown' || started || poll > 0) {
        return { status: outcome.status, exitCode: outcome.exitCode, lines: outcome.lines };
      }
    }
    if (poll < maxPolls - 1) await sleep(intervalMs, signal);
  }
  return { status: 'timeout', exitCode: null, lines: last.lines };
}

/** Poll one local-model job until done/error (700 ms while running, 3 s while paused). */
export async function pollJobWith(rest, jobId, { signal, onUpdate, profile } = {}) {
  for (;;) {
    if (signal?.aborted) throw abortError();
    let job = null;
    try {
      job = await rest(`/api/local-models/jobs/${encodeURIComponent(jobId)}`, { profile, signal });
    } catch (error) {
      if (isAbort(error)) throw error;
      if (error?.kind === 'not_found') return { job_id: jobId, status: 'gone' };
      if (!TRANSIENT_KINDS.has(error?.kind)) throw error;
    }
    if (job) {
      try { onUpdate?.(job); } catch { /* ignore */ }
      if (job.status === 'done' || job.status === 'error') return job;
    }
    await sleep(job?.status === 'paused' ? 3000 : 700, signal);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Live state: listener, profiles, scope, read-only flags, call log

const now = () => Date.now();
const LAUNCH_PROFILE = 'default';

function profileNames() {
  const list = studioGateway().profiles;
  const names = (Array.isArray(list) ? list : []).map((entry) => {
    if (typeof entry === 'string') return entry;
    if (entry && typeof entry === 'object') return String(entry.name || entry.profile_id || entry.id || '');
    return '';
  }).map((name) => name.trim()).filter(Boolean);
  const unique = [...new Set(names)];
  if (!unique.includes(LAUNCH_PROFILE)) unique.unshift(LAUNCH_PROFILE);
  return unique;
}

function activeProfile() {
  try {
    const state = globalThis.__hsApp?.getState?.();
    const name = cleanName(state?.profile);
    if (name) return name;
  } catch { /* chat-core not ready */ }
  return cleanName(studioGateway().activeProfile) || LAUNCH_PROFILE;
}

const scopeState = { value: '', listeners: new Set() };

// rev-web-2: agents renamed on the Agents page (old name → { to, at, served }). A scope that names the old name follows
// the new one once Hermes stops serving the old one; the new name is not treated as missing while Hermes starts serving
// it (a multiplexed gateway rescans after a rename). fix2 (recheck-3): that grace lasts only until the new name is first
// seen served (`served`); after that it is a name like any other, so when Hermes stops serving it (deleted, renamed
// again outside Capiz) scopes move on at once. Entries older than RENAME_GRACE_MS are dropped, and the Agents delete
// flow drops the entries of an agent it deleted (noteProfileRemoved).
const renamedProfiles = new Map();
const RENAME_GRACE_MS = 5 * 60_000;

function pruneRenames() {
  const cutoff = now() - RENAME_GRACE_MS;
  for (const [from, entry] of renamedProfiles) if (entry.at < cutoff) renamedProfiles.delete(from);
}

/** The Agents page renamed an agent: scopes naming `from` move to `to` (rev-web-2). */
export function noteProfileRenamed(from, to) {
  const oldName = cleanName(from);
  const newName = cleanName(to);
  if (!oldName || !newName || oldName === newName) return;
  pruneRenames();
  for (const entry of renamedProfiles.values()) if (entry.to === oldName) { entry.to = newName; entry.served = false; } // a → b, then b → c
  renamedProfiles.set(oldName, { to: newName, at: now(), served: false });
}

/** fix2 (recheck-3): an agent was deleted (the Agents page): forget every rename that led to it or from it. */
export function noteProfileRemoved(name) {
  const value = cleanName(name);
  if (!value) return;
  for (const [from, entry] of renamedProfiles) if (from === value || entry.to === value) renamedProfiles.delete(from);
}

/** Mark the renames whose new name Hermes now serves; returns the entries that were waiting for it. */
function noteServedRenames(names) {
  const fresh = [];
  for (const entry of renamedProfiles.values()) {
    if (!entry.served && names.includes(entry.to)) { entry.served = true; fresh.push(entry); }
  }
  return fresh;
}

/** True when the gateway told Capiz which agents it serves (identify); before that nothing is "missing". */
function servedListKnown() {
  const list = studioGateway().profiles;
  return Array.isArray(list) && list.length > 0;
}

/**
 * Where a scope naming `name` goes when Hermes no longer serves that agent (rev-web-2): the agent's new name after a
 * rename, else the agent the chat uses, else the launch agent. 'all', a served name, a name just renamed to that Hermes
 * has not served yet (it is about to) and any name while the served list is unknown stay as they are. A renamed-to
 * name Hermes served and then stopped serving is treated like any other gone name (fix2, recheck-3).
 */
export function servedScopeFor(name, names = profileNames()) {
  const value = cleanName(name);
  if (!value || value === 'all' || !servedListKnown() || names.includes(value)) return value;
  pruneRenames();
  if ([...renamedProfiles.values()].some((entry) => entry.to === value && !entry.served)) return value;
  const renamed = renamedProfiles.get(value);
  if (renamed && (names.includes(renamed.to) || !renamed.served)) return renamed.to;
  const chat = activeProfile();
  if (chat && chat !== value && names.includes(chat)) return chat;
  return names.includes(LAUNCH_PROFILE) ? LAUNCH_PROFILE : (names[0] || LAUNCH_PROFILE);
}

export const scope = Object.freeze({
  get() {
    if (!scopeState.value) scopeState.value = activeProfile();
    return scopeState.value;
  },
  /** Move the scope off an agent Hermes no longer serves (rev-web-2); the pages reload through onChange. */
  reconcile() {
    const current = scope.get();
    const names = profileNames();
    const fresh = servedListKnown() ? noteServedRenames(names) : [];
    const next = servedScopeFor(current, names);
    if (next && next !== current) {
      scope.set(next);
    } else if (fresh.some((entry) => entry.to === current)) {
      // The scope already named an agent's new name while Hermes was still starting it (pages showed "not available"):
      // now that it is served, the pages read it again (same name, onChange fires once).
      for (const fn of [...scopeState.listeners]) {
        try { fn(current, current); } catch (error) { console.warn('Capiz: scope listener failed', error); }
      }
    }
    return scope.get();
  },
  set(name) {
    const next = cleanName(name);
    if (!next || next === 'all') return;
    const previous = scope.get();
    scopeState.value = next;
    if (next === previous) return;
    // A renamed agent Hermes already serves needs no second reload from reconcile().
    if (servedListKnown()) noteServedRenames(profileNames().filter((item) => item === next));
    for (const fn of [...scopeState.listeners]) {
      try { fn(next, previous); } catch (error) { console.warn('Capiz: scope listener failed', error); }
    }
  },
  onChange(fn) {
    if (typeof fn !== 'function') return () => {};
    scopeState.listeners.add(fn);
    return () => scopeState.listeners.delete(fn);
  },
});

let readOnlyPreview = undefined; // dev UI preview only (harness): never changes what is sent

function boot() {
  return globalThis.Capiz?.boot || {};
}

/** Dev harness: preview the read-only UI ('A' | 'B1' | 'B2'), or null to follow the boot flag again. */
export function setReadOnlyPreview(tier) {
  readOnlyPreview = tier === null || tier === undefined ? undefined : (['A', 'B1', 'B2'].includes(tier) ? tier : 'A');
  try { globalThis.dispatchEvent?.(new CustomEvent('hs:readonly-preview', { detail: { tier: readOnlyPreview ?? null } })); } catch { /* non-DOM */ }
}

function readOnlyNow() {
  if (readOnlyPreview !== undefined) return true;
  return boot().readOnly === true;
}

function readOnlyTierNow() {
  if (readOnlyPreview !== undefined) return readOnlyPreview;
  if (boot().readOnly !== true) return null;
  const tier = boot().readOnlyTier;
  return ['A', 'B1', 'B2'].includes(tier) ? tier : 'A';
}

const CALL_LOG_MAX = 200;
const callLog = [];

function pathTemplate(pathname) {
  return String(pathname || '').split('/').map((segment) => {
    if (!segment) return segment;
    if (segment.length > 24 || /[%@]/.test(segment) || /\d{3,}/.test(segment)) return '{x}';
    return segment;
  }).join('/');
}

function recordCall(kind, name, profile, status, started) {
  callLog.push({ kind, name, profile: profile || null, status, ms: Math.max(0, now() - started) });
  if (callLog.length > CALL_LOG_MAX) callLog.splice(0, callLog.length - CALL_LOG_MAX);
}

function env() {
  return { scope: scope.get(), launch: LAUNCH_PROFILE };
}

async function currentListener() {
  const listener = studioListener();
  if (listener) return listener;
  if (!IS_CAPIZ) return '';
  try { return await refreshStudioGateway(); } catch { return ''; }
}

function linkSignals(signal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, Number(timeoutMs) || 15_000));
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    done() { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// REST

const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD']);

/**
 * Whether rest() may send a request a second time after re-discovery (f0fix RG-4; exported for the node tests).
 * GET/HEAD: after a failed fetch or a blocked answer, whenever a listener is known. Anything else: only after the
 * proxy's 403 hermes_studio_blocked (never reached Hermes) and only when the listener actually changed.
 */
export function shouldRetryRest({ method = 'GET', failedBeforeResponse = false, blocked = false, listener = '', moved = '' } = {}) {
  if (!moved || !(failedBeforeResponse || blocked)) return false;
  if (IDEMPOTENT_METHODS.has(String(method || 'GET').toUpperCase())) return true;
  return Boolean(blocked) && String(moved) !== String(listener || '');
}

async function rest(path, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const method = String(options.method || 'GET').toUpperCase();
  const started = now();
  let recordedProfile = null;
  let recordedPath = String(path || '').split('?')[0];
  if (options.signal?.aborted) throw abortError();
  const listener = await currentListener();
  if (!listener) {
    recordCall('rest', `${method} ${pathTemplate(recordedPath)}`, null, 'offline', started);
    throw new HermesError('Hermes isn’t answering.', { kind: 'offline', code: 'no_listener', method, path: recordedPath });
  }
  const shaped = buildRestUrl(listener, path, { query: options.query, profile: options.profile }, env());
  recordedProfile = shaped.profile;
  recordedPath = shaped.pathname;
  const { body, contentType } = prepareRestBody(options, shaped.profile);
  const headers = { Accept: options.raw ? '*/*' : 'application/json' };
  if (contentType) headers['Content-Type'] = contentType;
  const link = linkSignals(options.signal, options.timeoutMs ?? 15_000);
  const send = (url) => fetch(url, { method, headers, ...(body !== undefined ? { body } : {}), credentials: 'omit', cache: 'no-store', signal: link.signal });
  let status = 'error';
  try {
    let response = null;
    let target = shaped.url;
    try {
      response = await send(target);
    } catch (error) {
      if (link.signal.aborted) throw error;
      response = null;
    }
    // Re-discover once and retry only when resending is safe (BUILD-PLAN §3.2 rule 7, f0fix RG-4). A fetch that
    // rejects may still have reached Hermes (a dropped connection after the handler ran, or the proxy's 60-minute idle
    // limit cutting a long cron trigger), so only GET/HEAD are resent after one. Any other method is resent only after
    // the proxy's own 403 hermes_studio_blocked answer for a stale listener (provably never sent to Hermes), and only
    // when re-discovery found a different listener.
    const blocked = Boolean(response) && await isStudioBlockedResponse(response);
    if (!response || blocked) {
      const moved = await rediscoverStudioGateway({ reason: 'page-rest' });
      if (shouldRetryRest({ method, failedBeforeResponse: !response, blocked, listener, moved })) {
        target = target.replace(listener, moved);
        try { response = await send(target); } catch (error) { if (link.signal.aborted) throw error; response = null; }
      }
    }
    // A refused ticket (401) is answered before any handler runs: re-identify once and retry; a second 401 is offline.
    if (response && response.status === 401) {
      const moved = await rediscoverStudioGateway({ reason: 'page-rest-401', force: true });
      if (moved) {
        target = shaped.url.replace(listener, moved);
        try { response = await send(target); } catch (error) { if (link.signal.aborted) throw error; response = null; }
      }
      if (response && response.status === 401) {
        status = 401;
        throw new HermesError('Hermes didn’t accept Capiz’s ticket.', { kind: 'offline', code: 'unauthorized', status: 401, method, path: recordedPath });
      }
    }
    if (!response) {
      status = 0;
      throw new HermesError('Hermes isn’t answering.', { kind: 'offline', code: 'unreachable', method, path: recordedPath });
    }
    status = response.status;
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch { payload = { detail: text.slice(0, 400) }; }
      throw classifyRestError(response.status, payload, { method, path: recordedPath });
    }
    if (options.raw) return response;
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { return { text }; }
  } catch (error) {
    if (error instanceof HermesError) {
      noteAgentCallError(error);
      throw error;
    }
    if (link.timedOut()) {
      status = 'timeout';
      throw new HermesError('This is taking longer than usual.', { kind: 'timeout', code: 'timeout', method, path: recordedPath });
    }
    if (isAbort(error) || options.signal?.aborted) {
      status = 'aborted';
      throw abortError();
    }
    status = 0;
    throw new HermesError(oneParagraph(error?.message) || 'Hermes isn’t answering.', { kind: 'offline', code: 'fetch_failed', method, path: recordedPath });
  } finally {
    link.done();
    recordCall('rest', `${method} ${pathTemplate(recordedPath)}`, recordedProfile, status, started);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Management socket

const IDLE_CLOSE_MS = 10 * 60 * 1000;
const sock = {
  client: null,
  dialing: null,
  status: 'idle',
  statusListeners: new Set(),
  handlers: new Map(),
  lastUse: 0,
  attempt: 0,
  redialTimer: 0,
  idleTimer: 0,
  pageVisible: false,
  waiting: 0,
  generation: 0,
};

function setStatus(next) {
  if (sock.status === next) return;
  sock.status = next;
  for (const fn of [...sock.statusListeners]) {
    try { fn(next); } catch (error) { console.warn('Capiz: status listener failed', error); }
  }
}

function hasHandlers() {
  for (const set of sock.handlers.values()) if (set.size) return true;
  return false;
}

function wantSocket() {
  return sock.waiting > 0 || (hasHandlers() && (sock.pageVisible || now() - sock.lastUse < IDLE_CLOSE_MS));
}

function dispatchEvent(event) {
  const type = String(event?.type || '');
  for (const key of [type, '*']) {
    const set = sock.handlers.get(key);
    if (!set) continue;
    for (const fn of [...set]) {
      try { fn(event); } catch (error) { console.warn('Capiz: event handler failed', error); }
    }
  }
}

function scheduleIdleCheck() {
  clearTimeout(sock.idleTimer);
  sock.idleTimer = setTimeout(() => {
    if (sock.client && !sock.pageVisible && sock.waiting === 0 && now() - sock.lastUse >= IDLE_CLOSE_MS) {
      closeSocket('idle');
      return;
    }
    if (sock.client) scheduleIdleCheck();
  }, 60_000);
}

function closeSocket(reason = 'close') {
  clearTimeout(sock.redialTimer);
  const client = sock.client;
  sock.client = null;
  sock.generation += 1;
  if (client) {
    try { client.close(); } catch { /* already closed */ }
  }
  void reason;
  setStatus('idle');
}

function scheduleRedial(delayMs) {
  clearTimeout(sock.redialTimer);
  if (!wantSocket()) return;
  sock.redialTimer = setTimeout(async () => {
    try { await settledStudioRediscovery(); } catch { /* keep the old listener */ }
    if (!sock.client && !sock.dialing && wantSocket()) ensureSocket().catch(() => {});
  }, Math.max(250, Number(delayMs) || 750));
}

async function dial() {
  setStatus('connecting');
  const listener = await currentListener();
  if (!listener) {
    setStatus('down');
    throw new HermesError('Hermes isn’t answering.', { kind: 'offline', code: 'no_listener' });
  }
  const generation = ++sock.generation;
  const client = createGatewayClient({ WebSocketImpl: globalThis.WebSocket, requestTimeoutMs: 60_000, readyTimeoutMs: 8_000 });
  client.on('*', (event) => {
    if (generation !== sock.generation) return;
    if (event?.type === 'close') {
      sock.client = null;
      setStatus('down');
      sock.attempt += 1;
      const delay = Number(event?.payload?.studio?.delayMs) || studioReconnectDelayMs(event?.payload?.code, sock.attempt);
      scheduleRedial(delay);
      return;
    }
    if (event?.type === 'studio.reconnect') return;
    dispatchEvent(event);
  });
  try {
    await client.connect(buildDashboardWsEndpoint(listener), ['hermes-gateway-v1']);
  } catch (error) {
    if (generation === sock.generation) {
      sock.client = null;
      setStatus('down');
      sock.attempt += 1;
      scheduleRedial(studioReconnectDelayMs(0, sock.attempt));
    }
    try { client.close(); } catch { /* ignore */ }
    throw new HermesError(oneParagraph(error?.message) || 'Hermes isn’t answering.', { kind: 'offline', code: 'connect_failed' });
  }
  if (generation !== sock.generation) {
    try { client.close(); } catch { /* superseded */ }
    throw new HermesError('The connection was replaced.', { kind: 'offline', code: 'superseded' });
  }
  sock.client = client;
  sock.attempt = 0;
  setStatus('ready');
  scheduleIdleCheck();
  return client;
}

async function ensureSocket() {
  if (sock.client && sock.client.readyState === 1) return sock.client;
  if (sock.dialing) return sock.dialing;
  sock.dialing = dial().finally(() => { sock.dialing = null; });
  return sock.dialing;
}

async function rpc(method, params = {}, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const started = now();
  let prepared;
  try {
    prepared = prepareRpc(method, params, options, env());
  } catch (error) {
    recordCall('rpc', String(method || ''), null, error.kind || 'invalid', started);
    throw error;
  }
  if (options.signal?.aborted) throw abortError();
  sock.lastUse = now();
  sock.waiting += 1;
  let status = 'error';
  try {
    let client;
    try {
      client = await ensureSocket();
    } catch (error) {
      status = 'offline';
      throw error instanceof HermesError ? error : classifyRpcError(error, { method: prepared.method });
    }
    const call = client.request(prepared.method, prepared.params, { timeoutMs: prepared.timeoutMs });
    const result = options.signal
      ? await Promise.race([call, new Promise((_, reject) => {
        if (options.signal.aborted) reject(abortError());
        options.signal.addEventListener('abort', () => reject(abortError()), { once: true });
      })])
      : await call;
    status = 'ok';
    return result;
  } catch (error) {
    if (isAbort(error)) {
      status = 'aborted';
      throw error;
    }
    const mapped = classifyRpcError(error, { method: prepared.method });
    status = mapped.kind;
    noteAgentCallError(mapped);
    throw mapped;
  } finally {
    sock.waiting = Math.max(0, sock.waiting - 1);
    sock.lastUse = now();
    recordCall('rpc', prepared.method + (prepared.method === 'plugins.manage' ? `:${prepared.params.action || 'list'}` : ''), prepared.profile, status, started);
  }
}

function on(type, handler) {
  if (typeof handler !== 'function') return () => {};
  const key = String(type || '*');
  if (!sock.handlers.has(key)) sock.handlers.set(key, new Set());
  sock.handlers.get(key).add(handler);
  sock.lastUse = now();
  if (!sock.client && !sock.dialing) ensureSocket().catch(() => { /* re-dial scheduled */ });
  return () => {
    sock.handlers.get(key)?.delete(handler);
  };
}

/** The shell reports whether a page is visible (keeps the socket open and allows re-dials). */
export function noteStudioPageVisible(visible) {
  sock.pageVisible = Boolean(visible);
  if (sock.pageVisible) sock.lastUse = now();
  if (sock.pageVisible && !sock.client && !sock.dialing && hasHandlers()) ensureSocket().catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------
// fix2 (recheck-2): agents made, renamed or deleted outside Capiz (Terminal `hermes profile …`, Hermes Desktop). Only
// identify (control socket; no gateway REST or RPC) tells Capiz which agents Hermes serves, so Capiz asks it again
// when the window comes back to the front (at most every 10 s), every 120 s while the window is visible, and right
// after a page call fails in a way that says the agent may be gone (at most every 5 s). A changed list raises
// hs:gateway-rediscovered {profilesChanged, added, removed}: scope.reconcile (below), the shell's page scopes, the
// pages' caches and the chat's roster follow it.

export const SERVED_WATCH = Object.freeze({ intervalMs: 120_000, visibleGapMs: 10_000, errorGapMs: 5_000 });
const servedWatch = { started: false, inFlight: null, lastAt: 0, timer: 0, checks: 0 };

/**
 * Ask identify again unless a pass ran less than `minGapMs` ago (any re-discovery counts). Resolves true when a pass
 * ran (the event says whether the list changed). Inert outside Capiz unless `rediscover` is given (tests).
 */
export function checkServedAgents(reason = 'watch', { minGapMs = 0, rediscover = null } = {}) {
  const run = typeof rediscover === 'function' ? rediscover : (IS_CAPIZ ? rediscoverStudioGateway : null);
  if (!run) return Promise.resolve(false);
  if (servedWatch.inFlight) return servedWatch.inFlight;
  const since = Math.min(now() - servedWatch.lastAt, typeof rediscover === 'function' ? Number.POSITIVE_INFINITY : msSinceStudioRediscovery());
  if (minGapMs > 0 && since < minGapMs) return Promise.resolve(false);
  servedWatch.lastAt = now();
  servedWatch.checks += 1;
  servedWatch.inFlight = Promise.resolve()
    .then(() => run({ reason: `served-${String(reason || 'watch')}` }))
    .then(() => true, () => false)
    .finally(() => { servedWatch.inFlight = null; });
  return servedWatch.inFlight;
}

/**
 * True when a failed call suggests Hermes no longer serves the agent it named: a scope refusal (403
 * profile_scope_mismatch, 4001 profile_mismatch, 4064), 1.0.7's "bootstrap binding rejected" (the native layer minted a
 * ticket for a home Hermes stopped serving; gateway/runtime_bootstrap.py) or a 404 naming the profile.
 */
export function suggestsAgentGone(error) {
  if (!error || typeof error !== 'object' || error.kind === 'readonly') return false;
  if (error.kind === 'scope') return true;
  const text = `${error.code ?? ''} ${error.reason ?? ''} ${error.fullMessage ?? error.message ?? ''}`;
  if (/bootstrap binding rejected/i.test(text)) return true;
  return Number(error.status) === 404 && /\b(profile not found|unknown profile)\b/i.test(text);
}

function noteAgentCallError(error) {
  if (!suggestsAgentGone(error)) return;
  void checkServedAgents('call-error', { minGapMs: SERVED_WATCH.errorGapMs });
}

/** Wire the window triggers (once; Capiz only). Exported for the harness and the node tests. */
export function startServedWatch({ doc = globalThis.document, win = globalThis, intervalMs = SERVED_WATCH.intervalMs, check = checkServedAgents } = {}) {
  if (servedWatch.started || !doc || typeof doc.addEventListener !== 'function') return false;
  servedWatch.started = true;
  const visible = () => doc.visibilityState !== 'hidden';
  doc.addEventListener('visibilitychange', () => { if (visible()) void check('visible', { minGapMs: SERVED_WATCH.visibleGapMs }); });
  win.addEventListener?.('focus', () => { void check('focus', { minGapMs: SERVED_WATCH.visibleGapMs }); });
  servedWatch.timer = setInterval(() => { if (visible()) void check('interval', { minGapMs: Math.floor(intervalMs / 2) }); }, intervalMs);
  return true;
}

/** Tests: undo startServedWatch's timer and flag (listeners on a throwaway doc/win simply go away with it). */
export function stopServedWatch() {
  clearInterval(servedWatch.timer);
  servedWatch.timer = 0;
  servedWatch.started = false;
}

/** Harness / tests: how often the watch asked identify, and when it last did. */
export function servedWatchState() {
  return { started: servedWatch.started, checks: servedWatch.checks, lastAt: servedWatch.lastAt, inFlight: Boolean(servedWatch.inFlight) };
}

if (IS_CAPIZ) startServedWatch();

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('hs:gateway-rediscovered', (event) => {
    // rev-web-2: an agent was created, renamed or deleted: the shared scope never stays on one Hermes doesn't serve.
    if (event?.detail?.profilesChanged) scope.reconcile();
    if (!event?.detail?.changed) return;
    if (sock.client) {
      closeSocket('rediscovered');
      if (wantSocket()) ensureSocket().catch(() => {});
    }
  });
  globalThis.addEventListener('hs:profile-changed', (event) => {
    const name = cleanName(event?.detail?.profile);
    if (name) scope.set(name);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Downloads and images

function base64FromBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const DOWNLOAD_FALLBACK_MAX = 16 * 1024 * 1024;

/** A HermesError for a native gateway.download that answered saved:false with an error/code. */
export function downloadError(result, path = '') {
  const status = Number(result?.status) || 0;
  const text = String(result?.error || '').trim();
  const code = String(result?.code || '');
  if (code === 'studio_readonly') {
    return new HermesError(text || 'Read-only live test: this request was not sent to Hermes.', { kind: 'readonly', code, reason: 'studio_readonly', tier: result?.tier || null, host: result?.host || '', path });
  }
  const kind = status === 404 ? 'not_found' : status === 413 ? 'invalid' : status === 401 ? 'unauthorized' : status === 403 || status === 409 ? 'refused' : status >= 500 ? 'server' : (status ? 'refused' : 'server');
  return new HermesError(oneParagraph(text) || 'The download failed.', { kind, status, code: status === 413 ? 'too_large' : (code || 'download_failed'), path, fullMessage: text });
}

async function download(path, { query, profile, suggestedName } = {}) {
  const listener = await currentListener();
  const shaped = buildRestUrl(listener || 'http://127.0.0.1', path, { query, profile }, env());
  const queryObject = Object.fromEntries(new URL(shaped.url).searchParams.entries());
  if (IS_CAPIZ) {
    try {
      const result = await nativeCall('gateway.download', { path: shaped.pathname, query: queryObject, profile: shaped.profile, suggestedName });
      // saved:false with an error (or code) is a failed download, not a cancelled save panel (P-library hook 1).
      if (result && result.saved === false && (result.error || result.code)) throw downloadError(result, shaped.pathname);
      return { saved: Boolean(result?.saved), ...(result?.path ? { path: String(result.path) } : {}) };
    } catch (error) {
      if (error instanceof HermesError) throw error;
      if (!/Unknown bridge op/i.test(String(error?.message || error))) {
        throw new HermesError(oneParagraph(error?.message) || 'The download failed.', { kind: 'server', code: 'download_failed', path: shaped.pathname });
      }
    }
  }
  // Fallback (no native download op): fetch, then the save panel, for files up to 16 MB.
  const response = await rest(path, { query, profile, raw: true, timeoutMs: 120_000 });
  const length = Number(response.headers.get('content-length') || 0);
  if (length > DOWNLOAD_FALLBACK_MAX) {
    throw new HermesError('This file is too large to save from here.', { kind: 'invalid', code: 'too_large', path: shaped.pathname });
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > DOWNLOAD_FALLBACK_MAX) {
    throw new HermesError('This file is too large to save from here.', { kind: 'invalid', code: 'too_large', path: shaped.pathname });
  }
  if (!IS_CAPIZ) return { saved: false };
  const saved = await nativeCall('dialog.saveFile', { suggestedName: suggestedName || 'download', base64: base64FromBytes(bytes) });
  return { saved: Boolean(saved), ...(typeof saved === 'string' ? { path: saved } : {}) };
}

async function imageURL(path, { query, profile, signal } = {}) {
  const response = await rest(path, { query, profile, signal, raw: true, timeoutMs: 30_000 });
  const type = String(response.headers.get('content-type') || '');
  if (type && !/^image\//i.test(type)) throw new HermesError('That isn’t an image.', { kind: 'invalid', code: 'not_image', path });
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

// Remote images (product decision): catalog images and connector logos load through the native proxy (fetch is
// proxied by preload.js; NetworkPolicy.swift allows only the listed image hosts, GET, image types, size cap) and are
// shown as blob: URLs (CSP img-src allows blob: and data: only). Cached per URL; failures are remembered briefly.
const REMOTE_IMAGE_MAX = 5 * 1024 * 1024;
const REMOTE_CACHE_MAX = 300;
const remoteCache = new Map(); // url -> { promise, url?, failedAt? }

function remember(url, entry) {
  remoteCache.delete(url);
  remoteCache.set(url, entry);
  while (remoteCache.size > REMOTE_CACHE_MAX) {
    const [oldest, value] = remoteCache.entries().next().value;
    remoteCache.delete(oldest);
    if (value?.url) { try { URL.revokeObjectURL(value.url); } catch { /* ignore */ } }
  }
}

const REMOTE_IMAGE_HEADER = 'X-Hermes-Studio-Image';
// Raster types only (as NetworkPolicy.swift imageContentTypes): an SVG can carry script, and a blob: URL made from
// it would share the page's origin.
const RASTER_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp',
  'image/x-icon', 'image/vnd.microsoft.icon']);

/** True for a raster image content type (parameters ignored); image/svg+xml is refused. */
export function isRasterImageType(contentType) {
  const base = String(contentType || '').split(';')[0].trim().toLowerCase();
  return RASTER_IMAGE_TYPES.has(base);
}

/** True for an https URL the image tile may try (other schemes are never fetched). */
export function isRemoteImageURL(value) {
  try { return new URL(String(value)).protocol === 'https:'; } catch { return false; }
}

async function remoteImageURL(url, { signal, maxBytes = REMOTE_IMAGE_MAX } = {}) {
  const key = String(url || '');
  if (!isRemoteImageURL(key)) throw new HermesError('Only https images are loaded.', { kind: 'invalid', code: 'not_https' });
  const cached = remoteCache.get(key);
  if (cached?.url) {
    remember(key, cached);
    return cached.url;
  }
  if (cached?.failedAt && now() - cached.failedAt < 5 * 60 * 1000) throw cached.error;
  if (cached?.promise) return cached.promise;
  const started = now();
  const promise = (async () => {
    const link = linkSignals(signal, 20_000);
    let status = 'error';
    try {
      // The marker header makes the native proxy apply its image-only rules (catalog image hosts, GET, raster types,
      // size cap, no page headers) even on raw.githubusercontent.com (f0fix RG-8); it is not forwarded.
      const response = await fetch(key, { method: 'GET', headers: { [REMOTE_IMAGE_HEADER]: '1', Accept: 'image/*' }, credentials: 'omit', cache: 'force-cache', signal: link.signal });
      status = response.status;
      if (!response.ok) {
        const blocked = response.status === 403 && await isStudioBlockedResponse(response);
        throw new HermesError(blocked ? 'Capiz doesn’t load images from this site.' : 'The image didn’t load.', { kind: blocked ? 'refused' : 'not_found', code: blocked ? 'host_not_allowed' : 'image_failed', status: response.status });
      }
      const type = String(response.headers.get('content-type') || '').toLowerCase();
      if (!isRasterImageType(type)) throw new HermesError('That isn’t an image.', { kind: 'invalid', code: 'not_image' });
      const blob = await response.blob();
      if (blob.size > maxBytes) throw new HermesError('The image is too large.', { kind: 'invalid', code: 'too_large' });
      const objectURL = URL.createObjectURL(blob);
      remember(key, { url: objectURL });
      status = 'ok';
      return objectURL;
    } catch (error) {
      const mapped = error instanceof HermesError ? error
        : (link.timedOut() ? new HermesError('The image took too long.', { kind: 'timeout', code: 'timeout' })
          : (isAbort(error) ? error : new HermesError('The image didn’t load.', { kind: 'offline', code: 'image_failed' })));
      if (isAbort(mapped)) remoteCache.delete(key);
      else remember(key, { failedAt: now(), error: mapped });
      throw mapped;
    } finally {
      link.done();
      let host = '';
      try { host = new URL(key).host; } catch { /* ignore */ }
      recordCall('image', `GET https://${host}`, null, status, started);
    }
  })();
  remember(key, { promise });
  return promise;
}

// ---------------------------------------------------------------------------------------------------------------
// Public client

export const hermes = Object.freeze({
  rpc,
  rest,
  download,
  imageURL,
  remoteImageURL,
  pollAction(name, opts = {}) { return pollActionWith(rest, name, opts); },
  pollJob(jobId, opts = {}) { return pollJobWith(rest, jobId, opts); },
  on,
  status() { return sock.status; },
  onStatus(fn) {
    if (typeof fn !== 'function') return () => {};
    sock.statusListeners.add(fn);
    return () => sock.statusListeners.delete(fn);
  },
  profiles: profileNames,
  active: activeProfile,
  launch() { return LAUNCH_PROFILE; },
  scope,
  noteProfileRenamed,
  noteProfileRemoved,
  servedScopeFor,
  checkServedAgents,
  get readOnly() { return readOnlyNow(); },
  get readOnlyTier() { return readOnlyTierNow(); },
  recentCalls() { return callLog.map((entry) => ({ ...entry })); },
});

export default hermes;
