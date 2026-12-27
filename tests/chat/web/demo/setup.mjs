// The set-up on this Mac in the demo: what Capiz says about it (SetupTypes.swift; tests/setup/contract/states.json has every state) and the few
// commands that the page of Chat sends. It sits where HSNative and Capiz sit, below the real mac-models.mjs. Only scenes with `world.setup` have it.
export const GEMMA = 'gemma-4-E4B-it-oQ4e-mtp';
const model = (id, name, about, bytes, more = {}) => ({ id, name, about, maker: 'Google', license: 'Apache-2.0', bytes, sees: true, fits: 'yes', needs: 16, here: false, got: 0, start: false, best: false, popular: 2, ...more });

/** Nothing is here yet. */
export const setupOf = (change = {}) => ({
  mac: { memory: 16, system: '27.2', free: 206000000000 }, use: 'none', app: false, omp: false, ompSize: 362722368,
  engine: { offered: '0.8.9', newer: false, download: 405651272, running: false, broken: false },
  models: [model('gemma-4-E2B-it-oQ4e-mtp', 'Gemma 4 E2B', 'For simple questions', 3914060000, { needs: 8 }), model(GEMMA, 'Gemma 4 E4B', 'For everyday questions', 5618390000, { start: true, best: true, popular: 1 })],
  used: 0, uses: { chat: '', code: '' }, coming: false, ...change,
});
/** The model is being loaded. */
export const loadingSetup = () => {
  const state = setupOf({ use: 'own' });
  state.engine.version = state.engine.offered;
  state.models[1].got = 2110000000;
  return { ...state, coming: true, job: { goal: 'chat', parts: ['engine', 'model', 'start'], at: 'model', state: 'running', model: GEMMA, got: 2110000000, size: 5618390000, allGot: 2515651272, allSize: 6024041272, left: 540 } };
};
/** The set-up that came to a halt, in this or that way. */
export const haltedSetup = (job, free = 206000000000) => { const state = loadingSetup(); Object.assign(state.job, job); state.mac.free = free; return state; };
/** Capiz gets its own beside the oMLX app, which stays the chosen one until everything is here. */
export const besideApp = () => ({ ...loadingSetup(), use: 'app', app: true, coming: false });
/** Capiz's own oMLX, with its model. */
export const ownSetup = () => {
  const state = setupOf({ use: 'own', used: 5618390000, uses: { chat: GEMMA, code: '' } });
  Object.assign(state.engine, { version: state.engine.offered, running: true });
  Object.assign(state.models[1], { here: true, got: 5618390000 });
  return state;
};
export const ownOmlx = (state, change = {}) => ({
  state, own: true, models: ['ready', 'loading'].includes(state) ? [{ id: GEMMA, name: 'Gemma 4 E4B', loaded: true, loading: false, sees: true, context: 131072, thinking: ['off', 'low', 'high', 'xhigh'], ...change }] : [],
  ...(state === 'off' ? { error: 'omlx_off' } : state === 'missing' ? {} : { port: 52017 }),
});

/** oMLX is here with its model, but it did not start at the end of the set-up. */
export const unstartedSetup = () => {
  const state = ownSetup();
  state.engine.running = false;
  return { ...state, uses: { chat: '', code: '' }, job: { goal: 'chat', parts: ['engine', 'model', 'start'], at: 'start', state: 'failed', model: GEMMA, got: 0, size: 0, allGot: 6024041272, allSize: 6024041272, error: 'start_failed' } };
};
/** Chat has all it needs, only oh-my-pi for Code did not come. */
export const withoutOmp = () => ({ ...ownSetup(), uses: { chat: GEMMA, code: GEMMA }, job: { goal: 'code', parts: ['omp', 'start'], at: 'omp', state: 'failed', model: GEMMA, got: 0, size: 362722368, allGot: 0, allSize: 362722368, error: 'omp_failed' } });

