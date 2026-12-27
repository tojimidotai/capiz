// A small frame around the views of the package "side", for side.test.mjs and pictures: it runs in the bare page of the demo, so these views can
// be looked at without the frame, the conversation and the composer of index.mjs. `around` is the handle; what follows is the test itself.
const FOLDER = '/web/studio/pages/local-chat/';
await Promise.all(['page', 'list', 'find', 'side', 'menus'].map((name) => new Promise((done, failed) => {
  const link = document.createElement('link');
  Object.assign(link, { rel: 'stylesheet', href: `${FOLDER}${name}.css`, onload: done, onerror: () => failed(new Error(`${name}.css`)) });
  document.head.append(link);
})));
const [fmt, i18n, strings, notes, ...modules] = await Promise.all([import('/web/studio/format.mjs'), import('/web/studio/i18n.mjs'), import(`${FOLDER}strings.mjs`), import(`${FOLDER}engine.mjs`), ...['list', 'find', 'side', 'menus'].map((name) => import(`${FOLDER}${name}.mjs`))]);
const { kit, engine, bridge, scene } = demo;
const { h } = kit;
const went = [];
const sent = () => bridge.calls.map(({ command, payload }) => [command.slice(5), payload]);
const views = {};
async function go(view, params = {}) {
  went.push([view, params]);
  if (view === 'side') { frame.classList.toggle('is-open', !params.close); if (params.close) { views.side.hide(); await shown(); } else views.side.show(params); }
  if (view === 'menus') views.menus.show(params);
  if (view === 'talk') await engine.act.open(params);
  if (view === 'start') { const chat = await engine.act.new(params); await engine.act.open({ chat: chat.id }); }
  if (view === 'find') { views.find.el.hidden = false; views.find.show(params); views.find.draw(engine.state, all); }
  if (view === 'talk' || view === 'start') { views.find.el.hidden = true; views.find.hide(); }
}
const parts = { kit, h, fmt, engine, act: engine.act, go, small: false, t: i18n.pageStrings('local-chat', strings.default), store: { get: async (_key, fallback) => fallback, set: async () => {} } };
['list', 'find', 'side', 'menus'].forEach((name, i) => { views[name] = modules[i].create(parts); });
const model = h('button', { class: 'hs-lc-tool', text: 'Model' });
const composer = h('div', { style: { flex: 'none', height: '126px', margin: '0 auto 15px', width: 'min(680px, calc(100% - 30px))', boxSizing: 'border-box', padding: '10px', border: '1px solid var(--hs-border)', borderRadius: '14px', background: 'var(--hs-surface)' }, dataset: { hsDrop: 'local-chat' } }, model);
const frame = h('div', { class: 'hs-lc is-still' }, h('div', { class: 'hs-lc-art' }), h('div', { class: 'hs-lc-head' }),
  h('div', { class: 'hs-lc-main' }, h('div', { class: 'hs-lc-column' }, h('div', { class: 'hs-lc-views' }, views.find.el), composer), h('div', { class: 'hs-lc-panel' }, h('div', { class: 'hs-lc-panel-in' }, views.side.el))), views.menus.el);
document.querySelector('.hs-page').replaceChildren(frame);
document.querySelector('.hs-page').style.height = '100%';
views.find.el.hidden = true;
globalThis.__hsLayout.pageSide({ top: views.list.top, body: views.list.body });
const { collect, Note } = notes;
const all = new Note();
all.all = true;
const drawAll = (note) => { for (const [name, view] of Object.entries(views)) if (name === 'side' ? frame.classList.contains('is-open') : !view.el || !view.el.hidden || name === 'menus') view.draw(engine.state, note); };
collect(engine, { draw: drawAll, paused: () => false });
drawAll(all);
/** Two pictures later everything that was asked for is drawn. */
const shown = async (ms = 0) => { await bridge.quiet(); if (ms) await new Promise((done) => setTimeout(done, ms)); for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame); };
const settle = () => shown(260);
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
if (scene.go) await go(...scene.go);
await settle();
