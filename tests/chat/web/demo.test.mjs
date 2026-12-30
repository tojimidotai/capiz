// The demo: its scenes have the shapes of the contract, and every one of them opens in the real WebKit without a line on the console.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createMockBridge } from './mock-bridge.mjs';
import { SCENES } from './demo/samples.mjs';
import { commands, errors, shape } from './contract.mjs';
import { build, play, skip } from './tool.mjs';

/** Which keys a shape can have, and which it always has, from all its examples. */
function keysOf(name) {
  const examples = [];
  for (let i = 0; ; i += 1) { try { const one = shape(`${name}/${i}`); if (!one) break; examples.push(Object.keys(one)); } catch { break; } }
  return { all: new Set(examples.flat()), always: examples[0].filter((key) => examples.every((keys) => keys.includes(key))) };
}
const known = Object.fromEntries(['Omlx', 'Prefs', 'Chat', 'Snapshot', 'Question', 'Answer', 'Step', 'PageStep', 'Source', 'File', 'Live', 'Voice'].map((name) => [name, keysOf(name)]));
function fits(name, value, where) {
  for (const key of Object.keys(value)) if (value[key] !== undefined) assert.ok(known[name].all.has(key), `${where}: ${name} has no "${key}"`);
  for (const key of known[name].always) assert.ok(key in value, `${where}: ${name} without "${key}"`);
}
const NEEDED = 'start writing thinking file long web refusal refusal-all research researching search-none search-site search-full web-pictures pictures rich rich-growing temporary temporary-new versions voice reading find offline key unloaded error full window window-refusal window-temporary window-pictures window-rich window-researching window-search-none window-search-full'.split(' ');

test('every scene of the plan is there, and all of them have the shapes of the contract', async () => {
  for (const name of NEEDED) assert.ok(SCENES[name], name);
  const codes = new Set(errors.map((entry) => entry.code));
  for (const [name, make] of Object.entries(SCENES)) {
    const scene = make();
    const bridge = createMockBridge(scene.world, { window: scene.window ? scene.open : '', target: {} });
    const hello = await bridge.call('chat.hello', {});
    assert.deepEqual(Object.keys(hello).sort(), Object.keys(commands['chat.hello'].examples[0].answer).sort(), name);
    fits('Omlx', hello.omlx, name);
    fits('Prefs', hello.prefs, name);
    fits('Voice', hello.voice, name);
    for (const chat of hello.chats) {
      const { messages, files, sources, live, firstKept, ...rest } = await bridge.call('chat.open', { chat: chat.id });
      fits('Snapshot', { messages, files, sources, live, firstKept, ...rest }, name);
      fits('Chat', rest.chat, name);
      fits('Live', live, name);
      assert.equal(live.phase, rest.chat.phase, name);
      assert.ok(!firstKept || messages.some((message) => message.id === firstKept), `${name}: firstKept`);
      files.forEach((file) => fits('File', file, name));
      sources.forEach((source) => fits('Source', source, name));
      for (const message of messages) {
        fits(message.role === 'user' ? 'Question' : 'Answer', message, `${name} ${message.id}`);
        assert.equal(message.ver.ids[message.ver.at - 1], message.id);
        if (message.error) assert.ok(codes.has(message.error), message.error);
        for (const step of message.steps ?? []) fits(step.kind === 'search' ? 'Step' : 'PageStep', step, name);
      }
      if (live.phase !== 'idle' && chat.id === scene.open) assert.equal(messages.at(-1).end, undefined, `${name}: the last answer runs`);
    }
  }
});

test('the checks without a browser pass', async () => {
  const file = fileURLToPath(new URL('./demo/check.mjs', import.meta.url));
  const { error, out } = await new Promise((resolve) => { execFile(process.execPath, [file], (failed, stdout, stderr) => resolve({ error: failed, out: stdout + stderr })); });
  assert.equal(error, null, out);
});

await build();
test('every scene opens in the page, and the console stays empty', { skip }, async () => {
  const left = Object.keys(SCENES);
  const wrong = [];
  const work = async () => {
    for (let name = left.shift(); name; name = left.shift()) {
      try {
        const { result, noise } = await play(name, 'return document.body.innerText.trim().length;', name.startsWith('window') ? { width: 460, height: 640 } : {});
        if (noise) wrong.push(`${name}: ${noise.slice(0, 400)}`);
        if (!(result > 40)) wrong.push(`${name}: the page is empty`);
      } catch (error) { wrong.push(error.message.slice(0, 400)); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  assert.deepEqual(wrong, []);
});

test('the small window talks through its own message handler, and a question plays a whole answer', { skip }, async () => {
  const { result, noise } = await play('window,bare', `
    const { act, state } = demo;
    const refused = await act.windowOpen({ chat: state.open.id }).then(() => 'taken', (error) => error.message);
    const { answer } = await act.send({ chat: state.open.id, text: 'And in short, please?' });
    for (let i = 0; i < 100 && state.open.live.phase !== 'idle' || !state.open.find(answer)?.end; i += 1) await wait(50);
    const shown = document.querySelector('[data-message="' + answer + '"] .hs-lc-prose').textContent;
    return { chat: state.window.chat, refused, end: state.open.find(answer).end, same: shown === state.open.find(answer).text, chats: state.chats.length, asked: (await demoNet()).asked };`, { width: 460, height: 640 });
  assert.equal(noise, '');
  assert.deepEqual(result, { chat: 'c-lease', refused: 'bad_request', end: 'done', same: true, chats: 1, asked: [] });
});
