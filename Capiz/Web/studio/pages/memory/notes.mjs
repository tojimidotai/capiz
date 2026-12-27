// Capiz › Memory › Notes (DESIGN §6.5 "Notes", BUILD-PLAN §7 P-memory). The agent's built-in memory files
// (MEMORY.md and USER.md) as two columns of entries with usage bars, per-entry Edit and Delete, and per-file Reset.
//
// Hermes 1.0.7 has no route that returns the files as text (memory-graph-inbox-library §0.1): the entries come from
// GET /api/learning/graph (`memory[]` cards, bodies capped at 1,200 characters; ids from the `kind:"memory"` nodes),
// the byte sizes and the active provider from GET /api/memory, the limits and layer switches from GET /api/config
// (only the `memory` section is kept; the payload is secret-bearing and never logged or shown). Edits go through
// GET/PUT /api/learning/node, deletes through DELETE /api/learning/node, resets through POST /api/memory/reset
// (always with ?profile=, which the destructive routes require). There is no add route: "Ask Hermes to remember…"
// opens a new chat for the agent with an unsent draft. No event announces memory changes, so the page re-reads after
// its own writes, on show, on window focus and (debounced) after a chat turn of this agent.
//
// This module has no imports: everything comes through `env` (built by index.mjs), so the pure helpers below load in
// node for the logic tests.
// Stage 3 (D1 s3-adopt, DESIGN-3 §10.1): the editor sheet joins the unsaved-changes list while its text differs from
// what Hermes sent, so ⌘Q and closing the window ask first ("Memory: A memory note for <agent> isn't saved.").

export const ENTRY_DELIMITER_LENGTH = 3; // "\n§\n" (HA/tools/memory_tool_store.py:25)
export const BODY_CAP = 1200; // graph card bodies (HA/agent/learning_graph.py:178)
export const DEFAULT_LIMITS = Object.freeze({ memory: 2200, user: 1375 }); // HA/hermes_cli/config_defaults.py:1262-1263
export const WARN_AT = 0.9;
export const KINDS = Object.freeze(['memory', 'user']);
const MEMORY_ID = /^memory:(memory|profile):(\d+)(?::([0-9a-f]+))?$/;
const EXTERNAL_REASONS = new Set(['event', 'focus', 'manual', 'reconnect']);

// ---------------------------------------------------------------------------------------------------------------
// Pure helpers (node tests: tests/stage2/memory/tests/)

/** Length in Unicode code points, the way Python's len() counts the memory budget. */
export function cpLength(text) {
  let n = 0;
  for (const _ of String(text ?? '')) n += 1;
  return n;
}

/** memory:<memory|profile>:<index>[:<fingerprint>] → { source, index, fingerprint } (or null). */
export function parseMemoryId(id) {
  const match = MEMORY_ID.exec(String(id || ''));
  if (!match) return null;
  return { source: match[1], index: Number(match[2]), fingerprint: match[3] || '' };
}

/** The memory section of a GET /api/config payload, with 1.0.7's defaults for missing values. */
export function readLimits(config) {
  const mem = config && typeof config === 'object' && config.memory && typeof config.memory === 'object' ? config.memory : {};
  const positive = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    memory: positive(mem.memory_char_limit, DEFAULT_LIMITS.memory),
    user: positive(mem.user_char_limit, DEFAULT_LIMITS.user),
    memoryEnabled: mem.memory_enabled !== false,
    userEnabled: mem.user_profile_enabled !== false,
    writeApproval: mem.write_approval === true,
    provider: typeof mem.provider === 'string' ? mem.provider : '',
  };
}

/**
 * The graph payload's memory cards split by file: { memory: [Entry], user: [Entry] }. Entry = { id, source, kind,
 * index (position in memory[], MEMORY.md first), local (position in its file), title, body, fingerprint, timestamp,
 * truncated }. Ids come from the matching `kind:"memory"` node; if a node is missing they are rebuilt with 1.0.7's
 * rule `memory:<source>:<index>:<fingerprint>` (HA/agent/learning_graph.py memory_node_id).
 */
