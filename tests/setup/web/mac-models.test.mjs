// The set-up on this Mac, page side (Capiz/Web/studio/mac-models.mjs): the state, the texts for the row at the foot, and the card in the real
// WebKit on the bare page of the Chat demo (tests/chat/web/tool.mjs). The states are the examples that the Swift side is tested with too.
// zsh tests/code/kit/js-run.sh tests/setup/web/mac-models.test.mjs
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsSetup, otherEngine, otherInUse, popularModels, setupErrorText, setupLine, setupView } from '../../../Capiz/Web/studio/mac-models.mjs';
import texts from '../../../Capiz/Web/studio/strings.mjs';
import { build, play, skip } from '../../chat/web/tool.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const STATES = JSON.parse(read('../contract/states.json'));
const AUDIT = `const audit = async () => { ${read('../../chat/web/demo/audit.js')} };`;
const but = (name, change) => { const state = structuredClone(STATES[name]); change(state); return state; };
const keys = (view) => (view.buttons ?? []).map(({ key }) => key);
const INKLING = 'Inkling-2-Mini-oQ4e-mtp', RULES = 'https://thinkingmachines.ai/model-acceptable-use-policy/';
const RULES_TEXT = 'By downloading Inkling 2 Mini you accept the rules that Thinking Machines has for its use.';
const E4B = 'gemma-4-E4B-it-oQ4e-mtp', E2B = 'gemma-4-E2B-it-oQ4e-mtp', B26 = 'gemma-4-26B-A4B-it-oQ4e-mtp';

describe('what the app says', () => {
  /** A fresh copy of the module with a stand-in for the app. */
  async function fresh(name, app, answer) {
    const heard = [], ops = [];
    globalThis.Capiz = app ? { on: (event, fn) => { heard.push([event, fn]); return () => {}; } } : undefined;
    globalThis.HSNative = app ? { call: async (op, body) => { ops.push([op, body]); return answer(op, body); } } : undefined;
    const { macModels } = await import(`../../../Capiz/Web/studio/mac-models.mjs?${name}`);
    return { macModels, heard, ops };
  }
  const settle = () => new Promise((done) => setTimeout(done, 5));

  test('one question at the first use, then only what the app pushes; a wrong shape counts as nothing', async () => {
    const { macModels, heard, ops } = await fresh('push', true, () => STATES.nothing);
    assert.deepEqual([ops, heard], [[], []], 'nothing happens before somebody needs it');
    const seen = [];
    assert.equal(macModels.get(), null);
    const stop = macModels.onChange((state) => seen.push(state?.use ?? null));
    macModels.get();
    await settle();
    assert.deepEqual(ops, [['setup.get', {}]]);
    assert.deepEqual([heard.length, heard[0][0], seen, macModels.get().use], [1, 'setup-changed', ['none'], 'none']);
    const push = heard[0][1];
    push({ state: STATES.model });
    for (const wrong of [undefined, null, {}, { state: null }, { state: [] }, { state: { ...STATES.model, models: 'x' } }, { state: { ...STATES.model, models: [null] } }, { state: { ...STATES.model, job: { goal: 'chat' } } }]) {
      push({ state: STATES.model }); push(wrong);
      assert.equal(macModels.get(), null, JSON.stringify(wrong)?.slice(0, 60));
    }
    seen.length = 0;
    stop();
    push({ state: STATES.ready });
    assert.deepEqual([seen, macModels.get().uses.chat], [[], E4B]);
  });

  test('a listener that throws stops nobody else', async () => {
    const { macModels, heard } = await fresh('throws', true, () => STATES.nothing);
    const seen = [], loud = console.error;
    macModels.onChange(() => { throw new Error('x'); });
    macModels.onChange((state) => seen.push(state.use));
    console.error = () => {};
    try { heard[0][1]({ state: STATES.app }); } finally { console.error = loud; }
    assert.deepEqual(seen, ['app']);
  });

  test('a command answers and never throws, with an app that says no and without an app', async () => {
    const { macModels, ops } = await fresh('calls', true, (op) => { if (op === 'setup.start') throw new Error('need_click'); return op === 'setup.get' ? { state: STATES.ready } : op === 'setup.resume' ? STATES.model : null; });
    assert.deepEqual(await macModels.call('start', { goal: 'chat' }), { ok: false, error: 'need_click' });
    assert.deepEqual(await macModels.call('stop'), { ok: true, error: null });
    assert.deepEqual(ops.at(-1), ['setup.stop', {}]);
    await macModels.call('resume');
    assert.equal(macModels.get().job.state, 'running', 'the state that comes back counts at once');
    assert.equal((await macModels.refresh()).use, 'own', 'an answer in an envelope is read too');
    // The search for other engines gives back what it found. That is no state: the one from before stays.
    const { macModels: search } = await fresh('search', true, (op) => (op === 'setup.get' ? { state: STATES.app } : { found: [{ port: 11434, name: 'Ollama', kind: 'ollama' }] }));
    await search.refresh();
    assert.deepEqual(await search.call('other.look'), { ok: true, error: null, reply: { found: [{ port: 11434, name: 'Ollama', kind: 'ollama' }] } });
    assert.equal(search.get().use, 'app');
    const { macModels: alone } = await fresh('alone', false);
    assert.equal(alone.get(), null);
    assert.equal(await alone.refresh(), null);
    assert.equal((await alone.call('start', { goal: 'chat' })).ok, false);
  });

  test('only the app says what is coming: the page works nothing out from the job', async () => {
    const { macModels } = await fresh('coming', false);
    const coming = Object.keys(STATES).filter((name) => macModels.isComing(STATES[name]));
    assert.deepEqual(coming, Object.keys(STATES).filter((name) => STATES[name].coming));
    assert.ok(coming.includes('model') && !coming.includes('start-failed') && !coming.includes('ready-omp-failed'));
    assert.deepEqual([macModels.isComing(null), macModels.isComing(but('model', (state) => { state.coming = false; })), macModels.isComing(but('model', (state) => { delete state.coming; }))], [false, false, false]);
    assert.equal(macModels.isComing(but('ready', (state) => { state.coming = true; })), true);
  });
});

