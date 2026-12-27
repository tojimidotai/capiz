// The stand-in for Capiz behind `webkit.messageHandlers.chatWindow` of the small window. shot.swift loads it before the page and sends every
// message of the page here, so the page itself is not changed for the demo.
import { bridge, call, finish, scene } from './stage.mjs';

export async function ask({ op, ...payload }) {
  // An answer that is null has to arrive as one, so it is wrapped.
  try { return { answer: await call(op, payload) }; } catch (error) { return { error: error.message }; }
}
const until = async (test) => { for (let i = 0; i < 80 && !test(); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); }); };
(async () => {
  await until(() => scene.phase || bridge.calls.some((entry) => entry.command === 'chat.open'));
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  await finish();
  window.demo = { ...window.demo, bridge, scene, calls: () => bridge.calls.map((entry) => entry.command.slice(5)) };
  window.demoReady = true;
})();
