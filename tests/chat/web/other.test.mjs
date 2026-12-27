// Another engine (Ollama, LM Studio, llama.cpp …) answers instead of oMLX: its name stands where "oMLX" stood, nobody is sent to an app of oMLX or asked
// for a key, and a look at the menu of models starts nothing. In the real WebKit; demo/setup.mjs has the states, the same as tests/setup/contract/other.json.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, play, skip } from './tool.mjs';
import { OTHERS } from './demo/setup.mjs';
import { ANSWER_ERRORS } from './demo/samples.mjs';

/** The only words with "oMLX" while another engine answers. */
const WEB = 'Web search works with oMLX only.';
const HELP = `
  const $ = (what) => document.querySelector(what);
  const { bridge, state } = demo;
  const sent = (name) => bridge.calls.filter((entry) => entry.command === 'chat.' + name).map((entry) => entry.payload);
  const until = async (check, what) => { for (let i = 0; i < 400; i += 1) { const found = check(); if (found) return found; await wait(20); } throw new Error('never: ' + what); };
  const settle = () => wait(150);
  const shown = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const button = (words, within = document) => [...within.querySelectorAll('button')].find((entry) => shown(entry) && entry.textContent.trim() === words);
  const field = $('.hs-lc-field');
  const type = (text) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
  const mayAsk = () => { type('A question'); const may = !$('.hs-lc-send').disabled; type(''); return may; };
  const word = () => $('.hs-lc-status').textContent;
  const lines = () => $('.hs-lc-lines').innerText.trim();
  const off = () => { const el = $('.hs-lc-off'); return shown(el) ? [el.querySelector('b').textContent, el.querySelector('p').textContent, ...[...el.querySelectorAll('button')].filter(shown).map((entry) => entry.textContent.trim())] : null; };
  const pick = (kind) => demo.go('menus', { menu: kind, at: $(kind === 'model' ? '.hs-lc-model' : '.hs-lc-technical') ?? $('.hs-lc-model') });
  // Everything that a person reads, points at or hears, and that says "oMLX". Only the switch for web search may.
  const says = () => {
    const found = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (!shown(el) || el.closest('script, style')) continue;
      const own = [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data);
      for (const text of [...own, el.title, el.getAttribute('aria-label'), el.getAttribute('aria-description'), el.placeholder]) if (typeof text === 'string' && /omlx/i.test(text) && text !== '${WEB}') found.add(text.trim());
    }
    return [...found];
  };
`;
/** Runs `script` on the real page; every line in the console is a fault. */
async function look(scene, script, size) {
  const { result, noise } = await play(scene, `${HELP}\n${script}`, size);
  assert.equal(noise, '', `${scene}: ${noise.slice(0, 600)}`);
  return result;
}
const AUDIT = `const audit = async () => { ${readFileSync(new URL('./demo/audit.js', import.meta.url), 'utf8')} };`;
const SMALL = { width: 460, height: 640 };
const STILL = 'You can still read all your chats.';
/** Only Ollama has models that do not run on this Mac. The app leaves them out, and whoever has no other ones reads why. */
const NOT_HERE = 'Models in Ollama’s cloud are not shown, because they do not run on this Mac.';

await build();

test('the demo has the states of the contract', () => {
  const { omlx } = JSON.parse(readFileSync(new URL('../../setup/contract/other.json', import.meta.url), 'utf8'));
  assert.deepEqual(OTHERS, omlx);
});