export function splitCards(graph) {
  const cards = Array.isArray(graph?.memory) ? graph.memory : [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const byIndex = new Map();
  for (const node of nodes) {
    if (!node || node.kind !== 'memory') continue;
    const parsed = parseMemoryId(node.id);
    if (parsed) byIndex.set(parsed.index, { node, parsed });
  }
  const out = { memory: [], user: [] };
  cards.forEach((card, index) => {
    if (!card || typeof card !== 'object') return;
    const source = card.source === 'profile' ? 'profile' : 'memory';
    const kind = source === 'profile' ? 'user' : 'memory';
    const fingerprint = String(card.fingerprint || '');
    const match = byIndex.get(index);
    const nodeFits = match && match.parsed.source === source && (!fingerprint || !match.parsed.fingerprint || match.parsed.fingerprint === fingerprint);
    const id = nodeFits ? match.node.id : (fingerprint ? `memory:${source}:${index}:${fingerprint}` : `memory:${source}:${index}`);
    const body = String(card.body ?? '');
    out[kind].push({
      id,
      source,
      kind,
      index,
      local: out[kind].length,
      title: String(card.title || ''),
      body,
      fingerprint,
      timestamp: card.timestamp ?? null,
      truncated: cpLength(body) >= BODY_CAP,
    });
  });
  return out;
}

/**
 * Usage of one file against its limit. Exact when every body is shorter than the 1,200-character card cap:
 * sum(len(body)) + 3 × (n − 1) (the entries joined by "\n§\n"); otherwise the file's byte size from GET /api/memory
 * (bytes ≥ characters, so the bar errs on the full side). → { used, limit, count, exact, ratio, tone, pct }.
 */
export function usageFor(entries, { limit = 0, bytes = 0 } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const count = list.length;
  const sum = list.reduce((total, entry) => total + cpLength(entry?.body), 0) + ENTRY_DELIMITER_LENGTH * Math.max(0, count - 1);
  const exact = list.every((entry) => !entry?.truncated);
  const size = Number(bytes) || 0;
  const used = !count ? 0 : (exact ? sum : Math.max(size, sum));
  const cap = Number(limit) || 0;
  const ratio = cap > 0 ? used / cap : 0;
  const tone = cap <= 0 ? 'ok' : (used >= cap ? 'danger' : (ratio >= WARN_AT ? 'warn' : 'ok'));
  // Shown rounded down so 99.6% never reads as a full 100% while there is still room.
  const pct = used > cap ? ratio : Math.floor(ratio * 100) / 100;
  return { used, limit: cap, count, exact, ratio, tone, pct };
}

/**
 * The budget pre-check before PUT /api/learning/node (same rule as HA/agent/learning_mutations.py _mutate_memory:
 * the file's entries with this one replaced, joined by "\n§\n", must fit the limit). Blocks only when the answer is
 * certain: every other entry is fully known (no capped body) and the edited entry was found.
 * → { ok, empty, total, limit, exact, found, over }.
 */
export function budgetCheck({ entries = [], id = '', fingerprint = '', text = '', limit = 0 } = {}) {
  const next = String(text ?? '').trim();
  const list = Array.isArray(entries) ? entries : [];
  let index = list.findIndex((entry) => entry && entry.id === id);
  if (index < 0 && fingerprint) index = list.findIndex((entry) => entry && entry.fingerprint === fingerprint);
  const found = index >= 0;
  const others = found ? list.filter((_, i) => i !== index) : list;
  const count = others.length + 1;
  const total = others.reduce((sum, entry) => sum + cpLength(entry?.body), 0) + cpLength(next) + ENTRY_DELIMITER_LENGTH * (count - 1);
  const cap = Number(limit) || 0;
  const exact = found && cap > 0 && others.every((entry) => !entry?.truncated);
  const over = exact ? Math.max(0, total - cap) : 0;
  return { ok: Boolean(next) && over === 0, empty: !next, total, limit: cap, exact, found, over };
}

/** DESIGN-3 §10.1: the editor holds unsaved work once its text (trimmed, as it would be saved) differs from Hermes' copy. */
export function memoryEditorDirty(original, value) {
  if (original === null || original === undefined) return false;
  return String(value ?? '').trim() !== String(original).trim();
}

/** How an entry reads on a card: a heading line (a "# …" line, or a short first line of a multi-line entry) + text. */
export function entryDisplay(body) {
  const value = String(body ?? '').replace(/\r\n?/g, '\n').trim();
  const lines = value.split('\n');
  const first = (lines[0] || '').trim();
  const isHeading = /^#{1,6}\s/.test(first);
  const clean = first.replace(/^[#\s]+/, '').trim();
  const rest = lines.slice(1).join('\n').trim();
  if (isHeading || (rest && cpLength(clean) <= 80)) return { heading: clean, text: rest };
  return { heading: '', text: value };
}

/** Every search term appears in the entry (title or body), case-insensitive. */
export function matchesSearch(entry, query) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = `${entry?.title || ''}\n${entry?.body || ''}`.toLowerCase();
  return terms.every((term) => hay.includes(term));
}

export const isStaleMessage = (message) => /\bstale\b/i.test(String(message || ''));
export const isOverBudgetMessage = (message) => /would put memory at/i.test(String(message || ''));

/** Everything the Notes tab renders, from the three reads (each may be missing when its call failed). */
export function buildNotesModel({ graph = null, memory = null, config = null } = {}) {
  const limits = readLimits(config);
  const cards = splitCards(graph);
  const sizes = memory && typeof memory.builtin_files === 'object' && memory.builtin_files ? memory.builtin_files : {};
  const files = {};
  for (const kind of KINDS) {
    const bytes = Number(sizes[kind]) || 0;
    files[kind] = {
      kind,
      file: kind === 'memory' ? 'MEMORY.md' : 'USER.md',
      target: kind,
      entries: cards[kind],
      bytes,
      limit: limits[kind],
      enabled: kind === 'memory' ? limits.memoryEnabled : limits.userEnabled,
      usage: usageFor(cards[kind], { limit: limits[kind], bytes }),
    };
  }
  const providers = Array.isArray(memory?.providers) ? memory.providers.filter((row) => row && typeof row.name === 'string') : [];
  const active = typeof memory?.active === 'string' ? memory.active : '';
  return {
    files,
    total: files.memory.entries.length + files.user.entries.length,
    active,
    activeLabel: active,
    providers,
    limits,
    configOk: Boolean(config),
    memoryOk: Boolean(memory),
    signature: [...files.memory.entries, ...files.user.entries].map((entry) => `${entry.source}:${entry.fingerprint}`).join('|'),
  };
}

/** Find an entry of the model by node id (or, for an id from an older graph, by source + fingerprint). */
export function findEntry(model, id) {
  if (!model) return null;
  const parsed = parseMemoryId(id);
  for (const kind of KINDS) {
    for (const entry of model.files[kind].entries) {
      if (entry.id === id) return entry;
    }
  }
  if (!parsed?.fingerprint) return null;
  const kind = parsed.source === 'profile' ? 'user' : 'memory';
  return model.files[kind].entries.find((entry) => entry.fingerprint === parsed.fingerprint) || null;
}

// ---------------------------------------------------------------------------------------------------------------
// Shared actions (also used by the Graph tab through ctx.host.editMemory / deleteMemory)

const abortLike = (error) => Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');

/** Read the three sources the Notes model needs (cached per agent in env.data). Returns { model, errors }. */
export async function loadNotesModel(env, { force = false } = {}) {
  const [graph, memory, config] = await Promise.allSettled([
    env.data.get('graph', { force }),
    env.data.get('memory', { force }),
    env.data.get('config', { force }),
  ]);
  const errors = {};
  for (const [name, result] of [['graph', graph], ['memory', memory], ['config', config]]) {
    if (result.status === 'rejected') errors[name] = result.reason;
  }
  if (Object.values(errors).some(abortLike)) return { model: null, errors, aborted: true };
  if (errors.graph) return { model: null, errors };
  const model = buildNotesModel({ graph: graph.value, memory: memory.status === 'fulfilled' ? memory.value : null, config: config.status === 'fulfilled' ? config.value : null });
  return { model, errors };
}

function subtitleFor(env, kind) {
  return kind === 'user' ? env.t('editSubtitleUser') : env.t('editSubtitleMemory');
}

/** After a memory write: forget cached reads, re-read the visible tab, tell the Graph tab. */
function afterMemoryWrite(env) {
  env.data.invalidate('graph', 'memory');
  env.changed('memory', 'notes');
}

/**
 * The editor sheet for one memory entry: prefilled from GET /api/learning/node (full text), a live counter against
 * the file's limit, the budget pre-check, and Hermes' own refusals (over_budget, stale id, empty) shown inline.
 * Resolves true when Hermes saved the edit.
 */
export async function openMemoryEditor(env, id, { onSaved } = {}) {
  const { ctx, kit, t, c, fmt } = env;
  const h = kit.h;
  if (ctx.readOnly) return false;
  const profile = env.profile();
  const parsed = parseMemoryId(id);
  const kind = parsed?.source === 'profile' ? 'user' : 'memory';
  let model = env.notesModel?.() || null;
  if (!model || env.notesProfile?.() !== profile) {
    try { model = (await loadNotesModel(env)).model; } catch { model = null; }
  }
  let file = model?.files?.[kind] || null;
  let limit = file?.limit || DEFAULT_LIMITS[kind];
  let original = null;
  let saved = false;

  const input = kit.textInput({ multiline: true, rows: 9, value: '' });
  input.el.classList.add('hs-mem-editor-text');
  input.setDisabled(true);
  const fieldHandle = kit.field({ label: t('editLabel'), help: t('editHelp'), control: input });
  const counterBar = h('span', { class: 'hs-mem-bar-fill' });
  const counterText = h('span', { class: 'hs-mem-editor-count-text' });
  const counter = h('div', { class: 'hs-mem-editor-count', attrs: { 'aria-live': 'polite' } },
    h('span', { class: 'hs-mem-bar is-thin', attrs: { 'aria-hidden': 'true' } }, counterBar), counterText);
  const notice = h('p', { class: 'hs-mem-editor-notice', hidden: true, role: 'status' });
  const staleBox = h('div', { class: 'hs-mem-editor-stale', hidden: true });
  const loading = kit.skeleton({ kind: 'mono', count: 6 });
  const form = h('div', { class: 'hs-mem-editor' }, loading, fieldHandle.el, counter, notice, staleBox);
  fieldHandle.el.hidden = true;
  counter.hidden = true;

  const refreshList = () => {
    sheet.close(null);
    env.data.invalidate('graph', 'memory');
    env.refreshCurrent?.({ reason: 'stale' });
  };
  function showStale(text) {
    staleBox.replaceChildren(kit.infoCallout({ tone: 'warn', text, action: { label: t('refreshList'), kind: 'secondary', onClick: refreshList } }));
    staleBox.hidden = false;
  }

  function check() {
    return budgetCheck({ entries: file?.entries || [], id, fingerprint: parsed?.fingerprint || '', text: input.value, limit });
  }
  function sync() {
    const loaded = original !== null;
    loading.hidden = loaded;
    fieldHandle.el.hidden = !loaded;
    counter.hidden = !loaded;
    if (!loaded) { sheet.setActionDisabled('save', true); return; }
    const result = check();
    const ratio = limit > 0 ? result.total / limit : 0;
    const tone = result.over > 0 ? 'danger' : (ratio >= WARN_AT ? 'warn' : 'ok');
    counter.className = `hs-mem-editor-count is-${tone}`;
    counterBar.style.setProperty('--hs-mem-fill', String(Math.min(1, ratio)));
    const used = fmt.num(result.total);
    const cap = fmt.num(limit);
    counterText.textContent = result.exact || !file ? t('editCounter', { used, limit: cap }) : t('editCounterApprox', { used, limit: cap });
    let message = '';
    if (result.empty) message = t('editEmpty');
    else if (result.over > 0) message = t('editOver', { count: result.over });
    notice.textContent = message;
    notice.hidden = !message;
    notice.classList.toggle('is-danger', result.over > 0);
    const unchanged = input.value.trim() === String(original).trim();
    sheet.setActionDisabled('save', !result.ok || unchanged);
  }

  const sheet = kit.sheet({
    title: t('editTitle'),
    subtitle: subtitleFor(env, kind),
    size: 'medium',
    body: form,
    // Stage 3 (DESIGN-3 §10.1): listed while open and changed; the agent name is cleaned and short (native cleans again).
    isDirty: () => !ctx.readOnly && !saved && memoryEditorDirty(original, input.value),
    dirtyLabel: t('unsavedNote', { agent: kit.cleanText(profile, 24) }),
    dirtyWhere: t('unsavedWhere'),
    actions: [
      { id: 'cancel', label: c('cancel'), kind: 'cancel' },
      { id: 'save', label: t('editSave'), kind: 'primary', disabled: true },
    ],
    onAction: async (actionId) => {
      if (actionId === 'cancel') {
        if (original === null || input.value.trim() === String(original).trim()) return true;
        return kit.confirm({ title: t('discardTitle'), message: t('discardMessage'), confirmLabel: t('discard'), tone: 'destructive' });
      }
      if (actionId !== 'save') return true;
      const result = check();
      if (!result.ok) { sync(); return false; }
      fieldHandle.setError(null);
      staleBox.hidden = true;
      try {
        await ctx.api.rest('/api/learning/node', { method: 'PUT', profile, body: { id, content: input.value.trim() } });
      } catch (error) {
        if (abortLike(error)) return false;
        const message = error?.fullMessage ?? error?.message ?? '';
        if (isStaleMessage(message)) {
          fieldHandle.setError(t('editStale'));
          showStale(t('editStale'));
        } else {
          fieldHandle.setError(message || kit.errorTitle(error));
          // Hermes counted more than the list showed (the agent saved a memory meanwhile): re-read so the counter
          // and the page behind the sheet match what Hermes sees.
          if (isOverBudgetMessage(message)) {
            env.data.invalidate('graph', 'memory');
            void loadNotesModel(env, { force: true }).then(({ model: fresh }) => {
              if (!fresh?.files?.[kind]) return;
              file = fresh.files[kind];
              limit = file.limit || limit;
              sync();
              env.refreshCurrent?.({ reason: 'manual' });
            }, () => {});
          }
        }
        return false;
      }
      saved = true;
      ctx.toast({ kind: 'success', title: t('editSaved'), detail: t('editSavedDetail') });
      afterMemoryWrite(env);
      try { onSaved?.(); } catch { /* the page refreshes on its own too */ }
      return true;
    },
  });
  input.el.addEventListener('input', () => { fieldHandle.setError(null); sync(); });
  sync();

  try {
    const res = await ctx.api.rest('/api/learning/node', { profile, query: { id } });
    original = String(res?.content ?? '');
    input.set(original);
    input.setDisabled(false);
    sync();
    setTimeout(() => { try { input.el.focus(); input.el.setSelectionRange(input.el.value.length, input.el.value.length); } catch { /* ignore */ } }, 30);
  } catch (error) {
    if (!abortLike(error)) {
      const message = error?.fullMessage ?? error?.message ?? '';
      loading.hidden = true;
      if (error?.kind === 'not_found' && isStaleMessage(message)) showStale(t('editStaleOpen'));
      else sheet.setBody(kit.errorState({ error, onRetry: () => { sheet.close(null); void openMemoryEditor(env, id, { onSaved }); } }));
    }
  }
  await sheet.result;
  return saved;
}

/** Delete one entry after a confirm (DELETE /api/learning/node {id}). Resolves true when Hermes removed it. */
export async function deleteMemory(env, id, { onDeleted, title } = {}) {
  const { ctx, kit, t } = env;
  if (ctx.readOnly) return false;
  const profile = env.profile();
  const parsed = parseMemoryId(id);
  const file = parsed?.source === 'profile' ? 'USER.md' : 'MEMORY.md';
  const entry = findEntry(env.notesModel?.(), id);
  const name = title || entry?.title || entryDisplay(entry?.body).heading || t('entryUntitled');
  const ok = await kit.confirm({
    title: t('deleteTitle'),
    message: t('deleteMessage', { title: name, file }),
    confirmLabel: t('deleteConfirm'),
    tone: 'destructive',
  });
  if (!ok) return false;
  try {
    await ctx.api.rest('/api/learning/node', { method: 'DELETE', profile, body: { id } });
  } catch (error) {
    if (abortLike(error)) return false;
    const message = error?.fullMessage ?? error?.message ?? '';
    if (isStaleMessage(message)) {
      ctx.toast({ kind: 'warning', title: t('deleteStale'), detail: t('deleteStaleDetail') });
      env.data.invalidate('graph', 'memory');
      env.refreshCurrent?.({ reason: 'manual' });
    } else {
      ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: message });
    }
    return false;
  }
  ctx.toast({ kind: 'success', title: t('deleted') });
  afterMemoryWrite(env);
  try { onDeleted?.(); } catch { /* ignore */ }
  return true;
}

