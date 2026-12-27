// The set-up on this Mac and Capiz's own oMLX in Chat: the card of mac-models.mjs above the field, a question that waits for the model, and that
// nobody with Capiz's own oMLX is sent to an app or asked for a key. In the real WebKit; demo/setup.mjs plays the set-up, mock-bridge.mjs the chat.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, play, skip } from './tool.mjs';

const HELP = `
  const $ = (what) => document.querySelector(what);
  const { bridge, state, setup } = demo;
  const sent = (name) => bridge.calls.filter((entry) => entry.command === 'chat.' + name).map((entry) => entry.payload);
  const until = async (check, what) => { for (let i = 0; i < 400; i += 1) { const found = check(); if (found) return found; await wait(20); } throw new Error('never: ' + what); };
  Object.defineProperty(globalThis, 'field', { get: () => $('.hs-lc-field') });
  const type = (text) => { field.value = text; field.setSelectionRange(text.length, text.length); field.dispatchEvent(new Event('input', { bubbles: true })); };
  const press = (el, key, more = {}) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); el.dispatchEvent(event); return event.defaultPrevented; };
  const shown = (el) => Boolean(el && el.getClientRects().length);
  const button = (words, within = document) => [...within.querySelectorAll('button')].find((entry) => shown(entry) && entry.textContent.trim() === words);
  const card = () => { const el = $('.hs-k-setup'); return shown(el) ? el.querySelector('h2').textContent : ''; };
  const banner = () => { const el = $('.hs-lc-off'); return shown(el) ? el.querySelector('b').textContent : ''; };
  const word = () => $('.hs-lc-status').textContent;
  const mayAsk = () => { type('A question'); const may = !$('.hs-lc-send').disabled; type(''); return may; };
  const settle = () => wait(150);
  const starts = (op = 'setup.start') => setup.calls.filter(([one]) => one === op).map(([, body]) => body);
  const toast = () => $('.hs-k-toast')?.textContent ?? '';
`;
/** Runs `script` on the real page; every line in the console is a fault. */
async function look(scene, script, size) {
  const { result, noise } = await play(scene, `${HELP}\n${script}`, size);
  assert.equal(noise, '', `${scene}: ${noise.slice(0, 600)}`);
  return result;
}
const AUDIT = `const audit = async () => { ${readFileSync(new URL('./demo/audit.js', import.meta.url), 'utf8')} };`;

await build();