/** Another engine answers instead of oMLX: what Chat and Code know of it. The same as `omlx` in tests/setup/contract/other.json; a test compares them. */
export const OTHERS = {
  searching: { state: 'searching', models: [], other: { name: 'Ollama', kind: 'ollama' } },
  lmstudio: { state: 'ready', port: 1234, models: [{ id: 'qwen/qwen3.6-27b', name: 'Qwen3.6 27B', loaded: true, loading: false, sees: true, context: 32768, thinking: ['off'] }, { id: 'google/gemma-4-e4b', name: 'Gemma 4 E4B', loaded: false, loading: false, sees: true, context: 4096, thinking: ['off'] }], other: { name: 'LM Studio', kind: 'lmstudio' } },
  ollama: { state: 'ready', port: 11434, models: [{ id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: true, loading: false, sees: false, context: 32768, thinking: ['off'] }, { id: 'gemma4:12b', name: 'gemma4:12b', loaded: false, loading: false, sees: true, context: 4096, thinking: ['off'] }], other: { name: 'Ollama', kind: 'ollama' } },
  llamacpp: { state: 'ready', port: 8080, models: [{ id: '/models/gemma-4-12B-it-Q4_K_M.gguf', name: 'gemma-4-12B-it-Q4_K_M', loaded: true, loading: false, sees: true, context: 131072, thinking: ['off'] }], other: { name: 'llama.cpp', kind: 'llamacpp' } },
  plain: { state: 'ready', port: 1337, models: [{ id: 'Qwen3_5-9B-Q4', name: 'Qwen3_5-9B-Q4', loaded: false, loading: false, sees: false, context: 32768, thinking: ['off'] }], other: { name: 'Jan', kind: 'plain' } },
  'too-small': { state: 'ready', port: 11434, models: [{ id: 'llama3.2:3b', name: 'llama3.2:3b', loaded: true, loading: false, sees: false, context: 4096, thinking: ['off'] }], other: { name: 'Ollama', kind: 'ollama' } },
  'no-models': { state: 'ready', port: 11434, models: [], other: { name: 'Ollama', kind: 'ollama' } },
  busy: { state: 'loading', port: 8080, error: 'busy', models: [], other: { name: 'llama.cpp', kind: 'llamacpp' } },
  off: { state: 'off', port: 11434, error: 'omlx_off', models: [], other: { name: 'Ollama', kind: 'ollama' } },
  changed: { state: 'missing', port: 11434, error: 'omlx_other', models: [], other: { name: 'Ollama', kind: 'ollama' } },
  'needs-key': { state: 'needs-key', port: 1234, error: 'needs_key', models: [], other: { name: 'LM Studio', kind: 'lmstudio' } },
};
/** The same on the page Models: the oMLX app is here too, and Capiz's own was never set up. */
export const otherSetup = ({ port = 11434, other }, change = {}) => setupOf({ use: 'other', app: true, other: { port, ...other, context: 32768 }, ...change });

/** Puts it into the page. bridge: the stand-in for Chat, which has to hear that oMLX is another one now. */
export function installSetup(world, bridge) {
  const heard = new Set();
  const calls = [];
  const tell = (state) => { world.setup = state; for (const fn of heard) fn({ state: structuredClone(state) }); };
  const answers = {
    'setup.get': () => structuredClone(world.setup),
    'setup.start': () => {
      if (world.setup.use === 'app') { tell(besideApp()); return null; }
      tell(loadingSetup());
      bridge.emit([{ t: 'omlx', omlx: ownOmlx('missing') }]);
      return null;
    },
    'setup.cancel': () => { const { use, app } = world.setup; tell(setupOf({ use, app })); return null; },
    'setup.engine.start': () => {
      if (world.wontStart) throw new Error('start_failed');
      const { job, ...rest } = world.setup;
      tell({ ...rest, engine: { ...rest.engine, broken: false, running: true }, ...(job && job.at !== 'start' ? { job } : {}) });
      bridge.emit([{ t: 'omlx', omlx: ownOmlx('ready') }]);
      return null;
    },
  };
  globalThis.HSNative = { call: async (op, body) => { calls.push([op, body]); if (!answers[op]) throw new Error('not_now'); return answers[op](body); } };
  globalThis.Capiz = { on: (name, fn) => { if (name === 'setup-changed') heard.add(fn); } };
  return {
    calls, tell,
    /** The set-up is through: new chats have the model, and what waited goes on. */
    done() {
      tell(ownSetup());
      const empty = Object.values(world.talks).filter((talk) => talk.chat.model !== GEMMA).map((talk) => ({ t: 'chat', chat: { ...talk.chat, model: GEMMA } }));
      bridge.emit([{ t: 'prefs', prefs: { ...world.prefs, model: GEMMA } }, ...empty, { t: 'omlx', omlx: ownOmlx('ready') }]);
    },
  };
}