describe('another engine answers', { skip, concurrency: 4 }, () => {
  test('each state has its words with the name, and the button that helps', async () => {
    const states = {
      other: [null, 'Ready', true, 'llama3.2:3b'],
      'other-lmstudio': [null, 'Ready', true, 'Qwen3.6 27B'],
      'other-llamacpp': [null, 'Ready', true, 'gemma-4-12B-it-Q4_K_M'],
      'other-plain': [null, 'Ready', true, 'Qwen3_5-9B-Q4'],
      'other-searching': [['Looking for Ollama', STILL], 'Looking for Ollama', false, 'llama3.2:3b'],
      'other-unknown': [['Looking for Ollama', STILL], 'Looking for Ollama', false, 'llama3.2:3b'],
      'other-busy': [['llama.cpp is busy', `It may be loading a model. This can take a minute. ${STILL}`, 'Look again'], 'Not ready', false, 'llama3.2:3b'],
      'other-empty': [['Ollama has no model yet', `Get one there, then look again. ${NOT_HERE} ${STILL}`, 'Choose engine', 'Look again'], 'Ready', false, 'llama3.2:3b'],
      'other-off': [['Ollama does not answer', `Open it and start its server, then look again. ${STILL}`, 'Choose engine', 'Look again'], 'Not ready', false, 'llama3.2:3b'],
      'other-changed': [['Choose Ollama once more', `It was started again, or another program is at its place now. Capiz sent it nothing. ${STILL}`, 'Choose engine'], 'Not ready', false, 'llama3.2:3b'],
      'other-key': [['LM Studio asks for a key', `Capiz can’t give it one yet. ${STILL}`, 'Choose engine'], 'Not ready', false, 'llama3.2:3b'],
    };
    for (const [scene, expected] of Object.entries(states)) {
      const seen = await look(scene, "return [[off(), word(), mayAsk(), $('.hs-lc-model').textContent.trim()], Boolean($('.hs-k-setup')?.getClientRects().length), says()];");
      // "Ready" would be a lie without a model.
      if (scene === 'other-empty') expected[1] = 'No model';
      assert.deepEqual(seen, [expected, false, []], scene);
    }
  });

  test('Chat opens before anything is known about the engine: nothing breaks, and nothing can be sent', async () => {
    assert.deepEqual(await look('other-waiting', "return [Boolean($('.hs-lc-model svg')), $('.hs-lc-model').textContent.trim(), $('.hs-lc-send').disabled];"), [true, '', true]);
  });

  test('"Look again" asks the engine, "Choose engine" opens the page Models, and nobody opens oMLX or asks for a key', async () => {
    const seen = await look('other-off', `
      demo.scene.world.found = structuredClone(demo.scene.world.omlx);
      button('Choose engine', $('.hs-lc-off')).click();
      const went = [...demo.went];
      const names = new Set();
      new MutationObserver(() => names.add($('.hs-lc-off b')?.textContent)).observe($('.hs-lc-off'), { childList: true, subtree: true });
      demo.scene.world.found = { state: 'ready', port: 11434, models: [{ id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: false, loading: false, sees: false, context: 4096, thinking: ['off'] }], other: { name: 'Ollama', kind: 'ollama' } };
      const before = sent('omlx.find').length;
      button('Look again', $('.hs-lc-off')).click();
      await until(() => !off(), 'it is found'); await settle();
      return { went, looked: [...names], asked: sent('omlx.find').length - before, after: [word(), mayAsk(), lines()], wrong: ['omlx.open', 'key.set', 'omlx.load'].map((name) => sent(name).length) };`);
    assert.deepEqual(seen, { went: ['models'], looked: ['Looking for Ollama'], asked: 1, after: ['Ready', true, ''], wrong: [0, 0, 0] });
    for (const scene of ['other-changed', 'other-key']) assert.deepEqual(await look(scene, "button('Choose engine').click(); await demo.go('menus', { menu: 'setup' }); await settle(); return [demo.went, Boolean($('.hs-lc-menus')), Boolean($('input[type=password]')), sent('key.set').length];"), [['models'], false, false, 0], scene);
  });

  test('every way an answer can end badly: no word about oMLX, and never its app or its key', async () => {
    const codes = { omlx_missing: ['Ollama does not answer. Open it and start its server, then try again.', 'Look again'], omlx_off: ['Ollama does not answer. Open it and start its server, then try again.', 'Look again'],
      omlx_other: ['Ollama was started again, or another program is at its place now. Capiz sent it nothing. Choose it once more on the page Models.', 'Choose engine'], needs_key: ['Ollama asks for a key. Capiz can’t give it one yet.', 'Choose engine'], bad_key: ['Ollama asks for a key. Capiz can’t give it one yet.', 'Choose engine'],
      no_model: ['This model is not in Ollama. Choose another one.', 'Choose model'], busy: ['Ollama has too much to do right now.', 'Try again'], model_refused: ['Ollama can’t start this model at the moment.', 'Choose model'] };
    await Promise.all(ANSWER_ERRORS.map(async (code) => {
      const seen = await look(`other-error-${code}`, `
        const turn = $('.hs-lc-turn.is-last');
        const labels = [...turn.querySelectorAll('button')].filter(shown).map((entry) => entry.textContent.trim());
        return { text: turn.innerText, labels, says: says(), lines: lines() };`);
      assert.deepEqual(seen.says, [], code);
      assert.ok(!seen.labels.some((label) => /key|Open oMLX|Start again/i.test(label)), `${code}: ${seen.labels}`);
      if (codes[code]) assert.ok(seen.text.includes(codes[code][0]) && seen.labels.includes(codes[code][1]), `${code}: ${seen.text} / ${seen.labels}`);
    }));
    const cut = await look('other-cut', "const text = $('.hs-lc-turn.is-last').innerText; button('Continue', $('.hs-lc-turn.is-last')).click(); await settle(); return [text, sent('more').length, says()];");
    assert.ok(cut[0].includes('The connection to Ollama was lost. What was written so far is still here.'), cut[0]);
    assert.deepEqual(cut.slice(1), [1, []]);
    const loading = await look('other-error-loading', "const omlx = structuredClone(demo.scene.world.omlx); omlx.models[0].loaded = false; bridge.emit([{ t: 'omlx', omlx }]); await settle(); return $('.hs-lc-turn.is-last').innerText;");
    assert.ok(loading.includes('Ollama is loading a model. This can take a minute.'), loading);
    const early = await look('other-cut-early', "return [$('.hs-lc-turn.is-last').innerText, says()];");
    assert.ok(early[0].includes('The connection to Ollama was lost before there was an answer.'), early[0]);
    assert.deepEqual(early[1], []);
    assert.match(await look('other-quiet', "return $('.is-quiet').textContent;"), /Still waiting\. Ollama may be working for another app\./);
  });

  test('web search is off and says why, and the chat keeps what it had for later', async () => {
    const seen = await look('other-web', `
      const web = $('.hs-lc-web');
      const first = [web.getAttribute('aria-disabled'), web.getAttribute('aria-checked'), web.title, $('.hs-lc-where').textContent.trim()];
      web.focus(); web.click(); await settle();
      const said = lines();
      const calls = sent('set').length;
      bridge.emit([{ t: 'omlx', omlx: { state: 'ready', port: 8000, models: [{ id: 'llama3.2:3b', name: 'x', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }] } }]); await settle();
      return { first, said, calls, focus: document.activeElement === web, back: [web.hasAttribute('aria-disabled'), web.getAttribute('aria-checked'), web.title, lines()] };`);
    assert.deepEqual(seen.first.slice(0, 3), ['true', 'false', WEB]);
    assert.equal(seen.first[3], 'Goes only to Ollama', 'Capiz sends it nowhere else, but promises nothing for a program that it did not make');
    assert.deepEqual([seen.said, seen.calls, seen.focus], [WEB, 0, true]);
    assert.deepEqual(seen.back, [false, 'true', 'Search words go to the search service. Then the pages it finds are visited, with their pictures.', '']);
  });

  test('the menu of models: its own names, nothing to load, no choice about thinking, and a size only where it is known', async () => {
    const seen = await look('other', `
      await pick('model'); await settle();
      const menu = $('.hs-lc-menus');
      return { text: menu.innerText, load: Boolean(button('Load it')), asked: sent('omlx.find').length, says: says() };`);
    assert.match(seen.text, /llama3\.2:3b/);
    assert.match(seen.text, /gemma4:12b[\s\S]*Loads with your next question\./);
    assert.ok(!/Thinks|Thinking|Not loaded/.test(seen.text), seen.text);
    assert.deepEqual([seen.load, seen.asked, seen.says], [false, 1, []]);
    assert.ok(!(await look('other-plain', "await pick('model'); await settle(); return $('.hs-lc-menus').innerText;")).includes('32,768'), 'a size that is only a guess is not shown');
  });

  test('a model that the engine does not have is said with its name', async () => {
    assert.deepEqual(await look('other-no-model', "return [lines().split('\\n')[0], Boolean(button('Choose model')), says()];"), ['This model is not in Ollama. Choose another one.', true, []]);
  });

  test('nobody has chosen a model yet: that is what it says, not that one is missing; once there is one, only the question is left', async () => {
    const words = 'Choose a model from Ollama first.';
    const seen = await look('other-unchosen', "const first = [lines().split('\\n')[0], Boolean(button('Choose model')), says()]; await pick('model'); await settle(); return [...first, $('.hs-lc-menus-warn').textContent];");
    assert.deepEqual(seen, [words, true, [], words]);
    const answer = await look('other-unchosen-error', `
      const last = () => { const turn = $('.hs-lc-turn.is-last'); return [turn.querySelector('.hs-lc-note p').textContent, [...turn.querySelectorAll('.hs-lc-note button')].filter(shown).map((entry) => entry.textContent.trim())]; };
      const first = last(); const { chat } = state.open; bridge.emit([{ t: 'chat', chat: { ...structuredClone(chat), model: 'llama3.2:3b' } }]); await settle();
      return [first, last()];`);
    assert.deepEqual(answer, [[words, ['Choose model', 'Try again']], ['This chat has a model now.', ['Try again']]]);
  });

  test('the small window says the same, and what it can\'t do is in Capiz', async () => {
    const say = 'return [off(), mayAsk(), says()];';
    assert.deepEqual(await look('window-other', say, SMALL), [null, true, []]);
    assert.deepEqual(await look('window-other-off', say, SMALL), [['Ollama does not answer', `Open it and start its server, then look again. ${STILL}`, 'Look again'], false, []]);
    assert.deepEqual(await look('window-other-empty', say, SMALL), [['Ollama has no model yet', `Get one there, then look again. ${NOT_HERE} ${STILL}`, 'Look again'], false, []]);
    assert.deepEqual(await look('window-other-empty', "const omlx = structuredClone(demo.scene.world.omlx); omlx.other = { name: 'llama.cpp', kind: 'llamacpp' }; bridge.emit([{ t: 'omlx', omlx }]); await settle(); return off()[1];", SMALL), `Get one there, then look again. ${STILL}`, 'no other engine has a cloud to speak of');
    for (const scene of ['window-other-changed', 'window-other-key']) {
      assert.deepEqual(await look(scene, "const first = off().at(-1); button('Open in Capiz', $('.hs-lc-off')).click(); await settle(); return [first, mayAsk(), sent('window.main').length, sent('key.set').length, says()];", SMALL), ['Open in Capiz', false, 1, 0, []], scene);
    }
    for (const code of ['omlx_off', 'omlx_other', 'needs_key', 'no_model', 'no_memory', 'not_loaded', 'web_setup']) assert.deepEqual(await look(`window-other-error-${code}`, "return [says(), Boolean(button('Enter key')), Boolean(button('Open oMLX'))];", SMALL), [[], false, false], code);
  });

  test('the name of a program stays text: one line, no longer than a name', async () => {
    const seen = await look('other-hostile', "const b = $('.hs-lc-off b'); return [b.children.length, b.textContent, $('.hs-lc-off').getAttribute('aria-label'), document.title, document.querySelectorAll('img[src=x]').length];");
    assert.equal(seen[0], 0);
    assert.ok(seen[1].startsWith('<img src=x') && seen[1].endsWith(' does not answer') && seen[1].length < 60 && !/[\n\u202e]/.test(seen[1]), seen[1]);
    assert.ok(seen[2].length <= 40);
    assert.notEqual(seen[3], 'hit');
    assert.equal(seen[4], 0);
  });

  test('a temporary chat: the words about it name the engine', async () => {
    assert.deepEqual(await look('other-start', "return [$('.hs-lc-passing').title, says()];"), ['A chat that is not saved. Ollama may keep parts of a chat on this Mac.', []]);
    assert.deepEqual(await look('other-secret', 'return says();'), []);
  });
});

