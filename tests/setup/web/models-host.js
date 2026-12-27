// The page Models (Capiz/Web/studio/pages/models) alone in the bare window of the Chat demo, with a stand-in for the app and one for Hermes.
// tests/setup/web/models.test.mjs puts STATES in front of it. The double slash makes new modules, which find the stand-ins below.
const FOLDER = '/web//studio/pages/models/';
await new Promise((done, failed) => {
  const link = document.createElement('link');
  Object.assign(link, { rel: 'stylesheet', href: FOLDER + 'models.css', onload: done, onerror: () => failed(new Error('models.css')) });
  document.head.append(link);
});
const app = { state: null, calls: [], menus: [], choose: null, refuse: '', then: {}, push: null, found: [], slow: 0 };
window.Capiz = { on: (name, fn) => { if (name === 'setup-changed') app.push = (state) => { app.state = state; fn({ state: structuredClone(state) }); }; return () => {}; } };
window.HSNative = { call: async (op, body) => {
  if (op === 'menu.popup') { app.menus.push(body.items); const choice = app.choose; app.choose = null; return choice; }
  if (op === 'setup.get') { if (!app.state) throw new Error('unknown_command'); return structuredClone(app.state); }
  app.calls.push(body && Object.keys(body).length ? [op, body] : [op]);
  await wait(5 + app.slow);
  if (app.refuse) throw new Error(app.refuse);
  app.then[op]?.(body);
  if (op === 'setup.other.look') return { found: structuredClone(body.port ? app.found.filter((one) => one.port === body.port) : app.found) };
  return op.startsWith('setup.') ? structuredClone(app.state) : {};
} };
const hermes = { profiles: null, asked: 0, listeners: new Set() };
const api = { launch: () => 'default', onStatus: (fn) => { hermes.listeners.add(fn); return () => hermes.listeners.delete(fn); },
  rest: async (path, options) => { hermes.asked += 1; await wait(5); if (options.signal.aborted) throw new DOMException('', 'AbortError'); if (path !== '/api/profiles' || !hermes.profiles) throw new Error('offline'); return { profiles: hermes.profiles }; } };
const [{ mount }, strings, i18n, kit, fmt] = await Promise.all([import(FOLDER + 'index.mjs'), import(FOLDER + 'strings.mjs'), import('/web//studio/i18n.mjs'), import('/web//studio/kit.mjs'), import('/web//studio/format.mjs')]);
const went = [], toasts = [];
const root = document.querySelector('.hs-page');
root.dataset.page = 'models';
const AGENTS = [{ name: 'default', display_name: 'Bumble', model: 'claude-sonnet-4-5', provider: 'anthropic' }, { name: 'desk', model: 'Qwen3-8B-Q4_K_M', provider: 'llamacpp' }, { name: 'new', model: '', provider: '' }];
const drawn = async (ms = 25) => { await wait(ms); for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame); };
const open = async (state, profiles = null, way = {}) => {
  Object.assign(app, { state, calls: [], menus: [] }); hermes.profiles = profiles;
  root.replaceChildren();
  const signal = new AbortController().signal;
  const handle = await mount(root, { kit, fmt, api, signal, t: i18n.pageStrings('models', strings.default), common: i18n.commonStrings(), router: { go: async (...where) => { went.push(where); } }, toast: (toast) => toasts.push(toast.title) });
  handle.show(way);
  await handle.ready;
  await drawn();
  return handle;
};
const $ = (selector) => root.querySelector(selector);
const $$ = (selector) => [...root.querySelectorAll(selector)];
const seen = (el) => Boolean(el?.getClientRects().length);
const text = (el) => (seen(el) ? el.textContent.trim() : '');
/** A row as it is read: title, subtitle, model and place, buttons. */
const row = (id) => { const el = $('.hs-k-row[data-id="' + id + '"]'); return el && [text(el.querySelector('.hs-k-row-title')), text(el.querySelector('.hs-k-row-subtitle')), ...[...el.querySelectorAll('.hs-k-row-meta > span > *')].map(text), [...el.querySelectorAll('button')].map((one) => one.textContent.trim() || one.getAttribute('aria-label')).join()]; };
const rows = () => $$('.hs-k-row').filter(seen).map((el) => el.dataset.id);
const press = async (id, label, choose = null) => { app.choose = choose; const el = [...$('.hs-k-row[data-id="' + id + '"]').querySelectorAll('button')].find((one) => (one.textContent.trim() || one.getAttribute('aria-label')) === label); el.click(); await drawn(40); };
/** The sheet "Add engine", as it is read, and what one can do in it. */
const dialog = () => document.querySelector('.hs-k-sheet-wrap:not(.is-closing) .hs-k-sheet');
const add = async (found) => { app.found = found; const button = $('.hs-models-head button'); button.focus(); button.click(); await drawn(60); };
const inSheet = () => dialog() && { said: text(dialog().querySelector('.hs-models-said')), found: [...dialog().querySelectorAll('.hs-k-row')].map((el) => [text(el.querySelector('.hs-k-row-title')), text(el.querySelector('.hs-k-row-subtitle')), text(el.querySelector('.hs-k-row-accessory'))]),
  how: [...dialog().querySelectorAll('dt')].filter(seen).map(text), sizes: dialog().querySelectorAll('.hs-models-size').length, wrong: [...dialog().querySelectorAll('.hs-k-field-error, .hs-models-problem')].filter(seen).map(text) };
const pressIn = async (label, ms = 60) => { [...dialog().querySelectorAll('button')].find((el) => (el.getAttribute('aria-label') || el.textContent.trim()) === label).click(); await drawn(ms); };
const write = (selector, value) => { const el = dialog().querySelector(selector); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); return el; };
const card = () => (seen($('.hs-k-setup')) ? $('.hs-k-setup-title').textContent : '');