/** Reset one or both files after a typed confirm (POST /api/memory/reset {target}, explicit profile). */
export async function resetMemory(env, target, model) {
  const { ctx, kit, t } = env;
  if (ctx.readOnly) return false;
  const agent = env.profile();
  const count = (kind) => model?.files?.[kind]?.entries?.length || 0;
  const title = target === 'user' ? t('resetTitleUser', { agent }) : target === 'all' ? t('resetTitleAll', { agent }) : t('resetTitleMemory', { agent });
  const message = target === 'user' ? t('resetMessageUser', { count: count('user') }) : target === 'all' ? t('resetMessageAll') : t('resetMessageMemory', { count: count('memory') });
  const bullets = [t('resetBulletUndo'), t('resetBulletChats')];
  if (model?.active) bullets.push(t('resetBulletProvider', { provider: providerLabel(model.active) }));
  const ok = await kit.confirm({ title, message, bullets, confirmLabel: t('resetConfirm'), tone: 'destructive', requireText: 'reset' });
  if (!ok) return false;
  let res;
  try {
    res = await ctx.api.rest('/api/memory/reset', { method: 'POST', profile: agent, body: { target } });
  } catch (error) {
    if (abortLike(error)) return false;
    ctx.toast({ kind: 'error', title: kit.errorTitle(error), detail: error?.fullMessage ?? error?.message ?? '' });
    return false;
  }
  const deletedFiles = Array.isArray(res?.deleted) ? res.deleted.map(String) : [];
  ctx.toast({ kind: 'success', title: t('resetDone'), detail: deletedFiles.length ? t('resetDeleted', { files: env.fmt.list(deletedFiles) }) : t('resetNothing') });
  afterMemoryWrite(env);
  return true;
}

