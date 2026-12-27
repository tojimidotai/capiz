// Capiz › System › Logs (DESIGN §6.14, research §2.2). One read (Tier A):
//   GET /api/logs?file=&lines=1..500&level=&component=&search=&profile=<agent>
// Hermes filters (minimum level in upper case, logger source, case-insensitive `search` — not `q`); Capiz only
// shows the lines. Loaded on demand (tab open, filter change, Refresh); never polled. Logs are private: they are
// never sent anywhere, and Copy puts them on the clipboard only when clicked. Files: Agent, Errors, Gateway,
// App server (gui.log: dashboard and app connections), MCP servers, and Hermes Desktop's own log (launch agent only).

import { isAbort } from '../../api.mjs';
import { logsQuery, logLines, logFilesFor, logsRefusal, clampLines, LOG_LEVELS, LOG_COMPONENTS, LOG_LINE_CHOICES, LOG_FILE_NAMES } from './model.mjs';
import SYSTEM_STRINGS from './strings.mjs';

// Stage 3 (DESIGN-3 §10.3): the component filter reads "Source: All". Until the integration merges the new values
// into lib/locales/en.mjs, en.mjs still answers the Stage 2 "Part" text for these keys; when the translator returns
// exactly that old English, this page's own default is used instead. Other locales and later wording pass through.
const RETIRED_PART_WORDING = Object.freeze({
  componentLabel: 'Part',
  componentPrefix: 'Part:',
  compAll: 'All parts',
  componentUnavailableTitle: 'Hermes can’t filter by that part',
  componentUnavailableMessage: 'This Hermes doesn’t know that part of its logs.',
  showAllParts: 'Show all parts',
});

/** Wraps the page translator so the retired "Part" wording never shows (see above). */
export function sourceWording(t, defaults = SYSTEM_STRINGS) {
  return (name, params) => {
    const value = t(name, params);
    if (Object.prototype.hasOwnProperty.call(RETIRED_PART_WORDING, name) && value === RETIRED_PART_WORDING[name]
      && typeof defaults?.[name] === 'string') return defaults[name];
    return value;
  };
}

const FILE_KEYS = { agent: 'fileAgent', errors: 'fileErrors', gateway: 'fileGateway', gui: 'fileGui', mcp: 'fileMcp', desktop: 'fileDesktop' };
const LEVEL_KEYS = { ALL: 'levelAll', INFO: 'levelInfo', WARNING: 'levelWarning', ERROR: 'levelError' };
const COMPONENT_KEYS = { all: 'compAll', gateway: 'compGateway', agent: 'compAgent', tools: 'compTools', cli: 'compCli', cron: 'compCron', gui: 'compGui' };

