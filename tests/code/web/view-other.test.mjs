// Code with another engine (Ollama, LM Studio, llama.cpp …) instead of oMLX: its name stands where "oMLX" stood, there is no step for a key, nobody is
// sent to an app of oMLX, and a model that reads too little is named before oh-my-pi starts. First what is decided, then the real page in the real WebKit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as logic from '../../../Capiz/Web/studio/pages/code/composer-logic.mjs';
import * as start from '../../../Capiz/Web/studio/pages/code/start-logic.mjs';
import { setupOf } from '../../../Capiz/Web/studio/pages/code/model.mjs';
import { helpOf } from '../../../Capiz/Web/studio/pages/code/talk-model.mjs';
import { OTHERS } from './demo/others.mjs';
import { macJob, macState } from './demo/samples.mjs';

const omp = { state: 'ready', version: '17.2.0' };
const facts = (which, model = OTHERS[which].models[0]?.id ?? 'llama3.2:3b') => {
  const omlx = OTHERS[which];
  const prefs = { model };
  const setup = setupOf({ omp, omlx, key: { saved: true }, prefs });
  return { other: true, setup, omp, omlx, wanted: model, model: omlx.models.find((entry) => entry.id === model) ?? null };
};
const says = (which, model) => { const found = logic.obstacle(facts(which, model)); return found && [found.code ?? found.key, found.action, found.stops]; };

test('the demo has the states of the contract', () => {
  assert.deepEqual(OTHERS, JSON.parse(readFileSync(new URL('../../setup/contract/other.json', import.meta.url), 'utf8')).omlx);
});

test('there is never a step for a key, whatever the engine says', () => {
  for (const state of ['needs-key', 'bad-key', 'off', 'missing', 'searching']) {
    for (const saved of [true, false]) assert.equal(setupOf({ omp, omlx: { state, models: [], other: { name: 'Ollama', kind: 'ollama' } }, key: { saved }, prefs: { model: 'x' } }).step, 'omlx', state);
  }
  assert.equal(setupOf({ omp, omlx: { state: 'needs-key', models: [] }, key: { saved: false }, prefs: { model: 'x' } }).step, 'key', 'the oMLX app has one');
  assert.equal(facts('ollama').setup, null);
});

test('what stands in the way, and what helps', () => {
  assert.equal(says('ollama'), null);
  assert.equal(says('llamacpp'), null);
  assert.deepEqual(says('searching'), ['composerEngineLooking', '', true]);
  assert.deepEqual(says('off'), ['omlx_off', 'find', true]);
  assert.deepEqual(says('changed'), ['omlx_other', 'engine', true]);
  assert.deepEqual(says('needs-key'), ['needs_key', 'engine', true]);
  assert.deepEqual(says('busy'), ['busy', 'find', true]);
  assert.deepEqual(says('no-models'), ['composerEngineNoneOllama', 'find', true], 'its models that run elsewhere are left out, and that is said');
  const empty = (kind) => logic.obstacle({ ...facts('no-models'), omlx: { ...OTHERS['no-models'], other: { name: 'x', kind } } }).key;
  assert.deepEqual(['lmstudio', 'llamacpp', 'plain'].map(empty), Array(3).fill('composerEngineNone'));
  assert.deepEqual(says('ollama', 'gone'), ['no_model', 'model', true]);
  for (const code of ['omlx_other', 'needs_key', 'bad_key']) assert.deepEqual([logic.helpFor(code, true), helpOf(code, 'Ollama'), logic.helpFor(code), helpOf(code)], ['engine', 'engine', 'setup', 'setup'], code);
});