describe('the set-up in Chat', { skip, concurrency: 4 }, () => {
  test('a question is written before anything is here, waits for the model, and gets its answer', async () => {
    const seen = await look('setup,wait=10', `
      const before = [card(), banner(), word(), mayAsk()];
      type('What should I check first?');
      field.focus();
      press(field, 'Enter');
      const go = document.activeElement;
      // Return is still held down: that must not start a download.
      const held = [go.textContent, press(go, 'Enter', { repeat: true }), press(go, 'Enter'), field.value, setup.calls.some(([op]) => op === 'setup.start')];
      go.click();
      await until(() => card().startsWith('Downloading'), 'the download');
      const coming = [word(), $('.hs-lc-send').disabled, field.value, $('.hs-lc-start-hello p').textContent];
      $('.hs-lc-send').click();
      await until(() => state.open.live.phase === 'waiting', 'it waits');
      await settle();
      const list = $('.hs-lc-list-wait')?.title;
      const waiting = [$('.hs-lc-how').textContent, Boolean($('.hs-lc-how .hs-k-spinner')), shown($('.hs-lc-stop')), card(), field.value, list];
      setup.done();
      await until(() => state.open.live.phase === 'idle', 'the answer');
      await settle();
      return { before, held, coming, waiting, starts: setup.calls.filter(([op]) => op === 'setup.start').map(([, body]) => body), after: [card(), banner(), word(), state.open.messages.at(-1).end, $('.hs-lc-model').textContent] };`, { width: 1200, height: 800 });
    assert.deepEqual(seen.before, ['Chat needs a model', '', 'No model', false]);
    assert.deepEqual(seen.held, ['Set up oMLX on this Mac', true, false, 'What should I check first?', false]);
    assert.deepEqual(seen.starts, [{ goal: 'chat', model: 'gemma-4-E4B-it-oQ4e-mtp' }]);
    assert.deepEqual(seen.coming, ['Downloading, 41%', false, 'What should I check first?', 'You can write now, or look around. Capiz sends your question when the model is ready.']);
    assert.deepEqual(seen.waiting, ['Waiting for the model', false, true, 'Downloading Gemma 4 E4B', '', 'Waiting for the model']);
    assert.deepEqual(seen.after.slice(0, 4), ['', '', 'Ready', 'done']);
    assert.match(seen.after[4], /^Gemma 4 E4B/);
  });

  test('a waiting question can be stopped, and what stands in the field stays when the state of the download changes', async () => {
    const seen = await look('setup-waiting', `
      type('The next one'); field.focus();
      for (const got of [3e9, 4e9]) { setup.tell({ ...structuredClone(demo.scene.world.setup), job: { ...demo.scene.world.setup.job, allGot: got } }); await settle(); }
      const during = [word(), field.value, document.activeElement === field, $('.hs-lc-send').disabled];
      $('.hs-lc-stop').click();
      await until(() => state.open.live.phase === 'idle', 'the end');
      await settle();
      return { during, stops: sent('stop').length, after: [$('.hs-lc-note')?.textContent ?? document.body.innerText, card(), $('.hs-lc-send').disabled] };`);
    assert.deepEqual(seen.during, ['Downloading, 66%', 'The next one', true, true]);
    assert.equal(seen.stops, 1);
    assert.ok(seen.after[0].includes('You stopped it before there was an answer.'), seen.after[0]);
    assert.deepEqual(seen.after.slice(1), ['Downloading Gemma 4 E4B', false]);
  });

  test('when the set-up is cancelled the card is an offer again and nothing can be sent', async () => {
    const seen = await look('setup-running', `const before = mayAsk(); const heard = setup.calls.length; await HSNative.call('setup.cancel'); await settle(); return [before, card(), mayAsk(), word()];`);
    assert.deepEqual(seen, [true, 'Chat needs a model', false, 'No model']);
  });

  test('what the card can\'t do is not said as a mistake of the app', async () => {
    assert.deepEqual(await look('setup-old', 'return [card(), banner(), mayAsk()];'), ['Models on this Mac need macOS 15 or newer', '', false]);
    // Ollama or LM Studio run there too: the page Models opens with the sheet for them.
    for (const scene of ['setup', 'setup-old']) assert.deepEqual(await look(scene, "button('Use another engine').click(); await settle(); return demo.went;"), [['models', { params: { add: true } }]], scene);
    assert.deepEqual(await look('setup-empty', "return [Boolean(card()), banner(), mayAsk(), $('.hs-lc-lines').innerText];"), [true, '', false, '']);
    // Without a word about the set-up everything is as it was.
    assert.deepEqual(await look('omlx-missing', 'return [card(), banner(), mayAsk()];'), ['', 'oMLX was not found on this Mac', false]);
  });
});

