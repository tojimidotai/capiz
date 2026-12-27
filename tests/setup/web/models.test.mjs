// The page Models (Capiz/Web/studio/pages/models): what is on this Mac, and who uses what. The real page with the real kit runs in an
// offscreen WebKit view on the bare page of the Chat demo (tests/chat/web/tool.mjs); models-host.js stands in for the app and for Hermes.
// The states are the examples that the Swift side is tested with too.
// zsh tests/code/kit/js-run.sh tests/setup/web/models.test.mjs
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import strings from '../../../Capiz/Web/studio/pages/models/strings.mjs';
import { build, play, skip } from '../../chat/web/tool.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const STATES = JSON.parse(read('../contract/states.json'));
const HOST = `const STATES = ${JSON.stringify(STATES)};\nconst audit = async () => { ${read('../../chat/web/demo/audit.js')} };\n${read('./models-host.js')}`;
const E4B = 'gemma-4-E4B-it-oQ4e-mtp', E2B = 'gemma-4-E2B-it-oQ4e-mtp';

async function look(script, { light = false, ...size } = {}) {
  const { result, noise } = await play(`start,bare${light ? ',light' : ''}`, `${HOST}\n${script}`, { width: 992, height: 768, ...size });
  assert.equal(noise.split('\n').filter((line) => line && !line.startsWith('csp: img-src')).join('\n'), '');
  return result;
}

test('texts: every one is used, and none promises an online model', () => {
  const source = ['index', 'add-engine'].map((name) => read(`../../../Capiz/Web/studio/pages/models/${name}.mjs`)).join('\n');
  for (const key of Object.keys(strings)) assert.ok(key.startsWith('how_') ? /`how_\$\{kind\}`/.test(source) && source.includes(`['${key.slice(4)}'`) : source.includes(`'${key}'`), key);
  assert.doesNotMatch(Object.values(strings).join(' '), /online|provider|cloud/i);
});

if (!skip) await build();

