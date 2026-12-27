// Another engine answers instead of oMLX: what Code knows of it. The same as `omlx` in tests/setup/contract/other.json; view-other.test.mjs compares them.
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