test('a model that reads too little is named before the start. Only a number that is no guess stops', () => {
  assert.deepEqual(says('too-small'), ['composerEngineSmall', 'find', true]);
  assert.deepEqual(says('ollama', 'gemma4:12b'), ['composerEngineRests', 'find', false], 'it rests, so its number is a guess');
  const plain = (context) => { const all = facts('plain'); return logic.obstacle({ ...all, model: { ...all.model, context } }); };
  assert.equal(plain(32768), null);
  assert.equal(plain(16384), null);
  assert.deepEqual([plain(16383).key, plain(16383).action, plain(16383).stops], ['composerEngineSmallTyped', 'size', true], 'here the person said the number, and changes it on the page Models');
  // oMLX is not measured like that: Capiz's own list has its numbers.
  const all = facts('too-small');
  assert.equal(logic.obstacle({ ...all, other: false, omlx: { ...all.omlx, other: undefined } }), null);
  assert.equal(logic.LEAST, Number(/static let leastContext = ([\d_]+)/.exec(readFileSync(new URL('../../../Capiz/Sources/App/CodeTypes.swift', import.meta.url), 'utf8'))[1].replaceAll('_', '')), 'the same number as in the app');
});

test('the card: its pictures, and never the one for Capiz\'s own beside another engine', () => {
  const screen = (which, step, change = {}) => { const { id, error } = start.setupScreen({ omp, omlx: { ...OTHERS[which], ...change }, prefs: { model: '' }, ui: { setup: { step } } }); return [id, error]; };
  assert.deepEqual(screen('searching', 'omlx'), ['other-look', '']);
  assert.deepEqual(screen('off', 'omlx'), ['other-off', 'omlx_off']);
  assert.deepEqual(screen('changed', 'omlx'), ['other-off', 'omlx_other']);
  assert.deepEqual(screen('needs-key', 'omlx'), ['other-off', 'needs_key']);
  assert.deepEqual(screen('needs-key', 'omlx', { error: undefined }), ['other-off', 'needs_key']);
  assert.deepEqual(screen('busy', 'model'), ['other-off', 'busy']);
  assert.deepEqual(screen('no-models', 'model'), ['model-none', '']);
  assert.deepEqual(screen('ollama', 'model'), ['model', '']);
  for (const instead of [null, true, false]) for (const job of [undefined, macJob()]) {
    const mac = macState({ use: 'other', other: { port: 11434, name: 'Ollama', kind: 'ollama' }, ...(job ? { job } : {}) });
    assert.equal(start.sharedState({ mac, setup: { step: 'omlx', done: ['omp'] }, omp, omlx: OTHERS.off, instead }), null);
    assert.equal(start.mayHaveOwn(mac), false);
  }
});

// ---------- the real page ----------

const demo = fileURLToPath(new URL('./demo/', import.meta.url));
const tool = process.env.CODE_SHOT_BIN || fileURLToPath(new URL('../../../.cache/test-bin/code-shot/code-shot', import.meta.url));
const run = (args, timeout = 45000) => new Promise((resolve) => { execFile(join(demo, 'shot.sh'), args, { env: { ...process.env, CODE_SHOT_BIN: tool }, timeout, maxBuffer: 1 << 24 }, (error, out, err) => resolve({ error, out, err })); });
const skip = process.platform !== 'darwin' ? 'the real page needs a Mac (WebKit)'
  : spawnSync('/usr/bin/xcrun', ['--find', 'swiftc']).status !== 0 && !existsSync(tool) ? 'the real page needs swiftc, which is not on this Mac' : false;
if (!skip) await run(['-', '720', '640', 'start'], 115000);