test('a look at the menu starts nothing: Capiz\'s own oMLX rests, and the menu shows the models that are here', { skip }, async () => {
  const open = "const before = sent('omlx.find').length; await pick('model'); await settle(); return [sent('omlx.find').length - before, $('.hs-lc-menus').innerText.includes('Gemma 4 E4B'), Boolean(button('Load it'))];";
  assert.deepEqual(await look('own-rests', open), [0, true, false]);
  assert.deepEqual(await look('own-unloaded', open), [1, true, false], 'one that runs is asked, because that starts nothing');
});

test('names, contrast and sizes hold with another engine too', { skip }, async () => {
  const scenes = ['other', 'other,light', 'other-off', 'other-off,light', 'other-busy,light', 'other-empty', 'other-changed,light', 'other-key', 'other-hostile,light', 'other-error-omlx_other', 'other-no-model,light', 'window-other-off', 'window-other-key,light'];
  const all = "const style = document.createElement('style'); style.textContent = 'html.hs-studio .hs-lc-under > .hs-k-btn, html.hs-studio .hs-lc-acts > .hs-lc-act { opacity: 1 !important; transition: none !important; }'; document.head.append(style);";
  for (const size of [{ width: 992, height: 768 }, { width: 472, height: 520 }]) {
    const wrong = await Promise.all(scenes.map((scene) => look(scene, `${AUDIT}\n${all} await settle(); return JSON.parse(await audit()).wrong;`, scene.startsWith('window') ? SMALL : size)));
    assert.deepEqual(Object.fromEntries(scenes.map((scene, i) => [scene, wrong[i]])), Object.fromEntries(scenes.map((scene) => [scene, []])));
  }
});
