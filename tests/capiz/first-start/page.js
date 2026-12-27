// The whole page of Capiz (sidepanel.html, native/boot.mjs, the shell) in a real web view, with a stand-in for the native side. It is put before
// a script of first-start.test.mjs or of a picture: zsh tests/chat/web/demo/shot.sh "$PWD/.cache/x.png" 1280 820 window,bare "WORLD = {}; $(cat tests/capiz/first-start/page.js) await open();"
// WORLD, set before: hermes (the answer of gateway.discover; ready: true lets the page connect), start (what gateway.start answers; it may
// change world.hermes), setup (a state of tests/setup/contract/states.json, or none), kept (what is stored already), language (of the Mac),
// menu (what a person picks in a native menu).
const world = Object.assign({ hermes: { ok: false, state: 'stopped' }, start: () => ({ ok: false, message: 'Hermes did not start.' }), setup: null, kept: {}, language: 'en-US', menu: null }, WORLD);
const root = document.documentElement;
const kept = structuredClone(world.kept);
const told = []; // every call to the native side: [op, body]
const calls = (op) => told.filter(([name]) => name === op).map(([, body]) => { const { op: _, ...rest } = body; return rest; });
const LISTENER = 'http://127.0.0.1:5999';
const gateway = () => ({ profiles: [], bundledEngineAvailable: false, ...world.hermes, ...(world.hermes.ready ? { ok: true, state: 'ready', listener: LISTENER, apiOrigin: LISTENER } : {}) });

const socket = (id, event) => setTimeout(() => window.__hsWS._dispatch(id, event), 5);
const say = (id, message) => socket(id, { type: 'message', data: JSON.stringify({ jsonrpc: '2.0', ...message }) });
const answer = async (body) => {
  const { op } = body;
  told.push([op, body]);
  if (op === 'storage.get') return body.area !== 'local' ? {} : Object.fromEntries((body.keys ?? Object.keys(kept)).filter((key) => key in kept).map((key) => [key, structuredClone(kept[key])]));
  if (op === 'storage.set' || op === 'storage.remove') {
    if (body.area !== 'local') return null;
    const items = op === 'storage.set' ? structuredClone(body.items) : {};
    const changes = Object.fromEntries((body.keys ?? Object.keys(items)).map((key) => [key, { oldValue: kept[key], newValue: items[key] }]));
    for (const key of body.keys ?? []) delete kept[key];
    Object.assign(kept, items);
    window.__hsStorage._changed(changes, 'local');
    return null;
  }
  if (op === 'gateway.discover') { await world.look; return gateway(); } // `look`: a promise that holds the answer back
  if (op === 'gateway.identify') return gateway();
  if (op === 'gateway.start') { await wait(world.startTakes ?? 60); return world.start(world); }
  if (op === 'ws.open') {
    if (!world.hermes.ready) throw new Error('refused');
    socket(body.id, { type: 'open' });
    say(body.id, { method: 'event', params: { type: 'gateway.ready', payload: { session_authority: true, heartbeat: false } } });
    return null;
  }
  if (op === 'ws.send') { const { id } = JSON.parse(body.text); if (id !== undefined) say(body.id, { id, result: {} }); return null; }
  if (op === 'menu.popup') return world.menu;
  if (op === 'setup.get' && world.setup) return { state: world.setup };
  if (op === 'setup.start' && world.setup) return null;
  if (/^(chat|code|setup)\./.test(op)) throw new Error('nobody_there');
  return op.startsWith('extras.') ? null : {};
};

const until = async (what, reads, ms = 9000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(25)) { const value = reads(); if (value) return value; }
  throw new Error(`Waited too long for ${what}`);
};
const flow = () => document.getElementById('onboardingFlow');
const first = (name) => flow().querySelector(`[data-first="${name}"]`);
const card = (name) => {
  const node = flow().querySelector(`[data-first-card="${name}"]`);
  const read = (part) => { const found = node.querySelector(part); return found && !found.hidden ? found.textContent.trim() : ''; };
  return { need: read('.first-start-need'), chip: read('.hs-k-badge'), button: read('button'), main: node.classList.contains('is-main'), failed: Boolean(node.querySelector('.is-failed')), busy: Boolean(node.querySelector('.hs-k-spinner')) };
};
const cards = () => Object.fromEntries(['agents', 'chat', 'code'].map((name) => [name, card(name)]));
const shownPage = () => root.dataset.hsPage || 'chat';
const visible = (node) => Boolean(node && node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
const setupSays = (state) => { world.setup = state; window.Capiz.command('setup-changed', { state }); };

/** Starts the page; resolves as soon as setup, or what stands there instead, may be seen. */
const boot = async () => {
  const page = new DOMParser().parseFromString(await (await fetch('/web/sidepanel.html')).text(), 'text/html');
  for (const { name } of [...root.attributes]) root.removeAttribute(name);
  document.head.querySelectorAll('link, style').forEach((node) => node.remove());
  const load = (tag, props) => new Promise((done) => { document.head.append(Object.assign(document.createElement(tag), { ...props, onload: done, onerror: done })); });
  await Promise.all([...page.querySelectorAll('link[rel="stylesheet"]')].map((link) => load('link', { rel: 'stylesheet', href: `/web/${link.getAttribute('href')}` })));
  document.body.replaceChildren(...page.body.childNodes);
  document.querySelectorAll('script').forEach((node) => node.remove());
  root.classList.add('hs-native', 'hs-macos');
  root.style.setProperty('--hs-titlebar-height', '52px');
  webkit.messageHandlers.hs = { postMessage: answer };
  await load('script', { src: '/web/native/preload.js' });
  chrome.i18n.getUILanguage = () => world.language;
  const real = window.fetch;
  window.fetch = async (input, init) => (String(input?.url ?? input).startsWith(LISTENER) ? new Response('{}', { headers: { 'content-type': 'application/json' } }) : real(input, init));
  import('/web//native/boot.mjs').catch((error) => console.error('boot failed', error));
  await until('the start', () => told.some(([op]) => op === 'startup.ready') && root.dataset.hsShell === 'ready');
};
/** The entrance is over: before that a real click would meet a button that still moves. */
const still = () => until('the entrance', () => flow().getAnimations({ subtree: true }).every((move) => move.playState !== 'running' || move.effect.getTiming().iterations === Infinity));
/** As a new person: the welcome, "Get started", the first screen. */
const open = async () => {
  await boot();
  flow().querySelector('[data-onboarding-start]').click();
  await until('the first screen', () => flow().dataset.step === 'start');
  await still();
};