describe('Capiz\'s own oMLX', { skip, concurrency: 4 }, () => {
  test('it stopped: one button starts it again, and there is no word about an app or a key', async () => {
    const seen = await look('own-error-off', `
      const words = document.querySelector('.hs-page').innerText;
      const first = [banner(), word(), mayAsk(), $('.hs-lc-model').textContent];
      demo.scene.world.wontStart = true;
      button('Start again', $('.hs-lc-off')).click();
      await until(toast, 'the reason');
      const refused = [toast(), banner(), button('Start again', $('.hs-lc-off')).disabled];
      demo.scene.world.wontStart = false;
      // The same button stands under the answer that was not given.
      button('Start again', $('.hs-lc-turn.is-last')).click();
      await until(() => !banner(), 'it runs');
      await demo.go('menus', { menu: 'setup' });
      return { words, first, refused, starts: starts('setup.engine.start'), open: sent('omlx.open').length, menu: Boolean($('.hs-lc-menus')), after: [card(), word(), mayAsk()] };`);
    assert.deepEqual(seen.first, ['oMLX has stopped', 'Not ready', false, 'Gemma 4 E4B']);
    assert.match(seen.refused[0], /oMLX did not start/);
    assert.deepEqual(seen.refused.slice(1), ['oMLX has stopped', false]);
    assert.deepEqual([seen.starts, seen.open, seen.menu], [[{}, {}], 0, false]);
    assert.deepEqual(seen.after, ['', 'Ready', true]);
    assert.ok(!/The engine|Open oMLX|oMLX app|Enter key/.test(seen.words), seen.words);
  });

  test('it gave up, or did not start at the end of the set-up: the card says so, and its button starts it', async () => {
    const broken = await look('own-broken', "const first = [card(), banner(), mayAsk()]; button('Start again', $('.hs-k-setup')).click(); await until(() => !card(), 'it runs'); await settle(); return [first, starts('setup.engine.start').length, banner(), mayAsk()];");
    assert.deepEqual(broken, [['oMLX has stopped', '', false], 1, '', true]);
    assert.deepEqual(await look('setup-start-failed', 'return [card(), banner(), word(), mayAsk()];'), ['oMLX did not start', '', 'Not ready', false], 'nothing comes any more, so no question waits for it');
    assert.deepEqual(await look('setup-stopped', 'return [card(), banner(), mayAsk()];'), ['Download stopped', '', true]);
  });

  test('it hangs: nobody says that the model is gone, only because no list came', async () => {
    const none = (state, more) => `bridge.emit([{ t: 'omlx', omlx: { state: '${state}', own: true, models: [], ${more} } }]); await settle(); return [$('.hs-lc-lines').innerText.includes('no longer in oMLX'), word()];`;
    assert.deepEqual(await look('own-without-omp', none('loading', "error: 'busy', port: 51234")), [false, 'Loading the model']);
    assert.equal((await look('own-without-omp', `${none('ready', 'port: 51234').replace('models: []', "models: [{ id: 'another', name: 'Another', loaded: true, loading: false, sees: false, context: 8192, thinking: ['off'] }]")}`))[0], true, 'with a list it is said');
  });

  test('oh-my-pi did not come: Chat works as always', async () => {
    assert.deepEqual(await look('own-without-omp', 'return [card(), banner(), word(), mayAsk()];'), ['', '', 'Ready', true]);
    assert.deepEqual(await look('own-without-omp', "bridge.emit([{ t: 'omlx', omlx: { state: 'off', error: 'omlx_off', own: true, models: [] } }]); await settle(); return [card(), banner()];"), ['', 'oMLX has stopped']);
  });

  test('a macOS that no engine can be got for: with one that is here nothing stands in the way', async () => {
    const old = "setup.tell({ ...demo.scene.world.setup, mac: { ...demo.scene.world.setup.mac, problem: 'system' } }); await settle(); return [card(), banner(), mayAsk()];";
    assert.deepEqual(await look('own-unloaded', old), ['', '', true]);
    assert.deepEqual(await look('own-off', old), ['', 'oMLX has stopped', false]);
  });

  test('a model that is not loaded is nothing to ask about, and too little memory has its own words', async () => {
    assert.deepEqual(await look('own-unloaded', "await demo.go('menus', { menu: 'model', at: $('.hs-lc-model') }); await settle(); return [word(), mayAsk(), $('.hs-lc-lines').innerText, Boolean(button('Load it'))];"), ['Ready', true, '', false]);
    assert.match(await look('own-starting', "return $('.hs-lc-how').textContent;"), /^Loading the model/);
    const seen = await look('own-error-memory', "const words = $('.hs-lc-turn.is-last').innerText; button('Try again', $('.hs-lc-turn.is-last')).click(); await settle(); return [words, sent('again').length];");
    assert.ok(seen[0].includes('Other apps use too much memory right now. Close some and try again.'), seen[0]);
    assert.equal(seen[1], 1);
  });

  test('the small window waits too, without a card', async () => {
    const size = { width: 460, height: 640 };
    const seen = await look('window-waiting', `
      const during = [$('.hs-lc-how').textContent, word(), Boolean($('.hs-k-setup')), banner(), shown($('.hs-lc-stop'))];
      $('.hs-lc-stop').click();
      await until(() => state.open.live.phase === 'idle', 'the end');
      await settle();
      return { during, after: [mayAsk(), $('.hs-lc-lines').innerText.trim()] };`, size);
    assert.deepEqual(seen.during, ['Waiting for the model', 'Waiting for the model', false, '', true]);
    assert.deepEqual(seen.after, [true, 'Capiz sends your question when the model is ready.']);
    // It has no command of the set-up: the main page has the button.
    const off = await look('window-own-off', "const first = [banner(), Boolean(button('Start again'))]; button('Open in Capiz', $('.hs-lc-off')).click(); await settle(); return [...first, sent('window.main').length, sent('omlx.find').length];", size);
    assert.deepEqual(off.slice(0, 3), ['oMLX has stopped', false, 1]);
  });
});