/** A provider name for display ("hindsight" → "Hindsight"); the declared panel's label wins when known. */
export function providerLabel(name, label = '') {
  if (label) return String(label);
  const value = String(name || '');
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : '';
}

// ---------------------------------------------------------------------------------------------------------------
// The Notes tab

export function mountNotes(pane, env) {
  const { ctx, kit, t, fmt, frame } = env;
  const h = kit.h;
  const state = {
    profile: null,
    model: null,
    errors: {},
    error: null,
    loaded: false,
    loading: false,
    at: 0,
    token: 0,
    search: '',
    expanded: new Set(),
    visible: false,
    stale: false,
  };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => { resolveReady?.(); resolveReady = null; };

  const root = h('div', { class: 'hs-mem-notes' });
  pane.append(root);

  const search = kit.searchField({
    placeholder: t('searchPlaceholder'),
    ariaLabel: t('searchLabel'),
    onInput: (text) => { state.search = String(text || ''); render(); },
  });

  env.notesModel = () => state.model;
  env.notesProfile = () => state.profile;

  function header() {
    if (env.currentTab() !== 'notes') return;
    const agent = env.profile();
    if (state.loaded && state.model) {
      frame.setSubtitle(state.model.total ? t('notesSubtitle', { agent, count: state.model.total }) : t('notesSubtitleEmpty', { agent }));
    } else {
      frame.setSubtitle(state.error ? t('notesSubtitleEmpty', { agent }) : t('loadingSubtitle'));
    }
    frame.setFreshness(state.loading && state.loaded ? 'updating' : (state.at ? new Date(state.at) : null));
  }

  async function load({ force = false, quiet = false, reason = 'open' } = {}) {
    const profile = env.profile();
    if (profile !== state.profile) {
      state.profile = profile;
      state.model = null;
      state.loaded = false;
      state.error = null;
      state.errors = {};
      state.expanded.clear();
    }
    const token = ++state.token;
    state.loading = true;
    if (!state.loaded && !quiet) renderSkeleton();
    header();
    let result;
    try {
      result = await loadNotesModel(env, { force });
    } catch (error) {
      result = { model: null, errors: { graph: error } };
    }
    if (token !== state.token || profile !== env.profile()) return;
    state.loading = false;
    if (result.aborted) { header(); return; }
    state.errors = result.errors || {};
    if (!result.model) {
      state.error = result.errors?.graph || new Error('load failed');
      if (!state.loaded) renderError();
      else ctx.toast({ kind: 'error', title: kit.errorTitle(state.error), detail: state.error?.message || '' });
      header();
      markReady();
      return;
    }
    const previous = state.model?.signature;
    state.model = result.model;
    state.error = null;
    state.loaded = true;
    state.at = Date.now();
    render();
    header();
    markReady();
    // Someone else (the agent in a chat, another app) changed the files: tell the Graph tab and mark Settings stale.
    if (previous !== undefined && previous !== result.model.signature && EXTERNAL_REASONS.has(reason)) env.changed('memory', 'notes', { silentSelf: true });
  }

  function renderSkeleton() {
    root.replaceChildren(h('div', { class: 'hs-mem-columns' },
      h('div', { class: 'hs-mem-col is-skeleton' }, kit.skeleton({ kind: 'rows', count: 5 })),
      h('div', { class: 'hs-mem-col is-skeleton' }, kit.skeleton({ kind: 'rows', count: 5 }))));
  }

  function renderError() {
    root.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void load({ force: true }); } }));
  }

  function remember() {
    void ctx.app.newChat({ profile: env.profile(), draft: t('rememberDraft') });
  }

  function entryCard(entry, file) {
    const display = entryDisplay(entry.body);
    const expanded = state.expanded.has(entry.id);
    const label = entry.title || display.heading || t('entryUntitled');
    const textEl = h('span', { class: 'hs-mem-entry-text', text: display.text });
    const parts = [];
    if (display.heading) parts.push(h('span', { class: 'hs-mem-entry-heading', text: display.heading }));
    if (display.text) parts.push(textEl);
    if (expanded && entry.truncated) parts.push(h('span', { class: 'hs-mem-entry-long', text: t('entryLong') }));
    const main = h('button', {
      class: 'hs-mem-entry-main',
      aria: { expanded: String(expanded), label: `${label}${/[.…!?]$/.test(label) ? ' ' : '. '}${expanded ? t('entryCollapse') : t('entryExpand')}` },
      on: { click: () => { if (state.expanded.has(entry.id)) state.expanded.delete(entry.id); else state.expanded.add(entry.id); render(); } },
    }, ...parts);
    const edit = kit.button({ icon: 'edit', kind: 'plain', size: 'small', title: t('entryEdit'), ariaLabel: t('entryEditLabel', { title: label }), onClick: () => { void openMemoryEditor(env, entry.id); } });
    const del = kit.button({ icon: 'trash', kind: 'plain', size: 'small', title: t('entryDelete'), ariaLabel: t('entryDeleteLabel', { title: label }), onClick: () => { void deleteMemory(env, entry.id, { title: label }); } });
    del.el.classList.add('is-delete');
    kit.disableForReadOnly(edit);
    kit.disableForReadOnly(del);
    const card = h('li', { class: ['hs-mem-entry', expanded && 'is-expanded', !file.enabled && 'is-off', display.heading && 'has-heading'], dataset: { id: entry.id } },
      main, h('div', { class: 'hs-mem-entry-actions' }, edit.el, del.el));
    return card;
  }

  function usageMeter(file) {
    const u = file.usage;
    const used = fmt.num(u.used);
    const limit = fmt.num(u.limit);
    const text = u.limit > 0 ? (u.exact ? t('usageExact', { used, limit }) : t('usageApprox', { used, limit })) : t('usageNoLimit');
    const fill = h('span', { class: 'hs-mem-bar-fill', style: { '--hs-mem-fill': String(Math.min(1, u.ratio)) } });
    const pctEl = h('span', { class: 'hs-mem-usage-pct' }, u.tone !== 'ok' ? kit.icon(u.tone === 'danger' ? 'error' : 'warning', { size: 12 }) : null, fmt.pct(u.pct));
    const meter = h('div', {
      class: ['hs-mem-usage', `is-${u.tone}`],
      role: 'meter',
      title: u.exact ? undefined : t('usageApproxTip'),
      attrs: { 'aria-valuemin': '0', 'aria-valuemax': String(u.limit || 0), 'aria-valuenow': String(u.used), 'aria-valuetext': `${text} (${fmt.pct(u.pct)})`, 'aria-label': file.kind === 'user' ? t('colUser') : t('colMemory') },
    },
    h('span', { class: 'hs-mem-bar' }, fill),
    h('span', { class: 'hs-mem-usage-row' }, h('span', { class: 'hs-mem-usage-text', text }), pctEl));
    const note = u.tone === 'danger' ? t('usageOver') : (u.tone === 'warn' ? t('usageNearlyFull') : '');
    return [meter, note ? h('p', { class: ['hs-mem-usage-note', `is-${u.tone}`], text: note }) : null];
  }

  function column(kind) {
    const file = state.model.files[kind];
    const agent = env.profile();
    const title = kind === 'user' ? t('colUser') : t('colMemory');
    const all = file.entries;
    const shown = state.search ? all.filter((entry) => matchesSearch(entry, state.search)) : all;
    const countText = state.search ? `${t('searchCount', { count: shown.length })}` : t('entryCount', { count: all.length });
    const head = h('header', { class: 'hs-mem-col-head' },
      h('div', { class: 'hs-mem-col-titles' },
        h('h2', { class: 'hs-mem-col-title' }, h('span', { text: title }), h('span', { class: 'hs-mem-col-file', text: file.file })),
        h('p', { class: 'hs-mem-col-hint', text: kind === 'user' ? t('colUserHint') : t('colMemoryHint') })),
      h('span', { class: 'hs-mem-col-count', text: countText }));
    const parts = [head, ...usageMeter(file)];
    if (!file.enabled) {
      parts.push(kit.infoCallout({ tone: 'neutral', title: t('colOffTitle'), text: kind === 'user' ? t('colOffUser', { agent }) : t('colOffMemory', { agent }), action: { label: t('openSettings'), kind: 'secondary', onClick: () => env.showTab('settings') } }));
    }
    if (!all.length) {
      parts.push(h('div', { class: 'hs-mem-col-empty' },
        h('p', { class: 'hs-mem-col-empty-title', text: kind === 'user' ? t('colEmptyUser') : t('colEmptyMemory') }),
        h('p', { class: 'hs-mem-col-empty-text', text: kind === 'user' ? t('colEmptyUserText') : t('colEmptyMemoryText') })));
    } else if (!shown.length) {
      parts.push(h('p', { class: 'hs-mem-col-nomatch', text: t('noMatchTitle', { query: state.search.trim() }) }));
    } else {
      parts.push(h('ul', { class: 'hs-mem-entries', aria: { label: title } }, ...shown.map((entry) => entryCard(entry, file))));
    }
    const reset = kit.button({ label: kind === 'user' ? t('resetUserButton') : t('resetMemoryButton'), kind: 'destructive', size: 'small', disabled: !all.length && !file.bytes, onClick: () => { void resetMemory(env, kind, state.model); } });
    kit.disableForReadOnly(reset);
    parts.push(h('footer', { class: 'hs-mem-col-foot' }, reset.el));
    return h('section', { class: ['hs-mem-col', `is-${kind}`, !file.enabled && 'is-off'], aria: { label: title } }, ...parts);
  }

  function render() {
    if (!state.model) return;
    const agent = env.profile();
    const m = state.model;
    const top = [];
    if (state.errors.config) top.push(kit.infoCallout({ tone: 'warn', text: t('partialConfig') }));
    if (m.limits.writeApproval) top.push(kit.infoCallout({ tone: 'info', text: t('writeApprovalNote', { agent }) }));
    const bottom = [];
    if (m.active) {
      const row = m.providers.find((item) => item.name === m.active);
      bottom.push(kit.infoCallout({ tone: 'neutral', icon: 'info', text: t('providerNote', { agent, provider: providerLabel(m.active, env.providerLabels?.[m.active]) }), action: row ? { label: t('providerNoteAction'), kind: 'plain', onClick: () => env.showTab('settings') } : null }));
    }
    let middle;
    if (!m.total && !state.search) {
      middle = kit.emptyState({ icon: 'memory', title: t('emptyTitle'), message: t('emptyMessage'), actions: [{ label: t('remember'), kind: 'primary', icon: 'compose', onClick: remember }] });
    } else if (state.search && !KINDS.some((kind) => m.files[kind].entries.some((entry) => matchesSearch(entry, state.search)))) {
      middle = kit.emptyState({ icon: 'search', title: t('noMatchTitle', { query: state.search.trim() }), message: t('noMatchMessage'), actions: [{ label: t('clearSearch'), kind: 'secondary', onClick: () => { search.clear(); state.search = ''; render(); } }] });
    } else {
      middle = h('div', { class: 'hs-mem-columns' }, column('memory'), column('user'));
    }
    root.replaceChildren(...top, middle, ...bottom);
    root.classList.toggle('is-dimmed', env.offline?.() === true);
  }

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      frame.setToolbar([search]);
      frame.setPrimary({ label: t('remember'), icon: 'compose', kind: 'primary', write: false, onClick: remember });
      header();
      const force = state.stale || (state.loaded && Date.now() - state.at > 5 * 60 * 1000);
      state.stale = false;
      const sameProfile = state.profile === env.profile();
      await load({ force, quiet: state.loaded && sameProfile, reason: force ? 'show-stale' : 'open' });
      if (params?.search !== undefined) { search.set(String(params.search)); state.search = String(params.search); render(); }
      if (params?.edit) void openMemoryEditor(env, String(params.edit));
      if (params?.expand) { state.expanded.add(String(params.expand)); render(); }
    },
    hide() { state.visible = false; },
    async refresh({ reason } = {}) { await load({ force: true, quiet: reason !== 'scope' && state.loaded, reason }); },
    markStale() { state.stale = true; },
    onScope() { state.token += 1; state.profile = null; state.model = null; state.loaded = false; state.at = 0; search.clear(); state.search = ''; },
    get ready() { return ready; },
    get at() { return state.at; },
    overflow() {
      const m = state.model;
      const has = (kind) => Boolean(m && (m.files[kind].entries.length || m.files[kind].bytes));
      const writable = !ctx.readOnly && Boolean(m);
      return [
        { id: 'refresh', title: t('menuRefresh') },
        { separator: true },
        { id: 'reset-memory', title: t('menuResetMemory'), enabled: writable && has('memory') },
        { id: 'reset-user', title: t('menuResetUser'), enabled: writable && has('user') },
        { id: 'reset-all', title: t('menuResetAll'), enabled: writable && (has('memory') || has('user')) },
      ];
    },
    onOverflow(id) {
      if (id === 'refresh') void load({ force: true, quiet: true, reason: 'manual' });
      else if (id === 'reset-memory') void resetMemory(env, 'memory', state.model);
      else if (id === 'reset-user') void resetMemory(env, 'user', state.model);
      else if (id === 'reset-all') void resetMemory(env, 'all', state.model);
    },
    rerender() { if (state.model) render(); },
    debugState() {
      const m = state.model;
      const counts = m ? {
        memory: m.files.memory.entries.length,
        user: m.files.user.entries.length,
        memoryUsed: m.files.memory.usage.used,
        memoryLimit: m.files.memory.usage.limit,
        memoryTone: m.files.memory.usage.tone,
        memoryExact: m.files.memory.usage.exact,
        userUsed: m.files.user.usage.used,
        userLimit: m.files.user.usage.limit,
        userTone: m.files.user.usage.tone,
        userExact: m.files.user.usage.exact,
        provider: m.active || '',
      } : {};
      return {
        tab: 'notes',
        profile: state.profile,
        loaded: state.loaded,
        counts,
        selected: null,
        search: state.search,
        expanded: [...state.expanded],
        errors: [state.error && `notes:${state.error.kind || 'error'}`, ...Object.entries(state.errors).filter(([, e]) => e && !abortLike(e)).map(([k, e]) => `${k}:${e.kind || 'error'}`)].filter(Boolean),
        readOnlySkipped: [],
      };
    },
    unmount() { state.token += 1; root.replaceChildren(); },
  };
}