const HELP = `
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what, test, ms = 5000) => { const from = performance.now(); for (;;) { const value = test(); if (value) return value; if (performance.now() - from > ms) throw new Error('waited too long for ' + what); await wait(20); } };
const $ = (selector) => document.querySelector(selector);
const seen = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
const shown = (selector) => [...document.querySelectorAll(selector)].filter(seen);
const button = (label, root = document) => [...root.querySelectorAll('button')].find((el) => seen(el) && ((el.getAttribute('aria-label') || '') === label || el.textContent.trim() === label));
const sent = (name) => demo.bridge.calls.filter((entry) => entry.command === 'code.' + name).map((entry) => entry.payload);
const strip = () => shown('.hs-code-comp-strip')[0]?.innerText.trim().split('\\n').map((line) => line.trim()).filter(Boolean) ?? [];
const chosen = () => shown('.hs-code-comp-top button')[1]?.textContent.trim();
const pick = async () => { shown('.hs-code-comp-top button')[1].click(); await wait(120); return $('.hs-code-comp-menu').innerText; };
// Everything that a person reads, points at or hears, and that says "oMLX".
const omlxWords = () => {
  const found = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (!seen(el) || el.closest('script, style')) continue;
    const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data);
    for (const text of [...own, el.title, el.getAttribute('aria-label'), el.getAttribute('aria-description'), el.placeholder]) if (typeof text === 'string' && /omlx/i.test(text)) found.add(text.trim());
  }
  return [...found];
};
`;
/** Runs `script` in the scene. Any error of the console, missing file or broken policy fails the test. */
async function play(scene, script, { width = 992, height = 768 } = {}) {
  const { out, err, error } = await run(['-', String(width), String(height), scene, `${HELP}\nreturn 'RESULT' + JSON.stringify(await (async () => { ${script} })() ?? null);`]);
  const at = out.indexOf('RESULT');
  assert.ok(at >= 0, `${scene}: ${out || err || error}`);
  assert.equal(out.slice(0, at).trim(), '', scene);
  return JSON.parse(out.slice(at + 6));
}
const page = (name, fn) => test(name, { skip }, fn);
/** One after the other in small groups, so that no picture has to wait for too many others. */
async function each(list, job) { const todo = [...list]; await Promise.all(Array.from({ length: 4 }, async () => { while (todo.length) await job(todo.shift()); })); }

page('the line above the field names the engine, with the button that helps', async () => {
  const scenes = {
    other: [], 'other-lmstudio': [], 'other-llamacpp': [], 'other-start': [],
    'other-searching': ['Looking for Ollama…'],
    'other-off': ['Ollama does not answer. Open it and start its server, then try again.', 'Look again'],
    'other-changed': ['Ollama was started again, or another program is at its place now. Capiz sent it nothing. Choose it once more on the page Models.', 'Choose engine'],
    'other-key': ['LM Studio asks for a key. Capiz can’t give it one yet.', 'Choose engine'],
    'other-busy': ['llama.cpp is busy loading a model. This can take a minute.', 'Try again'],
    'other-empty': ['Ollama has no model yet. Get one there, then look again. Models in Ollama’s cloud are not shown, because they do not run on this Mac.', 'Look again'],
    'other-no-model': ['This model is not in Ollama. Choose another one.', 'Choose model'],
    'other-small': ['This model can read too little at once for Code (4,096 tokens). Give it more in Ollama, for example 32,768.', 'Look again'],
    'other-plain-small': ['Code needs at least 16,384 tokens at once, and Jan is set to 8,192. If it can read more, change the number on the page Models.', 'Change the number'],
    'other-rests': ['Ollama has not loaded this model yet. Capiz has it loaded when you start and checks that it can read enough at once.', 'Look again'],
  };
  await each(Object.entries(scenes), async ([scene, words]) => { assert.deepEqual(await play(scene, 'return [strip(), omlxWords()];'), [words, []], scene); });
  assert.equal(await play('other-llamacpp', 'return chosen();'), 'gemma-4-12B-it-Q4_K_M', 'not the path that is its id');
});

page('"Look again" asks the engine, "Choose engine" opens the page Models, and no key goes anywhere', async () => {
  const seen = await play('other-off', `
    demo.bridge.world.found = { state: 'ready', port: 11434, models: [{ id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }], other: { name: 'Ollama', kind: 'ollama' } };
    button('Look again').click(); await until('the answer', () => !strip().length);
    return [sent('omlx.find').length, sent('omlx.open').length, sent('omlx.load').length, omlxWords()];`);
  assert.deepEqual(seen, [1, 0, 0, []]);
  assert.deepEqual(await play('other-plain-small', "button('Change the number').click(); await wait(80); return demo.went;"), ['models']);
  for (const scene of ['other-key', 'other-changed']) assert.deepEqual(await play(scene, "button('Choose engine').click(); await wait(80); return [demo.went, sent('key.set').length, shown('input[type=password]').length];"), [['models'], 0, 0], scene);
});

