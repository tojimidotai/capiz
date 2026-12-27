// Capiz: Connections › MCP servers (P-mcp; DESIGN §6.2, BUILD-PLAN §7, connections.md §3).
//
// The tab module mounted by pages/connections/index.mjs (live ctx + frame, inspector, host; contract in
// tests/stage2/conn/NOTES.md) or alone by the _host dev page (ctx spread + frame; this module then makes its own
// inspector and loads its own stylesheet).
//
// Reads (Tier A in the read-only test): mcp.servers.list {profile} + mcp.servers.status {profile}; status again every
// 10 s while visible (2.5 s while a server connects or just after an apply). Hermes 1.0.7 has no MCP change event.
// Writes (never in the read-only test; every control is disabled there):
//   switch          PUT /api/mcp/servers/{name}/enabled?profile=   {enabled}
//   tool switches   PUT /api/mcp/servers/{name}/tools?profile=     {include} | {exclude} | {} (clears)
//   Test            mcp.servers.test {name}             (starts the server to list tools; auto for connected servers)
//   Set API key     mcp.servers.set_api_key {name, value, env_var?}
//   Sign in         mcp.servers.oauth.start/poll/cancel  (oauth-flow.mjs)
//   Add             mcp.servers.add                      (add-server.mjs)
//   Remove          mcp.servers.remove {name}            (after a confirm)
//   Apply now       reload.mcp {confirm:true}            (after a confirm; never always:true)
// A write changes the agent's settings only; the live servers follow at Hermes' next reconcile (60 s) or Apply now,
// so the intro line turns into "You have changes waiting…" until then.

import STRINGS from './strings.mjs';
import { pageStrings } from '../../../i18n.mjs';
import {
  mergeServers, statusInfo, statusStringKey, waitingToApply, anyConnecting, countRows, targetText, commandLine,
  filterRows, toolOn, nextToolFilter, toolCounts, filterSummary, toolKind, cleanMessage, unavailableNames,
  isUnavailableRefusal, isGone, defaultKeyVar, normalizeFilter, ENV_KEY_RE,
} from './model.mjs';
import { openAddServer } from './add-server.mjs';
import { openOAuthFlow } from './oauth-flow.mjs';

export const tab = Object.freeze({ id: 'mcp', title: 'MCP servers', css: './mcp.css' });

/**
 * For the parent page (hook for P-conn/I): how many MCP servers an agent has, so the "MCP servers" tab can show its
 * count before the tab is opened. One Tier A read (mcp.servers.list); null when it can't be read (never throws).
 */
export async function serverCount(api, { profile, signal } = {}) {
  try {
    const list = await api.rpc('mcp.servers.list', {}, { profile, signal });
    return Array.isArray(list?.servers) ? list.servers.length : null;
  } catch {
    return null;
  }
}

const POLL_MS = 10_000;
const FAST_POLL_MS = 2_500;
const FAST_WINDOW_MS = 30_000;
const PENDING_WRITE_MS = 90_000;
const STALE_MS = 5 * 60_000;

/** Load mcp.css once (the Connections page loads it too; the _host dev page does not). */
function ensureStylesheet() {
  const doc = globalThis.document;
  if (!doc) return;
  const href = new URL('./mcp.css', import.meta.url).href;
  if (doc.querySelector(`link[data-hs-tab-css="${href}"]`)) return;
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.hsTabCss = href;
  doc.head.append(link);
}

function isAbort(error) {
  return Boolean(error) && (error.name === 'AbortError' || error.kind === 'aborted');
}

const silentRollback = () => Object.assign(new Error('rolled back'), { kind: 'aborted' });

