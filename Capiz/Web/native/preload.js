/*
 * Capiz native preload — injected at document start into hermes-studio://app pages.
 *
 * Provides:
 *  - window.HSNative.call(op, args)      → promise; talks to the Swift NativeBridge
 *  - network routing: fetch / XHR / EventSource to http(s) go through the native proxy
 *    (no browser Origin header, no CORS); WebSocket is replaced by a native-backed shim
 *  - chrome.storage.{local,sync,session} backed by the app's data folder
 *  - window.Capiz.command(name, payload) for menu/toolbar/hotkey commands
 *
 * Security round: AppDelegate injects this file only after checking it against the build-time manifest, wrapped as
 * `((__hsProxyNonce) => { <this file> })("<per-launch nonce>")`. The nonce stays in this closure: every proxied
 * fetch/XHR carries it as `X-HS-Proxy`, and the native proxy refuses requests without it (element loads, frames,
 * workers, navigations and other realms can't add it). See native/HOOKS.md "Security round".
 */
(() => {
  'use strict';
  if (window.HSNative) return;
  // eslint-disable-next-line no-undef
  const PROXY_NONCE = typeof __hsProxyNonce === 'string' ? __hsProxyNonce : '';
  const NONCE_HEADER = 'X-HS-Proxy';

  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.hs;
  // Security round (webrtc-default): a GPT-Live session lease, granted natively right after a user click (voice.begin).
  let voiceLeaseUntil = 0;
  const call = (op, args = {}) => {
    if (!handler) return Promise.reject(new Error('Capiz bridge unavailable'));
    const pending = handler.postMessage(Object.assign({ op }, args));
    if (op === 'voice.begin') {
      return pending.then((reply) => {
        if (reply && reply.ok === true) voiceLeaseUntil = Date.now() + 20_000;
        return reply;
      });
    }
    return pending;
  };
  const ORIGIN = location.origin; // hermes-studio://app

  // ---------- base64 helpers ----------
  const utf8ToB64Url = (s) => {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const b64ToBytes = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const bytesToB64 = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };

  // ---------- network routing ----------
  const proxyURL = (raw) => {
    try {
      const u = new URL(String(raw), location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') return `${ORIGIN}/__proxy/${utf8ToB64Url(u.href)}`;
    } catch (_) { /* not a URL */ }
    return null;
  };

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function hsFetch(input, init) {
    const isRequest = typeof Request !== 'undefined' && input instanceof Request;
    const url = isRequest ? input.url : (input instanceof URL ? input.href : String(input));
    const target = proxyURL(url);
    if (!target) return nativeFetch(input, init);
    if (!isRequest) {
      // Security round: the per-launch nonce rides on every proxied request (same-origin mode, so no header is dropped).
      const headers = new Headers(init && init.headers);
      headers.set(NONCE_HEADER, PROXY_NONCE);
      return nativeFetch(target, Object.assign({}, init, { headers, mode: 'same-origin', credentials: 'omit' }));
    }
    // Re-materialize a Request: custom-scheme uploads need a concrete body, not a stream.
    const method = (init && init.method) || input.method || 'GET';
    const headers = new Headers(input.headers);
    if (init && init.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    headers.set(NONCE_HEADER, PROXY_NONCE);
    let body = init && 'body' in init ? init.body : undefined;
    if (body === undefined && method !== 'GET' && method !== 'HEAD') body = await input.clone().arrayBuffer();
    return nativeFetch(target, { method, headers, body, signal: (init && init.signal) || input.signal, mode: 'same-origin', credentials: 'omit', cache: 'no-store' });
  };

  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    const target = proxyURL(url);
    const result = xhrOpen.call(this, method, target || url, ...rest);
    if (target) xhrSetHeader.call(this, NONCE_HEADER, PROXY_NONCE);
    return result;
  };

  // Security round: EventSource can't carry the nonce header, and nothing in Capiz uses it, so web URLs are refused
  // (use fetch() and read the stream). App-relative URLs keep the native behaviour.
  if (window.EventSource) {
    const NativeEventSource = window.EventSource;
    window.EventSource = function HSEventSource(url, config) {
      if (proxyURL(url)) throw new TypeError('EventSource to web addresses is not available in Capiz; use fetch().');
      return new NativeEventSource(url, config);
    };
    window.EventSource.prototype = NativeEventSource.prototype;
    window.EventSource.CONNECTING = 0; window.EventSource.OPEN = 1; window.EventSource.CLOSED = 2;
  }

  // ---------- WebSocket shim ----------
  const sockets = new Map();
  let socketSeq = 0;
  class HSWebSocket extends EventTarget {
    constructor(url, protocols) {
      super();
      this.url = String(url);
      this.readyState = HSWebSocket.CONNECTING;
      this.protocol = '';
      this.extensions = '';
      this.bufferedAmount = 0;
      this.binaryType = 'blob';
      this.onopen = this.onmessage = this.onerror = this.onclose = null;
      this._id = `ws${Date.now().toString(36)}-${++socketSeq}`;
      sockets.set(this._id, this);
      const list = protocols == null ? [] : (Array.isArray(protocols) ? protocols : [protocols]).map(String);
      call('ws.open', { id: this._id, url: this.url, protocols: list }).catch((err) => {
        this._event({ type: 'error', message: String(err && err.message || err) });
        this._event({ type: 'close', code: 1006, reason: 'open failed', wasClean: false });
      });
    }
    send(data) {
      if (this.readyState !== HSWebSocket.OPEN) throw new DOMException('WebSocket is not open', 'InvalidStateError');
      if (typeof data === 'string') { call('ws.send', { id: this._id, text: data }); return; }
      const sendBytes = (bytes) => call('ws.send', { id: this._id, base64: bytesToB64(bytes) });
      if (data instanceof ArrayBuffer) sendBytes(new Uint8Array(data));
      else if (ArrayBuffer.isView(data)) sendBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      else if (data instanceof Blob) data.arrayBuffer().then((b) => sendBytes(new Uint8Array(b)));
      else call('ws.send', { id: this._id, text: String(data) });
    }
    close(code, reason) {
      if (this.readyState >= HSWebSocket.CLOSING) return;
      this.readyState = HSWebSocket.CLOSING;
      call('ws.close', { id: this._id, code: code || 1000, reason: reason || '' });
    }
    _fire(event, handlerName) {
      this.dispatchEvent(event);
      const h = this[handlerName];
      if (typeof h === 'function') { try { h.call(this, event); } catch (e) { console.error(e); } }
    }
    _event(ev) {
      switch (ev.type) {
        case 'open':
          this.readyState = HSWebSocket.OPEN;
          this.protocol = ev.protocol || '';
          this._fire(new Event('open'), 'onopen');
          break;
        case 'message': {
          let data = ev.data;
          if (ev.binary) {
            const bytes = b64ToBytes(ev.data);
            data = this.binaryType === 'arraybuffer' ? bytes.buffer : new Blob([bytes]);
          }
          this._fire(new MessageEvent('message', { data, origin: new URL(this.url).origin }), 'onmessage');
          break;
        }
        case 'error':
          this._fire(new Event('error'), 'onerror');
          break;
        case 'close':
          if (this.readyState === HSWebSocket.CLOSED) return;
          this.readyState = HSWebSocket.CLOSED;
          sockets.delete(this._id);
          this._fire(new CloseEvent('close', { code: ev.code || 1005, reason: ev.reason || '', wasClean: !!ev.wasClean }), 'onclose');
          break;
      }
    }
  }
  HSWebSocket.CONNECTING = 0; HSWebSocket.OPEN = 1; HSWebSocket.CLOSING = 2; HSWebSocket.CLOSED = 3;
  Object.assign(HSWebSocket.prototype, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.__hsWS = { _dispatch(id, ev) { const s = sockets.get(id); if (s) s._event(ev); } };
  window.WebSocket = HSWebSocket;

  // ---------- chrome.storage ----------
  const storageListeners = { any: new Set(), local: new Set(), sync: new Set(), session: new Set() };
  const normalizeGet = (keys) => {
    if (keys == null) return { list: null, defaults: {} };
    if (typeof keys === 'string') return { list: [keys], defaults: {} };
    if (Array.isArray(keys)) return { list: keys.map(String), defaults: {} };
    if (typeof keys === 'object') return { list: Object.keys(keys), defaults: keys };
    return { list: [], defaults: {} };
  };
  const withCallback = (promise, cb) => {
    if (typeof cb === 'function') {
      promise.then((v) => { try { cb(v); } catch (e) { console.error(e); } }, (err) => {
        lastError = { message: String(err && err.message || err) };
        try { cb(undefined); } finally { lastError = undefined; }
      });
      return undefined;
    }
    return promise;
  };
  const jsonClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const makeArea = (area) => ({
    get(keys, cb) {
      if (typeof keys === 'function') { cb = keys; keys = null; }
      const { list, defaults } = normalizeGet(keys);
      const p = call('storage.get', { area, keys: list }).then((found) => Object.assign({}, jsonClone(defaults), found || {}));
      return withCallback(p, cb);
    },
    set(items, cb) { return withCallback(call('storage.set', { area, items: jsonClone(items) || {} }).then(() => undefined), cb); },
    remove(keys, cb) { return withCallback(call('storage.remove', { area, keys: [].concat(keys).map(String) }).then(() => undefined), cb); },
    clear(cb) { return withCallback(call('storage.clear', { area }).then(() => undefined), cb); },
    getBytesInUse(keys, cb) {
      if (typeof keys === 'function') { cb = keys; keys = null; }
      return withCallback(call('storage.bytesInUse', { area, keys: keys == null ? null : [].concat(keys) }), cb);
    },
    setAccessLevel() { return Promise.resolve(); },
    onChanged: {
      addListener: (fn) => storageListeners[area].add(fn),
      removeListener: (fn) => storageListeners[area].delete(fn),
      hasListener: (fn) => storageListeners[area].has(fn),
    },
    QUOTA_BYTES: 1024 * 1024 * 1024,
  });
  let lastError;
  window.__hsStorage = {
    _changed(changes, area) {
      for (const fn of storageListeners.any) { try { fn(changes, area); } catch (e) { console.error(e); } }
      for (const fn of storageListeners[area] || []) { try { fn(changes); } catch (e) { console.error(e); } }
    },
  };
  const storage = {
    local: makeArea('local'),
    sync: makeArea('sync'),
    session: makeArea('session'),
    managed: makeArea('local'),
    onChanged: {
      addListener: (fn) => storageListeners.any.add(fn),
      removeListener: (fn) => storageListeners.any.delete(fn),
      hasListener: (fn) => storageListeners.any.has(fn),
    },
  };

  // ---------- command bus ----------
  const commandHandlers = new Map();
  // Capiz: a command that arrives before any handler registered (menu, hotkey or a
  // notification click during startup) is held for a minute and delivered to the first handler.
  const pendingCommands = new Map();
  const PENDING_COMMAND_TTL_MS = 60_000;
  window.Capiz = {
    boot: window.__HS_BOOT || {},
    command(name, payload) {
      const handlers = commandHandlers.get(name);
      if (!handlers || !handlers.size) {
        pendingCommands.set(name, { payload: payload || {}, at: Date.now() });
        console.debug('[Capiz] command held until a handler registers', name);
        return false;
      }
      pendingCommands.delete(name);
      for (const fn of handlers) { try { fn(payload || {}); } catch (e) { console.error(e); } }
      return true;
    },
    on(name, fn) {
      if (typeof fn !== 'function') return () => {};
      if (!commandHandlers.has(name)) commandHandlers.set(name, new Set());
      commandHandlers.get(name).add(fn);
      const held = pendingCommands.get(name);
      if (held) {
        pendingCommands.delete(name);
        if (Date.now() - held.at < PENDING_COMMAND_TTL_MS) {
          setTimeout(() => { try { fn(held.payload); } catch (e) { console.error(e); } }, 0);
        }
      }
      return () => commandHandlers.get(name).delete(fn);
    },
  };

  window.HSNative = {
    call,
    proxyURL,
    get lastError() { return lastError; },
    storage,
    b64: { utf8ToB64Url, b64ToBytes, bytesToB64 },
  };

  // ---------- console → app log (errors and warnings only, rate-limited) ----------
  let logBudget = 400;
  const forward = (level, args) => {
    if (logBudget <= 0) return;
    logBudget -= 1;
    try {
      const text = args.map((a) => {
        if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack || ''}`;
        if (typeof a === 'object') { try { return JSON.stringify(a).slice(0, 2000); } catch (_) { return String(a); } }
        return String(a);
      }).join(' ');
      call('log', { level, message: text.slice(0, 4000) }).catch(() => {});
    } catch (_) { /* never throw from logging */ }
  };
  for (const level of ['error', 'warn']) {
    const original = console[level].bind(console);
    console[level] = (...args) => { forward(level === 'error' ? 'error' : 'info', [`console.${level}:`, ...args]); original(...args); };
  }
  window.addEventListener('error', (e) => {
    // Capiz (integrator): WebKit reports this benign layout notice as an error event; it
    // carries no failure (the observer runs again next frame), so keep it out of the app log.
    if (/^ResizeObserver loop/.test(String(e.message || ''))) return;
    forward('error', [`uncaught: ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`]);
  });
  window.addEventListener('unhandledrejection', (e) => forward('error', ['unhandled rejection:', e.reason]));
  // Capiz (Stage 2 integration): dev builds note every Content-Security-Policy refusal, so checks can assert
  // none happen: window.__hsCspViolations (last 50). Security round (sec-web-8): every build reports each refusal to
  // the native security log (`security.report`, at most 50 per page load). Only the directive and the blocked origin
  // are kept (never a full URL, which could carry a path or query).
  {
    const devBuild = window.__HS_BOOT && window.__HS_BOOT.dev === true;
    const cspSeen = [];
    if (devBuild) Object.defineProperty(window, '__hsCspViolations', { value: cspSeen, configurable: true });
    let cspReports = 0;
    document.addEventListener('securitypolicyviolation', (e) => {
      let blocked = String(e.blockedURI || '');
      try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(blocked)) blocked = new URL(blocked).origin; } catch (_) { /* keep the scheme word */ }
      const entry = { directive: String(e.effectiveDirective || e.violatedDirective || ''), blocked: blocked.slice(0, 120), at: Date.now() };
      if (devBuild) {
        cspSeen.push(entry);
        if (cspSeen.length > 50) cspSeen.shift();
      }
      if (cspReports < 50) {
        cspReports += 1;
        call('security.report', { kind: 'csp', directive: entry.directive.slice(0, 60), blocked: entry.blocked || '(inline)' }).catch(() => {});
      }
    });
  }

  // ---------- chrome.* (the subset the UI uses; browser-only namespaces are intentionally absent) ----------
  const APP_VERSION = (window.__HS_BOOT && window.__HS_BOOT.version) || '0.0.0';
  const RUNTIME_ID = 'hermes-studio';
  const makeEvent = () => {
    const set = new Set();
    return {
      addListener: (fn) => set.add(fn),
      removeListener: (fn) => set.delete(fn),
      hasListener: (fn) => set.has(fn),
      hasListeners: () => set.size > 0,
      _emit: (...args) => { for (const fn of set) { try { fn(...args); } catch (e) { console.error(e); } } },
    };
  };
  const noReceiver = () => Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
  const noTab = (id) => Promise.reject(new Error(`No tab with id: ${id}.`));

  const openExternal = (url) => call('shell.openExternal', { url: String(url) }).catch(() => false);

  // Messages the extension UI would have sent to its background service worker.
  const routeRuntimeMessage = async (message) => {
    const type = message && message.type;
    if (typeof type !== 'string') return noReceiver();
    if (type === 'HERMES_LOOPBACK_FETCH') {
      try {
        const res = await window.fetch(message.url, { method: message.method || 'GET', headers: message.headers || {}, cache: 'no-store' });
        const body = (message.method || 'GET').toUpperCase() === 'HEAD' ? '' : await res.text();
        return { ok: res.ok, status: res.status, body, contentType: res.headers.get('content-type') || '' };
      } catch (err) {
        return { ok: false, status: 0, error: String(err && err.message || err) };
      }
    }
    if (type === 'HERMES_SYNC_GATEWAY_RULES') return { ok: true };
    if (type.startsWith('HERMES_CONTROLLER_')) return { ok: false, error: 'controller_worker_unavailable' };
    if (type === 'HERMES_WAKE_GET_STATE') return { ok: true, enabled: false, state: 'off', mode: 'off' };
    if (type.startsWith('HERMES_WAKE_')) return { ok: false, error: 'wake_unavailable' };
    if (type === 'HERMES_CONTEXT_MENU_REQUEST_CLAIM') return null;
    if (type.startsWith('HERMES_CONTEXT_MENU_')) return { ok: false, error: 'context_menus_unavailable' };
    if (type === 'HERMES_WEB_OPENING_START') { if (message.url) openExternal(message.url); return { ok: true, mode: 'quiet' }; }
    if (type === 'HERMES_BACKGROUND_APPROVAL_VISIBLE') return { ok: true };
    if (type === 'HERMES_GET_YOUTUBE_TRANSCRIPT') return { ok: false, reason: 'transcripts_disabled' };
    // Theme marketplace and everything else: no background worker; callers fall back in-page.
    return noReceiver();
  };

  let downloadSeq = 0;
  const downloadStates = new Map();
  const downloadsChanged = makeEvent();
  const runtimeOnMessage = makeEvent();

  const chromeShim = {
    runtime: {
      id: RUNTIME_ID,
      getURL: (path) => new URL(String(path || ''), `${ORIGIN}/`).href,
      getManifest: () => ({
        manifest_version: 3, name: 'Capiz', short_name: 'Capiz', version: APP_VERSION,
        content_scripts: [], side_panel: { default_path: 'sidepanel.html' }, background: {}, permissions: ['storage'],
      }),
      getPlatformInfo: (cb) => withCallback(Promise.resolve({ os: 'mac', arch: 'arm64', nacl_arch: 'arm' }), cb),
      sendMessage: (...args) => {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const message = args.length > 1 && typeof args[0] === 'string' ? args[1] : args[0];
        return withCallback(routeRuntimeMessage(message), cb);
      },
      onMessage: runtimeOnMessage,
      onInstalled: makeEvent(),
      onStartup: makeEvent(),
      reload: () => location.reload(),
      get lastError() { return lastError; },
      openOptionsPage: () => window.Capiz.command('open-settings'),
    },
    storage,
    i18n: {
      getUILanguage: () => navigator.language || 'en',
      getMessage: () => '',
      getAcceptLanguages: (cb) => withCallback(Promise.resolve(navigator.languages || [navigator.language]), cb),
    },
    downloads: {
      download: (options, cb) => {
        const id = ++downloadSeq;
        const p = (async () => {
          const res = await window.fetch(options.url);
          const bytes = new Uint8Array(await res.arrayBuffer());
          const name = (options.filename || '').split('/').pop() || 'download';
          downloadStates.set(id, 'in_progress');
          // Security round (sec-net-3): the saved file is quarantined natively; its origin is recorded when it is a web URL.
          const originURL = /^https?:/i.test(String(options.url || '')) ? String(options.url).slice(0, 2000) : undefined;
          const saved = await call('dialog.saveFile', { suggestedName: name, base64: bytesToB64(bytes), originURL });
          const state = saved ? 'complete' : 'interrupted';
          downloadStates.set(id, state);
          setTimeout(() => downloadsChanged._emit({ id, state: { current: state } }), 0);
          return id;
        })();
        return withCallback(p, cb);
      },
      search: (query, cb) => withCallback(Promise.resolve(query && query.id != null && downloadStates.has(query.id)
        ? [{ id: query.id, state: downloadStates.get(query.id) }] : []), cb),
      onChanged: downloadsChanged,
      show: () => {},
    },
    declarativeNetRequest: {
      // The native proxy never sends Origin and applies auth itself, so these rules are unnecessary.
      updateSessionRules: (_rules, cb) => withCallback(Promise.resolve(), cb),
      getSessionRules: (cb) => withCallback(Promise.resolve([]), cb),
      updateDynamicRules: (_rules, cb) => withCallback(Promise.resolve(), cb),
      getDynamicRules: (cb) => withCallback(Promise.resolve([]), cb),
    },
    tabs: {
      query: (_q, cb) => withCallback(Promise.resolve([]), cb),
      get: (id) => noTab(id),
      getCurrent: (cb) => withCallback(Promise.resolve(undefined), cb),
      create: (props, cb) => {
        const url = props && props.url;
        if (url && /^(https?:|mailto:)/i.test(url)) openExternal(url);
        return withCallback(Promise.resolve({ id: -1, url }), cb);
      },
      update: (id) => noTab(id), remove: (id) => noTab(id), reload: (id) => noTab(id),
      sendMessage: () => noReceiver(), captureVisibleTab: () => Promise.reject(new Error('Tab capture is not available in Capiz.')),
      group: () => Promise.reject(new Error('Tab groups are not available.')), ungroup: () => Promise.resolve(),
      goBack: (id) => noTab(id),
      onActivated: makeEvent(), onUpdated: makeEvent(), onRemoved: makeEvent(), onCreated: makeEvent(),
    },
    windows: {
      WINDOW_ID_CURRENT: -2,
      getCurrent: (_o, cb) => withCallback(Promise.resolve({ id: 1, focused: true, type: 'normal', state: 'normal' }), typeof _o === 'function' ? _o : cb),
      get: () => Promise.resolve({ id: 1, focused: true, type: 'normal' }),
      update: () => Promise.resolve({ id: 1 }), create: () => Promise.reject(new Error('Windows are not available.')),
      remove: () => Promise.resolve(),
      onFocusChanged: makeEvent(), onRemoved: makeEvent(),
    },
    scripting: {
      executeScript: () => Promise.reject(new Error('Page scripting is not available in Capiz.')),
    },
  };
  window.chrome = chromeShim;
  window.__hsRuntime = {
    // Native → page runtime messages (e.g. future native voice/wake events).
    emit(message) { runtimeOnMessage._emit(message, { id: RUNTIME_ID, origin: ORIGIN }, () => {}); },
  };
  // ---------- page events → window chrome (Capiz) ----------
  // chat-core emits hs:appearance / hs:session-changed (native/HOOKS.md); the native window follows
  // them so the title bar, vibrancy and window background match the UI theme.
  let lastAppearance = '';
  window.addEventListener('hs:appearance', (event) => {
    const d = (event && event.detail) || {};
    const args = {};
    if (typeof d.background === 'string' && /^#[0-9a-f]{3,8}$/i.test(d.background.trim())) args.background = d.background.trim();
    if (d.mode === 'dark' || d.mode === 'light' || d.mode === 'system') args.mode = d.mode;
    const key = JSON.stringify(args);
    if (key === '{}' || key === lastAppearance) return;
    lastAppearance = key;
    call('window.setAppearance', args).catch(() => {});
  });
  window.addEventListener('hs:session-changed', (event) => {
    const d = (event && event.detail) || {};
    call('window.setTitle', { title: typeof d.title === 'string' ? d.title.slice(0, 300) : '' }).catch(() => {});
  });


  // ---------- GPT-Live WebRTC guard (security round, webrtc-default) ----------
  // WebRTC is off in every frame unless the user allowed GPT-Live voice (native confirm). Then the main frame keeps
  // RTCPeerConnection, but only through this guard: no ICE servers (no STUN/TURN to any host), remote candidates only
  // on public internet addresses (never this Mac, the LAN, the tailnet, link-local or mDNS names), one session at a
  // time, and only after a native user-click lease (voice.begin). Subframes get none (AppDelegate's removal script).
  // <webrtc-guard>
  const hsWebRTCGuard = (() => {
    const v4 = (text) => {
      const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
      if (!m) return null;
      const parts = m.slice(1).map(Number);
      return parts.every((n) => n <= 255) ? parts : null;
    };
    const publicV4 = (p) => {
      const [a, b, c] = p;
      if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
      if (a === 198 && (b === 18 || b === 19)) return false;
      if (a === 198 && b === 51 && c === 100) return false;
      if (a === 203 && b === 0 && c === 113) return false;
      return true;
    };
    const v6 = (text) => {
      let t = String(text).toLowerCase();
      if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1);
      if (!/^[0-9a-f:.]+$/.test(t) || !t.includes(':')) return null;
      let tail = [];
      const lastColon = t.lastIndexOf(':');
      if (t.slice(lastColon + 1).includes('.')) {
        const quad = v4(t.slice(lastColon + 1));
        if (!quad) return null;
        tail = [(quad[0] << 8) | quad[1], (quad[2] << 8) | quad[3]];
        t = t.slice(0, lastColon + 1);                                // "::ffff:" → "::ffff", "::" stays "::"
        if (!t.endsWith('::')) t = t.slice(0, -1);
      }
      const halves = t.split('::');
      if (halves.length > 2) return null;
      const parse = (s) => (s ? s.split(':').map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)) : []);
      const head = parse(halves[0]);
      const back = halves.length === 2 ? parse(halves[1]) : [];
      const total = head.length + back.length + tail.length;
      if (head.some(Number.isNaN) || back.some(Number.isNaN)) return null;
      if (halves.length === 1 && total !== 8) return null;
      if (total > 8) return null;
      return [...head, ...new Array(8 - total).fill(0), ...back, ...tail];
    };
    const publicV6 = (w) => {
      if (w.every((x) => x === 0)) return false;
      if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return false;
      const embedded = (hi, lo) => publicV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
      if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return embedded(w[6], w[7]);
      if (w.slice(0, 6).every((x) => x === 0)) return embedded(w[6], w[7]);
      if ((w[0] & 0xfe00) === 0xfc00) return false;                 // ULA (tailnet fd7a:…)
      if ((w[0] & 0xffc0) === 0xfe80) return false;                 // link-local
      if ((w[0] & 0xff00) === 0xff00) return false;                 // multicast
      if (w[0] === 0x2001 && w[1] === 0x0db8) return false;         // documentation
      if (w[0] === 0x0064 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) return embedded(w[6], w[7]);
      if (w[0] === 0x2002) return embedded(w[1], w[2]);
      return true;
    };
    const isPublicAddress = (address) => {
      const text = String(address || '').trim();
      const quad = v4(text);
      if (quad) return publicV4(quad);
      const words = v6(text);
      if (words) return publicV6(words);
      return false;                                                  // host names (mDNS *.local) and anything else
    };
    // `candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> …`
    const candidateAddress = (line) => {
      const body = String(line || '').trim().replace(/^a=/, '').replace(/^candidate:/, '');
      const parts = body.split(/\s+/);
      return parts.length >= 8 && parts[6] === 'typ' ? parts[4] : null;
    };
    const candidateIsPublic = (line) => {
      const address = candidateAddress(line);
      return address !== null && isPublicAddress(address);
    };
    const sdpIsPublic = (sdp) => String(sdp || '').split(/\r?\n/).every((line) => {
      if (/^a=candidate:/.test(line)) return candidateIsPublic(line);
      return true;
    });
    return { isPublicAddress, candidateIsPublic, sdpIsPublic };
  })();
  // </webrtc-guard>

  const WEBRTC_NAMES = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate',
    'RTCRtpTransceiver', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCIceTransport', 'RTCDtlsTransport', 'RTCSctpTransport'];
  if (window.__HS_BOOT && window.__HS_BOOT.voiceWebRTC === true && typeof window.RTCPeerConnection === 'function') {
    const NativePeerConnection = window.RTCPeerConnection;
    const proto = NativePeerConnection.prototype;
    const nativeSetRemote = proto.setRemoteDescription;
    const nativeAddCandidate = proto.addIceCandidate;
    const nativeSetConfiguration = proto.setConfiguration;
    const nativeClose = proto.close;
    const report = (detail) => { call('security.report', { kind: 'webrtc', detail: String(detail).slice(0, 200) }).catch(() => {}); };
    const refuse = (message) => new DOMException(`Capiz: ${message}`, 'NotAllowedError');
    const live = new WeakSet();
    let active = 0;
    const release = (pc) => { if (live.has(pc)) { live.delete(pc); active = Math.max(0, active - 1); } };
    const noServers = (config) => !config || !config.iceServers || (Array.isArray(config.iceServers) && config.iceServers.length === 0);
    function GuardedPeerConnection(config = {}) {
      if (!new.target) throw new TypeError("Failed to construct 'RTCPeerConnection': Please use the 'new' operator.");
      if (!noServers(config)) { report('refused a peer connection with ICE servers'); throw refuse('ICE servers are not allowed.'); }
      if (active >= 1) { report('refused a second peer connection'); throw refuse('one live voice session at a time.'); }
      if (Date.now() > voiceLeaseUntil) { report('refused a peer connection without a user click'); throw refuse('start live voice with its button.'); }
      voiceLeaseUntil = 0;
      const pc = new NativePeerConnection(Object.assign({}, config, { iceServers: [] }));
      live.add(pc);
      active += 1;
      report('GPT-Live peer connection created');
      pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'closed' || pc.connectionState === 'failed') release(pc);
      });
      return pc;
    }
    GuardedPeerConnection.prototype = proto;
    Object.defineProperty(proto, 'constructor', { value: GuardedPeerConnection, writable: false, configurable: false });
    Object.defineProperty(proto, 'setRemoteDescription', {
      value: function setRemoteDescription(description, ...rest) {
        if (description && description.sdp && !hsWebRTCGuard.sdpIsPublic(description.sdp)) {
          report('refused a remote description with a non-public candidate');
          return Promise.reject(refuse('the voice service named a local or private address.'));
        }
        return nativeSetRemote.call(this, description, ...rest);
      }, writable: false, configurable: false,
    });
    Object.defineProperty(proto, 'addIceCandidate', {
      value: function addIceCandidate(candidate, ...rest) {
        const line = candidate && typeof candidate === 'object' ? candidate.candidate : candidate;
        if (line && !hsWebRTCGuard.candidateIsPublic(line)) {
          report('refused a non-public remote candidate');
          return Promise.reject(refuse('the voice service named a local or private address.'));
        }
        return nativeAddCandidate.call(this, candidate, ...rest);
      }, writable: false, configurable: false,
    });
    Object.defineProperty(proto, 'setConfiguration', {
      value: function setConfiguration(config) {
        if (!noServers(config)) { report('refused setConfiguration with ICE servers'); throw refuse('ICE servers are not allowed.'); }
        return nativeSetConfiguration.call(this, config);
      }, writable: false, configurable: false,
    });
    Object.defineProperty(proto, 'close', {
      value: function close() { release(this); return nativeClose.call(this); }, writable: false, configurable: false,
    });
    for (const name of WEBRTC_NAMES) { try { delete window[name]; } catch (_) { /* not configurable */ } }
    Object.defineProperty(window, 'RTCPeerConnection', { value: GuardedPeerConnection, writable: false, configurable: false });
  }

  document.documentElement.classList.add('hs-native', 'hs-macos');
  if (window.__HS_BOOT) {
    document.documentElement.style.setProperty('--hs-titlebar-height', `${window.__HS_BOOT.titlebarHeight || 52}px`);
    document.documentElement.style.setProperty('--hs-traffic-light-inset', `${window.__HS_BOOT.trafficLightInset || 78}px`);
  }
})();
