// Capiz native-host helpers shared by the UI modules.
//
// In Capiz the page runs inside a native macOS app (WKWebView). The native layer:
//  - discovers the local gateway through its control socket (`~/.hermes/gateway.sock`),
//  - mints a one-use ticket for every REST request and WebSocket to the gateway listener,
//  - strips the browser Origin header (the gateway refuses native tickets that carry one).
// So in native mode the UI talks to the gateway listener (`api_origin`) only: the canonical
// session-authority socket `/api/ws` plus gateway REST `/api/*`. The :8642 API server is not used.
// See native/HOOKS.md for the full contract.

/** True when running inside Capiz (native bridge present). */
export const IS_CAPIZ = Boolean(globalThis.HSNative && typeof globalThis.HSNative.call === 'function');

/** Call a native bridge op. Rejects outside Capiz. */
export function nativeCall(op, args = {}) {
  if (!IS_CAPIZ) return Promise.reject(new Error('Capiz native bridge unavailable'));
  return globalThis.HSNative.call(op, args);
}

/**
 * The gateway as discovered by native/boot.mjs before the UI loaded:
 * { listener: 'http://127.0.0.1:<port>', profiles: ['default', …], version, activeProfile }
 */
export function studioGateway() {
  return (globalThis.Capiz && globalThis.Capiz.gateway) || { listener: '', profiles: [], version: '', activeProfile: '' };
}

/** The gateway listener origin (no trailing slash), or '' when unknown. */
export function studioListenerOrigin() {
  return String(studioGateway().listener || '').replace(/\/+$/, '');
}

/** Re-discover the gateway (e.g. after a restart moved its port). Returns the new listener origin. */
export async function refreshStudioGateway() {
  if (!IS_CAPIZ) return '';
  const identity = await nativeCall('gateway.identify', { refresh: true }).catch(() => ({ ok: false }));
  if (identity && identity.ok && globalThis.Capiz) {
    globalThis.Capiz.gateway = {
      ...studioGateway(),
      listener: identity.apiOrigin,
      profiles: identity.profiles || [],
      version: identity.codeVersion || studioGateway().version,
    };
  }
  return studioListenerOrigin();
}

/** Register a handler for a native command (menu item, toolbar button, hotkey). Returns an unsubscribe fn. */
export function onStudioCommand(name, handler) {
  if (!globalThis.Capiz || typeof globalThis.Capiz.on !== 'function') return () => {};
  return globalThis.Capiz.on(name, handler);
}

/** Broadcast a UI event other Capiz modules (layout, native glue) can listen to on `window`. */
export function emitStudioEvent(name, detail = {}) {
  try { globalThis.dispatchEvent(new CustomEvent(name, { detail })); } catch { /* non-DOM test env */ }
}