describe('somebody who gets an oMLX or a model himself', { skip, concurrency: 4 }, () => {
  test('"Search again" stands beside the card: it stays while nothing is there, and what is found brings the old page back', async () => {
    const missing = 'oMLX was not found on this Mac.';
    for (const [scene, title, nothing] of [['setup', 'Chat needs a model', missing], ['setup-old', 'Models on this Mac need macOS 15 or newer', missing],
      ['setup-empty', 'One-click engine setup', 'oMLX has no models yet.'], ['setup-other', 'Chat needs a model', 'does not belong to the oMLX app']]) {
      const seen = await look(scene, `
        const again = button('Search again');
        const first = [card(), banner(), mayAsk(), Boolean(button('Use the oMLX app')), Boolean(button('Open oMLX'))];
        type('A question');
        let gone = 0;
        const eye = new MutationObserver(() => { if (!card()) gone += 1; });
        eye.observe($('.hs-lc-comp-box'), { subtree: true, childList: true, attributes: true });
        again.focus(); again.click();
        await until(toast, 'the answer'); await settle();
        eye.disconnect();
        const nothing = [card(), gone, document.activeElement === again, $('.hs-lc-send').disabled];
        const said = toast();
        demo.scene.world.found = { state: 'ready', port: 8000, models: [{ id: 'mine', name: 'Mine', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }] };
        const asked = starts('setup.get').length;
        again.click();
        await until(() => !card(), 'it is found'); await settle();
        return { first, said, nothing, found: [banner(), $('.hs-lc-send').disabled, field.value, sent('omlx.find').length], refreshed: starts('setup.get').length > asked, loads: starts().length };`);
      assert.deepEqual(seen.first, [title, '', false, false, false], scene);
      assert.ok(seen.said.includes(nothing), `${scene}: ${seen.said}`);
      assert.deepEqual(seen.nothing, [title, 0, true, true], `${scene}: the card does not go and come while it looks`);
      assert.deepEqual([seen.found, seen.refreshed, seen.loads], [['', false, 'A question', 2], true, 0], scene);
    }
  });

  test('he installed the app: then its banner is there. Return goes to the button that can help', async () => {
    const seen = await look('setup-old', `
      type('A question'); field.focus(); press(field, 'Enter');
      const next = document.activeElement.textContent;
      demo.scene.world.found = { state: 'off', error: 'omlx_off', models: [] };
      demo.scene.world.setup = { ...demo.scene.world.setup, use: 'app', app: true };
      document.activeElement.click();
      await until(banner, 'the banner'); await settle();
      return [next, card(), banner(), Boolean(button('Open oMLX')), Boolean(button('Search again'))];`);
    assert.deepEqual(seen, ['Search again', '', 'oMLX is not running', true, false]);
  });

  test('it is there with a job beside an app without a model, and never with Capiz\'s own or where the way back to the app is', async () => {
    const has = "Boolean(button('Search again')), Boolean(button('Use the oMLX app'))";
    assert.deepEqual(await look('setup-empty', `await HSNative.call('setup.start'); await settle(); return [card(), ${has}];`), ['Downloading Gemma 4 E4B', true, false]);
    assert.deepEqual(await look('app-off-gets-own', `return [${has}];`), [false, true]);
    for (const scene of ['setup-running', 'setup-start-failed', 'own-broken', 'setup-stopped']) assert.deepEqual(await look(scene, `return [Boolean(card()), ${has}];`), [true, false, false], scene);
    // With the app a stranger at its port is no reason for the card: the app can be opened.
    assert.deepEqual(await look('setup-other', "setup.tell({ ...demo.scene.world.setup, use: 'app', app: true }); await settle(); return [card(), banner(), Boolean(button('Open oMLX'))];"), ['', 'This is not the oMLX app', true]);
  });

  test('another model for new chats: the set-up is asked again, so the row "Models" at the foot names it', async () => {
    assert.deepEqual(await look('own-unloaded', "const before = starts('setup.get').length; await demo.act.prefsSet({ model: 'another' }); await settle(); return [before, starts('setup.get').length > before];"), [1, true]);
  });
});