export async function mountTab(root, ctx) {
  ensureStylesheet();
  const { kit, api } = ctx;
  const { h } = kit;
  const fmt = ctx.fmt;
  const t = pageStrings('connections.mcp', STRINGS);
  const common = typeof ctx.common === 'function' ? ctx.common : (name) => name;
  const frame = ctx.frame;
  const flowCtx = { kit, api, t, common };

  const readOnly = () => Boolean(api.readOnly);
  const agent = () => ctx.scope.get();

  // The parent's shared inspector, or (alone in _host) one of our own.
  const inspector = ctx.inspector || (() => {
    let onCloseFn = null;
    const real = kit.inspector(frame, { onClose: () => { const fn = onCloseFn; onCloseFn = null; fn?.(); } });
    return {
      open(node, { title = '', actions = [], onClose = null } = {}) { onCloseFn = onClose; real.open(node, { title, actions }); },
      close: () => real.close(),
      isOpen: () => real.isOpen(),
      setTitle: (text) => real.setTitle(text),
      get body() { return real.body; },
    };
  })();

  const state = {
    profile: null,
    list: null,
    status: null,
    rows: [],
    loaded: false,
    loadedAt: 0,
    error: null,
    statusError: null,
    stale: false,
    visible: false,
    query: '',
    selected: null,
    tests: new Map(),        // `${profile}/${name}` → { state: running|ok|error|needsAuth|failed, result, error, at, auto }
    pendingWrite: new Map(), // profile → time of the last write not yet applied
    toolQueue: new Map(),    // name → promise (tool writes run one after another per server)
    fastUntil: 0,
    applying: false,
    polls: 0,
    loadToken: 0,
    errors: [],
    readOnlySkipped: [],
    rowHandles: new Map(),
    namesKey: '',
    lastApply: null,
  };
  let controller = null;
  let pollTimer = 0;
  let resolveReady;
  let ready = new Promise((resolve) => { resolveReady = resolve; });
  const markReady = () => { resolveReady?.(); };
  let insp = null; // { name, update(), tools(), node }

  const body = h('div', { class: 'hs-mcp' });
  root.append(body);

  const search = kit.searchField({ placeholder: t('searchPlaceholder'), ariaLabel: t('searchPlaceholder'), onInput: (text) => { state.query = text; render(); } });

  function signal() {
    if (!controller || controller.signal.aborted) controller = new AbortController();
    return controller.signal;
  }

  const testKey = (name, profile = state.profile) => `${profile}/${name}`;
  const findRow = (name) => state.rows.find((row) => row.name === name) || null;
  const isPending = () => {
    const at = state.pendingWrite.get(state.profile);
    if (at && Date.now() - at > PENDING_WRITE_MS) state.pendingWrite.delete(state.profile);
    return Boolean(state.pendingWrite.get(state.profile)) || waitingToApply(state.rows);
  };
  const markPendingWrite = (profile = state.profile) => { state.pendingWrite.set(profile, Date.now()); };
  const stale = () => Boolean(state.statusError);

  // ---------- chrome ----------
  // The toolbar and primary are set only when they change (or on show, after the parent cleared them): re-inserting
  // the search field on every status poll would take focus away from someone typing in it.
  let chrome = { toolbar: null, primary: null };
  function setChrome({ force = false } = {}) {
    if (!state.visible) return;
    const wantToolbar = Boolean(state.loaded && state.rows.length);
    if (force || chrome.toolbar !== wantToolbar) {
      frame.setToolbar(wantToolbar ? [search] : []);
      chrome.toolbar = wantToolbar;
    }
    const primaryState = state.error && !state.loaded ? 'error' : 'ready';
    if (force || chrome.primary !== primaryState) {
      frame.setPrimary({ label: t('primaryAdd'), icon: 'plus', onClick: () => openAdd() });
      if (primaryState === 'error') frame.primary?.setDisabled(true, kit.errorTitle(state.error));
      chrome.primary = primaryState;
    }
    frame.setSubtitle(subtitleText());
    frame.setTabCount?.('mcp', state.loaded && state.rows.length ? state.rows.length : null);
  }

  function subtitleText() {
    const name = state.profile || agent();
    if (!state.loaded) return state.error ? t('subtitleEmpty', { agent: name }) : t('subtitleLoading');
    if (!state.rows.length) return t('subtitleEmpty', { agent: name });
    const counts = countRows(state.rows);
    return t('subtitle', { count: counts.servers, connected: fmt.num(counts.connected), agent: name });
  }

  // ---------- loading ----------
  async function load({ quiet = false } = {}) {
    const token = ++state.loadToken;
    const profile = agent();
    if (state.profile !== profile) {
      state.profile = profile;
      state.rows = [];
      state.list = null;
      state.status = null;
      state.loaded = false;
      state.loadedAt = 0;
      state.error = null;
      state.statusError = null;
      closeInspector();
    }
    state.stale = false;
    if (!state.loaded && !quiet) { body.replaceChildren(kit.skeleton({ kind: 'rows', count: 6 })); setChrome(); }
    else if (state.visible) frame.setFreshness('updating');
    const sig = signal();
    const [listR, statusR] = await Promise.allSettled([
      api.rpc('mcp.servers.list', {}, { profile, signal: sig }),
      api.rpc('mcp.servers.status', {}, { profile, signal: sig }),
    ]);
    if (token !== state.loadToken) return;
    if ([listR, statusR].some((r) => r.status === 'rejected' && isAbort(r.reason))) {
      // Hidden mid-load (our own signal): the next show loads again.
      state.stale = true;
      markReady();
      return;
    }
    if (listR.status === 'rejected') {
      state.error = listR.reason;
      state.errors = [`list:${listR.reason?.kind || 'error'}`];
    } else {
      state.error = null;
      state.list = listR.value;
      if (statusR.status === 'fulfilled') { state.status = statusR.value; state.statusError = null; } else { state.statusError = statusR.reason; }
      state.errors = statusR.status === 'rejected' ? [`status:${statusR.reason?.kind || 'error'}`] : [];
      state.rows = mergeServers(state.list, state.status);
      state.loaded = true;
      state.loadedAt = Date.now();
    }
    if (state.visible) frame.setFreshness(state.loadedAt ? new Date(state.loadedAt) : null);
    render();
    setChrome();
    markReady();
    if (state.selected) {
      if (findRow(state.selected)) refreshInspector(); else closeInspector();
    }
    schedulePoll();
  }

  kit.onWindowVisible(() => { if (state.visible && state.loaded && !pollTimer) void pollStatus(); });

  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = 0;
    // Paused while the window is hidden (integ-runtime F2); the window-visible hook polls once and resumes.
    if (!state.visible || !state.loaded || !kit.windowVisible()) return;
    const fast = anyConnecting(state.rows) || Date.now() < state.fastUntil;
    pollTimer = setTimeout(() => { void pollStatus(); }, fast ? FAST_POLL_MS : POLL_MS);
  }

  async function pollStatus() {
    pollTimer = 0;
    if (!state.visible || !state.loaded) return;
    const token = state.loadToken;
    const profile = state.profile;
    try {
      const status = await api.rpc('mcp.servers.status', {}, { profile, signal: signal() });
      if (token !== state.loadToken || profile !== state.profile) return;
      state.status = status;
      state.statusError = null;
      state.polls += 1;
    } catch (error) {
      if (isAbort(error)) return;
      if (token !== state.loadToken) return;
      state.statusError = error;
    }
    state.rows = mergeServers(state.list, state.status);
    refreshRows();
    setChrome();
    insp?.update();
    schedulePoll();
  }

  // ---------- rendering ----------
  function statusLabel(info) {
    return t(statusStringKey(info.key), { count: info.count });
  }

  function statusNode(info) {
    const node = kit.statusDot({ tone: info.tone, pulse: info.pulse, label: statusLabel(info) });
    node.classList.add('hs-mcp-status');
    return node;
  }

  function kindWord(row) {
    return row.transport === 'http' ? t('kindRemote') : row.transport === 'stdio' ? t('kindLocal') : t('kindUnknown');
  }

  function subtitleOf(row) {
    if (row.source === 'plugin') return `${kindWord(row)} · ${t('fromPlugin', { plugin: row.plugin })}`;
    const target = targetText(row);
    return target ? `${kindWord(row)} · ${target}` : kindWord(row);
  }

  function enabledToggle(row) {
    const toggle = kit.toggle({
      checked: row.enabled,
      label: t('useServerNamed', { name: row.name }),
      onChange: (next) => setEnabled(row.name, next),
    });
    if (readOnly()) kit.disableForReadOnly(toggle);
    else if (row.source === 'plugin') toggle.setDisabled(true, t('managedByPlugin', { plugin: row.plugin }));
    return toggle;
  }

  function rowMenu(row) {
    const ro = readOnly();
    const config = row.source === 'config';
    const items = [{ id: 'open', title: t('showDetails'), onSelect: () => openInspector(row.name) }, { separator: true },
      { id: 'test', title: t('test'), enabled: !ro, onSelect: () => runTest(row.name) }];
    if (canSignIn(row)) items.push({ id: 'signin', title: row.tokens ? t('signInAgain') : t('signIn'), enabled: !ro, onSelect: () => openSignIn(row.name) });
    if (config && canSetKey(row)) items.push({ id: 'key', title: t('setKey'), enabled: !ro, onSelect: () => openSetKey(row.name) });
    if (config) {
      items.push({ id: 'toggle', title: row.enabled ? t('turnOff') : t('turnOn'), enabled: !ro, onSelect: () => toggleFromMenu(row.name) });
      items.push({ separator: true }, { id: 'remove', title: t('remove'), enabled: !ro, onSelect: () => confirmRemove(row.name) });
    }
    return items;
  }

  function makeRow(row) {
    const info = statusInfo(row, { stale: stale() });
    const toggle = enabledToggle(row);
    const handle = kit.row({
      id: row.name,
      leading: row.transport === 'http' ? 'globe' : 'terminal',
      title: row.name,
      subtitle: subtitleOf(row),
      meta: statusNode(info),
      accessory: toggle,
      selected: state.selected === row.name,
      onOpen: () => openInspector(row.name),
      menu: () => rowMenu(findRow(row.name) || row),
      ariaLabel: t('rowLabel', { name: row.name, status: statusLabel(info) }),
    });
    handle.el.classList.add('hs-mcp-row');
    handle.el.classList.toggle('is-stale', stale());
    handle.el.dataset.status = info.key;
    state.rowHandles.set(row.name, { handle, toggle, key: `${info.key}:${info.count}:${row.enabled}:${stale()}` });
    return handle;
  }

  function introNode() {
    const pending = isPending();
    const apply = kit.button({ label: t('applyNow'), kind: pending ? 'secondary' : 'plain', size: 'small', busy: state.applying, onClick: () => { void applyNow(); } });
    if (readOnly()) kit.disableForReadOnly(apply);
    const node = kit.infoCallout({ tone: pending ? 'info' : 'neutral', icon: pending ? 'refresh' : 'server', text: pending ? t('introPending') : t('intro', { agent: state.profile }), action: apply });
    node.classList.add('hs-mcp-intro');
    node.classList.toggle('is-pending', pending);
    return node;
  }

  /** A refresh that failed after an earlier good load: the old rows stay, with this note above them. */
  function refreshErrorNode() {
    if (!state.error || !state.loaded) return null;
    const retry = kit.button({ label: common('retry'), kind: 'secondary', size: 'small', icon: 'refresh', onClick: () => { void load(); } });
    const node = kit.infoCallout({ tone: 'warn', title: kit.errorTitle(state.error), text: cleanMessage(state.error), action: retry });
    node.classList.add('hs-mcp-refresh-error');
    return node;
  }

  function render() {
    state.rowHandles.clear();
    if (!state.loaded) {
      if (state.error) body.replaceChildren(kit.errorState({ error: state.error, onRetry: () => { void load(); } }));
      return;
    }
    const nodes = [refreshErrorNode()].filter(Boolean);
    if (!state.rows.length) {
      const empty = kit.emptyState({ icon: 'server', title: t('emptyTitle'), message: t('emptyText', { agent: state.profile }),
        actions: [{ label: t('primaryAdd'), kind: 'primary', icon: 'plus', onClick: () => openAdd() }] });
      if (readOnly()) empty.querySelectorAll('button').forEach((button) => kit.disableForReadOnly(button));
      body.replaceChildren(...[refreshErrorNode()].filter(Boolean), ...(isPending() ? [introNode()] : []), empty);
      state.namesKey = '';
      return;
    }
    nodes.push(introNode());
    if (stale()) {
      const note = kit.infoCallout({ tone: 'warn', text: t('statusPollFailed') });
      note.classList.add('hs-mcp-stale-note');
      nodes.push(note);
    }
    const shown = filterRows(state.rows, state.query);
    if (!shown.length) {
      nodes.push(kit.emptyState({ icon: 'search', title: t('noMatch', { query: state.query.trim() }), actions: [{ label: t('clearSearch'), onClick: () => { search.clear(); } }] }));
    } else {
      const configRows = shown.filter((row) => row.source === 'config');
      const pluginRows = shown.filter((row) => row.source === 'plugin');
      if (configRows.length) nodes.push(kit.insetGroup({ title: t('groupConfig'), count: configRows.length, footer: t('groupConfigFooter'), rows: configRows.map(makeRow) }).el);
      if (pluginRows.length) nodes.push(kit.insetGroup({ title: t('groupPlugins'), count: pluginRows.length, footer: t('groupPluginsFooter'), rows: pluginRows.map(makeRow) }).el);
    }
    body.replaceChildren(...nodes);
    state.namesKey = state.rows.map((row) => row.name).join('\n');
  }

  /** After a status poll or a write: update rows in place (keeps focus and scroll) unless the set of servers moved. */
  function refreshRows() {
    if (!state.loaded) return render();
    if (state.rows.map((row) => row.name).join('\n') !== state.namesKey || !state.rows.length) return render();
    const intro = body.querySelector('.hs-mcp-intro');
    const pending = isPending();
    if (intro && intro.classList.contains('is-pending') !== pending) intro.replaceWith(introNode());
    const warn = body.querySelector(':scope > .hs-mcp-stale-note');
    if (stale() !== Boolean(warn)) return render();
    if (Boolean(state.error) !== Boolean(body.querySelector(':scope > .hs-mcp-refresh-error'))) return render();
    for (const row of state.rows) {
      const entry = state.rowHandles.get(row.name);
      if (!entry) continue;
      const info = statusInfo(row, { stale: stale() });
      const key = `${info.key}:${info.count}:${row.enabled}:${stale()}`;
      if (entry.toggle.checked !== row.enabled) entry.toggle.set(row.enabled);
      if (entry.key === key) continue;
      entry.key = key;
      entry.handle.update({ meta: statusNode(info), subtitle: subtitleOf(row), ariaLabel: t('rowLabel', { name: row.name, status: statusLabel(info) }) });
      entry.handle.el.classList.toggle('is-stale', stale());
      entry.handle.el.dataset.status = info.key;
    }
  }

  function selectRow(name) {
    for (const [id, entry] of state.rowHandles) entry.handle.setSelected(id === name);
  }

  // ---------- inspector ----------
  function canSignIn(row) {
    return row.transport === 'http' && row.auth !== 'header';
  }

  function canSetKey(row) {
    return row.source === 'config' && !(row.transport === 'http' && row.auth === 'oauth');
  }

  function closeInspector() {
    if (insp) { insp = null; state.selected = null; inspector.close(); }
    selectRow(null);
  }

  function openInspector(name) {
    const row = findRow(name);
    if (!row) return;
    if (insp?.name === name && inspector.isOpen()) { selectRow(name); return; }
    state.selected = name;
    selectRow(name);
    insp = buildInspector(name);
    inspector.open(insp.node, { title: name, onClose: () => { insp = null; state.selected = null; selectRow(null); } });
    // A connected server answers Test from its live tool list (no new process): read it so the switches show.
    const test = state.tests.get(testKey(name));
    const info = statusInfo(row);
    if (!test && info.key === 'connected') {
      if (readOnly()) { if (!state.readOnlySkipped.includes('mcp.servers.test')) state.readOnlySkipped.push('mcp.servers.test'); }
      else void runTest(name, { auto: true });
    }
  }

  function refreshInspector() {
    if (!insp || !findRow(insp.name)) return;
    insp.update();
    insp.tools();
  }

  function kv(title, value, { mono = false, words = null } = {}) {
    let meta = value;
    if (mono) {
      // A command wraps between its arguments, never inside a flag like --db (very long tokens may still break).
      const parts = Array.isArray(words) ? words : [value];
      meta = h('span', { class: 'hs-mcp-mono', title: value });
      parts.forEach((part, index) => {
        if (index) meta.append(' ');
        meta.append(h('span', { class: part.length > 30 ? 'hs-mcp-word is-long' : 'hs-mcp-word', text: part }));
      });
    }
    return kit.row({ kv: true, title, meta });
  }

  function signInText(row) {
    if (row.auth === 'oauth') return row.tokens === true ? t('signInOAuthYes') : row.tokens === false ? t('signInOAuthNo') : t('signInOAuth');
    if (row.auth === 'header') return t('signInHeader');
    if (row.auth) return row.auth;
    return t('signInNone');
  }

  function buildInspector(name) {
    const statusSlot = h('div', { class: 'hs-mcp-insp-status' });
    const noticeSlot = h('div', { class: 'hs-mcp-insp-notice' });
    const actionsSlot = h('div', { class: 'hs-mcp-insp-actions' });
    const switchSlot = h('div');
    const detailsSlot = h('div');
    const toolsSlot = h('div', { class: 'hs-mcp-tools' });
    const removeSlot = h('div', { class: 'hs-mcp-insp-danger' });
    const headTile = h('span', { class: 'hs-mcp-insp-tile', attrs: { 'aria-hidden': 'true' } });
    const desc = h('p', { class: 'hs-mcp-insp-desc', hidden: true });
    const node = h('div', { class: 'hs-mcp-insp' },
      h('div', { class: 'hs-mcp-insp-head' }, headTile, h('div', { class: 'hs-mcp-insp-titles' }, statusSlot)),
      desc, noticeSlot, actionsSlot, switchSlot, toolsSlot, detailsSlot, removeSlot);
    let topKey = '';
    let detailsKey = '';
    let toolsKey = '';

    // Status line, what to do about it, the action buttons, the switch and Remove (re-rendered when any of them moves).
    function update() {
      const row = findRow(name);
      if (!row) return;
      const info = statusInfo(row, { stale: stale() });
      const testState = state.tests.get(testKey(name))?.state || '';
      const running = testState === 'running';
      const key = JSON.stringify([info.key, info.count, row.enabled, row.auth, row.tokens, state.applying, testState, readOnly(), row.description]);
      if (key !== topKey) {
        topKey = key;
        renderTop(row, info, running, testState);
      }
      details();
    }

    function renderTop(row, info, running, testState) {
      const ro = readOnly();
      headTile.replaceChildren(kit.icon(row.transport === 'http' ? 'globe' : 'terminal', { size: 18 }));
      statusSlot.replaceChildren(h('div', { class: 'hs-mcp-insp-line' }, statusNode(info)), h('span', { class: 'hs-mcp-insp-kind', text: subtitleOf(row), title: subtitleOf(row) }));
      desc.textContent = row.description;
      desc.hidden = !row.description;

      const notice = [];
      if (info.key === 'needsSignIn') {
        // (Sign in… is the next button down, in the action row.)
        notice.push(kit.infoCallout({ tone: 'warn', title: t('statusNeedsSignIn'), text: t('statusSignInHint') }));
      } else if (info.key === 'failed' && testState !== 'error' && testState !== 'failed') {
        // A failed test shows Hermes' own message in the tools section instead.
        notice.push(kit.infoCallout({ tone: 'danger', title: t('statusFailed'), text: testState === 'ok' ? '' : t('statusFailedHint') }));
      } else if (info.key === 'signedInPending' || info.key === 'configured' || info.key === 'offPending') {
        const button = kit.button({ label: t('applyNow'), kind: 'secondary', size: 'small', busy: state.applying, onClick: () => { void applyNow(); } });
        if (ro) kit.disableForReadOnly(button);
        notice.push(kit.infoCallout({ tone: 'info', icon: 'refresh', text: statusLabel(info), action: button }));
      }
      noticeSlot.replaceChildren(...notice);
      noticeSlot.hidden = !notice.length;

      const buttons = [kit.button({ label: running ? t('testing') : t('test'), icon: 'play', busy: running, onClick: () => { void runTest(name); } })];
      if (canSignIn(row)) buttons.push(kit.button({ label: row.tokens ? t('signInAgain') : t('signIn'), icon: 'key', onClick: () => openSignIn(name) }));
      if (canSetKey(row)) buttons.push(kit.button({ label: t('setKey'), icon: 'lock', onClick: () => openSetKey(name) }));
      if (ro) buttons.forEach((button) => kit.disableForReadOnly(button));
      actionsSlot.replaceChildren(...buttons.map((button) => button.el));

      switchSlot.replaceChildren(kit.insetGroup({
        rows: [kit.row({ leading: 'bolt', title: t('useServer'), accessory: enabledToggle(row) })],
        footer: row.source === 'plugin' ? t('useServerPluginHelp') : t('useServerHelp'),
      }).el);

      if (row.source === 'config') {
        const remove = kit.button({ label: t('remove'), kind: 'destructive', icon: 'trash', onClick: () => { void confirmRemove(name); } });
        if (ro) kit.disableForReadOnly(remove);
        removeSlot.replaceChildren(remove.el);
        removeSlot.hidden = false;
      } else {
        removeSlot.replaceChildren();
        removeSlot.hidden = true;
      }
    }

    function details() {
      const row = findRow(name);
      if (!row) return;
      const info = statusInfo(row);
      const key = JSON.stringify([row.transport, row.url, row.command, row.args, row.env, row.auth, row.tokens, row.tools, info.key === 'lazy', row.source, row.plugin]);
      if (key === detailsKey) return;
      detailsKey = key;
      const rows = [kv(t('kvType'), row.transport === 'http' ? t('typeRemote') : row.transport === 'stdio' ? t('typeLocal') : t('kindUnknown'))];
      if (row.transport === 'http' && row.url) rows.push(kv(t('kvUrl'), row.url, { mono: true }));
      if (row.command) rows.push(kv(t('kvCommand'), commandLine(row), { mono: true, words: commandLine(row).match(/'(?:[^']|'\\'')*'|\S+/g) || [] }));
      if (row.transport === 'stdio' || row.env.length) rows.push(kv(t('kvEnv'), row.env.length ? row.env.join(', ') : t('envNone'), { mono: row.env.length > 0, words: row.env.map((key, i) => (i < row.env.length - 1 ? `${key},` : key)) }));
      if (row.transport === 'http') rows.push(kv(t('kvSignIn'), signInText(row)));
      const summary = filterSummary(row.tools);
      rows.push(kv(t('kvFilter'), t(summary.key, { count: summary.count })));
      rows.push(kv(t('kvStarts'), info.key === 'lazy' ? t('startsLazy') : t('startsNow')));
      rows.push(kv(t('kvSource'), row.source === 'plugin' ? t('sourcePlugin', { plugin: row.plugin }) : t('sourceConfig')));
      detailsSlot.replaceChildren(kit.insetGroup({ title: t('detailsTitle'), rows }).el);
    }

    // The tool list (re-rendered only when the test result, the filter's kind or the read-only flag moves, so a
    // status poll or a single switch never takes focus away from the tool switches).
    function tools({ force = false } = {}) {
      const row = findRow(name);
      if (!row) return;
      const ro = readOnly();
      const test = state.tests.get(testKey(name));
      const f = normalizeFilter(row.tools);
      const key = JSON.stringify([test?.state, test?.at, ro, f ? Object.keys(f)[0] : null, test?.state === 'ok' ? null : row.tools]);
      if (!force && key === toolsKey) return;
      toolsKey = key;
      const caption = h('div', { class: 'hs-mcp-caption' }, h('span', { text: t('toolsTitle') }),
        h('span', { class: 'hs-mcp-caption-note', text: row.source === 'plugin' ? t('managedByPlugin', { plugin: row.plugin }) : t('toolsNote', { agent: state.profile }) }));
      const parts = [caption];
      if (ro) {
        parts.push(h('p', { class: 'hs-mcp-note' }, kit.icon('lock', { size: 12 }), h('span', { text: t('testReadOnly') })));
        parts.push(filterLines(row));
      } else if (test?.state === 'running') {
        parts.push(h('p', { class: 'hs-mcp-note' }, kit.spinner({ size: 12 }), h('span', { text: test.auto ? t('readingTools') : t('testRunning', { name }) })));
      } else if (test?.state === 'ok') {
        parts.push(testLine(test), toolList(row, test.result?.tools || []));
      } else if (test?.state === 'needsAuth') {
        // (Sign in… and Test are in the action row just above.)
        parts.push(kit.infoCallout({ tone: 'warn', title: t('testNeedsSignIn'), text: t('testNeedsSignInText') }), filterLines(row));
      } else if (test?.state === 'error' || test?.state === 'failed') {
        const message = test.state === 'error' ? cleanMessage(test.result?.error || '') : cleanMessage(test.error);
        parts.push(kit.infoCallout({ tone: 'danger', title: test.state === 'error' ? t('testFailed') : kit.errorTitle(test.error), text: message }),
          h('p', { class: 'hs-mcp-test-when is-alone', text: t('testedAgo', { time: fmt.relTime(test.at) }) }), filterLines(row));
      } else {
        parts.push(h('p', { class: 'hs-mcp-note' }, kit.icon('info', { size: 12 }), h('span', { text: t('testHint') })), filterLines(row));
      }
      toolsSlot.replaceChildren(...parts.filter(Boolean));
    }

    function testLine(test) {
      const result = test.result || {};
      const bits = [t('countTools', { count: (result.tools || []).length })];
      if (Number(result.prompts)) bits.push(t('countPrompts', { count: Number(result.prompts) }));
      if (Number(result.resources)) bits.push(t('countResources', { count: Number(result.resources) }));
      return h('p', { class: 'hs-mcp-test-ok' }, kit.icon('check', { size: 12 }), h('span', { text: `${t('testOk')} · ${bits.join(', ')}` }),
        h('span', { class: 'hs-mcp-test-when', text: t('testedAgo', { time: fmt.relTime(test.at) }) }));
    }

    // The saved filter, when there is one (the tool list itself needs a test).
    function filterLines(row) {
      const f = normalizeFilter(row.tools);
      if (!f) return null;
      const text = f.include ? (f.include.length ? t('toolsFilterOnly', { names: f.include.join(', ') }) : t('toolsFilterNone')) : t('toolsFilterHidden', { names: f.exclude.join(', ') });
      return h('div', { class: 'hs-mcp-filter' }, h('p', { class: 'hs-mcp-mono-line', text }));
    }

    function toolList(row, toolsList) {
      const names = toolsList.map((tool) => tool?.name).filter(Boolean);
      const ro = readOnly();
      const plugin = row.source === 'plugin';
      let group = null;
      const footer = () => {
        const counts = toolCounts(findRow(name)?.tools ?? null, names);
        // "takes effect when changes apply" only while a change waits (it stayed after a successful apply; w2check gap).
        const values = { on: fmt.num(counts.on), total: fmt.num(counts.total) };
        return isPending() ? t('toolsCount', values) : t('toolsCountApplied', values);
      };
      const rows = toolsList.filter((tool) => tool?.name).map((tool) => {
        const toggle = kit.toggle({
          checked: toolOn(row.tools, tool.name),
          label: t('toolOn', { tool: tool.name }),
          onChange: async (next) => { await setTool(name, tool.name, next, names); group?.setFooter(footer()); },
        });
        if (ro) kit.disableForReadOnly(toggle);
        else if (plugin) toggle.setDisabled(true, t('managedByPlugin', { plugin: row.plugin }));
        // Most tools only read; only the ones that change or delete things get a badge (the narrow inspector).
        const kind = toolKind(tool);
        const badge = kind === 'write' ? kit.badge({ text: t('toolWrites'), tone: 'accent' })
          : kind === 'destructive' ? kit.badge({ text: t('toolDestructive'), tone: 'danger' }) : '';
        const description = String(tool.description || '');
        if (kind === 'read' && !toggle.el.hasAttribute('aria-description')) toggle.el.setAttribute('aria-description', t('toolReadOnly'));
        const handle = kit.row({ id: tool.name, title: h('span', { class: 'hs-mcp-tool-name', text: tool.name, title: tool.name }), subtitle: description, meta: badge, accessory: toggle });
        handle.el.classList.add('hs-mcp-tool');
        if (description) handle.el.querySelector('.hs-k-row-subtitle')?.setAttribute('title', description);
        return handle;
      });
      group = kit.insetGroup({ rows, footer: footer() });
      const wrap = h('div', { class: 'hs-mcp-tool-list' }, group.el);
      if (normalizeFilter(row.tools) && !plugin) {
        const all = kit.button({ label: t('toolsAllowAll'), kind: 'plain', size: 'small', onClick: () => { void allowAllTools(name); } });
        if (ro) kit.disableForReadOnly(all);
        wrap.append(h('div', { class: 'hs-mcp-tool-actions' }, all.el));
      }
      return wrap;
    }

    const handle = { name, node, update, tools, details };
    insp = handle;
    update();
    tools();
    return handle;
  }

  // Arrow keys in the list move the open inspector along (DESIGN §3.5).
  body.addEventListener('focusin', (event) => {
    if (!insp) return;
    const main = event.target instanceof Element ? event.target.closest('.hs-mcp-row .hs-k-row-main') : null;
    const id = main?.closest('.hs-mcp-row')?.dataset.id;
    if (id && id !== state.selected && findRow(id)) openInspector(id);
  });

  // ---------- writes ----------
  function profileGuard(profile) {
    // A write answered after the agent changed must not touch the new agent's list.
    return profile === state.profile;
  }

  async function handleGone(name) {
    kit.toast({ kind: 'warning', title: t('goneTitle', { name }), detail: t('goneText') });
    if (state.selected === name) closeInspector();
    await load({ quiet: true });
  }

  function writeFailed(error) {
    if (isAbort(error)) return;
    // MCP writes answer 409 for a managed install or an administrator-pinned setting, not for a race.
    const title = error?.kind === 'conflict' || error?.kind === 'refused' ? t('writeRefusedTitle') : kit.errorTitle(error);
    kit.toast({ kind: 'error', title, detail: cleanMessage(error) });
  }

  async function setEnabled(name, next) {
    const profile = state.profile;
    try {
      await api.rest(`/api/mcp/servers/${encodeURIComponent(name)}/enabled`, { method: 'PUT', body: { enabled: next }, profile });
    } catch (error) {
      if (isGone(error)) await handleGone(name); else writeFailed(error);
      throw silentRollback();
    }
    if (!profileGuard(profile)) return;
    const row = findRow(name);
    if (row) row.enabled = next;
    const listed = state.list?.servers?.find((item) => item?.name === name);
    if (listed) listed.enabled = next;
    markPendingWrite(profile);
    refreshRows();
    insp?.update();
  }

  function toggleFromMenu(name) {
    const row = findRow(name);
    if (!row) return;
    const entry = state.rowHandles.get(name);
    if (entry) entry.toggle.el.click(); else void setEnabled(name, !row.enabled).catch(() => {});
  }

  function setTool(name, tool, on, allTools) {
    const previous = state.toolQueue.get(name) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      const profile = state.profile;
      const row = findRow(name);
      if (!row) throw silentRollback();
      const bodyFilter = nextToolFilter(row.tools, allTools, tool, on);
      let result;
      try {
        result = await api.rest(`/api/mcp/servers/${encodeURIComponent(name)}/tools`, { method: 'PUT', body: bodyFilter, profile });
      } catch (error) {
        if (isGone(error)) await handleGone(name); else writeFailed(error);
        throw silentRollback();
      }
      if (!profileGuard(profile)) return;
      const saved = result && Object.prototype.hasOwnProperty.call(result, 'tools') ? normalizeFilter(result.tools) : normalizeFilter(bodyFilter);
      const current = findRow(name);
      if (current) current.tools = saved;
      const listed = state.list?.servers?.find((item) => item?.name === name);
      if (listed) listed.tools = saved;
      markPendingWrite(profile);
      refreshRows();
      if (insp?.name === name) { insp.details(); insp.tools(); }
    });
    state.toolQueue.set(name, run);
    return run;
  }

  async function allowAllTools(name) {
    const profile = state.profile;
    try {
      await api.rest(`/api/mcp/servers/${encodeURIComponent(name)}/tools`, { method: 'PUT', body: {}, profile });
    } catch (error) {
      if (isGone(error)) await handleGone(name); else writeFailed(error);
      return;
    }
    if (!profileGuard(profile)) return;
    const row = findRow(name);
    if (row) row.tools = null;
    const listed = state.list?.servers?.find((item) => item?.name === name);
    if (listed) listed.tools = null;
    markPendingWrite(profile);
    refreshRows();
    if (insp?.name === name) { insp.update(); insp.tools(); }
  }

  async function runTest(name, { auto = false } = {}) {
    if (readOnly()) return;
    const profile = state.profile;
    const key = testKey(name, profile);
    if (state.tests.get(key)?.state === 'running') return;
    state.tests.set(key, { state: 'running', auto, at: Date.now() });
    if (insp?.name === name) { insp.update(); insp.tools(); }
    let entry;
    try {
      const result = await api.rpc('mcp.servers.test', { name }, { profile });
      entry = { state: result?.ok ? 'ok' : (result?.oauth_needed ? 'needsAuth' : 'error'), result: result || {}, at: Date.now(), auto };
    } catch (error) {
      if (isGone(error) && profileGuard(profile)) { state.tests.delete(key); await handleGone(name); return; }
      entry = { state: 'failed', error, at: Date.now(), auto };
    }
    state.tests.set(key, entry);
    if (profileGuard(profile) && insp?.name === name) { insp.update(); insp.tools(); }
  }

  async function confirmRemove(name) {
    if (readOnly()) return;
    const row = findRow(name);
    if (!row || row.source !== 'config') return;
    const profile = state.profile;
    const ok = await kit.confirm({
      title: t('removeTitle', { name }),
      message: t('removeMessage'),
      bullets: [t('removeBullet', { agent: profile }), common('cantBeUndone')],
      confirmLabel: t('removeConfirm'),
    });
    if (!ok) return;
    try {
      await api.rpc('mcp.servers.remove', { name }, { profile });
    } catch (error) {
      if (isGone(error)) { await handleGone(name); return; }
      writeFailed(error);
      return;
    }
    if (!profileGuard(profile)) return;
    state.tests.delete(testKey(name, profile));
    markPendingWrite(profile);
    kit.toast({ kind: 'success', title: t('removedToast', { name }) });
    if (state.selected === name) closeInspector();
    await load({ quiet: true });
  }

  function openSetKey(name) {
    if (readOnly()) return null;
    const row = findRow(name);
    if (!row || !canSetKey(row)) return null;
    const profile = state.profile;
    const keyInput = kit.textInput({ type: 'password' });
    keyInput.el.classList.add('is-secret');
    keyInput.el.setAttribute('autocomplete', 'new-password');
    const keyField = kit.field({ label: t('keyLabel'), help: row.transport === 'http' ? t('keyHelpRemote', { agent: profile }) : t('keyHelpLocal', { agent: profile }), control: keyInput });
    const fallbackVar = defaultKeyVar(name);
    const varInput = kit.textInput({ value: fallbackVar, mono: true });
    const varField = kit.field({ label: t('keyVarLabel'), help: t('keyVarHelp'), control: varInput });
    const sheet = kit.sheet({
      title: t('keyTitle', { name }),
      size: 'small',
      body: h('div', { class: 'hs-mcp-key' }, keyField.el, varField.el),
      actions: [{ id: 'cancel', label: common('cancel'), kind: 'cancel' }, { id: 'save', label: t('keySave'), kind: 'primary' }],
      onAction: async (id) => {
        if (id !== 'save') return undefined;
        keyField.setError(null);
        varField.setError(null);
        const value = keyInput.value.trim();
        if (!value) { keyField.setError(t('keyRequired')); return false; }
        const envVar = varInput.value.trim();
        if (envVar && !ENV_KEY_RE.test(envVar)) { varField.setError(t('keyVarInvalid')); return false; }
        const params = { name, value };
        if (envVar && envVar !== fallbackVar) params.env_var = envVar;
        try {
          await api.rpc('mcp.servers.set_api_key', params, { profile });
        } catch (error) {
          if (isGone(error)) { await handleGone(name); return true; }
          if (Number(error?.code) === 4063) { keyField.setError(cleanMessage(error)); return false; }
          writeFailed(error);
          return false;
        }
        markPendingWrite(profile);
        kit.toast({ kind: 'success', title: t('keySavedToast', { name }) });
        void load({ quiet: true });
        return true;
      },
    });
    sheet.el.classList.add('hs-mcp-key-sheet');
    return sheet;
  }

  function openSignIn(name) {
    if (readOnly()) return null;
    const row = findRow(name);
    if (!row || !canSignIn(row)) return null;
    const profile = state.profile;
    const flow = openOAuthFlow(flowCtx, {
      name,
      profile,
      onApproved: (flowState) => {
        state.tests.set(testKey(name, profile), { state: 'ok', result: { ok: true, tools: flowState.tools || [] }, at: Date.now(), auto: true });
        markPendingWrite(profile);
        if (profileGuard(profile)) void load({ quiet: true });
      },
      onConnect: () => applyNow({ confirm: false, profile }),
    });
    void flow.result.then(() => { if (profileGuard(profile) && state.visible) void load({ quiet: true }); });
    return flow;
  }

  function openAdd() {
    if (readOnly() || !state.loaded) return null;
    const profile = state.profile;
    return openAddServer(flowCtx, {
      agent: profile,
      existing: state.rows.map((row) => row.name),
      onAdded: ({ name, startNow, signIn }) => { void afterAdd(profile, name, { startNow, signIn }); },
    });
  }

  async function afterAdd(profile, name, { startNow, signIn }) {
    markPendingWrite(profile);
    const signInAction = signIn === 'oauth' ? { label: t('signInAction'), onClick: () => openSignIn(name) } : null;
    kit.toast({ kind: 'success', title: t('addedToast', { name }), detail: signIn === 'oauth' ? t('addedSignInDetail') : (startNow ? '' : t('addedLaterDetail')), action: signInAction });
    if (!profileGuard(profile)) return;
    state.selected = name;
    await load({ quiet: true });
    if (profileGuard(profile) && findRow(name)) openInspector(name);
    if (startNow) await applyNow({ confirm: false, profile });
  }

  async function applyNow({ confirm = true, profile = state.profile } = {}) {
    if (readOnly() || state.applying) return;
    if (confirm) {
      const ok = await kit.confirm({
        title: t('applyConfirmTitle'),
        message: t('applyConfirmMessage', { agent: profile }),
        bullets: [t('applyConfirmBulletServers'), t('applyConfirmBulletChats')],
        confirmLabel: t('applyNow'),
        tone: 'consequential',
      });
      if (!ok) return;
    }
    // Hermes refuses a reload in which nothing was started or stopped while a server still fails, even when the
    // same reconcile applied a tool-filter change in place (HA/tools/mcp/runtime.py 796-811,
    // HA/gateway/session_ancillary.py 463-466). With changes waiting, that refusal still means "applied".
    const hadChanges = profile === state.profile && isPending();
    state.applying = true;
    refreshApplyButtons();
    let outcome = 'error';
    try {
      const result = await api.rpc('reload.mcp', { confirm: true }, { profile });
      if (result?.status === 'reloaded') {
        outcome = 'reloaded';
        state.pendingWrite.delete(profile);
        const names = Array.isArray(result.unavailable) ? result.unavailable : [];
        if (names.length) kit.toast({ kind: 'warning', title: t('appliedTitle'), detail: t('appliedUnavailable', { names: names.join(', ') }) });
        else kit.toast({ kind: 'success', title: t('appliedTitle'), detail: t('appliedDetail', { agent: profile }) });
      } else if (result?.status === 'cancelled') {
        outcome = 'cancelled';
      } else {
        outcome = String(result?.status || 'unknown');
        kit.toast({ kind: 'warning', title: t('applyFailedTitle'), detail: t('applyLaterNote') });
      }
    } catch (error) {
      if (isUnavailableRefusal(error)) {
        outcome = 'unavailable';
        state.pendingWrite.delete(profile);
        const names = unavailableNames(error);
        if (hadChanges) kit.toast({ kind: 'warning', title: t('appliedTitle'), detail: t('appliedUnavailable', { names: names.join(', ') || '—' }) });
        else kit.toast({ kind: 'warning', title: t('nothingToApplyTitle'), detail: t('nothingToApplyText', { names: names.join(', ') || '—' }) });
      } else if (!isAbort(error)) {
        kit.toast({ kind: 'error', title: t('applyFailedTitle'), detail: [cleanMessage(error), t('applyLaterNote')].filter(Boolean).join(' ') });
      }
    } finally {
      state.applying = false;
      state.lastApply = { outcome, at: Date.now(), profile };
      state.fastUntil = Date.now() + FAST_WINDOW_MS;
    }
    refreshApplyButtons();
    if (profileGuard(profile)) await load({ quiet: true });
    if (outcome === 'reloaded' || outcome === 'unavailable') refreshInspector();
  }

  function refreshApplyButtons() {
    const intro = body.querySelector('.hs-mcp-intro');
    if (intro) intro.replaceWith(introNode());
    insp?.update();
  }

  // ---------- scope ----------
  const offScope = ctx.scope.onChange(() => {
    if (state.visible) void load(); else state.stale = true;
  });

  return {
    async show({ params = {} } = {}) {
      const wasVisible = state.visible;
      state.visible = true;
      setChrome({ force: true });
      if (!wasVisible || !state.loaded || state.stale || state.profile !== agent() || Date.now() - state.loadedAt > STALE_MS) {
        ready = new Promise((resolve) => { resolveReady = resolve; });
        await load();
      } else {
        frame.setFreshness(new Date(state.loadedAt));
        schedulePoll();
      }
      if (params?.id && findRow(String(params.id))) openInspector(String(params.id));
      if (params?.add) openAdd();
    },
    hide() {
      state.visible = false;
      chrome = { toolbar: null, primary: null };
      clearTimeout(pollTimer);
      pollTimer = 0;
      controller?.abort();
      if (insp) closeInspector();
    },
    async refresh() {
      ready = new Promise((resolve) => { resolveReady = resolve; });
      await load();
    },
    get ready() { return ready; },
    debugState() {
      const counts = countRows(state.rows);
      const tests = {};
      for (const [key, entry] of state.tests) if (key.startsWith(`${state.profile}/`)) tests[key.slice(String(state.profile).length + 1)] = entry.state;
      return {
        tab: 'mcp',
        profile: state.profile,
        loaded: state.loaded,
        counts: { ...counts, shown: filterRows(state.rows, state.query).length, polls: state.polls },
        selected: state.selected,
        errors: state.errors,
        readOnlySkipped: [...state.readOnlySkipped],
        pending: state.loaded ? isPending() : false,
        statusStale: stale(),
        applying: state.applying,
        lastApply: state.lastApply,
        statuses: Object.fromEntries(state.rows.map((row) => [row.name, statusInfo(row, { stale: stale() }).key])),
        tests,
        query: state.query,
      };
    },
    unmount() {
      offScope?.();
      clearTimeout(pollTimer);
      controller?.abort();
      if (insp) closeInspector();
      body.remove();
    },
  };
}

export const mount = mountTab;