page('the menu of models: "Models in Ollama", nothing is loaded by a choice, and what is too small says so', async () => {
  const seen = await play('other', `
    const text = await pick();
    [...document.querySelectorAll('.hs-code-comp-menu .hs-code-menu-row')].find((row) => row.textContent.includes('gemma4:12b')).click(); await wait(200);
    return { text, asked: sent('omlx.find').length, loads: sent('omlx.load').length, set: sent('model.set').at(-1)?.model, words: omlxWords() };`);
  assert.match(seen.text, /^Models in Ollama/);
  assert.match(seen.text, /Loads with your next request/);
  assert.ok(!/Thinking|Loads when you choose it/.test(seen.text), seen.text);
  assert.deepEqual([seen.asked, seen.loads, seen.set, seen.words], [1, 0, 'gemma4:12b', []]);
  assert.match(await play('other-small', 'return pick();'), /reads too little for Code/);
});

page('the steps before the first conversation: found by its name, and no step for a key', async () => {
  const scenes = {
    'setup-other-unknown': ['Looking for Ollama…', []], 'setup-other-searching': ['Looking for Ollama…', []],
    'setup-other-off': ['Ollama does not answer', ['Look again', 'Choose engine']], 'setup-other-changed': ['Choose Ollama once more', ['Choose engine', 'Look again']],
    'setup-other-key': ['LM Studio asks for a key', ['Choose engine', 'Look again']], 'setup-other-busy': ['llama.cpp is busy', ['Look again', 'Choose engine']],
    'setup-other-empty': ['Ollama has no model yet', ['Look again', 'Choose engine']], 'setup-other-model': ['Choose a model', ['Use this model', 'Search again']],
  };
  await each(Object.entries(scenes), async ([scene, expected]) => {
    // Before the first look nobody has said a name but the set-up; the page looks by itself then.
    const seen = await play(scene, `${scene.endsWith('unknown') ? '' : 'await wait(60);'} const card = $('.hs-code-start-setup'); return { title: card.querySelector('h2').textContent, buttons: [...card.querySelectorAll('button')].filter(seen).map((el) => el.textContent.trim()), steps: shown('.hs-code-start-steps li').map((el) => el.querySelector('b').lastChild.textContent), words: omlxWords(), passwords: shown('input[type=password]').length };`);
    assert.deepEqual([seen.title, seen.buttons], expected, scene);
    assert.deepEqual(seen.words, [], scene);
    assert.equal(seen.steps.length, 3, scene);
    assert.match(seen.steps[1], /^Find (Ollama|LM Studio|llama\.cpp)$/, scene);
    assert.equal(seen.passwords, 0, scene);
  });
  const changed = await play('setup-other-changed', "return $('.hs-code-start-setup').innerText;");
  assert.ok(changed.includes('Choose it once more on the page Models.') && !changed.includes('It runs the AI models'), `nothing is said about a program that is perhaps another one: ${changed}`);
  assert.ok((await play('setup-other-empty', "return $('.hs-code-start-setup').innerText;")).includes('Models in Ollama’s cloud are not shown, because they do not run on this Mac.'));
  const key = await play('setup-other-key', "return $('.hs-code-start-setup').innerText;");
  assert.ok(key.includes('Capiz can’t give it one yet.') && key.split('asks for a key').length === 2, `said once, not twice: ${key}`);
  assert.deepEqual(await play('setup-other-off', "button('Choose engine', $('.hs-code-start-setup')).click(); await wait(60); return demo.went;"), ['models']);
  assert.deepEqual(await play('setup-other-model', "button('Use this model').click(); await until('the choice', () => sent('prefs.set').length); return [sent('prefs.set')[0], sent('omlx.load').length];"), [{ model: 'llama3.2:3b' }, 0], 'it loads with the first request');
  assert.deepEqual(await play('setup-other-omp', "return [$('.hs-code-start-setup h2').textContent, omlxWords()];"), ['First, get oh-my-pi', []]);
});

