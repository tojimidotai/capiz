// What the demo page and the small window of the demo share: the scene from the hash, the look, and what Capiz tells once the page stands.
//   #web   #web,light   #start,side (with the sidebar)   #file,slow (nothing is answered)   #file,fail=offline (everything is refused)
//   #file,still (no motion)   #file,bare (the bare page, although the real one is there)   #start,wait=400 (slow answers)
import { createMockBridge } from '/tests/mock-bridge.mjs';
import { SCENES } from './samples.mjs';

const [name = 'start', ...flags] = (location.hash.slice(1) || 'start').split(',');
export const flag = (key) => flags.find((entry) => entry === key || entry.startsWith(`${key}=`));
export const value = (key) => flag(key)?.split('=')[1] ?? '';
if (!SCENES[name]) throw new Error(`no scene "${name}". There are: ${Object.keys(SCENES).join(', ')}`);
export const scene = SCENES[name]();
// A small window gets its look from Capiz.
if (flag('light')) scene.world.look ??= { theme: 'studio', mode: 'light', effective: 'light', vars: {} };
export const bridge = createMockBridge(scene.world, {
  window: scene.window ? scene.open : '', slow: Boolean(flag('slow')), wait: Number(value('wait') || 40),
  fail: value('fail'),
});
const html = document.documentElement;
if (flag('light')) { html.dataset.hermesMode = 'light'; html.dataset.hermesEffectiveMode = 'light'; }
if (flag('still')) html.classList.add('hs-reduced-motion');
addEventListener('hashchange', () => location.reload());

/** A command as the page sends it, with the two answers of chat.hello that no world has. */
export async function call(command, payload) {
  if (command === 'chat.hello' && scene.phase === 'waiting') return new Promise(() => {});
  if (command === 'chat.hello' && scene.phase === 'failed') throw new Error('bad_request');
  return bridge.call(command, payload);
}
const frames = () => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
export async function finish() {
  await frames();
  if (scene.events) bridge.emit(scene.events);
  await frames();
}