describe('the oMLX app', { skip, concurrency: 4 }, () => {
  test('it is off or asks for its key: the button of before, and quietly the other way', async () => {
    for (const [scene, title, label] of [['app-off', 'oMLX is not running', 'Open oMLX'], ['app-key', 'oMLX asks for its key', 'Enter key']]) {
      const seen = await look(scene, `
        const first = [banner(), ...[...$('.hs-lc-off').querySelectorAll('button')].map((entry) => entry.textContent.trim())];
        const link = button('Let Capiz set up its own instead');
        link.focus(); link.click(); await settle();
        const offer = [card(), banner(), /6 GB/.test($('.hs-k-setup').textContent), document.activeElement === $('.hs-k-setup-title'), starts().length];
        const back = button('Use the oMLX app'); back.focus(); back.click(); await settle();
        const app = [card(), banner(), document.activeElement.textContent.trim()];
        button('Let Capiz set up its own instead').click(); await settle();
        button('Set up oMLX on this Mac').click();
        await until(() => card().startsWith('Downloading'), 'the download');
        await settle();
        const job = [starts(), banner(), mayAsk()];
        // The app can still be opened meanwhile, and nobody is offered what is on its way.
        button('Use the oMLX app').click(); await settle();
        const meanwhile = [card(), banner(), Boolean(button('Let Capiz set up its own instead'))];
        setup.done(); await until(() => !banner(), 'it is through'); await settle();
        return { first, offer, app, job, meanwhile, after: [card(), banner(), word(), mayAsk()] };`);
      assert.deepEqual(seen.first, [title, 'Let Capiz set up its own instead', label], scene);
      assert.deepEqual(seen.offer, ['One-click engine setup', '', true, true, 0], 'the link shows what it would load, and loads nothing');
      assert.deepEqual(seen.app, ['', title, label]);
      assert.deepEqual(seen.job, [[{ goal: 'chat', model: 'gemma-4-E4B-it-oQ4e-mtp' }], '', false]);
      assert.deepEqual(seen.meanwhile, ['', title, false]);
      assert.deepEqual(seen.after, ['', '', 'Ready', true]);
    }
    assert.equal(await look('omlx-off', "return Boolean(button('Let Capiz set up its own instead'));"), false, 'without a set-up there is no such link');
    assert.equal(await look('app-off', "setup.tell({ ...demo.scene.world.setup, mac: { ...demo.scene.world.setup.mac, problem: 'system' } }); await settle(); return Boolean(button('Let Capiz set up its own instead'));"), false, 'where it can\'t run it is not offered');
  });

  test('Capiz gets its own meanwhile: an app that works stays as it is, and one that is off leaves the place to the job', async () => {
    assert.deepEqual(await look('app-gets-own', 'return [card(), banner(), word(), mayAsk()];'), ['', '', 'Ready', true]);
    const seen = await look('app-off-gets-own', "const first = [card(), banner(), mayAsk()]; await HSNative.call('setup.cancel'); await settle(); return [first, card(), banner(), Boolean(button('Let Capiz set up its own instead'))];");
    assert.deepEqual(seen, [['Downloading Gemma 4 E4B', '', false], '', 'oMLX is not running', true]);
  });

  test('while it loads the model of the chat that is said, and while it loads another one a question can go out', async () => {
    assert.deepEqual(await look('omlx-loading', 'return [banner(), word(), mayAsk()];'), ['Loading the model', 'Loading the model', false]);
    assert.deepEqual(await look('omlx-loading-other', "return [banner(), word(), mayAsk(), $('.hs-lc-lines').innerText];"), ['', 'Ready', true, '']);
  });
});

test('names, contrast and sizes hold in the new pictures too', { skip }, async () => {
  const scenes = ['setup', 'setup,light', 'setup-old,light', 'setup-empty', 'setup-other', 'setup-running', 'setup-waiting', 'setup-waiting,light', 'app-off', 'app-key,light', 'own-off', 'own-off,light', 'omlx-loading,light', 'own-error-memory', 'window-waiting,light', 'window-own-off', 'setup-start-failed', 'setup-no-space,light', 'app-off-gets-own', 'app-off-gets-own,light'];
  // The rows under a question and an answer appear on pointing; here they are looked at as they are then.
  const all = "const style = document.createElement('style'); style.textContent = 'html.hs-studio .hs-lc-under > .hs-k-btn, html.hs-studio .hs-lc-acts > .hs-lc-act { opacity: 1 !important; transition: none !important; }'; document.head.append(style);";
  const wrong = await Promise.all(scenes.map((scene) => look(scene, `${AUDIT}\n${all} await settle(); return JSON.parse(await audit()).wrong;`, scene.startsWith('window') ? { width: 460, height: 640 } : {})));
  assert.deepEqual(Object.fromEntries(scenes.map((scene, i) => [scene, wrong[i]])), Object.fromEntries(scenes.map((scene) => [scene, []])));
});