describe('the page Models', { skip, concurrency: 2 }, () => {
  test('every state of the app, with and without Hermes: the same page, and nothing about Hermes when it is not there', async () => {
    const got = await look(`
      const out = {};
      for (const name of Object.keys(STATES)) for (const there of [false, true]) {
        const handle = await open(STATES[name], there ? AGENTS : null);
        const own = STATES[name].models.filter((model) => model.here).map((model) => model.id);
        (out[name] ??= []).push({ card: card(), rows: rows(), own, engine: row('engine')?.[0] ?? '', broken: root.textContent.match(/undefined|null|NaN|\\{\\w+\\}|studio\\./)?.[0] ?? '', wide: $('.hs-models').scrollWidth > innerWidth, hermes: /Hermes/.test([...$$('h2'), ...$$('.hs-k-row')].filter(seen).map(text).join()), add: $$('.hs-models-head button').filter(seen).map(text), heads: $$('.hs-models-part > h2, .hs-models-head h2').filter(seen).map(text) });
        handle.unmount();
      }
      return out;`);
    const agents = ['use:agent:default', 'use:agent:desk', 'use:agent:new'];
    for (const [name, [without, there]] of Object.entries(got)) {
      assert.deepEqual([without.broken, there.broken, without.wide, there.wide, without.hermes], ['', '', false, false, false], name);
      assert.deepEqual([there.card, there.engine], [without.card, without.engine], name);
      assert.deepEqual(there.rows.filter((id) => id !== 'hermes' && !agents.includes(id)), without.rows, name);
      assert.deepEqual(there.rows.filter((id) => id === 'hermes' || agents.includes(id)), ['hermes', ...agents], name);
      assert.deepEqual(without.rows.slice(-2), ['use:chat', 'use:code'], name);
      assert.deepEqual(there.rows.slice(-4), ['hermes', ...agents], `${name}: Hermes has a part of its own, the last one`);
      assert.deepEqual([without.heads, there.heads, without.add], [['Inference engine', 'Who uses what'], ['Inference engine', 'Who uses what', 'Hermes'], ['Add engine']], name);
      // Each model that is here has its row once.
      assert.deepEqual(without.rows.filter((id) => STATES[name].models.some((model) => model.id === id)), without.own, name);
      // A job, or no engine at all: the card. Otherwise the engine has its row.
      const { job, use, engine, other } = STATES[name];
      assert.equal(Boolean(without.card), Boolean(job) || use === 'none' || (use === 'own' && !engine.broken && !without.own.length), `${name}: ${without.card}`);
      assert.equal(without.engine, use === 'other' ? other.name : use === 'app' ? 'oMLX app' : engine.version ? 'oMLX is installed' : '', name);
    }
  });

  test('Capiz’s own copy: running, needed later, stopped for good, and a newer one', async () => {
    const got = await look(`
      const out = {};
      await open(STATES.ready); out.ready = [row('engine'), row('${E4B}'), row('disk'), row('use:chat')];
      const idle = structuredClone(STATES.ready); idle.engine.running = false; app.push(idle); await drawn(); out.idle = row('engine')[1];
      await open(STATES['newer-engine']); out.newer = row('engine'); await press('engine', 'Update'); out.update = app.calls;
      await open(STATES.broken); out.broken = row('engine');
      app.then = { 'setup.engine.start': () => { app.state = STATES.ready; } }; await press('engine', 'Start again'); out.again = [app.calls, row('engine')[1], toasts.splice(0)];
      await open(STATES.broken); app.then = {}; app.refuse = 'start_failed'; await press('engine', 'Start again'); out.stays = [row('engine')[2], toasts.splice(0)]; app.refuse = '';
      await open(STATES.broken); await press('engine', 'Install it again'); out.install = app.calls;
      return out;`);
    assert.deepEqual(got.ready, [['oMLX is installed', 'Answers in Chat and Code. Version 0.8.9, Capiz’s own copy. Running. It ends when you quit Capiz.', 'More for oMLX'],
      ['Gemma 4 E4B', 'For everyday questions, can look at pictures. 5.6 GB. Used by Chat and Code', 'More for Gemma 4 E4B'],
      ['Models use 5.6 GB', '206 GB free', 'Download more models'], ['Chat', 'New chats', 'Gemma 4 E4B', 'On this Mac', 'Change']]);
    assert.equal(got.idle, 'Answers in Chat and Code. Version 0.8.9, Capiz’s own copy. Starts when it is needed.');
    assert.match(got.newer[1], /^Answers in Chat and Code\. Version [\d.]+, Capiz’s own copy\. (Running\. It ends when you quit Capiz|Starts when it is needed)\. Version [\d.]+ is ready, \d.*B\.$/);
    assert.deepEqual([got.newer[2], got.update], ['Update,More for oMLX', [['setup.engine.update']]]);
    assert.deepEqual(got.broken, ['oMLX is installed', 'Version 0.8.9, Capiz’s own copy. It stopped several times, or its files were changed.', 'Start again,Install it again,More for oMLX']);
    assert.deepEqual(got.again, [[['setup.engine.start']], 'Answers in Chat and Code. Version 0.8.9, Capiz’s own copy. Running. It ends when you quit Capiz.', []]);
    assert.deepEqual(got.stays, ['Start again,Install it again,More for oMLX', ['oMLX did not start']], 'whoever tries in vain hears it');
    assert.deepEqual(got.install, [['setup.engine.update']]);
  });

  test('a macOS that no engine can be got for: one that is here still works, gets models and can go; the same version for a new macOS is named as that', async () => {
    const got = await look(`
      const out = {}; const old = (name) => { const state = structuredClone(STATES[name]); Object.assign(state.mac, { problem: 'system', system: '14.6' }); return state; };
      const titles = () => app.menus.at(-1).map((item) => item.title);
      await open(old('ready')); out.ready = [card(), row('engine'), row('${E4B}')[2], row('disk')[2]]; await press('engine', 'More for oMLX', 'remove'); out.remove = [titles(), app.calls.splice(0)];
      await press('engine', 'More for oMLX', 'again'); out.again = app.calls.splice(0);
      await press('disk', 'Download more models', '${E2B}'); out.get = app.calls.at(-1);
      await open(old('broken')); out.broken = [card(), row('engine')[2]];
      await open(old('newer-engine')); out.newer = row('engine').slice(1);
      await open(old('nothing')); out.nothing = [card(), row('engine')];
      const same = structuredClone(STATES['newer-engine']); same.engine.offered = same.engine.version; await open(same); out.same = row('engine').slice(1);
      return out;`);
    assert.deepEqual(got.ready, ['', ['oMLX is installed', 'Answers in Chat and Code. Version 0.8.9, Capiz’s own copy. Running. It ends when you quit Capiz.', 'More for oMLX'], 'More for Gemma 4 E4B', 'Download more models']);
    assert.deepEqual(got.remove, [['Start again', 'Remove oMLX from Capiz…'], [['setup.engine.remove']]]);
    assert.deepEqual(got.again, [['setup.engine.start']], 'one that hangs still counts as running');
    assert.deepEqual(got.get, ['setup.model.get', { model: E2B }]);
    assert.deepEqual(got.broken, ['', 'Start again,More for oMLX']);
    assert.deepEqual([/ready/.test(got.newer[0]), got.newer[1]], [false, 'More for oMLX'], 'no version that can’t be had');
    assert.deepEqual([/need macOS/.test(got.nothing[0]), got.nothing[1]], [true, null]);
    assert.match(got.same[0], /A version for your macOS is ready, \d.*B\.$/);
    assert.equal(got.same[1], 'Update,More for oMLX');
  });

  test('what a download left behind is shown with its size and can go, but not under the job that goes on with it', async () => {
    const got = await look(`
      const out = {}; const half = (name) => { const state = structuredClone(STATES[name]); state.models.find((model) => model.id === '${E2B}').got = 1200000000; return state; };
      await open(half('ready')); out.row = [rows(), row('left:${E2B}')];
      await press('left:${E2B}', 'More for Gemma 4 E2B', 'remove'); out.remove = [app.menus.at(-1)[0], app.calls];
      const next = structuredClone(STATES.ready); app.push(next); await drawn(); out.gone = rows();
      await open(half('model')); out.job = rows().filter((id) => id.startsWith('left:'));
      return out;`);
    assert.deepEqual(got.row, [['engine', E4B, `left:${E2B}`, 'disk', 'use:chat', 'use:code'], ['Gemma 4 E2B', 'An unfinished download, 1.2 GB', 'More for Gemma 4 E2B']]);
    assert.deepEqual([got.remove[0].title, got.remove[0].subtitle, got.remove[1]], ['Remove…', 'Frees 1.2 GB', [['setup.model.remove', { model: E2B }]]]);
    assert.ok(!got.gone.includes(`left:${E2B}`));
    assert.deepEqual(got.job, [`left:${E2B}`], 'the model of the job is in its card, the other one is left over');
  });

  test('a job for Capiz’s own beside the app: its card has Stop, Continue and Cancel, and nothing offers the same again', async () => {
    const got = await look(`
      const out = {}; const at = (name) => ({ ...structuredClone(STATES['app-gets-own']), job: { ...STATES['app-gets-own'].job, ...name } }); const buttons = () => $$('.hs-k-setup button').filter(seen).map((el) => el.textContent.trim());
      await open(at({})); out.running = [card(), buttons(), row('engine')]; await press('engine', 'More for oMLX app'); out.menu = app.menus.at(-1).map((item) => item.title);
      app.push(at({ state: 'waiting', error: 'offline' })); await drawn(); out.waiting = buttons();
      app.push(at({ state: 'failed', error: 'bad_file' })); await drawn(); out.failed = buttons();
      app.push(at({ state: 'stopped' })); await drawn(); out.stopped = buttons();
      const back = structuredClone(STATES.app); app.push(back); await drawn(); out.back = [card(), rows()[0]];
      return out;`);
    assert.deepEqual(got.running, ['Downloading Gemma 4 E4B', ['Stop'], ['oMLX app', 'Answers in Chat and Code. Your models are in the oMLX app.', 'Open oMLX,More for oMLX app']]);
    assert.deepEqual(got.menu, ['Remove oMLX from Capiz…'].map((title) => title + ' — Capiz is still busy with a download'));
    assert.deepEqual([got.waiting, got.failed, got.stopped], [['Try now', 'Stop'], ['Try again', 'Cancel the set-up'], ['Continue', 'Cancel the set-up']]);
    assert.deepEqual(got.back, ['', 'engine'], 'given up: the app, and no offer that nobody asked for');
  });

  test('menus: another model, one that is too big says why, remove, and who answers', async () => {
    const got = await look(`
      const out = {}; const last = () => app.menus.at(-1).map((item) => item.separator ? '-' : [item.title, item.enabled !== false]);
      await open(STATES.ready); await press('disk', 'Download more models', '${E2B}'); out.get = [last(), app.menus.at(-1), app.calls];
      await open(STATES.ready); await press('${E4B}', 'More for Gemma 4 E4B', 'remove'); out.remove = [app.menus.at(-1), app.calls];
      await open(STATES.ready); await press('engine', 'More for oMLX', 'remove'); out.engine = [last(), app.calls];
      await open(STATES['ready-another']); await press('engine', 'More for oMLX'); out.busy = [last(), $('.hs-k-row[data-id="disk"] button').disabled, app.calls];
      await open(STATES['own-and-app']); await press('engine', 'More for oMLX', 'app'); out.toApp = [last().map(([title]) => title), app.calls];
      await open(STATES.ready); app.refuse = 'model_in_use'; await press('${E4B}', 'More for Gemma 4 E4B', 'remove'); out.refused = toasts.splice(0); app.refuse = '';
      return out;`);
    const [menu, raw, sent] = got.get;
    assert.equal(menu[0][0], 'Most downloaded that fit 16 GB of memory');
    assert.ok(!menu.some(([title]) => title.startsWith('Gemma 4 E4B')), 'what is here is not offered');
    assert.ok(menu.some(([title, on]) => /^Gemma 4 E2B, \d.*GB$/.test(title) && on));
    assert.deepEqual(raw.slice(1).filter((item) => item.enabled === false), [], 'what is too big is not in the first list');
    assert.deepEqual(menu.slice(-2), ['-', ['Show all 4 models', true]]);
    assert.deepEqual(sent, [['setup.model.get', { model: E2B }]]);
    assert.equal(got.remove[0][0].subtitle, 'Frees 5.6 GB');
    assert.deepEqual(got.remove[1], [['setup.model.remove', { model: E4B }]]);
    assert.deepEqual(got.engine, [[['Start again', true], ['Remove oMLX from Capiz…', true]], [['setup.engine.remove']]]);
    assert.deepEqual(got.busy, [[['Start again — Capiz is still busy with a download', false], ['Remove oMLX from Capiz… — Capiz is still busy with a download', false]], true, []], 'nothing is taken away under a download');
    assert.deepEqual(got.toApp, [['Start again', 'Use my oMLX app', 'Remove oMLX from Capiz…'], [['setup.use', { engine: 'app' }]]]);
    assert.equal(got.refused.length, 1);
    assert.doesNotMatch(got.refused[0], /model_in_use|undefined/);
  });

  test('"Download more models" is the list of "Select model" without what is here; an app that gives no numbers breaks nothing', async () => {
    const got = await look(`
      const out = {}; const all = (n) => app.menus.at(n).map((item) => item.separator ? '-' : [item.title, item.subtitle ?? '', item.enabled !== false]);
      const state = structuredClone(STATES.ready); state.mac.memory = 32; for (const model of state.models) { model.fits = model.id.startsWith('Qwen') ? 'no' : 'yes'; model.best = model.id.includes('26B'); model.popular = state.models.length - state.models.indexOf(model); }
      await open(state); await press('disk', 'Download more models', ':all'); out.menus = [all(0), all(1)]; out.calls = app.calls;
      const old = structuredClone(STATES.ready); for (const model of old.models) delete model.popular; await open(old); await press('disk', 'Download more models'); out.old = [rows(), all(-1).length];
      const none = structuredClone(STATES.ready); for (const model of none.models) if (!model.here) model.fits = 'no'; await open(none); await press('disk', 'Download more models'); out.none = all(-1);
      return out;`);
    const [first, second] = got.menus;
    assert.deepEqual(first, [['Most downloaded that fit 32 GB of memory', '', false], ['Gemma 4 26B, 17 GB', 'Recommended. Good answers, also for code. Fits', true], ['Gemma 4 12B, 8.1 GB', 'Better answers. Fits', true],
      ['Gemma 4 E2B, 3.9 GB', 'For simple questions. Fits', true], '-', ['Show all 4 models', '', true]]);
    assert.deepEqual([second.length, second.at(-1)], [5, ['Qwen3.6 35B, 22 GB', 'Strong with code. Too big: needs 36 GB of memory', false]]);
    assert.deepEqual(got.calls, [], 'looking loads nothing');
    assert.deepEqual(got.old, [['engine', E4B, 'disk', 'use:chat', 'use:code'], 5]);
    assert.equal(got.none[0][0], 'For a Mac with 16 GB of memory');
    assert.ok(got.none.length > 1 && got.none.slice(1).every(([, line, on]) => !on && /Too big/.test(line)), 'nothing more fits: all of them, with the reason');
  });

  test('"Download more models": a model whose maker has rules is loaded only after a yes below the rules', async () => {
    const got = await look(`
      const out = {}; const sheet = () => document.querySelector('.hs-k-sheet');
      const tap = async (label) => { [...sheet().querySelectorAll('button')].find((el) => el.textContent.trim() === label).click(); await drawn(400); };
      const state = structuredClone(STATES['maker-rules']); Object.assign(state, { use: 'own', used: 5618390000, omp: true, uses: { chat: '${E4B}', code: '${E4B}' } });
      state.engine.version = state.engine.offered; state.models.find((model) => model.id === '${E4B}').here = true;
      await open(state); const id = state.models.find((model) => model.rules).id;
      await press('disk', 'Download more models', id); out.line = app.menus[0].find((item) => item.id === id).subtitle; out.asked = [sheet().textContent, app.calls.length];
      await tap('Read the rules'); out.link = app.calls.splice(0); await tap('Cancel'); out.no = [app.calls.length, Boolean(sheet())];
      await press('disk', 'Download more models', id); await tap('Download model'); out.yes = app.calls.splice(0);
      return out;`);
    const { id, rules } = STATES['maker-rules'].models.find((model) => model.rules);
    assert.equal(got.line, 'Quick, also for code. Its maker has rules for its use. Fits');
    assert.match(got.asked[0], /^Download Inkling 2 Mini\?By downloading Inkling 2 Mini you accept the rules that Thinking Machines has for its use\.Read the rules/);
    assert.deepEqual([got.asked[1], got.no], [0, [0, false]]);
    assert.deepEqual(got.link, [['shell.openExternal', { url: rules }]]);
    assert.deepEqual(got.yes, [['setup.model.get', { model: id }]]);
  });

  test('who uses what: Chat and Code change here, an agent on the page Team; its new model shows without a restart', async () => {
    const got = await look(`
      const out = {};
      const two = structuredClone(STATES.ready); two.models.find((model) => model.id === '${E2B}').here = true;
      await open(two, AGENTS);
      app.then = { 'chat.prefs.set': ({ model }) => { app.state.uses.chat = model; } };
      await press('use:chat', 'Change', '${E2B}'); out.chat = [app.menus.at(-1).map((item) => [item.id ?? '-', /^✓ /.test(item.title)]), app.calls, row('use:chat').slice(2, 4), row('use:code')[2], row('${E2B}')[1], row('${E4B}')[1]];
      app.calls = []; await press('use:code', 'Change', '${E2B}'); out.code = app.calls;
      out.agents = ['default', 'desk', 'new'].map((id) => row('use:agent:' + id));
      await press('use:agent:desk', 'Change'); await press('hermes', 'Open'); out.went = went.splice(0);
      out.names = $$('.hs-models-uses button').map((el) => el.getAttribute('aria-label')).filter((name) => /^Change/.test(name));
      // Hermes goes away and comes back while the page is open.
      hermes.profiles = null; for (const fn of hermes.listeners) fn('down'); await drawn(40); out.gone = rows();
      hermes.profiles = [{ name: 'default', model: 'gpt-5', provider: 'openai' }]; for (const fn of hermes.listeners) fn('ready'); await drawn(40); out.back = rows().length - out.gone.length;
      const asked = hermes.asked; dispatchEvent(new CustomEvent('hs:models-changed')); await drawn(40); out.news = hermes.asked - asked;
      return out;`);
    const [menu, sent, chat, code, e2b, e4b] = got.chat;
    assert.deepEqual(menu.filter(([, on]) => on), [[E4B, true]]);
    assert.deepEqual(menu.map(([id]) => id).slice(-2), ['-', ':more']);
    assert.deepEqual(sent, [['chat.prefs.set', { model: E2B }]]);
    assert.deepEqual([chat, code], [['Gemma 4 E2B', 'On this Mac'], 'Gemma 4 E4B']);
    assert.match(e2b, /Used by Chat$/);
    assert.match(e4b, /Used by Code$/);
    assert.deepEqual(got.code, [['code.prefs.set', { model: E2B }]]);
    assert.deepEqual(got.agents, [['Bumble', 'Agent of Hermes', 'Sonnet 4.5', 'Anthropic', 'Change'], ['desk', 'Agent of Hermes', 'Qwen3 8B Q4', 'On this Mac, by Hermes', 'Change'], ['new', 'Agent of Hermes', 'None yet', 'Change']]);
    assert.deepEqual(got.went, [['agents', { tab: 'model', params: { select: 'desk' } }], ['local-models']]);
    assert.deepEqual(got.names, ['Chat', 'Code', 'Bumble', 'desk', 'new'].map((name) => `Change the model of ${name}`));
    assert.ok(!got.gone.some((id) => id.startsWith('use:agent') || id === 'hermes'));
    assert.deepEqual([got.back, got.news], [2, 1]);
  });

  test('the oMLX app: its models are not guessed; Capiz’s own is offered only to whoever asks, or chosen when it is there', async () => {
    const got = await look(`
      const out = {}; const titles = () => app.menus.at(-1).map((item) => item.title);
      const mine = structuredClone(STATES.app); mine.uses = { chat: 'Qwen3-8B-4bit', code: '' };
      await open(mine); out.start = [card(), rows(), row('engine'), row('use:chat'), row('use:code'), $('.hs-models-uses').textContent.includes('you choose the model in Chat and in Code')];
      await press('engine', 'Open oMLX'); out.opened = app.calls.splice(0);
      await press('engine', 'More for oMLX app', 'offer'); await drawn(); out.offer = [titles(), card(), document.activeElement.className, app.calls];
      const both = structuredClone(STATES['own-and-app']); both.use = 'app';
      const empty = structuredClone(both); for (const model of empty.models) model.here = false; await open(empty); await press('engine', 'More for oMLX app'); out.empty = titles();
      await open(both); await press('engine', 'More for oMLX app', 'own'); out.own = [titles(), card(), app.calls];
      const none = structuredClone(mine); none.uses.chat = ''; await open(none); out.none = row('use:chat');
      const old = structuredClone(STATES.app); old.mac.problem = 'system'; await open(old); out.old = row('engine')[2];
      return out;`);
    assert.deepEqual(got.none, ['Chat', 'New chats', 'Automatic', 'The model that is loaded in your oMLX app', ''], 'nobody has to pick one for Chat');
    assert.deepEqual(got.start, ['', ['engine', 'use:chat', 'use:code'], ['oMLX app', 'Answers in Chat and Code. Your models are in the oMLX app.', 'Open oMLX,More for oMLX app'],
      ['Chat', 'New chats', 'Qwen3 8B 4bit', 'In your oMLX app', ''], ['Code', 'New sessions', 'Not chosen yet', ''], true]);
    assert.deepEqual(got.opened, [['chat.omlx.open']]);
    assert.deepEqual(got.offer.slice(0, 2), [['Let Capiz set up its own instead'], 'One-click engine setup']);
    assert.match(got.offer[2], /hs-k-setup-title/);
    assert.deepEqual(got.offer[3], [], 'looking at the offer loads nothing');
    assert.deepEqual(got.empty, ['Let Capiz set up its own instead', 'Remove oMLX from Capiz…'], 'an engine without a model can’t be chosen yet');
    assert.deepEqual(got.own, [['Use Capiz’s own', 'Remove oMLX from Capiz…'], '', [['setup.use', { engine: 'own' }]]]);
    assert.equal(got.old, 'Open oMLX', 'a Mac that is too old gets no offer');
  });

  test('another engine: its name, what it can’t do, what is the matter with it, and the ways to the others', async () => {
    const got = await look(`
      const out = {}; const titles = () => app.menus.at(-1).map((item) => item.title); const name = (state) => STATES[state].other.name;
      for (const state of Object.keys(STATES).filter((state) => STATES[state].use === 'other')) { await open(STATES[state]); await press('engine', 'More for ' + name(state)); out[state] = [card(), row('engine').slice(1), titles(), app.calls.length]; }
      await open(STATES['other-ollama']); out.uses = [row('use:chat').slice(2), row('use:code').slice(2), $('.hs-models-uses .hs-k-group-footer').textContent];
      await open(STATES['other-plain']); out.unchosen = [row('use:chat').slice(2), row('use:code').slice(2)];
      await open(STATES['other-llamacpp']); out.file = row('use:chat')[2];
      for (const [label, state, choice] of [['toApp', 'other-ollama', 'app'], ['toOwn', 'other-llamacpp', 'own'], ['forget', 'other-ollama', 'forget'], ['toOther', 'other-not-used', 'other']]) {
        await open(STATES[state]); app.menus = []; const more = [...$('.hs-k-row[data-id="engine"]').querySelectorAll('button')].at(-1).getAttribute('aria-label'); await press('engine', more, choice); out[label] = [titles(), app.calls]; }
      await open(STATES['other-ollama']); await press('engine', 'More for Ollama', 'offer'); await drawn(); out.offer = [card(), $('.hs-k-setup-quiet').textContent.includes('Ollama stays as it is.'), document.activeElement.className, app.calls];
      const none = structuredClone(STATES.nothing); none.other = STATES['other-not-used'].other; await open(none); out.known = [card(), row('engine')]; await press('engine', 'Use Ollama').catch(() => {}); $('.hs-k-row[data-id="engine"] button').click(); await drawn(40); out.knownUsed = app.calls;
      return out;`);
    const lines = Object.fromEntries(Object.keys(STATES).filter((name) => STATES[name].use === 'other').map((name) => [name, got[name][1]]));
    const good = 'Answers in Chat and Code, without web search.';
    assert.deepEqual(lines, {
      'other-lmstudio': [good, 'More for LM Studio'], 'other-ollama': [good, 'More for Ollama'], 'other-llamacpp': [good, 'More for llama.cpp'], 'other-plain': [good, 'More for Jan'], 'other-gets-own': [good, 'More for Ollama'],
      'other-off': ['Ollama does not answer. Open it and start its server, then look again.', 'Look again,More for Ollama'],
      'other-changed': ['Another program is at its place now, or it was started again. Choose it once more.', 'Use it again,More for python3.12'],
      'other-needs-key': ['It asks for a key. Capiz can’t give it one yet.', 'Look again,More for LM Studio'],
      'other-too-small': ['Answers in Chat, without web search. For Code its model can read too little at once (4,096 tokens). Give it more in Ollama, for example 32,768.', 'Look again,More for Ollama'],
    });
    for (const name of Object.keys(lines)) assert.deepEqual([got[name][0], got[name][3]], [name === 'other-gets-own' ? 'Downloading Gemma 4 E4B' : '', 0], name);
    assert.deepEqual(got['other-lmstudio'][2], ['Look again', 'Let Capiz set up its own instead', 'Forget LM Studio']);
    assert.deepEqual(got['other-ollama'][2], ['Look again', 'Use my oMLX app', 'Let Capiz set up its own instead', 'Forget Ollama']);
    assert.deepEqual(got['other-llamacpp'][2], ['Look again', 'Use my oMLX app', 'Use Capiz’s own', 'Forget llama.cpp', 'Remove oMLX from Capiz…']);
    assert.deepEqual(got['other-off'][2], ['Use my oMLX app', 'Let Capiz set up its own instead', 'Forget Ollama'], 'Look again has a button');
    assert.deepEqual(got.uses, [['llama3.2:3b', 'In Ollama', ''], ['llama3.2:3b', 'In Ollama', ''], 'With Ollama you choose the model in Chat and in Code.']);
    assert.deepEqual(got.unchosen, [['Automatic', 'The model that is loaded in Jan', ''], ['Not chosen yet', '']]);
    assert.equal(got.file, 'gemma-4-12B-it-Q4_K_M', 'the file of llama.cpp without its folder');
    assert.deepEqual([got.toApp[1], got.toOwn[1], got.forget[1], got.toOther], [[['setup.use', { engine: 'app' }]], [['setup.use', { engine: 'own' }]], [['setup.other.forget']],
      [['Let Capiz set up its own instead', 'Use Ollama', 'Forget Ollama'], [['setup.other.use', { port: 11434 }]]]]);
    assert.deepEqual(got.offer.slice(0, 2), ['One-click engine setup', true]);
    assert.match(got.offer[2], /hs-k-setup-title/);
    assert.deepEqual(got.offer[3], [], 'looking at the offer changes nothing');
    assert.deepEqual([got.known, got.knownUsed], [['One-click engine setup', ['Ollama', 'Capiz knows it, but does not use it.', 'Use,More for Ollama']], [['setup.other.use', { port: 11434 }]]], 'without any engine the known one still has its way back');
  });

  test('Look again and Use it again: one click is one command, and whoever tries in vain hears it', async () => {
    const got = await look(`
      const out = {};
      await open(STATES['other-off']); await press('engine', 'Look again'); await drawn(40); out.stays = [app.calls.splice(0), toasts.splice(0)];
      app.then = { 'setup.other.look': () => { app.state = STATES['other-ollama']; } }; await press('engine', 'Look again'); await drawn(40); out.back = [row('engine')[1], toasts.splice(0)];
      app.then = {}; await open(STATES['other-changed']); await press('engine', 'Use it again'); out.no = [app.calls.splice(0), toasts.splice(0)];
      app.calls = []; app.refuse = 'not_now'; await press('engine', 'Use it again'); await drawn(60); out.gone = [toasts.splice(0), inSheet().said, app.calls.splice(0)]; app.refuse = '';
      app.found = [{ port: 8081, name: 'python3.12', kind: 'plain', context: 32768 }]; await pressIn('Look again'); out.found = [app.calls.splice(0), inSheet().found]; await pressIn('Close', 200);
      app.refuse = 'in_use'; await press('engine', 'Use it again'); out.busy = toasts.splice(0); app.refuse = '';
      app.then = { 'setup.other.use': () => { app.state = structuredClone(STATES['other-changed']); delete app.state.other.problem; } }; await press('engine', 'Use it again'); out.yes = [row('engine')[1], toasts.splice(0)]; app.then = {};
      return out;`);
    assert.deepEqual(got.stays, [[['setup.other.look']], ['Ollama does not answer. Open it and start its server, then look again.']]);
    assert.deepEqual(got.back, ['Answers in Chat and Code, without web search.', ['Ollama is running']]);
    assert.deepEqual(got.no, [[['setup.other.use', { port: 8081 }]], []], '"No" in the window of the app is no error');
    // The click was for "Use", so nothing looks by itself: that takes a click of its own.
    assert.deepEqual(got.gone, [[], 'python3.12 can’t be used right now. Open it and start its server, then look again.', [['setup.other.use', { port: 8081 }]]], 'one that is closed: the way on, instead of a line that goes away');
    assert.deepEqual(got.found, [[['setup.other.look', { port: 8081 }]], [['python3.12', 'Port 8081', 'Use']]], 'at its own port, which is not one of the usual ones');
    assert.match(got.busy[0], /^Chat or Code is still working/);
    assert.deepEqual(got.yes, ['Answers in Chat and Code, without web search.', ['Chat and Code use python3.12 now']]);
  });

  test('"Add engine": the button is there in every state, the sheet looks at once, shows what was found and why one can’t be used', async () => {
    const got = await look(`
      const out = {}; const FOUND = ${JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(read('../contract/other.json')).look).map(([name, { found }]) => [name, found])))};
      app.slow = 60; await open(STATES.nothing); app.found = FOUND.three; $('.hs-models-head button').click(); await drawn(10); out.looking = [text(dialog().querySelector('.hs-models-said')), Boolean(dialog().querySelector('.hs-k-spinner'))]; await drawn(120); out.after = inSheet(); app.slow = 0;
      out.focus = document.activeElement.getAttribute('aria-label'); out.title = [dialog().querySelector('h2').textContent, dialog().textContent.includes('Capiz only talks to programs on this Mac.'), dialog().querySelector('code')?.textContent ?? null]; await pressIn('Close', 200);
      for (const name of Object.keys(FOUND)) { await open(STATES.app); await add(FOUND[name]); out[name] = inSheet(); out[name].calls = app.calls; await pressIn('Close', 200); }
      await open(STATES['other-lmstudio']); await add(FOUND.three); out.used = inSheet().found[0]; await pressIn('Close', 200);
      const again = structuredClone(STATES['other-lmstudio']); again.other.problem = 'changed'; await open(again); await add(FOUND.three); out.oncemore = inSheet().found[0]; await pressIn('Close', 200);
      await open(STATES.app); await add([]); app.found = FOUND.three; await pressIn('Look again'); out.second = [inSheet().found.length, app.calls]; await pressIn('Close', 200);
      await open(STATES.app); app.refuse = 'not_now'; await add([]); out.refused = inSheet().wrong; app.refuse = ''; await pressIn('Close', 200); out.closed = [Boolean(dialog()), document.activeElement.textContent];
      return out;`);
    assert.deepEqual(got.looking, ['Looking for engines on this Mac', true]);
    assert.deepEqual(got.after, { said: 'Found on this Mac: LM Studio, Ollama, llama.cpp', found: [['LM Studio', 'Port 1234', 'Use'], ['Ollama', 'Port 11434', 'Use'], ['llama.cpp', 'Port 8080', 'Use']], how: [], sizes: 0, wrong: [] });
    assert.deepEqual([got.focus, got.title], ['Use LM Studio', ['Add engine', true, null]], 'who has something to choose from starts there');
    assert.deepEqual([got.nothing.said, got.nothing.how, got.nothing.calls], ['Nothing found. Open the program and start its server, then look again.', ['LM Studio', 'Ollama', 'llama.cpp'], [['setup.other.look']]]);
    assert.deepEqual([got.plain.found, got.plain.sizes, got.plain.how.length], [[['Jan', 'Port 1337', 'Use']], 0, 3]);
    assert.equal(got['plain-asks-for-its-size'].sizes, 1);
    const why = (name) => { const { found: [[, line, button]], how } = got[name]; assert.equal(button, '', `${name}: nothing to press`); return [line, how.length]; };
    assert.deepEqual(['needs-key', 'not-an-engine', 'omlx', 'of-a-project', 'two-at-one-port'].map(why), [
      ['Port 1234. It asks for a key. Capiz can’t give it one yet.', 2], ['Port 3000. It does not answer like an inference engine.', 3], ['Port 8000. This is oMLX. Capiz uses the oMLX app or its own copy, not one from here.', 3],
      ['Port 5173. It belongs to one of your projects in Code, so Capiz leaves it alone.', 3], ['Port 11434. Two programs use its port. Quit the other one, then look again.', 2]]);
    assert.deepEqual([got.used, got.oncemore], [['LM Studio', 'Port 1234', 'In use'], ['LM Studio', 'Port 1234', 'Use']], 'one that was started again can be chosen once more');
    assert.deepEqual(got.second, [3, [['setup.other.look'], ['setup.other.look']]]);
    assert.deepEqual([got.refused, got.closed], [['That did not work. Try again.'], [false, 'Add engine']]);
  });

  test('"Add engine": Use, a port, and how much the model reads at once; nothing wrong is sent', async () => {
    const got = await look(`
      const out = {}; const OLLAMA = { port: 11434, name: 'Ollama', kind: 'ollama', context: 4096 }, PLAIN = { port: 8081, name: 'python3.12', kind: 'plain' };
      await open(STATES.app); await add([OLLAMA]); app.calls = []; await pressIn('Use Ollama'); out.no = [app.calls.splice(0), Boolean(dialog()), toasts.splice(0)];
      app.refuse = 'not_now'; await pressIn('Use Ollama'); out.gone = inSheet().wrong; app.refuse = ''; app.calls = [];
      app.then = { 'setup.other.use': ({ port }) => { app.state = structuredClone(STATES['other-ollama']); app.state.other.port = port; } };
      app.slow = 40; dialog().querySelector('.hs-k-row button').click(); [...dialog().querySelectorAll('button')].find((el) => el.textContent === 'Look again').click(); await drawn(260); app.slow = 0;
      out.yes = [app.calls.splice(0), Boolean(dialog()), toasts.splice(0), row('engine')[0]];
      app.then = {}; await open(STATES.app); await add([PLAIN, OLLAMA]); app.calls = []; out.size = [dialog().querySelector('.hs-models-size input').value, text(dialog().querySelector('.hs-models-size'))];
      for (const wrong of ['', '100', '4,095', '9999999', 'many', '-8192', '8e4']) { write('.hs-models-size input', wrong); await pressIn('Use python3.12', 20); } out.wrong = [app.calls.length, inSheet().wrong];
      write('.hs-models-size input', '32,768'); await pressIn('Use python3.12'); out.sent = app.calls.splice(0);
      for (const wrong of ['', '0', '65536', 'http://1.2.3.4', '-1', '12.5.7.8.9.9']) { write('.hs-models-port input', wrong); await pressIn('Look there', 20); } out.ports = [app.calls.length, inSheet().wrong];
      app.found = [PLAIN, OLLAMA, { port: 1337, name: 'Jan', kind: 'plain', context: 32768 }]; write('.hs-models-port input', '1337').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await drawn(60);
      out.port = [app.calls.splice(0), inSheet()]; write('.hs-models-port input', '4242'); await pressIn('Look there'); out.nobody = [inSheet().said, inSheet().found.length]; await pressIn('Close', 200);
      return out;`);
    assert.deepEqual(got.no, [[['setup.other.use', { port: 11434 }]], true, []], '"No" in the window of the app: nothing happened, and the sheet stays');
    assert.deepEqual(got.gone, ['Ollama is not there any more. Look again.']);
    assert.deepEqual(got.yes, [[['setup.other.use', { port: 11434 }]], false, ['Chat and Code use Ollama now'], 'Ollama'], 'a second click while it works sends nothing');
    assert.deepEqual(got.size, ['8,192', 'How many tokens can its model read at once?If you don’t know, leave 8,192. That is enough for Chat. Code needs at least 16,384.']);
    assert.deepEqual(got.wrong, [0, ['Enter a number from 4,096 to 4,194,304.']]);
    assert.deepEqual(got.sent, [['setup.other.use', { port: 8081, context: 32768 }]]);
    assert.deepEqual(got.ports, [0, ['Enter a number from 1 to 65535.']]);
    assert.deepEqual(got.port[0], [['setup.other.look', { port: 1337 }]]);
    assert.deepEqual([got.port[1].found.map(([name]) => name), got.port[1].wrong], [['Jan', 'python3.12', 'Ollama'], []], 'what was found before stays');
    assert.deepEqual(got.nobody, ['No program answers at port 4242.', 3]);
  });

  test('"Add engine": Enter in the number is its button, a typed number stays while the sheet looks again, and "Use" promises no more than it can', async () => {
    const got = await look(`
      const out = {}; const PLAIN = { port: 8081, name: 'python3.12', kind: 'plain' }; const size = '.hs-models-size input';
      const enter = async () => { dialog().querySelector(size).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await drawn(60); };
      await open(STATES.app); await add([PLAIN]); app.calls = []; write(size, '32,768'); await pressIn('Look again'); out.kept = dialog().querySelector(size).value; app.calls = [];
      await enter(); out.enter = app.calls.splice(0); write(size, '12'); await enter(); out.wrong = [app.calls.length, inSheet().wrong];
      app.then = { 'setup.other.use': () => { app.state = structuredClone(STATES['other-too-small']); app.state.other.port = 8081; } }; write(size, '4,096'); await enter(); out.small = [Boolean(dialog()), toasts.splice(0)];
      return out;`);
    assert.equal(got.kept, '32,768');
    assert.deepEqual([got.enter, got.wrong], [[['setup.other.use', { port: 8081, context: 32768 }]], [0, ['Enter a number from 4,096 to 4,194,304.']]]);
    assert.deepEqual(got.small, [false, ['Chat uses Ollama now. Code needs a model that reads more at once.']]);
  });

  test('a number that was typed can be changed: in the sheet, and with a button of its own when it is too small for Code', async () => {
    const got = await look(`
      const out = {}; const size = '.hs-models-size input'; const JAN = { port: 1337, name: 'Jan', kind: 'plain' };
      const mine = (context, problem) => { const state = structuredClone(STATES['other-plain']); state.other.context = context; if (problem) state.other.problem = problem; return state; };
      await open(mine(8192, 'too_small')); out.row = row('engine').slice(1); app.found = [JAN]; await press('engine', 'Change the number'); await drawn(60);
      out.sheet = [app.calls.splice(0), inSheet().found, dialog().querySelector(size).value, text(dialog().querySelector('.hs-models-size .hs-k-field-help'))];
      write(size, '32,768'); await pressIn('Change the number'); out.no = [app.calls.splice(0), Boolean(dialog()), dialog().querySelector(size).value];
      app.then = { 'setup.other.use': ({ context }) => { app.state = mine(context); } }; await pressIn('Change the number'); out.yes = [Boolean(dialog()), toasts.splice(0), row('engine').slice(1)]; app.then = {};
      await add([JAN]); out.later = dialog().querySelector(size).value; await pressIn('Close', 200);
      await add([{ ...JAN, context: 32768 }]); out.says = inSheet().sizes; await pressIn('Close', 200);
      const known = mine(undefined); known.use = 'none'; await open(known); await add([JAN]); app.calls = []; out.known = inSheet().sizes; await pressIn('Use Jan'); out.back = app.calls.splice(0); await pressIn('Close', 200);
      return out;`);
    assert.deepEqual(got.row, ['Answers in Chat, without web search. Code needs at least 16,384 tokens at once, and Jan is set to 8,192. If it can read more, change the number.', 'Change the number,More for Jan']);
    assert.deepEqual(got.sheet, [[['setup.other.look', { port: 1337 }]], [['Jan', 'Port 1337', 'In use']], '8,192', 'Code needs at least 16,384. Enter only as much as the program can really read.']);
    assert.deepEqual(got.no, [[['setup.other.use', { port: 1337, context: 32768 }]], true, '32,768'], '"No" in the window of the app: the sheet stays with what was typed');
    assert.deepEqual(got.yes, [false, ['Chat and Code use Jan now'], ['Answers in Chat and Code, without web search.', 'More for Jan']]);
    assert.deepEqual([got.later, got.says], ['32,768', 0], 'the number of now; a program that says it itself is not overruled');
    assert.deepEqual([got.known, got.back], [0, [['setup.other.use', { port: 1337 }]]], 'one that Capiz knows keeps its number, nobody types it twice');
  });

  test('Capiz’s own models are not under the engine that answers instead: they have a part of their own that says so', async () => {
    const got = await look(`
      const out = {}; const parts = () => [...$('.hs-models-part').querySelectorAll('.hs-k-group')].filter(seen).map((group) => [text(group.querySelector('.hs-k-group-title-text')), [...group.querySelectorAll('.hs-k-row')].map((el) => el.dataset.id), text(group.querySelector('.hs-k-group-footer'))]);
      for (const name of ['ready', 'other-llamacpp', 'other-ollama']) { await open(STATES[name]); out[name] = parts(); }
      const kept = structuredClone(STATES['own-and-app']); kept.use = 'app'; await open(kept); out.app = parts();
      const rest = structuredClone(STATES['other-ollama']); rest.models.find((model) => model.id === '${E2B}').got = 1200000000; await open(rest); out.rest = parts();
      app.push(STATES.ready); await drawn(); out.back = parts(); return out;`);
    const how = 'Chat and Code don’t use these models now. For that, choose “Use Capiz’s own” in the menu of the engine above.';
    assert.deepEqual(got.ready, [['', ['engine', E4B, 'disk'], '']]);
    assert.deepEqual(got.back, got.ready);
    assert.deepEqual(got['other-llamacpp'], [['', ['engine'], ''], ['For Capiz’s own oMLX', [E4B, 'disk'], how]]);
    assert.deepEqual(got.app, got['other-llamacpp']);
    assert.deepEqual(got['other-ollama'], [['', ['engine'], '']], 'nothing of its own is here: nothing to say');
    assert.deepEqual([got.rest[1][0], got.rest[1][1][0], got.rest[1][2]], ['For Capiz’s own oMLX', `left:${E2B}`, 'Chat and Code don’t use these models now.'], 'no advice that can’t be followed');
  });

  test('"Use another engine" on the card in Chat or Code opens the page with the sheet; the way back does not open it again', async () => {
    const got = await look(`
      const out = {}; app.found = [{ port: 11434, name: 'Ollama', kind: 'ollama' }];
      await open(null, null, { params: { add: true }, reason: 'nav' }); await drawn(60); out.silent = Boolean(dialog());
      await open(STATES.nothing, null, { params: { add: true }, reason: 'nav' }); await drawn(60); out.there = [inSheet()?.found, app.calls]; await pressIn('Close', 200); out.focus = text(document.activeElement);
      await open(STATES.nothing, null, { params: { add: true }, reason: 'back' }); await drawn(60); out.back = [Boolean(dialog()), app.calls]; await open(STATES.nothing); out.plain = Boolean(dialog());
      // ⌘R on the page, as the shell asks for it.
      const handle = await open(STATES.nothing, null, { params: { add: true }, reason: 'nav' }); await pressIn('Close', 200); await handle.refresh({ reason: 'keyboard' }); await drawn(60); out.again = Boolean(dialog());
      return out;`);
    assert.deepEqual(got, { there: [[['Ollama', 'Port 11434', 'Use']], [['setup.other.look']]], focus: 'Add engine', back: [false, []], plain: false, silent: false, again: false });
  });

  test('the name of a program is text, on the page, in its menu and in the sheet', async () => {
    const got = await look(`
      const NAME = '<img src=x onerror="window.hurt=1">\\u202Eevil' + 'x'.repeat(90); const state = structuredClone(STATES['other-off']); state.other.name = NAME; state.uses.chat = '<b>x</b>/<img src=x onerror="window.hurt=1">';
      await open(state); const shown = row('engine')[0]; await press('engine', 'More for ' + shown);
      await add([{ port: 9, name: NAME, kind: 'plain' }, { port: 10, name: '', kind: 'ollama' }, { port: 'x', name: 'none', kind: 'plain' }, null]); await drawn(100);
      const out = { shown, length: [...shown].length, images: document.querySelectorAll('img, b').length, hurt: window.hurt ?? null, hidden: /[\\u202E]/.test(document.body.textContent), names: inSheet().found.map(([name]) => name), menu: app.menus.at(-1).map((item) => item.title).at(-1) }; await pressIn('Close', 200);
      return out;`);
    assert.match(got.shown, /^<img src=x onerror="window\.hurt=1">evil/);
    assert.deepEqual([got.length, got.images, got.hurt, got.hidden, got.names], [40, 0, null, false, [got.shown, 'Another engine']]);
    assert.equal(got.menu, `Forget ${got.shown}`);
  });

  test('beside the app "Download more models" is there only while Capiz has an engine that can run it', async () => {
    const got = await look(`
      const out = {}; const kept = structuredClone(STATES['own-and-app']); kept.use = 'app';
      await open(kept); out.engine = row('disk')[2];
      delete kept.engine.version; await open(kept); out.none = [row('disk'), rows()[1]]; await press('engine', 'More for oMLX app'); out.menu = app.menus.at(-1).map((item) => item.title);
      kept.use = 'own'; await open(kept); out.own = row('disk')[2];
      return out;`);
    assert.equal(got.engine, 'Download more models');
    assert.deepEqual(got.none, [['Models use 5.6 GB', '206 GB free', ''], E4B], 'the app would refuse it: no engine, and the oMLX app is chosen');
    assert.deepEqual(got.menu, ['Let Capiz set up its own instead'], 'this one gets the engine too');
    assert.equal(got.own, 'Download more models');
  });

  test('news during a download: only what changed is drawn, the focus stays, also when its row goes', async () => {
    const got = await look(`
      const out = {}; const handle = await open(STATES['ready-another'], AGENTS);
      const kept = $$('.hs-k-row'); const button = $('.hs-k-row[data-id="use:chat"] button'); button.focus();
      for (let i = 1; i <= 8; i += 1) { const next = structuredClone(app.state); next.mac.free -= 3e9; next.job.allGot += 1e8; next.job.got += 1e8; app.push(next); await drawn(5); }
      out.same = [$$('.hs-k-row').every((el, i) => el === kept[i]), document.activeElement === button, row('disk')[1]];
      const two = structuredClone(STATES.ready); two.models.find((model) => model.id === '${E2B}').here = true; app.push(two); await drawn();
      out.more = [document.activeElement === button, rows().includes('${E2B}')];
      $('.hs-k-row[data-id="${E2B}"] button').focus(); app.push(STATES.ready); await drawn(); out.focus = [root.contains(document.activeElement), rows().includes('${E2B}')];
      handle.hide(); const asked = hermes.asked; dispatchEvent(new CustomEvent('hs:team-changed')); await drawn(); out.hidden = hermes.asked - asked;
      handle.unmount(); out.left = [root.childElementCount, hermes.listeners.size];
      return out;`);
    assert.deepEqual(got.same.slice(0, 2), [true, true]);
    assert.match(got.same[2], /^18\d GB free$/);
    assert.deepEqual([got.more, got.focus], [[true, true], [true, false]]);
    assert.deepEqual([got.hidden, got.left], [0, [0, 0]]);
  });

  test('the app says nothing: the page tells it, tries again, and still shows the agents', async () => {
    const got = await look(`
      const out = {}; await open(null, AGENTS); out.start = [text($('.hs-k-empty')), rows()];
      app.state = STATES.ready; $('.hs-k-empty button').click(); await drawn(60); out.again = [text($('.hs-k-empty')), rows()[0]];
      return out;`);
    assert.match(got.start[0], /^Capiz can’t see right now what is on this Mac/);
    assert.deepEqual(got.start[1], ['hermes', 'use:agent:default', 'use:agent:desk', 'use:agent:new']);
    assert.deepEqual(got.again, ['', 'engine']);
  });

  test('the read-only test: everything can be looked at, and nothing that changes something can be pressed', async () => {
    const got = await look(`
      window.Capiz.boot = { readOnly: true, readOnlyTier: 'A' };
      const out = {};
      for (const name of ['ready', 'broken', 'newer-engine', 'nothing', 'model', 'own-and-app', 'other-off', 'other-changed', 'other-not-used']) { const handle = await open(STATES[name], AGENTS); out[name] = $$('.hs-k-row button, .hs-k-setup button, .hs-models-head button').filter(seen).filter((el) => !el.disabled).map((el) => el.closest('.hs-k-row')?.dataset.id ?? 'card'); handle.unmount(); }
      return out;`);
    for (const [name, open] of Object.entries(got)) assert.deepEqual(open, ['hermes', 'use:agent:default', 'use:agent:desk', 'use:agent:new'], name);
  });

  test('contrast, names, focus and cut texts, dark and light, wide and narrow', async () => {
    const script = `
      const out = {}; document.documentElement.classList.toggle('hs-narrow', innerWidth < 600); // the shell does this
      for (const name of ['nothing', 'model', 'ready', 'broken', 'newer-engine', 'app', 'own-and-app', 'app-gets-own', 'ready-omp-failed', ...Object.keys(STATES).filter((name) => STATES[name].other)]) { const handle = await open(STATES[name], AGENTS); await drawn(150); const found = JSON.parse(await audit()).wrong; out[name] = [found, $('.hs-models').scrollWidth <= innerWidth]; handle.unmount(); }
      for (const [name, found] of Object.entries(${JSON.stringify({ all: ['three', 'plain-asks-for-its-size', 'needs-key', 'not-an-engine', 'omlx'].flatMap((name) => JSON.parse(read('../contract/other.json')).look[name].found), none: [] })})) {
        const handle = await open(STATES['other-lmstudio']); await add(found); await drawn(350); write('.hs-models-port input', 'x'); await pressIn('Look there'); const wrong = JSON.parse(await audit()).wrong, box = dialog().getBoundingClientRect(); out['sheet ' + name] = [wrong, box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight]; await pressIn('Close', 250); handle.unmount(); }
      return out;`;
    const runs = await Promise.all([look(script), look(script, { light: true, width: 612, height: 520 }), look(script, { width: 432 })]);
    for (const [i, run] of runs.entries()) for (const [name, [found, fits]] of Object.entries(run)) {
      assert.equal(fits, true, `${i} ${name}`);
      assert.deepEqual(found, [], `${i} ${name}`);
    }
  });
});