page('the sheet "Set-up" has its name, and neither a port nor a key', async () => {
  const seen = await play('other-start', `
    const open = button('Set-up') ?? $('.hs-code-start-gear'); open.click(); await until('the sheet', () => shown('.hs-code-start-tools').length); await wait(80);
    const box = $('.hs-code-start-tools');
    const out = { rows: [...box.querySelectorAll('h3')].map((el) => el.textContent), text: box.innerText, buttons: [...box.querySelectorAll('button')].map((el) => el.textContent.trim()), words: omlxWords() };
    button('Choose engine', box).click(); await wait(400);
    return { ...out, went: demo.went, left: shown('.hs-code-start-tools').length };`);
  assert.deepEqual(seen.rows, ['oh-my-pi', 'Ollama', 'Skills and tools']);
  assert.ok(seen.text.includes('Runs the models for Chat and Code.') && !/port|key/i.test(seen.text), seen.text);
  assert.deepEqual(seen.buttons.slice(1, 3), ['Look again', 'Choose engine']);
  assert.deepEqual([seen.words, seen.went, seen.left], [[], ['models'], 0]);
});

page('an answer that ended badly says it with the name, also when the engine was changed after that', async () => {
  const words = { omlx_missing: 'Ollama does not answer', omlx_off: 'Ollama does not answer', omlx_other: 'Ollama was started again, or another program is at its place now', needs_key: 'Ollama asks for a key', bad_key: 'Ollama asks for a key', no_model: 'not in Ollama', no_memory: 'close other models in Ollama', busy: 'Ollama is busy', start_failed: 'oh-my-pi did not start' };
  await each(Object.entries(words), async ([code, text]) => {
    const seen = await play(`other-error-${code}`, "return [$('.hs-code-thread').innerText, omlxWords(), shown('.hs-code-thread button').map((el) => el.textContent.trim())];");
    assert.ok(seen[0].includes(text), `${code}: ${seen[0]}`);
    assert.deepEqual(seen[1], [], code);
    assert.ok(!seen[2].some((label) => /key|Open oMLX/i.test(label)), `${code}: ${seen[2]}`);
    if (['omlx_other', 'needs_key', 'bad_key'].includes(code)) assert.ok(seen[2].includes('Choose engine'), `${code}: ${seen[2]}`);
  });
  const later = await play('other-error-omlx_off', "const omlx = { state: 'ready', port: 8000, models: [] }; demo.bridge.emit([{ t: 'omlx', omlx }]); demo.mac.push({ ...structuredClone(demo.scene?.mac ?? {}), use: 'app' }); demo.page.inner.link.note({ key: 'ui' }); await wait(150); return $('.hs-code-thread').innerText;");
  assert.ok(later.includes('oMLX is not running') && !later.includes('Ollama does not'), later);
});

page('the name of a program stays text', async () => {
  const seen = await play('other-hostile', "return [strip()[0], document.title, document.querySelectorAll('img[src=x]').length];");
  const [name, rest] = seen[0].split(' does not answer.');
  assert.ok(name.startsWith('<img src=x') && !/[\n\u202e]/.test(seen[0]) && name.length <= 40 && rest === ' Open it and start its server, then try again.', seen[0]);
  assert.notEqual(seen[1], 'hit');
  assert.equal(seen[2], 0);
});

page('a look at the menu starts nothing: Capiz\'s own oMLX does not run, and the menu shows the models that are here', async () => {
  const seen = await play('own-off', "const text = await pick(); return [text, sent('omlx.find').length, sent('omlx.load').length];");
  assert.match(seen[0], /Gemma 4 E4B/);
  assert.deepEqual(seen.slice(1), [0, 0]);
});
