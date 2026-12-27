// sec-fix (sec-web-1, sec-web-8, webrtc-default): native/preload.js run in a VM with a fake WebKit window, wrapped the
// way AppDelegate injects it. Checks the per-launch nonce on proxied fetch/XHR, EventSource refusal, the always-on CSP
// report, that the nonce never lands on window, and the GPT-Live WebRTC guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const PRELOAD = readFileSync(decodeURIComponent(new URL('../../../../Capiz/Web/native/preload.js', import.meta.url).pathname), 'utf8');
const NONCE = 'N0nce-Per-Launch_abcdefghijklmnopqrstuvwxyz012';

function makeWindow({ voiceWebRTC = false, dev = false } = {}) {
  const posted = [];
  const fetches = [];
  const xhrHeaders = [];
  const docListeners = new Map();
  class FakeXHR {
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { xhrHeaders.push([this.url, name, value]); }
  }
  class FakeEventSource { constructor(url) { this.url = url; } }
  class FakePC {
    constructor(config) { this.config = config; this.connectionState = 'new'; this.listeners = {}; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    setRemoteDescription(d) { return Promise.resolve(`set ${d.type}`); }
    addIceCandidate(c) { return Promise.resolve('added'); }
    setConfiguration(c) { this.config = c; }
    close() { this.connectionState = 'closed'; }
  }
  const win = {
    __HS_BOOT: { platform: 'macos', dev, voiceWebRTC, version: '0.2.0' },
    location: { origin: 'hermes-studio://app', href: 'hermes-studio://app/sidepanel.html', reload() {} },
    webkit: { messageHandlers: { hs: { postMessage(msg) {
      posted.push(msg);
      if (msg.op === 'voice.begin') return Promise.resolve({ ok: win.__grantVoice === true });
      return Promise.resolve(true);
    } } } },
    fetch: (input, init) => { fetches.push({ input, init }); return Promise.resolve({ ok: true, status: 200 }); },
    XMLHttpRequest: FakeXHR,
    EventSource: FakeEventSource,
    RTCPeerConnection: FakePC,
    webkitRTCPeerConnection: FakePC,
    RTCSessionDescription: function () {},
    Headers, Request, URL, TextEncoder, btoa, atob, Blob, EventTarget, Event, DOMException, MessageEvent,
    console: { log() {}, debug() {}, warn() {}, error() {} },
    setTimeout, clearTimeout,
    navigator: { language: 'en' },
    addEventListener() {},
    document: {
      addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
      documentElement: { classList: { add() {} }, style: { setProperty() {} } },
    },
  };
  win.window = win;
  win.globalThis = win;
  vm.createContext(win);
  vm.runInContext(`((__hsProxyNonce) => {\n${PRELOAD}\n})(${JSON.stringify(NONCE)});`, win);
  return { win, posted, fetches, xhrHeaders, docListeners, FakePC };
}

test('proxied fetch carries the nonce header, same-origin, credentials omitted', async () => {
  const { win, fetches } = makeWindow();
  await win.fetch('http://127.0.0.1:5555/api/status');
  const call = fetches.at(-1);
  assert.match(String(call.input), /^hermes-studio:\/\/app\/__proxy\//);
  assert.equal(new Headers(call.init.headers).get('X-HS-Proxy'), NONCE);
  assert.equal(call.init.mode, 'same-origin');
  assert.equal(call.init.credentials, 'omit');
  await win.fetch(new Request('https://petdex.dev/api/manifest', { headers: { Accept: 'application/json' } }));
  const req = fetches.at(-1);
  const headers = new Headers(req.init.headers);
  assert.equal(headers.get('X-HS-Proxy'), NONCE);
  assert.equal(headers.get('Accept'), 'application/json');
});

test('app-relative fetches are not proxied and carry no nonce', async () => {
  const { win, fetches } = makeWindow();
  await win.fetch('lib/locales/en.json');
  assert.equal(fetches.at(-1).input, 'lib/locales/en.json');
  assert.equal(fetches.at(-1).init, undefined);
});

test('XHR to the web sets the nonce header after open', () => {
  const { win, xhrHeaders } = makeWindow();
  const xhr = new win.XMLHttpRequest();
  xhr.open('GET', 'https://raw.githubusercontent.com/NousResearch/x.json');
  assert.ok(xhrHeaders.some(([url, name, value]) => /__proxy\//.test(url) && name === 'X-HS-Proxy' && value === NONCE));
  const local = new win.XMLHttpRequest();
  local.open('GET', 'lib/x.json');
  assert.ok(!xhrHeaders.some(([url]) => url === 'lib/x.json'));
});

test('EventSource to a web address is refused (it cannot carry the nonce)', () => {
  const { win } = makeWindow();
  assert.throws(() => new win.EventSource('http://127.0.0.1:5555/api/events'), /not available/);
  assert.doesNotThrow(() => new win.EventSource('native/x'));
});

test('the nonce is never reachable from window', () => {
  const { win } = makeWindow();
  const seen = new Set();
  const walk = (value, depth) => {
    if (depth > 3 || value === null || seen.has(value)) return false;
    if (typeof value === 'string') return value.includes(NONCE);
    if (typeof value !== 'object' && typeof value !== 'function') return false;
    seen.add(value);
    for (const key of Object.getOwnPropertyNames(value)) {
      let inner;
      try { inner = value[key]; } catch { continue; }
      if (walk(inner, depth + 1)) return true;
    }
    return false;
  };
  for (const key of ['__HS_BOOT', 'HSNative', 'Capiz', 'chrome', '__hsWS', '__hsStorage']) {
    assert.ok(!walk(win[key], 0), `${key} holds no nonce`);
  }
  assert.ok(!Object.getOwnPropertyNames(win).some((key) => typeof win[key] === 'string' && win[key].includes(NONCE)));
  assert.ok(!PRELOAD.includes('window.__hsProxyNonce') && !PRELOAD.includes('globalThis.__hsProxyNonce'));
});

test('every build reports CSP violations to the native security log (sec-web-8)', async () => {
  const { posted, docListeners } = makeWindow({ dev: false });
  const handler = docListeners.get('securitypolicyviolation')?.[0];
  assert.ok(handler, 'listener installed in a release build');
  handler({ effectiveDirective: 'script-src-elem', blockedURI: 'hermes-studio://app/__proxy/abc?secret=1' });
  const report = posted.find((m) => m.op === 'security.report');
  assert.equal(report.kind, 'csp');
  assert.equal(report.directive, 'script-src-elem');
  assert.ok(!String(report.blocked).includes('secret'), 'only the origin is kept');
});

test('WebRTC guard (GPT-Live allowed): lease, no ICE servers, one session, public candidates only', async () => {
  const { win } = makeWindow({ voiceWebRTC: true });
  const PC = win.RTCPeerConnection;
  assert.equal(win.webkitRTCPeerConnection, undefined, 'other WebRTC names removed');
  assert.throws(() => new PC(), /start live voice with its button/, 'no lease → refused');
  win.__grantVoice = true;
  await win.HSNative.call('voice.begin');
  assert.throws(() => new PC({ iceServers: [{ urls: 'stun:127.0.0.1:47558' }] }), /ICE servers/);
  const pc = new PC({});
  assert.equal(pc.config.iceServers.length, 0, 'no ICE servers reach WebKit');
  assert.throws(() => new PC(), /one live voice session|start live voice/);
  const privateSdp = 'v=0\r\na=candidate:1 1 udp 2113937151 192.168.1.20 54400 typ host\r\n';
  await assert.rejects(pc.setRemoteDescription({ type: 'answer', sdp: privateSdp }), /local or private/);
  const tailnetSdp = 'v=0\r\na=candidate:1 1 udp 2113937151 100.101.102.103 54400 typ host\r\n';
  await assert.rejects(pc.setRemoteDescription({ type: 'answer', sdp: tailnetSdp }), /local or private/);
  const mdnsSdp = 'v=0\r\na=candidate:1 1 udp 2113937151 3f2a-11.local 54400 typ host\r\n';
  await assert.rejects(pc.setRemoteDescription({ type: 'answer', sdp: mdnsSdp }), /local or private/);
  const publicSdp = 'v=0\r\na=candidate:1 1 udp 2113937151 52.10.20.30 3478 typ host\r\na=candidate:2 1 udp 1 2606:4700::6810:1 3478 typ host\r\n';
  assert.equal(await pc.setRemoteDescription({ type: 'answer', sdp: publicSdp }), 'set answer');
  await assert.rejects(pc.addIceCandidate({ candidate: 'candidate:9 1 tcp 1 127.0.0.1 8642 typ host' }), /local or private/);
  assert.throws(() => pc.setConfiguration({ iceServers: [{ urls: 'turn:10.0.0.1:3478' }] }), /ICE servers/);
  assert.equal(Object.getPrototypeOf(pc).constructor, PC, 'the prototype names the guard, not the native constructor');
  pc.close();
  await win.HSNative.call('voice.begin');
  assert.doesNotThrow(() => new PC(), 'after close a new user-started session may begin');
});

test('WebRTC guard address classifier (extracted)', () => {
  const block = PRELOAD.slice(PRELOAD.indexOf('// <webrtc-guard>'), PRELOAD.indexOf('// </webrtc-guard>'));
  const guard = vm.runInNewContext(`${block}; hsWebRTCGuard`);
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.1.1', '169.254.1.1', '100.64.0.1', '100.127.255.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fe80::1', 'fd7a:115c:a1e0::1', '::ffff:192.168.1.1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', 'host.local', 'example.com', '']) {
    assert.equal(guard.isPublicAddress(a), false, `${a} is not public`);
  }
  for (const a of ['8.8.8.8', '52.10.20.30', '100.128.0.1', '2606:4700::6810:1', '64:ff9b::808:808', '::ffff:8.8.8.8']) {
    assert.equal(guard.isPublicAddress(a), true, `${a} is public`);
  }
});