describe('what is shown', () => {
  test('every example state has its picture, for both goals', () => {
    const NAMES = { nothing: 'offer', 'too-old': 'system', app: 'offer', engine: 'engine', 'engine-checking': 'checking-engine', model: 'model', 'model-checking': 'checking-model', starting: 'start', waiting: 'waiting',
      stopped: 'stopped', 'no-space': 'no_space', damaged: 'bad_file', 'start-failed': 'start_failed', 'code-omp': 'omp', ready: 'none', 'ready-another': 'model', 'newer-engine': 'none', broken: 'broken', 'own-and-app': 'none',
      'ready-omp-failed': 'omp_failed', 'app-gets-own': 'model', 'maker-rules': 'offer', 'other-gets-own': 'model',
      ...Object.fromEntries(['lmstudio', 'ollama', 'plain', 'off', 'changed', 'needs-key', 'too-small', 'not-used', 'llamacpp'].map((name) => [`other-${name}`, 'offer'])) };
    const known = Object.entries(STATES);
    assert.deepEqual(known.map(([name]) => name).sort(), Object.keys(NAMES).sort());
    for (const goal of ['chat', 'code']) {
      for (const [name, state] of known) {
        const view = setupView(state, goal);
        assert.equal(view.id, NAMES[name], `${name}, ${goal}`);
        // A text that does not exist comes back as its own key, a value that is missing stays in braces.
        assert.doesNotMatch(JSON.stringify(view), /setup[A-Z]|\{[a-z]+\}|undefined|NaN/, `${name}, ${goal}`);
      }
    }
    assert.equal(setupView(null, 'chat').id, 'none');
  });

  test('another engine: only the one in use counts as in use, it always has a name, and the card says that it stays', () => {
    const name = (state) => [otherInUse(state)?.name ?? null, otherEngine(state)?.name ?? null];
    assert.deepEqual([name(STATES['other-ollama']), name(STATES['other-not-used']), name(STATES.app), name(null)], [['Ollama', 'Ollama'], [null, 'Ollama'], [null, null], [null, null]]);
    assert.deepEqual(['', '\u202E\u200B', undefined, { a: 1 }].map((value) => name(but('other-off', (state) => { state.other.name = value; }))[0]), Array(4).fill('Another engine'));
    assert.equal(name(but('other-off', (state) => { state.other.name = `a\nb\u202E${'x'.repeat(99)}`; }))[0], `a b${'x'.repeat(36)}…`);
    const offer = (state) => { const { title, quiet } = setupView(STATES[state], 'chat', '', true); return [title, quiet.at(-1)]; };
    assert.deepEqual([offer('other-ollama'), offer('app')], [['One-click engine setup', 'Ollama stays as it is.'], ['One-click engine setup', 'Your oMLX app stays as it is.']]);
  });

  test('the offer names what is loaded, how much it is and from whom', () => {
    const chat = setupView(STATES.nothing, 'chat');
    assert.equal(chat.title, 'Chat needs a model');
    assert.equal(chat.line, 'Capiz gets Gemma 4 E4B and oMLX, the free program that runs it. 6 GB. About 16 minutes at 50 Mbit/s. 206 GB free.');
    assert.deepEqual([chat.model, keys(chat)], [E4B, ['start', 'select', 'engines']]);
    assert.deepEqual(chat.quiet, ['oMLX comes from GitHub, Gemma 4 E4B by Google from Hugging Face.', 'Runs on this Mac. Nothing you write leaves it, unless you turn on web search.']);
    const code = setupView(STATES.nothing, 'code');
    assert.deepEqual([code.title, code.parts.map(({ name, size }) => `${name} ${size}`)], ['Code needs a few parts', ['oh-my-pi 363 MB', 'oMLX 406 MB', 'Gemma 4 E4B 5.6 GB']]);
    assert.match(code.line, /^6\.4 GB\. About 17 minutes/);
    assert.ok(code.notes.some(({ text }) => text === 'The agent can change files in the folder you choose. It runs with the same access as your Mac account.'));
    assert.doesNotMatch(JSON.stringify(code), /Nothing you write/, 'an agent with tools gets no such promise');
  });

  test('only what is missing is offered, and what was loaded in part counts', () => {
    const onlyOmp = setupView(but('ready', (state) => { state.omp = false; }), 'code');
    assert.deepEqual([onlyOmp.title, onlyOmp.parts.map(({ name }) => name), onlyOmp.model], ['Code needs one more part', ['oh-my-pi'], E4B]);
    const onlyEngine = setupView(but('ready', (state) => { delete state.engine.version; }), 'chat');
    assert.deepEqual([onlyEngine.title, onlyEngine.line.startsWith('Capiz gets oMLX, the free program that runs the model. 406 MB.')], ['Chat needs one more part', true]);
    const half = setupView(but('nothing', (state) => { state.engine.version = '0.8.9'; state.models[1].got = 5_000_000_000; }), 'chat');
    assert.match(half.line, /^Capiz gets Gemma 4 E4B\. 618 MB\. About 2 minutes/);
    // Everything is on the disk, but Capiz's own engine is not the chosen one: a way back, never an empty card.
    const back = setupView(but('ready', (state) => { state.use = 'none'; }), 'chat');
    assert.deepEqual([back.id, back.title, back.line, keys(back)[0]], ['offer', 'Gemma 4 E4B is on this Mac already', 'Nothing has to be downloaded.', 'start']);
  });

  test('the name of the card and of its main button say what is missing', () => {
    const at = (change, goal = 'chat', whole = false, name = 'nothing') => { const { title, buttons } = setupView(but(name, change), goal, '', whole); return [title, ...buttons.map(({ label }) => label)]; };
    const nothing = () => {}, engine = (state) => { state.engine.version = '0.8.9'; };
    const SET_UP = 'Set up oMLX on this Mac', SELECT = 'Select model', OTHER = 'Use another engine';
    assert.deepEqual([at(nothing), at(nothing, 'code'), at(nothing, 'chat', true)], [['Chat needs a model', SET_UP, SELECT, OTHER], ['Code needs a few parts', SET_UP, SELECT, OTHER], ['One-click engine setup', SET_UP, SELECT]]);
    assert.deepEqual(at(nothing, 'chat', true, 'app'), ['One-click engine setup', SET_UP, SELECT]);
    assert.deepEqual([at(engine), at(engine, 'chat', true)], [['Chat needs a model', 'Download model', SELECT, OTHER], ['oMLX needs a model', 'Download model', SELECT]], 'oMLX is here: nobody sets it up again');
    assert.deepEqual(at(engine, 'chat', true, 'other-ollama'), ['One-click engine setup', 'Download model', SELECT], 'another engine answers: nothing is needed');
    assert.deepEqual([at(engine, 'code'), at((state) => { state.omp = false; }, 'code', false, 'ready')], [['Code needs a few parts', 'Install what is missing', SELECT, OTHER], ['Code needs one more part', 'Install what is missing', SELECT]]);
    assert.deepEqual(at((state) => { state.use = 'none'; }, 'chat', false, 'ready'), ['Gemma 4 E4B is on this Mac already', 'Start oMLX', SELECT]);
  });

  test('"Use another engine" stands where Capiz would load an engine or a model, and nowhere else', () => {
    const has = (state, whole = false) => ['chat', 'code'].map((goal) => keys(setupView(state, goal, '', whole)).includes('engines'));
    // Also on a Mac whose macOS is too old for oMLX: there it is the only way.
    for (const name of ['nothing', 'too-old', 'maker-rules']) assert.deepEqual([has(STATES[name]), has(STATES[name], true)], [[true, true], [false, false]], `${name}: the page Models has a button of its own`);
    for (const name of ['engine', 'model', 'waiting', 'stopped', 'no-space', 'ready', 'broken', 'app', 'other-ollama', 'other-off']) assert.deepEqual(has(STATES[name]), [false, false], name);
    assert.deepEqual([has(but('ready', (state) => { state.omp = false; })), has(but('ready', (state) => { state.use = 'none'; }))], [[false, false], [false, false]], 'the engine and the model are here');
  });

  test('the most downloaded ones: seven at most, only what fits, and an app that gives no numbers breaks nothing', () => {
    const ids = (models) => popularModels(models).map(({ id }) => id);
    const model = (id, popular, fits = 'yes') => ({ id, popular, fits });
    assert.deepEqual(ids([model('c', 3), model('big', 1, 'no'), model('a', 2), model('d', 9, 'slow')]), ['a', 'c', 'd']);
    assert.deepEqual(ids([9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => model(`m${n}`, n))), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
    assert.deepEqual(ids([model('x', undefined), model('zero', 0), model('text', '1'), model('a', 4)]), ['a', 'x', 'zero', 'text']);
    for (const state of Object.values(STATES)) assert.deepEqual(state.models.map(({ popular }) => popular).sort(), state.models.map((_, i) => i + 1), 'every example has the numbers');
  });

  test('Chat and Code show the card while something for them is missing, or their job is not over', () => {
    const shown = (goal) => Object.keys(STATES).filter((name) => STATES[name].use === 'own' && needsSetup(STATES[name], goal));
    const both = Object.keys(STATES).filter((name) => STATES[name].coming || ['start-failed', 'broken'].includes(name));
    assert.deepEqual(shown('chat'), both);
    // oh-my-pi did not come: only Code misses it, and there it can be tried again.
    assert.deepEqual(shown('code').filter((name) => !both.includes(name)), Object.keys(STATES).filter((name) => STATES[name].use === 'own' && !STATES[name].omp && !both.includes(name)));
    assert.deepEqual([needsSetup(STATES['ready-omp-failed'], 'chat'), needsSetup(STATES['ready-omp-failed'], 'code'), keys(setupView(STATES['ready-omp-failed'], 'code'))], [false, true, ['resume']]);
    assert.equal(needsSetup(null, 'chat'), false);
  });

  test('a macOS that no engine can be got for: one that is here is started, gets its models, and is never offered again', () => {
    const old = (name, change = () => {}) => but(name, (state) => { state.mac.problem = STATES['too-old'].mac.problem; change(state); });
    assert.deepEqual([setupView(old('ready'), 'chat').id, setupView(old('nothing'), 'chat').id], ['none', 'system']);
    assert.deepEqual(keys(setupView(old('broken'), 'chat')), ['again']);
    assert.deepEqual(keys(setupView(old('start-failed'), 'chat')), ['resume']);
    assert.deepEqual(setupView(old('ready', (state) => { state.omp = false; }), 'code').parts.map(({ name }) => name), ['oh-my-pi']);
  });

  test('one that gave up: "Start again" first, then a new one', () => {
    const view = setupView(STATES.broken, 'chat');
    assert.deepEqual(view.buttons.map(({ key, label, kind }) => [key, label, kind]), [['again', 'Start again', 'primary'], ['install', 'Install it again', undefined]]);
  });

  test('on the page Models a job can also be stopped while it waits, and given up after it failed', () => {
    const on = (name) => keys(setupView(STATES[name], 'chat', '', true));
    assert.deepEqual(['model', 'waiting', 'stopped', 'damaged', 'ready-omp-failed'].map(on), [['stop'], ['resume', 'stop'], ['resume', 'cancel'], ['resume', 'cancel'], ['resume', 'cancel']]);
  });

  test('for code the better model is named, and a model that does not fit is never offered', () => {
    const big = but('nothing', (state) => { state.mac.memory = 48; for (const model of state.models) { model.fits = 'yes'; model.best = model.id === B26; } });
    assert.deepEqual(setupView(big, 'code').better, { id: B26, text: 'Good for small things. For bigger projects choose Gemma 4 26B, 17 GB.' });
    assert.equal(setupView(big, 'chat').better, null);
    assert.equal(setupView(STATES.nothing, 'code').better, null, 'the one that is loaded is the best one for this Mac');
    const at = (change) => { const state = structuredClone(big); change(Object.fromEntries(state.models.map((model) => [model.id, model]))); return setupView(state, 'code').better; };
    assert.equal(at((model) => { model[B26].fits = 'no'; }), null, 'one that does not fit is no advice');
    assert.match(at((model) => { model[E4B].here = true; }).text, /^Gemma 4 E4B is good for small things\./, 'nothing is loaded, so no row above says which one is meant');
    assert.equal(setupView(big, 'code', 'Qwen3.6-35B-A3B-oQ4e-mtp').better, null, 'a bigger one is not only good for small things');
    const taken = setupView(big, 'code', B26);
    assert.deepEqual([taken.model, taken.better], [B26, null]);
    assert.equal(setupView(STATES.nothing, 'chat', B26).model, E4B, 'too big for this Mac');
    assert.match(setupView(STATES.nothing, 'chat', 'gemma-4-12B-it-oQ4e-mtp').notes[0].text, /other apps may slow down/);
  });

  test('a model whose maker has rules: one sentence and the address that the app names, before the download and only then', () => {
    const shown = (state, picked = INKLING, goal = 'chat') => { const { model, rules } = setupView(state, goal, picked); return [model, rules]; };
    const rules = { text: RULES_TEXT, url: RULES };
    for (const goal of ['chat', 'code']) assert.deepEqual(shown(STATES['maker-rules'], INKLING, goal), [INKLING, rules], goal);
    assert.deepEqual(shown(STATES['maker-rules'], ''), [E4B, null], 'nobody gets one with rules without having picked it');
    assert.deepEqual(shown(but('maker-rules', (state) => { state.models.find(({ id }) => id === INKLING).got = 5e9; })), [INKLING, rules], 'also before the rest of it');
    assert.deepEqual(shown(but('maker-rules', (state) => { state.models.find(({ id }) => id === INKLING).here = true; })), [INKLING, null], 'it is here: nothing is downloaded');
    for (const wrong of ['http://thinkingmachines.ai/', 'javascript:alert(1)', 'file:///etc/hosts', '', 5, null, {}]) assert.equal(shown(but('maker-rules', (state) => { state.models.find(({ id }) => id === INKLING).rules = wrong; }))[1], null, String(wrong));
    assert.doesNotMatch(read('../../../Capiz/Web/studio/mac-models.mjs'), /https?:\/\/\w/, 'the page has no address of its own');
  });

  test('a job: its stages, its numbers and what one can do', () => {
    const view = setupView(STATES.model, 'chat');
    assert.deepEqual([view.title, view.line, keys(view)], ['Downloading Gemma 4 E4B', '2.1 GB of 5.6 GB, about 9 minutes left', ['stop']]);
    assert.deepEqual(view.stages.map(({ mood, share }) => [mood, Math.floor(share * 100)]), [['done', 100], ['now', 37], ['next', 0]]);
    assert.equal(setupView(STATES.engine, 'chat').line, '120 MB of 406 MB', 'no time before one was measured');
    assert.deepEqual(setupView(STATES['code-omp'], 'code').stages.map(({ label }) => label), ['Installing oh-my-pi', 'Installing oMLX', 'Downloading the model', 'Starting']);
    assert.deepEqual([setupView(STATES.starting, 'chat').title, keys(setupView(STATES.starting, 'chat'))], ['Starting Gemma 4 E4B', []]);
    assert.deepEqual([setupView(STATES.waiting, 'chat').line, keys(setupView(STATES.waiting, 'chat'))], ['Capiz continues by itself. 2.1 GB are here.', ['resume']]);
    assert.deepEqual([setupView(STATES.stopped, 'chat').line, keys(setupView(STATES.stopped, 'chat'))], ['2.1 GB of 5.6 GB are kept.', ['resume', 'cancel']]);
    assert.deepEqual(setupView(STATES.stopped, 'chat').stages[1].mood, 'halted');
    // The job of Chat brings no oh-my-pi: Code says so before somebody waits for it.
    assert.deepEqual([setupView(STATES.model, 'code').quiet, view.quiet], [['After this, Code needs one more part: oh-my-pi, 363 MB.'], []]);
    const left = (seconds) => setupView(but('model', (state) => { state.job.left = seconds; }), 'chat').line.split(', ')[1];
    assert.deepEqual([left(12), left(61), left(5400), left(9000)], ['less than a minute left', 'about 1 minute left', 'about 90 minutes left', 'about 3 hours left']);
  });

  test('every way to fail has words and a button that can help', () => {
    const failed = (error, change = () => {}) => setupView(but('damaged', (state) => { state.job.error = error; change(state); }), 'chat');
    const told = ['bad_file', 'gone', 'server_busy', 'start_failed', 'no_memory', 'omp_failed', 'something_new'].map((error) => { const view = failed(error); return [error, view.title, view.line, keys(view).join()]; });
    assert.deepEqual(told, [
      ['bad_file', 'The download failed', 'The file was damaged. Capiz will fetch that part again.', 'resume'],
      ['gone', 'The download is not there right now', 'Try again later, or look for a new version of Capiz.', 'resume'],
      ['server_busy', 'The download is not there right now', 'Try again later, or look for a new version of Capiz.', 'resume'],
      ['start_failed', 'oMLX did not start', '', 'resume,install'],
      ['no_memory', 'Other apps use too much memory right now', 'Close some and try again.', 'resume'],
      ['omp_failed', 'oh-my-pi could not be installed', '', 'resume'],
      ['something_new', 'The set-up did not finish', '', 'resume'],
    ]);
    assert.deepEqual([failed('offline').id, failed('offline').line.includes('by itself')], ['waiting', false]);
    assert.equal(failed('system', (state) => { state.mac.system = '28.0'; }).title, 'This version of Capiz does not know macOS 28.0 yet');
    assert.deepEqual([setupView(STATES['too-old'], 'chat').title, setupView(STATES['too-old'], 'chat').line], ['Models on this Mac need macOS 15 or newer', 'You have macOS 14.6.']);
  });

  test('no space: what it needs, and a smaller model only if that one has room', () => {
    const tight = setupView(STATES['no-space'], 'chat');
    assert.deepEqual([tight.title, tight.line, keys(tight), tight.stages], ['This needs 9.9 GB. You have 5.1 GB free.', 'Free some space, then continue.', ['resume'], []]);
    assert.equal(tight.buttons[0].label, 'Continue', 'the button that the line speaks of');
    const some = setupView(but('no-space', (state) => { state.mac.free = 9_000_000_000; }), 'chat');
    assert.deepEqual([keys(some), some.smaller], [['resume', 'smaller'], [E2B]]);
    assert.equal(setupView(but('no-space', (state) => { state.mac.free = 90_000_000_000; }), 'chat').title, 'Not enough space', 'never "needs 9.9 GB, you have 90 GB"');
  });

  test('the row at the foot', () => {
    const line = (name) => { const { text, tone, share } = setupLine(STATES[name] ?? null); return [text, tone, share === null ? null : Math.floor(share * 100)]; };
    assert.deepEqual(['nobody', 'nothing', 'too-old', 'app', 'engine', 'model', 'model-checking', 'starting', 'waiting', 'stopped', 'no-space', 'damaged', 'ready', 'ready-another', 'broken', 'own-and-app', 'app-gets-own', 'ready-omp-failed'].map(line), [
      ['', '', null], ['None yet', '', null], ['None yet', '', null], ['oMLX app', '', null], ['Downloading, 1%', 'accent', 1], ['Downloading, 41%', 'accent', 41], ['Checking the download', 'accent', 100],
      ['Starting', 'accent', 100], ['Waiting for a connection', '', 41], ['Stopped', 'warn', null], ['Not enough space', 'warn', null], ['Did not finish', 'warn', null],
      ['Gemma 4 E4B', '', null], ['Downloading, 22%', 'accent', 22], ['Stopped', 'warn', null], ['Gemma 4 E4B', '', null], ['Downloading, 41%', 'accent', 41], ['Did not finish', 'warn', null]]);
    assert.deepEqual(['other-ollama', 'other-too-small', 'other-off', 'other-changed', 'other-needs-key', 'other-not-used', 'other-gets-own'].map(line), [
      ['Ollama', '', null], ['Ollama', '', null], ['Ollama can’t answer', 'warn', null], ['python3.12 can’t answer', 'warn', null], ['LM Studio can’t answer', 'warn', null], ['oMLX app', '', null], ['Downloading, 41%', 'accent', 41]]);
  });

  test('no text is left over, and a refused command has words', () => {
    const source = read('../../../Capiz/Web/studio/mac-models.mjs');
    const known = Object.keys(texts).filter((name) => name.startsWith('setup'));
    const parts = [...source.matchAll(/setup[A-Z][A-Za-z]*_?/g)].map(([word]) => word);
    const used = (name) => parts.some((word) => word === name || (/_$/.test(word) && name.startsWith(word)) || (/^setup(Gets|From)$/.test(word) && name.startsWith(word)));
    assert.deepEqual(known.filter((name) => !used(name)), []);
    const other = 'That did not work. Try again.';
    assert.deepEqual(['in_use', 'offline', 'no_memory', 'not_now', 'toString', undefined].map(setupErrorText), [texts.setupError_in_use, texts.setupError_offline, texts.setupTitle_no_memory, other, other, other]);
  });
});

const HOST = `
const { setupCard } = await import('/web/studio/mac-models.mjs');
const STATES = ${JSON.stringify(STATES)};
const root = document.querySelector('.hs-page');
const calls = [], went = [];
let refuse = '';
window.HSNative = { call: async (op, body) => { if (op === 'setup.get') return null; calls.push([op, body]); await wait(5); if (refuse) throw new Error(refuse); return null; } };
const show = (goal, state) => { const card = setupCard({ goal, state, open: (...where) => went.push(where) }); root.replaceChildren(Object.assign(document.createElement('div'), { style: 'padding: 20px' })); root.firstChild.append(card.node); return card; };
const $ = (selector) => root.querySelector(selector);
const $$ = (selector) => [...root.querySelectorAll(selector)];
const button = (label) => $$('button').find((el) => el.textContent.trim() === label);
const drawn = async () => { await wait(20); for (let i = 0; i < 2; i += 1) await new Promise(requestAnimationFrame); };`;

describe('the card in WebKit', { skip, concurrency: 4 }, () => {
  test.before?.(build);
  const look = async (script, { size, flags = '' } = {}) => {
    const { result, noise } = await play(`start,bare${flags}`, `${HOST}\n${script}`, size);
    assert.equal(noise, '');
    return result;
  };

  test('new numbers touch only the numbers; the status speaks only when the stage changes; the focus stays', async () => {
    const seen = await look(`
      const card = show('chat', STATES.engine);
      const status = $('[role="status"]'), stop = button('Stop');
      let spoken = 0, touched = new Set();
      new MutationObserver(() => { spoken += 1; }).observe(status, { childList: true, subtree: true, characterData: true });
      new MutationObserver((list) => { for (const { target } of list) touched.add((target.nodeType === 1 ? target : target.parentElement).className); }).observe(card.node, { childList: true, subtree: true, attributes: true, characterData: true });
      stop.focus();
      const next = structuredClone(STATES.engine); next.job.got = 200000000;
      card.update(structuredClone(STATES.engine)); await drawn();
      const same = [...touched];
      card.update(next); await drawn();
      const numbers = { spoken, touched: [...touched].sort(), line: $('.hs-k-setup-line').textContent, kept: document.activeElement === stop };
      card.update(STATES.model); await drawn();
      const stage = { spoken, kept: document.activeElement === button('Stop') && button('Stop') === stop };
      card.update(STATES.starting); await drawn();
      return { same, numbers, stage, gone: document.activeElement === $('h2'), title: $('h2').textContent, live: $$('[aria-live], [role="status"], [role="alert"]').length };`);
    assert.deepEqual(seen.same, [], 'the same state changes nothing');
    assert.equal(seen.numbers.line, '200 MB of 406 MB');
    assert.deepEqual([seen.numbers.spoken, seen.numbers.kept], [0, true]);
    assert.ok(seen.numbers.touched.every((name) => /hs-k-setup-line|hs-k-meter/.test(name)), seen.numbers.touched.join());
    assert.deepEqual(seen.stage, { spoken: 1, kept: true });
    assert.deepEqual([seen.gone, seen.title, seen.live], [true, 'Starting Gemma 4 E4B', 2]);
  });

  test('"Use another engine" goes to the page Models with the sheet, and asks the app for nothing', async () => {
    assert.deepEqual(await look("const out = []; for (const name of ['nothing', 'too-old']) { show('chat', STATES[name]); button('Use another engine').click(); await wait(20); out.push(went.splice(0), calls.splice(0)); } return out;"),
      [[['models', { params: { add: true } }]], [], [['models', { params: { add: true } }]], []]);
  });

  test('the buttons send the command with the chosen model, and a refusal is told', async () => {
    const seen = await look(`
      const big = structuredClone(STATES.nothing);
      for (const model of big.models) { model.fits = model.id.startsWith('Qwen') ? 'no' : 'yes'; model.best = model.id === '${B26}'; }
      const card = show('code', big);
      button('Use that instead').click();
      const parts = $('.hs-k-setup-parts').textContent;
      window.HSNative.call = ((plain) => async (op, body) => { if (op === 'menu.popup') { window.menu = body.items; return window.choice ?? null; } return plain(op, body); })(window.HSNative.call);
      window.choice = '${E2B}'; button('Select model').click(); await wait(20);
      refuse = 'need_click'; button('Set up oMLX on this Mac').click(); button('Set up oMLX on this Mac').click(); await wait(40);
      const told = $('[role="alert"]').textContent;
      refuse = ''; card.update(STATES.stopped);
      const clean = $('[role="alert"]').hidden;
      for (const label of ['Continue', 'Cancel the set-up']) { button(label).click(); await wait(20); }
      const room = structuredClone(STATES['no-space']); room.mac.free = 9e9; card.update(room);
      window.choice = ':models'; button('Choose a smaller model').click(); await wait(20);
      window.choice = '${E2B}'; button('Choose a smaller model').click(); await wait(40);
      const smaller = window.menu.filter((item) => item.id !== ':models' && !item.separator).map((item) => item.id);
      card.update(STATES['start-failed']); button('Install it again').click(); await wait(20);
      card.update(STATES.broken); button('Start again').click(); await wait(20);
      card.update(STATES.ready);
      return { parts, told, clean, calls, went, smaller, hidden: card.node.hidden };`);
    assert.match(seen.parts, /Gemma 4 26B.*17 GB/);
    assert.deepEqual([seen.told, seen.clean, seen.went, seen.smaller, seen.hidden], ['That did not work. Try again.', true, [['models']], [E2B], true]);
    assert.deepEqual(seen.calls, [['setup.start', { goal: 'code', model: E2B }], ['setup.resume', {}], ['setup.cancel', {}], ['setup.start', { goal: 'chat', model: E2B }], ['setup.engine.update', {}], ['setup.engine.start', {}]]);
  });

  test('"Select model": the most downloaded first, the recommended one marked, and what is too big only behind the last entry', async () => {
    const seen = await look(`
      const menus = [], choices = [];
      window.HSNative.call = async (op, body) => { if (op !== 'menu.popup') return null; menus.push(body.items); return choices.shift() ?? null; };
      const read = () => menus.splice(0).map((items) => items.map((item) => (item.separator ? '-' : [item.title, item.subtitle ?? '', item.enabled !== false])));
      const state = structuredClone(STATES.nothing); state.models.forEach((model, i) => { model.popular = [2, 3, 1, 4, 5][i]; });
      show('chat', state);
      choices.push(':all', 'gemma-4-12B-it-oQ4e-mtp'); button('Select model').click(); await wait(30);
      const out = { menus: read(), line: $('.hs-k-setup-line').textContent, calls: calls.length };
      button('Select model').click(); await wait(20); out.picked = read()[0].filter(([title]) => title.startsWith('✓'));
      const old = structuredClone(STATES.nothing); for (const model of old.models) delete model.popular;
      show('chat', old); button('Select model').click(); await wait(20); out.old = read()[0].slice(1, -2).map(([title]) => title);
      const all = structuredClone(STATES.nothing); for (const model of all.models) model.fits = 'yes';
      show('chat', all); button('Select model').click(); await wait(20); out.all = read()[0].length;
      return out;`);
    const [first, second] = seen.menus;
    assert.deepEqual(first, [['Most downloaded that fit 16 GB of memory', '', false],
      ['Gemma 4 12B, 8.1 GB', 'Better answers. Fits, but other apps may slow down', true], ['Gemma 4 E2B, 3.9 GB', 'For simple questions. Fits', true],
      ['✓ Gemma 4 E4B, 5.6 GB', 'Recommended. For everyday questions. Fits', true], '-', ['Show all 5 models', '', true]]);
    assert.equal(second[0][0], 'For a Mac with 16 GB of memory');
    assert.deepEqual(second.slice(1).map(([, line, on]) => [/^.*Too big: needs \d+ GB of memory$/.test(line), on]), [[false, true], [false, true], [false, true], [true, false], [true, false]]);
    assert.match(seen.line, /^Capiz gets Gemma 4 12B and oMLX/);
    assert.equal(seen.calls, 0, 'looking and choosing loads nothing');
    assert.deepEqual(seen.picked.map(([title]) => title), ['✓ Gemma 4 12B, 8.1 GB']);
    assert.deepEqual(seen.old, ['Gemma 4 E2B, 3.9 GB', '✓ Gemma 4 E4B, 5.6 GB', 'Gemma 4 12B, 8.1 GB']);
    assert.equal(seen.all, 6, 'nothing more to show, so no last entry');
  });

  test('rules of a maker: the list says so, the card has the sentence and the link, and the link goes to the app\u2019s address', async () => {
    const seen = await look(`
      const menus = [], choices = ['${INKLING}'];
      window.HSNative.call = ((plain) => async (op, body) => { if (op !== 'menu.popup') return plain(op, body); menus.push(body.items); return choices.shift() ?? null; })(window.HSNative.call);
      const card = show('chat', STATES['maker-rules']);
      const before = $$('.hs-k-setup-better').length;
      button('Select model').click(); await wait(30);
      const out = { before, lines: menus[0].filter((item) => /rules/.test(item.subtitle ?? '')).map((item) => [item.title, item.subtitle]), note: $('.hs-k-setup-better').textContent.trim(), loaded: calls.length };
      button('Read the rules').click(); await wait(20); out.opened = calls.splice(0);
      refuse = 'Not opened.'; button('Read the rules').click(); await wait(20); refuse = ''; out.told = $('[role="alert"]').hidden; calls.length = 0;
      button('Set up oMLX on this Mac').click(); await wait(20); out.started = calls.splice(0);
      return out;`);
    assert.deepEqual([seen.before, seen.loaded, seen.told], [0, 0, true]);
    assert.deepEqual(seen.lines, [['Inkling 2 Mini, 17 GB', 'Quick, also for code. Its maker has rules for its use. Fits']]);
    assert.equal(seen.note, `${RULES_TEXT}Read the rules`);
    assert.deepEqual(seen.opened, [['shell.openExternal', { url: RULES }]]);
    assert.deepEqual(seen.started, [['setup.start', { goal: 'chat', model: INKLING }]]);
  });

  test('"Choose a smaller model" loads at once, so the rules come first there; without a yes nothing is loaded', async () => {
    const seen = await look(`
      const choices = ['${INKLING}', '${INKLING}', '${E2B}'];
      window.HSNative.call = ((plain) => async (op, body) => (op === 'menu.popup' ? choices.shift() ?? null : plain(op, body)))(window.HSNative.call);
      const state = structuredClone(STATES['maker-rules']);
      state.mac.free = 21e9;
      state.job = { ...STATES['no-space'].job, model: 'Qwen3.6-35B-A3B-oQ4e-mtp', size: 22157230000, allSize: 22157230000 };
      show('chat', state);
      const sheet = () => document.querySelector('.hs-k-sheet');
      const press = (label) => [...sheet().querySelectorAll('button')].find((el) => el.textContent.trim() === label).click();
      const out = {};
      button('Choose a smaller model').click(); await wait(60); out.asked = [sheet().querySelector('h2').textContent, sheet().querySelector('.hs-k-sheet-body').textContent.trim(), calls.length];
      press('Read the rules'); await wait(20); out.link = calls.splice(0);
      press('Cancel'); await wait(400); out.no = [calls.length, Boolean(sheet())];
      button('Choose a smaller model').click(); await wait(60); press('Download model'); await wait(60); out.yes = calls.splice(0);
      await wait(400); button('Choose a smaller model').click(); await wait(60); out.plain = [calls.splice(0), Boolean(sheet())];
      return out;`);
    assert.deepEqual(seen.asked, ['Download Inkling 2 Mini?', `${RULES_TEXT}Read the rules`, 0]);
    assert.deepEqual(seen.link, [['shell.openExternal', { url: RULES }]]);
    assert.deepEqual(seen.no, [0, false]);
    assert.deepEqual(seen.yes, [['setup.start', { goal: 'chat', model: INKLING }]]);
    assert.deepEqual(seen.plain, [[['setup.start', { goal: 'chat', model: E2B }]], false], 'one without rules asks nothing');
  });

  for (const [width, flags] of [[420, ''], [420, ',light'], [992, ''], [992, ',light']]) {
    test(`${width} px${flags && ', light'}: every state for both goals: nothing cut, names, contrast and focus`, async () => {
      const seen = await look(`${AUDIT}
        const wrong = [];
        root.replaceChildren();
        for (const goal of ['chat', 'code']) for (const [name, state] of Object.entries(STATES)) { const { node } = setupCard({ goal, state }); node.dataset.case = goal + ' ' + name; if (name === 'maker-rules') { window.HSNative.call = async (op) => (op === 'menu.popup' ? '${INKLING}' : null); [...node.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Select model').click(); await wait(20); if (![...node.querySelectorAll('button')].some((el) => el.textContent.trim() === 'Read the rules')) wrong.push('no link'); } const box = document.createElement('div'); box.style.padding = '10px'; box.append(node); root.append(box); }
        await drawn();
        for (const el of $$('.hs-k-setup *')) if (el.getClientRects().length && !el.closest('.hs-k-visually-hidden') && el.getBoundingClientRect().right > el.closest('.hs-k-setup').getBoundingClientRect().right - 10) wrong.push(el.closest('.hs-k-setup').dataset.case + ': ' + el.className);
        return [...wrong, ...JSON.parse(await audit()).wrong.filter((text) => !text.startsWith('cut: span.hs-k-visually-hidden'))];`, { size: { width, height: 700 }, flags });
      assert.deepEqual(seen, []);
    });
  }
});