export async function mountLogs(root, env) {
  const { kit, fmt, api } = env;
  const t = sourceWording(env.t);
  const h = kit.h;
  const saved = await env.store.get('logs.filters', null).catch(() => null);
  const state = {
    file: 'agent',
    level: LOG_LEVELS.includes(saved?.level) ? saved.level : 'ALL',
    component: LOG_COMPONENTS.includes(saved?.component) ? saved.component : 'all',
    lines: LOG_LINE_CHOICES.includes(Number(saved?.lines)) ? Number(saved.lines) : 200,
    search: '',
    rows: [],
    error: null,
    refusal: null,
    loaded: false,
    visible: false,
    profile: '',
    token: 0,
    at: 0,
    requested: '',
  };
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => resolveReady?.();

  const body = h('div', { class: 'hs-sys-logs' });
  root.append(body);
  const viewer = kit.monoViewer({ lines: [], wrap: true, levels: true, maxLines: 600 });
  const caption = h('p', { class: 'hs-sys-logs-caption', attrs: { 'aria-live': 'polite' } });
  const refreshButton = kit.button({ label: env.c('refresh'), size: 'small', icon: 'refresh', onClick: () => { void load(); } });
  const revealButton = kit.button({ label: t('revealLog'), size: 'small', icon: 'reveal', onClick: () => { void reveal(); } });
  // recheck3-4: the log file is inside the Hermes home; the read-only test never reveals it (the guard would refuse).
  const revealReadOnly = () => Boolean(env.readOnly);
  if (revealReadOnly()) revealButton.setDisabled(true, kit.readOnlyReason());
  const bar = h('div', { class: 'hs-sys-logs-bar' }, caption, h('span', { class: 'hs-sys-logs-buttons' }, refreshButton.el, revealButton.el));
  const content = h('div', { class: 'hs-sys-logs-content' });
  body.append(bar, content);

  const fileItems = () => logFilesFor(env.profile(), env.launch()).map((id) => ({ id, title: t(FILE_KEYS[id]) }));
  const filePopup = kit.popup({ label: t('fileLabel'), prefix: t('filePrefix'), items: fileItems(), value: state.file, onChange: (id) => { state.file = id; void load(); } });
  const levelPopup = kit.popup({ label: t('levelLabel'), prefix: t('levelPrefix'), items: LOG_LEVELS.map((id) => ({ id, title: t(LEVEL_KEYS[id]) })), value: state.level, onChange: (id) => { state.level = id; save(); void load(); } });
  const componentPopup = kit.popup({ label: t('componentLabel'), prefix: t('componentPrefix'), items: LOG_COMPONENTS.map((id) => ({ id, title: t(COMPONENT_KEYS[id]) })), value: state.component, onChange: (id) => { state.component = id; save(); void load(); } });
  const linesPopup = kit.popup({ label: t('linesLabel'), prefix: t('linesPrefix'), items: LOG_LINE_CHOICES.map((n) => ({ id: String(n), title: fmt.num(n) })), value: String(state.lines), onChange: (id) => { state.lines = clampLines(id); save(); void load(); } });
  const search = kit.searchField({
    placeholder: t('searchPlaceholder'),
    ariaLabel: t('searchPlaceholder'),
    debounceMs: 0,
    onInput: (text) => { if (!text && state.search) { state.search = ''; void load(); } },
    onSubmit: (text) => { state.search = String(text || '').trim(); void load(); },
  });

  function save() {
    void env.store.set('logs.filters', { level: state.level, component: state.component, lines: state.lines }).catch(() => {});
  }

  function setChrome() {
    if (!state.visible) return;
    env.frame.setToolbar([env.agentPicker?.(), search, filePopup, levelPopup, componentPopup, linesPopup].filter(Boolean));
  }

  const fileName = () => LOG_FILE_NAMES[state.file] || `${state.file}.log`;
  const filtered = () => state.level !== 'ALL' || state.component !== 'all' || Boolean(state.search);

  // ---------- reads ----------
  async function load({ quiet = false } = {}) {
    const token = ++state.token;
    const profile = env.profile();
    if (state.profile !== profile) {
      state.profile = profile;
      state.rows = []; state.loaded = false;
      filePopup.setItems(fileItems());
      if (!fileItems().some((item) => item.id === state.file) && !state.requested) state.file = 'agent';
      filePopup.set(state.file);
    }
    if (!quiet) {
      refreshButton.setBusy(true);
      if (!state.loaded) content.replaceChildren(kit.skeleton({ kind: 'mono', count: 12 }));
    }
    const query = logsQuery({ file: state.file, lines: state.lines, level: state.level, component: state.component, search: state.search });
    let payload = null;
    let error = null;
    try {
      payload = await api.rest('/api/logs', { profile, query, signal: env.signal(), timeoutMs: 20_000 });
    } catch (caught) {
      error = caught;
    }
    if (token !== state.token) return;
    refreshButton.setBusy(false);
    if (error && isAbort(error)) { markReady(); return; }
    state.error = error;
    state.refusal = error && (error.kind === 'invalid' || error.kind === 'refused' || error.status === 400) ? logsRefusal(error) : null;
    state.rows = error ? [] : logLines(payload);
    state.loaded = true;
    state.at = Date.now();
    render();
    if (state.visible) env.frame.setFreshness(error ? null : new Date());
    markReady();
  }

  async function reveal() {
    const home = String(env.status.peek()?.value?.hermes_home || (await env.status.get().catch(() => null))?.value?.hermes_home || '');
    if (!home) { kit.toast({ kind: 'warning', title: t('logsFolderUnknown') }); return; }
    try {
      const ok = await env.native('shell.reveal', { path: `${home}/logs/${fileName()}` });
      if (ok === false) throw new Error('not found');
    } catch {
      kit.toast({ kind: 'warning', title: t('revealMissing', { file: fileName() }) });
    }
  }

  // ---------- rendering ----------
  function render() {
    const agent = state.profile || env.profile();
    const name = fileName();
    if (state.error) {
      revealButton.setDisabled(true);
      if (state.refusal === 'file') {
        caption.textContent = '';
        content.replaceChildren(kit.emptyState({ icon: 'log', title: t('fileUnavailableTitle', { agent }), message: t('fileUnavailableMessage', { file: state.file }), actions: [{ label: t('showAgentLog'), onClick: () => { state.file = 'agent'; state.requested = ''; filePopup.set('agent'); void load(); } }] }));
        return;
      }
      if (state.refusal === 'component') {
        caption.textContent = '';
        content.replaceChildren(kit.emptyState({ icon: 'log', title: t('componentUnavailableTitle'), message: t('componentUnavailableMessage'), actions: [{ label: t('showAllParts'), onClick: () => { state.component = 'all'; componentPopup.set('all'); save(); void load(); } }] }));
        return;
      }
      caption.textContent = '';
      content.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void load(); } }));
      return;
    }
    if (revealReadOnly()) revealButton.setDisabled(true, kit.readOnlyReason());
    else revealButton.setDisabled(false);
    caption.textContent = state.rows.length
      ? t('captionLines', { count: state.rows.length, file: name, agent })
      : t('captionEmpty', { file: name, agent });
    if (!state.rows.length) {
      content.replaceChildren(kit.emptyState({
        icon: 'log',
        title: filtered() ? t('noMatchTitle') : t('emptyLogTitle'),
        message: filtered() ? (state.search ? t('noMatchSearch', { text: state.search }) : t('noMatchFilters')) : t('emptyLogMessage', { file: name }),
        actions: filtered() ? [{ label: t('clearFilters'), onClick: () => clearFilters() }] : [],
      }));
      return;
    }
    // Attach first so the viewer can scroll to the newest line (it sticks to the bottom).
    if (viewer.el.parentNode !== content) content.replaceChildren(viewer.el);
    viewer.setLines(state.rows);
  }

  function clearFilters() {
    state.level = 'ALL'; state.component = 'all'; state.search = '';
    levelPopup.set('ALL'); componentPopup.set('all'); search.set('');
    save();
    void load();
  }

  return {
    async show({ params = {} } = {}) {
      state.visible = true;
      let changed = false;
      if (params.file && params.file !== state.file) { state.file = String(params.file); state.requested = state.file; filePopup.set(state.file); changed = true; }
      if (params.level && LOG_LEVELS.includes(String(params.level).toUpperCase())) { state.level = String(params.level).toUpperCase(); levelPopup.set(state.level); changed = true; }
      if (params.component && params.component !== state.component) { state.component = String(params.component); componentPopup.set(state.component); changed = true; }
      if (typeof params.search === 'string') { state.search = params.search; search.set(params.search); changed = true; }
      setChrome();
      if (state.loaded && !changed && state.profile === env.profile()) { render(); env.frame.setFreshness(state.error ? null : new Date(state.at)); markReady(); return; }
      await load();
    },
    hide() { state.visible = false; },
    async refresh() { await load({ quiet: false }); },
    onScope() { state.loaded = false; },
    get at() { return state.at; },
    get ready() { return ready; },
    debugState() {
      return {
        tab: 'logs',
        loaded: state.loaded,
        filters: { file: state.file, level: state.level, component: state.component, lines: state.lines, search: state.search },
        counts: { lines: state.rows.length, files: fileItems().length },
        refusal: state.refusal,
        errors: state.error ? [state.error.kind || 'error'] : [],
        readOnlySkipped: [],
      };
    },
    unmount() { root.replaceChildren(); },
  };
}
