// The real page files with the real engine, mounted outside the app; mock-bridge.mjs takes the place of Capiz. The hash picks the scene
// (stage.mjs has the flags, samples.mjs the scenes, VIEWS.md the list).
import * as kit from '/web/studio/kit.mjs';
import * as fmt from '/web/studio/format.mjs';
import { pageStrings, commonStrings } from '/web/studio/i18n.mjs';
import { pageStore } from '/web/studio/store.mjs';
import { installContrastTuner } from '/web/studio/contrast.mjs';
import strings from '/web/studio/pages/local-chat/strings.mjs';
import { createEngine } from '/web/studio/pages/local-chat/engine.mjs';
import { installSetup } from './setup.mjs';
import { bridge, call, finish, flag, scene } from './stage.mjs';

const FOLDER = '/web/studio/pages/local-chat/';
const setup = scene.world.setup ? installSetup(scene.world, bridge) : null;
const names = await (await fetch('/demo/files.json')).json();
// An error in the real page must be seen, so the bare one comes only when there is no file.
const real = names.includes('index.mjs') && !flag('bare');
const pageFile = await import(real ? `${FOLDER}index.mjs` : './bare.mjs');
await Promise.all((pageFile.page?.css ?? []).map((file) => new Promise((resolve, reject) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = FOLDER + file;
  link.onload = resolve;
  link.onerror = () => reject(new Error(`no ${file}`));
  document.head.append(link);
})));
try { installContrastTuner({ host: () => document.querySelector('.hs-page-host') }).run({ force: true }); } catch (error) { console.warn('contrast tuner', error); }

// ---------- the sidebar ----------
const side = document.querySelector('#demoSide');
const wide = Boolean(flag('side')) || innerWidth >= 1100;
side.hidden = !wide;
document.documentElement.classList.toggle('demo-with-side', wide);
const slots = { top: document.querySelector('#hsPageTopSlot'), body: document.querySelector('#hsPageBodySlot') };
/** Like pageSide() of native/layout.mjs: `{ top, body }`, or null for the app's own list. */
function pageSide(part) { for (const [place, slot] of Object.entries(slots)) slot.replaceChildren(...(part?.[place] ? [part[place].el ?? part[place]] : [])); }
Object.defineProperty(globalThis, '__hsLayout', { value: Object.freeze({ pageSide, state: () => ({ wide, collapsed: !wide, drawerOpen: false, width: 288, sidebarVisible: wide, navMounted: true, density: 'comfortable', inspector: '' }) }) });

const store = pageStore('local-chat');
const badges = [];
const went = [];                         // the pages of Capiz that this one wanted to open
const ctx = {
  kit, fmt, store, t: pageStrings('local-chat', strings), common: commonStrings(), readOnly: false,
  badge: { set: (entry) => badges.push(entry) }, sidebar: { own: pageSide, set() {} }, toast: kit.toast, router: { go(page, how) { went.push(how ? [page, how] : page); } }, signal: new AbortController().signal,
};
// In the app the set-up is known before Chat is opened for the first time, for example on the page Models.
if (setup && scene.phase) await (await import('/web/studio/mac-models.mjs')).macModels.refresh();
const engine = createEngine({ call });
const root = document.querySelector('.hs-page');
const page = await pageFile.mountWith(root, ctx, engine);
await page.show({});
if (!scene.phase) {
  await page.ready;
  if (scene.open) { await engine.act.open({ chat: scene.open }); page.inner.go?.('talk', { chat: scene.open }); }
  if (scene.go) await page.inner.go?.(...scene.go);
  await finish();
}
// In the page: demo.calls() says which commands were sent, demo.bridge.emit([...]) plays events of CHAT-PLAN.md 7.4, demo.setup is the set-up (setup.mjs).
window.demo = { real, page, setup, went, bridge, engine, state: engine.state, act: engine.act, badges, kit, scene, calls: () => bridge.calls.map((entry) => entry.command.slice(5)), ...page.inner };
window.demoReady = true;
