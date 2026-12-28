// The real page files with the real engine, mounted outside the app; mock-bridge.mjs takes the place of Capiz. The hash picks the scene:
//   #working   #working,light   #done,slow (nothing is answered)   #start,fail=offline (everything is refused)   #changes,still
import * as kit from '/web/studio/kit.mjs';
import * as fmt from '/web/studio/format.mjs';
import { pageStrings, commonStrings } from '/web/studio/i18n.mjs';
import { pageStore } from '/web/studio/store.mjs';
import { installContrastTuner } from '/web/studio/contrast.mjs';
import * as code from '/web/studio/pages/code/index.mjs';
import strings from '/web/studio/pages/code/strings.mjs';
import { createEngine } from '/web/studio/pages/code/engine.mjs';
import { createMockBridge } from '/tests/mock-bridge.mjs';
import { SCENES } from './samples.mjs';

const [name = 'working', ...flags] = (location.hash.slice(1) || 'working').split(',');
const flag = (key) => flags.find((entry) => entry === key || entry.startsWith(`${key}=`));
const html = document.documentElement;
if (flag('light')) { html.dataset.hermesMode = 'light'; html.dataset.hermesEffectiveMode = 'light'; }
if (flag('still')) html.classList.add('hs-reduced-motion');
addEventListener('hashchange', () => location.reload());

if (!SCENES[name]) throw new Error(`no scene "${name}". There are: ${Object.keys(SCENES).join(', ')}`);
const scene = SCENES[name]();
await Promise.all(code.page.css.map((file) => new Promise((resolve, reject) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `/web/studio/pages/code/${file}`;
  link.onload = resolve;
  link.onerror = () => reject(new Error(`no ${file}`));
  document.head.append(link);
})));
try { installContrastTuner({}); } catch (error) { console.warn('contrast tuner', error); }

const bridge = createMockBridge(scene, { slow: Boolean(flag('slow')), fail: flag('fail')?.split('=')[1] || '', wait: 40 });
const preview = kit.h('div', { id: 'demoPreview', hidden: true, attrs: { 'aria-hidden': 'true' } }, kit.h('h1', null, 'My Expense Tracker'),
  kit.h('div', null, 'Spent this month', kit.h('b', null, '$611.65')), kit.h('div', null, 'Spending by category', kit.h('i'), kit.h('i'), kit.h('i')));
document.body.append(preview);
function placePreview({ x, y, w, h, radius, visible }) {
  preview.hidden = !visible;
  Object.assign(preview.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${radius}px` }); // all four corners, as Capiz does it
}
/** What code.picture gives: a small drawing instead of the bridge's single dot. */
function picture() {
  const canvas = kit.h('canvas', { attrs: { width: 480, height: 300 } });
  const pen = canvas.getContext('2d');
  const box = (color, ...rect) => { pen.fillStyle = color; pen.fillRect(...rect); };
  box('#f6f7f9', 0, 0, 480, 300);
  box('#2b3440', 0, 0, 480, 44);
  box('#ffffff', 24, 68, 200, 88);
  box('#ffffff', 256, 68, 200, 88);
  [150, 96, 122].forEach((wide, i) => box(['#4c8dff', '#2fb67c', '#e0a030'][i], 24, 184 + i * 34, wide * 2, 18));
  return { mime: 'image/png', base64: canvas.toDataURL('image/png').split(',')[1] };
}
const engine = createEngine({ call(command, payload) {
  if (command === 'code.preview.place') placePreview(payload);
  if (command === 'code.picture') return Promise.resolve(picture());
  return bridge.call(command, payload);
} });

const store = pageStore('code');
if (scene.watch) await store.set('open', scene.watch);
await store.set('side', { open: Boolean(scene.side), tab: scene.side || 'preview', widths: {} });
const badges = [];
const sidebars = [];
const went = [];                         // the pages of Capiz that this one wanted to open
const ctx = {
  kit, fmt, store, t: pageStrings('code', strings), common: commonStrings(), readOnly: false,
  badge: { set: (value) => badges.push(value) }, sidebar: { set: (value) => sidebars.push(value) }, toast: kit.toast, router: { go(to, how) { went.push(how ? [to, how] : to); } }, signal: new AbortController().signal,
};
// The set-up on this Mac (mac-models.mjs), only for scenes with a state of it: demo.mac.push(state) is what Capiz tells, demo.mac.calls what was asked, demo.mac.refuse the code it says no with.
const mac = { calls: [], refuse: '', push() {} };
if (scene.mac) {
  globalThis.Capiz = { on(name, fn) { if (name === 'setup-changed') mac.push = (state) => { scene.mac = state; fn({ state }); }; return () => {}; } };
  globalThis.HSNative = { async call(op, body) { if (!op.startsWith('setup.')) throw new Error(`not in this demo: ${op}`); mac.calls.push([op, body]); if (mac.refuse && op !== 'setup.get') throw new Error(mac.refuse); return scene.mac; } };
}
const root = document.querySelector('.hs-page');
const page = await code.mountWith(root, ctx, engine);
await page.show({});
if (scene.phase === 'ready') await page.ready;
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
// What Capiz tells only while something changes: the preview, a pointed part, an answer on the side.
if (scene.phase === 'ready') {
  bridge.emit([{ t: 'preview', preview: scene.preview }, ...(scene.point ? [{ t: 'point', point: scene.point }] : [])]);
  const aside = scene.snapshots?.[scene.watch]?.aside;
  if (aside) { engine.state.open.aside = { ...aside }; page.inner.link.note({ key: 'aside' }); }
}
await frames();
await scene.then?.({ page, bridge, engine, ...page.inner });
// In the page: demo.calls() says which commands were sent, demo.bridge.emit([...]) plays events of CODE-PLAN.md 7.4.
window.demo = { page, bridge, engine, mac, badges, sidebars, went, kit, calls: () => bridge.calls.map((entry) => entry.command.slice(5)), ...page.inner };
window.demoReady = true;
